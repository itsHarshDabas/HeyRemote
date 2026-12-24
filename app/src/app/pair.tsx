import { CameraView, useCameraPermissions } from 'expo-camera';
import Constants from 'expo-constants';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Head } from '../components/Page';
import { Button } from '../components/Sheet';
import { addPc, getIdentity } from '../lib/storage';
import { b64d, Connection, fingerprint, PairInfo, parsePairUri } from '../protocol';
import { BRAND, buzz, Icon, T, useKeyboard, usePaper } from '../theme';

const FIELDS = ['v', 'h', 'p', 'k', 's', 'n'] as const;

export default function Pair() {
  const p = usePaper();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboard();
  const [camera, askCamera] = useCameraPermissions();
  const [info, setInfo] = useState<(PairInfo & { fp: string }) | null>(null);
  const [name, setName] = useState((Constants.deviceName ?? 'My phone').slice(0, 40));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  const seen = useRef('');

  const accept = useCallback(async (code: string) => {
    if (seen.current === code) return; // the camera reads it many times a second
    seen.current = code;
    try {
      const i = parsePairUri(code);
      setInfo({ ...i, fp: await fingerprint(b64d(i.serverKey)) });
      setError('');
      buzz('yes');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // The phone's own camera app opens the code as a heyremote://pair link.
  const link = useLocalSearchParams<Record<(typeof FIELDS)[number], string>>();
  const fromLink = link.k ? `heyremote://pair?${FIELDS.map((f) => `${f}=${encodeURIComponent(link[f] ?? '')}`).join('&')}` : '';
  useEffect(() => {
    if (fromLink) accept(fromLink);
  }, [fromLink, accept]);

  const again = () => {
    setInfo(null);
    setError('');
    seen.current = '';
  };

  const pair = async () => {
    if (!info) return;
    setBusy(true);
    setError('');
    try {
      const c = new Connection(await getIdentity(), b64d(info.serverKey));
      await c.connect(info.hosts, info.port, 'pair', b64d(info.secret), name.trim().slice(0, 40) || 'Phone');
      const hosts = [c.host, ...info.hosts.filter((h) => h !== c.host)];
      c.close();
      const pc = await addPc({ ...info, hosts }, info.name);
      buzz('yes');
      router.dismissTo('/');
      router.push({ pathname: '/pc/[id]', params: { id: pc.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const field = [s.input, { backgroundColor: p.raised, color: p.ink }];
  return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      <StatusBar style={p.dark ? 'light' : 'dark'} />
      <Head title={info ? `Pair with ${info.name}?` : 'Pair a PC'} />
      <ScrollView keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ padding: 20, paddingTop: 6, gap: 16, paddingBottom: Math.max(keyboard, insets.bottom) + 20,
                                           width: '100%', maxWidth: 560, marginHorizontal: 'auto' }}>
        {error ? (
          <View style={[s.error, { backgroundColor: p.badPaper }]}>
            <Icon name="alert" color={p.badInk} />
            <T size={15} color={p.badInk} style={{ flex: 1 }}>{error}</T>
          </View>
        ) : null}
        {info ? (
          <>
            <T color={p.soft}>Your PC shows the same fingerprint next to the code:</T>
            <View style={[s.print, { backgroundColor: p.raised }]}><T mono size={21} selectable>{info.fp}</T></View>
            <T color={p.soft}>What should the PC call this phone?</T>
            <TextInput value={name} onChangeText={setName} maxLength={40} accessibilityLabel="This phone's name" style={field} />
            <Button title={busy ? 'Pairing' : 'Pair'} onPress={pair} disabled={busy} icon={busy ? <ActivityIndicator color="#ffffff" /> : null} />
            <Button title="Scan another code" kind="plain" onPress={again} disabled={busy} />
          </>
        ) : (
          <>
            <T color={p.soft}>
              Run <T mono size={15}>heyremote</T> on your PC and press <T mono size={15}>p</T>. Then point the camera at the code.
            </T>
            <View style={[s.view, { backgroundColor: p.raised }]}>
              {camera?.granted ? (
                <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                            onBarcodeScanned={(r) => accept(r.data)} />
              ) : camera && !camera.canAskAgain ? (
                <Button title="Allow the camera in settings" kind="plain" onPress={() => Linking.openSettings()} />
              ) : <Button title="Use the camera" onPress={askCamera} />}
              {camera?.granted ? <View style={s.frame} pointerEvents="none" /> : null}
            </View>
            <T color={p.soft}>No camera at hand? Paste the link of the code:</T>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput value={typed} onChangeText={setTyped} placeholder="heyremote://pair?" placeholderTextColor={p.soft}
                         autoCapitalize="none" autoCorrect={false} accessibilityLabel="Pairing link" style={[field, { flex: 1 }]} />
              <Button title="Next" disabled={!typed.trim()} onPress={() => {
                seen.current = '';
                accept(typed.trim());
              }} />
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  error: { flexDirection: 'row', gap: 10, padding: 12, paddingRight: 16, borderRadius: 16 },
  print: { alignItems: 'center', padding: 18, borderRadius: 22 },
  view: { aspectRatio: 1, borderRadius: 30, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  frame: { position: 'absolute', width: '66%', aspectRatio: 1, borderWidth: 4, borderColor: BRAND, borderRadius: 28 },
  input: { height: 50, minWidth: 0, borderRadius: 25, paddingHorizontal: 18, fontSize: 16, fontFamily: 'Onest_400Regular' },
});
