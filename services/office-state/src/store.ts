import type { Redis } from 'ioredis';
import type { EmployeeState } from '@aico/events';

export interface StateStore {
  get(id: string): Promise<EmployeeState | undefined>;
  all(): Promise<Record<string, EmployeeState>>;
  put(s: EmployeeState): Promise<void>;
  /** True the first time an event id is seen, false afterwards (kept for 24 h). */
  markSeen(eventId: string): Promise<boolean>;
  nextSeq(): Promise<number>;
  currentSeq(): Promise<number>;
  getCursor(): Promise<string | null>;
  setCursor(id: string): Promise<void>;
}

export class MemoryStore implements StateStore {
  private states = new Map<string, EmployeeState>();
  private seen = new Set<string>();
  private seq = 0;
  private cursor: string | null = null;

  async get(id: string) { return this.states.get(id); }
  async all() { return Object.fromEntries(this.states); }
  async put(s: EmployeeState) { this.states.set(s.employee_id, s); }
  async markSeen(id: string) { if (this.seen.has(id)) return false; this.seen.add(id); return true; }
  async nextSeq() { return ++this.seq; }
  async currentSeq() { return this.seq; }
  async getCursor() { return this.cursor; }
  async setCursor(id: string) { this.cursor = id; }
}

export class RedisStore implements StateStore {
  constructor(private redis: Redis, private prefix: string) {}

  async get(id: string) {
    const raw = await this.redis.hget(`${this.prefix}:state`, id);
    return raw ? this.parse(raw) : undefined;
  }

  async all() {
    const out: Record<string, EmployeeState> = {};
    for (const [k, raw] of Object.entries(await this.redis.hgetall(`${this.prefix}:state`))) {
      const s = this.parse(raw);
      if (s) out[k] = s;
    }
    return out;
  }

  async put(s: EmployeeState) { await this.redis.hset(`${this.prefix}:state`, s.employee_id, JSON.stringify(s)); }
  async markSeen(id: string) { return (await this.redis.set(`${this.prefix}:seen:${id}`, '1', 'EX', 86400, 'NX')) === 'OK'; }
  async nextSeq() { return this.redis.incr(`${this.prefix}:seq`); }
  async currentSeq() { return Number((await this.redis.get(`${this.prefix}:seq`)) ?? 0); }
  async getCursor() { return this.redis.get(`${this.prefix}:cursor`); }
  async setCursor(id: string) { await this.redis.set(`${this.prefix}:cursor`, id); }

  private parse(raw: string): EmployeeState | undefined {
    try { return JSON.parse(raw) as EmployeeState; } catch { return undefined; }
  }
}
