/**
 * Regras de janela de tempo para datas informadas pelo navegador.
 * Datas no futuro (além da tolerância) ou antigas demais são rejeitadas,
 * evitando distorção dos indicadores por relógio errado ou reenvio tardio.
 */
export function isWithinWindow(
  isoDate: string,
  now: Date,
  maxAgeHours: number,
  maxFutureSkewSeconds: number,
): boolean {
  const t = Date.parse(isoDate);
  if (Number.isNaN(t)) return false;
  const nowMs = now.getTime();
  return t <= nowMs + maxFutureSkewSeconds * 1000 && t >= nowMs - maxAgeHours * 3600 * 1000;
}

export function toDate(isoDate: string | undefined): Date | undefined {
  return isoDate ? new Date(isoDate) : undefined;
}
