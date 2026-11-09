export type Role = 'ceo' | 'admin' | 'manager' | 'viewer';

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, string[]> };
}

export interface HealthStatus {
  status: 'ok' | 'degraded';
  checks: { database: boolean; redis: boolean };
  version: string;
}

export interface AuthUser { id: string; name: string; email: string; role: Role }
