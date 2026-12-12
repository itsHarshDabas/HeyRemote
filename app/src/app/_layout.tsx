import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Text, View } from 'react-native';

import { Logo } from '../components/Logo';
import { C } from '../theme';

export default function Layout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: C.bg },
          headerTintColor: C.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: C.bg },
        }}
      >
        <Stack.Screen
          name="index"
          options={{
            title: 'HeyRemote',
            headerTitle: () => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Logo size={28} />
                <Text style={{ color: C.text, fontSize: 18, fontWeight: '700' }}>HeyRemote</Text>
              </View>
            ),
          }}
        />
        <Stack.Screen name="pair" options={{ title: 'Pair a PC', presentation: 'modal' }} />
        <Stack.Screen name="pc/[id]" options={{ title: '' }} />
      </Stack>
    </SafeAreaProvider>
  );
}
