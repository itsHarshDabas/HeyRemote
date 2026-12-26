// What HeyAgent says about its agents, and how each of them looks. The colors and icons are HeyAgent's own.
import type { Mark } from './marks';

export type PermissionMode = { id: string; label: string; available: boolean; about: string };
export type Agent = {
  name: string; label: string; type: string; wake_words?: string[]; voice?: string | null; color?: string;
  model?: string; model_name?: string; permission?: string; permission_name?: string; permissions?: PermissionMode[];
  available?: boolean; session?: { session_id?: string | null; turns?: number } | null;
};
export type Who = Agent & { color: string; icon: Mark; install: string; available: boolean };
export type Model = { id: string; label: string; about?: string; group?: string };

const TYPES: Record<string, { color: string; icon: Mark; install?: string }> = {
  'claude-code': { color: '#e07a5f', icon: 'claude', install: 'npm install -g @anthropic-ai/claude-code' },
  anthropic: { color: '#e07a5f', icon: 'claude' },
  codex: { color: '#10b981', icon: 'codex', install: 'npm install -g @openai/codex' },
  gemini: { color: '#4f8df7', icon: 'gemini', install: 'npm install -g @google/gemini-cli' },
  opencode: { color: '#f5b83d', icon: 'opencode', install: 'npm install -g opencode-ai' },
  kilo: { color: '#c9e265', icon: 'kilo', install: 'npm install -g @kilocode/cli' },
  cline: { color: '#a78bfa', icon: 'cline', install: 'npm install -g cline' },
  copilot: { color: '#94a3ff', icon: 'copilot', install: 'npm install -g @github/copilot' },
  qwen: { color: '#e06cf5', icon: 'qwen', install: 'npm install -g @qwen-code/qwen-code' },
  droid: { color: '#f97316', icon: 'droid', install: 'npm install -g droid' },
  pi: { color: '#f472b6', icon: 'pi', install: 'npm install -g @earendil-works/pi-coding-agent' },
  omp: { color: '#fb7185', icon: 'omp', install: 'npm install -g @oh-my-pi/pi-coding-agent' },
  hermes: { color: '#d6b98c', icon: 'hermes', install: "pip install 'hermes-agent[acp]'" },
  openclaw: { color: '#ef4444', icon: 'openclaw', install: 'npm install -g openclaw' },
  dsh: { color: '#22d3ee', icon: 'dsh', install: 'npm install -g @deepseek-ai/dsh' },
};
const FALLBACK = ['#f472b6', '#22d3ee', '#fb923c', '#84cc16', '#e879f9'];
const HEX = /^#[0-9a-f]{6}$/i;

export function describe(agents: Agent[], name: string): Who {
  const i = agents.findIndex((a) => a.name === name);
  const info: Agent = i < 0 ? { name, label: name || 'agent', type: '' } : agents[i];
  const type = TYPES[info.type];
  const color = info.color && HEX.test(info.color) ? info.color : undefined;
  return { ...info, label: info.label || info.name, available: info.available !== false,
           color: color ?? type?.color ?? (i < 0 ? '#7c8aa5' : FALLBACK[i % FALLBACK.length]),
           icon: type?.icon ?? 'agent', install: type?.install ?? '' };
}

const INFINITIVE: Record<string, string> = {
  running: 'run', editing: 'edit', writing: 'write', reading: 'read', searching: 'search', opening: 'open', using: 'use',
  looking: 'look', starting: 'start', updating: 'update', browsing: 'browse', working: 'work',
};
const DONE: Record<string, string> = {
  Running: 'Ran', Editing: 'Edited', Writing: 'Wrote', Reading: 'Read', Searching: 'Searched', Looking: 'Looked',
  Opening: 'Opened', Using: 'Used', Starting: 'Started', Updating: 'Updated', Browsing: 'Browsed', Checking: 'Checked',
  Working: 'Worked',
};

function firstWord(text: string): [string, string] {
  const verb = text.split(' ', 1)[0];
  return [verb, text.slice(verb.length)];
}

/** "Running npm test" -> "run npm test", for "Claude Code wants to run npm test". */
export function asRequest(text: string): string {
  const [verb, rest] = firstWord(text);
  return ((INFINITIVE[verb.toLowerCase()] ?? verb.toLowerCase()) + rest).trim();
}

/** What a question asks for, and the full text of it when the question can't show all of it.
 *  HeyAgent shortens a long command in its summary ("Running git commit -m "Fix the…"). */
export function question(summary: string, detail: string): [what: string, detail: string] {
  const [verb, rest] = firstWord(summary);
  const whole = detail.split(/\s+/).filter(Boolean).join(' ');
  const short = rest.trim().replace(/(…|\.\.\.)$/, '').split(/\s+/).join(' ');
  if (!whole || whole === short) return [asRequest(summary), ''];
  if (short && whole.startsWith(short)) return [asRequest(`${verb} this`), detail];
  return [asRequest(summary), detail];
}

/** "Running npm test" -> "Ran npm test". */
export function asDone(text: string): string {
  const [verb, rest] = firstWord(text);
  return (DONE[verb] ?? verb) + rest;
}

/** "af_heart" -> "Heart". Voices of other engines keep their own name. */
export function voiceName(voice?: string | null): string {
  if (!voice) return 'Default voice';
  if (voice.length > 3 && voice[2] === '_') {
    return voice.slice(3).split('_').map((w) => (w[0]?.toUpperCase() ?? '') + w.slice(1)).join(' ');
  }
  return voice;
}

export function wakePhrase(who: Agent): string {
  const word = who.wake_words?.[0] ?? who.name ?? 'agent';
  return 'Hey ' + word.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

/** The models that fit a search, with a heading for each kind. The agent's default comes first. */
export function modelGroups(models: Model[], search: string, label: string): { title: string; models: Model[] }[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<string, Model[]>();
  for (const m of [{ id: '', label: 'Default', about: `${label} decides`, group: '' }, ...models]) {
    const title = m.id ? m.group || label : '';
    if (!words.every((w) => `${m.id} ${m.label} ${title}`.toLowerCase().includes(w))) continue;
    groups.set(title, [...(groups.get(title) ?? []), m]);
  }
  return [...groups].map(([title, found]) => ({ title, models: found }));
}
