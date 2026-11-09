import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('refuses_to_start_without_an_internal_key', () => {
    expect(() => loadConfig({})).toThrow(/INTERNAL_API_KEY/);
    expect(() => loadConfig({ INTERNAL_API_KEY: '' })).toThrow();
  });

  it('applies_documented_defaults_and_overrides', () => {
    const c = loadConfig({ INTERNAL_API_KEY: 'k' });
    expect(c).toMatchObject({ port: 15104, host: '127.0.0.1', heartbeatMs: 30000, limits: { global: 4, coding: 3, qa: 2 } });
    const o = loadConfig({ INTERNAL_API_KEY: 'k', WORKER_MANAGER_PORT: '9999', AGENT_HEARTBEAT_SECONDS: '5', AICO_MAX_CONCURRENT: 'abc', AICO_API_URL: 'http://x/api/v1/' });
    expect(o).toMatchObject({ port: 9999, heartbeatMs: 5000, apiUrl: 'http://x/api/v1' });
    expect(o.limits.global).toBe(4);
  });
});
