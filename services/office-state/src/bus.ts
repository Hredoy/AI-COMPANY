import type { Redis } from 'ioredis';
import { parseEvent, type OfficeEvent } from '@aico/events';
import type { StateStore } from './store';

export interface BusStats { applied: number; duplicates: number; ignored: number; invalid: number; errors: number }

export interface BusOptions {
  /** Dedicated connection: XREAD BLOCK occupies it. */
  redis: Redis;
  stream: string;
  store: StateStore;
  /** Returns true when the event changed state. */
  handler: (ev: OfficeEvent) => Promise<boolean>;
  blockMs?: number;
  log?: (msg: string) => void;
}

/** Reads the event stream sequentially, remembers its position, and never dies on bad input. */
export class Bus {
  readonly stats: BusStats = { applied: 0, duplicates: 0, ignored: 0, invalid: 0, errors: 0 };
  private running = false;
  private loop: Promise<void> = Promise.resolve();

  constructor(private o: BusOptions) {}

  async start(): Promise<void> {
    this.running = true;
    const cursor = (await this.o.store.getCursor()) ?? '0';
    this.loop = this.run(cursor);
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loop;
    this.o.redis.disconnect();
  }

  private async run(cursor: string): Promise<void> {
    while (this.running) {
      let res: [string, [string, string[]][]][] | null;
      try {
        res = (await this.o.redis.xread('COUNT', 100, 'BLOCK', this.o.blockMs ?? 1000, 'STREAMS', this.o.stream, cursor)) as typeof res;
      } catch (e) {
        if (!this.running) return;
        this.o.log?.(`xread failed: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      if (!res) continue;
      for (const [, entries] of res) {
        for (const [id, fields] of entries) {
          await this.process(fields);
          cursor = id;
        }
      }
      await this.o.store.setCursor(cursor);
    }
  }

  private async process(fields: string[]): Promise<void> {
    const raw = fields[fields.indexOf('event') + 1];
    let parsed: OfficeEvent | null = null;
    try {
      parsed = raw === undefined ? null : parseEvent(JSON.parse(raw));
    } catch {
      parsed = null;
    }
    if (!parsed) { this.stats.invalid++; return; }
    try {
      if (!(await this.o.store.markSeen(parsed.id))) { this.stats.duplicates++; return; }
      (await this.o.handler(parsed)) ? this.stats.applied++ : this.stats.ignored++;
    } catch (e) {
      this.stats.errors++;
      this.o.log?.(`handler failed for ${parsed.id}: ${(e as Error).message}`);
    }
  }
}
