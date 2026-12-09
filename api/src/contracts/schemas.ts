import { z } from 'zod';

/**
 * Contrato dos payloads enviados pelo SPFx (PayloadVersion 1).
 * O navegador NUNCA envia userObjectId nem tenantId: ambos vêm do token.
 */

export const PAYLOAD_VERSION = 1;

const guid = z.guid().transform((v) => v.toLowerCase());
const isoDate = z.iso.datetime({ offset: true });
const shortText = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const DeviceTypeSchema = z.enum(['Desktop', 'Tablet', 'Mobile']);

export const PageContextSchema = z.object({
  siteId: guid,
  webId: guid,
  pageUniqueId: guid,
  pageItemId: z.number().int().positive().optional(),
  pageUrl: shortText(1000),
  pageTitle: optionalText(400),
});

export const PageMetadataSchema = z.object({
  firstPublishedAtUtc: isoDate.optional(),
  createdAtUtc: isoDate.optional(),
  modifiedAtUtc: isoDate.optional(),
  promotedState: z.number().int().min(0).max(2).optional(),
  contentTypeId: optionalText(512),
  authorObjectId: guid.optional(),
  authorUpn: z
    .string()
    .trim()
    .toLowerCase()
    .max(256)
    .regex(/^[^\s@]+@[^\s@]+$/)
    .optional(),
  authorName: optionalText(256),
  editorObjectId: guid.optional(),
  bannerImageUrl: optionalText(1000),
  commentsEnabled: z.boolean().optional(),
});

export const DeviceSchema = z.object({
  deviceType: DeviceTypeSchema,
  screenWidth: z.number().int().min(0).max(20000).optional(),
});

const baseEvent = {
  eventId: guid,
  occurredAtUtc: isoDate,
  sessionId: guid.optional(),
};

export const PageViewEventSchema = z.object({
  ...baseEvent,
  eventType: z.literal('PageView'),
  page: PageContextSchema,
  metadata: PageMetadataSchema.optional(),
  device: DeviceSchema,
  referrer: optionalText(1000),
  previousPage: optionalText(1000),
  userAgent: optionalText(512),
});

export const ShareEventSchema = z.object({
  ...baseEvent,
  eventType: z.literal('Share'),
  page: PageContextSchema,
  device: DeviceSchema,
  actionType: z.string().trim().min(1).max(40),
  channel: optionalText(40),
});

export const SearchEventSchema = z.object({
  ...baseEvent,
  eventType: z.literal('Search'),
  searchTerm: z.string().trim().min(1).max(255),
  sourcePage: optionalText(1000),
  resultPage: optionalText(1000),
});

export const TelemetryEventSchema = z.discriminatedUnion('eventType', [
  PageViewEventSchema,
  ShareEventSchema,
  SearchEventSchema,
]);

export const EventsRequestSchema = z.object({
  payloadVersion: z.literal(PAYLOAD_VERSION),
  events: z.array(z.unknown()).min(1).max(20),
});

export const CheckpointRequestSchema = z
  .object({
    payloadVersion: z.literal(PAYLOAD_VERSION),
    sessionId: guid,
    sequence: z.number().int().min(1).max(100000),
    pageUniqueId: guid,
    startedAtUtc: isoDate,
    lastActivityAtUtc: isoDate,
    endedAtUtc: isoDate.optional(),
    elapsedSeconds: z.number().int().min(0).max(86400),
    activeSeconds: z.number().int().min(0).max(86400),
    maxScrollPercent: z.number().int().min(0).max(100),
    deviceType: DeviceTypeSchema.optional(),
    closeReason: z.enum(['Navigation', 'Hidden', 'Timeout', 'Unload']).optional(),
  })
  .refine((c) => c.activeSeconds <= c.elapsedSeconds + 5, {
    message: 'activeSeconds não pode ser maior que elapsedSeconds.',
    path: ['activeSeconds'],
  })
  .refine((c) => Date.parse(c.lastActivityAtUtc) >= Date.parse(c.startedAtUtc), {
    message: 'lastActivityAtUtc anterior a startedAtUtc.',
    path: ['lastActivityAtUtc'],
  });

export const SocialSnapshotRequestSchema = z.object({
  payloadVersion: z.literal(PAYLOAD_VERSION),
  snapshotId: guid,
  pageUniqueId: guid,
  collectedAtUtc: isoDate,
  likeCount: z.number().int().min(0).max(10_000_000).optional(),
  commentCount: z.number().int().min(0).max(10_000_000).optional(),
  source: z.string().trim().min(1).max(100),
  collectionStatus: z.enum(['Success', 'Unavailable', 'Error']),
});

export type TelemetryEvent = z.infer<typeof TelemetryEventSchema>;
export type PageViewEvent = z.infer<typeof PageViewEventSchema>;
export type ShareEvent = z.infer<typeof ShareEventSchema>;
export type SearchEvent = z.infer<typeof SearchEventSchema>;
export type CheckpointRequest = z.infer<typeof CheckpointRequestSchema>;
export type SocialSnapshotRequest = z.infer<typeof SocialSnapshotRequestSchema>;

/** Status devolvidos pelas procedures (ver sql/020_procedures.sql) e pela validação. */
export type WriteStatus =
  | 'Inserted'
  | 'Updated'
  | 'Duplicate'
  | 'Throttled'
  | 'Conflict'
  | 'Ignored'
  | 'Rejected';

/** Formata erros de validação sem ecoar valores enviados. */
export function describeIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 10).map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`);
}
