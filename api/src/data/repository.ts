import sql from 'mssql';
import { getPool } from './sqlPool';
import type { CallerIdentity } from '../auth/validateToken';
import type {
  CheckpointRequest,
  PageViewEvent,
  SearchEvent,
  ShareEvent,
  SocialSnapshotRequest,
  WriteStatus,
} from '../contracts/schemas';
import { toDate } from '../contracts/time';

/**
 * Acesso ao banco somente por procedures (a identidade da API não tem
 * permissão nas tabelas). Cada chamada devolve o Status da procedure.
 */

async function exec(proc: string, bind: (r: sql.Request) => void): Promise<WriteStatus> {
  const pool = await getPool();
  const request = pool.request();
  bind(request);
  const result = await request.execute(proc);
  const status = result.recordset?.[0]?.Status as WriteStatus | undefined;
  return status ?? 'Inserted';
}

export async function upsertPage(e: PageViewEvent, who: CallerIdentity): Promise<WriteStatus> {
  const m: Partial<NonNullable<PageViewEvent['metadata']>> = e.metadata ?? {};
  return exec('dbo.usp_UpsertPage', (r) => {
    r.input('PageUniqueId', sql.UniqueIdentifier, e.page.pageUniqueId);
    r.input('TenantId', sql.UniqueIdentifier, who.tenantId);
    r.input('SiteId', sql.UniqueIdentifier, e.page.siteId);
    r.input('WebId', sql.UniqueIdentifier, e.page.webId);
    r.input('PageItemId', sql.Int, e.page.pageItemId ?? null);
    r.input('Title', sql.NVarChar(400), e.page.pageTitle ?? null);
    r.input('PageUrl', sql.NVarChar(1000), e.page.pageUrl);
    r.input('FirstPublishedAtUtc', sql.DateTime2(3), toDate(m.firstPublishedAtUtc) ?? null);
    r.input('CreatedAtUtc', sql.DateTime2(3), toDate(m.createdAtUtc) ?? null);
    r.input('ModifiedAtUtc', sql.DateTime2(3), toDate(m.modifiedAtUtc) ?? null);
    r.input('AuthorObjectId', sql.UniqueIdentifier, m.authorObjectId ?? null);
    r.input('AuthorName', sql.NVarChar(256), m.authorName ?? null);
    r.input('AuthorUpn', sql.NVarChar(256), m.authorUpn ?? null);
    r.input('EditorObjectId', sql.UniqueIdentifier, m.editorObjectId ?? null);
    r.input('PromotedState', sql.TinyInt, m.promotedState ?? null);
    r.input('ContentTypeId', sql.VarChar(512), m.contentTypeId ?? null);
    r.input('BannerImageUrl', sql.NVarChar(1000), m.bannerImageUrl ?? null);
    r.input('CommentsEnabled', sql.Bit, m.commentsEnabled ?? null);
    r.input('FromSync', sql.Bit, false);
  });
}

export async function insertPageOrShareEvent(
  e: PageViewEvent | ShareEvent,
  who: CallerIdentity,
): Promise<WriteStatus> {
  return exec('dbo.usp_InsertTelemetryEvent', (r) => {
    r.input('EventId', sql.UniqueIdentifier, e.eventId);
    r.input('EventType', sql.VarChar(40), e.eventType);
    r.input('OccurredAtUtc', sql.DateTime2(3), new Date(e.occurredAtUtc));
    r.input('TenantId', sql.UniqueIdentifier, who.tenantId);
    r.input('SiteId', sql.UniqueIdentifier, e.page.siteId);
    r.input('WebId', sql.UniqueIdentifier, e.page.webId);
    r.input('PageUniqueId', sql.UniqueIdentifier, e.page.pageUniqueId);
    r.input('UserObjectId', sql.UniqueIdentifier, who.userObjectId);
    r.input('SessionId', sql.UniqueIdentifier, e.sessionId ?? null);
    r.input('DeviceType', sql.VarChar(10), e.device.deviceType);
    r.input('ScreenWidth', sql.SmallInt, e.device.screenWidth ?? null);
    if (e.eventType === 'PageView') {
      r.input('Referrer', sql.NVarChar(1000), e.referrer ?? null);
      r.input('PreviousPage', sql.NVarChar(1000), e.previousPage ?? null);
      r.input('UserAgent', sql.NVarChar(512), e.userAgent ?? null);
    } else {
      r.input('ActionType', sql.VarChar(40), e.actionType);
      r.input('Channel', sql.VarChar(40), e.channel ?? null);
    }
    r.input('PayloadVersion', sql.SmallInt, 1);
  });
}

export async function insertSearchEvent(e: SearchEvent, who: CallerIdentity): Promise<WriteStatus> {
  return exec('dbo.usp_InsertSearchEvent', (r) => {
    r.input('SearchId', sql.UniqueIdentifier, e.eventId);
    r.input('TenantId', sql.UniqueIdentifier, who.tenantId);
    r.input('UserObjectId', sql.UniqueIdentifier, who.userObjectId);
    r.input('SearchTerm', sql.NVarChar(255), e.searchTerm);
    r.input('SearchedAtUtc', sql.DateTime2(3), new Date(e.occurredAtUtc));
    r.input('SourcePage', sql.NVarChar(1000), e.sourcePage ?? null);
    r.input('ResultPage', sql.NVarChar(1000), e.resultPage ?? null);
    r.input('SessionId', sql.UniqueIdentifier, e.sessionId ?? null);
  });
}

export async function upsertReadingSession(
  c: CheckpointRequest,
  who: CallerIdentity,
): Promise<WriteStatus> {
  return exec('dbo.usp_UpsertReadingSession', (r) => {
    r.input('SessionId', sql.UniqueIdentifier, c.sessionId);
    r.input('TenantId', sql.UniqueIdentifier, who.tenantId);
    r.input('PageUniqueId', sql.UniqueIdentifier, c.pageUniqueId);
    r.input('UserObjectId', sql.UniqueIdentifier, who.userObjectId);
    r.input('StartedAtUtc', sql.DateTime2(3), new Date(c.startedAtUtc));
    r.input('LastActivityAtUtc', sql.DateTime2(3), new Date(c.lastActivityAtUtc));
    r.input('EndedAtUtc', sql.DateTime2(3), toDate(c.endedAtUtc) ?? null);
    r.input('ElapsedSeconds', sql.Int, c.elapsedSeconds);
    r.input('ActiveSeconds', sql.Int, c.activeSeconds);
    r.input('MaxScrollPercent', sql.TinyInt, c.maxScrollPercent);
    r.input('DeviceType', sql.VarChar(10), c.deviceType ?? null);
    r.input('Sequence', sql.Int, c.sequence);
    r.input('CloseReason', sql.VarChar(20), c.closeReason ?? null);
  });
}

export async function insertSocialSnapshot(
  s: SocialSnapshotRequest,
  who: CallerIdentity,
  minIntervalMinutes: number,
): Promise<WriteStatus> {
  return exec('dbo.usp_InsertSocialSnapshot', (r) => {
    r.input('SnapshotId', sql.UniqueIdentifier, s.snapshotId);
    r.input('TenantId', sql.UniqueIdentifier, who.tenantId);
    r.input('PageUniqueId', sql.UniqueIdentifier, s.pageUniqueId);
    r.input('CollectedAtUtc', sql.DateTime2(3), new Date(s.collectedAtUtc));
    r.input('CollectedByUserObjectId', sql.UniqueIdentifier, who.userObjectId);
    r.input('LikeCount', sql.Int, s.likeCount ?? null);
    r.input('CommentCount', sql.Int, s.commentCount ?? null);
    r.input('Source', sql.VarChar(100), s.source);
    r.input('CollectionStatus', sql.VarChar(20), s.collectionStatus);
    r.input('MinIntervalMinutes', sql.Int, minIntervalMinutes);
  });
}

export interface SyncUser {
  id: string;
  displayName?: string | null;
  userPrincipalName?: string | null;
  department?: string | null;
  officeLocation?: string | null;
  city?: string | null;
  companyName?: string | null;
  employeeType?: string | null;
  accountEnabled?: boolean | null;
}

export async function mergeUsers(
  tenantId: string,
  users: SyncUser[],
): Promise<{ inserted: number; updated: number }> {
  const table = new sql.Table('dbo.UserSyncTableType');
  table.columns.add('UserObjectId', sql.UniqueIdentifier, { nullable: false, primary: true });
  table.columns.add('DisplayName', sql.NVarChar(256), { nullable: true });
  table.columns.add('UserPrincipalName', sql.NVarChar(256), { nullable: true });
  table.columns.add('Department', sql.NVarChar(256), { nullable: true });
  table.columns.add('OfficeLocation', sql.NVarChar(256), { nullable: true });
  table.columns.add('City', sql.NVarChar(128), { nullable: true });
  table.columns.add('CompanyName', sql.NVarChar(256), { nullable: true });
  table.columns.add('EmployeeType', sql.NVarChar(64), { nullable: true });
  table.columns.add('AccountEnabled', sql.Bit, { nullable: true });

  const cut = (v: string | null | undefined, max: number) => (v ? v.slice(0, max) : null);
  for (const u of users) {
    table.rows.add(
      u.id,
      cut(u.displayName, 256),
      cut(u.userPrincipalName?.toLowerCase(), 256),
      cut(u.department, 256),
      cut(u.officeLocation, 256),
      cut(u.city, 128),
      cut(u.companyName, 256),
      cut(u.employeeType, 64),
      u.accountEnabled ?? null,
    );
  }

  const pool = await getPool();
  const result = await pool
    .request()
    .input('TenantId', sql.UniqueIdentifier, tenantId)
    .input('Users', table)
    .execute('dbo.usp_MergeUsers');
  const row = result.recordset?.[0] ?? {};
  return { inserted: row.InsertedCount ?? 0, updated: row.UpdatedCount ?? 0 };
}
