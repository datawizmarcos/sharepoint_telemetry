import { describe, it, expect, beforeAll } from 'vitest';
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet, type JWTVerifyGetKey } from 'jose';
import { validateAccessToken, extractBearer, AuthError } from '../src/auth/validateToken';
import type { AuthConfig } from '../src/config';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '99999999-9999-4999-8999-999999999999';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';

const cfg: AuthConfig = {
  tenantId: TENANT,
  clientId: CLIENT,
  audiences: [CLIENT, `api://${CLIENT}`],
  requiredScope: 'Telemetry.Write',
  allowedTenantIds: [TENANT],
};

let privateKey: CryptoKey;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  keys = createLocalJWKSet({ keys: [jwk] });
});

async function token(overrides: Record<string, unknown> = {}, opts: { iss?: string; aud?: string; exp?: string } = {}) {
  return new SignJWT({ tid: TENANT, oid: USER, scp: 'Telemetry.Write', ...overrides })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(opts.iss ?? `https://login.microsoftonline.com/${TENANT}/v2.0`)
    .setAudience(opts.aud ?? CLIENT)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign(privateKey);
}

async function expectAuthError(p: Promise<unknown>, status: 401 | 403) {
  await expect(p).rejects.toBeInstanceOf(AuthError);
  await expect(p).rejects.toMatchObject({ status });
}

describe('validateAccessToken', () => {
  it('aceita token válido e devolve a identidade do token', async () => {
    const who = await validateAccessToken(await token(), cfg, keys);
    expect(who).toEqual({ userObjectId: USER, tenantId: TENANT, scopes: ['Telemetry.Write'] });
  });

  it('aceita audiência no formato api://', async () => {
    await expect(validateAccessToken(await token({}, { aud: `api://${CLIENT}` }), cfg, keys)).resolves.toBeTruthy();
  });

  it('rejeita audiência de outra API', async () => {
    await expectAuthError(validateAccessToken(await token({}, { aud: 'api://outra' }), cfg, keys), 401);
  });

  it('rejeita emissor v1 ou de outro tenant', async () => {
    await expectAuthError(validateAccessToken(await token({}, { iss: `https://sts.windows.net/${TENANT}/` }), cfg, keys), 401);
    await expectAuthError(
      validateAccessToken(await token({ tid: OTHER_TENANT }, { iss: `https://login.microsoftonline.com/${OTHER_TENANT}/v2.0` }), cfg, keys),
      401,
    );
  });

  it('rejeita token expirado', async () => {
    await expectAuthError(validateAccessToken(await token({}, { exp: '-10m' }), cfg, keys), 401);
  });

  it('rejeita token sem o escopo Telemetry.Write', async () => {
    await expectAuthError(validateAccessToken(await token({ scp: 'User.Read' }), cfg, keys), 403);
  });

  it('rejeita token de aplicação (sem scp)', async () => {
    await expectAuthError(validateAccessToken(await token({ scp: undefined, roles: ['x'] }), cfg, keys), 403);
  });

  it('rejeita assinatura de outra chave', async () => {
    const other = await generateKeyPair('RS256');
    const forged = await new SignJWT({ tid: TENANT, oid: USER, scp: 'Telemetry.Write' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(`https://login.microsoftonline.com/${TENANT}/v2.0`)
      .setAudience(CLIENT)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(other.privateKey);
    await expectAuthError(validateAccessToken(forged, cfg, keys), 401);
  });
});

describe('extractBearer', () => {
  it('extrai o token', () => expect(extractBearer('Bearer abc.def')).toBe('abc.def'));
  it('falha sem cabeçalho', () => expect(() => extractBearer(null)).toThrow(AuthError));
  it('falha com outro esquema', () => expect(() => extractBearer('Basic x')).toThrow(AuthError));
});
