import { StyleSheet, View } from 'react-native';

import type { Line } from '../lib/call';
import type { Room } from '../lib/color';
import { useHeyAgent } from '../lib/usePc';
import { T, useTicks } from '../theme';

const PAGE = 130; // characters of a spoken text shown at a time

/** 65 -> "1:05" */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** The part of a long text that is being said, cut at a space. */
function page(text: string, at: number): [string, number] {
  let from = 0;
  while (text.length - from > PAGE * 1.25) {
    const space = text.lastIndexOf(' ', from + PAGE);
    const to = space > from ? space + 1 : from + PAGE;
    if (at < to) return [text.slice(from, to), from];
    from = to;
  }
  return [text.slice(from), from];
}

/** A caption whose words light up as they are said. */
function Spoken({ text, color, size }: { text: string; color: string; size: number }) {
  const { call } = useHeyAgent();
  useTicks(100, call.spoken < 1);
  const reached = call.spoken * text.length;
  const [shown, from] = page(text, reached);
  let at = from;
  let lit = '';
  let rest = '';
  for (const word of shown.split(/(\s+)/)) {
    if (at < reached) lit += word;
    else rest += word;
    at += word.length;
  }
  return (
    <T size={size} w={600} color={color} style={s.line} accessibilityLabel={text}>
      {lit}<T size={size} w={600} color={color} style={{ opacity: 0.5 }}>{rest}</T>
    </T>
  );
}

/** What is going on, in words. */
export function Words({ line, room, note, compact }: { line: Line; room: Room; note?: string; compact?: boolean }) {
  const { call } = useHeyAgent();
  useTicks(500);
  const busy = call.busyFor;
  const n = Math.min(line.text.length, line.tone === 'spoken' ? PAGE : 999);
  const size = (n > 150 ? 18 : n > 80 ? 21 : 26) - (compact ? 3 : 0);
  return (
    <View style={s.words}>
      <T size={16} w={600} color={room.soft} style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}>
        {line.title}{busy > 2 ? `  ${clock(busy)}` : ''}
      </T>
      {!line.text ? null : line.tone === 'spoken' ? <Spoken text={line.text} color={room.on} size={size} /> : (
        <T size={line.tone === 'code' ? 15 : line.tone === 'hint' ? Math.min(size, 21) : size} mono={line.tone === 'code'} w={500}
           color={room.on} selectable={line.tone === 'code'} numberOfLines={line.tone === 'code' ? undefined : compact ? 3 : 5} style={s.line}>
          {line.tone === 'said' ? `“${line.text}”` : line.text}
        </T>
      )}
      {note ? <T size={14} color={room.soft} style={{ textAlign: 'center' }}>{note}</T> : null}
    </View>
  );
}

const s = StyleSheet.create({
  words: { gap: 6, paddingHorizontal: 26, alignItems: 'center' },
  line: { textAlign: 'center', letterSpacing: -0.3 },
});
