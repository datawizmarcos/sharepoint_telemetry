import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { getAuthConfig, type AuthConfig } from '../config';

/** Identidade extraída do token validado. É a única fonte de usuário e tenant. */
export interface CallerIdentity {
  userObjectId: string;
  tenantId: string;
  scopes: string[];
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly status: 401 | 403 = 401,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let jwks: JWTVerifyGetKey | undefined;
function getJwks(cfg: AuthConfig): JWTVerifyGetKey {
  if (!jwks) {
    jwks = createRemoteJWKSet(
      new URL(`https://login.microsoftonline.com/${cfg.tenantId}/discovery/v2.0/keys`),
      { cacheMaxAge: 12 * 60 * 60 * 1000, cooldownDuration: 30_000 },
    );
  }
  return jwks;
}

export function extractBearer(authorization: string | null | undefined): string {
  if (!authorization) throw new AuthError('Cabeçalho Authorization ausente.');
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match) throw new AuthError('Esquema de autorização inválido.');
  return match[1];
}

/**
 * Valida um access token v2 do Entra ID emitido para esta API:
 * assinatura (JWKS), emissor do tenant, audiência, validade, tenant autorizado,
 * escopo delegado e presença do Object ID do usuário.
 */
export async function validateAccessToken(
  token: string,
  cfg: AuthConfig = getAuthConfig(),
  keySource: JWTVerifyGetKey = getJwks(cfg),
): Promise<CallerIdentity> {
  let payload: JWTPayload & Record<string, unknown>;
  try {
    const result = await jwtVerify(token, keySource, {
      issuer: cfg.allowedTenantIds.map((t) => `https://login.microsoftonline.com/${t}/v2.0`),
      audience: cfg.audiences,
      algorithms: ['RS256'],
      clockTolerance: 60,
      requiredClaims: ['exp', 'iat', 'tid', 'oid'],
    });
    payload = result.payload as JWTPayload & Record<string, unknown>;
  } catch (err) {
    throw new AuthError(`Token inválido: ${(err as Error).message}`);
  }

  const tid = String(payload.tid ?? '').toLowerCase();
  const oid = String(payload.oid ?? '').toLowerCase();

  if (!cfg.allowedTenantIds.includes(tid)) {
    throw new AuthError('Tenant não autorizado.', 403);
  }
  if (!GUID.test(oid)) {
    throw new AuthError('Token sem Object ID de usuário.', 403);
  }

  // Tokens de aplicação (client credentials) não têm "scp": só aceitamos usuário delegado.
  const scopes = typeof payload.scp === 'string' ? payload.scp.split(' ').filter(Boolean) : [];
  if (!scopes.includes(cfg.requiredScope)) {
    throw new AuthError(`Escopo ${cfg.requiredScope} ausente.`, 403);
  }

  return { userObjectId: oid, tenantId: tid, scopes };
}
