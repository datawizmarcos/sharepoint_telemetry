import sql from 'mssql';
import { getSqlConfig } from '../config';

/**
 * Pool único por instância. Autenticação Entra sem senha:
 * - em Azure: Managed Identity da Function App;
 * - em DEV: credencial do `az login` (DefaultAzureCredential).
 * O tedious renova o token a cada nova conexão.
 */
let poolPromise: Promise<sql.ConnectionPool> | undefined;

export function getPool(): Promise<sql.ConnectionPool> {
  if (!poolPromise) {
    const cfg = getSqlConfig();
    const pool = new sql.ConnectionPool({
      server: cfg.server,
      database: cfg.database,
      port: 1433,
      options: {
        encrypt: true,
        trustServerCertificate: false,
        appName: 'telemetria-api',
      },
      authentication: {
        type: 'azure-active-directory-default',
        options: cfg.managedIdentityClientId ? { clientId: cfg.managedIdentityClientId } : {},
      },
      pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
      connectionTimeout: 15_000,
      requestTimeout: 15_000,
    } as sql.config);

    pool.on('error', () => {
      poolPromise = undefined;
    });

    poolPromise = pool.connect().catch((err) => {
      poolPromise = undefined;
      throw err;
    });
  }
  return poolPromise;
}
