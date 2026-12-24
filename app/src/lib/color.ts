// Colors are worked out in OKLCH, like on HeyAgent's page: the same lightness looks equally light in
// every agent's color, so text stays readable on all of them.
export type Lch = { l: number; c: number; h: number };

const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
export const rgb = (hex: string): [number, number, number] => [channel(hex, 1), channel(hex, 3), channel(hex, 5)];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function lch(hex: string): Lch {
  const [r, g, b] = rgb(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, bb),
           h: (Math.atan2(bb, a) * 180) / Math.PI };
}

function linear({ l, c, h }: Lch): number[] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
          -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
          -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
}

/** As a #rrggbb color. When a screen can't show it that vivid, it gets paler but keeps its hue and lightness. */
export function hex(color: Lch): string {
  const fits = (c: number) => linear({ ...color, c }).every((v) => v > -0.0005 && v < 1.0005);
  let c = color.c;
  if (!fits(c)) {
    let low = 0;
    for (let i = 0; i < 12; i++) {
      const mid = (low + c) / 2;
      if (fits(mid)) low = mid;
      else c = mid;
    }
    c = low;
  }
  return '#' + linear({ ...color, c }).map((v) => Math.round(Math.min(1, Math.max(0, fromLinear(Math.max(0, v)))) * 255)
    .toString(16).padStart(2, '0')).join('');
}

/** A color at another lightness, with its chroma scaled and its hue turned. */
export function shade(color: string, l: number, chroma = 1, turn = 0): string {
  const from = lch(color);
  return hex({ l, c: from.c * chroma, h: from.h + turn });
}

/** A neutral with a breath of the color in it. */
const tinted = (color: string, l: number, c: number) => hex({ l, c, h: lch(color).h });

// ------------------------------------------------------------------ the conversation and other pages
export type Paper = ReturnType<typeof makePaper>;

function makePaper(color: string, dark: boolean) {
  const t = (l: number, c: number) => tinted(color, l, c);
  return dark
    ? { dark, paper: t(0.2, 0.016), raised: t(0.265, 0.022), rule: t(0.33, 0.02), ink: t(0.95, 0.008),
        soft: t(0.74, 0.018), accent: shade(color, 0.76), strong: shade(color, 0.55), onStrong: '#ffffff',
        mine: shade(color, 0.42, 0.8), onMine: t(0.97, 0.02), bad: '#ff8a83', badPaper: '#44211e', badInk: '#ffb4ab',
        good: '#4ade80', warn: '#f7b955' }
    : { dark, paper: t(0.985, 0.006), raised: t(0.95, 0.014), rule: t(0.9, 0.014), ink: t(0.24, 0.02),
        soft: t(0.5, 0.02), accent: shade(color, 0.54), strong: shade(color, 0.53), onStrong: '#ffffff',
        mine: shade(color, 0.53), onMine: '#ffffff', bad: '#c62a2f', badPaper: '#fde7e4', badInk: '#8c1d18',
        good: '#137a3a', warn: '#9a5b00' };
}

const papers = new Map<string, Paper>();
export function paper(color: string, dark: boolean): Paper {
  const key = `${color}${dark}`;
  let p = papers.get(key);
  if (!p) papers.set(key, (p = makePaper(color, dark)));
  return p;
}

// ------------------------------------------------------------------ the room around the bubble
export const AMBER = '#fbbf24';
export type Room = { glow: string; from: string; to: string; on: string; soft: string; glass: string; glassMore: string;
                     dark: boolean };

/** Its light says what is going on: dim while asleep, bright in a call, grey when muted, amber when an
 *  agent waits for an answer. */
export function room(color: string, mood: string): Room {
  const asking = mood === 'approval';
  const [light, tone] = asking ? [0.8, 1] : mood === 'idle' ? [0.37, 0.72] : mood === 'muted' ? [0.33, 0.16]
    : mood === 'offline' ? [0.27, 0] : [0.55, 1];
  const base = asking ? AMBER : color;
  return {
    glow: shade(base, light + 0.15, tone, 8), from: shade(base, light, tone), to: shade(base, light - 0.19, tone * 0.9, -18),
    ...(asking
      ? { on: '#2a1800', soft: 'rgba(42,24,0,0.78)', glass: 'rgba(42,24,0,0.12)', glassMore: 'rgba(42,24,0,0.2)', dark: false }
      : { on: '#ffffff', soft: 'rgba(255,255,255,0.78)', glass: 'rgba(255,255,255,0.15)',
          glassMore: 'rgba(255,255,255,0.26)', dark: true }),
  };
}
