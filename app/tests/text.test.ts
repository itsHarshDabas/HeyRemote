import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describe, modelGroups, question, voiceName } from '../src/lib/agents';
import { paper, rgb, room } from '../src/lib/color';
import { ask, fresh } from '../src/lib/notices';
import { plain, prose } from '../src/lib/prose';

test('answers with code, lists and links', () => {
  const blocks = prose('# Result\nAll **good**, see `a.ts`.\n\n1. One\n- Two\n```ts\nlet x = "**";\n```\nMore at https://example.com/a.');
  assert.deepEqual(blocks.map((b) => b.kind), ['p', 'p', 'li', 'li', 'pre', 'p']);
  assert.ok(blocks[4].kind === 'pre' && blocks[4].text === 'let x = "**";');
  assert.ok(blocks[5].kind === 'p' && blocks[5].spans[1].href === 'https://example.com/a');
});

test('only web links can be opened', () => {
  const spans = prose('[tap](javascript:alert(1)) [tap](file:///etc/passwd)').flatMap((b) => (b.kind === 'pre' ? [] : b.spans));
  assert.ok(spans.every((s) => !s.href));
});

test('one line of an answer', () => assert.equal(plain('**Three** things:\n\n- `one`\n- two'), 'Three things: one two'));

test('a question shows its whole command, once', () => {
  assert.deepEqual(question('Running git push', 'git push'), ['run git push', '']);
  const long = `git commit -m "${'long '.repeat(30)}"`;
  assert.deepEqual(question(`Running ${long.slice(0, 69)}…`, long), ['run this', long]);
  assert.deepEqual(question('Editing auth.py', '/work/src/auth.py'), ['edit auth.py', '/work/src/auth.py']);
  assert.deepEqual(question('Running a command', ''), ['run a command', '']);
});

test('searching models', () => {
  const models = [{ id: 'opus', label: 'Opus' }, { id: 'ollama:qwen3.5:9b', label: 'qwen3.5:9b', group: 'Ollama' }];
  assert.deepEqual(modelGroups(models, '', 'Claude Code').map((g) => g.title), ['', 'Claude Code', 'Ollama']);
  assert.deepEqual(modelGroups(models, 'ollama 9b', 'Claude Code').flatMap((g) => g.models.map((m) => m.id)), ['ollama:qwen3.5:9b']);
});

test('names', () => {
  assert.equal(voiceName('bm_george'), 'George');
  assert.equal(voiceName(null), 'Default voice');
  assert.equal(describe([{ name: 'x', label: 'X', type: 'new-one', color: 'url(evil)' }], 'x').color, '#f472b6');
});

test('text is readable in the color of every agent', () => {
  const light = (hex: string) => {
    const [r, g, b] = rgb(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const types = ['claude-code', 'codex', 'gemini', 'opencode', 'kilo', 'cline', 'copilot', 'qwen', 'droid', 'pi', 'omp', 'hermes', 'openclaw', 'dsh'];
  for (const type of types) {
    const { color } = describe([{ name: 'a', label: 'A', type }], 'a');
    for (const dark of [false, true]) {
      const p = paper(color, dark);
      for (const [ink, back] of [[p.ink, p.paper], [p.soft, p.paper], [p.soft, p.raised], [p.accent, p.paper], ['#ffffff', p.strong],
                                 [p.onMine, p.mine], [p.bad, p.paper], [p.warn, p.paper], [p.badInk, p.badPaper]]) {
        assert.ok(contrast(ink, back) >= 4.4, `${type} ${dark ? 'dark' : 'light'}: ${ink} on ${back} is ${contrast(ink, back).toFixed(2)}`);
      }
    }
    for (const mood of ['idle', 'listening', 'thinking', 'muted', 'offline', 'approval']) {
      const r = room(color, mood);
      assert.ok(contrast(r.on, r.from) >= 4.4, `${type} ${mood}: ${contrast(r.on, r.from).toFixed(2)}`);
    }
  }
});

test('notices are shown once, in order, and never a whole history', () => {
  const n = (id: number) => ({ id, kind: 'sent', title: `t${id}`, text: '' });
  assert.deepEqual(fresh([n(5), n(3), n(9)], 3).map((x) => x.id), [5, 9]);
  const now = 1_900_000_000_000;
  assert.deepEqual(fresh([n(now - 3_600_000), n(now - 1000)], null, now).map((x) => x.id), [now - 1000]);
  assert.equal(fresh(Array.from({ length: 50 }, (_, i) => n(i + 1)), 0).length, 10);
  for (const odd of [undefined, {}, [null, { id: 'x' }, { id: 7 }]]) assert.deepEqual(fresh(odd, 0), []);
});

test('asking a PC that has no notices ends by itself', async () => {
  const sent: unknown[] = [];
  const line = { send: (o: unknown) => sent.push(o) > 0, onMessage: (_: any) => {} };
  assert.deepEqual(await ask(line, 7, 5), []);
  const answer = ask(line, 7);
  line.onMessage({ t: 'error', message: 'unknown operation' });
  line.onMessage({ t: 'notices', notices: [{ id: 8 }] });
  assert.deepEqual(await answer, [{ id: 8 }]);
  assert.deepEqual(sent[0], { op: 'notices', after: 7 });
});
