import { useEffect, useRef } from 'react';
import { ScrollView, ScrollViewInstance, StyleSheet, View } from 'react-native';

import { useHeyAgent } from '../lib/usePc';
import { buzz, Press, T } from '../theme';
import { Chip } from './Chip';

/** The agents. The one you talk to shows its name, the others only their icon. */
export function AgentBar() {
  const ha = useHeyAgent();
  const { call } = ha;
  const row = useRef<ScrollViewInstance>(null);
  const places = useRef(new Map<string, { x: number; width: number }>());
  const width = useRef(0);

  useEffect(() => {
    const show = setTimeout(() => {
      const at = places.current.get(call.focus);
      if (at) row.current?.scrollTo({ x: Math.max(0, at.x - (width.current - at.width) / 2), animated: true });
    }, 80);
    return () => clearTimeout(show);
  }, [call.focus, call.agents.length]);

  if (!call.agents.length) return null;
  return (
    <View style={s.bar} onLayout={(e) => (width.current = e.nativeEvent.layout.width)}>
      <ScrollView ref={row} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, padding: 5 }}
                  keyboardShouldPersistTaps="handled">
        {call.agents.map((a) => {
          const who = call.agent(a.name);
          const on = a.name === call.focus;
          return (
            <Press key={a.name} label={who.available ? who.label : `${who.label}, not installed`}
                   accessibilityState={{ selected: on }} hitSlop={2}
                   onLayout={(e) => places.current.set(a.name, e.nativeEvent.layout)}
                   onPress={() => {
                     buzz('light');
                     ha.pick(a.name);
                   }}
                   style={[s.agent, on && s.on]}>
              <Chip who={who} size={32} style={!who.available && !on ? { backgroundColor: 'rgba(255,255,255,0.14)', opacity: 0.6 } : undefined} />
              {on ? <T size={15} w={600} color="#191512" numberOfLines={1}>{who.label}</T> : null}
            </Press>
          );
        })}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  bar: { alignSelf: 'center', maxWidth: '100%', borderRadius: 99, backgroundColor: 'rgba(0,0,0,0.18)', overflow: 'hidden' },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 4, borderRadius: 20 },
  on: { backgroundColor: '#ffffff', paddingRight: 15 },
});
