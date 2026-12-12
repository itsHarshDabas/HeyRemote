import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Action, Run } from '../lib/usePc';
import { actionIcon } from '../icons';
import { C } from '../theme';

type Props = { actions: Action[]; error: string | null; runs: Run[]; online: boolean;
               onRun: (a: Action, params: Record<string, string>) => void; onCancel: (rid: string) => void };

export function ScriptsPanel({ actions, error, runs, online, onRun, onCancel }: Props) {
  const [form, setForm] = useState<Action | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [openRun, setOpenRun] = useState<string | null>(null);

  const start = (a: Action, params: Record<string, string>) => {
    const go = () => {
      onRun(a, params);
      setForm(null);
    };
    if (a.confirm) {
      Alert.alert(`${a.label}?`, a.description || 'This runs on your PC.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Run', style: 'destructive', onPress: go },
      ]);
    } else go();
  };

  const tap = (a: Action) => {
    if (a.params.length) {
      setValues(Object.fromEntries(a.params.map((p) => [p.name, p.options?.[0] ?? ''])));
      setForm(a);
    } else start(a, {});
  };

  const latest = runs[0];
  const shown = runs.find((r) => r.rid === openRun) ?? latest;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.grid}>
        {error ? <Text style={s.err}>The PC's actions.toml has an error: {error}</Text> : null}
        {actions.map((a) => {
          const running = runs.some((r) => r.action === a.id && !r.done);
          const Icon = actionIcon(a.icon);
          return (
            <Pressable key={a.id} disabled={!online}
                       style={({ pressed }) => [s.tile, pressed && { transform: [{ scale: 0.97 }] }, !online && { opacity: 0.5 }]}
                       onPress={() => tap(a)}>
              <View style={s.iconBox}><Icon size={22} color={C.accent} strokeWidth={2} /></View>
              <Text style={s.label} numberOfLines={2}>{a.label}</Text>
              {a.description ? <Text style={s.desc} numberOfLines={2}>{a.description}</Text> : null}
              {running ? <Text style={[s.desc, { color: C.amber }]}>running…</Text> : null}
            </Pressable>
          );
        })}
        {!actions.length && !error ? (
          <Text style={s.desc}>No scripts on this PC's allowlist yet. Add them in actions.toml (press e in the HeyRemote TUI).</Text>
        ) : null}
      </ScrollView>

      {shown ? (
        <View style={s.out}>
          <View style={s.outHead}>
            <Text style={s.outTitle} numberOfLines={1}>{shown.label}</Text>
            <Text style={[s.badge, { color: !shown.done ? C.amber : shown.code === 0 ? C.good : C.bad }]}>
              {!shown.done ? 'running' : shown.code === 0 ? 'done' : shown.how === 'exit' ? `exit ${shown.code}` : shown.how}
            </Text>
            {!shown.done ? (
              <Pressable onPress={() => onCancel(shown.rid)}><Text style={[s.badge, { color: C.bad }]}>Stop</Text></Pressable>
            ) : null}
          </View>
          <ScrollView style={{ maxHeight: 180 }}>
            <Text style={s.mono}>{shown.message ? shown.message + '\n' : ''}{shown.out || (shown.done ? '(no output)' : '')}</Text>
          </ScrollView>
          {runs.length > 1 ? (
            <ScrollView horizontal style={{ marginTop: 6 }}>
              {runs.slice(0, 8).map((r) => (
                <Pressable key={r.rid} onPress={() => setOpenRun(r.rid)} style={[s.chip, r.rid === shown.rid && s.chipOn]}>
                  <Text style={s.chipText}>{r.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}

      <Modal visible={!!form} transparent animationType="slide" onRequestClose={() => setForm(null)}>
        <View style={s.sheetWrap}>
          <View style={s.sheet}>
            <Text style={s.sheetTitle}>{form?.label}</Text>
            {form?.params.map((p) => (
              <View key={p.name} style={{ marginTop: 12 }}>
                <Text style={s.desc}>{p.label}{p.type === 'int' && p.min != null ? ` (${p.min}-${p.max})` : ''}</Text>
                {p.type === 'choice' ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                    {p.options?.map((o) => (
                      <Pressable key={o} onPress={() => setValues((v) => ({ ...v, [p.name]: o }))}
                                 style={[s.chip, values[p.name] === o && s.chipOn]}>
                        <Text style={s.chipText}>{o}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : (
                  <TextInput style={s.input} value={values[p.name]} keyboardType={p.type === 'int' ? 'number-pad' : 'default'}
                             autoCapitalize="none" autoCorrect={false}
                             onChangeText={(t) => setValues((v) => ({ ...v, [p.name]: t }))} />
                )}
              </View>
            ))}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
              <Pressable style={[s.btn, { backgroundColor: C.panel2 }]} onPress={() => setForm(null)}>
                <Text style={[s.btnText, { color: C.text }]}>Cancel</Text>
              </Pressable>
              <Pressable style={s.btn} onPress={() => form && start(form, values)}>
                <Text style={s.btnText}>Run</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 16 },
  tile: { width: '47%', minHeight: 110, backgroundColor: C.panel, borderRadius: 18, padding: 14, borderWidth: 1,
          borderColor: C.border, gap: 4 },
  iconBox: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accent + '1a', alignItems: 'center',
             justifyContent: 'center', marginBottom: 4 },
  label: { color: C.text, fontSize: 16, fontWeight: '600' },
  desc: { color: C.muted, fontSize: 12 },
  err: { color: C.bad, fontSize: 13, width: '100%' },
  out: { backgroundColor: C.panel, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 14, borderTopWidth: 1,
         borderColor: C.border },
  outHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  outTitle: { color: C.text, fontWeight: '600', flex: 1 },
  badge: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  mono: { color: '#cbd5e1', fontFamily: 'monospace', fontSize: 12 },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: C.panel2, marginRight: 6 },
  chipOn: { backgroundColor: C.accent },
  chipText: { color: C.text, fontSize: 13 },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#000a' },
  sheet: { backgroundColor: C.panel, padding: 20, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 40 },
  sheetTitle: { color: C.text, fontSize: 20, fontWeight: '700' },
  input: { backgroundColor: C.bg, color: C.text, borderRadius: 12, padding: 12, marginTop: 6, borderWidth: 1,
           borderColor: C.border },
  btn: { flex: 1, backgroundColor: C.accent, borderRadius: 14, padding: 14, alignItems: 'center' },
  btnText: { color: C.bg, fontWeight: '700', fontSize: 16 },
});
