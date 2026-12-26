import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { FONTS, usePaper } from '../theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function Layout() {
  const p = usePaper();
  const [loaded, failed] = useFonts(FONTS);
  const ready = loaded || !!failed; // without them the phone's own font does
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.paper } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="pair" options={{ presentation: 'modal' }} />
        <Stack.Screen name="pc/[id]" />
      </Stack>
    </SafeAreaProvider>
  );
}
