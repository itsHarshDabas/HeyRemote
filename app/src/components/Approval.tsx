import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { question } from '../lib/agents';
import type { Approval as Question } from '../lib/call';
import { AMBER } from '../lib/color';
import { useHeyAgent } from '../lib/usePc';
import { buzz, Icon, Press, T, useKeyboard, useSpring } from '../theme';
import { Chip } from './Chip';

const INK = '#2a1800';
const SOFT = 'rgba(42,24,0,0.75)';
const GLASS = 'rgba(42,24,0,0.12)';
const ARMED_AFTER_MS = 700; // a question that comes up under your finger doesn't take that tap

/** An agent waits for your OK. This comes up in front of every screen, whatever you were doing. */
export function Approval() {
  const ha = useHeyAgent();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboard();
  const q = ha.call.approval;
  const last = useRef<Question | null>(null);
  if (q) last.current = q;
  const shown = useSpring(q ? 1 : 0);
  const [there, setThere] = useState(false);
  const [armed, setArmed] = useState(false);
  const left = useRef(new Animated.Value(1)).current;
  const [instead, setInstead] = useState('');

  useEffect(() => {
    if (!q) {
      const gone = setTimeout(() => setThere(false), 350);
      return () => clearTimeout(gone);
    }
    setThere(true);
    setArmed(false);
    setInstead('');
    buzz('ask');
    left.setValue(ha.call.timeLeft);
    const run = Animated.timing(left, { toValue: 0, duration: ha.call.timeLeft * q.seconds * 1000, easing: Easing.linear,
                                        useNativeDriver: true });
    run.start();
    const arm = setTimeout(() => setArmed(true), ARMED_AFTER_MS);
    return () => {
      clearTimeout(arm);
      run.stop();
    };
  }, [q?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = q ?? last.current;
  if (!show || (!q && !there)) return null;
  const who = ha.call.agent(show.agent);
  const [what, detail] = question(String(show.summary || `Using ${show.tool}`), String(show.detail ?? ''));
  const answer = (decision: 'allow' | 'always' | 'deny') => {
    buzz(decision === 'deny' ? 'no' : 'yes');
    ha.decide(decision);
  };
  const tell = () => {
    const text = instead.trim();
    if (text && ha.do({ cmd: 'text', agent: show.agent, text })) setInstead('');
  };

  return (
    <Animated.View pointerEvents={q ? 'auto' : 'none'} accessibilityViewIsModal accessibilityLiveRegion="assertive"
                   style={[s.card, { bottom: keyboard, paddingBottom: (keyboard ? 0 : insets.bottom) + 16, transform: [{
                     translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [560, 0], extrapolateRight: 'clamp' }) }] }]}>
      <View style={s.time}><Animated.View style={[s.left, { transform: [{ scaleX: left }] }]} /></View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <Chip who={{ ...who, available: true }} size={26} />
        <T size={15} w={600} color={SOFT}>{show.label || who.label} needs your OK</T>
      </View>
      <T size={24} w={700} color={INK} numberOfLines={5} accessibilityRole="header">
        It wants to {what}
      </T>
      {detail ? (
        <ScrollView style={s.detail} nestedScrollEnabled>
          <T mono size={13} color={INK} selectable>{detail}</T>
        </ScrollView>
      ) : null}
      <View style={{ gap: 10 }} pointerEvents={armed ? 'auto' : 'none'}>
        <Press onPress={() => answer('allow')} style={[s.yes, !armed && { opacity: 0.6 }]}>
          <Icon name="check" color={AMBER} />
          <T size={18} w={700} color="#ffd873">Allow</T>
        </Press>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {show.once ? null : (
            <Press onPress={() => answer('always')} style={[s.other, !armed && { opacity: 0.6 }]}>
              <T w={600} color={INK}>Always this call</T>
            </Press>
          )}
          <Press onPress={() => answer('deny')} style={[s.other, !armed && { opacity: 0.6 }]}>
            <Icon name="cross" size={20} color={INK} />
            <T w={600} color={INK}>Deny</T>
          </Press>
        </View>
      </View>
      <View style={s.instead}>
        <TextInput value={instead} onChangeText={setInstead} placeholder="Or say what to do instead" returnKeyType="send"
                   placeholderTextColor="rgba(42,24,0,0.6)" onSubmitEditing={tell} submitBehavior="submit"
                   style={{ flex: 1, minWidth: 0, height: 46, fontSize: 16, color: INK, fontFamily: 'Onest_400Regular' }} />
        {instead.trim() ? (
          <Press label="Send" onPress={tell} style={s.send}><Icon name="send" size={20} color="#ffd873" /></Press>
        ) : null}
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  card: { position: 'absolute', left: 0, right: 0, width: '100%', maxWidth: 640, marginHorizontal: 'auto', gap: 14, padding: 20,
          paddingTop: 24, borderTopLeftRadius: 30, borderTopRightRadius: 30, backgroundColor: AMBER, overflow: 'hidden',
          elevation: 24, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 30, shadowOffset: { width: 0, height: -8 } },
  time: { position: 'absolute', top: 0, left: 0, right: 0, height: 5, backgroundColor: GLASS },
  left: { height: 5, backgroundColor: INK, transformOrigin: 'left' },
  detail: { maxHeight: 120, flexGrow: 0, borderRadius: 14, padding: 12, backgroundColor: GLASS },
  yes: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, height: 60, borderRadius: 30, backgroundColor: INK },
  other: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, height: 52, borderRadius: 26,
           backgroundColor: GLASS },
  instead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 18, paddingRight: 5, borderRadius: 24, borderWidth: 1.5,
             borderColor: 'rgba(42,24,0,0.25)' },
  send: { width: 36, height: 36, borderRadius: 18, backgroundColor: INK, alignItems: 'center', justifyContent: 'center' },
});
