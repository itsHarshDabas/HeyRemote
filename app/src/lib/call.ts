// What is going on in HeyAgent right now, worked out from its events. A port of the Call class of
// HeyAgent's page (web/static/model.js), so the phone and the page always tell the same story.
// Nothing here touches the screen: tests/ runs it in Node. Times are in seconds.
import { type Agent, describe, wakePhrase, type Who } from './agents';

export type Mood = 'offline' | 'muted' | 'idle' | 'listening' | 'hearing' | 'transcribing' | 'thinking' | 'speaking'
  | 'approval';
export type Line = { title: string; text: string; tone: 'hint' | 'spoken' | 'said' | 'code' };
export type Approval = { id: string; agent: string; label?: string; tool?: string; summary?: string; detail?: string;
                         once?: boolean; expires?: number; at: number; seconds: number };
export type Cmd = { cmd: string; [key: string]: unknown };
export type Ev = { type: string; replay?: boolean; [key: string]: any };

const FULL_SCALE_MIC = 0.06; // loudness (RMS) that counts as fully loud
const FULL_SCALE_VOICE = 0.13;
const HEARING_MAX_S = 12; // stop showing "hearing you" if no end of speech ever arrives
const SAID_S = 6; // how long your own words stay up while the agent hasn't started
const REMARK_S = 5;
const ERROR_S = 9;
const SENT_MAX_S = 20; // the PC needs a while for its first recording, it loads Whisper then

export class Call {
  connected = false;
  agents: Agent[] = [];
  voices: Record<string, string> = {};
  selected = '';
  active: string | null = null;
  state = 'offline';
  muted = false;
  mic = true;
  version = '';
  level = 0; // 0..1, how loud the PC's microphone is
  voice = 0; // 0..1, how loud the agent is
  workingSince = 0;
  approval: Approval | null = null;
  skew = 0; // the PC's clock minus the phone's
  hearing = false;
  transcribing = false;
  hearingAt = 0;
  caption = '';
  spokenAt = 0;
  spokenFor = 0;
  said = { text: '', until: 0 };
  remark = { title: '', text: '', until: 0 };
  sentUntil = 0; // a recording from this phone is on its way to becoming words
  activity = '';
  helper: string | null = null; // the agent that works for the one you talk to

  constructor(private now: () => number = () => Date.now() / 1000) {}

  /** Forget everything that only matters while it happens. */
  private quiet() {
    this.hearing = this.transcribing = false;
    this.hearingAt = this.spokenAt = this.spokenFor = 0;
    this.caption = this.activity = '';
    this.said = { text: '', until: 0 };
    this.remark = { title: '', text: '', until: 0 };
    this.sentUntil = 0;
    this.helper = null;
  }

  // ---------------------------------------------------------------- the link
  connect(hello: Ev) {
    this.quiet();
    this.connected = true;
    this.version = hello.version ?? '';
    this.agents = Array.isArray(hello.agents) ? hello.agents : [];
    this.voices = hello.voices ?? {};
    this.selected = hello.selected || this.agents[0]?.name || '';
    this.active = hello.active ?? null;
    this.state = hello.state ?? 'idle';
    this.muted = !!hello.muted;
    this.mic = hello.mic !== false;
    this.workingSince = this.state === 'thinking' ? this.now() : 0;
    this.approval = null;
    if (hello.approval) this.ask(hello.approval);
  }

  disconnect() {
    this.quiet();
    this.connected = false;
    this.state = 'offline';
    this.active = this.approval = null;
    this.level = this.voice = 0;
  }

  private ask(q: any) {
    if (this.approval?.id === q.id) return;
    const seconds = q.expires ? q.expires - (Date.now() / 1000 + this.skew) : 0;
    this.approval = { ...q, at: this.now(), seconds: Math.max(1, seconds) };
  }

  apply(ev: Ev) {
    const t = ev.type;
    const now = this.now();
    if (t === 'level') {
      this.level = this.muted ? 0 : Math.min(1, (ev.value || 0) / FULL_SCALE_MIC);
      this.voice = Math.min(1, (ev.voice || 0) / FULL_SCALE_VOICE);
      return;
    }
    if (ev.replay) return; // what happened before this phone looked
    if (t === 'state') {
      this.state = ev.state ?? this.state;
      this.active = ev.agent ?? null;
      this.muted = !!ev.muted;
      if (ev.selected) this.selected = ev.selected;
      if (this.muted) this.level = 0;
      const waiting = this.state === 'idle' || this.state === 'listening';
      if (!waiting || this.muted) this.hearing = this.transcribing = false;
      if (!waiting) this.sentUntil = 0;
      if (waiting) {
        this.workingSince = 0;
        this.activity = '';
        this.helper = null;
        this.said.until = 0;
      } else if (this.state === 'thinking' && !this.workingSince) this.workingSince = now;
      // The words can arrive just before the news that somebody speaks, so only old ones are dropped.
      else if (this.state === 'speaking' && now > this.spokenAt + this.spokenFor) this.caption = '';
    } else if (t === 'snapshot') {
      this.mic = ev.mic ?? this.mic;
      this.agents = ev.agents ?? this.agents;
      this.voices = ev.voices ?? this.voices;
    } else if (t === 'speaking') {
      this.caption = String(ev.text ?? '');
      this.spokenAt = now;
      this.spokenFor = Number(ev.seconds) || 0;
      this.said.until = 0;
    } else if (t === 'user_speaking' || t === 'barge_in') {
      this.hearing = true;
      this.transcribing = false;
      this.hearingAt = now;
      this.caption = '';
      this.said.until = this.remark.until = 0;
    } else if (t === 'user_quiet') {
      this.hearing = false;
      this.transcribing = !!ev.transcribing;
      this.hearingAt = now;
    } else if (t === 'ignored' || t === 'wake' || t === 'sleep') {
      this.hearing = this.transcribing = false;
      if (t === 'wake') this.active = this.selected = ev.agent; // moving a call to another agent changes no state
      if (t === 'ignored') this.remark = { title: '', text: `Heard “${ev.text ?? ''}”, but no wake word.`, until: now + REMARK_S };
    } else if (t === 'transcript' && ev.role === 'user') {
      this.hearing = this.transcribing = false;
      this.sentUntil = 0;
      if (!ev.queued) this.said = { text: String(ev.text ?? ''), until: now + SAID_S };
    } else if (t === 'activity') {
      if (ev.team) return; // the same as the team_message that follows
      this.activity = String(ev.text ?? '');
      this.said.until = 0;
    } else if (t === 'team_message') {
      this.helper = ev.kind === 'ask' ? ev.to : null;
      this.activity = ev.kind === 'ask' ? String(ev.text ?? '') : '';
      this.said.until = 0;
    } else if (t === 'log' && /^(Downloading|Loading)/.test(ev.message ?? '')) {
      this.remark = { title: '', text: ev.message, until: now + 20 };
    } else if (t === 'error') {
      this.sentUntil = 0;
      this.remark = { title: "That didn't work", text: String(ev.message ?? ''), until: now + ERROR_S };
    } else if (t === 'approval') {
      this.ask(ev);
    } else if (t === 'approval_result' && this.approval?.id === ev.id) {
      this.approval = null;
      this.sentUntil = 0;
    }
  }

  /** This phone sent a recording. HeyAgent only says so once it knows the words. */
  sentVoice() {
    this.sentUntil = this.now() + SENT_MAX_S;
    this.remark.until = 0;
  }

  // ---------------------------------------------------------------- agents
  /** The agent on the line, or the one a message would go to. */
  get focus(): string {
    return this.active || this.selected;
  }

  agent(name = this.focus): Who {
    return describe(this.agents, name);
  }

  // ---------------------------------------------------------------- what to show
  get mood(): Mood {
    if (!this.connected) return 'offline';
    if (this.approval) return 'approval';
    if (this.state === 'thinking' || this.state === 'speaking') return this.state; // muting is about the mic
    if (this.sentUntil > this.now()) return 'transcribing';
    if (this.muted) return 'muted';
    if (this.hearing || this.transcribing) {
      if (this.now() - this.hearingAt < HEARING_MAX_S) return this.hearing ? 'hearing' : 'transcribing';
      this.hearing = this.transcribing = false;
    }
    return this.state === 'idle' ? 'idle' : 'listening';
  }

  /** The two lines under the bubble. */
  get line(): Line {
    const mood = this.mood;
    const who = this.agent();
    const now = this.now();
    const hint = (title: string, text: string): Line => ({ title, text, tone: 'hint' });
    if (mood === 'offline') return hint('Not running', '');
    if (mood === 'approval') return hint('Needs your OK', '');
    if (mood === 'speaking') return { title: 'Speaking', text: this.caption, tone: 'spoken' };
    if (this.said.until > now) {
      return { title: mood === 'thinking' ? 'Thinking' : 'You said', text: this.said.text, tone: 'said' };
    }
    if (mood === 'thinking' && this.helper) return hint(`Working with ${this.agent(this.helper).label}`, this.activity);
    if (mood === 'thinking') return hint(this.activity ? 'Working' : 'Thinking', this.activity);
    if (this.remark.until > now && mood !== 'hearing') {
      return hint(this.remark.title || (mood === 'idle' ? 'Asleep' : 'Listening'), this.remark.text);
    }
    if (mood === 'hearing') return hint('Hearing you', '');
    if (mood === 'transcribing') return hint('Got it', this.sentUntil > now ? 'Your PC is turning it into words.' : '');
    if (mood === 'listening') {
      return hint(this.mic ? 'Listening' : 'On the line', this.mic ? 'Your PC hears you. Just talk.' : 'Hold the button and talk.');
    }
    if (!who.available) return { title: `${who.label} isn't installed`, text: who.install, tone: 'code' };
    if (mood === 'muted') return hint('Muted', "Your PC's microphone is off.");
    return hint('Asleep', this.mic ? `Hold the button, or say “${wakePhrase(who)}” near your PC.` : 'Hold the button and talk.');
  }

  /** How much of the caption was spoken so far, 0 to 1. */
  get spoken(): number {
    return this.spokenFor > 0 ? Math.min(1, (this.now() - this.spokenAt) / this.spokenFor) : 1;
  }

  /** How long the agent has been working, in whole seconds. */
  get busyFor(): number {
    return this.workingSince ? Math.floor(this.now() - this.workingSince) : 0;
  }

  /** The part of the time to answer that is left, 1 to 0. */
  get timeLeft(): number {
    return this.approval ? Math.max(0, 1 - (this.now() - this.approval.at) / this.approval.seconds) : 0;
  }

  /** What ends the turn that is going on, if there is one. */
  get stop(): { label: string; send: Cmd } | null {
    if (this.mood === 'speaking') return { label: 'Interrupt', send: { cmd: 'stop' } };
    if (this.mood === 'thinking') return { label: 'Stop', send: { cmd: 'stop', cancel: true } };
    return null;
  }

  /** Switch to an agent. In a call the call moves along, so you keep talking without saying its name. */
  pick(name: string): Cmd[] {
    if (!this.agents.some((a) => a.name === name) || name === this.focus) return [];
    this.selected = name;
    this.remark.until = 0;
    if (!this.active) return [{ cmd: 'select', agent: name }];
    this.active = name;
    return [{ cmd: 'select', agent: name }, { cmd: 'talk', agent: name }];
  }
}
