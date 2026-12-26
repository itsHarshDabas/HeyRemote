import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { wakePhrase } from '../lib/agents';
import { useHeyAgent, usePc } from '../lib/usePc';
import { buzz, T, usePaper } from '../theme';
import { Button, Sheet } from './Sheet';

/** What you can say, what this is connected to, and the way to turn HeyAgent off. */
export function MenuSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePaper();
  const pc = usePc();
  const { call, attached } = useHeyAgent();
  const [sure, setSure] = useState(false);
  useEffect(() => setSure(false), [open]);
  const { ready } = pc;
  const stop = ready?.actions.find((a) => a.id === ready.heyagent.stop_action);
  const who = call.agent();
  const other = call.agents.find((a) => a.name !== who.name);
  const say: [string, string][] = [
    [`“${wakePhrase(who)}, run the tests”`, 'starts a call at your PC'],
    ['Just keep talking', 'no name needed during a call'],
    ...(other ? [[`“${wakePhrase(other)}”`, 'moves the call to another agent'] as [string, string]] : []),
    ['“Yes”, “no”, “yes, always”', 'answers when it asks'],
    ['“Bye”', 'hangs up'],
  ];
  const facts: [string, string | undefined][] = [
    ['PC', pc.pc?.name], ['Address', pc.pc ? `${pc.pc.hosts[0]}:${pc.pc.port}` : ''], ['Fingerprint', pc.pc?.fingerprint],
    ['HeyAgent', call.version], ['HeyRemote on the PC', ready?.version], ['HeyRemote here', Constants.expoConfig?.version],
  ];
  return (
    <Sheet open={open} onClose={onClose} title={sure ? 'Turn HeyAgent off?' : 'HeyRemote'} color={who.color}>
      {sure ? (
        <View style={{ paddingHorizontal: 22, gap: 16 }}>
          <T color={p.soft}>Work that is still going on is stopped. You can start HeyAgent again from here.</T>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Cancel" kind="plain" onPress={() => setSure(false)} style={{ flex: 1 }} />
            <Button title="Turn off" kind="bad" style={{ flex: 1.3 }} onPress={() => {
              buzz('medium');
              if (stop) pc.run(stop);
              onClose();
            }} />
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 22, gap: 18, paddingBottom: 6 }}>
          {call.agents.length ? (
            <View style={{ gap: 9 }}>
              <T w={700}>What you can say</T>
              {say.map(([a, b]) => (
                <View key={a}>
                  <T size={15} w={500}>{a}</T>
                  <T size={14} color={p.soft}>{b}</T>
                </View>
              ))}
            </View>
          ) : null}
          <View style={[s.facts, { backgroundColor: p.raised }]}>
            {facts.filter(([, v]) => v).map(([k, v]) => (
              <View key={k} style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between' }}>
                <T size={14} color={p.soft}>{k}</T>
                <T size={14} w={500} selectable mono={k === 'Fingerprint' || k === 'Address'} style={{ flexShrink: 1 }}>{v}</T>
              </View>
            ))}
          </View>
          {attached && stop ? <Button title="Turn HeyAgent off" kind="plain" onPress={() => setSure(true)} /> : null}
        </ScrollView>
      )}
    </Sheet>
  );
}

const s = StyleSheet.create({ facts: { borderRadius: 18, padding: 16, gap: 9 } });
