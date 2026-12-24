import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ChevronDown, ChevronLeft, ChevronUp, Ellipsis, RotateCw, ScanLine, SquareTerminal } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, BackHandler, Keyboard, PanResponder, StyleSheet, TextInputInstance,
  useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AgentBar } from '../../../components/AgentBar';
import { Bubble } from '../../../components/Bubble';
import { Chip } from '../../../components/Chip';
import { Composer } from '../../../components/Composer';
import { Conversation } from '../../../components/Conversation';
import { MenuSheet } from '../../../components/MenuSheet';
import { ModelSheet, PermissionSheet, Picker, SessionSheet, Settings, VoiceSheet } from '../../../components/Pickers';
import { Room } from '../../../components/Room';
import { TalkButton } from '../../../components/TalkButton';
import { clock, Words } from '../../../components/Words';
import type { Line, Mood } from '../../../lib/call';
import { room as roomFor, shade } from '../../../lib/color';
import { plain } from '../../../lib/prose';
import { useHeyAgent, usePc } from '../../../lib/usePc';
import { useTalk } from '../../../lib/useTalk';
import { buzz, Icon, PaperContext, Press, T, useCalm, useKeyboard, usePaper, useTicks } from '../../../theme';

const HEAD = 54;
const AGENTS = 58;
const PEEK = 76;
const SMALL = 46; // the bubble next to the conversation
const FINDING_MS = 2500; // the PC needs a moment to find HeyAgent. Until then it isn't "not running".

export default function HeyAgentScreen() {
  const pc = usePc();
  const ha = useHeyAgent();
  const { call, chat } = ha;
  const { status, ready } = pc;
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboard();
  const calm = useCalm();
  const [picker, setPicker] = useState<Picker>(null);
  const [menu, setMenu] = useState(false);
  const [text, setText] = useState('');
  const box = useRef<TextInputInstance>(null);
  useTicks(500); // some moods end by themselves

  // ------------------------------------------------------------ what is going on
  const online = status === 'online';
  const finding = online && !ha.attached && Date.now() - ha.goneSince < FINDING_MS;
  const start = ready?.actions.find((a) => a.id === ready.heyagent.start_action);
  const lastStart = start && pc.runs.find((r) => r.action === start.id);
  const starting = !!lastStart && !lastStart.done;
  const down = online && !ha.attached && !finding; // HeyAgent isn't running

  const talk = useTalk({
    onStart: () => call.mood === 'speaking' && ha.do({ cmd: 'stop' }), // or it would talk over you
    onAudio: (format, data) => {
      if (ha.do({ cmd: 'audio', format, data, agent: call.focus })) call.sentVoice();
    },
    say: pc.say,
  });
  const mood: Mood = talk.on ? 'hearing' : call.mood;
  const who = call.agent();
  const room = roomFor(call.agents.length ? who.color : '#22d3ee', mood);
  const p = usePaper(call.agents.length ? who.color : undefined);
  const inCall = !!call.active;

  let line: Line = call.line;
  let note = '';
  if (talk.on) line = { title: 'Hearing you', text: talk.free ? 'Tap the button to send it.' : 'Let go to send. Slide away to cancel.', tone: 'hint' };
  else if (!online) {
    line = status === 'connecting' ? { title: 'Connecting', text: pc.pc?.name ?? '', tone: 'hint' }
      : { title: status === 'denied' ? 'Not allowed in' : `Can't reach ${pc.pc?.name ?? 'your PC'}`, text: pc.error, tone: 'hint' };
    if (status === 'offline') note = 'Is it on, with HeyRemote running, on the same Wi-Fi? It keeps trying.';
    if (status === 'denied') note = 'Press p in HeyRemote on your PC, then pair this phone again.';
  } else if (!ready?.heyagent.enabled) line = { title: 'HeyAgent is turned off', text: "This PC's heyremote.toml says so.", tone: 'hint' };
  else if (starting) line = { title: 'Starting HeyAgent', text: 'The first start loads the voices, which takes a while.', tone: 'hint' };
  else if (finding) line = { title: 'Connected', text: 'Looking for HeyAgent', tone: 'hint' };
  else if (down) {
    line = { title: "HeyAgent isn't running", text: start ? `Start it on ${ready?.name ?? 'your PC'}.` : `Start it on ${ready?.name ?? 'your PC'} with “heyagent start”.`, tone: 'hint' };
    if (lastStart?.done && lastStart.code !== 0) note = plain(lastStart.message || lastStart.out || lastStart.how || '').slice(-200);
  }

  useEffect(() => {
    if (!inCall && !talk.on) return;
    activateKeepAwakeAsync('call').catch(() => {});
    return () => {
      deactivateKeepAwake('call').catch(() => {});
    };
  }, [inCall, talk.on]);

  // ------------------------------------------------------------ the conversation slides over the room
  const [open, setOpen] = useState(false);
  const top = insets.top + HEAD + AGENTS;
  const compact = height - insets.top - insets.bottom < 700; // an iPhone SE, or half of a split screen
  const tiny = height - insets.top - insets.bottom < 500;
  const chatting = call.connected || !!chat.latest || open; // without HeyAgent there is nobody to write to
  const peek = (chatting ? PEEK : 0) + insets.bottom;
  const travel = Math.max(1, height - top - peek);
  const slide = useRef(new Animated.Value(0)).current; // 0 the room, 1 the conversation
  const now = useRef({ open, travel });
  now.current = { open, travel };

  const show = useCallback((to: boolean) => {
    setOpen(to);
    if (!to) Keyboard.dismiss();
    if (calm) slide.setValue(to ? 1 : 0);
    else Animated.spring(slide, { toValue: to ? 1 : 0, useNativeDriver: true, damping: 28, stiffness: 260, mass: 1 }).start();
  }, [slide, calm]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => slide.setValue(Math.min(1, Math.max(0, (now.current.open ? 1 : 0) - g.dy / now.current.travel))),
    onPanResponderRelease: (_, g) => {
      const far = -g.dy / now.current.travel;
      show(Math.abs(g.vy) > 0.4 ? g.vy < 0 : (now.current.open ? 1 + far : far) > 0.5);
    },
    onPanResponderTerminate: () => show(now.current.open),
  })).current;

  useEffect(() => {
    if (!open) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      show(false);
      return true;
    });
    return () => back.remove();
  }, [open, show]);

  // ------------------------------------------------------------ the bubble moves along
  const [stage, setStage] = useState({ y: 0, height: 0 });
  const big = Math.round(Math.max(1, Math.min(width * 0.6, stage.height * (compact ? 0.92 : 0.8), 300)));
  const at = stage.y + stage.height / 2;
  const move = (from: number, to: number) => slide.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  const loud = useCallback(() => (talk.on ? talk.level.current : call.mood === 'speaking' ? call.voice
    : ['hearing', 'listening', 'approval'].includes(call.mood) ? call.level : 0), [call, talk.on, talk.level]);
  const helper = call.helper ? call.agent(call.helper) : null;
  const latest = chat.latest;

  const controlsStyle = [s.controls, compact && { minHeight: 114 }, width < 370 && { gap: 8 }];
  const talkSize = compact ? 68 : 84;
  const controls = down || !online || !ready?.heyagent.enabled ? (
    <View style={controlsStyle}>
      {status === 'denied' ? <Round big label="Pair again" room={room} onPress={() => router.push('/pair')} icon={<ScanLine size={32} color={room.to} strokeWidth={2.3} />} />
        : status === 'offline' ? <Round big label="Try again" room={room} onPress={pc.retry} icon={<RotateCw size={30} color={room.to} strokeWidth={2.4} />} />
        : down && start ? (
          <Round big label={starting ? 'Starting' : 'Start HeyAgent'} room={room} disabled={starting}
                 onPress={() => {
                   buzz('medium');
                   pc.run(start);
                 }}
                 icon={starting ? <ActivityIndicator color={room.to} /> : <Icon name="power" size={34} color={room.to} />} />
        ) : null}
    </View>
  ) : (
    <View style={controlsStyle}>
      {talk.on ? <Round label="Cancel" room={room} onPress={talk.cancel} icon={<Icon name="cross" size={24} color={room.on} />} />
        : inCall || call.muted ? (
          <Round label={call.muted ? 'Unmute PC' : 'Mute PC'} room={room} on={call.muted} disabled={!call.mic}
                 onPress={() => ha.do({ cmd: 'mute', value: !call.muted })}
                 icon={<Icon name={call.muted ? 'mic-off' : 'mic'} size={24} color={call.muted ? '#2b2523' : room.on} />} />
        ) : (
          <Round label="PC mic" room={room} disabled={!call.mic || !who.available || !call.connected} hint="Starts a call with your PC's microphone"
                 onPress={() => {
                   buzz('light');
                   ha.do({ cmd: 'talk', agent: call.focus });
                 }}
                 icon={<Icon name="voice" size={24} color={room.on} />} />
        )}
      <View style={s.big}>
        <TalkButton talk={talk} size={talkSize} back={room.on} ink={shade(room.from, 0.36)} halo={room.glassMore} disabled={!who.available || !call.connected}
                    label={`Talk to ${who.label}`} />
        <T size={14} w={600} color={room.on}>{talk.on ? (talk.free ? 'Tap to send' : 'Let go to send') : 'Hold to talk'}</T>
      </View>
      <Round label="Hang up" room={room} disabled={!inCall || talk.on} icon={<Icon name="hangup" size={24} color={room.on} />}
             onPress={() => {
               buzz('medium');
               ha.do({ cmd: 'hangup' });
             }} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: room.to }}>
      <StatusBar style="light" />
      <Room room={room} />

      {/* ------------------------------------------------ the room */}
      <Animated.View pointerEvents={open ? 'none' : 'auto'} accessibilityElementsHidden={open}
                     importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
                     style={{ position: 'absolute', left: 0, right: 0, top: insets.top, height: height - insets.top - peek,
                              opacity: slide.interpolate({ inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' }) }}>
        <View style={s.head}>
          <Press label="Your PCs" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={s.plain}>
            <ChevronLeft size={26} color={room.on} />
          </Press>
          <View style={s.name}>
            <View style={{ width: 9, height: 9, borderRadius: 5,
                           backgroundColor: online ? '#4ade80' : status === 'connecting' ? '#fbbf24' : '#f87171' }} />
            <T size={17} w={600} color={room.on} numberOfLines={1} style={{ flexShrink: 1 }}>{pc.pc?.name ?? ''}</T>
          </View>
          <Press label="Scripts" onPress={() => router.push({ pathname: '/pc/[id]/scripts', params: { id: pc.id } })} style={s.plain}>
            <SquareTerminal size={23} color={room.on} strokeWidth={2.1} />
            {pc.runs.some((r) => !r.done) ? <View style={s.running} /> : null}
          </Press>
          <Press label="More" onPress={() => setMenu(true)} style={s.plain}><Ellipsis size={24} color={room.on} strokeWidth={2.4} /></Press>
        </View>
        <View style={{ height: AGENTS }} />
        <View style={{ flex: 1 }} onLayout={(e) => {
          const { y, height: h } = e.nativeEvent.layout;
          setStage({ y: insets.top + y, height: h });
        }} />
        <View style={{ minHeight: compact ? 86 : 118 }}><Words line={line} room={room} note={note} compact={compact} /></View>
        <View style={{ height: tiny && !call.stop ? 0 : compact ? 46 : 56, alignItems: 'center' }}>
          {call.stop && !talk.on ? (
            <Press onPress={() => {
              buzz('medium');
              ha.do(call.stop!.send);
            }} style={[s.stop, { backgroundColor: room.glassMore }]}>
              <Icon name="stop" size={18} color={room.on} />
              <T size={15} w={600} color={room.on}>{call.stop.label}</T>
            </Press>
          ) : null}
        </View>
        {tiny ? null : <Settings glass={{ on: room.on, back: room.glass }} onPick={setPicker} />}
        {controls}
      </Animated.View>

      {/* ------------------------------------------------ next to the conversation */}
      <Animated.View pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open}
                     importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
                     style={[s.head, { position: 'absolute', left: 0, right: 0, top: insets.top, paddingLeft: SMALL + 26,
                                       opacity: slide.interpolate({ inputRange: [0.5, 1], outputRange: [0, 1], extrapolate: 'clamp' }) }]}>
        <Press label="Back to the call" onPress={() => show(false)} style={{ flex: 1 }}>
          <T size={16} w={600} color={room.on} numberOfLines={1}>{line.title}{call.busyFor > 2 ? `  ${clock(call.busyFor)}` : ''}</T>
          {line.text && line.tone !== 'hint' ? <T size={13} color={room.soft} numberOfLines={1}>{line.text}</T> : null}
        </Press>
        {call.stop ? (
          <Press onPress={() => ha.do(call.stop!.send)} style={[s.stop, { backgroundColor: room.glassMore, height: 38 }]}>
            <Icon name="stop" size={16} color={room.on} />
            <T size={14} w={600} color={room.on}>{call.stop.label}</T>
          </Press>
        ) : null}
      </Animated.View>

      {stage.height > 60 ? (
        <Animated.View pointerEvents="none"
                       style={{ position: 'absolute', left: width / 2 - big / 2, top: at - big / 2, width: big, height: big, transform: [
                         { translateX: move(0, 14 + SMALL / 2 - width / 2) }, { translateY: move(0, insets.top + HEAD / 2 - at) },
                         { scale: move(1, SMALL / big) }] }}>
          <Bubble size={big} mood={mood} color={who.color} loud={loud} pops={ha.ended} />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.center]}>
            {call.agents.length ? (
              <Icon name={mood === 'muted' ? 'mic-off' : who.icon} size={big * 0.24}
                    color={mood === 'offline' || mood === 'muted' ? 'rgba(255,255,255,0.5)' : '#ffffff'} />
            ) : null}
          </View>
          {helper ? <Chip who={{ ...helper, available: true }} size={big * 0.27} style={s.helper} /> : null}
        </Animated.View>
      ) : null}

      <View style={{ position: 'absolute', left: 0, right: 0, top: insets.top + HEAD, height: AGENTS, paddingHorizontal: 12 }}>
        <AgentBar />
      </View>

      {/* ------------------------------------------------ the conversation */}
      <PaperContext.Provider value={p}>
        {chatting ? <Animated.View style={[s.sheet, { top, height: height - top, backgroundColor: p.paper,
                                          transform: [{ translateY: move(travel, 0) }] }]}>
          <View {...pan.panHandlers}>
            <Press label={open ? 'Back to the call' : 'Open the conversation'} hitSlop={0} onPress={() => show(!open)}>
              <View style={[s.grab, { backgroundColor: p.rule }]} />
              <Animated.View style={[s.peek, { opacity: slide.interpolate({ inputRange: [0, 0.4], outputRange: [1, 0], extrapolate: 'clamp' }) }]}>
                {latest?.kind === 'agent' ? <Chip who={{ ...call.agent(latest.agent), available: true }} size={28} /> : null}
                <T size={15} color={latest ? p.ink : p.soft} numberOfLines={2} style={{ flex: 1, lineHeight: 20 }}>
                  {latest ? `${latest.kind === 'you' ? 'You: ' : ''}${plain(latest.text).slice(0, 160)}` : `Message ${call.agents.length ? who.label : 'an agent'}`}
                </T>
                <View style={[s.up, { backgroundColor: p.raised }]}><ChevronUp size={20} color={p.ink} strokeWidth={2.4} /></View>
              </Animated.View>
            </Press>
          </View>
          <Animated.View pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open}
                         importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
                         style={{ position: 'absolute', left: 0, right: 0, top: 20, bottom: 0, paddingBottom: keyboard ? keyboard + 8 : insets.bottom + 10,
                                  opacity: slide.interpolate({ inputRange: [0.2, 0.7], outputRange: [0, 1], extrapolate: 'clamp' }) }}>
            {keyboard ? null : (
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingBottom: 8 }}>
                <View style={{ flex: 1 }}><Settings onPick={setPicker} /></View>
                <Press label="Back to the call" onPress={() => show(false)} style={[s.up, { backgroundColor: p.raised, marginRight: 14, marginLeft: 6 }]}>
                  <ChevronDown size={20} color={p.ink} strokeWidth={2.4} />
                </Press>
              </View>
            )}
            <Conversation bottom={call.approval ? 330 : 12} onIdea={(idea) => {
              setText(idea);
              box.current?.focus();
            }} />
            <Composer ref={box} talk={talk} text={text} setText={setText} />
          </Animated.View>
        </Animated.View> : null}

        <ModelSheet open={picker === 'model'} onClose={() => setPicker(null)} />
        <PermissionSheet open={picker === 'permission'} onClose={() => setPicker(null)} />
        <VoiceSheet open={picker === 'voice'} onClose={() => setPicker(null)} />
        <SessionSheet open={picker === 'session'} onClose={() => setPicker(null)} />
        <MenuSheet open={menu} onClose={() => setMenu(false)} />
      </PaperContext.Provider>
    </View>
  );
}

function Round({ label, icon, room, onPress, disabled, big, on, hint }: {
  label: string; icon: React.ReactNode; room: ReturnType<typeof roomFor>; onPress: () => void; disabled?: boolean; big?: boolean;
  on?: boolean; hint?: string }) {
  const size = big ? 84 : 58;
  return (
    <Press label={label} accessibilityHint={hint} onPress={onPress} disabled={disabled} style={big ? s.big : s.round}>
      <View style={[s.center, { width: size, height: size, borderRadius: size / 2, backgroundColor: big || on ? room.on : room.glass }]}>{icon}</View>
      <T size={14} w={big ? 600 : 500} color={big ? room.on : room.soft} numberOfLines={1}>{label}</T>
    </Press>
  );
}

const s = StyleSheet.create({
  head: { height: HEAD, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  plain: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  running: { position: 'absolute', top: 8, right: 7, width: 10, height: 10, borderRadius: 5, backgroundColor: '#fbbf24' },
  center: { alignItems: 'center', justifyContent: 'center' },
  helper: { position: 'absolute', right: '1%', bottom: '3%', borderWidth: 2, borderColor: 'rgba(255,255,255,0.6)' },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, paddingHorizontal: 18, borderRadius: 21 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 26, minHeight: 142, paddingBottom: 6 },
  round: { width: 84, alignItems: 'center', gap: 7, marginTop: 10 },
  big: { width: 124, alignItems: 'center', gap: 9 },
  sheet: { position: 'absolute', left: 0, right: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, marginTop: 8 },
  peek: { flexDirection: 'row', alignItems: 'center', gap: 11, height: PEEK - 14, paddingLeft: 20, paddingRight: 14 },
  up: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
});
