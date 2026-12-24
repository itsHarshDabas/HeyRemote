import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Press, T, usePaper } from '../theme';

/** The top of a plain page. */
export function Head({ title, right, back = true }: { title: ReactNode; right?: ReactNode; back?: boolean }) {
  const p = usePaper();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: p.paper }}>
      <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: back ? 8 : 20, paddingRight: 16 }}>
        {back ? (
          <Press label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
                 style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
            <ChevronLeft size={26} color={p.ink} />
          </Press>
        ) : null}
        <View style={{ flex: 1 }}>
          {typeof title === 'string' ? <T size={20} w={700} numberOfLines={1} accessibilityRole="header">{title}</T> : title}
        </View>
        {right}
      </View>
    </View>
  );
}
