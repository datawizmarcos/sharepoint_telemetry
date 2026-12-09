import type { CallerIdentity } from '../auth/validateToken';
import {
  CheckpointRequestSchema,
  EventsRequestSchema,
  SocialSnapshotRequestSchema,
  TelemetryEventSchema,
  describeIssues,
  type CheckpointRequest,
  type PageViewEvent,
  type SearchEvent,
  type ShareEvent,
  type SocialSnapshotRequest,
  type WriteStatus,
} from '../contracts/schemas';
import { isWithinWindow } from '../contracts/time';
import { BadRequestError } from '../http/pipeline';
import type { IngestionConfig } from '../config';

/** Porta de persistência: implementada por data/repository.ts e por fakes nos testes. */
export interface TelemetryRepository {
  upsertPage(e: PageViewEvent, who: CallerIdentity): Promise<WriteStatus>;
  insertPageOrShareEvent(e: PageViewEvent | ShareEvent, who: CallerIdentity): Promise<WriteStatus>;
  insertSearchEvent(e: SearchEvent, who: CallerIdentity): Promise<WriteStatus>;
  upsertReadingSession(c: CheckpointRequest, who: CallerIdentity): Promise<WriteStatus>;
  insertSocialSnapshot(s: SocialSnapshotRequest, who: CallerIdentity, minIntervalMinutes: number): Promise<WriteStatus>;
}

export interface EventResult {
  index: number;
  eventId?: string;
  status: WriteStatus;
  reason?: string;
}

/**
 * Lote de eventos. Cada evento é validado e gravado de forma independente:
 * um evento inválido não derruba os demais.
 */
export async function ingestEvents(
  body: unknown,
  who: CallerIdentity,
  repo: TelemetryRepository,
  cfg: IngestionConfig,
  now: Date = new Date(),
): Promise<EventResult[]> {
  const envelope = EventsRequestSchema.safeParse(body);
  if (!envelope.success) {
    throw new BadRequestError('Envelope inválido.', describeIssues(envelope.error));
  }

  const results: EventResult[] = [];
  for (const [index, raw] of envelope.data.events.entries()) {
    const parsed = TelemetryEventSchema.safeParse(raw);
    if (!parsed.success) {
      results.push({ index, status: 'Rejected', reason: describeIssues(parsed.error).join('; ') });
      continue;
    }
    const e = parsed.data;
    if (!isWithinWindow(e.occurredAtUtc, now, cfg.maxEventAgeHours, cfg.maxFutureSkewSeconds)) {
      results.push({ index, eventId: e.eventId, status: 'Rejected', reason: 'occurredAtUtc fora da janela aceita.' });
      continue;
    }

    let status: WriteStatus;
    switch (e.eventType) {
      case 'PageView':
        // Metadados primeiro, para a página existir na dimensão antes do evento.
        await repo.upsertPage(e, who);
        status = await repo.insertPageOrShareEvent(e, who);
        break;
      case 'Share':
        status = await repo.insertPageOrShareEvent(e, who);
        break;
      case 'Search':
        status = await repo.insertSearchEvent(e, who);
        break;
    }
    results.push({ index, eventId: e.eventId, status });
  }
  return results;
}

export async function ingestCheckpoint(
  body: unknown,
  who: CallerIdentity,
  repo: TelemetryRepository,
  cfg: IngestionConfig,
  now: Date = new Date(),
): Promise<WriteStatus> {
  const parsed = CheckpointRequestSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestError('Checkpoint inválido.', describeIssues(parsed.error));
  const c = parsed.data;
  if (!isWithinWindow(c.lastActivityAtUtc, now, cfg.maxEventAgeHours, cfg.maxFutureSkewSeconds)) {
    throw new BadRequestError('lastActivityAtUtc fora da janela aceita.');
  }
  return repo.upsertReadingSession(c, who);
}

export async function ingestSocialSnapshot(
  body: unknown,
  who: CallerIdentity,
  repo: TelemetryRepository,
  cfg: IngestionConfig,
  now: Date = new Date(),
): Promise<WriteStatus> {
  const parsed = SocialSnapshotRequestSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestError('Snapshot inválido.', describeIssues(parsed.error));
  const s = parsed.data;
  if (!isWithinWindow(s.collectedAtUtc, now, cfg.maxEventAgeHours, cfg.maxFutureSkewSeconds)) {
    throw new BadRequestError('collectedAtUtc fora da janela aceita.');
  }
  if (s.collectionStatus === 'Success' && s.likeCount === undefined && s.commentCount === undefined) {
    throw new BadRequestError('Snapshot com sucesso precisa de likeCount ou commentCount.');
  }
  return repo.insertSocialSnapshot(s, who, cfg.socialMinIntervalMinutes);
}

/** HTTP para o status de escrita de um item único. */
export function httpStatusFor(status: WriteStatus): number {
  switch (status) {
    case 'Inserted':
      return 201;
    case 'Conflict':
      return 409;
    case 'Rejected':
      return 400;
    default:
      return 200; // Updated, Duplicate, Throttled, Ignored: idempotente, nada a reenviar
  }
}
