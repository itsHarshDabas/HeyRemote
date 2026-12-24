import { X } from 'lucide-react-native';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, PanResponder, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PaperContext, Press, T, useKeyboard, usePaper, useSpring } from '../theme';

type Props = { open: boolean; onClose: () => void; title: string; about?: string; color?: string; children: ReactNode;
               footer?: ReactNode; tall?: boolean };

/** A page that slides up from the bottom. It is drawn in the screen itself and not in a window of its
 *  own, so that a question from an agent can still come up in front of it. */
export function Sheet({ open, onClose, title, about, color, children, footer, tall }: Props) {
  const p = usePaper(color);
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboard();
  const [there, setThere] = useState(open);
  const shown = useSpring(open ? 1 : 0);
  const drag = useRef(new Animated.Value(0)).current;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (open) {
      drag.setValue(0);
      setThere(true);
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        close.current();
        return true;
      });
      return () => back.remove();
    }
    const gone = setTimeout(() => setThere(false), 350);
    return () => clearTimeout(gone);
  }, [open, drag]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && g.dy > Math.abs(g.dx),
    onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_, g) => {
      if (g.dy > 90 || g.vy > 0.8) close.current();
      else Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
    },
  })).current;

  if (!there && !open) return null;
  const room = height - insets.top - 24 - keyboard;
  return (
    <PaperContext.Provider value={p}>
      <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: shown.interpolate(
          { inputRange: [0, 1], outputRange: [0, 0.5] }) }]}>
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close" />
        </Animated.View>
        <Animated.View style={[s.panel, {
          backgroundColor: p.paper, marginBottom: keyboard, maxHeight: room, height: tall ? Math.min(room, height * 0.82) : undefined,
          paddingBottom: (keyboard ? 0 : insets.bottom) + 14,
          transform: [{ translateY: Animated.add(drag, shown.interpolate(
            { inputRange: [0, 1], outputRange: [height, 0], extrapolateRight: 'clamp' })) }],
        }]}>
          <View {...pan.panHandlers}>
            <View style={[s.grab, { backgroundColor: p.rule }]} />
            <View style={s.head}>
              <T size={20} w={700} style={{ flex: 1 }} accessibilityRole="header">{title}</T>
              <Press label="Close" onPress={onClose} style={[s.x, { backgroundColor: p.raised }]}>
                <X size={19} color={p.ink} strokeWidth={2.4} />
              </Press>
            </View>
            {about ? <T size={15} color={p.soft} style={{ paddingHorizontal: 22, paddingBottom: 8 }}>{about}</T> : null}
          </View>
          <View style={{ flexShrink: 1, flexGrow: tall ? 1 : 0 }}>{children}</View>
          {footer}
        </Animated.View>
      </View>
    </PaperContext.Provider>
  );
}

/** A choice in a sheet: what it is called, what it means, and whether it is the one in use. */
export function Choice({ title, about, on, disabled, onPress, left, right, danger }: {
  title: string; about?: string; on?: boolean; disabled?: boolean; onPress: () => void; left?: ReactNode;
  right?: ReactNode; danger?: boolean }) {
  const p = usePaper();
  return (
    <Press onPress={onPress} disabled={disabled} accessibilityState={{ selected: !!on }} hitSlop={0}
           style={[s.choice, on && { backgroundColor: p.raised, borderColor: p.accent }]}>
      {left}
      <View style={{ flex: 1 }}>
        <T w={600} color={danger ? p.warn : p.ink}>{title}</T>
        {about ? <T size={14} color={p.soft}>{about}</T> : null}
      </View>
      {right}
    </Press>
  );
}

export function Button({ title, onPress, kind = 'solid', disabled, icon, style }: {
  title: string; onPress: () => void; kind?: 'solid' | 'plain' | 'bad'; disabled?: boolean; icon?: ReactNode; style?: object }) {
  const p = usePaper();
  const back = kind === 'solid' ? p.strong : kind === 'bad' ? '#c62a2f' : p.raised;
  return (
    <Press onPress={onPress} disabled={disabled} style={[s.button, { backgroundColor: back }, style]}>
      {icon}
      <T w={600} color={kind === 'plain' ? p.ink : '#ffffff'}>{title}</T>
    </Press>
  );
}

const s = StyleSheet.create({
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28,
           width: '100%', maxWidth: 640, marginHorizontal: 'auto', overflow: 'hidden' },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, marginTop: 9 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 22, paddingRight: 14, paddingTop: 8,
          paddingBottom: 6 },
  x: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 14,
            marginHorizontal: 10, borderRadius: 18, borderWidth: 2, borderColor: 'transparent' },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 50,
            paddingHorizontal: 22, borderRadius: 25 },
});
