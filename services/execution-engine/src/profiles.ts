import { scrubEnv } from './options.js';
import type { TaskClass } from './runner.js';

export type ProfileKind = 'claude-code' | 'codex';
export type AuthMode = 'subscription' | 'api_key';

/** Holds no secrets: only which vendor CLI runs, where its own login lives, and limits. */
export interface Profile {
  id: string;
  name: string;
  kind: ProfileKind;
  authMode: AuthMode;
  /** CLAUDE_CONFIG_DIR / CODEX_HOME for subscription profiles. */
  configDir?: string;
  /** The NAME of an environment variable that holds an API key (never the key). */
  apiKeyEnv?: string;
  maxConcurrent: number;
  allowedTaskClasses: TaskClass[];
  enabled: boolean;
  priority: number;
}

const SECRET_FIELD = /secret|token|password|passwd|credential|api_?key$/i;
const ENV_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const KINDS: ProfileKind[] = ['claude-code', 'codex'];
const CLASSES: TaskClass[] = ['coding', 'qa'];

export function loadProfiles(json: unknown): Profile[] {
  const list = (json as { profiles?: unknown })?.profiles;
  if (!Array.isArray(list)) throw new Error('profiles.json must contain a "profiles" array');
  const seen = new Set<string>();
  return list.map((raw: Record<string, any>, i) => {
    const where = `profile #${i + 1}`;
    for (const k of Object.keys(raw)) {
      if (SECRET_FIELD.test(k)) throw new Error(`${where}: field "${k}" looks like a secret and is not allowed; log in with the vendor CLI instead`);
    }
    const id = String(raw.id ?? '');
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(id)) throw new Error(`${where}: invalid id`);
    if (seen.has(id)) throw new Error(`${where}: duplicate profile id "${id}"`);
    seen.add(id);
    if (!KINDS.includes(raw.kind)) throw new Error(`${where}: kind must be one of ${KINDS.join(', ')}`);
    if (raw.authMode !== 'subscription' && raw.authMode !== 'api_key') throw new Error(`${where}: authMode must be subscription or api_key`);
    if (raw.authMode === 'subscription' && (typeof raw.configDir !== 'string' || raw.configDir === '')) throw new Error(`${where}: subscription profiles need a configDir`);
    if (raw.authMode === 'api_key' && !(typeof raw.apiKeyEnv === 'string' && ENV_NAME.test(raw.apiKeyEnv))) {
      throw new Error(`${where}: apiKeyEnv must be an environment variable NAME like MY_KEY_VAR, never the key itself`);
    }
    const classes = Array.isArray(raw.allowedTaskClasses) ? raw.allowedTaskClasses : [];
    if (!classes.length || !classes.every((c: unknown) => CLASSES.includes(c as TaskClass))) throw new Error(`${where}: allowedTaskClasses must be a non-empty subset of ${CLASSES.join(', ')}`);
    const p: Profile = {
      id, name: String(raw.name ?? id), kind: raw.kind, authMode: raw.authMode,
      maxConcurrent: Number.isInteger(raw.maxConcurrent) && raw.maxConcurrent > 0 ? raw.maxConcurrent : raw.authMode === 'subscription' ? 1 : 3,
      allowedTaskClasses: classes, enabled: raw.enabled !== false, priority: Number.isFinite(raw.priority) ? raw.priority : 100,
    };
    if (raw.configDir) p.configDir = String(raw.configDir);
    if (raw.apiKeyEnv) p.apiKeyEnv = String(raw.apiKeyEnv);
    return p;
  });
}

/** The only variables beyond PATH essentials that the vendor CLI child process may see. */
export function profileEnv(profile: Profile, baseEnv: Record<string, string | undefined>): Record<string, string> {
  if (profile.authMode === 'subscription') {
    return { [profile.kind === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']: profile.configDir! };
  }
  const value = baseEnv[profile.apiKeyEnv!];
  if (!value) throw new Error(`Environment variable ${profile.apiKeyEnv} is not set for profile ${profile.id}`);
  return { [profile.kind === 'codex' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY']: value };
}

export function childEnv(profile: Profile, baseEnv: Record<string, string | undefined>): Record<string, string> {
  return scrubEnv(baseEnv, profileEnv(profile, baseEnv));
}
