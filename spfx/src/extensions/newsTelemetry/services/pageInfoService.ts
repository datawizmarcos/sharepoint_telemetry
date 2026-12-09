/* eslint-disable @rushstack/no-new-null -- valores vindos do DOM e do SharePoint usam null */
import { SPHttpClient, type SPHttpClientResponse } from '@microsoft/sp-http';
import type { IPageMetadataPayload } from '../core/contracts';
import type { Logger } from './logger';
import { upnFromClaims } from '../core/claims';

export interface IPageInfo {
  listId: string;
  itemId: number;
  uniqueId?: string;
  title?: string;
  fileRef?: string;
  isNews: boolean;
  metadata: IPageMetadataPayload;
}

interface IItemResponse {
  Id: number;
  Title?: string;
  PromotedState?: number;
  FirstPublishedDate?: string;
  Created?: string;
  Modified?: string;
  ContentTypeId?: string | { StringValue?: string };
  UniqueId?: string;
  FileRef?: string;
  BannerImageUrl?: { Url?: string } | string | null;
  Author?: { Title?: string; EMail?: string; Name?: string };
}

function iso(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}


/**
 * Uma chamada REST por navegação: identifica se a página é notícia
 * (PromotedState = 2) e lê os metadados. Resultado em cache por item.
 */
export class PageInfoService {
  private readonly _cache: Map<string, IPageInfo> = new Map<string, IPageInfo>();

  public constructor(
    private readonly _spHttp: SPHttpClient,
    private readonly _log: Logger
  ) {}

  public async get(webAbsoluteUrl: string, listId: string, itemId: number): Promise<IPageInfo | undefined> {
    const key = `${listId}:${itemId}`;
    const cached = this._cache.get(key);
    if (cached) return cached;

    const select = [
      'Id', 'Title', 'PromotedState', 'FirstPublishedDate', 'Created', 'Modified', 'ContentTypeId',
      'UniqueId', 'FileRef', 'BannerImageUrl', 'Author/Title', 'Author/EMail', 'Author/Name'
    ].join(',');
    const url = `${webAbsoluteUrl}/_api/web/lists(guid'${listId}')/items(${itemId})?$select=${select}&$expand=Author`;

    let res: SPHttpClientResponse;
    try {
      res = await this._spHttp.get(url, SPHttpClient.configurations.v1, {
        headers: { Accept: 'application/json;odata=nometadata' }
      });
    } catch (err) {
      this._log.warn('Falha ao ler metadados da página', err);
      return undefined;
    }
    if (!res.ok) {
      this._log.warn(`Metadados da página: HTTP ${res.status}`);
      return undefined;
    }

    const item = (await res.json()) as IItemResponse;
    const ct = typeof item.ContentTypeId === 'string' ? item.ContentTypeId : item.ContentTypeId?.StringValue;
    const banner = typeof item.BannerImageUrl === 'string' ? item.BannerImageUrl : item.BannerImageUrl?.Url;
    const info: IPageInfo = {
      listId,
      itemId,
      uniqueId: item.UniqueId,
      title: item.Title,
      fileRef: item.FileRef,
      isNews: item.PromotedState === 2,
      metadata: {
        promotedState: typeof item.PromotedState === 'number' ? item.PromotedState : undefined,
        firstPublishedAtUtc: iso(item.FirstPublishedDate),
        createdAtUtc: iso(item.Created),
        modifiedAtUtc: iso(item.Modified),
        contentTypeId: ct,
        authorName: item.Author?.Title,
        authorUpn: upnFromClaims(item.Author?.Name) ?? item.Author?.EMail?.toLowerCase(),
        bannerImageUrl: banner ? banner.split('?')[0].slice(0, 1000) : undefined
      }
    };
    this._cache.set(key, info);
    return info;
  }
}
