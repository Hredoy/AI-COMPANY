import { useEffect, useRef, useState } from 'react';
import type { EmployeeState } from '@aico/events';
import { getToken } from '../api/client';

export type Connection = 'live' | 'reconnecting' | 'stale';

export interface OfficeStateDeps {
  wsUrl: string;
  httpUrl: string;
  getToken: () => string | null;
  WebSocketImpl?: typeof WebSocket;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  staleAfterMs?: number;
}

export function defaultDeps(): OfficeStateDeps {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return { wsUrl: `${proto}://${location.host}/ws/office`, httpUrl: '/office-state/snapshot', getToken };
}

type Msg =
  | { type: 'snapshot'; seq: number; employees: Record<string, EmployeeState> }
  | { type: 'delta'; seq: number; employee: EmployeeState };

const AUTH_FAILED = 4401;

/**
 * Live employee state from the office-state service. The server is authoritative: this hook only mirrors it.
 * live = socket authenticated and receiving; reconnecting = socket down but data is fresh (HTTP polling);
 * stale = no fresh data (or the token was rejected).
 */
export function useOfficeState(initial?: OfficeStateDeps) {
  const depsRef = useRef<OfficeStateDeps | null>(null);
  if (!depsRef.current) depsRef.current = initial ?? defaultDeps();

  const [states, setStates] = useState<Record<string, EmployeeState>>({});
  const [loaded, setLoaded] = useState(false);
  const [connection, setConnection] = useState<Connection>('reconnecting');

  useEffect(() => {
    const d = depsRef.current!;
    const WS = d.WebSocketImpl ?? WebSocket;
    const doFetch = d.fetchImpl ?? fetch.bind(globalThis);
    const pollMs = d.pollMs ?? 15_000;
    const staleAfter = d.staleAfterMs ?? 20_000;

    let stopped = false;
    let socketLive = false;
    let authFailed = false;
    let seq = -1;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    let lastDataAt: number | null = null;

    const recompute = () => {
      if (stopped) return;
      if (socketLive) return setConnection('live');
      if (authFailed) return setConnection('stale');
      setConnection(Date.now() - (lastDataAt ?? startedAt) <= staleAfter ? 'reconnecting' : 'stale');
    };

    const applySnapshot = (employees: Record<string, EmployeeState>, s: number) => {
      seq = s;
      lastDataAt = Date.now();
      setStates(employees);
      setLoaded(true);
    };

    const connect = () => {
      if (stopped || authFailed) return;
      const ws = new WS(d.wsUrl);
      socket = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: d.getToken() }));
      ws.onmessage = (e: MessageEvent) => {
        let m: Msg;
        try { m = JSON.parse(String(e.data)); } catch { return; }
        if (m.type === 'snapshot' && m.employees) {
          socketLive = true;
          attempt = 0;
          applySnapshot(m.employees, m.seq);
          recompute();
        } else if (m.type === 'delta' && m.employee && m.seq > seq) {
          seq = m.seq;
          lastDataAt = Date.now();
          setStates((prev) => ({ ...prev, [m.employee.employee_id]: m.employee }));
        }
      };
      ws.onclose = (e: CloseEvent) => {
        if (stopped) return;
        socketLive = false;
        if (e.code === AUTH_FAILED) authFailed = true;
        else reconnectTimer = setTimeout(connect, Math.min(1000 * 2 ** attempt++, 15_000));
        recompute();
      };
      ws.onerror = () => { /* close follows */ };
    };

    const poll = async () => {
      if (stopped || socketLive || authFailed) return;
      const token = d.getToken();
      try {
        const res = await doFetch(d.httpUrl, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
        if (!res.ok) return;
        const snap = (await res.json()) as Msg;
        if (!stopped && !socketLive && snap && (snap as { employees?: unknown }).employees) {
          applySnapshot((snap as { employees: Record<string, EmployeeState> }).employees, (snap as { seq: number }).seq);
          recompute();
        }
      } catch { /* stay stale */ }
    };

    connect();
    const pollTimer = setInterval(poll, pollMs);
    const tick = setInterval(recompute, 1000);

    return () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      clearInterval(pollTimer);
      clearInterval(tick);
      socket?.close();
    };
  }, []);

  return { states, loaded, connection };
}
