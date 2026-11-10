import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getToken, setToken } from '../api/client';
import { useApp } from '../store/app';
import { Login } from './Login';

beforeEach(() => useApp.setState({ user: null }));
afterEach(() => { vi.unstubAllGlobals(); setToken(null); });

interface Call { path: string; body: Record<string, unknown> }
function stub(handler: (c: Call, n: number) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const call = { path: String(url).replace('/api/v1', ''), body: init?.body ? JSON.parse(String(init.body)) : {} };
    calls.push(call);
    const r = await handler(call, calls.length);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}
const fill = (email = 'ceo@example.com', password = 'secret-pass') => {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
};
const ok = { body: { token: 'tok-1', user: { id: 'u1', email: 'ceo@example.com', role: 'ceo', name: 'CEO' } } };

describe('Login', () => {
  it('has labelled fields (not placeholders only) with the right autocomplete hints', () => {
    render(<Login />);
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('signs in: posts the credentials, keeps the token and stores the user', async () => {
    const calls = stub(() => ok);
    render(<Login />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(useApp.getState().user?.email).toBe('ceo@example.com'));
    expect(calls[0]).toEqual({ path: '/auth/login', body: { email: 'ceo@example.com', password: 'secret-pass' } });
    expect(getToken()).toBe('tok-1');
  });

  it('shows the error and stays usable after a wrong password', async () => {
    stub(() => ({ status: 401, body: { error: { code: 'invalid_credentials', message: 'The email or password is wrong.' } } }));
    render(<Login />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is wrong.');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(useApp.getState().user).toBeNull();
  });

  it('asks for the 6-digit code when the account needs one and sends it with the next attempt', async () => {
    const calls = stub((c) => (c.body.otp ? ok : { status: 401, body: { error: { code: 'mfa_required', message: 'Enter the 6-digit code.' } } }));
    render(<Login />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const code = await screen.findByLabelText('6-digit code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the 6-digit code.');
    fireEvent.change(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(useApp.getState().user).not.toBeNull());
    expect(calls[1]!.body).toMatchObject({ otp: '123456' });
  });

  it('shows a busy, disabled button while the request is running so it cannot be sent twice', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const calls = stub(async () => { await gate; return ok; });
    render(<Login />);
    fill();
    const btn = screen.getByRole('button', { name: 'Sign in' });
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByRole('button', { name: /Sign in/ })).toBeDisabled());
    expect(screen.getByRole('button', { name: /Sign in/ })).toHaveAttribute('aria-busy', 'true');
    fireEvent.submit(btn.closest('form')!);
    release();
    await waitFor(() => expect(useApp.getState().user).not.toBeNull());
    expect(calls).toHaveLength(1);
  });

  it('says so when the API cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    render(<Login />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the API.');
  });
});
