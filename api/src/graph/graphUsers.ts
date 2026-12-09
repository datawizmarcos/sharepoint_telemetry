import { ClientSecretCredential, DefaultAzureCredential, type TokenCredential } from '@azure/identity';
import type { GraphConfig } from '../config';
import type { SyncUser } from '../data/repository';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const SELECT = 'id,displayName,userPrincipalName,department,officeLocation,city,companyName,employeeType,accountEnabled,userType';

/**
 * Em Azure: Managed Identity com app role User.Read.All (sem secret).
 * Em DEV local: client secret do App Registration DEV, lido de configuração.
 */
export function graphCredential(cfg: GraphConfig): TokenCredential {
  if (cfg.clientId && cfg.clientSecret) {
    return new ClientSecretCredential(cfg.tenantId, cfg.clientId, cfg.clientSecret);
  }
  return new DefaultAzureCredential();
}

interface GraphUser extends SyncUser {
  userType?: string | null;
}

/** Percorre /users paginado, só membros (sem convidados), em lotes. */
export async function* listMemberUsers(
  credential: TokenCredential,
  pageSize = 999,
): AsyncGenerator<SyncUser[]> {
  let url: string | undefined =
    `${GRAPH}/users?$select=${SELECT}&$top=${pageSize}`;

  while (url) {
    const token = await credential.getToken('https://graph.microsoft.com/.default');
    if (!token) throw new Error('Não foi possível obter token do Graph.');

    const res = await fetch(url, { headers: { Authorization: `Bearer ${token.token}` } });
    if (res.status === 429 || res.status === 503) {
      const wait = Number(res.headers.get('retry-after') ?? '10');
      await new Promise((r) => setTimeout(r, Math.min(wait, 60) * 1000));
      continue;
    }
    if (!res.ok) {
      throw new Error(`Graph /users respondeu ${res.status}`);
    }
    const page = (await res.json()) as { value: GraphUser[]; '@odata.nextLink'?: string };
    yield page.value.filter((u) => (u.userType ?? 'Member') === 'Member');
    url = page['@odata.nextLink'];
  }
}
