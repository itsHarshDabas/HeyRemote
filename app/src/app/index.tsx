import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Ellipsis, Monitor, Plus, ShieldCheck } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Logo } from '../components/Logo';
import { Head } from '../components/Page';
import { Button, Sheet } from '../components/Sheet';
import { forgetPc, listPcs, SavedPc } from '../lib/storage';
import { Press, T, usePaper } from '../theme';

let launched = false; // with a single PC there is nothing to choose, so the app opens on it, once

const openPc = (pc: SavedPc) => router.push({ pathname: '/pc/[id]', params: { id: pc.id } });

export default function Home() {
  const p = usePaper();
  const insets = useSafeAreaInsets();
  const [pcs, setPcs] = useState<SavedPc[] | null>(null);
  const [about, setAbout] = useState<SavedPc | null>(null);

  useFocusEffect(useCallback(() => {
    let here = true;
    listPcs().then((all) => {
      if (!here) return;
      setPcs(all);
      if (!launched && all.length === 1) openPc(all[0]);
      launched = true;
    });
    return () => {
      here = false;
    };
  }, []));

  const forget = async (pc: SavedPc) => {
    setAbout(null);
    await forgetPc(pc.id);
    setPcs(await listPcs());
  };

  return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      <StatusBar style={p.dark ? 'light' : 'dark'} />
      <Head back={false} title={(
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <Logo size={34} />
          <T size={21} w={700} accessibilityRole="header">HeyRemote</T>
        </View>
      )} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, gap: 12, width: '100%', maxWidth: 640, marginHorizontal: 'auto' }}>
        {pcs?.map((pc) => (
          <Press key={pc.id} label={`Open ${pc.name}`} onPress={() => openPc(pc)} onLongPress={() => setAbout(pc)} hitSlop={0}
                 style={[s.card, { backgroundColor: p.raised }]}>
            <View style={[s.icon, { backgroundColor: p.paper }]}><Monitor size={25} color={p.accent} strokeWidth={2.1} /></View>
            <View style={{ flex: 1 }}>
              <T size={18} w={600} numberOfLines={1}>{pc.name}</T>
              <T size={14} color={p.soft}>{pc.hosts[0]}</T>
            </View>
            <Press label={`About ${pc.name}`} onPress={() => setAbout(pc)} style={s.more}><Ellipsis size={22} color={p.soft} /></Press>
          </Press>
        ))}
        {pcs && !pcs.length ? (
          <View style={{ flex: 1, justifyContent: 'center', gap: 22, paddingBottom: 30 }}>
            <View style={{ gap: 8 }}>
              <T size={28} w={700}>Your agents, from the couch</T>
              <T size={17} color={p.soft}>Talk to Claude Code, Codex and the others on your PC, and answer when they ask.</T>
            </View>
            {[['On your PC, run', 'pip install heyremote\nheyremote'], ['Press p there. It shows a code to scan.', ''],
              ['Tap the button below and point your phone at it.', '']].map(([what, code], i) => (
              <View key={what} style={{ flexDirection: 'row', gap: 14 }}>
                <View style={[s.step, { backgroundColor: p.raised }]}><T size={15} w={700} color={p.accent}>{i + 1}</T></View>
                <View style={{ flex: 1, gap: 8, paddingTop: 3 }}>
                  <T>{what}</T>
                  {code ? <T mono selectable size={14} style={[s.code, { backgroundColor: p.raised }]}>{code}</T> : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>
      <View style={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 14, gap: 12, width: '100%', maxWidth: 640, marginHorizontal: 'auto' }}>
        <Button title={pcs?.length ? 'Pair another PC' : 'Pair a PC'} kind={pcs?.length ? 'plain' : 'solid'} onPress={() => router.push('/pair')}
                icon={<Plus size={20} color={pcs?.length ? p.ink : '#ffffff'} strokeWidth={2.6} />} />
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7 }}>
          <ShieldCheck size={15} color={p.soft} />
          <T size={13} color={p.soft} style={{ flexShrink: 1 }}>Encrypted from phone to PC, with no cloud between.</T>
        </View>
      </View>

      <Sheet open={!!about} onClose={() => setAbout(null)} title={about?.name ?? ''}
             about="Forgetting it only clears this phone. To lock this phone out, also remove it in HeyRemote on the PC.">
        {about ? (
          <View style={{ paddingHorizontal: 22, gap: 16, paddingTop: 6 }}>
            <View style={{ gap: 2 }}>
              <T size={14} color={p.soft}>Address</T>
              <T mono size={14} selectable>{about.hosts.map((h) => `${h}:${about.port}`).join('\n')}</T>
              <T size={14} color={p.soft} style={{ marginTop: 8 }}>Fingerprint, the same as on the PC</T>
              <T mono size={14} selectable>{about.fingerprint}</T>
            </View>
            <Button title="Forget this PC" kind="bad" onPress={() => forget(about)} />
          </View>
        ) : <View />}
      </Sheet>
    </View>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 26 },
  icon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  more: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  step: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  code: { padding: 13, borderRadius: 14, overflow: 'hidden' },
});
