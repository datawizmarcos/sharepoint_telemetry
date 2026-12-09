import type { PageContext } from '@microsoft/sp-page-context';
import type { DeviceType, IDevicePayload, IPageContextPayload } from '../core/contracts';
import { PAYLOAD_VERSION } from '../core/contracts';
import { classifyDevice, currentDeviceSignals } from '../core/device';
import { newId, normalizeGuid } from '../core/ids';
import { isSearchInput, normalizeTerm, searchTermFromUrl } from '../core/searchDetector';
import { detectShareAction, type IElementLike } from '../core/shareDetector';
import { sanitizeUrl } from '../core/url';
import type { ITelemetryConfig } from '../config';
import type { Logger } from '../services/logger';
import type { IPageInfo, PageInfoService } from '../services/pageInfoService';
import type { SocialService } from '../services/socialService';
import type { TelemetryClient } from '../services/telemetryClient';
import { ReadingSession } from './readingSession';

interface ICurrentPage {
  key: string;
  info: IPageInfo;
  page: IPageContextPayload;
  session?: ReadingSession;
}

const SOCIAL_STORAGE_PREFIX = 'newsTelemetry:social:';

/**
 * Orquestra a telemetria por navegação (inclusive navegação moderna sem recarregar):
 * encerra a sessão anterior, identifica a página, registra a visualização e abre a nova sessão.
 */
export class TelemetryController {
  private _current: ICurrentPage | undefined;
  private _navToken: number = 0;
  private _previousPageUrl: string | undefined;
  private _firstNavigation: boolean = true;
  private _lastSearch: { term: string; at: number } | undefined;
  private readonly _device: IDevicePayload;
  private readonly _listeners: Array<[EventTarget, string, EventListener, AddEventListenerOptions]> = [];

  public constructor(
    private readonly _cfg: ITelemetryConfig,
    private readonly _client: TelemetryClient,
    private readonly _pages: PageInfoService,
    private readonly _social: SocialService,
    private readonly _log: Logger
  ) {
    const signals = currentDeviceSignals();
    this._device = { deviceType: classifyDevice(signals), screenWidth: signals.screenWidth || undefined };
  }

  public get deviceType(): DeviceType {
    return this._device.deviceType;
  }

  public attachGlobalListeners(): void {
    this._listen(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this._current?.session?.checkpoint(true);
        this._client.flush(true).catch(() => undefined);
      }
    });
    // pagehide cobre fechamento da aba, recarga e saída do SharePoint.
    this._listen(window, 'pagehide', () => {
      this._current?.session?.end('Unload', true);
      this._client.flush(true).catch(() => undefined);
    });
    if (this._cfg.collectShare) {
      this._listen(document, 'click', (e: Event) => this._onClick(e), { capture: true, passive: true });
    }
    if (this._cfg.collectSearch) {
      this._listen(document, 'keydown', (e: Event) => this._onKeyDown(e as KeyboardEvent), { capture: true, passive: true });
    }
  }

  /** Chamado em cada navegação (inicial e parcial). */
  public async onNavigated(pageContext: PageContext): Promise<void> {
    const href = window.location.href;
    const navToken = ++this._navToken;

    if (this._cfg.collectSearch) this._captureSearchFromUrl(href);

    const listId = normalizeGuid(pageContext.list?.id?.toString());
    const itemId = pageContext.listItem?.id;
    const key = listId && itemId ? `${listId}:${itemId}` : `url:${sanitizeUrl(href)}`;

    // O SharePoint pode disparar navigatedEvent mais de uma vez para a mesma página.
    if (this._current?.key === key) return;

    this._endCurrent('Navigation');
    const referrer = this._firstNavigation ? sanitizeUrl(document.referrer) : undefined;
    const previousPage = this._previousPageUrl;
    this._firstNavigation = false;
    this._previousPageUrl = sanitizeUrl(href);

    if (!listId || !itemId) return; // não é página de Site Pages

    const webUrl = pageContext.web.absoluteUrl;
    const info = await this._pages.get(webUrl, listId, itemId);
    if (navToken !== this._navToken) return; // usuário já navegou para outra página
    if (!info) return;
    if (this._cfg.trackOnlyNews && !info.isNews) {
      this._log.info('Página não é notícia; sem registro.');
      return;
    }

    const pageUniqueId = normalizeGuid(info.uniqueId);
    const siteId = normalizeGuid(pageContext.site.id.toString());
    const webId = normalizeGuid(pageContext.web.id.toString());
    if (!pageUniqueId || !siteId || !webId) return;

    const page: IPageContextPayload = {
      siteId,
      webId,
      pageUniqueId,
      pageItemId: itemId,
      pageUrl: info.fileRef ?? new URL(href).pathname,
      pageTitle: info.title
    };

    const session = new ReadingSession(
      pageUniqueId,
      this._device.deviceType,
      this._cfg,
      (c, keepalive) => {
        this._client.sendCheckpoint(c, keepalive).catch(() => undefined);
      },
      () => this._restartAfterTimeout()
    );
    this._current = { key, info, page, session };

    this._client.enqueue({
      eventId: newId(),
      eventType: 'PageView',
      occurredAtUtc: new Date().toISOString(),
      sessionId: session.sessionId,
      page,
      metadata: info.metadata,
      device: this._device,
      referrer,
      previousPage,
      userAgent: this._cfg.collectUserAgent ? navigator.userAgent.slice(0, 512) : undefined
    });
    session.start();
    this._log.info(`Sessão iniciada para ${page.pageUrl}`);

    if (this._cfg.collectSocial) {
      window.setTimeout(() => this._collectSocial(webUrl, info, pageUniqueId, navToken), 5000);
    }
  }

  public dispose(): void {
    this._endCurrent('Unload', true);
    this._client.flush(true).catch(() => undefined);
    for (const [target, type, fn, opts] of this._listeners) target.removeEventListener(type, fn, opts);
    this._listeners.length = 0;
  }

  private _endCurrent(reason: 'Navigation' | 'Unload', keepalive: boolean = false): void {
    if (!this._current) return;
    this._current.session?.end(reason, keepalive);
    this._current = undefined;
  }

  /** Após inatividade longa, a próxima interação abre nova sessão na mesma página. */
  private _restartAfterTimeout(): void {
    const current = this._current;
    if (!current) return;
    current.session = undefined;
    const resume = (): void => {
      document.removeEventListener('pointerdown', resume, true);
      document.removeEventListener('keydown', resume, true);
      document.removeEventListener('scroll', resume, true);
      if (this._current !== current) return;
      const session = new ReadingSession(
        current.page.pageUniqueId,
        this._device.deviceType,
        this._cfg,
        (c, keepalive) => {
          this._client.sendCheckpoint(c, keepalive).catch(() => undefined);
        },
        () => this._restartAfterTimeout()
      );
      current.session = session;
      session.start();
    };
    document.addEventListener('pointerdown', resume, true);
    document.addEventListener('keydown', resume, true);
    document.addEventListener('scroll', resume, true);
  }

  private async _collectSocial(webUrl: string, info: IPageInfo, pageUniqueId: string, navToken: number): Promise<void> {
    if (navToken !== this._navToken) return;
    const storageKey = `${SOCIAL_STORAGE_PREFIX}${pageUniqueId}`;
    try {
      const last = Number(window.localStorage.getItem(storageKey) ?? '0');
      if (Date.now() - last < this._cfg.socialMinIntervalMinutes * 60 * 1000) return;
      window.localStorage.setItem(storageKey, String(Date.now()));
    } catch {
      // localStorage bloqueado: segue, a API também limita repetição.
    }
    const counts = await this._social.collect(webUrl, info.listId, info.itemId);
    await this._client.sendSocialSnapshot({
      payloadVersion: PAYLOAD_VERSION,
      snapshotId: newId(),
      pageUniqueId,
      collectedAtUtc: new Date().toISOString(),
      likeCount: counts.likeCount,
      commentCount: counts.commentCount,
      source: counts.source,
      collectionStatus: counts.status
    });
  }

  private _onClick(e: Event): void {
    const current = this._current;
    if (!current) return;
    const action = detectShareAction(e.target as unknown as IElementLike);
    if (!action) return;
    this._client.enqueue({
      eventId: newId(),
      eventType: 'Share',
      occurredAtUtc: new Date().toISOString(),
      sessionId: current.session?.sessionId,
      page: current.page,
      device: this._device,
      actionType: action.actionType,
      channel: action.channel
    });
  }

  private _onKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Enter') return;
    const input = e.target as HTMLInputElement | null;
    if (!isSearchInput(input)) return;
    const term = normalizeTerm(input?.value ?? '');
    if (term) this._recordSearch(term);
  }

  private _captureSearchFromUrl(href: string): void {
    const term = searchTermFromUrl(href);
    if (term) this._recordSearch(term, sanitizeUrl(href));
  }

  private _recordSearch(term: string, resultPage?: string): void {
    const now = Date.now();
    // Enter na caixa + abertura da página de resultados geram o mesmo termo: registra uma vez.
    if (this._lastSearch && this._lastSearch.term.toLowerCase() === term.toLowerCase() && now - this._lastSearch.at < 10000) return;
    this._lastSearch = { term, at: now };
    this._client.enqueue({
      eventId: newId(),
      eventType: 'Search',
      occurredAtUtc: new Date(now).toISOString(),
      sessionId: this._current?.session?.sessionId,
      searchTerm: term,
      sourcePage: this._previousPageUrl,
      resultPage
    });
  }

  private _listen(target: EventTarget, type: string, fn: EventListener, opts: AddEventListenerOptions = {}): void {
    target.addEventListener(type, fn, opts);
    this._listeners.push([target, type, fn, opts]);
  }
}
