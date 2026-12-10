import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HeyAgentPanel } from '../../components/HeyAgentPanel';
import { ScriptsPanel } from '../../components/ScriptsPanel';
import { usePc } from '../../lib/usePc';
import { C } from '../../theme';

export default function PcScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pcx = usePc(String(id));
  const { pc, status, error, ready, ha } = pcx;
  const [tab, setTab] = useState<'heyagent' | 'scripts'>('heyagent');

  useEffect(() => {
    pcx.watchHeyAgent(tab === 'heyagent' && status === 'online');
  }, [tab, status]);

  const dot = status === 'online' ? C.good : status === 'connecting' ? C.amber : C.bad;
  const stop = ready?.actions.find((a) => a.id === ready.heyagent.stop_action);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Stack.Screen options={{
        title: pc?.name ?? '',
        headerRight: () => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={[s.dot, { backgroundColor: dot }]} />
            <Text style={s.muted}>{status}</Text>
          </View>
        ),
      }} />
      {status !== 'online' && error ? (
        <Pressable style={s.banner} onPress={pcx.reconnect}>
          <Text style={s.bannerText}>{error}</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>
            {status === 'denied' ? 'Remove this PC (long-press it on the home screen) and pair again.' : 'Retrying… tap to retry now.'}
          </Text>
        </Pressable>
      ) : null}
      <View style={s.tabs}>
        {(['heyagent', 'scripts'] as const).map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={[s.tab, tab === t && s.tabOn]}>
            <Text style={[s.tabText, tab === t && { color: C.bg }]}>{t === 'heyagent' ? 'HeyAgent' : 'Scripts'}</Text>
          </Pressable>
        ))}
        {tab === 'heyagent' && ha.relay && stop ? (
          <Pressable onPress={() => pcx.run(stop)} style={[s.tab, { marginLeft: 'auto' }]}>
            <Text style={[s.tabText, { color: C.bad }]}>Shut down</Text>
          </Pressable>
        ) : null}
      </View>
      {tab === 'heyagent' ? (
        <HeyAgentPanel ha={ha} ready={ready} online={status === 'online'} runs={pcx.runs} haCmd={pcx.haCmd} run={pcx.run} />
      ) : (
        <ScriptsPanel actions={ready?.actions ?? []} error={ready?.actions_error ?? null} runs={pcx.runs}
                      online={status === 'online'} onRun={pcx.run} onCancel={pcx.cancel} />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  dot: { width: 8, height: 8, borderRadius: 4 },
  muted: { color: C.muted, fontSize: 12 },
  banner: { margin: 12, padding: 14, borderRadius: 14, backgroundColor: '#3f1d1d' },
  bannerText: { color: C.text, fontSize: 14 },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  tab: { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 999, backgroundColor: C.panel },
  tabOn: { backgroundColor: C.accent },
  tabText: { color: C.text, fontWeight: '700' },
});
