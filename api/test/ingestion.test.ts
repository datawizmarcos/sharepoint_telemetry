import { describe, it, expect } from 'vitest';
import { ingestEvents, ingestCheckpoint, ingestSocialSnapshot, httpStatusFor, type TelemetryRepository } from '../src/services/ingestion';
import { BadRequestError } from '../src/http/pipeline';
import type { IngestionConfig } from '../src/config';
import type { CallerIdentity } from '../src/auth/validateToken';

const NOW = new Date('2026-12-09T12:00:00Z');
const cfg: IngestionConfig = { socialMinIntervalMinutes: 60, maxEventAgeHours: 72, maxFutureSkewSeconds: 300, maxBodyBytes: 32768 };
const who: CallerIdentity = { userObjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', scopes: ['Telemetry.Write'] };

const page = {
  siteId: 'C1C1C1C1-0000-4000-8000-000000000001',
  webId: 'c1c1c1c1-0000-4000-8000-000000000002',
  pageUniqueId: 'c1c1c1c1-0000-4000-8000-000000000003',
  pageItemId: 12,
  pageUrl: '/sites/intranet-dev/SitePages/noticia.aspx',
  pageTitle: 'Notícia',
};

function fakeRepo() {
  const calls: string[] = [];
  const seen = new Set<string>();
  const repo: TelemetryRepository = {
    upsertPage: async () => (calls.push('page'), 'Updated'),
    insertPageOrShareEvent: async (e) => {
      calls.push(e.eventType);
      if (seen.has(e.eventId)) return 'Duplicate';
      seen.add(e.eventId);
      return 'Inserted';
    },
    insertSearchEvent: async () => (calls.push('Search'), 'Inserted'),
    upsertReadingSession: async () => (calls.push('checkpoint'), 'Updated'),
    insertSocialSnapshot: async (_s, _w, min) => (calls.push(`social:${min}`), 'Inserted'),
  };
  return { repo, calls };
}

const pageView = (id: string, occurredAtUtc = '2026-12-09T11:59:00Z') => ({
  eventId: id,
  eventType: 'PageView',
  occurredAtUtc,
  page,
  device: { deviceType: 'Mobile', screenWidth: 390 },
  metadata: { promotedState: 2, firstPublishedAtUtc: '2026-12-08T10:00:00Z' },
});

describe('ingestEvents', () => {
  it('grava página e evento, e marca duplicado no reenvio', async () => {
    const { repo, calls } = fakeRepo();
    const id = 'd0d0d0d0-0000-4000-8000-000000000001';
    const body = { payloadVersion: 1, events: [pageView(id), pageView(id)] };
    const results = await ingestEvents(body, who, repo, cfg, NOW);
    expect(results.map((r) => r.status)).toEqual(['Inserted', 'Duplicate']);
    expect(calls).toEqual(['page', 'PageView', 'page', 'PageView']);
  });

  it('ignora userObjectId enviado pelo navegador (identidade vem do token)', async () => {
    let captured: CallerIdentity | undefined;
    const { repo } = fakeRepo();
    repo.insertPageOrShareEvent = async (_e, w) => ((captured = w), 'Inserted');
    const ev = { ...pageView('d0d0d0d0-0000-4000-8000-000000000002'), userObjectId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' };
    await ingestEvents({ payloadVersion: 1, events: [ev] }, who, repo, cfg, NOW);
    expect(captured?.userObjectId).toBe(who.userObjectId);
  });

  it('rejeita só o evento inválido e segue com os demais', async () => {
    const { repo } = fakeRepo();
    const body = {
      payloadVersion: 1,
      events: [
        { eventType: 'PageView', eventId: 'x' },
        pageView('d0d0d0d0-0000-4000-8000-000000000003', '2026-12-01T00:00:00Z'),
        { eventId: 'd0d0d0d0-0000-4000-8000-000000000004', eventType: 'Search', occurredAtUtc: '2026-12-09T11:00:00Z', searchTerm: ' férias ' },
        { eventId: 'd0d0d0d0-0000-4000-8000-000000000005', eventType: 'Share', occurredAtUtc: '2026-12-09T11:00:00Z', page, device: { deviceType: 'Desktop' }, actionType: 'CopyLink' },
      ],
    };
    const results = await ingestEvents(body, who, repo, cfg, NOW);
    expect(results.map((r) => r.status)).toEqual(['Rejected', 'Rejected', 'Inserted', 'Inserted']);
    expect(results[1].reason).toMatch(/janela/);
  });

  it('rejeita envelope sem payloadVersion ou com mais de 20 eventos', async () => {
    const { repo } = fakeRepo();
    await expect(ingestEvents({ events: [pageView('d0d0d0d0-0000-4000-8000-000000000006')] }, who, repo, cfg, NOW)).rejects.toBeInstanceOf(BadRequestError);
    const many = Array.from({ length: 21 }, () => ({}));
    await expect(ingestEvents({ payloadVersion: 1, events: many }, who, repo, cfg, NOW)).rejects.toBeInstanceOf(BadRequestError);
  });

  it('normaliza GUIDs para minúsculas', async () => {
    let siteId = '';
    const { repo } = fakeRepo();
    repo.insertPageOrShareEvent = async (e) => ((siteId = e.page.siteId), 'Inserted');
    await ingestEvents({ payloadVersion: 1, events: [pageView('D0D0D0D0-0000-4000-8000-000000000007')] }, who, repo, cfg, NOW);
    expect(siteId).toBe('c1c1c1c1-0000-4000-8000-000000000001');
  });
});

describe('ingestCheckpoint', () => {
  const cp = {
    payloadVersion: 1,
    sessionId: 'f0f0f0f0-0000-4000-8000-000000000001',
    sequence: 1,
    pageUniqueId: page.pageUniqueId,
    startedAtUtc: '2026-12-09T11:58:00Z',
    lastActivityAtUtc: '2026-12-09T11:59:30Z',
    elapsedSeconds: 90,
    activeSeconds: 60,
    maxScrollPercent: 75,
    deviceType: 'Desktop',
  };

  it('aceita checkpoint válido', async () => {
    const { repo } = fakeRepo();
    await expect(ingestCheckpoint(cp, who, repo, cfg, NOW)).resolves.toBe('Updated');
  });

  it('rejeita tempo ativo maior que o decorrido', async () => {
    const { repo } = fakeRepo();
    await expect(ingestCheckpoint({ ...cp, activeSeconds: 200 }, who, repo, cfg, NOW)).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejeita scroll acima de 100', async () => {
    const { repo } = fakeRepo();
    await expect(ingestCheckpoint({ ...cp, maxScrollPercent: 101 }, who, repo, cfg, NOW)).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('ingestSocialSnapshot', () => {
  const snap = {
    payloadVersion: 1,
    snapshotId: 'abababab-0000-4000-8000-000000000001',
    pageUniqueId: page.pageUniqueId,
    collectedAtUtc: '2026-12-09T11:59:00Z',
    likeCount: 4,
    commentCount: 2,
    source: 'sp-rest',
    collectionStatus: 'Success',
  };

  it('repassa o intervalo mínimo configurado', async () => {
    const { repo, calls } = fakeRepo();
    await ingestSocialSnapshot(snap, who, repo, cfg, NOW);
    expect(calls).toEqual(['social:60']);
  });

  it('exige contagem quando o status é Success', async () => {
    const { repo } = fakeRepo();
    const { likeCount, commentCount, ...semContagem } = snap;
    await expect(ingestSocialSnapshot(semContagem, who, repo, cfg, NOW)).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('httpStatusFor', () => {
  it('mapeia status', () => {
    expect(httpStatusFor('Inserted')).toBe(201);
    expect(httpStatusFor('Duplicate')).toBe(200);
    expect(httpStatusFor('Conflict')).toBe(409);
  });
});
