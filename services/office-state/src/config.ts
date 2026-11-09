import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Loads KEY=VALUE pairs from the repo-root .env for keys not already set. Never logs values. */
export function loadRootEnv(): void {
  const path = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!;
  }
}

export interface Config {
  redis: { host: string; port: number; password: string | undefined };
  stream: string;
  prefix: string;
  host: string;
  port: number;
  apiUrl: string;
  leaseSeconds: number;
  sweepSeconds: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const int = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    redis: { host: env.REDIS_HOST ?? '127.0.0.1', port: int(env.REDIS_PORT, 15379), password: env.REDIS_PASSWORD || undefined },
    stream: env.OFFICE_STREAM ?? 'aico:events',
    prefix: env.OFFICE_PREFIX ?? 'aico:office',
    host: '127.0.0.1', // never bind publicly
    port: int(env.OFFICE_STATE_PORT, 15103),
    apiUrl: env.API_URL ?? 'http://127.0.0.1:15080',
    leaseSeconds: int(env.OFFICE_LEASE_SECONDS, 90),
    sweepSeconds: int(env.OFFICE_SWEEP_SECONDS, 10),
  };
}
