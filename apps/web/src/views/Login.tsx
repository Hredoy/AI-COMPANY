import { useRef, useState, type FormEvent } from 'react';
import type { AuthUser } from '@aico/shared-types';
import { ApiError, apiPost, setToken } from '../api/client';
import { useApp } from '../store/app';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

const FIELD = 'w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm placeholder:text-slate-500';

export function Login() {
  const setUser = useApp((s) => s.setUser);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needOtp, setNeedOtp] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return; // a double submit must not send twice
    inFlight.current = true;
    setBusy(true);
    setErr(null);
    try {
      const r = await apiPost<{ token: string; user: AuthUser }>('/auth/login', { email, password, ...(otp ? { otp } : {}) });
      setToken(r.token);
      setUser(r.user);
    } catch (x) {
      const ex = x as ApiError;
      if (ex.code === 'mfa_required') setNeedOtp(true);
      setErr(ex.message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-full items-center justify-center bg-slate-950 p-4 text-slate-100">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <span aria-hidden="true" className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white">AI</span>
          <div>
            <h1 className="text-xl font-semibold">Sign in</h1>
            <p className="text-sm text-slate-400">AI Virtual Company</p>
          </div>
        </div>
        <Card>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="space-y-1">
              <label htmlFor="login-email" className="text-sm font-medium">Email</label>
              <input id="login-email" className={FIELD} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <label htmlFor="login-password" className="text-sm font-medium">Password</label>
              <input id="login-password" className={FIELD} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            {needOtp && (
              <div className="space-y-1">
                <label htmlFor="login-otp" className="text-sm font-medium">6-digit code</label>
                <input id="login-otp" className={FIELD} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} />
              </div>
            )}
            {err && <p role="alert" className="rounded-md bg-red-950 p-2 text-sm text-red-200">{err}</p>}
            <Button type="submit" variant="primary" loading={busy} className="w-full py-2">Sign in</Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
