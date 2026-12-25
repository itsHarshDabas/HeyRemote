// HeyAgent's soap bubble (web/static/bubble.js there), drawn on the phone's graphics chip. Its film swirls
// while an agent works, its skin trembles with the voice, sound runs through the air around it, and it
// pops when a call ends.
import { ExpoWebGLRenderingContext, GLView } from 'expo-gl';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import type { Mood } from '../lib/call';
import { rgb } from '../lib/color';
import { useCalm } from '../theme';

const WAVES = 24; // loudness readings that travel through the air around the bubble
const WAVE_S = 0.05;
// The picture always has this size and is scaled to fit: Android goes on drawing at the size it started with.
// That is about half the size it is seen at: soft enough not to see, a quarter of the work.
const DRAWN = 240;

const VERTEX = `#version 300 es
in vec2 at; void main() { gl_Position = vec4(at, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size;
uniform float t, level, awake, busy, stir, scale, pop, way, solid;
uniform vec3 tint;
uniform vec2 look;
uniform float wave[${WAVES}];
out vec4 color;

float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 11.7; a *= .5; } return s; }
float band(float x, float a, float b, float soft) { return smoothstep(a - soft, a + soft, x) * (1. - smoothstep(b - soft, b + soft, x)); }
float turn(float a, float b) { return abs(mod(a - b + 3.14159, 6.28318) - 3.14159); }

void main() {
  vec2 p = (gl_FragCoord.xy - .5 * size) / (.25 * size.y); // the picture is 4 wide, a full bubble has radius 1
  float pixel = 4. / size.y;
  float r = length(p), a = atan(p.y, p.x);
  float tremble = (.009 * sin(2. * a + t * 1.1) + .006 * sin(3. * a - t * 1.7 + 1.) + .004 * sin(5. * a + t * 2.6)) * (1. + 2.2 * level);
  float R = scale * (1. + tremble + .05 * level + .12 * pop);
  float d = r - R;
  float inside = smoothstep(pixel, -pixel, d);
  vec3 light = vec3(0.);
  float cover = 0.;

  if (inside < 1.) { // the air
    d = max(d, 0.);
    float x = d / .95;
    if (x < 1.) {
      float at = (way > 0. ? x : 1. - x) * ${WAVES - 1}.;
      int k = int(at);
      float loud = mix(wave[k], wave[min(k + 1, ${WAVES - 1})], fract(at));
      float ring = pow(.5 + .5 * cos(d * 30. - way * t * 24.), 5.);
      light += vec3(1.) * loud * ring * (1. - x) * (1. - x) * .55;
      light += mix(tint, vec3(1.), .35) * exp(-d * 5.5) * (.10 + .45 * level) * awake * (1. - x);
    }
    light *= 1. - inside;
  }

  if (inside > 0.) {
    vec2 q = p / R;
    float z = sqrt(max(0., 1. - dot(q, q)));
    float edge = 1. - z, len = length(q);
    float s = sin(t * .13), c = cos(t * .13);
    vec3 n = vec3(c * q.x + s * z, q.y, c * z - s * q.x);
    // The film: thin on top, thick below, always draining and swirling. Its thickness makes the colors.
    float f = fbm(n * 1.25 + vec3(0., -stir * .7, stir * .5));
    f = fbm(n * 1.1 + f * 1.9 + vec3(stir * .35, stir * .2, 0.));
    float path = (.62 + 1.25 * f - .34 * q.y) / max(.42, sqrt(1. - .62 * len * len));
    vec3 film = .5 + .5 * cos(6.28318 * (path * vec3(1., 1.14, 1.32) * 1.25 + vec3(.02, .36, .68)));
    film = mix(film, mix(tint, vec3(1.), .30), .50 - .18 * awake);
    vec3 skin = film * (.15 + .05 * awake + .92 * pow(edge, 1.45) * (.55 + .45 * awake));
    skin += mix(tint, vec3(1.), .25) * (.16 + .55 * level) * awake * smoothstep(1.05, 0., length(q - vec2(0., -.12)));
    skin += vec3(1.) * band(len, .955, .992, .012) * (.18 + .30 * smoothstep(-.6, 1., q.y));
    // A window above, seen in the front of the bubble and, upside down, in its back.
    vec2 h = q - look * .06;
    float hr = length(h), ha = atan(h.y, h.x);
    float pane = band(hr, .70, .885, .022) * (1. - smoothstep(.34, .46, turn(ha, 2.28)));
    skin += vec3(1.) * pane * (.30 + .30 * smoothstep(.70, .88, hr));
    skin += vec3(1.) * band(hr, .80, .865, .02) * (1. - smoothstep(.05, .13, turn(ha, 1.68))) * .42;
    vec2 g = q + look * .04;
    skin += mix(tint, vec3(1.), .55) * band(length(g), .76, .90, .035) * (1. - smoothstep(.22, .50, turn(atan(g.y, g.x), -.80))) * .30;
    // A spark that runs around the rim while the agent works.
    float run = turn(a, -t * 2.6);
    skin += vec3(1.) * band(len, .90, .985, .03) * exp(-run * run * 3.5) * busy;
    skin += mix(tint, vec3(1.), .12) * (.55 - .25 * edge + .18 * q.y) * solid; // against a bright room it needs a body
    cover = .05 + .20 * pow(edge, 2.) + .66 * solid;
    // It tears open from the top.
    float hole = .62 * fbm(vec3(q * 2.6, 7.)) + .42 * (.5 - .5 * q.y);
    float left = smoothstep(pop * 1.15 - .10, pop * 1.15 + .02, hole);
    if (pop > 0.) skin *= 1. + 1.6 * band(hole, pop * 1.15 - .06, pop * 1.15 + .06, .03);
    light += skin * left * inside;
    cover *= left * inside;
  }

  if (pop > 0.) for (int i = 0; i < 18; i++) { // droplets
    float h = hash(vec3(float(i), 3., 9.));
    float w = float(i) * 2.39996;
    vec2 at = vec2(cos(w), sin(w)) * scale * (1.02 + pop * (.35 + .65 * h)) - vec2(0., .55 * pop * pop);
    float drop = (.018 + .034 * h) * (1. - pop);
    light += mix(tint, vec3(1.), .6) * smoothstep(drop + pixel, drop - pixel, length(p - at)) * (1. - pop) * .9;
  }
  color = vec4(light, clamp(cover, 0., 1.));
}`;

const UNIFORMS = ['size', 't', 'level', 'awake', 'busy', 'stir', 'scale', 'pop', 'way', 'solid', 'tint', 'look',
  'wave'] as const;
type At = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

function build(gl: ExpoWebGLRenderingContext): At | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn('bubble:', gl.getShaderInfoLog(shader));
      return null;
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, 'at');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  return Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(program, n)])) as At;
}

const ease = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));

// size, how awake it looks, how fast it is stirred
const MOODS: Record<Mood, [number, number, number]> = {
  offline: [0.62, 0, 0], muted: [0.8, 0, 0], idle: [0.8, 0.35, 0], listening: [0.96, 1, 0], hearing: [0.96, 1, 0],
  transcribing: [0.96, 1, 1], thinking: [0.94, 1, 1], speaking: [1, 1, 0], approval: [0.9, 0.9, 0],
};

/** Everything that moves, apart from React: it changes with every picture. */
class Motion {
  tint: number[] = [0.6, 0.6, 0.65];
  level = 0;
  wave = new Float32Array(WAVES);
  waveAt = 0;
  scale = 0;
  speed = 0; // of the scale, which is on a spring
  awake = 0;
  busy = 0;
  solid = 0;
  stir = 0;
  popAt = -9;
  last = 0;

  /** Move on to time t (seconds). Returns how far it has popped, or null when no new picture is needed. */
  step(t: number, mood: Mood, tint: number[], loud: number, calm: boolean, small: boolean): number | null {
    const quiet = mood === 'idle' || mood === 'muted' || mood === 'offline';
    const popping = t - this.popAt < 1.4;
    const settled = quiet && !popping && Math.abs(this.speed) < 0.01;
    // Asleep it only breathes, and working it only swirls. Few pictures a second do, and spare the battery.
    if (t - this.last < (settled || small ? 0.06 : mood === 'thinking' && this.scale > 0.5 ? 0.03 : 0)) return null;
    const dt = Math.min(0.1, t - this.last);
    this.last = t;
    const [size, awake, busy] = MOODS[mood];
    this.awake = ease(this.awake, awake, 4, dt);
    this.busy = ease(this.busy, busy, 3, dt);
    this.solid = ease(this.solid, mood === 'approval' ? 1 : 0, 6, dt);
    this.stir += dt * (0.2 + 1.5 * this.busy);
    this.level = ease(this.level, loud, loud > this.level ? 22 : 7, dt);
    this.tint = this.tint.map((v, i) => ease(v, tint[i], 6, dt));

    let pop = 0;
    if (popping && !calm) {
      const x = (t - this.popAt) / 0.55;
      if (x < 1) pop = Math.max(0.001, x);
      else if (x < 1.25) this.scale = this.speed = 0; // gone for a moment, then a new one grows
    }
    if (calm) this.scale = size;
    else if (!pop) {
      const breath = 0.012 * Math.sin(t * (quiet ? 1.1 : 1.9));
      for (let left = dt; left > 0; left -= 0.016) {
        const h = Math.min(0.016, left);
        this.speed += ((size + breath - this.scale) * 90 - this.speed * 11) * h;
        this.scale += this.speed * h;
      }
    }
    if (t - this.waveAt > WAVE_S) {
      this.waveAt = t;
      const idle = mood === 'listening' || mood === 'approval' ? 0.1 + 0.08 * Math.sin(t * 2) : 0;
      this.wave.copyWithin(1, 0);
      this.wave[0] = calm ? 0 : Math.max(idle, this.level);
    }
    return pop;
  }
}

function draw(gl: ExpoWebGLRenderingContext, at: At, m: Motion, t: number, pop: number, mood: Mood) {
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform2f(at.size, w, h);
  for (const [name, v] of [['t', t], ['level', m.level], ['awake', m.awake], ['busy', m.busy], ['stir', m.stir],
    ['solid', m.solid], ['scale', Math.max(0.001, m.scale)], ['pop', pop],
    ['way', mood === 'hearing' || mood === 'listening' ? -1 : 1]] as const) gl.uniform1f(at[name], v);
  gl.uniform3f(at.tint, m.tint[0], m.tint[1], m.tint[2]);
  gl.uniform2f(at.look, 0, 0);
  gl.uniform1fv(at.wave, m.wave);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.endFrameEXP();
}

type Props = {
  size: number; // of a full bubble. The picture reaches twice as far, for the sound around it.
  mood: Mood; color: string;
  loud: () => number; // 0..1, asked with every picture
  pops: number; // goes up when a call ends
  small?: boolean; // next to the conversation: fewer pictures do, and typing needs the time more
  still?: boolean; // out of sight
};

export const Bubble = memo(function Bubble({ size, mood, color, loud, pops, small = false, still }: Props) {
  const calm = useCalm();
  const [flat, setFlat] = useState(false);
  const motion = useRef(new Motion()).current;
  const look = useRef({ mood, tint: rgb(color), loud, calm, small });
  look.current = { mood, tint: rgb(color), loud, calm, small };
  const screen = useRef<{ gl: ExpoWebGLRenderingContext; at: At } | null>(null);
  const [drawable, setDrawable] = useState(false);
  const [front, setFront] = useState(true);

  useEffect(() => {
    if (pops) motion.popAt = motion.last;
  }, [pops, motion]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => setFront(st === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!drawable || still || !front) return;
    let id = 0;
    const frame = () => {
      id = requestAnimationFrame(frame);
      const { mood: now, tint, loud: level, calm: rest, small: tiny } = look.current;
      const t = performance.now() / 1000;
      const pop = motion.step(t, now, tint, level(), rest, tiny);
      if (pop != null && screen.current) draw(screen.current.gl, screen.current.at, motion, rest ? 3 : t, pop, now);
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [drawable, still, front, motion]);

  const onContextCreate = useCallback((gl: ExpoWebGLRenderingContext) => {
    const at = build(gl);
    screen.current = at && { gl, at };
    if (at) setDrawable(true);
    else setFlat(true);
  }, []);

  return (
    <View pointerEvents="none" style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {flat ? <Flat size={size * MOODS[mood][0]} color={color} /> : (
        <GLView onContextCreate={onContextCreate}
                style={{ position: 'absolute', width: DRAWN, height: DRAWN, pointerEvents: 'none',
                         transform: [{ scale: (size * 2) / DRAWN }] }} />
      )}
    </View>
  );
});

/** For phones that can't draw the real one. */
function Flat({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" style={StyleSheet.flatten({ position: 'absolute' })}>
      <Defs>
        <RadialGradient id="skin" cx="0.5" cy="0.5" r="0.5">
          <Stop offset="0.5" stopColor={color} stopOpacity={0.25} />
          <Stop offset="1" stopColor="#ffffff" stopOpacity={0.6} />
        </RadialGradient>
        <RadialGradient id="shine" cx="0.32" cy="0.26" r="0.22">
          <Stop offset="0" stopColor="#ffffff" stopOpacity={0.8} />
          <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx="50" cy="50" r="49" fill="url(#skin)" />
      <Circle cx="50" cy="50" r="49" fill="url(#shine)" />
    </Svg>
  );
}
