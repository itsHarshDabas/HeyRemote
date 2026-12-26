// The phone's microphone: hold the button and talk, or tap it, talk, and tap again.
import { AudioQuality, getRecordingPermissionsAsync, IOSOutputFormat, RecordingOptions, requestRecordingPermissionsAsync,
  setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { buzz } from '../theme';

// Small mono AAC: a 20 second question is about 80 KB.
const SPEECH: RecordingOptions = {
  extension: '.m4a', sampleRate: 16000, numberOfChannels: 1, bitRate: 32000, isMeteringEnabled: true,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM, linearPCMBitDepth: 16,
         linearPCMIsBigEndian: false, linearPCMIsFloat: false },
  web: { mimeType: 'audio/webm', bitsPerSecond: 32000 },
};
const FORMAT = Platform.OS === 'web' ? 'webm' : 'm4a';
const TAP_MS = 350; // shorter than this is a tap: it goes on until the next one
const SHORTEST_MS = 400; // nobody says anything in less
const LONGEST_S = 120;

async function read(uri: string): Promise<string> {
  if (Platform.OS !== 'web') return new File(uri).base64();
  const bytes = new Uint8Array(await (await fetch(uri)).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

export type Talk = ReturnType<typeof useTalk>;

export function useTalk({ onStart, onAudio, say }: { onStart: () => void; onAudio: (format: string, data: string) => void;
                                                     say: (text: string) => void }) {
  const rec = useAudioRecorder(SPEECH);
  const [on, setOn] = useState(false);
  const [free, setFree] = useState(false); // nobody holds the button
  const [since, setSince] = useState(0);
  const level = useRef(0);
  const job = useRef({ wanted: false, running: false, pressedAt: 0, startedAt: 0, last: Promise.resolve() });
  const calls = useRef({ onStart, onAudio, say });
  calls.current = { onStart, onAudio, say };

  /** The recorder does one thing after the other, however fast somebody taps. */
  const next = useCallback((step: () => Promise<void>, failed: string) => {
    job.current.last = job.current.last.then(step).catch((e) => {
      job.current.wanted = false;
      calls.current.say(`${failed}: ${e instanceof Error ? e.message : e}`);
    });
  }, []);

  const stop = useCallback((send: boolean) => {
    const j = job.current;
    j.wanted = false;
    if (!j.running) return;
    j.running = false;
    const short = Date.now() - j.startedAt < SHORTEST_MS;
    if (send && short) calls.current.say('Hold the button while you talk, or tap it and tap again when you are done.');
    level.current = 0;
    setOn(false);
    setFree(false);
    next(async () => {
      await rec.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (send && !short && rec.uri) calls.current.onAudio(FORMAT, await read(rec.uri));
    }, 'The recording failed');
  }, [rec, next]);

  const start = useCallback(() => {
    const j = job.current;
    j.wanted = true;
    j.pressedAt = Date.now();
    next(async () => {
      if (!(await getRecordingPermissionsAsync()).granted) {
        // The question covers the button, so this press is over whatever they answer.
        j.wanted = false;
        const { granted } = await requestRecordingPermissionsAsync();
        calls.current.say(granted ? 'Ready. Hold the button and talk.' : 'Allow the microphone in your phone’s settings to talk from here.');
        return;
      }
      if (!j.wanted) return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await rec.prepareToRecordAsync();
      if (!j.wanted) { // let go of before it was ready. Android can't prepare a second time without this.
        await rec.stop();
        return;
      }
      calls.current.onStart();
      rec.record();
      j.running = true;
      j.startedAt = Date.now();
      setSince(j.startedAt);
      setOn(true);
      buzz('light');
    }, "The microphone didn't start");
  }, [rec, next]);

  const press = useCallback(() => {
    if (job.current.running) stop(true); // the second tap
    else if (job.current.wanted) stop(false); // it is still starting
    else {
      setFree(false);
      start();
    }
  }, [start, stop]);

  const release = useCallback((cancel: boolean) => {
    const j = job.current;
    if (!j.wanted) return;
    if (cancel) stop(false);
    else if (!j.running || Date.now() - j.pressedAt < TAP_MS) setFree(true);
    else stop(true);
  }, [stop]);

  useEffect(() => {
    if (!on) return;
    // A phone turns the microphone off for apps in the background, so what came next would be silence.
    const away = AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      stop(false);
      calls.current.say('Recording stopped, because you left the app.');
    });
    return () => away.remove();
  }, [on, stop]);

  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => {
      const { metering } = rec.getStatus();
      level.current = metering == null ? 0.3 : Math.min(1, Math.max(0, (metering + 50) / 38)); // dB, 0 is the loudest
      if (Date.now() - since > LONGEST_S * 1000) stop(true);
    }, 60);
    return () => clearInterval(t);
  }, [on, since, rec, stop]);

  return { on, free, since, level, press, release, cancel: useCallback(() => stop(false), [stop]) };
}
