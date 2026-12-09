/**
 * Contrato com a API (PayloadVersion 1), espelho de api/src/contracts/schemas.ts.
 * O navegador nunca envia userObjectId nem tenantId: a API usa o token.
 */
export const PAYLOAD_VERSION = 1;

export type DeviceType = 'Desktop' | 'Tablet' | 'Mobile';
export type CloseReason = 'Navigation' | 'Hidden' | 'Timeout' | 'Unload';

export interface IPageContextPayload {
  siteId: string;
  webId: string;
  pageUniqueId: string;
  pageItemId?: number;
  pageUrl: string;
  pageTitle?: string;
}

export interface IPageMetadataPayload {
  firstPublishedAtUtc?: string;
  createdAtUtc?: string;
  modifiedAtUtc?: string;
  promotedState?: number;
  contentTypeId?: string;
  authorUpn?: string;
  authorName?: string;
  bannerImageUrl?: string;
}

export interface IDevicePayload {
  deviceType: DeviceType;
  screenWidth?: number;
}

export interface IPageViewEvent {
  eventId: string;
  eventType: 'PageView';
  occurredAtUtc: string;
  sessionId?: string;
  page: IPageContextPayload;
  metadata?: IPageMetadataPayload;
  device: IDevicePayload;
  referrer?: string;
  previousPage?: string;
  userAgent?: string;
}

export interface IShareEvent {
  eventId: string;
  eventType: 'Share';
  occurredAtUtc: string;
  sessionId?: string;
  page: IPageContextPayload;
  device: IDevicePayload;
  actionType: string;
  channel?: string;
}

export interface ISearchEvent {
  eventId: string;
  eventType: 'Search';
  occurredAtUtc: string;
  sessionId?: string;
  searchTerm: string;
  sourcePage?: string;
  resultPage?: string;
}

export type TelemetryEvent = IPageViewEvent | IShareEvent | ISearchEvent;

export interface ICheckpoint {
  payloadVersion: number;
  sessionId: string;
  sequence: number;
  pageUniqueId: string;
  startedAtUtc: string;
  lastActivityAtUtc: string;
  endedAtUtc?: string;
  elapsedSeconds: number;
  activeSeconds: number;
  maxScrollPercent: number;
  deviceType?: DeviceType;
  closeReason?: CloseReason;
}

export interface ISocialSnapshot {
  payloadVersion: number;
  snapshotId: string;
  pageUniqueId: string;
  collectedAtUtc: string;
  likeCount?: number;
  commentCount?: number;
  source: string;
  collectionStatus: 'Success' | 'Unavailable' | 'Error';
}
