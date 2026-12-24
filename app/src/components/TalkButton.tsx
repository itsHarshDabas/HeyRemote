import { ReactNode, useRef, useState } from 'react';
import { PanResponder, View, ViewStyle } from 'react-native';

import type { Talk } from '../lib/useTalk';
import { Icon, useTicks } from '../theme';

const AWAY = 90; // sliding this far off the button throws the recording away

/** Hold it and talk, or tap it, talk and tap again. */
export function TalkButton({ talk, size, back, ink, halo, disabled, label, icon }: {
  talk: Talk; size: number; back: string; ink: string; halo: string; disabled?: boolean; label: string; icon?: ReactNode }) {
  const [held, setHeld] = useState(false);
  const [away, setAway] = useState(false);
  useTicks(80, talk.on);
  const now = useRef({ talk, disabled });
  now.current = { talk, disabled };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => !now.current.disabled,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      setHeld(true);
      now.current.talk.press();
    },
    onPanResponderMove: (_, g) => setAway(Math.hypot(g.dx, g.dy) > AWAY),
    onPanResponderRelease: (_, g) => {
      setHeld(false);
      setAway(false);
      now.current.talk.release(Math.hypot(g.dx, g.dy) > AWAY);
    },
    onPanResponderTerminate: () => {
      setHeld(false);
      setAway(false);
      now.current.talk.release(true);
    },
  })).current;

  const ring: ViewStyle = { position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: halo,
                            transform: [{ scale: 1.1 + 0.55 * talk.level.current }] };
  const glyph = away ? 'cross' : talk.on && talk.free ? 'send' : 'mic';
  return (
    <View {...pan.panHandlers} accessible accessibilityRole="button" accessibilityLabel={label}
          accessibilityHint="Hold it while you talk, or tap to start and tap again to send." accessibilityState={{ disabled }}
          onAccessibilityTap={() => !disabled && talk.press()}
          style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.42 : 1 }}>
      {talk.on ? <View style={ring} /> : null}
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: away ? '#c62a2f' : back,
                     alignItems: 'center', justifyContent: 'center', transform: [{ scale: held ? 0.95 : 1 }] }}>
        {icon ?? <Icon name={glyph} size={size * 0.44} color={away ? '#ffffff' : ink} />}
      </View>
    </View>
  );
}
