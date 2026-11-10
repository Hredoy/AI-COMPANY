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
  apiUrl: string;
  internalKey: string;
  host: string;
  port: number;
  redis: { host: string; port: number; password: string | undefined };
  queuePrefix: string;
  heartbeatMs: number;
  logFlushMs: number;
  limits: { global: number; coding: number; qa: number; chat: number };
  profilesPath: string;
  worktreesRoot: string;
  /** Where the API keeps task attachments; the worker copies only files that resolve inside it. */
  attachmentsRoot: string;
  claudeExecutable: string | undefined;
  maxRecoveryAttempts: number;
}

const int = (v: string | undefined, d: number): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isInteger(n) && n > 0 ? n : d;
};

/** Fails closed: without INTERNAL_API_KEY the worker-manager refuses to start. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const internalKey = env.INTERNAL_API_KEY ?? '';
  if (internalKey === '') throw new Error('INTERNAL_API_KEY is required (the API refuses internal calls without it).');
  return {
    apiUrl: (env.AICO_API_URL ?? 'http://127.0.0.1:15080/api/v1').replace(/\/$/, ''),
    internalKey,
    host: '127.0.0.1',
    port: int(env.WORKER_MANAGER_PORT, 15104),
    redis: { host: env.REDIS_HOST ?? '127.0.0.1', port: int(env.REDIS_PORT, 15379), password: env.REDIS_PASSWORD || undefined },
    queuePrefix: env.AICO_QUEUE_PREFIX ?? 'aico',
    heartbeatMs: int(env.AGENT_HEARTBEAT_SECONDS, 30) * 1000,
    logFlushMs: 1000,
    limits: { global: int(env.AICO_MAX_CONCURRENT, 4), coding: int(env.AICO_MAX_CODING, 3), qa: int(env.AICO_MAX_QA, 2), chat: int(env.AICO_MAX_CHAT, 2) },
    profilesPath: env.AICO_PROFILES_PATH ?? 'config/profiles.json',
    worktreesRoot: env.AICO_WORKTREES_ROOT ?? 'E:\\AI-COMPANY\\.worktrees',
    attachmentsRoot: env.AICO_ATTACHMENTS_ROOT ?? 'E:\\AI-COMPANY\\apps\\api\\storage\\app\\private\\attachments',
    claudeExecutable: env.AICO_CLAUDE_EXE || undefined,
    maxRecoveryAttempts: int(env.AICO_MAX_RECOVERY_ATTEMPTS, 2),
  };
}
