import { StatusBar } from 'expo-status-bar';
import { ChevronRight } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, ScrollViewInstance, StyleSheet, TextInput, useWindowDimensions,
  View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Head } from '../../../components/Page';
import { Button, Sheet } from '../../../components/Sheet';
import { actionIcon } from '../../../icons';
import { paper, Paper } from '../../../lib/color';
import { Action, ActionParam, Run, usePc } from '../../../lib/usePc';
import { BRAND, buzz, Icon, PaperContext, Press, T, usePaper } from '../../../theme';

function verdict(r: Run, p: Paper): { text: string; color: string } {
  if (!r.done) return { text: 'Running', color: p.warn };
  if (r.code === 0) return { text: 'Done', color: p.good };
  const how: Record<string, string> = { timeout: 'Took too long', cancelled: 'Stopped', error: 'Failed', stopped: 'Lost sight of it' };
  return { text: r.how === 'exit' ? `Failed with code ${r.code}` : how[r.how ?? ''] ?? 'Failed', color: p.bad };
}

/** What is wrong with a value, before the PC says it. */
function problem(x: ActionParam, value: string): string {
  if (x.type !== 'int') return value.trim() ? '' : 'Fill this in';
  const n = Number(value);
  if (!/^-?\d+$/.test(value.trim())) return 'A whole number';
  if (x.min != null && n < x.min) return `At least ${x.min}`;
  if (x.max != null && n > x.max) return `At most ${x.max}`;
  return '';
}

export default function Scripts() {
  const p = paper(BRAND, usePaper().dark);
  const { ready, runs, status, pc, run, cancel } = usePc();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [asking, setAsking] = useState<Action | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<string | null>(null);
  const online = status === 'online';
  const actions = ready?.actions ?? [];
  const wide = Math.floor((Math.min(width, 900) - 32 + 12) / Math.max(1, Math.floor((Math.min(width, 900) - 20) / 170))) - 12;

  const start = (a: Action, params: Record<string, string>) => {
    buzz('medium');
    setAsking(null);
    setShown(run(a, params));
  };
  const tap = (a: Action) => {
    if (!a.params.length && !a.confirm) return start(a, {});
    setValues(Object.fromEntries(a.params.map((x) => [x.name, x.options?.[0] ?? ''])));
    setAsking(a);
  };
  const ready2go = asking?.params.every((x) => !problem(x, values[x.name] ?? '')) ?? false;
  // The sheets keep their content while they slide away.
  const kept = useRef<{ action: Action | null; run: Run | null }>({ action: null, run: null });
  const open = runs.find((r) => r.rid === shown) ?? null;
  if (asking) kept.current.action = asking;
  if (open) kept.current.run = open;
  const { action, run: latest } = kept.current;

  return (
    <PaperContext.Provider value={p}>
      <View style={{ flex: 1, backgroundColor: p.paper }}>
        <StatusBar style={p.dark ? 'light' : 'dark'} />
        <Head title="Scripts" right={(
          <T size={14} color={p.soft} numberOfLines={1} style={{ maxWidth: 170 }}>{online ? pc?.name : status === 'connecting' ? 'Connecting' : 'Not connected'}</T>
        )} />
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 24, width: '100%', maxWidth: 900,
                                             marginHorizontal: 'auto' }}>
          {ready?.actions_error ? (
            <View style={[s.error, { backgroundColor: p.badPaper }]}>
              <Icon name="alert" color={p.badInk} />
              <T size={15} color={p.badInk} style={{ flex: 1 }}>actions.toml on the PC has an error: {ready.actions_error}</T>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {actions.map((a) => {
              const Glyph = actionIcon(a.icon);
              const busy = runs.some((r) => r.action === a.id && !r.done);
              return (
                <Press key={a.id} label={a.label} disabled={!online} onPress={() => tap(a)} hitSlop={0}
                       style={[s.tile, { width: wide, backgroundColor: p.raised }]}>
                  <View style={[s.glyph, { backgroundColor: p.paper }]}>
                    {busy ? <ActivityIndicator color={p.accent} /> : <Glyph size={21} color={p.accent} strokeWidth={2.2} />}
                  </View>
                  <T w={600} numberOfLines={2} style={{ lineHeight: 21 }}>{a.label}</T>
                  {a.description ? <T size={13} color={p.soft} numberOfLines={3}>{a.description}</T> : null}
                </Press>
              );
            })}
            {ready && !actions.length && !ready.actions_error ? (
              <T color={p.soft}>No scripts yet. Add them in actions.toml: press e in HeyRemote on your PC.</T>
            ) : null}
          </View>
          {runs.length ? (
            <View style={{ gap: 4 }}>
              <T size={15} w={700} color={p.soft} style={{ marginBottom: 4 }}>Lately</T>
              {runs.map((r) => {
                const v = verdict(r, p);
                return (
                  <Press key={r.rid} onPress={() => setShown(r.rid)} hitSlop={0} style={s.run}>
                    <View style={{ flex: 1 }}>
                      <T w={600} numberOfLines={1}>{r.label}</T>
                      <T size={14} color={v.color} numberOfLines={1}>{r.message && r.how === 'error' ? r.message : v.text}</T>
                    </View>
                    {r.done ? null : <ActivityIndicator color={p.accent} />}
                    <ChevronRight size={20} color={p.soft} />
                  </Press>
                );
              })}
            </View>
          ) : null}
        </ScrollView>

        <Sheet open={!!asking} onClose={() => setAsking(null)} title={action?.params.length ? action.label : `${action?.label}?`} color={BRAND}
               about={action?.description || (action?.params.length ? undefined : 'This runs on your PC.')}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 22, gap: 16 }}>
            {action?.params.map((x) => (
              <Field key={x.name} x={x} value={values[x.name] ?? ''} set={(v) => setValues((all) => ({ ...all, [x.name]: v }))} />
            ))}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Cancel" kind="plain" onPress={() => setAsking(null)} style={{ flex: 1 }} />
              <Button title="Run" onPress={() => asking && start(asking, values)} disabled={!ready2go || !online} style={{ flex: 1.3 }} />
            </View>
          </ScrollView>
        </Sheet>

        <Sheet open={!!open} onClose={() => setShown(null)} title={latest?.label ?? ''} color={BRAND} tall
               footer={latest && !latest.done ? (
                 <Button title="Stop it" kind="plain" style={{ marginHorizontal: 20, marginTop: 10 }} onPress={() => cancel(latest.rid)}
                         icon={<Icon name="stop" size={18} color={p.ink} />} />
               ) : null}>
          {latest ? <Output run={latest} /> : null}
        </Sheet>
      </View>
    </PaperContext.Provider>
  );
}

function Field({ x, value, set }: { x: ActionParam; value: string; set: (v: string) => void }) {
  const p = usePaper();
  const [left, setLeft] = useState(false);
  const wrong = left && value ? problem(x, value) : '';
  return (
    <View style={{ gap: 7 }}>
      <T size={15} w={600}>{x.label}{x.type === 'int' && x.min != null && x.max != null ? ` (${x.min} to ${x.max})` : ''}</T>
      {x.type === 'choice' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {x.options?.map((o) => (
            <Press key={o} onPress={() => set(o)} accessibilityState={{ selected: value === o }}
                   style={[s.option, { backgroundColor: value === o ? p.strong : p.raised }]}>
              <T size={15} w={600} color={value === o ? '#ffffff' : p.ink}>{o}</T>
            </Press>
          ))}
        </View>
      ) : (
        <TextInput value={value} onChangeText={set} onBlur={() => setLeft(true)} keyboardType={x.type === 'int' ? 'number-pad' : 'default'}
                   autoCapitalize="none" autoCorrect={false} accessibilityLabel={x.label}
                   style={[s.input, { backgroundColor: p.raised, color: p.ink, borderColor: wrong ? p.bad : p.raised }]} />
      )}
      {wrong ? <T size={14} color={p.bad}>{wrong}</T> : null}
    </View>
  );
}

function Output({ run: r }: { run: Run }) {
  const p = usePaper();
  const v = verdict(r, p);
  const scroll = useRef<ScrollViewInstance>(null);
  const follow = useRef(true);
  useEffect(() => {
    follow.current = true;
  }, [r.rid]);
  return (
    <View style={{ flex: 1, paddingHorizontal: 20, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        {r.done ? <Icon name={r.code === 0 ? 'check' : 'cross'} size={19} color={v.color} /> : <ActivityIndicator size="small" color={p.accent} />}
        <T w={600} color={v.color}>{v.text}</T>
      </View>
      {r.message ? <T size={15}>{r.message}</T> : null}
      <ScrollView ref={scroll} style={[s.output, { backgroundColor: p.raised }]} contentContainerStyle={{ padding: 14 }}
                  scrollEventThrottle={100}
                  onScroll={({ nativeEvent: e }) => {
                    follow.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < 50;
                  }}
                  onContentSizeChange={() => follow.current && scroll.current?.scrollToEnd({ animated: false })}>
        <T mono size={13} selectable color={r.out ? p.ink : p.soft}>{r.out || (r.done ? 'It wrote nothing.' : 'Nothing yet.')}</T>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  tile: { minHeight: 128, borderRadius: 24, padding: 15, gap: 4 },
  glyph: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  run: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  error: { flexDirection: 'row', gap: 10, padding: 12, paddingRight: 16, borderRadius: 16 },
  option: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 18, borderRadius: 21 },
  input: { height: 50, borderRadius: 25, paddingHorizontal: 18, fontSize: 16, borderWidth: 2, fontFamily: 'Onest_400Regular' },
  output: { flex: 1, borderRadius: 18 },
});
