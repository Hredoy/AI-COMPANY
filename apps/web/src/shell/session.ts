import { getToken, setToken } from '../api/client';
import { useApp } from '../store/app';
import { useToast } from '../ui/toast';

let inFlight = false;

/**
 * Ends the session. The user is signed out locally at once (token dropped, state and toasts cleared) and the API is told
 * afterwards with the token captured beforehand, best effort: a slow, dead or unreachable API must never keep anyone
 * signed in, and a second click must not send a second request.
 */
export async function signOut(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  const token = getToken();
  setToken(null);
  useToast.getState().clear();
  useApp.setState({ user: null, view: 'office', selectedProjectId: null });
  try {
    await fetch('/api/v1/auth/logout', { method: 'POST', headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch { /* already signed out locally */ } finally {
    inFlight = false;
  }
}
