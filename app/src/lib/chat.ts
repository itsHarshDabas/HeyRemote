// The conversation: what you said, what the agents did and what they answered. A port of the Chat class
// of HeyAgent's page (web/static/chat.js), as a list of items instead of page elements. An item is never
// changed, only replaced, so the screen knows which rows to draw again.
import { asDone } from './agents';
import type { Ev } from './call';

export type Step = { text: string; mark: 'now' | 'check' | 'cross'; since: number };
export type Item = { key: string } & (
  | { kind: 'you'; agent: string; text: string; ts: number; toOther: boolean; note: string }
  | { kind: 'agent'; agent: string; text: string; live: boolean; when: string }
  | { kind: 'team'; agent: string; to: string; did: string; text: string; when: string }
  | { kind: 'steps'; agent: string; steps: Step[] }
  | { kind: 'note'; text: string }
  | { kind: 'error'; text: string });
type Fresh = Item extends infer T ? (T extends Item ? Omit<T, 'key'> : never) : never;

const LIMIT = 300;
const DECISIONS: Record<string, string> = {
  allow: 'You allowed it', always: 'Allowed for the rest of this call', deny: 'You said no',
  timeout: 'No answer, so it was skipped',
};

export const clock = (seconds?: number) =>
  (seconds ? new Date(seconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
const lasted = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

export class Chat {
  items: Item[] = [];
  private n = 0;
  private steps = new Map<string, string>(); // agent -> the item with what it is doing
  private reply: string | null = null; // the answer that is still being written
  private waiting: { agent: string; key: string }[] = [];
  private last = '';

  constructor(private now: () => number = () => Date.now() / 1000) {}

  clear() {
    this.items = [];
    this.steps.clear();
    this.reply = null;
    this.waiting = [];
    this.last = '';
  }

  private add(item: Fresh, before: string | null = null): string {
    const key = `i${++this.n}`;
    const at = before ? this.items.findIndex((i) => i.key === before) : -1;
    const next = [...this.items];
    next.splice(at < 0 ? next.length : at, 0, { ...item, key } as Item);
    this.items = next.slice(-LIMIT);
    return key;
  }

  private change<K extends Item['kind']>(key: string, kind: K, edit: (i: Extract<Item, { kind: K }>) => object) {
    this.items = this.items.map((i) => (i.key === key && i.kind === kind
      ? ({ ...i, ...edit(i as Extract<Item, { kind: K }>) } as Item) : i));
  }

  apply(ev: Ev) {
    const t = ev.type;
    if (t === 'team_message') this.team(ev);
    else if (t === 'transcript') ev.role === 'user' ? this.said(ev) : this.answered(ev);
    else if (t === 'activity') ev.team || this.step(ev);
    else if (t === 'wake') this.note(`${ev.label ?? ev.agent} is on the line`);
    else if (t === 'sleep') {
      this.abandon('stopped');
      this.sent(null, 'not sent');
      this.note('Call ended');
    } else if (t === 'error') this.failed(String(ev.message ?? 'Something went wrong.'));
    else if (t === 'cancelled') this.abandon('stopped');
    else if (t === 'approval_result' && !ev.auto) this.note(DECISIONS[ev.decision] ?? String(ev.decision));
    else if (ev.replay) return; // the rest only matters while it happens
    else if (t === 'partial') this.write(ev);
    else if (t === 'dequeued') this.sent(ev.agent, ev.dropped ? 'not sent' : '');
    else if (t === 'log' && ev.message && !/^(HeyAgent ready|Downloading|Loading|Web page)/.test(ev.message)) {
      this.note(ev.message);
    }
  }

  private said(ev: Ev) {
    const waits = ev.queued && !ev.replay;
    const key = this.add({ kind: 'you', agent: ev.agent, text: String(ev.text ?? ''), ts: Number(ev.ts) || 0,
                           toOther: !!this.last && this.last !== ev.agent, note: waits ? "waits until it's done" : '' });
    this.last = ev.agent;
    if (waits) this.waiting.push({ agent: ev.agent, key });
  }

  /** What waited for an agent is on its way or, with a note, never will be. */
  sent(agent: string | null, note = '') {
    this.waiting = this.waiting.filter((w) => {
      if (agent && w.agent !== agent) return true;
      this.change(w.key, 'you', () => ({ note }));
      return false;
    });
  }

  private step(ev: Ev) {
    const step: Step = { text: String(ev.text ?? ''), mark: 'now', since: this.now() };
    const key = this.steps.get(ev.agent);
    if (!key) this.steps.set(ev.agent, this.add({ kind: 'steps', agent: ev.agent, steps: [step] }, this.reply));
    else this.change(key, 'steps', (i) => ({ steps: [...settled(i.steps, 'check'), step] }));
  }

  private begin(agent: string): string {
    this.last = agent;
    return this.add({ kind: 'agent', agent, text: '', live: true, when: '' });
  }

  /** A piece of an answer that is still being written. */
  private write(ev: Ev) {
    const text = String(ev.text ?? '');
    if (!this.reply) this.reply = this.begin(ev.agent);
    this.change(this.reply, 'agent', (i) => ({
      // Whole messages come without a space between them.
      text: !i.text ? text.trimStart() : i.text + (/[.!?]$/.test(i.text) && /^\p{Lu}/u.test(text) ? ' ' : '') + text,
    }));
  }

  private answered(ev: Ev) {
    this.finish('check', '', ev.agent);
    const open = this.items.find((i) => i.key === this.reply);
    const text = String(ev.text || (open?.kind === 'agent' ? open.text : '') || '');
    if (!text) return;
    const key = this.reply ?? this.begin(ev.agent);
    this.reply = null;
    const when = clock(ev.ts) + (ev.seconds != null ? `, took ${lasted(ev.seconds)}` : '');
    this.change(key, 'agent', () => ({ text, live: false, when }));
  }

  /** What one agent asked another, or its answer. */
  private team(ev: Ev) {
    this.finish('check', '', ev.agent);
    this.add({ kind: 'team', agent: ev.agent, to: ev.to, text: String(ev.text ?? ''),
               did: ev.kind === 'ask' ? 'asked' : ev.failed ? "couldn't help" : 'answered',
               when: ev.seconds != null ? `took ${lasted(ev.seconds)}` : clock(ev.ts) });
  }

  private finish(mark: 'check' | 'cross', note = '', agent: string | null = null) {
    for (const [name, key] of this.steps) {
      if (agent && name !== agent) continue;
      this.change(key, 'steps', (i) => ({ steps: settled(i.steps, mark, note) }));
      this.steps.delete(name);
    }
  }

  /** The turn ended without a finished answer. */
  abandon(why: string) {
    this.finish('cross', why);
    if (this.reply) this.change(this.reply, 'agent', () => ({ live: false, when: why }));
    this.reply = null;
  }

  note(text: string) {
    this.add({ kind: 'note', text });
  }

  failed(text: string) {
    this.abandon('failed');
    const last = this.items[this.items.length - 1];
    if (last?.kind === 'error' && last.text === text) return;
    this.add({ kind: 'error', text });
  }

  /** The last thing somebody said, for the closed conversation. */
  get latest(): Extract<Item, { kind: 'you' | 'agent' }> | null {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if ((it.kind === 'you' || it.kind === 'agent') && it.text) return it;
    }
    return null;
  }
}

function settled(steps: Step[], mark: 'check' | 'cross', note = ''): Step[] {
  return steps.map((s) => (s.mark !== 'now' ? s
    : { ...s, mark, text: mark === 'check' ? asDone(s.text) : `${s.text} (${note})` }));
}
