import { type Ref, useImperativeHandle, useRef, useState } from 'react';
import { Platform, StyleSheet, TextInput, TextInputInstance, View } from 'react-native';

import { shade } from '../lib/color';
import type { Talk } from '../lib/useTalk';
import { useHeyAgent } from '../lib/usePc';
import { buzz, Icon, Press, T, usePaper, useTicks } from '../theme';
import { TalkButton } from './TalkButton';
import { clock } from './Words';

// Phones grow the box with the text by themselves. A browser has to be asked.
const web = Platform.OS === 'web';
const WEB_ONE_LINE = web ? { rows: 1 } : {};
const WEB_GROWS = web ? ({ fieldSizing: 'content', outlineStyle: 'none' } as object) : null;

export type ComposerHandle = { write: (text: string) => void };

/** Write to the agent, or talk to it from down here. It keeps the text to itself, so that typing draws
 *  this box again and not the whole screen. */
export function Composer({ talk, ref }: { talk: Talk; ref: Ref<ComposerHandle> }) {
  const [text, setText] = useState('');
  const box = useRef<TextInputInstance>(null);
  useImperativeHandle(ref, () => ({ write: (t) => {
    setText(t);
    box.current?.focus();
  } }), []);
  const ha = useHeyAgent();
  const p = usePaper();
  const [focus, setFocus] = useState(false);
  const { call } = ha;
  const who = call.agent();
  const send = () => {
    const t = text.trim();
    if (!t) return;
    if (ha.do({ cmd: 'text', agent: call.focus, text: t })) {
      setText(''); // nothing you wrote gets lost
      buzz('light');
    }
  };
  const glow = shade(who.color, 0.62);
  return (
    <View style={[s.box, { backgroundColor: p.raised, borderColor: focus ? glow : p.raised }]}>
      {talk.on ? <Recording talk={talk} /> : (
        <TextInput ref={box} value={text} onChangeText={setText} multiline onFocus={() => setFocus(true)}
                   onBlur={() => setFocus(false)} placeholder={call.connected ? `Message ${who.label}` : "HeyAgent isn't running"}
                   placeholderTextColor={p.soft} accessibilityLabel={`Message ${who.label}`} submitBehavior="newline"
                   {...WEB_ONE_LINE} style={[s.input, WEB_GROWS, { color: p.ink }]} />
      )}
      {text.trim() && !talk.on ? (
        <Press label="Send" onPress={send} disabled={!call.connected} style={[s.send, { backgroundColor: p.strong }]}>
          <Icon name="send" color="#ffffff" />
        </Press>
      ) : (
        <TalkButton talk={talk} size={44} back={p.strong} ink="#ffffff" halo={p.rule} disabled={!call.connected}
                    label={`Talk to ${who.label}`} />
      )}
    </View>
  );
}

function Recording({ talk }: { talk: Talk }) {
  const p = usePaper();
  useTicks(250);
  const s0 = Math.max(0, Math.floor((Date.now() - talk.since) / 1000));
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, height: 46 }}>
      <Press label="Throw away" onPress={talk.cancel}><Icon name="cross" color={p.soft} /></Press>
      <T style={{ fontVariant: ['tabular-nums'] }}>{clock(s0)}</T>
      <T color={p.soft} size={15} numberOfLines={1} style={{ flex: 1 }}>{talk.free ? 'Tap to send' : 'Let go to send'}</T>
    </View>
  );
}

const s = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginHorizontal: 12, paddingLeft: 18, paddingRight: 5, paddingVertical: 4,
         borderRadius: 28, borderWidth: 2 },
  input: { flex: 1, minWidth: 0, minHeight: 46, maxHeight: 160, paddingTop: 11, paddingBottom: 11, fontSize: 16, lineHeight: 23, fontFamily: 'Onest_400Regular',
           textAlignVertical: 'center' },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
