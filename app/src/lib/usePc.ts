import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { b64d, Connection } from '../protocol';
import { initialHA, reduceHA } from './heyagent';
import { getIdentity, getPc, SavedPc, updatePc } from './storage';

export type ActionParam = { name: string; type: 'choice' | 'int' | 'text'; label: string; options?: string[];
                            min?: number | null; max?: number | null };
export type Action = { id: string; label: string; description: string; icon: string; confirm: boolean;
                       params: ActionParam[] };
export type Ready = { name: string; version: string; device: string; actions: Action[]; actions_error: string | null;
                      heyagent: { connected: boolean; enabled: boolean; start_action?: string; stop_action?: string } };
export type Run = { rid: string; action: string; label: string; out: string; done: boolean; code: number | null;
                    how?: string; message?: string };

type Status = 'connecting' | 'online' | 'offline' | 'denied';

let ridN = 0;
const newRid = () => `${Date.now().toString(36)}${(++ridN).toString(36)}`;

export function usePc(id: string) {
  const [pc, setPc] = useState<SavedPc | null>(null);
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [ready, setReady] = useState<Ready | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [ha, dispatchHA] = useReducer(reduceHA, initialHA);
  const conn = useRef<Connection | null>(null);
  const wantHA = useRef(false);
  const alive = useRef(true);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onMessage = useCallback((m: any) => {
    if (m.t === 'ha') dispatchHA(m.ev);
    else if (m.t === 'ready') setReady(m);
    else if (m.t === 'run_start' || m.t === 'run_out' || m.t === 'run_exit') {
      setRuns((rs) => rs.map((r) => {
        if (r.rid !== m.rid) return r;
        if (m.t === 'run_out') return { ...r, out: (r.out + m.text).slice(-20000) };
        if (m.t === 'run_exit') return { ...r, done: true, code: m.code, how: m.how, message: m.message };
        return r;
      }));
    } else if (m.t === 'error') setError(m.message);
  }, []);

  const connect = useCallback(async () => {
    if (retry.current) clearTimeout(retry.current);
    const saved = await getPc(id);
    if (!saved || !alive.current) return;
    setPc(saved);
    setStatus('connecting');
    try {
      const identity = await getIdentity();
      const c = new Connection(identity, b64d(saved.serverKey));
      const hosts = [...new Set([...saved.hosts])];
      const r = await c.connect(hosts, saved.port);
      if (!alive.current) {
        c.close();
        return;
      }
      conn.current = c;
      if (c.host !== saved.hosts[0]) {
        // remember the address that worked first
        updatePc(saved.id, { hosts: [c.host, ...saved.hosts.filter((h) => h !== c.host)] });
      }
      c.on(onMessage);
      c.onClose(() => {
        conn.current = null;
        if (!alive.current) return;
        setStatus('offline');
        dispatchHA({ type: 'relay', connected: false });
        retry.current = setTimeout(connect, 3000);
      });
      setReady(r);
      setError('');
      setStatus('online');
      if (wantHA.current) c.send({ op: 'ha.watch', on: true });
    } catch (e: any) {
      if (!alive.current) return;
      setError(e?.message ?? String(e));
      setStatus(e?.denied ? 'denied' : 'offline');
      if (!e?.denied) retry.current = setTimeout(connect, 5000);
    }
  }, [id, onMessage]);

  useEffect(() => {
    alive.current = true;
    connect();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active' && !conn.current) connect();
    });
    return () => {
      alive.current = false;
      sub.remove();
      if (retry.current) clearTimeout(retry.current);
      conn.current?.close();
    };
  }, [connect]);

  const send = useCallback((obj: any) => conn.current?.send(obj) ?? false, []);

  const watchHeyAgent = useCallback((on: boolean) => {
    wantHA.current = on;
    send({ op: 'ha.watch', on });
  }, [send]);

  const haCmd = useCallback((cmd: Record<string, unknown>) => send({ op: 'ha.cmd', cmd }), [send]);

  const run = useCallback((action: Action, params: Record<string, string> = {}) => {
    const rid = newRid();
    setRuns((rs) => [{ rid, action: action.id, label: action.label, out: '', done: false, code: null }, ...rs].slice(0, 20));
    if (!send({ op: 'run', action: action.id, params, rid })) {
      setRuns((rs) => rs.map((r) => (r.rid === rid ? { ...r, done: true, how: 'error', message: 'Not connected' } : r)));
    }
    return rid;
  }, [send]);

  const cancel = useCallback((rid: string) => send({ op: 'cancel', rid }), [send]);
  const refresh = useCallback(() => send({ op: 'info', rid: newRid() }), [send]);

  return { pc, status, error, ready, runs, ha, run, cancel, refresh, watchHeyAgent, haCmd, reconnect: connect };
}
