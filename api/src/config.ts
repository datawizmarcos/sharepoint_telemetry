/**
 * Configuração lida exclusivamente de variáveis de ambiente
 * (local.settings.json em DEV, App Settings em Azure).
 * Nenhum identificador de tenant/app ou segredo fica no código.
 */

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Configuração ausente: ${name}`);
  }
  return value;
}

function optional(name: string, fallback = ''): string {
  return process.env[name]?.trim() || fallback;
}

function list(name: string): string[] {
  return optional(name)
    .split(/[,;\s]+/)
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

function int(name: string, fallback: number): number {
  const raw = optional(name);
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export interface AuthConfig {
  tenantId: string;
  clientId: string;
  audiences: string[];
  requiredScope: string;
  allowedTenantIds: string[];
}

export interface SqlConfig {
  server: string;
  database: string;
  /** Client ID de uma user-assigned managed identity (opcional). */
  managedIdentityClientId?: string;
}

export interface GraphConfig {
  enabled: boolean;
  tenantId: string;
  clientId?: string;
  clientSecret?: string;
}

export interface IngestionConfig {
  socialMinIntervalMinutes: number;
  maxEventAgeHours: number;
  maxFutureSkewSeconds: number;
  maxBodyBytes: number;
}

let authCache: AuthConfig | undefined;
export function getAuthConfig(): AuthConfig {
  if (!authCache) {
    const tenantId = required('AUTH_TENANT_ID').toLowerCase();
    const clientId = required('AUTH_CLIENT_ID').toLowerCase();
    const audiences = Array.from(new Set([clientId, ...list('AUTH_AUDIENCE')]));
    const allowed = list('ALLOWED_TENANT_IDS');
    authCache = {
      tenantId,
      clientId,
      audiences,
      requiredScope: optional('AUTH_REQUIRED_SCOPE', 'Telemetry.Write'),
      allowedTenantIds: allowed.length ? allowed : [tenantId],
    };
  }
  return authCache;
}

export function getSqlConfig(): SqlConfig {
  return {
    server: required('SQL_SERVER'),
    database: required('SQL_DATABASE'),
    managedIdentityClientId: optional('SQL_MANAGED_IDENTITY_CLIENT_ID') || undefined,
  };
}

export function getGraphConfig(): GraphConfig {
  return {
    enabled: optional('GRAPH_SYNC_ENABLED', 'false').toLowerCase() === 'true',
    tenantId: optional('GRAPH_TENANT_ID') || optional('AUTH_TENANT_ID'),
    clientId: optional('GRAPH_CLIENT_ID') || undefined,
    clientSecret: optional('GRAPH_CLIENT_SECRET') || undefined,
  };
}

export function getIngestionConfig(): IngestionConfig {
  return {
    socialMinIntervalMinutes: int('SOCIAL_MIN_INTERVAL_MINUTES', 60),
    maxEventAgeHours: int('MAX_EVENT_AGE_HOURS', 72),
    maxFutureSkewSeconds: int('MAX_FUTURE_SKEW_SECONDS', 300),
    maxBodyBytes: int('MAX_BODY_BYTES', 32 * 1024),
  };
}

/** Somente para testes. */
export function resetConfigCache(): void {
  authCache = undefined;
}
