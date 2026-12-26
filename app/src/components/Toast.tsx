import { useEffect, useState } from 'react';
import { Animated } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePc } from '../lib/usePc';
import { Press, T, usePaper, useSpring } from '../theme';

/** Short news from the PC or the app, at the top so that it covers no button. */
export function Toast() {
  const { toast } = usePc();
  const p = usePaper();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const shown = useSpring(open ? 1 : 0);
  useEffect(() => {
    if (!toast) return;
    setOpen(true);
    const t = setTimeout(() => setOpen(false), 3000 + toast.text.length * 40);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast) return null;
  return (
    <Animated.View pointerEvents={open ? 'box-none' : 'none'} accessibilityLiveRegion="polite"
                   style={{ position: 'absolute', top: insets.top + 8, left: 14, right: 14, alignItems: 'center', opacity: shown,
                            transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [-60, 0] }) }] }}>
      <Press onPress={() => setOpen(false)}
             style={{ backgroundColor: p.ink, borderRadius: 22, paddingVertical: 12, paddingHorizontal: 20, maxWidth: 520,
                      elevation: 12, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 6 } }}>
        <T size={15} w={500} color={p.paper} style={{ textAlign: 'center' }}>{toast.text}</T>
      </Press>
    </Animated.View>
  );
}
