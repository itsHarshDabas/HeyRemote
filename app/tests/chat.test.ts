import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Chat, type Item } from '../src/lib/chat';

function make(...events: [string, object?][]) {
  const chat = new Chat(() => 1);
  for (const [type, ev] of events) chat.apply({ type, agent: 'claude', ...ev });
  return chat;
}
const brief = (i: Item) => (i.kind === 'steps' ? i.steps.map((s) => `${s.mark} ${s.text}`).join(', ') : `${i.kind}: ${i.text}`);

test('a request, its steps and the answer that is written meanwhile', () => {
  const chat = make(['transcript', { role: 'user', text: 'Fix it' }], ['activity', { text: 'Running npm test' }],
    ['partial', { text: ' Found' }], ['partial', { text: ' it.' }], ['activity', { text: 'Editing paths.ts' }], ['partial', { text: 'Done.' }]);
  assert.deepEqual(chat.items.map(brief), ['you: Fix it', 'check Ran npm test, now Editing paths.ts', 'agent: Found it. Done.']);
  chat.apply({ type: 'transcript', role: 'agent', agent: 'claude', text: 'Found it. Done.', seconds: 75 });
  assert.deepEqual(chat.items.map(brief), ['you: Fix it', 'check Ran npm test, check Edited paths.ts', 'agent: Found it. Done.']);
  const last = chat.items.at(-1)!;
  assert.ok(last.kind === 'agent' && !last.live && last.when.endsWith('took 1 min'));
  assert.equal(chat.latest?.text, 'Found it. Done.');
});

test('an unchanged row stays the same object, so it is not drawn again', () => {
  const chat = make(['transcript', { role: 'user', text: 'Hi' }], ['partial', { text: 'He' }]);
  const [first, second] = chat.items;
  chat.apply({ type: 'partial', agent: 'claude', text: 'llo' });
  assert.equal(chat.items[0], first);
  assert.notEqual(chat.items[1], second);
});

test('two agents work together', () => {
  const chat = make(['team_message', { kind: 'ask', to: 'codex', text: 'Review it' }], ['activity', { agent: 'codex', text: 'Reading auth.py' }],
    ['team_message', { kind: 'answer', agent: 'codex', to: 'claude', text: 'Fine', seconds: 4 }]);
  assert.deepEqual(chat.items.map((i) => (i.kind === 'team' ? `${i.agent} ${i.did} ${i.to}` : brief(i))),
    ['claude asked codex', 'check Read auth.py', 'codex answered claude']);
});

test('what waits, what is cut off, and what fails', () => {
  const chat = make(['transcript', { role: 'user', text: 'And then?', queued: true }]);
  const note = () => (chat.items[0].kind === 'you' ? chat.items[0].note : '');
  assert.match(note(), /waits/);
  chat.apply({ type: 'dequeued', agent: 'claude' });
  assert.equal(note(), '');
  chat.apply({ type: 'activity', agent: 'claude', text: 'Running tests' });
  chat.apply({ type: 'cancelled' });
  chat.apply({ type: 'error', message: 'Out of credit' });
  chat.apply({ type: 'error', message: 'Out of credit' });
  assert.deepEqual(chat.items.slice(1).map(brief), ['cross Running tests (stopped)', 'error: Out of credit']);
});

test('it does not grow without end', () => {
  const chat = make();
  for (let i = 0; i < 1000; i++) chat.note(String(i));
  assert.equal(chat.items.length, 300);
  assert.equal(new Set(chat.items.map((i) => i.key)).size, 300);
});
