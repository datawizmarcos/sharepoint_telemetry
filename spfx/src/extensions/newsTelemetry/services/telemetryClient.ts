import type { AadTokenProvider } from '@microsoft/sp-http';
import { PAYLOAD_VERSION, type ICheckpoint, type ISocialSnapshot, type TelemetryEvent } from '../core/contracts';
import type { ITelemetryConfig } from '../config';
import type { Logger } from './logger';

const MAX_QUEUE = 50;
const MAX_BATCH = 20;
const REQUEST_TIMEOUT_MS = 10000;
const TOKEN_REFRESH_MS = 5 * 60 * 1000;

/**
 * Envio para a API. Regras:
 * - nunca bloqueia nem quebra a página: toda falha é engolida e registrada no log de debug;
 * - token obtido pelo AadTokenProvider do SPFx (mesmo mecanismo do AadHttpClient) e mantido
 *   em memória, para poder enviar com fetch keepalive no fechamento da aba;
 * - eventos são agrupados (até 20) e reenviados se a API estiver indisponível;
 * - 401/403 repetidos desligam o envio até o próximo carregamento da página.
 */
export class TelemetryClient {
  private _queue: TelemetryEvent[] = [];
  private _token: string | undefined;
  private _tokenAt: number = 0;
  private _flushTimer: number | undefined;
  private _authFailures: number = 0;
  private _disabled: boolean = false;

  public constructor(
    private readonly _cfg: ITelemetryConfig,
    private readonly _tokenProvider: AadTokenProvider,
    private readonly _log: Logger
  ) {}

  /** Garante um token em cache. Chamado no início e periodicamente. */
  public async warmUp(): Promise<void> {
    await this._getToken();
  }

  public enqueue(event: TelemetryEvent): void {
    if (this._disabled) return;
    this._queue.push(event);
    if (this._queue.length > MAX_QUEUE) this._queue.splice(0, this._queue.length - MAX_QUEUE);
    this._scheduleFlush(1500);
  }

  public async flush(keepalive: boolean = false): Promise<void> {
    if (this._flushTimer !== undefined) {
      window.clearTimeout(this._flushTimer);
      this._flushTimer = undefined;
    }
    while (this._queue.length && !this._disabled) {
      const batch = this._queue.slice(0, MAX_BATCH);
      const ok = await this._post('/api/telemetry/events', { payloadVersion: PAYLOAD_VERSION, events: batch }, keepalive);
      if (ok === 'retry') return; // mantém na fila para a próxima tentativa
      this._queue.splice(0, batch.length);
    }
  }

  public async sendCheckpoint(c: ICheckpoint, keepalive: boolean = false): Promise<void> {
    if (this._disabled) return;
    await this._post('/api/telemetry/sessions/checkpoint', c, keepalive);
  }

  public async sendSocialSnapshot(s: ISocialSnapshot): Promise<void> {
    if (this._disabled) return;
    await this._post('/api/telemetry/social-snapshot', s, false);
  }

  private _scheduleFlush(delayMs: number): void {
    if (this._flushTimer !== undefined) return;
    this._flushTimer = window.setTimeout(() => {
      this._flushTimer = undefined;
      this.flush().catch(() => undefined);
    }, delayMs);
  }

  private async _getToken(forceRefresh: boolean = false): Promise<string | undefined> {
    const fresh = this._token && Date.now() - this._tokenAt < TOKEN_REFRESH_MS;
    if (fresh && !forceRefresh) return this._token;
    try {
      this._token = await this._tokenProvider.getToken(this._cfg.apiResource, !forceRefresh);
      this._tokenAt = Date.now();
    } catch (err) {
      this._log.warn('Falha ao obter token para a API', err);
    }
    return this._token;
  }

  /** Resultado: 'ok' (gravado ou recusado de forma definitiva) ou 'retry'. */
  private async _post(path: string, body: unknown, keepalive: boolean): Promise<'ok' | 'retry'> {
    // No fechamento da aba não há tempo para buscar token: usa o que está em cache.
    const token = keepalive ? this._token : await this._getToken();
    if (!token) return 'retry';

    const controller = !keepalive && typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = controller ? window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : undefined;
    try {
      const res = await fetch(`${this._cfg.apiBaseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
        keepalive,
        credentials: 'omit',
        mode: 'cors',
        signal: controller?.signal
      });

      if (res.status === 401 || res.status === 403) {
        this._authFailures++;
        this._token = undefined;
        if (this._authFailures >= 3) {
          this._disabled = true;
          this._log.warn(`API recusou o token ${this._authFailures} vezes; telemetria desligada nesta página.`);
        }
        return this._authFailures >= 3 ? 'ok' : 'retry';
      }
      this._authFailures = 0;
      if (res.status >= 500 || res.status === 429) return 'retry';
      if (!res.ok) this._log.warn(`API respondeu ${res.status} em ${path}`);
      return 'ok';
    } catch (err) {
      if (!keepalive) this._log.warn(`Falha de rede em ${path}`, err);
      return 'retry';
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  }
}
