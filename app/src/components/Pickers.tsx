// What an agent goes by: its model, what it may do, its voice, and a fresh start.
import { RefreshCw, Search } from 'lucide-react-native';
import { ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Model, modelGroups, voiceName } from '../lib/agents';
import type { HeyAgent } from '../lib/heyagent';
import { useHeyAgent, usePc } from '../lib/usePc';
import { buzz, FONTS, Icon, Press, T, usePaper } from '../theme';
import { Chip } from './Chip';
import { Button, Choice, Sheet } from './Sheet';

export type Picker = 'model' | 'permission' | 'voice' | 'session' | null;
type Props = { open: boolean; onClose: () => void };

/** What a phone can ask of this PC. A HeyRemote from before 0.2 doesn't know models and permissions. */
export function useCan(cmd: string): boolean {
  const { ready } = usePc();
  return !!ready?.heyagent.commands?.includes(cmd);
}

/** The settings of the agent in focus, as a row of buttons. `glass` is for on the colored room. */
export function Settings({ onPick, glass }: { onPick: (p: Picker) => void; glass?: { on: string; back: string } }) {
  const { call } = useHeyAgent();
  const p = usePaper();
  const who = call.agent();
  if (!call.connected || !call.agents.length) return null;
  const on = glass?.on ?? p.ink;
  const tint = glass?.on ?? p.accent;
  const back = glass?.back ?? p.raised;
  const free = who.permission === 'approve-all';
  const model = who.model_name || 'Default model';
  const pill = (key: Exclude<Picker, null>, icon: ReactNode, text: string, label: string, warn = false) => (
    <Press key={key} label={label} onPress={() => onPick(key)}
           style={[s.pill, { backgroundColor: warn && glass ? '#fbbf24' : back }]}>
      {icon}
      <T size={14} w={600} numberOfLines={1} color={warn ? (glass ? '#2a1800' : p.warn) : on} style={{ maxWidth: 150 }}>{text}</T>
    </Press>
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: 8, paddingHorizontal: 16, flexGrow: 1, justifyContent: glass ? 'center' : 'flex-start' }}>
      {who.model === undefined ? null : pill('model', <Icon name="model" size={18} color={tint} />, model, `Model: ${model}`)}
      {who.permissions?.length ? pill('permission',
        <Icon name="permission" size={18} color={free ? (glass ? '#2a1800' : p.warn) : tint} />,
        who.permission_name || 'Permissions', `What it may do: ${who.permission_name}`, free) : null}
      {Object.keys(call.voices).length ? pill('voice', <Icon name="voice" size={18} color={tint} />, voiceName(who.voice),
        `Voice: ${voiceName(who.voice)}`) : null}
      {pill('session', <Icon name="new" size={18} color={tint} />, 'New session', 'New session')}
    </ScrollView>
  );
}

function TooOld({ what }: { what: string }) {
  const p = usePaper();
  return (
    <View style={{ paddingHorizontal: 22, gap: 12, paddingBottom: 10 }}>
      <T color={p.soft}>The HeyRemote on your PC is too old to {what} from here. Update it there, then restart it:</T>
      <T mono selectable size={14} style={[s.code, { backgroundColor: p.raised }]}>
        pip install -U heyremote{'\n'}heyremote restart
      </T>
    </View>
  );
}

// ------------------------------------------------------------------ models
export function ModelSheet({ open, onClose }: Props) {
  const ha = useHeyAgent();
  const p = usePaper();
  const can = useCan('set_model');
  const [search, setSearch] = useState('');
  const who = ha.call.agent();
  const offer = ha.offer?.agent === who.name ? ha.offer : null;

  useEffect(() => {
    if (!open || !can) return;
    setSearch('');
    ha.askModels();
  }, [open, can, ha, who.name]);

  const typed = search.trim();
  const models = offer?.models ?? [];
  const groups = modelGroups(models, typed, who.label);
  const custom = typed && !/\s/.test(typed) && !models.some((m) => m.id === typed);
  const use = (id: string) => {
    if (id !== (offer?.model ?? who.model ?? '')) ha.do({ cmd: 'set_model', agent: who.name, model: id });
    buzz('light');
    onClose();
  };
  const local = offer?.local_servers.length ?? 0;
  const note = !offer || offer.loading ? `Asking ${who.label} which models it has…`
    : !local ? `${who.label} can't run on Ollama or LM Studio.`
      : models.some((m) => /^(ollama|lmstudio):/.test(m.id)) ? 'A local model needs a large context window. 64k is a good start.'
        : 'To use a local model, start Ollama or LM Studio on your PC, then refresh.';

  return (
    <Sheet open={open} onClose={onClose} title={`A model for ${who.label}`} color={who.color} tall={can}>
      {!can ? <TooOld what="switch models" /> : (
        <View style={{ flex: 1 }}>
          <View style={[s.search, { backgroundColor: p.raised }]}>
            <Search size={18} color={p.soft} />
            <TextInput value={search} onChangeText={setSearch} placeholder="Search, or type a model's name"
                       placeholderTextColor={p.soft} autoCapitalize="none" autoCorrect={false} returnKeyType="done"
                       accessibilityLabel="Search models" style={[s.input, { color: p.ink }]} />
          </View>
          <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
            {groups.map((g) => (
              <View key={g.title || 'default'}>
                {g.title ? <T size={14} w={700} color={p.soft} style={s.group}>{g.title}</T> : null}
                {g.models.map((m: Model) => (
                  <Choice key={m.id || 'default'} title={m.label} about={m.about} on={m.id === (offer?.model ?? who.model ?? '')}
                          onPress={() => use(m.id)} />
                ))}
              </View>
            ))}
            {custom ? <Choice title={typed} about="Use this name as it is" onPress={() => use(typed)} /> : null}
          </ScrollView>
          <View style={s.note}>
            {!offer || offer.loading ? <ActivityIndicator size="small" color={p.accent} /> : (
              <Press label="Refresh the list" onPress={() => ha.askModels(true)}><RefreshCw size={18} color={p.accent} strokeWidth={2.4} /></Press>
            )}
            <T size={14} color={p.soft} style={{ flex: 1 }}>{note}</T>
          </View>
        </View>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------------ permissions
export function PermissionSheet({ open, onClose }: Props) {
  const ha = useHeyAgent();
  const { ready } = usePc();
  const p = usePaper();
  const can = useCan('set_permission');
  const [sure, setSure] = useState(false);
  const who = ha.call.agent();
  useEffect(() => setSure(false), [open]);

  const use = (mode: string) => {
    if (mode !== (who.permission ?? '')) ha.do({ cmd: 'set_permission', agent: who.name, mode });
    buzz(mode === 'approve-all' ? 'ask' : 'light');
    onClose();
  };
  const kept = ready?.heyagent.approve_all === false;

  return (
    <Sheet open={open} onClose={onClose} color={who.color} title={sure ? 'Let it do everything?' : `What ${who.label} may do`}>
      {!can ? <TooOld what="change permissions" /> : sure ? (
        <View style={{ paddingHorizontal: 22, gap: 16 }}>
          <T color={p.soft}>
            {who.label} will change files and run any command on your PC without asking you first, until you pick another
            permission.
          </T>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Cancel" kind="plain" onPress={() => setSure(false)} style={{ flex: 1 }} />
            <Button title="Approve all" kind="bad" onPress={() => use('approve-all')} style={{ flex: 1.3 }} />
          </View>
        </View>
      ) : (
        <ScrollView>
          {(who.permissions ?? []).map((m) => {
            const free = m.id === 'approve-all';
            const possible = m.available && !(free && kept);
            return (
              <Choice key={m.id || 'own'} title={m.label} on={m.id === (who.permission ?? '')} disabled={!possible} danger={free}
                      about={!m.available ? `Not possible. ${m.about}` : free && kept
                        ? 'This PC only lets you turn this on at the PC itself.' : m.about}
                      onPress={() => (free && who.permission !== 'approve-all' ? setSure(true) : use(m.id))} />
            );
          })}
        </ScrollView>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------------ voices
export function VoiceSheet({ open, onClose }: Props) {
  const ha = useHeyAgent();
  const p = usePaper();
  const { call } = ha;
  const who = call.agent();
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => setPick(null), [open]);
  const now = pick ?? who.voice;

  const leave = () => {
    if (pick) ha.do({ cmd: 'stop' }); // don't finish the sample
    onClose();
  };
  return (
    <Sheet open={open} onClose={leave} title={`A voice for ${who.label}`} about="Tap one to hear it on your PC." color={who.color} tall
           footer={(
             <Button title={pick && pick !== who.voice ? `Use ${voiceName(pick)}` : 'Done'} style={{ marginHorizontal: 20, marginTop: 10 }}
                     onPress={() => {
                       if (!pick || pick === who.voice) return leave();
                       ha.do({ cmd: 'set_voice', agent: who.name, voice: pick });
                       buzz('yes');
                       onClose();
                     }} />
           )}>
      <ScrollView>
        {Object.entries(call.voices).map(([id, about]) => (
          <Choice key={id} title={voiceName(id)} about={about} on={id === now}
                  onPress={() => {
                    setPick(id);
                    ha.do({ cmd: 'preview_voice', agent: who.name, voice: id,
                            text: `Hi, I'm ${voiceName(id)}. This is how I'd sound on your calls.` });
                  }}
                  left={(
                    <View style={[s.play, { backgroundColor: id === now ? p.strong : p.raised }]}>
                      <Icon name="play" size={18} color={id === now ? '#ffffff' : p.ink} />
                    </View>
                  )}
                  right={(
                    <View style={{ flexDirection: 'row', gap: 2 }}>
                      {call.agents.filter((a) => a.voice === id).map((a) => <Chip key={a.name} who={{ ...call.agent(a.name), available: true }} size={22} />)}
                    </View>
                  )} />
        ))}
      </ScrollView>
    </Sheet>
  );
}

// ------------------------------------------------------------------ new session
export function SessionSheet({ open, onClose }: Props) {
  const ha = useHeyAgent();
  const p = usePaper();
  const { say } = usePc();
  const who = ha.call.agent();
  const turns = who.session?.turns ?? 0;
  return (
    <Sheet open={open} onClose={onClose} title={`Start fresh with ${who.label}?`} color={who.color}>
      <View style={{ paddingHorizontal: 22, gap: 16 }}>
        <T color={p.soft}>
          {turns ? `It forgets this conversation, ${turns} turn${turns === 1 ? '' : 's'} so far. The files it changed stay as they are.`
            : 'It has a fresh session already, so there is nothing to forget yet.'}
        </T>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Cancel" kind="plain" onPress={onClose} style={{ flex: 1 }} />
          <Button title="New session" style={{ flex: 1.3 }}
                  onPress={() => {
                    if (startFresh(ha, who.name)) say(`Your next message to ${who.label} starts fresh.`);
                    onClose();
                  }} />
        </View>
      </View>
    </Sheet>
  );
}

function startFresh(ha: HeyAgent, agent: string) {
  buzz('medium');
  return ha.do({ cmd: 'new_session', agent });
}

const s = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 40, paddingLeft: 11, paddingRight: 14, borderRadius: 20 },
  code: { padding: 14, borderRadius: 14, overflow: 'hidden' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 18, marginBottom: 6, paddingHorizontal: 16,
            borderRadius: 24, height: 48 },
  input: { flex: 1, minWidth: 0, height: 48, fontSize: 16, fontFamily: Object.keys(FONTS)[1] },
  group: { marginHorizontal: 24, marginTop: 12, marginBottom: 2 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 22, paddingTop: 10 },
  play: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
});
