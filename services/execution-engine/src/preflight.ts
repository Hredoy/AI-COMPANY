import { childEnv, type Profile } from './profiles.js';

export type ExecFn = (args: string[], env: Record<string, string>) => Promise<{ code: number; stdout: string }>;

export interface PreflightResult {
  ok: boolean;
  reason?: string;
  loginExpiresAt?: string;
  plan?: string;
}

const MIN_REMAINING_MS = 2 * 60 * 60 * 1000;

/**
 * Asks the vendor CLI (never the credential files) whether the profile can run work now.
 * `exec` runs the vendor binary with the given scrubbed env; it is injected so tests need no CLI.
 */
export async function preflight(
  profile: Profile,
  exec: ExecFn,
  opts: { now?: number; baseEnv?: Record<string, string | undefined> } = {},
): Promise<PreflightResult> {
  const now = opts.now ?? Date.now();
  const baseEnv = opts.baseEnv ?? process.env;
  let env: Record<string, string>;
  try {
    env = childEnv(profile, baseEnv);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  if (profile.authMode === 'api_key') return { ok: true };

  let res: { code: number; stdout: string };
  try {
    res = await exec(profile.kind === 'codex' ? ['login', 'status'] : ['auth', 'status'], env);
  } catch (e) {
    return { ok: false, reason: `Could not run the ${profile.kind} CLI: ${(e as Error).message}` };
  }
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
