import { useCallback, useEffect, useRef, useState } from 'react';
import type { LlmProfile, LlmTestResult } from '@aico/shared-types';
import { ApiError, listLlms, llmLoginStatus, startLlmLogin, testLlm } from '../api/client';

/** The LLMs tab is for the people who may connect and test models. The API enforces this too. */
export const canSeeLlms = (role: string): boolean => role === 'ceo' || role === 'admin';

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : (e as Error)?.message || 'Something went wrong.');
const httpsOnly = (u: string | null): string | null => (u && /^https:\/\/[^\s\u0000-\u001f\u007f]+$/.test(u) ? u : null);
const KIND: Record<LlmProfile['kind'], string> = { 'claude-code': 'Claude Code', codex: 'Codex' };
const AUTH: Record<LlmProfile['authMode'], string> = { subscription: 'Subscription login', api_key: 'API key via gateway' };

interface Card { testing: boolean; result: LlmTestResult | null; testError: string | null; signingIn: boolean; loginUrl: string | null; loginNote: string | null }
const EMPTY: Card = { testing: false, result: null, testError: null, signingIn: false, loginUrl: null, loginNote: null };

/**
 * Connection status of every execution profile, with a fix, a guided vendor sign-in and a live test. Only known fields
 * are rendered (so nothing unexpected, secret or not, can reach the screen) and no key is ever typed here.
 */
export function LlmsView({ pollMs = 2000 }: { pollMs?: number }) {
  const [profiles, setProfiles] = useState<LlmProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cards, setCards] = useState<Record<string, Card>>({});
  const timers = useRef<Record<string, ReturnType<typeof setInterval>>>({});
  const seq = useRef(0);
  const mounted = useRef(true);

  const patch = useCallback((id: string, p: Partial<Card>) => setCards((c) => ({ ...c, [id]: { ...(c[id] ?? EMPTY), ...p } })), []);

  // Only the latest check may update the screen.
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const r = await listLlms(true);
      if (n !== seq.current || !mounted.current) return;
      setProfiles(r.data);
      setError(null);
    } catch (e) {
      if (n !== seq.current || !mounted.current) return;
      setError(messageOf(e));
    } finally {
      if (n === seq.current && mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    const t = timers.current;
    return () => { mounted.current = false; for (const k of Object.keys(t)) clearInterval(t[k]); };
  }, [load]);

  const stopPolling = (id: string) => { clearInterval(timers.current[id]); delete timers.current[id]; };

  const test = async (id: string) => {
    patch(id, { testing: true, testError: null, result: null });
    try {
      const r = await testLlm(id);
      if (mounted.current) patch(id, { testing: false, result: r.data });
    } catch (e) {
      if (mounted.current) patch(id, { testing: false, testError: messageOf(e) });
    }
  };

  const signIn = async (id: string) => {
    patch(id, { signingIn: true, loginUrl: null, loginNote: null });
    try {
      await startLlmLogin(id);
    } catch (e) {
      if (mounted.current) patch(id, { signingIn: false, loginNote: messageOf(e) });
      return;
    }
    if (!mounted.current) return; // the page was left while the request was in flight: never start polling
    let polls = 0;
    const maxPolls = Math.ceil((10 * 60_000) / pollMs);
    stopPolling(id);
    timers.current[id] = setInterval(async () => {
      polls++;
      try {
        const s = (await llmLoginStatus(id)).data;
        if (!mounted.current) { stopPolling(id); return; }
        if (s.running && polls < maxPolls) { patch(id, { loginUrl: httpsOnly(s.url) }); return; }
        stopPolling(id);
        patch(id, { signingIn: false, loginUrl: null, loginNote: s.exitCode && s.exitCode !== 0 ? `The sign-in ended with code ${s.exitCode}.` : null });
        void load();
      } catch (e) {
        stopPolling(id);
        if (mounted.current) patch(id, { signingIn: false, loginNote: messageOf(e) });
      }
    }, pollMs);
  };

  return (
    <div className="h-full overflow-auto p-6">
      <div className="mb-4 flex items-center gap-3">
        <h2 className="text-lg font-semibold">LLM connections</h2>
        <button type="button" onClick={() => void load()} disabled={loading} className="rounded bg-slate-800 px-3 py-1 text-sm hover:bg-slate-700 disabled:opacity-50">Re-check all</button>
        {loading && <span className="text-sm text-slate-400">Checking…</span>}
      </div>
      <p className="mb-4 max-w-3xl text-sm text-slate-400">
        Status comes from a fresh check of each connection. This screen never asks for, shows or stores a key: sign in with the vendor&apos;s own login, or set the named environment variable yourself.
      </p>
      {error && <p role="alert" className="mb-4 rounded bg-red-950 p-3 text-sm text-red-200">{error}</p>}
      {!profiles && !error && <p className="text-slate-400">Checking connections…</p>}
      {profiles && profiles.length === 0 && <p className="text-slate-400">No execution profiles are configured. Add them in config\profiles.json.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {profiles?.map((p) => <ProfileCard key={p.id} p={p} c={cards[p.id] ?? EMPTY} onCheck={() => void load()} onTest={() => void test(p.id)} onSignIn={() => void signIn(p.id)} />)}
      </div>
    </div>
  );
}

function ProfileCard({ p, c, onCheck, onTest, onSignIn }: { p: LlmProfile; c: Card; onCheck: () => void; onTest: () => void; onSignIn: () => void }) {
  const connected = p.status === 'connected';
  const loginUrl = httpsOnly(c.loginUrl);
  return (
    <article aria-labelledby={`llm-${p.id}`} className="rounded-lg border border-slate-800 bg-slate-900 p-4">
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <h3 id={`llm-${p.id}`} className="text-base font-semibold">{p.name}</h3>
        <span className={`rounded px-2 py-0.5 text-xs ${connected ? 'bg-emerald-800 text-emerald-100' : 'bg-red-800 text-red-100'}`}>{connected ? 'Connected' : 'Problem'}</span>
        {!p.enabled && <span className="rounded bg-slate-700 px-2 py-0.5 text-xs">Disabled</span>}
        {p.fallbackOnly && <span className="rounded bg-slate-700 px-2 py-0.5 text-xs">Fallback only</span>}
      </header>
      <p className="text-sm text-slate-400">{KIND[p.kind]} · {AUTH[p.authMode]}</p>
      {!connected && p.reason && <p className="mt-2 text-sm text-red-300">{p.reason}</p>}
      {p.fix.length > 0 && (
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-200">
          {p.fix.map((s, i) => <li key={i}>{s}</li>)}
        </ol>
      )}
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {p.plan && <><dt className="text-slate-400">Plan</dt><dd>{p.plan}</dd></>}
        {p.loginExpiresAt && <><dt className="text-slate-400">Login expires</dt><dd>{p.loginExpiresAt}</dd></>}
        {p.baseUrl && <><dt className="text-slate-400">Gateway</dt><dd>{p.baseUrl}</dd></>}
        {p.apiKeyEnv && <><dt className="text-slate-400">API key variable</dt><dd>{`${p.apiKeyEnv} (${p.apiKeyPresent ? 'present' : 'not set'})`}</dd></>}
        {p.configDir && <><dt className="text-slate-400">Login folder</dt><dd className="break-all">{p.configDir}</dd></>}
        {(p.model || Object.keys(p.models).length > 0) && (
          <><dt className="text-slate-400">Models</dt><dd>{[p.model, ...Object.entries(p.models).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join(', ')}</dd></>
        )}
        <dt className="text-slate-400">Used for</dt><dd>{p.allowedTaskClasses.join(', ')}</dd>
        <dt className="text-slate-400">Load</dt><dd>{`In use: ${p.active} of ${p.maxConcurrent}`}</dd>
      </dl>
      {p.coolingUntil && <p className="mt-2 text-sm text-amber-300">{`Cooling down after a rate limit until ${new Date(p.coolingUntil).toLocaleTimeString()}.`}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" aria-label={`Re-check ${p.name}`} onClick={onCheck} className="rounded bg-slate-800 px-3 py-1 text-sm hover:bg-slate-700">Re-check</button>
        {!connected && p.canSignIn && (
          <button type="button" aria-label={`Sign in ${p.name}`} onClick={onSignIn} disabled={c.signingIn} className="rounded bg-indigo-600 px-3 py-1 text-sm hover:bg-indigo-500 disabled:opacity-50">Sign in</button>
        )}
        <button type="button" aria-label={`Test ${p.name}`} onClick={onTest} disabled={c.testing} className="rounded bg-slate-800 px-3 py-1 text-sm hover:bg-slate-700 disabled:opacity-50">{c.testing ? 'Testing…' : 'Test'}</button>
      </div>

      {c.signingIn && (
        <p className="mt-3 text-sm text-slate-300">
          Waiting for you to finish signing in, in your browser…{' '}
          {loginUrl && <a href={loginUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline">Open the login page</a>}
        </p>
      )}
      {c.loginNote && <p role="alert" className="mt-2 text-sm text-red-300">{c.loginNote}</p>}
      {c.testError && <p role="alert" className="mt-3 text-sm text-red-300">{c.testError}</p>}
      {c.result && (
        <div data-testid="test-result" className="mt-3 rounded border border-slate-700 bg-slate-950 p-3 text-sm">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {c.result.simulated ? 'Simulated reply (no model was called)' : 'Real model reply'}
          </p>
          <p className="whitespace-pre-wrap">{c.result.text}</p>
          <p className="mt-1 text-xs text-slate-400">{`${c.result.ms} ms${c.result.model ? ` · model ${c.result.model}` : ''} · cost $${(c.result.cents / 100).toFixed(2)}`}</p>
        </div>
      )}
    </article>
  );
}
