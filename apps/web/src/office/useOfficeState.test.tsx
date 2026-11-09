import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmployeeState } from '@aico/events';
import { useOfficeState, type OfficeStateDeps } from './useOfficeState';

class FakeSocket {
  static instances: FakeSocket[] = [];
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) { FakeSocket.instances.push(this); }
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  open() { this.onopen?.(); }
  receive(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop(code = 1006) { this.onclose?.({ code }); }
}

const state = (status: EmployeeState['status'], extra: Partial<EmployeeState> = {}): EmployeeState => ({
  employee_id: 'BE-001', status, activity: 'x', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null,
  origin: 'worker-manager', since: 't', last_heartbeat: 't', updated_at: 't', prev_status: null, ...extra,
});
const snapshot = (seq: number, employees: Record<string, EmployeeState>) => ({ type: 'snapshot', seq, server_time: 't', employees });

let fetchMock: ReturnType<typeof vi.fn>;
const deps = (): OfficeStateDeps => ({
  wsUrl: 'ws://test/ws', httpUrl: '/office-state/snapshot', getToken: () => 'tok',
  WebSocketImpl: FakeSocket as never, fetchImpl: fetchMock as never, pollMs: 15_000, staleAfterMs: 20_000,
});

beforeEach(() => { vi.useFakeTimers(); FakeSocket.instances = []; fetchMock = vi.fn(async () => new Response('{}', { status: 500 })); });
afterEach(() => { vi.useRealTimers(); });

const sock = () => FakeSocket.instances[FakeSocket.instances.length - 1]!;

describe('useOfficeState', () => {
  it('authenticates on open, applies the snapshot then deltas, ignores old seq', () => {
    const { result } = renderHook(() => useOfficeState(deps()));
    expect(result.current.connection).toBe('reconnecting');
    expect(result.current.loaded).toBe(false);
    act(() => sock().open());
    expect(JSON.parse(sock().sent[0]!)).toEqual({ type: 'auth', token: 'tok' });
    act(() => sock().receive(snapshot(5, { 'BE-001': state('working') })));
    expect(result.current.connection).toBe('live');
    expect(result.current.loaded).toBe(true);
    expect(result.current.states['BE-001']?.status).toBe('working');
    act(() => sock().receive({ type: 'delta', seq: 6, employee: state('blocked', { blocker: 'needs key' }) }));
    expect(result.current.states['BE-001']).toMatchObject({ status: 'blocked', blocker: 'needs key' });
    act(() => sock().receive({ type: 'delta', seq: 4, employee: state('available') }));
    expect(result.current.states['BE-001']?.status).toBe('blocked');
  });

  it('socket close goes reconnecting, then stale, and polls http meanwhile', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 500 }));
    const { result } = renderHook(() => useOfficeState(deps()));
    act(() => sock().open());
    act(() => sock().receive(snapshot(1, { 'BE-001': state('working') })));
    act(() => sock().drop());
    expect(result.current.connection).toBe('reconnecting');
    await act(async () => { await vi.advanceTimersByTimeAsync(25_000); });
    expect(result.current.connection).toBe('stale');
    expect(fetchMock).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/office-state/snapshot');
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer tok' });
  });

  it('a successful http poll refreshes state and keeps the connection reconnecting, not live', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(snapshot(9, { 'BE-001': state('waiting') })), { status: 200 }));
    const { result } = renderHook(() => useOfficeState(deps()));
    act(() => sock().open());
    act(() => sock().receive(snapshot(1, { 'BE-001': state('working') })));
    act(() => sock().drop());
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    expect(result.current.states['BE-001']?.status).toBe('waiting');
    expect(result.current.connection).toBe('reconnecting');
  });

  it('reconnect replaces state with the fresh snapshot', async () => {
    const { result } = renderHook(() => useOfficeState(deps()));
    act(() => sock().open());
    act(() => sock().receive(snapshot(1, { 'BE-001': state('working') })));
    act(() => sock().drop());
    const before = FakeSocket.instances.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(2_500); });
    expect(FakeSocket.instances.length).toBeGreaterThan(before);
    act(() => sock().open());
    act(() => sock().receive(snapshot(2, {})));
    expect(result.current.connection).toBe('live');
    expect(result.current.states['BE-001']).toBeUndefined();
  });

  it('an auth failure (4401) stops reconnecting and reports stale', async () => {
    const { result } = renderHook(() => useOfficeState(deps()));
    act(() => sock().open());
    act(() => sock().drop(4401));
    const n = FakeSocket.instances.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(FakeSocket.instances.length).toBe(n);
    expect(result.current.connection).toBe('stale');
  });

  it('unmount closes the socket and stops timers', async () => {
    const { unmount } = renderHook(() => useOfficeState(deps()));
    const s = sock();
    unmount();
    expect(s.closed).toBe(true);
    const calls = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(FakeSocket.instances.length).toBe(1);
  });

  it('ignores malformed messages without crashing', () => {
    const { result } = renderHook(() => useOfficeState(deps()));
    act(() => sock().open());
    act(() => sock().onmessage?.({ data: '{nope' }));
    act(() => sock().receive({ type: 'mystery' }));
    expect(result.current.loaded).toBe(false);
  });
});
