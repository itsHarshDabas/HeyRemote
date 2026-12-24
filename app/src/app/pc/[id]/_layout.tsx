import { Stack, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { Approval } from '../../../components/Approval';
import { Toast } from '../../../components/Toast';
import { PcProvider } from '../../../lib/usePc';
import { usePaper } from '../../../theme';

/** One PC. The connection lives here, above its screens, and so does a question from an agent. */
export default function PcLayout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePaper();
  return (
    <PcProvider key={String(id)} id={String(id)}>
      <View style={{ flex: 1, backgroundColor: p.paper }}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.paper } }} />
        <Approval />
        <Toast />
      </View>
    </PcProvider>
  );
}
