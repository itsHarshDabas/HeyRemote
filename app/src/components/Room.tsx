import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import type { Room as Colors } from '../lib/color';

function Light({ room, id }: { room: Colors; id: string }) {
  return (
    <Svg width="100%" height="100%">
      <Defs>
        <LinearGradient id={`${id}w`} x1="0.2" y1="0" x2="0.8" y2="1">
          <Stop offset="0" stopColor={room.from} />
          <Stop offset="1" stopColor={room.to} />
        </LinearGradient>
        <RadialGradient id={`${id}g`} cx="0.22" cy="-0.04" rx="1.1" ry="0.62" fx="0.22" fy="-0.04">
          <Stop offset="0" stopColor={room.glow} />
          <Stop offset="1" stopColor={room.glow} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id}w)`} />
      <Rect width="100%" height="100%" fill={`url(#${id}g)`} />
    </Svg>
  );
}

/** The light behind the bubble. When it changes, the new one fades in over the old one. */
export function Room({ room }: { room: Colors }) {
  const [layers, setLayers] = useState([{ n: 0, room }]);
  const fade = useRef(new Animated.Value(1)).current;
  const top = layers[layers.length - 1];
  if (top.room.from !== room.from || top.room.to !== room.to) setLayers([top, { n: top.n + 1, room }]);

  useEffect(() => {
    if (!top.n) return;
    fade.setValue(0);
    const run = Animated.timing(fade, { toValue: 1, duration: 600, useNativeDriver: true });
    run.start(({ finished }) => finished && setLayers((all) => all.slice(-1)));
    return () => run.stop();
  }, [top.n, fade]);

  return (
    <>
      {layers.map((l, i) => (
        <Animated.View key={l.n} pointerEvents="none"
                       style={[StyleSheet.absoluteFill, { opacity: i && i === layers.length - 1 ? fade : 1 }]}>
          <Light room={l.room} id={`r${l.n}`} />
        </Animated.View>
      ))}
    </>
  );
}
