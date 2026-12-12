import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

/** The HeyRemote mark: a prompt chevron sending a signal. Same artwork as docs/logo.svg. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <Defs>
        <LinearGradient id="hr" gradientUnits="userSpaceOnUse" x1="260" y1="300" x2="790" y2="730">
          <Stop offset="0" stopColor="#22d3ee" />
          <Stop offset="1" stopColor="#10b981" />
        </LinearGradient>
      </Defs>
      <Rect width="1024" height="1024" rx="230" fill="#11151f" />
      <Path d="M288 372 L440 512 L288 652" stroke="url(#hr)" strokeWidth={84} strokeLinecap="round"
            strokeLinejoin="round" fill="none" />
      <Path d="M548 400 A150 150 0 0 1 548 624" stroke="url(#hr)" strokeWidth={64} strokeLinecap="round" fill="none" />
      <Path d="M648 300 A290 290 0 0 1 648 724" stroke="url(#hr)" strokeWidth={64} strokeLinecap="round" fill="none"
            opacity={0.7} />
    </Svg>
  );
}
