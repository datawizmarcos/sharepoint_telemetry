import { ActiveTimer } from '../core/activeTimer';
import type { CloseReason, DeviceType, ICheckpoint } from '../core/contracts';
import { PAYLOAD_VERSION } from '../core/contracts';
import { newId } from '../core/ids';
import { findScrollContainer, metricsOf, scrollPercent } from '../core/scroll';
import type { ITelemetryConfig } from '../config';

export type CheckpointSink = (c: ICheckpoint, keepalive: boolean) => void;

const TICK_MS = 1000;
const INTERACTION_EVENTS: string[] = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'pointerdown'];

/**
 * Sessão de leitura de UMA página. Mede tempo ativo e profundidade de scroll,
 * envia checkpoints periódicos e um checkpoint final ao encerrar.
 * Não guarda posição do mouse nem teclas: interações só atualizam o horário da última atividade.
 */
export class ReadingSession {
  public readonly sessionId: string = newId();
  private readonly _startedAt: number;
  private readonly _timer: ActiveTimer;
  private _maxScroll: number = 0;
  private _sequence: number = 0;
  private _lastSentSignature: string = '';
  private _lastCheckpointAt: number;
  private _ended: boolean = false;
  private _tickHandle: number | undefined;
  private readonly _onInteraction: () => void;
  private readonly _onScroll: (e: Event) => void;

  public constructor(
    private readonly _pageUniqueId: string,
    private readonly _deviceType: DeviceType,
    private readonly _cfg: ITelemetryConfig,
    private readonly _sink: CheckpointSink,
    private readonly _onTimeout: () => void,
    private readonly _now: () => number = Date.now
  ) {
    this._startedAt = this._now();
    this._lastCheckpointAt = this._startedAt;
    this._timer = new ActiveTimer(this._cfg.idleTimeoutSeconds * 1000, this._startedAt);

    this._onInteraction = () => this._timer.interaction(this._now());
    this._onScroll = (e: Event) => {
      this._timer.interaction(this._now());
      this._measureScroll(e.target);
    };
  }

  public start(): void {
    for (const evt of INTERACTION_EVENTS) {
      document.addEventListener(evt, this._onInteraction, { passive: true, capture: true });
    }
    document.addEventListener('scroll', this._onScroll, { passive: true, capture: true });
    this._measureScroll(undefined);
    this._tickHandle = window.setInterval(() => this._tick(), TICK_MS);
  }

  public get activeSeconds(): number {
    return Math.floor(this._timer.activeMs / 1000);
  }

  /** Envia checkpoint se houve mudança (ex.: aba ficou oculta). */
  public checkpoint(keepalive: boolean = false): void {
    if (this._ended) return;
    this._send(undefined, keepalive);
  }

  public end(reason: CloseReason, keepalive: boolean = false): void {
    if (this._ended) return;
    this._ended = true;
    this._accumulate(this._now());
    this._detach();
    this._send(reason, keepalive);
  }

  private _detach(): void {
    if (this._tickHandle !== undefined) window.clearInterval(this._tickHandle);
    this._tickHandle = undefined;
    for (const evt of INTERACTION_EVENTS) {
      document.removeEventListener(evt, this._onInteraction, { capture: true });
    }
    document.removeEventListener('scroll', this._onScroll, { capture: true });
  }

  private _accumulate(now: number): void {
    this._timer.tick(now, {
      visible: document.visibilityState === 'visible',
      focused: typeof document.hasFocus === 'function' ? document.hasFocus() : true
    });
  }

  private _tick(): void {
    if (this._ended) return;
    const now = this._now();
    this._accumulate(now);

    if (this._timer.isIdleFor(now, this._cfg.sessionTimeoutMinutes * 60 * 1000)) {
      this.end('Timeout');
      this._onTimeout();
      return;
    }
    if (now - this._lastCheckpointAt >= this._cfg.checkpointIntervalSeconds * 1000) {
      this._lastCheckpointAt = now;
      this._send(undefined, false);
    }
  }

  private _measureScroll(target: EventTarget | null | undefined): void {
    let el: Element | undefined;
    if (target && (target as Element).scrollHeight !== undefined && target !== document) {
      const t = target as Element;
      if (t.scrollHeight > t.clientHeight + 1) el = t;
    }
    const container = el ?? findScrollContainer(document);
    const pct = scrollPercent(metricsOf(container));
    if (pct > this._maxScroll) this._maxScroll = pct;
  }

  private _send(reason: CloseReason | undefined, keepalive: boolean): void {
    const active = this.activeSeconds;
    // Permanência mínima: sessões sem leitura real não viram checkpoint.
    if (active < this._cfg.minActiveSeconds) return;

    const signature = `${active}|${this._maxScroll}|${reason ?? ''}`;
    if (signature === this._lastSentSignature) return;
    this._lastSentSignature = signature;

    const now = this._now();
    const elapsed = Math.max(active, Math.floor((now - this._startedAt) / 1000));
    this._sequence++;
    this._sink(
      {
        payloadVersion: PAYLOAD_VERSION,
        sessionId: this.sessionId,
        sequence: this._sequence,
        pageUniqueId: this._pageUniqueId,
        startedAtUtc: new Date(this._startedAt).toISOString(),
        lastActivityAtUtc: new Date(Math.max(this._startedAt, this._timer.lastInteractionAt)).toISOString(),
        endedAtUtc: reason ? new Date(now).toISOString() : undefined,
        elapsedSeconds: elapsed,
        activeSeconds: active,
        maxScrollPercent: this._maxScroll,
        deviceType: this._deviceType,
        closeReason: reason
      },
      keepalive
    );
  }
}
