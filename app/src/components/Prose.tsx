import { memo, useMemo } from 'react';
import { Linking, ScrollView, View } from 'react-native';

import { Block, prose, Span } from '../lib/prose';
import { MONO, T, usePaper } from '../theme';

function Spans({ spans }: { spans: Span[] }) {
  const p = usePaper();
  return spans.map((x, i) =>
    x.style === 'code' ? <T key={i} mono size={14} style={{ backgroundColor: p.raised }}>{x.text}</T>
      : x.style === 'strong' ? <T key={i} w={700}>{x.text}</T>
        : x.style === 'link' ? (
          <T key={i} color={p.accent} style={{ textDecorationLine: 'underline' }} accessibilityRole="link"
             onPress={() => Linking.openURL(x.href!).catch(() => {})}>{x.text}</T>
        ) : x.text);
}

function Part({ b, color }: { b: Block; color?: string }) {
  const p = usePaper();
  if (b.kind === 'pre') {
    return (
      <ScrollView horizontal style={{ backgroundColor: p.raised, borderRadius: 12 }} contentContainerStyle={{ padding: 12 }}>
        <T selectable size={13} style={{ fontFamily: MONO }}>{b.text}</T>
      </ScrollView>
    );
  }
  if (b.kind === 'li') {
    return (
      <View style={{ flexDirection: 'row', gap: 8, marginTop: -4 }}>
        <T color={p.soft} style={{ minWidth: 14 }}>{b.mark}</T>
        <T selectable color={color} style={{ flex: 1 }}><Spans spans={b.spans} /></T>
      </View>
    );
  }
  return <T selectable w={b.title ? 700 : 400} color={color}><Spans spans={b.spans} /></T>;
}

export const Prose = memo(function Prose({ text, color }: { text: string; color?: string }) {
  const blocks = useMemo(() => prose(text), [text]);
  return <View style={{ gap: 9 }}>{blocks.map((b, i) => <Part key={i} b={b} color={color} />)}</View>;
});
