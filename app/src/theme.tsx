// Type, colors and the few building blocks every screen uses.
import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular';
import { Onest_400Regular } from '@expo-google-fonts/onest/400Regular';
import { Onest_500Medium } from '@expo-google-fonts/onest/500Medium';
import { Onest_600SemiBold } from '@expo-google-fonts/onest/600SemiBold';
import { Onest_700Bold } from '@expo-google-fonts/onest/700Bold';
import * as Haptics from 'expo-haptics';
import { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Keyboard, Platform, Pressable, PressableProps, StyleProp, Text, TextProps,
  TextStyle, useColorScheme, useWindowDimensions, ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { Paper, paper } from './lib/color';
import { Mark, MARKS } from './lib/marks';

export const BRAND = '#22d3ee';
export const FONTS = { JetBrainsMono_400Regular, Onest_400Regular, Onest_500Medium, Onest_600SemiBold, Onest_700Bold };
const WEIGHTS = { 400: 'Onest_400Regular', 500: 'Onest_500Medium', 600: 'Onest_600SemiBold', 700: 'Onest_700Bold' };
export const MONO = 'JetBrainsMono_400Regular';

// ------------------------------------------------------------------ colors
export const PaperContext = createContext<Paper | null>(null);

/** The colors of the page we are on: light or dark like the phone, with a breath of the agent's color. */
export function usePaper(color?: string): Paper {
  const dark = useColorScheme() !== 'light';
  const around = useContext(PaperContext);
  return color || !around ? paper(color ?? BRAND, dark) : around;
}

// ------------------------------------------------------------------ text and icons
type TProps = TextProps & { size?: number; w?: keyof typeof WEIGHTS; color?: string; mono?: boolean };

export function T({ size = 16, w = 400, color, mono, style, ...rest }: TProps) {
  const p = usePaper();
  const base: TextStyle = { fontFamily: mono ? MONO : WEIGHTS[w], fontSize: size, color: color ?? p.ink,
                            lineHeight: Math.round(size * (size > 21 ? 1.24 : 1.45)) };
  return <Text maxFontSizeMultiplier={1.5} {...rest} style={[base, style]} />;
}

/** One of HeyAgent's own icons. */
export function Icon({ name, size = 22, color }: { name: Mark; size?: number; color: string }) {
  const xml = useMemo(() => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${
    MARKS[name].replaceAll('currentColor', color)}</svg>`, [name, color]);
  return <SvgXml xml={xml} width={size} height={size} />;
}

// ------------------------------------------------------------------ touch
export function buzz(kind: 'light' | 'medium' | 'yes' | 'no' | 'ask') {
  const { ImpactFeedbackStyle: I, NotificationFeedbackType: N } = Haptics;
  const done = kind === 'light' ? Haptics.impactAsync(I.Light) : kind === 'medium' ? Haptics.impactAsync(I.Medium)
    : Haptics.notificationAsync(kind === 'yes' ? N.Success : kind === 'no' ? N.Error : N.Warning);
  done.catch(() => {});
}

type PressProps = Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; children?: ReactNode;
                                                                 label?: string };

export function Press({ style, label, disabled, ...rest }: PressProps) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} hitSlop={6} {...rest}
               accessibilityState={{ disabled: !!disabled, ...rest.accessibilityState }}
               style={({ pressed }) => [style, pressed && { opacity: 0.72, transform: [{ scale: 0.98 }] },
                                        disabled && { opacity: 0.42 }]} />
  );
}

// ------------------------------------------------------------------ motion and layout
export function useCalm(): boolean {
  const [calm, setCalm] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setCalm).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setCalm);
    return () => sub.remove();
  }, []);
  return calm;
}

/** Follows `to` on a spring, or at once for people who asked their phone for less motion. */
export function useSpring(to: number, native = true): Animated.Value {
  const calm = useCalm();
  const value = useRef(new Animated.Value(to)).current;
  useEffect(() => {
    if (calm) value.setValue(to);
    else Animated.spring(value, { toValue: to, useNativeDriver: native, damping: 26, stiffness: 240, mass: 1 }).start();
  }, [to, calm, native, value]);
  return value;
}

/** How much of the screen the keyboard covers. Android draws the app behind it, just like iOS. */
export function useKeyboard(): number {
  const { height } = useWindowDimensions();
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const [show, hide] = Platform.OS === 'ios' ? (['keyboardWillShow', 'keyboardWillHide'] as const)
      : (['keyboardDidShow', 'keyboardDidHide'] as const);
    const subs = [
      Keyboard.addListener(show, (e) => {
        Keyboard.scheduleLayoutAnimation(e);
        setCovered(Math.max(0, height - e.endCoordinates.screenY));
      }),
      Keyboard.addListener(hide, (e) => {
        Keyboard.scheduleLayoutAnimation(e);
        setCovered(0);
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [height]);
  return covered;
}

/** Draws again every `ms` while `on`, for what changes with time alone. */
export function useTicks(ms: number, on = true): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
}
