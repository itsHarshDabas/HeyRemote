import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Call } from '../src/lib/call';

const AGENTS = [
  { name: 'claude', label: 'Claude Code', type: 'claude-code', wake_words: ['claude'], available: true },
  { name: 'codex', label: 'Codex', type: 'codex', available: true },
  { name: 'gemini', label: 'Gemini', type: 'gemini', available: false },
];

function make(hello: object = {}) {
  const clock = { t: 1000 };
  const call = new Call(() => clock.t);
  call.connect({ type: 'hello', state: 'idle', selected: 'claude', agents: AGENTS, ...hello });
  const see = (type: string, ev: object = {}) => call.apply({ type, ...ev });
  return { call, clock, see };
}

test('a whole call, from asleep to hanging up', () => {
  const { call, clock, see } = make();
  assert.equal(call.mood, 'idle');
  assert.match(call.line.text, /say “Hey Claude” near your PC/);
  see('wake', { agent: 'claude' });
  see('state', { state: 'listening', agent: 'claude' });
  assert.equal(call.line.title, 'Listening');
  see('transcript', { role: 'user', agent: 'claude', text: 'Run the tests' });
  see('state', { state: 'thinking', agent: 'claude' });
  assert.deepEqual([call.line.title, call.line.text, call.line.tone], ['Thinking', 'Run the tests', 'said']);
  see('activity', { agent: 'claude', text: 'Running npm test' });
  assert.deepEqual([call.line.title, call.line.text], ['Working', 'Running npm test']);
  clock.t += 65;
  assert.equal(call.busyFor, 65);
  assert.deepEqual(call.stop?.send, { cmd: 'stop', cancel: true });
  see('speaking', { text: 'All of them pass.', seconds: 2 }); // the words can come before the state
  see('state', { state: 'speaking', agent: 'claude' });
  assert.equal(call.line.text, 'All of them pass.');
  clock.t += 1;
  assert.equal(call.spoken, 0.5);
  assert.deepEqual(call.stop?.send, { cmd: 'stop' });
  see('sleep');
  see('state', { state: 'idle', agent: null });
  assert.equal(call.mood, 'idle');
  assert.equal(call.stop, null);
});

test('what happened before the phone looked is not happening now', () => {
  const { call, see } = make();
  see('approval', { id: 'old', agent: 'claude', summary: 'Running rm -rf build', replay: true });
  see('state', { state: 'thinking', agent: 'claude', replay: true });
  assert.equal(call.mood, 'idle');
});

test('a question counts down by the clock of the PC', () => {
  const { call, clock, see } = make();
  call.skew = 3600; // the phone is an hour behind
  see('approval', { id: 'a', agent: 'codex', summary: 'Running git push', expires: Date.now() / 1000 + 3600 + 60 });
  assert.equal(call.mood, 'approval');
  assert.ok(Math.abs(call.approval!.seconds - 60) < 2);
  clock.t += 30;
  assert.ok(Math.abs(call.timeLeft - 0.5) < 0.05);
  see('approval_result', { id: 'another one', decision: 'deny' });
  assert.equal(call.mood, 'approval');
  see('approval_result', { id: 'a', decision: 'allow' });
  assert.equal(call.mood, 'idle');
});

test('an open question is there right after connecting', () => {
  assert.equal(make({ approval: { id: 'a', agent: 'claude', summary: 'Editing auth.py' } }).call.approval?.id, 'a');
});

test('a recording from the phone shows until the PC has its words, or gives up', () => {
  for (const end of [['transcript', { role: 'user', agent: 'claude', text: 'Hi' }], ['error', { message: 'No Whisper' }]] as const) {
    const { call, see } = make();
    call.sentVoice();
    see('wake', { agent: 'claude' });
    see('state', { state: 'listening', agent: 'claude' });
    assert.equal(call.mood, 'transcribing');
    see(...end);
    assert.equal(call.mood, 'listening');
  }
  const { call, clock } = make();
  call.sentVoice();
  clock.t += 60;
  assert.equal(call.mood, 'idle');
});

test('an error is shown for a while, and not on the next agent', () => {
  const { call, clock, see } = make();
  see('error', { message: 'Claude Code: not signed in' });
  assert.deepEqual([call.line.title, call.line.text], ["That didn't work", 'Claude Code: not signed in']);
  call.pick('codex');
  assert.equal(call.line.title, 'Asleep');
  see('error', { message: 'x' });
  clock.t += 60;
  assert.equal(call.line.title, 'Asleep');
});

test('picking an agent moves a call along, and only then', () => {
  const { call } = make();
  assert.deepEqual(call.pick('codex'), [{ cmd: 'select', agent: 'codex' }]);
  assert.deepEqual(call.pick('codex'), []);
  assert.deepEqual(call.pick('nobody'), []);
  call.active = 'codex';
  assert.deepEqual(call.pick('claude'), [{ cmd: 'select', agent: 'claude' }, { cmd: 'talk', agent: 'claude' }]);
});

test('an agent that is not installed says how to get it', () => {
  const { call } = make({ selected: 'gemini' });
  assert.equal(call.line.title, "Gemini isn't installed");
  assert.match(call.line.text, /npm install/);
});

test('one agent working for another', () => {
  const { call, see } = make({ state: 'thinking', active: 'claude' });
  see('team_message', { kind: 'ask', agent: 'claude', to: 'codex', text: 'Review auth.py' });
  assert.equal(call.line.title, 'Working with Codex');
  see('team_message', { kind: 'answer', agent: 'codex', to: 'claude', text: 'Looks good' });
  assert.equal(call.helper, null);
});

test('muting silences the meter and shows, but not over an agent that talks', () => {
  const { call, see } = make();
  see('level', { value: 0.06, voice: 0.13 });
  assert.deepEqual([call.level, call.voice], [1, 1]);
  see('state', { state: 'listening', agent: 'claude', muted: true });
  see('level', { value: 0.06, voice: 0 });
  assert.deepEqual([call.mood, call.level], ['muted', 0]);
  see('state', { state: 'speaking', agent: 'claude', muted: true });
  assert.equal(call.mood, 'speaking');
});
