import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { b64d, Connection, fingerprint, PairInfo, parsePairUri } from '../protocol';
import { addPc, getIdentity } from '../lib/storage';
import { C } from '../theme';

export default function Pair() {
  const [perm, requestPerm] = useCameraPermissions();
  const [info, setInfo] = useState<PairInfo | null>(null);
  const [fp, setFp] = useState('');
  const [name, setName] = useState('My phone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [manual, setManual] = useState('');
  const scanned = useRef(false);

  const accept = async (text: string) => {
    try {
      const i = parsePairUri(text);
      setInfo(i);
      setFp(await fingerprint(b64d(i.serverKey)));
      setError('');
    } catch (e: any) {
      setError(e.message);
      scanned.current = false;
    }
  };

  const pair = async () => {
    if (!info) return;
    setBusy(true);
    setError('');
    try {
      const c = new Connection(await getIdentity(), b64d(info.serverKey));
      await c.connect(info.hosts, info.port, 'pair', b64d(info.secret), name.trim().slice(0, 40) || 'Phone');
      c.close();
      const pc = await addPc(info, info.name);
      router.replace({ pathname: '/pc/[id]', params: { id: pc.id } });
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  if (info) {
    return (
      <View style={s.wrap}>
        <Text style={s.title}>Pair with {info.name}?</Text>
        <Text style={s.muted}>Check this matches the fingerprint shown on your PC:</Text>
        <Text style={s.fp}>{fp}</Text>
        <Text style={[s.muted, { marginTop: 20 }]}>Name this phone (the PC shows it in its device list)</Text>
        <TextInput style={s.input} value={name} onChangeText={setName} maxLength={40} placeholderTextColor={C.muted} />
        {error ? <Text style={s.err}>{error}</Text> : null}
        <Pressable style={[s.btn, busy && { opacity: 0.6 }]} onPress={pair} disabled={busy}>
          {busy ? <ActivityIndicator color={C.bg} /> : <Text style={s.btnText}>Pair</Text>}
        </Pressable>
        <Pressable onPress={() => { setInfo(null); scanned.current = false; }} style={{ padding: 14 }}>
          <Text style={[s.muted, { textAlign: 'center' }]}>Scan again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={s.wrap}>
      <Text style={s.muted}>On your PC, open HeyRemote (run <Text style={s.mono}>heyremote</Text>) and press
        <Text style={s.mono}> p</Text>. Point the camera at the code.</Text>
      <View style={s.camBox}>
        {perm?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={(r) => {
              if (scanned.current) return;
              scanned.current = true;
              accept(r.data);
            }}
          />
        ) : (
          <Pressable style={s.permBtn} onPress={requestPerm}>
            <Text style={s.btnText}>Allow camera to scan</Text>
          </Pressable>
        )}
        <View style={s.frame} pointerEvents="none" />
      </View>
      {error ? <Text style={s.err}>{error}</Text> : null}
      <Text style={[s.muted, { marginTop: 16 }]}>No camera? Paste the code from `heyremote pair`:</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput style={[s.input, { flex: 1 }]} value={manual} onChangeText={setManual}
                   placeholder="heyremote://pair?..." placeholderTextColor={C.muted} autoCapitalize="none"
                   autoCorrect={false} />
        <Pressable style={[s.btn, { marginTop: 8, paddingHorizontal: 16 }]} onPress={() => accept(manual)}>
          <Text style={s.btnText}>Go</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, padding: 20, backgroundColor: C.bg, gap: 6 },
  title: { color: C.text, fontSize: 22, fontWeight: '700', marginBottom: 8 },
  muted: { color: C.muted, fontSize: 14, lineHeight: 20 },
  mono: { color: C.accent, fontFamily: 'monospace' },
  fp: { color: C.accent, fontSize: 24, fontFamily: 'monospace', fontWeight: '700', marginTop: 8, letterSpacing: 1 },
  camBox: { marginTop: 16, aspectRatio: 1, borderRadius: 20, overflow: 'hidden', backgroundColor: C.panel,
            alignItems: 'center', justifyContent: 'center' },
  frame: { position: 'absolute', width: '70%', aspectRatio: 1, borderWidth: 3, borderColor: C.accent, borderRadius: 18 },
  permBtn: { backgroundColor: C.accent, borderRadius: 12, padding: 14 },
  input: { backgroundColor: C.panel, color: C.text, borderRadius: 12, padding: 14, marginTop: 8, fontSize: 15,
           borderWidth: 1, borderColor: C.border },
  btn: { backgroundColor: C.accent, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 20 },
  btnText: { color: C.bg, fontSize: 16, fontWeight: '700' },
  err: { color: C.bad, marginTop: 12, fontSize: 14 },
});
