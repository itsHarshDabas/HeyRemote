// The HeyRemote secure channel, phone side. Mirrors src/heyremote/crypto.py exactly:
// X25519 static + ephemeral keys on both sides (Noise-KK style), SHA-512 key derivation,
// XSalsa20-Poly1305 per message with a strict counter nonce (no replays, no reordering).
import nacl from 'tweetnacl';
import { getRandomBytes } from 'expo-crypto';

nacl.setPRNG((x: Uint8Array, n: number) => {
  x.set(getRandomBytes(n));
});

export const PROTOCOL = 1;
const LABEL = utf8('HeyRemote v1');

// ------------------------------------------------------------------ encoding helpers
export function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}

export function fromUtf8(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; ) {
    const c = b[i++];
    let cp: number;
    if (c < 0x80) cp = c;
    else if (c < 0xe0) cp = ((c & 31) << 6) | (b[i++] & 63);
    else if (c < 0xf0) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    else cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    s += String.fromCodePoint(cp);
  }
  return s;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function b64e(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < b.length) s += B64[(n >> 6) & 63];
    if (i + 2 < b.length) s += B64[n & 63];
  }
  return s;
}

export function b64d(s: string): Uint8Array {
  const clean = s.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error('bad base64');
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function sha256Hex(b: Uint8Array): Promise<string> {
  // fingerprints only; tweetnacl has SHA-512, the PC uses SHA-256 for the short id
  const { digest, CryptoDigestAlgorithm } = await import('expo-crypto');
  const buf = await digest(CryptoDigestAlgorithm.SHA256, b as unknown as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(buf))
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
}

export async function fingerprint(pub: Uint8Array): Promise<string> {
  const h = (await sha256Hex(pub)).slice(0, 16).toUpperCase();
  return [0, 4, 8, 12].map((i) => h.slice(i, i + 4)).join('-');
}

// ------------------------------------------------------------------ key exchange
function dh(sk: Uint8Array, pk: Uint8Array): Uint8Array {
  if (pk.length !== 32) throw new Error('bad public key');
  const out = nacl.scalarMult(sk, pk);
  if (out.every((x) => x === 0)) throw new Error('bad public key');
  return out;
}

function derive(mode: string, psk: Uint8Array, cs: Uint8Array, ss: Uint8Array, ce: Uint8Array, se: Uint8Array,
                dhs: Uint8Array[]): { c2s: Uint8Array; s2c: Uint8Array } {
  const parts: Uint8Array[] = [];
  for (const p of [LABEL, utf8(mode), psk, cs, ss, ce, se, ...dhs]) {
    parts.push(new Uint8Array([(p.length >> 8) & 255, p.length & 255]), p);
  }
  const k = nacl.hash(concat(parts));
  return { c2s: k.slice(0, 32), s2c: k.slice(32, 64) };
}

export class Channel {
  private sendN = 0;
  private recvN = 0;
  constructor(private sendKey: Uint8Array, private recvKey: Uint8Array) {}

  private static nonce(n: number): Uint8Array {
    const out = new Uint8Array(24);
    let v = n;
    for (let i = 23; i >= 16 && v > 0; i--) {
      out[i] = v % 256;
      v = Math.floor(v / 256);
    }
    return out;
  }

  seal(obj: unknown): Uint8Array {
    this.sendN += 1;
    const box = nacl.secretbox(utf8(JSON.stringify(obj)), Channel.nonce(this.sendN), this.sendKey);
    const head = new Uint8Array(8);
    let v = this.sendN;
    for (let i = 7; i >= 0; i--) {
      head[i] = v % 256;
      v = Math.floor(v / 256);
    }
    return concat([head, box]);
  }

  open(frame: Uint8Array): any {
    if (frame.length < 24) throw new Error('short frame');
    let n = 0;
    for (let i = 0; i < 8; i++) n = n * 256 + frame[i];
    if (n !== this.recvN + 1) throw new Error('out of order');
    const plain = nacl.secretbox.open(frame.slice(8), Channel.nonce(n), this.recvKey);
    if (!plain) throw new Error('tampered message');
    this.recvN = n;
    return JSON.parse(fromUtf8(plain));
  }
}

// ------------------------------------------------------------------ pairing info
export type PairInfo = { hosts: string[]; port: number; serverKey: string; secret: string; name: string };

export function parsePairUri(text: string): PairInfo {
  const m = text.trim().match(/^heyremote:\/\/pair\?(.*)$/);
  if (!m) throw new Error('That is not a HeyRemote pairing code.');
  const q: Record<string, string> = {};
  for (const kv of m[1].split('&')) {
    const i = kv.indexOf('=');
    if (i > 0) q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
  }
  if (q.v !== '1') throw new Error('This pairing code is from a newer HeyRemote. Update the app.');
  const hosts = (q.h || '').split(',').filter((h) => /^[0-9a-fA-F:.]{3,45}$/.test(h));
  const port = parseInt(q.p, 10);
  if (!hosts.length || !(port > 0 && port < 65536)) throw new Error('The pairing code has no address.');
  if (b64d(q.k || '').length !== 32 || b64d(q.s || '').length !== 16) throw new Error('The pairing code is damaged.');
  return { hosts, port, serverKey: q.k, secret: q.s, name: (q.n || 'PC').slice(0, 40) };
}

// ------------------------------------------------------------------ connection
export type Identity = { publicKey: Uint8Array; secretKey: Uint8Array };

export function newIdentity(): Identity {
  return nacl.box.keyPair();
}

type Listener = (msg: any) => void;

export class Connection {
  ws: WebSocket | null = null;
  private ch: Channel | null = null;
  private listeners = new Set<Listener>();
  private closeListeners = new Set<(why: string) => void>();
  host = '';

  constructor(private identity: Identity, private serverKey: Uint8Array) {}

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onClose(fn: (why: string) => void): () => void {
    this.closeListeners.add(fn);
    return () => this.closeListeners.delete(fn);
  }

  /** Try each address the PC gave us; resolves with the server's "ready" message. */
  async connect(hosts: string[], port: number, mode: 'session' | 'pair' = 'session', secret?: Uint8Array,
                deviceName = 'Phone'): Promise<any> {
    let lastErr: Error = new Error('Could not reach the PC.');
    for (const host of hosts) {
      try {
        return await this.connectOne(host, port, mode, secret ?? new Uint8Array(0), deviceName);
      } catch (e: any) {
        lastErr = e;
        if (e?.denied) throw e; // reached the PC and it said no: other addresses won't help
      }
    }
    throw lastErr;
  }

  private connectOne(host: string, port: number, mode: 'session' | 'pair', psk: Uint8Array,
                     deviceName: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const url = `ws://${host.includes(':') ? `[${host}]` : host}:${port}`;
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      const eph = nacl.box.keyPair();
      let stage: 'hello' | 'auth' | 'open' = 'hello';
      let settled = false;
      const timer = setTimeout(() => fail(new Error(`No answer from ${host}.`)), 6000);

      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {}
        reject(e);
      };

      ws.onopen = () => {
        ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, mode, cs: b64e(this.identity.publicKey),
                                 ce: b64e(eph.publicKey) }));
      };
      ws.onerror = () => fail(new Error(`Could not reach ${host}:${port}.`));
      ws.onclose = (ev) => {
        if (!settled) {
          const err: any = new Error(
            stage === 'hello'
              ? `Could not reach ${host}:${port}.`
              : mode === 'pair'
                ? 'The PC refused the pairing. The code may have expired or been used: make a new one.'
                : 'The PC no longer accepts this phone. It may have been removed: pair it again.');
          err.denied = stage !== 'hello' || ev.code === 1008;
          fail(err);
          return;
        }
        this.ch = null;
        this.ws = null;
        this.closeListeners.forEach((fn) => fn(ev.reason || 'closed'));
      };
      ws.onmessage = (ev) => {
        try {
          if (stage === 'hello') {
            const w = JSON.parse(String(ev.data));
            if (w.t !== 'welcome' || w.v !== PROTOCOL) throw new Error('Unexpected reply from the PC.');
            const se = b64d(w.se);
            const cs = this.identity.publicKey;
            const dhs = [dh(eph.secretKey, se), dh(eph.secretKey, this.serverKey),
                         dh(this.identity.secretKey, se), dh(this.identity.secretKey, this.serverKey)];
            const { c2s, s2c } = derive(mode, psk, cs, this.serverKey, eph.publicKey, se, dhs);
            this.ch = new Channel(c2s, s2c);
            stage = 'auth';
            ws.send(this.ch.seal({ t: 'auth', name: deviceName }));
            return;
          }
          if (!(ev.data instanceof ArrayBuffer) || !this.ch) throw new Error('Unexpected message.');
          const msg = this.ch.open(new Uint8Array(ev.data));
          if (stage === 'auth') {
            if (msg.t !== 'ready') throw new Error('Unexpected reply from the PC.');
            stage = 'open';
            settled = true;
            clearTimeout(timer);
            this.ws = ws;
            this.host = host;
            resolve(msg);
            return;
          }
          this.listeners.forEach((fn) => fn(msg));
        } catch (e: any) {
          // A message that fails to decrypt means tampering or a bug: never keep using the channel.
          if (!settled) fail(e);
          else ws.close();
        }
      };
    });
  }

  send(obj: unknown): boolean {
    if (!this.ws || !this.ch) return false;
    this.ws.send(this.ch.seal(obj));
    return true;
  }

  close(): void {
    try {
      this.ws?.close();
    } catch {}
  }
}
