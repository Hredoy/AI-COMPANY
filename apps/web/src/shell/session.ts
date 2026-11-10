import { apiPost, setToken } from '../api/client';
import { useApp } from '../store/app';

/** Ends the session. The API call is best effort: a dead or unreachable session must never trap the user signed in. */
export async function signOut(): Promise<void> {
  try { await apiPost('/auth/logout'); } catch { /* the token is dropped locally either way */ }
  setToken(null);
  useApp.setState({ user: null, view: 'office', selectedProjectId: null });
}
