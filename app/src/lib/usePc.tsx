// The connection to one PC, shared by all of its screens.
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState,
  useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { b64d, Connection, LinkError } from '../protocol';
import { HeyAgent } from './heyagent';
import { seen, show } from './notify';
import { getIdentity, getPc, SavedPc, updatePc } from './storage';

export type ActionParam = { name: string; type: 'choice' | 'int' | 'text'; label: string; options?: string[];
                            min?: number | null; max?: number | null };
export type Action = { id: string; label: string; description: string; icon: string; confirm: boolean;
                       params: ActionParam[] };
export type Run = { rid: string; action: string; label: string; out: string; done: boolean; code: number | null;
                    how?: string; message?: string };
export type Ready = {
  name: string; version: string; device: string; actions: Action[]; actions_error: string | null;
  // From here on only since HeyRemote 0.2 on the PC.
  runs?: Run[]; now?: number;
  heyagent: { connected: boolean; enabled: boolean; start_action?: string; stop_action?: string; commands?: string[];
              notices?: boolean;
              approve_all?: boolean };
};
export type Status = 'connecting' | 'online' | 'offline' | 'denied';

let ridN = 0;
const newRid = () => `${Date.now().toString(36)}${(++ridN).toString(36)}`;
const RETRY_S = [1, 2, 4, 8, 15];
const OUT_KEPT = 20000;

export type Pc = ReturnType<typeof useConnection>;
const PcContext = createContext<Pc | null>(null);

export function PcProvider({ id, children }: { id: string; children: ReactNode }) {
  return <PcContext.Provider value={useConnection(id)}>{children}</PcContext.Provider>;
}

export function usePc(): Pc {
  const pc = useContext(PcContext);
  if (!pc) throw new Error('usePc needs a PcProvider around it');
  return pc;
}

/** HeyAgent's state, and a new drawing whenever it changes. */
export function useHeyAgent(): HeyAgent {
  const { ha } = usePc();
  useSyncExternalStore(ha.subscribe, () => ha.version, () => ha.version);
  return ha;
}

function useConnection(id: string) {
  const [pc, setPc] = useState<SavedPc | null>(null);
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [ready, setReady] = useState<Ready | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const conn = useRef<Connection | null>(null);
  const toasts = useRef(0);

  const say = useCallback((text: string) => setToast({ text, n: ++toasts.current }), []);
  const send = useCallback((obj: unknown) => conn.current?.send(obj) ?? false, []);
  const [ha] = useState(() => new HeyAgent((cmd) => {
    const ok = send({ op: 'ha.cmd', cmd });
    if (!ok) say("Not connected, so that didn't reach your PC.");
    return ok;
  }));

  const reconnect = useRef(() => {});
  useEffect(() => {
    let alive = true;
    let trying = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const askNotices = async () => send({ op: 'notices', after: await seen(id) });
    const onMessage = (m: any) => {
      if (m.t === 'ha') {
        ha.handle(m.ev);
        if (m.ev.type === 'notice') askNotices();
      } else if (m.t === 'notices') show(id, m.notices);
      else if (m.t === 'ready') setReady(m);
      else if (m.t === 'error') say(m.message);
      else if (m.t === 'run_out' || m.t === 'run_exit') {
        setRuns((all) => all.map((r) => {
          if (r.rid !== m.rid) return r;
          if (m.t === 'run_out') return { ...r, out: (r.out + m.text).slice(-OUT_KEPT) };
          return { ...r, done: true, code: m.code, how: m.how, message: m.message };
        }));
      }
    };

    const again = (seconds: number) => {
      clearTimeout(timer);
      timer = setTimeout(connect, seconds * 1000);
    };

    const connect = async () => {
      clearTimeout(timer);
      if (trying || conn.current || !alive) return;
      trying = true;
      const saved = await getPc(id);
      if (!saved || !alive) {
        trying = false;
        return;
      }
      setPc(saved);
      setStatus('connecting');
      const c = new Connection(await getIdentity(), b64d(saved.serverKey));
      try {
        const r: Ready = await c.connect(saved.hosts, saved.port);
        if (!alive) return c.close();
        conn.current = c;
        failures = 0;
        c.onMessage = onMessage;
        c.onClose = (why) => {
          conn.current = null;
          ha.gone();
          if (why === 'removed') {
            setError('This phone was removed on the PC.');
            setRuns((all) => all.map((r) => (r.done ? r : { ...r, done: true, how: 'cancelled' }))); // it did that too
            setStatus('denied');
            return;
          }
          setError('The connection was lost.');
          setStatus('offline');
          again(RETRY_S[0]);
        };
        // The address that worked goes first next time, and the PC may have a new name.
        const hosts = [c.host, ...saved.hosts.filter((h) => h !== c.host)];
        if (hosts[0] !== saved.hosts[0] || r.name !== saved.name) {
          updatePc(saved.id, { hosts, name: r.name });
          setPc({ ...saved, hosts, name: r.name });
        }
        if (r.now) ha.call.skew = r.now - Date.now() / 1000;
        setReady(r);
        // What ran on while we were away. A PC with an older HeyRemote ends a script with the connection.
        setRuns((all) => {
          const known = new Map((r.runs ?? []).map((x) => [x.rid, x]));
          const kept = all.map((x) => known.get(x.rid) ?? (x.done ? x : { ...x, done: true, how: 'stopped' }));
          const missing = [...known.values()].reverse().filter((x) => !all.some((y) => y.rid === x.rid));
          return [...missing, ...kept].slice(0, 20);
        });
        setError('');
        setStatus('online');
        if (r.heyagent.enabled) c.send({ op: 'ha.watch', on: true });
        if (r.heyagent.notices) askNotices();
      } catch (e) {
        if (!alive) return;
        const denied = e instanceof LinkError && e.denied;
        setError(e instanceof Error ? e.message : String(e));
        setStatus(denied ? 'denied' : 'offline');
        if (!denied) again((e instanceof LinkError && e.waitS) || RETRY_S[Math.min(failures++, RETRY_S.length - 1)]);
      } finally {
        trying = false;
      }
    };

    reconnect.current = () => {
      failures = 0;
      connect();
    };
    connect();
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      if (conn.current) conn.current.check(2500);
      else reconnect.current();
    });
    return () => {
      alive = false;
      sub.remove();
      clearTimeout(timer);
      conn.current?.close();
      conn.current = null;
    };
  }, [id, ha, say, send]);

  const run = useCallback((action: Action, params: Record<string, string> = {}) => {
    const rid = newRid();
    const ok = send({ op: 'run', action: action.id, params, rid });
    setRuns((all) => [{ rid, action: action.id, label: action.label, out: '', done: !ok, code: null,
                        ...(ok ? {} : { how: 'error', message: 'Not connected' }) }, ...all].slice(0, 20));
    return rid;
  }, [send]);
  const cancel = useCallback((rid: string) => send({ op: 'cancel', rid }), [send]);
  const retry = useCallback(() => reconnect.current(), []);

  return useMemo(() => ({ id, pc, status, error, ready, runs, ha, toast, say, run, cancel, retry }),
    [id, pc, status, error, ready, runs, ha, toast, say, run, cancel, retry]);
}
