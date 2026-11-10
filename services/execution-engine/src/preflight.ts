import { childEnv, type Profile } from './profiles.js';

export type ExecFn = (args: string[], env: Record<string, string>) => Promise<{ code: number; stdout: string }>;

export interface PreflightResult {
  ok: boolean;
  reason?: string;
  loginExpiresAt?: string;
  plan?: string;
}

const MIN_REMAINING_MS = 2 * 60 * 60 * 1000;

/** The gateway must be reachable and accept the key: GET <base>/v1/models. The key is never echoed in a reason. */
async function gatewayCheck(baseUrl: string, key: string, f: typeof fetch): Promise<PreflightResult> {
  const url = `${baseUrl.replace(/\/v1$/, '')}/v1/models`;
  try {
    const res = await f(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) });
    if (res.status === 401 || res.status === 403) return { ok: false, reason: `Gateway rejected the API key (HTTP ${res.status}).` };
    if (!res.ok) return { ok: false, reason: `Gateway answered HTTP ${res.status}.` };
    return { ok: true };
  } catch (e) {
    // undici can quote the whole header value (the key) in its message: never pass the key or a bearer token on.
    const safe = (e as Error).message.split(key).join('[key]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    return { ok: false, reason: `Cannot reach the gateway at ${baseUrl}: ${safe}` };
  }
}

/**
 * Asks the vendor CLI (never the credential files) whether the profile can run work now.
 * `exec` runs the vendor binary with the given scrubbed env; it is injected so tests need no CLI.
 */
export async function preflight(
  profile: Profile,
  exec: ExecFn,
  opts: { now?: number; baseEnv?: Record<string, string | undefined>; fetch?: typeof fetch } = {},
): Promise<PreflightResult> {
  const now = opts.now ?? Date.now();
  const baseEnv = opts.baseEnv ?? process.env;
  let env: Record<string, string>;
  try {
    env = childEnv(profile, baseEnv);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  if (profile.authMode === 'api_key') {
    if (!profile.baseUrl) return { ok: true };
    return gatewayCheck(profile.baseUrl, baseEnv[profile.apiKeyEnv!]!, opts.fetch ?? fetch);
  }

  let res: { code: number; stdout: string };
  try {
    res = await exec(profile.kind === 'codex' ? ['login', 'status'] : ['auth', 'status'], env);
  } catch (e) {
    return { ok: false, reason: `Could not run the ${profile.kind} CLI: ${(e as Error).message}` };
  }
  if (res.code === 127) return { ok: false, reason: `The ${profile.kind === 'codex' ? 'codex' : 'claude'} CLI is not installed or not on PATH.` };
  if (profile.kind === 'codex') {
    return res.code === 0 ? { ok: true } : { ok: false, reason: 'Not logged in to Codex for this profile.' };
  }

  let status: { loggedIn?: unknown; loginExpiresAt?: unknown; subscriptionType?: unknown };
  try {
    status = JSON.parse(res.stdout);
  } catch {
    return { ok: false, reason: 'Could not understand `claude auth status` output.' };
  }
  if (!status || typeof status !== 'object') return { ok: false, reason: 'Could not understand `claude auth status` output.' };
  if (status.loggedIn !== true) return { ok: false, reason: `Not logged in: run "claude auth login" with CLAUDE_CONFIG_DIR=${profile.configDir}.` };

  const out: PreflightResult = { ok: true };
  if (typeof status.subscriptionType === 'string') out.plan = status.subscriptionType;
  if (typeof status.loginExpiresAt === 'string') {
    out.loginExpiresAt = status.loginExpiresAt;
    const exp = Date.parse(status.loginExpiresAt);
    if (Number.isNaN(exp)) return { ok: false, reason: 'Login expiry could not be read.' };
    if (exp - now < MIN_REMAINING_MS) {
      return { ok: false, loginExpiresAt: out.loginExpiresAt, ...(out.plan ? { plan: out.plan } : {}), reason: `Login expires at ${status.loginExpiresAt.replace(/\.\d+Z$/, 'Z')} (less than 2 hours left): log in again with "claude auth login".` };
    }
  }
  return out;
}
