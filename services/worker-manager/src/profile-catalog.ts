import type { PreflightResult, Profile } from '@aico/execution-engine';

/**
 * What the LLMs screen may show about one execution profile. Built from the profile definition (which holds no
 * secrets), a fresh preflight result and live load. The API-key variable is reported by NAME and presence only.
 */
export interface ProfileView {
  id: string;
  name: string;
  kind: Profile['kind'];
  authMode: Profile['authMode'];
  enabled: boolean;
  fallbackOnly: boolean;
  baseUrl: string | null;
  model: string | null;
  models: Record<string, string>;
  apiKeyEnv: string | null;
  apiKeyPresent: boolean | null;
  configDir: string | null;
  maxConcurrent: number;
  allowedTaskClasses: string[];
  active: number;
  coolingUntil: number | null;
  status: 'connected' | 'problem';
  ok: boolean;
  reason: string | null;
  loginExpiresAt: string | null;
  plan: string | null;
  checkedAt: string;
  /** Plain steps that fix the problem; empty when connected. */
  fix: string[];
  /** True when the vendor's own login flow can be started from the screen for this profile. */
  canSignIn: boolean;
}

const cliName = (p: Profile) => (p.kind === 'codex' ? 'codex' : 'claude');

function fixSteps(p: Profile, pre: PreflightResult, keyPresent: boolean | null): { steps: string[]; canSignIn: boolean } {
  if (pre.ok) return { steps: [], canSignIn: false };
  const reason = pre.reason ?? '';
  if (/not installed|not on PATH/i.test(reason)) {
    return { steps: [`Install the ${cliName(p)} command-line tool and make sure it is on your PATH.`, 'Click Re-check.'], canSignIn: false };
  }
  if (p.authMode === 'subscription') {
    const envVar = p.kind === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
    const login = p.kind === 'codex' ? 'codex login' : 'claude auth login';
    return {
      steps: [
        'Click Sign in. Your browser opens the vendor login page; finish the login there.',
        `Or do it yourself in a terminal: set ${envVar}=${p.configDir ?? ''} then run: ${login}`,
        'Click Re-check.',
      ],
      canSignIn: true,
    };
  }
  const name = p.apiKeyEnv ?? 'API_KEY';
  if (keyPresent === false) {
    return {
      steps: [
        `Set the environment variable ${name} to your API key in the account that runs the stack (for example: setx ${name} "<your key>"). This screen never asks for the key.`,
        'Restart the worker-manager (scripts\\service-stop.ps1, then start the stack again) so it sees the variable.',
        'Click Re-check.',
      ],
      canSignIn: false,
    };
  }
  if (p.baseUrl) {
    return { steps: [`Check that the gateway is running and reachable at ${p.baseUrl}.`, `Check that the key in ${name} is accepted by the gateway.`, 'Click Re-check.'], canSignIn: false };
  }
  return { steps: [`Check the key in ${name} and the provider status.`, 'Click Re-check.'], canSignIn: false };
}

export function describeProfile(
  p: Profile,
  pre: PreflightResult,
  live: { active: number; coolingUntil: number | null },
  env: Record<string, string | undefined>,
  now: number,
): ProfileView {
  const keyPresent = p.authMode === 'api_key' && p.apiKeyEnv ? Boolean(env[p.apiKeyEnv]) : null;
  const { steps, canSignIn } = fixSteps(p, pre, keyPresent);
  return {
    id: p.id, name: p.name, kind: p.kind, authMode: p.authMode, enabled: p.enabled, fallbackOnly: p.fallbackOnly,
    baseUrl: p.baseUrl ?? null, model: p.model ?? null, models: { ...(p.models ?? {}) } as Record<string, string>,
    apiKeyEnv: p.authMode === 'api_key' ? (p.apiKeyEnv ?? null) : null, apiKeyPresent: keyPresent,
    configDir: p.authMode === 'subscription' ? (p.configDir ?? null) : null,
    maxConcurrent: p.maxConcurrent, allowedTaskClasses: [...p.allowedTaskClasses],
    active: live.active, coolingUntil: live.coolingUntil,
    status: pre.ok ? 'connected' : 'problem', ok: pre.ok, reason: pre.ok ? null : (pre.reason ?? 'Not available.'),
    loginExpiresAt: pre.loginExpiresAt ?? null, plan: pre.plan ?? null, checkedAt: new Date(now).toISOString(),
    fix: steps, canSignIn,
  };
}
