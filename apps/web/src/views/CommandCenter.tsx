import { useEffect, useState } from 'react';
import type { HealthStatus } from '@aico/shared-types';
import { ApiError, apiGet } from '../api/client';
import { PortfolioView } from './Portfolio';

export function CommandCenter() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    apiGet<HealthStatus>('/health').then(setHealth).catch((e: ApiError) => setErr(e.message));
  }, []);
  return (
    <div className="p-6">
      <h2 className="text-lg font-semibold">System health</h2>
      {err && <p className="mt-2 text-red-400">API unreachable: {err}</p>}
      {health && (
        <dl className="mt-3 grid max-w-md grid-cols-2 gap-2 text-sm">
          <dt>Status</dt><dd>{health.status}</dd>
          <dt>Database</dt><dd>{health.checks.database ? 'up' : 'down'}</dd>
          <dt>Redis</dt><dd>{health.checks.redis ? 'up' : 'down'}</dd>
          <dt>API version</dt><dd>{health.version}</dd>
        </dl>
      )}
      <PortfolioView />
      <p className="mt-6 text-slate-400">Workforce activity, approvals and analytics appear here as their phases land.</p>
    </div>
  );
}
