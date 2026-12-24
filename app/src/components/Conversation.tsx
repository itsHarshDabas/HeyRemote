import { ArrowDown } from 'lucide-react-native';
import { memo, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, FlatListInstance, ScrollView, StyleSheet, View } from 'react-native';

import type { Who } from '../lib/agents';
import { clock, Item, Step } from '../lib/chat';
import { paper } from '../lib/color';
import { useHeyAgent } from '../lib/usePc';
import { Icon, Press, T, usePaper, useTicks } from '../theme';
import { Chip } from './Chip';
import { Prose } from './Prose';

const STEPS_SHOWN = 4;
const LONG = 420; // characters of what agents write each other that are shown at first
const IDEAS = ['What changed in this repo today?', 'Run the tests and tell me what fails.',
  'Walk me through how this project fits together.'];

export function Conversation({ onIdea, bottom }: { onIdea: (text: string) => void; bottom: number }) {
  const ha = useHeyAgent();
  const p = usePaper();
  const list = useRef<FlatListInstance>(null);
  const [away, setAway] = useState(false);
  const { items } = ha.chat;
  const newest = useMemo(() => [...items].reverse(), [items]);
  const { agents } = ha.call;
  const who = useMemo(() => {
    const known = new Map<string, Who>();
    return (name: string) => {
      if (!known.has(name)) known.set(name, ha.call.agent(name));
      return known.get(name)!;
    };
  }, [agents]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!items.length) return <Welcome who={ha.call.agent()} online={ha.call.connected} onIdea={onIdea} />;
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        ref={list}
        inverted
        data={newest}
        keyExtractor={(i) => i.key}
        renderItem={({ item }) => <Row item={item} who={who} />}
        contentContainerStyle={{ gap: 16, paddingHorizontal: 18, paddingTop: bottom, paddingBottom: 14 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        initialNumToRender={14}
        maintainVisibleContentPosition={away ? { minIndexForVisible: 1 } : undefined}
        scrollEventThrottle={100}
        onScroll={(e) => setAway(e.nativeEvent.contentOffset.y > 140)}
      />
      {away ? (
        <Press onPress={() => list.current?.scrollToOffset({ offset: 0, animated: true })}
               style={[s.jump, { backgroundColor: p.ink, bottom: bottom + 4 }]}>
          <ArrowDown size={16} color={p.paper} strokeWidth={2.6} />
          <T size={14} w={600} color={p.paper}>Newest</T>
        </Press>
      ) : null}
    </View>
  );
}

function Welcome({ who, online, onIdea }: { who: Who; online: boolean; onIdea: (text: string) => void }) {
  const p = usePaper();
  return (
    <ScrollView contentContainerStyle={s.welcome} keyboardShouldPersistTaps="handled">
      {!online ? <T color={p.soft} style={{ textAlign: 'center' }}>HeyAgent isn't running.</T> : who.available ? (
        <>
          <T color={p.soft} style={{ textAlign: 'center', marginBottom: 4 }}>Ask anything, out loud or down here.</T>
          {IDEAS.map((idea) => (
            <Press key={idea} onPress={() => onIdea(idea)} style={[s.idea, { backgroundColor: p.raised }]}>
              <T size={15}>{idea}</T>
            </Press>
          ))}
        </>
      ) : (
        <>
          <T color={p.soft} style={{ textAlign: 'center' }}>
            {who.label} isn't installed on your PC yet.{who.install ? ' This installs it:' : ''}
          </T>
          {who.install ? <T mono selectable size={14} style={[s.idea, { backgroundColor: p.raised }]}>{who.install}</T> : null}
        </>
      )}
    </ScrollView>
  );
}

const Row = memo(function Row({ item: i, who }: { item: Item; who: (name: string) => Who }) {
  const p = usePaper();
  if (i.kind === 'you') {
    const mine = paper(who(i.agent).color, p.dark);
    return (
      <View style={{ alignSelf: 'flex-end', maxWidth: '86%', alignItems: 'flex-end' }}>
        <View style={[s.mine, { backgroundColor: mine.mine }]}><T selectable color={mine.onMine}>{i.text}</T></View>
        <T size={13} color={p.soft} style={{ marginTop: 3, marginRight: 6 }}>
          {[i.note, i.toOther ? `to ${who(i.agent).label}` : '', clock(i.ts)].filter(Boolean).join('  ')}
        </T>
      </View>
    );
  }
  if (i.kind === 'agent') {
    const a = who(i.agent);
    return (
      <View>
        <View style={s.head}>
          <Chip who={{ ...a, available: true }} />
          <T size={15} w={600}>{a.label}</T>
          <T size={13} color={p.soft}>{i.when}</T>
        </View>
        {i.live ? <T>{i.text} <T color={paper(a.color, p.dark).accent}>●</T></T> : <Prose text={i.text} />}
      </View>
    );
  }
  if (i.kind === 'team') return <Team item={i} who={who} />;
  if (i.kind === 'steps') return <Steps steps={i.steps} color={paper(who(i.agent).color, p.dark).accent} />;
  if (i.kind === 'error') {
    return (
      <View style={[s.error, { backgroundColor: p.badPaper }]}>
        <Icon name="alert" color={p.badInk} />
        <T selectable size={15} color={p.badInk} style={{ flex: 1 }}>{i.text}</T>
      </View>
    );
  }
  return <T size={14} color={p.soft} style={{ alignSelf: 'center', textAlign: 'center' }}>{i.text}</T>;
});

/** What one agent asked another, or its answer. */
function Team({ item: i, who }: { item: Extract<Item, { kind: 'team' }>; who: (name: string) => Who }) {
  const p = usePaper();
  const [open, setOpen] = useState(false);
  const from = who(i.agent);
  const to = who(i.to);
  const long = i.text.length > LONG;
  const text = long && !open ? i.text.slice(0, LONG).replace(/\s+\S*$/, '') + ' …' : i.text;
  return (
    <View>
      <View style={s.head}>
        <View style={{ flexDirection: 'row' }}>
          <Chip who={{ ...from, available: true }} />
          <Chip who={{ ...to, available: true }} style={{ marginLeft: -7, borderWidth: 2, borderColor: p.paper, width: 28,
                                                          height: 28, borderRadius: 14, marginVertical: -2 }} />
        </View>
        <T size={14} style={{ flexShrink: 1 }}><T size={14} w={600}>{from.label}</T> {i.did} <T size={14} w={600}>{to.label}</T></T>
        <T size={13} color={p.soft}>{i.when}</T>
      </View>
      <Prose text={text} color={p.soft} />
      {long ? (
        <Press onPress={() => setOpen(!open)} style={{ alignSelf: 'flex-start', marginTop: 4 }}>
          <T size={14} w={600} style={{ textDecorationLine: 'underline' }}>{open ? 'Show less' : 'Show all'}</T>
        </Press>
      ) : null}
    </View>
  );
}

/** What an agent does while it works, one line per tool call. Long lists fold to the last few. */
function Steps({ steps, color }: { steps: Step[]; color: string }) {
  const p = usePaper();
  const [open, setOpen] = useState(false);
  const hidden = steps.length - STEPS_SHOWN;
  return (
    <View style={{ gap: 5 }}>
      {hidden > 0 ? (
        <Press onPress={() => setOpen(!open)} style={{ alignSelf: 'flex-start' }}>
          <T size={14} w={600} style={{ textDecorationLine: 'underline' }}>
            {open ? 'Show fewer steps' : `${hidden} earlier step${hidden === 1 ? '' : 's'}`}
          </T>
        </Press>
      ) : null}
      {(open ? steps : steps.slice(-STEPS_SHOWN)).map((x, i) => (
        <View key={`${i}${x.since}`} style={{ flexDirection: 'row', gap: 9, alignItems: 'flex-start' }}>
          <View style={{ width: 16, height: 20, alignItems: 'center', justifyContent: 'center' }}>
            {x.mark === 'now' ? <ActivityIndicator size={14} color={color} />
              : <Icon name={x.mark} size={16} color={x.mark === 'cross' ? p.bad : color} />}
          </View>
          <T size={14} w={x.mark === 'now' ? 500 : 400} color={x.mark === 'now' ? p.ink : p.soft} style={{ flexShrink: 1 }}>
            {x.text}{x.mark === 'now' ? <Since at={x.since} /> : null}
          </T>
        </View>
      ))}
    </View>
  );
}

function Since({ at }: { at: number }) {
  const p = usePaper();
  useTicks(1000);
  const s = Math.floor(Date.now() / 1000 - at);
  return s > 1 ? <T size={14} color={p.soft}>  {s}s</T> : null;
}

const s = StyleSheet.create({
  welcome: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 22 },
  idea: { paddingVertical: 11, paddingHorizontal: 18, borderRadius: 22, overflow: 'hidden' },
  mine: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 20, borderBottomRightRadius: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 6 },
  error: { flexDirection: 'row', gap: 10, padding: 12, paddingRight: 16, borderRadius: 16 },
  jump: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, height: 38,
          paddingHorizontal: 15, borderRadius: 19, elevation: 4, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 } },
});
