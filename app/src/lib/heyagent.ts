// HeyAgent as this phone sees it: its events in, what is on the screen out, commands back.
import type { Model } from './agents';
import { Call, type Cmd, type Ev } from './call';
import { Chat } from './chat';

export type Offer = { agent: string; model: string; models: Model[]; loading: boolean; local_servers: string[] };

const REDRAW_MS = 50; // a reply comes in as hundreds of small pieces

export class HeyAgent {
  call = new Call();
  chat = new Chat();
  offer: Offer | null = null; // the models of the agent whose list was asked for
  attached = false; // the PC is connected to a running HeyAgent
  goneSince = Date.now(); // it takes the PC a moment to find it
  ended = 0; // calls that ended while we looked, so the bubble can pop
  version = 0; // goes up with every change, for useSyncExternalStore
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private send: (cmd: Cmd) => boolean) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  changed = () => {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.version++;
      this.listeners.forEach((fn) => fn());
    }, REDRAW_MS);
  };

  handle(ev: Ev) {
    if (ev.type === 'level') return this.call.apply(ev); // the bubble looks at it with every picture it draws
    if (ev.type === 'relay') {
      if (ev.connected) this.attached = true;
      else this.gone();
    } else if (ev.type === 'hello') {
      this.attached = true;
      this.chat.clear();
      this.call.connect(ev);
    } else if (ev.type === 'models') {
      if (this.offer?.agent === ev.agent) this.offer = ev as unknown as Offer;
    } else {
      if (ev.type === 'sleep' && !ev.replay) this.ended++;
      this.call.apply(ev);
      this.chat.apply(ev);
    }
    this.changed();
  }

  /** HeyAgent stopped, or the PC is out of reach. */
  gone() {
    if (this.attached) this.goneSince = Date.now();
    this.attached = false;
    this.offer = null;
    if (!this.call.connected) return this.changed();
    if (this.call.active) this.ended++;
    this.call.disconnect();
    this.chat.abandon('stopped');
    this.chat.sent(null, 'not sent');
    this.changed();
  }

  do(...cmds: Cmd[]): boolean {
    const ok = cmds.map((c) => this.send(c)).every(Boolean);
    this.changed();
    return ok;
  }

  pick(name: string) {
    this.do(...this.call.pick(name));
  }

  askModels(refresh = false) {
    const who = this.call.agent();
    this.offer = { agent: who.name, model: who.model ?? '', loading: true, local_servers: this.offer?.local_servers ?? [],
                   models: refresh && this.offer?.agent === who.name ? this.offer.models : [] };
    this.do({ cmd: 'models', agent: who.name, refresh });
  }

  /** Answer the open question. The PC confirms it, but the question goes away at once: a second tap
   *  must not land on the next one. */
  decide(decision: 'allow' | 'always' | 'deny') {
    const q = this.call.approval;
    if (!q) return;
    if (this.do({ cmd: 'approval_decide', id: q.id, decision })) this.call.approval = null;
  }
}
