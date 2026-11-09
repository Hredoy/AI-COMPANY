export type TokenVerifier = (token: string) => Promise<boolean>;

/** Verifies a bearer token by asking the Laravel API who it belongs to. Only successes are cached. */
export function makeVerifier(apiUrl: string, opts: { cacheMs?: number; timeoutMs?: number } = {}): TokenVerifier {
  const cacheMs = opts.cacheMs ?? 30_000;
  const timeoutMs = opts.timeoutMs ?? 3000;
  const ok = new Map<string, number>();

  return async (token) => {
    if (!token || token.length > 512) return false;
    const until = ok.get(token);
    if (until && until > Date.now()) return true;
    try {
      const res = await fetch(`${apiUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) { ok.delete(token); return false; }
      ok.set(token, Date.now() + cacheMs);
      return true;
    } catch {
      return false;
    }
  };
}
