export interface Config {
  apiUrl: string;
  internalKey: string;
  host: string;
  port: number;
  redisUrl: string;
  queuePrefix: string;
  heartbeatMs: number;
  logFlushMs: number;
  limits: { global: number; coding: number; qa: number };
  profilesPath: string;
  worktreesRoot: string;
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
    apiUrl: (env.AICO_API_URL ?? 'http://127.0.0.1:8000/api/v1').replace(/\/$/, ''),
    internalKey,
    host: '127.0.0.1',
    port: int(env.WORKER_MANAGER_PORT, 15104),
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    queuePrefix: env.AICO_QUEUE_PREFIX ?? 'aico',
    heartbeatMs: int(env.AGENT_HEARTBEAT_SECONDS, 30) * 1000,
    logFlushMs: 1000,
    limits: { global: int(env.AICO_MAX_CONCURRENT, 4), coding: int(env.AICO_MAX_CODING, 3), qa: int(env.AICO_MAX_QA, 2) },
    profilesPath: env.AICO_PROFILES_PATH ?? 'config/profiles.json',
    worktreesRoot: env.AICO_WORKTREES_ROOT ?? 'E:\\AI-COMPANY\\.worktrees',
    claudeExecutable: env.AICO_CLAUDE_EXE || undefined,
    maxRecoveryAttempts: int(env.AICO_MAX_RECOVERY_ATTEMPTS, 2),
  };
}
