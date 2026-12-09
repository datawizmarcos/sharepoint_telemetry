export interface IActivitySignals {
  visible: boolean;
  focused: boolean;
}

/**
 * Acumulador de tempo ativo. Lógica pura, relógio injetado (testável).
 * Conta tempo só com aba visível, janela com foco e interação recente.
 * Saltos grandes entre ticks (computador suspenso, aba congelada) não contam.
 */
export class ActiveTimer {
  private _activeMs: number = 0;
  private _lastTickAt: number;
  private _lastInteractionAt: number;

  public constructor(
    private readonly _idleTimeoutMs: number,
    now: number,
    private readonly _maxTickGapMs: number = 5000
  ) {
    this._lastTickAt = now;
    this._lastInteractionAt = now;
  }

  public get activeMs(): number {
    return this._activeMs;
  }

  public get lastInteractionAt(): number {
    return this._lastInteractionAt;
  }

  public interaction(now: number): void {
    this._lastInteractionAt = now;
  }

  public tick(now: number, s: IActivitySignals): void {
    const delta = now - this._lastTickAt;
    this._lastTickAt = now;
    if (delta <= 0 || delta > this._maxTickGapMs) return;
    if (!s.visible || !s.focused) return;
    // Conta só a parte do intervalo que ainda está dentro da janela de inatividade.
    const idleDeadline = this._lastInteractionAt + this._idleTimeoutMs;
    const countedUntil = Math.min(now, idleDeadline);
    const countedFrom = now - delta;
    if (countedUntil > countedFrom) this._activeMs += countedUntil - countedFrom;
  }

  public isIdleFor(now: number, ms: number): boolean {
    return now - this._lastInteractionAt >= ms;
  }
}
