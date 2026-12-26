// The phone's side of the connection: first alone, then against the real server of the PC.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo, connect as dial, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, describe, test } from 'node:test';

import { b64d, b64e, Channel, Connection, fromUtf8, LinkError, newIdentity, parsePairUri, utf8 } from '../src/protocol';

test('text and base64 survive the trip', () => {
  const text = 'a é 漢 🎧 \u0000' + 'x'.repeat(9000);
  assert.deepEqual(utf8(text), new TextEncoder().encode(text));
  assert.equal(fromUtf8(utf8(text)), text);
  for (const n of [0, 1, 2, 3, 32]) {
    const bytes = new Uint8Array(n).map((_, i) => 255 - i);
    assert.equal(b64e(bytes), Buffer.from(bytes).toString('base64url'));
    assert.deepEqual(b64d(b64e(bytes)), bytes);
  }
});

test('a message counts once, in order, and unchanged', () => {
  const [a, b] = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)];
  const [phone, pc] = [new Channel(a, b), new Channel(b, a)];
  const [one, two] = [phone.seal({ n: 1 }), phone.seal({ n: 2 })];
  assert.throws(() => pc.open(two), /out of order/);
  assert.deepEqual(pc.open(one), { n: 1 });
  assert.throws(() => pc.open(one), /out of order/);
  const bent = two.slice();
  bent[bent.length - 1] ^= 1;
  assert.throws(() => pc.open(bent), /tampered/);
  assert.deepEqual(pc.open(two), { n: 2 });
});

test('codes that are not for pairing are refused in plain words', () => {
  const key = b64e(new Uint8Array(32));
  const good = `heyremote://pair?v=1&h=192.168.1.4,fe80::1,evil.example/x&p=47800&k=${key}&s=${b64e(new Uint8Array(16))}&n=My%20PC`;
  assert.deepEqual(parsePairUri(good).hosts, ['192.168.1.4', 'fe80::1']);
  assert.equal(parsePairUri(good).name, 'My PC');
  for (const [bad, why] of [['https://example.com', /not a HeyRemote/], [good.replace('v=1', 'v=2'), /newer/],
                            [good.replace(/h=[^&]*/, 'h='), /no address/], [good.replace(key, 'abc'), /damaged/]] as const) {
    assert.throws(() => parsePairUri(bad), why);
  }
});

const PYTHON = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const there = spawnSync(PYTHON, ['-c', 'import heyremote']).status === 0;
if (!there && process.env.CI) throw new Error(`CI has to run these against the real server, but ${PYTHON} has no heyremote.`);

describe('with the real PC', { skip: there ? false : `${PYTHON} has no heyremote` }, () => {
  const home = mkdtempSync(join(tmpdir(), 'heyremote-app-'));
  const phone = newIdentity();
  let pc: ReturnType<typeof spawn>;
  let port = 0;
  let serverKey: Uint8Array;
  let ask: (command: string) => Promise<string>;

  before(async () => {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    port = (probe.address() as { port: number }).port;
    await new Promise((done) => probe.close(done));
    pc = spawn(PYTHON, [join(import.meta.dirname, 'pc.py'), home, String(port)], { stdio: ['pipe', 'pipe', 'inherit'] });
    const lines = createInterface({ input: pc.stdout! });
    ask = async (command) => {
      const answer = once(lines, 'line');
      pc.stdin!.write(`${command}\n`);
      return (await answer)[0];
    };
  });
  after(async () => {
    pc.stdin!.end();
    await once(pc, 'exit');
    rmSync(home, { recursive: true, force: true });
  });

  const open = async (who = phone) => {
    const c = new Connection(who, serverKey);
    return { c, ready: await c.connect(['127.0.0.1'], port) };
  };
  const until = <T>(c: Connection, wanted: (m: any) => T | undefined) => new Promise<T>((resolve) => {
    c.onMessage = (m) => {
      const found = wanted(m);
      if (found !== undefined) resolve(found);
    };
  });

  test('pairing works once per code', async () => {
    const info = parsePairUri(await ask('pair'));
    serverKey = b64d(info.serverKey);
    const pair = async (who = phone) => {
      const c = new Connection(who, serverKey);
      for (let i = 0; ; i++) {
        try {
          return await c.connect(info.hosts, info.port, 'pair', b64d(info.secret), 'Pixel 📱').finally(() => c.close());
        } catch (e) {
          if (!/reach/.test(String(e)) || i > 40) throw e; // Python takes a moment to listen
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    };
    const ready = await pair();
    assert.equal(ready.name, 'Työ-PC 🖥');
    assert.equal(ready.device, 'Pixel 📱');
    await assert.rejects(pair(newIdentity()), (e) => e instanceof LinkError && e.denied && /new one/.test(e.message));
  });

  test('a stranger, and a PC with another key, get nothing', async () => {
    await assert.rejects(open(newIdentity()), (e) => e instanceof LinkError && e.denied);
    const wrong = new Connection(phone, newIdentity().publicKey);
    await assert.rejects(wrong.connect(['127.0.0.1'], port));
  });

  test('a script runs on without the phone, and tells it the rest later', async () => {
    const { c, ready } = await open();
    assert.deepEqual(ready.actions.map((a: any) => a.id), ['greet']);
    const first = until(c, (m) => (m.t === 'run_out' ? m : undefined));
    c.send({ op: 'run', action: 'greet', rid: 'r1', params: { who: 'you' } });
    assert.match((await first).text, /hé you/);
    c.close();
    const again = await open();
    assert.deepEqual(again.ready.runs.map((r: any) => [r.rid, r.done, r.out.trim()]), [['r1', false, 'hé you']]);
    const end = await until(again.c, (m) => (m.t === 'run_exit' ? m : undefined));
    assert.deepEqual([end.rid, end.code], ['r1', 0]);
    const refused = until(again.c, (m) => (m.t === 'run_exit' ? m : undefined));
    again.c.send({ op: 'run', action: 'greet', rid: 'r2', params: { who: 'you; rm -rf /' } });
    assert.notEqual((await refused).code, 0);
    again.c.close();
  });

  test('an address that leads nowhere is no problem', async () => {
    const c = new Connection(phone, serverKey);
    await c.connect(['192.0.2.1', '127.0.0.1'], port); // 192.0.2.1 is reserved: nobody ever answers there
    assert.equal(c.host, '127.0.0.1');
    c.close();
  });

  test('a network that breaks off is no refusal', async () => {
    const weak = createServer((from) => {
      const to = dial(port, '127.0.0.1');
      to.on('data', (d) => from.write(d));
      let sent = 0; // the request, the hello, and then the login gets lost
      from.on('data', (d) => (++sent < 3 ? to.write(d) : (from.destroy(), to.destroy())));
      for (const s of [from, to]) s.on('error', () => {});
    }).listen(0, '127.0.0.1');
    await once(weak, 'listening');
    const c = new Connection(phone, serverKey);
    await assert.rejects(c.connect(['127.0.0.1'], (weak.address() as AddressInfo).port),
                         (e) => e instanceof LinkError && !e.denied && /broke off/.test(e.message));
    weak.close();
  });

  test('a removed phone is hung up on, and stays out', async () => {
    const { c } = await open();
    const closed = new Promise<string>((resolve) => (c.onClose = resolve));
    await ask('remove');
    assert.equal(await closed, 'removed');
    assert.equal(c.send({ op: 'ping' }), false);
    await assert.rejects(open(), (e) => e instanceof LinkError && e.denied && /pair it again/.test(e.message));
  });
});
