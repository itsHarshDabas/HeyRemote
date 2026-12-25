// TEMPORARY: which kind of text box loses words on a slow phone?
import { useLocalSearchParams } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, type TextInputInstance, View } from 'react-native';

import { Bubble } from '../components/Bubble';

const box = { borderWidth: 1, minHeight: 46, maxHeight: 160, fontSize: 16, lineHeight: 23, margin: 8, padding: 10, color: '#000' } as const;
const say = (...a: unknown[]) => console.log('BOX', ...a);

function A() {
  const [t, set] = useState('');
  return <TextInput accessibilityLabel="box A" multiline value={t} style={box} onChangeText={(x) => { say('A', x.length); set(x); }}
                    onLayout={(e) => say('A height', Math.round(e.nativeEvent.layout.height))} />;
}

function B() {
  const ref = useRef<TextInputInstance>(null);
  const [has, setHas] = useState(false);
  return (
    <View>
      <TextInput ref={ref} accessibilityLabel="box B" multiline style={box} onChangeText={(x) => { say('B', x.length); setHas(!!x.trim()); }}
                 onLayout={(e) => say('B height', Math.round(e.nativeEvent.layout.height))} />
      <Pressable accessibilityLabel="empty B" onPress={() => { say('B clear'); ref.current?.clear(); setHas(false); }}><Text>empty B {has ? 'some' : 'none'}</Text></Pressable>
    </View>
  );
}

function C() {
  const words = useRef('');
  const [base, setBase] = useState<string>();
  const [has, setHas] = useState(false);
  useLayoutEffect(() => {
    if (base) setBase('');
  }, [base]);
  return (
    <View>
      <TextInput accessibilityLabel="box C" multiline style={box} defaultValue={base} onChangeText={(x) => { say('C', x.length); words.current = x; setHas(!!x.trim()); }}
                 onLayout={(e) => say('C height', Math.round(e.nativeEvent.layout.height))} />
      <Pressable accessibilityLabel="empty C" onPress={() => { say('C flip'); setBase(words.current); words.current = ''; setHas(false); }}><Text>empty C {has ? 'some' : 'none'}</Text></Pressable>
    </View>
  );
}

export default function Boxes() {
  const { calm } = useLocalSearchParams<{ calm?: string }>();
  return (
    <ScrollView keyboardShouldPersistTaps="always" contentContainerStyle={{ paddingTop: 40, backgroundColor: '#fff' }}>
      {calm ? null : <View style={{ alignItems: 'center' }}><Bubble size={60} mood="speaking" color="#c96442" loud={() => 0.5} pops={0} /></View>}
      <Text>{calm ? 'calm' : 'busy'}</Text>
      <A key={`a${calm}`} /><B key={`b${calm}`} /><C key={`c${calm}`} />
    </ScrollView>
  );
}
