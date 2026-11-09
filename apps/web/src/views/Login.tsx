import { useState, type FormEvent } from 'react';
import type { AuthUser } from '@aico/shared-types';
import { ApiError, apiPost, setToken } from '../api/client';
import { useApp } from '../store/app';

export function Login() {
  const setUser = useApp((s) => s.setUser);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needOtp, setNeedOtp] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await apiPost<{ token: string; user: AuthUser }>('/auth/login', { email, password, ...(otp ? { otp } : {}) });
      setToken(r.token);
      setUser(r.user);
    } catch (x) {
      const ex = x as ApiError;
      if (ex.code === 'mfa_required') setNeedOtp(true);
      setErr(ex.message);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto mt-24 flex max-w-sm flex-col gap-3 p-4">
      <h1 className="text-xl font-semibold">AI Virtual Company</h1>
      <input className="rounded bg-slate-800 p-2" placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <input className="rounded bg-slate-800 p-2" placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      {needOtp && (
        <input className="rounded bg-slate-800 p-2" placeholder="6-digit code" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} />
      )}
      {err && <p role="alert" className="text-sm text-red-400">{err}</p>}
      <button className="rounded bg-indigo-600 p-2 font-medium hover:bg-indigo-500">Sign in</button>
    </form>
  );
}
