// Turns HeyAgent's event stream (relayed by HeyRemote) into screen state, like HeyAgent's own TUI.

export type Agent = { name: string; label: string; type: string; voice?: string | null; available?: boolean };
export type ChatMsg = { id: string; role: 'user' | 'agent' | 'system' | 'error'; agent?: string; text: string;
                        queued?: boolean };
export type Approval = { id: string; agent: string; label: string; tool: string; summary: string; detail: string };

export type HAState = {
  relay: boolean;            // HeyRemote is attached to a running HeyAgent
  state: string;             // idle / listening / thinking / speaking / approval
  active: string | null;
  selected: string | null;
  muted: boolean;
  agents: Agent[];
  voices: Record<string, string>;
  approval: Approval | null;
  messages: ChatMsg[];
  partial: string;
  activity: string;
  level: number;
  version?: string;
};

export const initialHA: HAState = {
  relay: false, state: 'offline', active: null, selected: null, muted: false, agents: [], voices: {},
  approval: null, messages: [], partial: '', activity: '', level: 0,
};

export const AGENT_COLORS: Record<string, string> = {
  'claude-code': '#e07a5f', anthropic: '#e07a5f', codex: '#10b981', gemini: '#4f8df7', opencode: '#f5b83d',
  cline: '#a78bfa',
};

export const STATE_LABEL: Record<string, string> = {
  idle: 'Sleeping', listening: 'Listening', hearing: 'Hearing you', thinking: 'Thinking', speaking: 'Speaking',
  approval: 'Needs your OK', offline: 'Offline',
};

let seq = 0;
const mid = () => `m${++seq}`;

function push(s: HAState, m: Omit<ChatMsg, 'id'>): HAState {
  // the daemon replays recent history on attach: skip exact repeats
  const last = s.messages[s.messages.length - 1];
  if (last && last.role === m.role && last.text === m.text) return s;
  return { ...s, messages: [...s.messages.slice(-199), { ...m, id: mid() }] };
}

function fromSnapshot(s: HAState, ev: any): HAState {
  return {
    ...s,
    state: ev.state ?? s.state,
    active: ev.active !== undefined ? ev.active : s.active,
    selected: ev.selected ?? s.selected,
    muted: ev.muted ?? s.muted,
    agents: Array.isArray(ev.agents) ? ev.agents : s.agents,
    voices: ev.voices && typeof ev.voices === 'object' ? ev.voices : s.voices,
    approval: ev.approval !== undefined ? ev.approval : s.approval,
    version: ev.version ?? s.version,
  };
}

export function reduceHA(s: HAState, ev: any): HAState {
  switch (ev?.type) {
    case 'relay':
      return ev.connected ? { ...s, relay: true } : { ...initialHA, messages: s.messages, relay: false };
    case 'hello':
      return fromSnapshot({ ...s, relay: true, messages: [] }, ev);
    case 'snapshot':
      return fromSnapshot(s, ev);
    case 'state':
      return { ...s, state: ev.state, active: ev.agent ?? null, selected: ev.selected ?? s.selected,
               muted: !!ev.muted, partial: ev.state === 'thinking' ? s.partial : '' };
    case 'transcript':
      return push({ ...s, partial: ev.role === 'agent' ? '' : s.partial, activity: ev.role === 'agent' ? '' : s.activity },
                  { role: ev.role === 'user' ? 'user' : 'agent', agent: ev.agent, text: String(ev.text ?? ''),
                    queued: ev.queued });
    case 'partial':
      return { ...s, partial: (s.partial + ' ' + String(ev.text ?? '')).trim().slice(-600) };
    case 'activity':
      return { ...s, activity: String(ev.text ?? '') };
    case 'approval':
      return { ...s, state: 'approval', approval: { id: ev.id, agent: ev.agent, label: ev.label, tool: ev.tool,
                                                    summary: ev.summary, detail: ev.detail } };
    case 'approval_result':
      return s.approval && s.approval.id === ev.id ? { ...s, approval: null } : s;
    case 'error':
      return push(s, { role: 'error', text: String(ev.message ?? 'Something went wrong') });
    case 'wake':
      return { ...s, active: ev.agent, selected: ev.agent };
    case 'level':
      return { ...s, level: Number(ev.value) || 0 };
    default:
      return s;
  }
}

export function agentColor(agents: Agent[], name?: string | null): string {
  const a = agents.find((x) => x.name === name);
  return (a && AGENT_COLORS[a.type]) || '#22d3ee';
}
