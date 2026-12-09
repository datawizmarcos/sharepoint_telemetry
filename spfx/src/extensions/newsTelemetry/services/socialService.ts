import { SPHttpClient } from '@microsoft/sp-http';
import type { Logger } from './logger';

export interface ISocialCounts {
  likeCount?: number;
  commentCount?: number;
  source: string;
  status: 'Success' | 'Unavailable' | 'Error';
}

/**
 * Curtidas e comentários lidos com a sessão do próprio usuário.
 * Estratégias em ordem, a primeira que responder vence:
 *  1. campos _LikeCount / _CommentCount do item em Site Pages;
 *  2. likedByInformation (curtidas) + Comments (comentários).
 * São endpoints usados pela própria interface do SharePoint e podem mudar:
 * o "source" gravado permite saber qual caminho funcionou.
 */
export class SocialService {
  public constructor(
    private readonly _spHttp: SPHttpClient,
    private readonly _log: Logger
  ) {}

  public async collect(webUrl: string, listId: string, itemId: number): Promise<ISocialCounts> {
    const base = `${webUrl}/_api/web/lists(guid'${listId}')/items(${itemId})`;
    try {
      const fields = await this._json<{ _LikeCount?: number | string | null; _CommentCount?: number | string | null }>(
        `${base}?$select=_LikeCount,_CommentCount`
      );
      const likes = toInt(fields?._LikeCount);
      const comments = toInt(fields?._CommentCount);
      if (likes !== undefined || comments !== undefined) {
        return { likeCount: likes ?? 0, commentCount: comments ?? 0, source: 'sp-item-fields', status: 'Success' };
      }
    } catch (err) {
      this._log.info('Campos sociais indisponíveis; tentando endpoints de curtidas/comentários', err);
    }

    try {
      const liked = await this._json<{ likeCount?: number }>(`${base}/likedByInformation?$select=likeCount`);
      const comments = await this._json<{ value?: unknown[] }>(`${base}/Comments?$select=id&$top=5000`);
      const likeCount = toInt(liked?.likeCount);
      const commentCount = Array.isArray(comments?.value) ? comments!.value!.length : undefined;
      if (likeCount === undefined && commentCount === undefined) {
        return { source: 'sp-likedby-comments', status: 'Unavailable' };
      }
      return { likeCount, commentCount, source: 'sp-likedby-comments', status: 'Success' };
    } catch (err) {
      this._log.warn('Falha ao coletar curtidas/comentários', err);
      return { source: 'sp-likedby-comments', status: 'Error' };
    }
  }

  private async _json<T>(url: string): Promise<T | undefined> {
    const res = await this._spHttp.get(url, SPHttpClient.configurations.v1, {
      headers: { Accept: 'application/json;odata=nometadata' }
    });
    if (!res.ok) {
      if (res.status === 404 || res.status === 400) return undefined;
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }
}

function toInt(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}
