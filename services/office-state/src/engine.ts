import { expireLeases, reduce, type EmployeeState, type OfficeEvent } from '@aico/events';
import type { StateStore } from './store';

export interface Snapshot { seq: number; server_time: string; employees: Record<string, EmployeeState> }
export type ChangeListener = (state: EmployeeState, seq: number) => void;

/** Applies events and lease sweeps to the store. All mutations are serialised. */
export class Engine {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private store: StateStore, private onChange: ChangeListener = () => {}) {}

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  apply(ev: OfficeEvent): Promise<EmployeeState | null> {
    return this.exclusive(async () => {
      const next = reduce(await this.store.get(ev.employee_id), ev);
      if (!next) return null;
      await this.commit(next);
      return next;
    });
  }

  sweep(nowMs: number, leaseMs: number): Promise<EmployeeState[]> {
    return this.exclusive(async () => {
      const changed = expireLeases(await this.store.all(), nowMs, leaseMs);
      for (const s of changed) await this.commit(s);
      return changed;
    });
  }

  async snapshot(): Promise<Snapshot> {
    return { seq: await this.store.currentSeq(), server_time: new Date().toISOString(), employees: await this.store.all() };
  }

  private async commit(s: EmployeeState): Promise<void> {
    await this.store.put(s);
    this.onChange(s, await this.store.nextSeq());
  }
}
