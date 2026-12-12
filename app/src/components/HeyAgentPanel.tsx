import { AudioQuality, IOSOutputFormat, RecordingOptions, requestRecordingPermissionsAsync, setAudioModeAsync,
  useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { AudioLines, Check, Mic, MicOff, Power, SendHorizontal, Square, TriangleAlert } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet,
  Text, TextInput, View } from 'react-native';

import { agentColor, ChatMsg, HAState, STATE_LABEL } from '../lib/heyagent';
import type { Action, Ready, Run } from '../lib/usePc';
import { C } from '../theme';

// Small mono AAC: a 20 second question is ~80 KB.
const PTT: RecordingOptions = {
  extension: '.m4a', sampleRate: 16000, numberOfChannels: 1, bitRate: 32000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM, linearPCMBitDepth: 16,
         linearPCMIsBigEndian: false, linearPCMIsFloat: false },
  web: { mimeType: 'audio/webm', bitsPerSecond: 32000 },
};

type Props = {
  ha: HAState; ready: Ready | null; online: boolean; runs: Run[];
  haCmd: (cmd: Record<string, unknown>) => void;
  run: (a: Action, p?: Record<string, string>) => string;
};

export function HeyAgentPanel({ ha, ready, online, runs, haCmd, run }: Props) {
  const [text, setText] = useState('');
  const [voices, setVoices] = useState(false);
  const list = useRef<FlatList<ChatMsg>>(null);
  const color = agentColor(ha.agents, ha.active ?? ha.selected);
  const startAction = ready?.actions.find((a) => a.id === ready.heyagent.start_action);
  const booting = runs.find((r) => r.action === startAction?.id && !r.done);
  const lastBoot = runs.find((r) => r.action === startAction?.id);

  useEffect(() => {
    if (ha.approval) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  }, [ha.approval?.id]);

  if (ready && !ready.heyagent.enabled) {
    return <Center><Text style={s.muted}>The HeyAgent relay is turned off in this PC's heyremote.toml.</Text></Center>;
  }

  if (!ha.relay) {
    return (
      <Center>
        <Text style={s.bigTitle}>HeyAgent is not running</Text>
        <Text style={[s.muted, { textAlign: 'center', marginBottom: 24 }]}>
          Boot it on {ready?.name ?? 'your PC'} and it will show up here.
        </Text>
        {startAction ? (
          <Pressable disabled={!online || !!booting} accessibilityLabel="Boot HeyAgent button"
                     style={({ pressed }) => [s.boot, (pressed || booting) && { opacity: 0.8 }, !online && { opacity: 0.4 }]}
                     onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}); run(startAction); }}>
            {booting ? <ActivityIndicator color={C.bg} size="large" /> : <Power size={64} color={C.bg} strokeWidth={2.5} />}
          </Pressable>
        ) : (
          <Text style={s.muted}>Add a "{ready?.heyagent.start_action}" action to actions.toml to boot it from here.</Text>
        )}
        <Text style={[s.muted, { marginTop: 14 }]}>{booting ? 'Booting… (first start loads the voice models)' : 'Boot HeyAgent'}</Text>
        {lastBoot?.done && lastBoot.code !== 0 ? (
          <Text style={[s.mono, { color: C.bad, marginTop: 16 }]} numberOfLines={8}>
            {lastBoot.message || lastBoot.out || lastBoot.how}
          </Text>
        ) : null}
      </Center>
    );
  }

  const send = () => {
    const t = text.trim();
    if (!t) return;
    haCmd({ cmd: 'text', text: t, agent: ha.selected });
    setText('');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <View style={s.top}>
        <Orb color={ha.state === 'approval' ? C.amber : color} state={ha.state} level={ha.level} />
        <View style={{ flex: 1 }}>
          <Text style={[s.state, { color: ha.state === 'approval' ? C.amber : color }]}>
            {(STATE_LABEL[ha.state] ?? ha.state).toUpperCase()}
          </Text>
          <Text style={s.muted} numberOfLines={1}>
            {ha.activity || (ha.state === 'idle' ? `Say "Hey ${ha.agents.find((a) => a.name === ha.selected)?.label ?? 'Claude'}"`
              : ha.agents.find((a) => a.name === (ha.active ?? ha.selected))?.label ?? '')}
          </Text>
        </View>
        <Pressable accessibilityLabel={ha.muted ? 'Unmute PC mic' : 'Mute PC mic'} onPress={() => haCmd({ cmd: 'mute', value: !ha.muted })} style={[s.round, ha.muted && { backgroundColor: C.bad }]}>
          {ha.muted ? <MicOff size={20} color={C.text} /> : <Mic size={20} color={C.text} />}
        </Pressable>
        <Pressable onPress={() => setVoices(true)} style={s.round} accessibilityLabel="Voices"><AudioLines size={20} color={C.text} /></Pressable>
      </View>

      <View style={s.agents}>
        {ha.agents.map((a) => {
          const on = a.name === ha.selected;
          const col = agentColor(ha.agents, a.name);
          return (
            <Pressable key={a.name} onPress={() => haCmd({ cmd: 'select', agent: a.name })}
                       style={[s.agent, { borderColor: on ? col : C.border, backgroundColor: on ? col + '22' : C.panel }]}>
              <View style={[s.dot, { backgroundColor: a.available === false ? C.muted : col }]} />
              <Text style={[s.agentText, on && { color: C.text }]}>{a.label.split(' (')[0]}</Text>
            </Pressable>
          );
        })}
      </View>

      <FlatList
        ref={list}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 14, gap: 10 }}
        data={ha.messages}
        keyExtractor={(m) => m.id}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        renderItem={({ item }) => <Bubble m={item} color={agentColor(ha.agents, item.agent)}
                                          label={ha.agents.find((a) => a.name === item.agent)?.label} />}
        ListFooterComponent={ha.partial ? (
          <View style={[s.bubble, s.agentBubble, { borderColor: color, opacity: 0.8 }]}>
            <Text style={s.msg}>{ha.partial}▍</Text>
          </View>
        ) : undefined}
        ListEmptyComponent={<Text style={[s.muted, { textAlign: 'center', marginTop: 40 }]}>
          Talk to your PC's mic, hold the button below, or type.</Text>}
      />

      <View style={s.inputRow}>
        {ha.state === 'thinking' || ha.state === 'speaking' ? (
          <Pressable style={[s.round, { backgroundColor: C.panel2 }]}
                     onPress={() => haCmd({ cmd: 'stop', cancel: ha.state === 'thinking' })}>
            <Square size={16} color={C.text} fill={C.text} />
          </Pressable>
        ) : null}
        <TextInput style={s.input} value={text} onChangeText={setText} placeholder={`Message ${
          ha.agents.find((a) => a.name === ha.selected)?.label.split(' (')[0] ?? ''}`}
                   placeholderTextColor={C.muted} onSubmitEditing={send} returnKeyType="send" />
        {text.trim() ? (
          <Pressable style={[s.round, { backgroundColor: color }]} onPress={send}><SendHorizontal size={20} color={C.bg} /></Pressable>
        ) : (
          <PushToTalk color={color} onAudio={(data) => haCmd({ cmd: 'audio', format: 'm4a', data, agent: ha.selected })} />
        )}
      </View>

      <ApprovalSheet ha={ha} onDecide={(decision) => {
        Haptics.notificationAsync(decision === 'deny' ? Haptics.NotificationFeedbackType.Error
          : Haptics.NotificationFeedbackType.Success).catch(() => {});
        haCmd({ cmd: 'approval_decide', id: ha.approval?.id, decision });
      }} />
      <VoicePicker visible={voices} ha={ha} onClose={() => setVoices(false)} haCmd={haCmd} />
    </KeyboardAvoidingView>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 }}>{children}</View>;
}

function Bubble({ m, color, label }: { m: ChatMsg; color: string; label?: string }) {
  if (m.role === 'error') {
    return (
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
        <TriangleAlert size={14} color={C.bad} style={{ marginTop: 1 }} />
        <Text style={[s.mono, { color: C.bad, flex: 1 }]}>{m.text}</Text>
      </View>
    );
  }
  const mine = m.role === 'user';
  return (
    <View style={[s.bubble, mine ? s.userBubble : [s.agentBubble, { borderColor: color }]]}>
      {!mine && label ? <Text style={[s.who, { color }]}>{label.split(' (')[0]}</Text> : null}
      <Text style={s.msg}>{m.text}{m.queued ? '  (queued)' : ''}</Text>
    </View>
  );
}

function Orb({ color, state, level }: { color: string; state: string; level: number }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: state === 'thinking' ? 600 : 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: state === 'thinking' ? 600 : 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    anim.start();
    return () => anim.stop();
  }, [state]);
  const boost = state === 'listening' ? Math.min(0.5, level * 8) : 0;
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, (state === 'idle' ? 1.05 : 1.25) + boost] });
  return (
    <View style={s.orbWrap}>
      <Animated.View style={[s.orbGlow, { backgroundColor: color, transform: [{ scale }], opacity: state === 'idle' ? 0.15 : 0.35 }]} />
      <View style={[s.orb, { backgroundColor: color }]} />
    </View>
  );
}

function PushToTalk({ color, onAudio }: { color: string; onAudio: (b64: string) => void }) {
  const rec = useAudioRecorder(PTT);
  const [on, setOn] = useState(false);
  const started = useRef(0);

  const down = async () => {
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) return;
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await rec.prepareToRecordAsync();
    rec.record();
    started.current = Date.now();
    setOn(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  const up = async () => {
    if (!on) return;
    setOn(false);
    await rec.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (Date.now() - started.current < 400 || !rec.uri) return; // a tap, not a hold
    try {
      const b64 = await new File(rec.uri).base64();
      onAudio(b64);
    } catch {}
  };

  return (
    <Pressable onPressIn={down} onPressOut={up}
               style={[s.round, { width: 52, height: 52, backgroundColor: on ? C.bad : color }]}>
      {on ? <View style={s.recDot} /> : <Mic size={22} color={C.bg} />}
    </Pressable>
  );
}

function ApprovalSheet({ ha, onDecide }: { ha: HAState; onDecide: (d: 'allow' | 'deny' | 'always') => void }) {
  const a = ha.approval;
  const color = agentColor(ha.agents, a?.agent);
  return (
    <Modal visible={!!a} transparent animationType="slide">
      <View style={s.sheetWrap}>
        <View style={[s.sheet, { borderColor: C.amber }]}>
          <Text style={[s.who, { color, fontSize: 14 }]}>{a?.label} wants to</Text>
          <Text style={s.approvalTitle}>{a?.summary}</Text>
          {a?.detail ? <Text style={s.detail} numberOfLines={6}>{a.detail}</Text> : null}
          <Pressable style={[s.big, { backgroundColor: C.good }]} onPress={() => onDecide('allow')}>
            <Text style={s.bigText}>Yes, allow</Text>
          </Pressable>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable style={[s.big, { flex: 1, backgroundColor: C.panel2 }]} onPress={() => onDecide('always')}>
              <Text style={[s.bigText, { color: C.text, fontSize: 16 }]}>Always this call</Text>
            </Pressable>
            <Pressable style={[s.big, { flex: 1, backgroundColor: C.bad }]} onPress={() => onDecide('deny')}>
              <Text style={s.bigText}>No</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function VoicePicker({ visible, ha, onClose, haCmd }: { visible: boolean; ha: HAState; onClose: () => void;
  haCmd: (cmd: Record<string, unknown>) => void }) {
  const agent = ha.agents.find((a) => a.name === ha.selected);
  const entries = Object.entries(ha.voices);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.sheetWrap}>
        <View style={[s.sheet, { maxHeight: '75%' }]}>
          <Text style={s.approvalTitle}>Voice for {agent?.label.split(' (')[0]}</Text>
          <Text style={s.muted}>Tap to hear it on the PC. Hold to use it.</Text>
          <FlatList
            style={{ marginTop: 10 }}
            data={entries}
            keyExtractor={([id]) => id}
            ListEmptyComponent={<Text style={s.muted}>This TTS engine has no voice list.</Text>}
            renderItem={({ item: [id, desc] }) => {
              const on = agent?.voice === id;
              return (
                <Pressable style={[s.voice, on && { borderColor: C.accent }]}
                           onPress={() => haCmd({ cmd: 'preview_voice', voice: id, agent: ha.selected })}
                           onLongPress={() => {
                             Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                             haCmd({ cmd: 'set_voice', voice: id, agent: ha.selected });
                           }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={[s.msg, { fontWeight: '600', flex: 1 }]}>{id}</Text>
                    {on ? <Check size={18} color={C.accent} /> : null}
                  </View>
                  <Text style={s.muted}>{desc}</Text>
                </Pressable>
              );
            }}
          />
          <Pressable style={[s.big, { backgroundColor: C.panel2 }]} onPress={onClose}>
            <Text style={[s.bigText, { color: C.text }]}>Done</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  muted: { color: C.muted, fontSize: 13 },
  mono: { fontFamily: 'monospace', fontSize: 12, color: C.text },
  bigTitle: { color: C.text, fontSize: 22, fontWeight: '700', marginBottom: 8 },
  boot: { width: 140, height: 140, borderRadius: 70, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center',
          shadowColor: C.accent, shadowOpacity: 0.6, shadowRadius: 30, elevation: 12 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  state: { fontSize: 15, fontWeight: '800', letterSpacing: 2 },
  orbWrap: { width: 54, height: 54, alignItems: 'center', justifyContent: 'center' },
  orbGlow: { position: 'absolute', width: 54, height: 54, borderRadius: 27 },
  orb: { width: 30, height: 30, borderRadius: 15 },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.panel, alignItems: 'center', justifyContent: 'center' },
  recDot: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff' },
  agents: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999,
           borderWidth: 1 },
  agentText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bubble: { maxWidth: '85%', padding: 12, borderRadius: 16 },
  userBubble: { alignSelf: 'flex-end', backgroundColor: C.panel2, borderBottomRightRadius: 4 },
  agentBubble: { alignSelf: 'flex-start', backgroundColor: C.panel, borderWidth: 1, borderBottomLeftRadius: 4 },
  who: { fontSize: 11, fontWeight: '800', marginBottom: 4, textTransform: 'uppercase', letterSpacing: 1 },
  msg: { color: C.text, fontSize: 15, lineHeight: 21 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: 1, borderColor: C.border },
  input: { flex: 1, minWidth: 0, backgroundColor: C.panel, color: C.text, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12,
           fontSize: 15 },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#000b' },
  sheet: { backgroundColor: C.panel, padding: 22, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingBottom: 40,
           borderTopWidth: 2, borderColor: C.border, gap: 10 },
  approvalTitle: { color: C.text, fontSize: 22, fontWeight: '700' },
  detail: { fontFamily: 'monospace', color: '#cbd5e1', backgroundColor: C.bg, padding: 12, borderRadius: 10, fontSize: 13 },
  big: { borderRadius: 16, paddingVertical: 18, alignItems: 'center' },
  bigText: { color: '#06110c', fontSize: 19, fontWeight: '800' },
  voice: { padding: 14, borderRadius: 14, backgroundColor: C.bg, marginBottom: 8, borderWidth: 1, borderColor: C.border },
});
