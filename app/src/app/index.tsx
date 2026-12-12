import { router, useFocusEffect } from 'expo-router';
import { ChevronRight, Monitor, Plus, ShieldCheck } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { forgetPc, listPcs, SavedPc } from '../lib/storage';
import { C } from '../theme';

export default function Home() {
  const [pcs, setPcs] = useState<SavedPc[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      listPcs().then(setPcs);
    }, []),
  );

  const forget = (pc: SavedPc) =>
    Alert.alert(`Forget ${pc.name}?`, 'This phone will need to be paired again. To lock it out on the PC side too, '
      + 'remove it in the HeyRemote TUI.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Forget', style: 'destructive', onPress: async () => { await forgetPc(pc.id); setPcs(await listPcs()); } },
    ]);

  return (
    <View style={s.wrap}>
      <Text style={s.lead}>Your PCs</Text>
      <FlatList
        data={pcs ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ gap: 12, paddingBottom: 24 }}
        ListEmptyComponent={pcs ? (
          <View style={s.empty}>
            <Text style={s.emptyTitle}>No PC paired yet</Text>
            <Text style={s.muted}>On your PC run</Text>
            <Text style={s.code}>pip install heyremote{'\n'}heyremote</Text>
            <Text style={s.muted}>press p to show a pairing code, then tap Pair a PC below.</Text>
          </View>
        ) : undefined}
        renderItem={({ item }) => (
          <Pressable style={({ pressed }) => [s.card, pressed && { opacity: 0.8 }]}
                     onPress={() => router.push({ pathname: '/pc/[id]', params: { id: item.id } })}
                     onLongPress={() => forget(item)}>
            <View style={s.pcIcon}><Monitor size={24} color={C.accent} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.pcName}>{item.name}</Text>
              <Text style={s.muted}>{item.hosts[0]}:{item.port}</Text>
              <Text style={s.fp}>{item.fingerprint}</Text>
            </View>
            <ChevronRight size={22} color={C.muted} />
          </Pressable>
        )}
      />
      <Pressable style={({ pressed }) => [s.pair, pressed && { opacity: 0.85 }]} onPress={() => router.push('/pair')}>
        <Plus size={20} color={C.bg} strokeWidth={2.5} />
        <Text style={s.pairText}>Pair a PC</Text>
      </Pressable>
      <View style={s.footRow}>
        <ShieldCheck size={14} color={C.muted} />
        <Text style={s.foot}>End-to-end encrypted. Only scripts on your PC's allowlist can run.</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, padding: 20, backgroundColor: C.bg },
  lead: { color: C.muted, fontSize: 13, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.panel, borderRadius: 16, padding: 16,
          borderWidth: 1, borderColor: C.border },
  pcIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: C.accent + '1a', alignItems: 'center',
            justifyContent: 'center' },
  pcName: { color: C.text, fontSize: 18, fontWeight: '600' },
  fp: { color: C.accent, fontSize: 11, marginTop: 4, fontFamily: 'monospace' },
  muted: { color: C.muted, fontSize: 13 },
  empty: { backgroundColor: C.panel, borderRadius: 16, padding: 20, gap: 8 },
  emptyTitle: { color: C.text, fontSize: 18, fontWeight: '600' },
  code: { color: C.accent, fontFamily: 'monospace', backgroundColor: C.bg, padding: 10, borderRadius: 8 },
  pair: { backgroundColor: C.accent, borderRadius: 14, padding: 16, alignItems: 'center', justifyContent: 'center',
          flexDirection: 'row', gap: 8, marginTop: 8 },
  pairText: { color: C.bg, fontSize: 17, fontWeight: '700' },
  footRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12 },
  foot: { color: C.muted, fontSize: 12, flexShrink: 1 },
});
