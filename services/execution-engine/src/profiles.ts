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
  /** API gateway (e.g. OmniRoute) the vendor CLI is pointed at. Requires authMode api_key. https, or http only on loopback. */
  baseUrl?: string;
  /** Default model name sent to the CLI/gateway (e.g. "auto" or "openai/gpt-5.4"). */
  model?: string;
  /** Per task class model/combo, overriding `model`. */
  models?: Partial<Record<TaskClass, string>>;
  /** Only used for jobs marked safe to retry, and only when no primary profile can start them. CEO-configured fallback. */
  fallbackOnly: boolean;
  maxConcurrent: number;
  allowedTaskClasses: TaskClass[];
  enabled: boolean;
  priority: number;
}

const MODEL_RE = /^[\w./:@-]{1,100}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function parseBaseUrl(where: string, v: unknown): string {
  let u: URL;
  try {
    u = new URL(String(v));
  } catch {
    throw new Error(`${where}: baseUrl is not a valid URL`);
  }
  if (u.username || u.password || u.search || u.hash) throw new Error(`${where}: baseUrl must not contain credentials, a query string or a fragment`);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) {
    throw new Error(`${where}: baseUrl must be https (http is allowed only for localhost)`);
  }
  return u.toString().replace(/\/$/, '');
}

const SECRET_FIELD = /secret|token|password|passwd|credential|api_?key$/i;
const ENV_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const KINDS: ProfileKind[] = ['claude-code', 'codex'];
const CLASSES: TaskClass[] = ['coding', 'qa', 'chat'];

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
      fallbackOnly: raw.fallbackOnly === true,
    };
    if (raw.configDir) p.configDir = String(raw.configDir);
    if (raw.apiKeyEnv) p.apiKeyEnv = String(raw.apiKeyEnv);
    if (raw.baseUrl !== undefined) {
      if (raw.authMode !== 'api_key') throw new Error(`${where}: baseUrl (gateway) needs authMode api_key`);
      p.baseUrl = parseBaseUrl(where, raw.baseUrl);
    }
    if (raw.model !== undefined) {
      if (typeof raw.model !== 'string' || !MODEL_RE.test(raw.model)) throw new Error(`${where}: invalid model name`);
      p.model = raw.model;
    }
    if (raw.models !== undefined) {
      const m = raw.models as Record<string, unknown>;
      const out: Partial<Record<TaskClass, string>> = {};
      for (const [k, v] of Object.entries(m ?? {})) {
        if (!CLASSES.includes(k as TaskClass) || typeof v !== 'string' || !MODEL_RE.test(v)) throw new Error(`${where}: invalid models entry "${k}"`);
        out[k as TaskClass] = v;
      }
      p.models = out;
    }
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
  if (profile.baseUrl) {
    // Gateway: Claude Code reads ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN; Codex gets a custom provider via -c overrides
    // whose key variable has this fixed name (see CodexRunner).
    return profile.kind === 'codex'
      ? { [GATEWAY_KEY_VAR]: value }
      : { ANTHROPIC_BASE_URL: profile.baseUrl, ANTHROPIC_AUTH_TOKEN: value };
  }
  return { [profile.kind === 'codex' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY']: value };
}

export const GATEWAY_KEY_VAR = 'AICO_GATEWAY_KEY';

/** Model for a job: explicit job model, then the profile's per-class model, then its default. */
export function modelFor(profile: Profile, taskClass: TaskClass, jobModel?: string): string | undefined {
  return jobModel ?? profile.models?.[taskClass] ?? profile.model;
}

export function childEnv(profile: Profile, baseEnv: Record<string, string | undefined>): Record<string, string> {
  return scrubEnv(baseEnv, profileEnv(profile, baseEnv));
}
