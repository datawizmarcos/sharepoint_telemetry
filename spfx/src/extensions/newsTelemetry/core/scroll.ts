export interface IScrollMetrics {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}

/** Percentual vertical já visto (0-100). Página sem rolagem conta como 100%. */
export function scrollPercent(m: IScrollMetrics): number {
  if (m.scrollHeight <= 0) return 0;
  if (m.scrollHeight <= m.clientHeight + 1) return 100;
  const seen = (m.scrollTop + m.clientHeight) / m.scrollHeight;
  return Math.max(0, Math.min(100, Math.round(seen * 100)));
}

/**
 * Páginas modernas rolam dentro de um contêiner, não da janela.
 * Procura o contêiner conhecido e cai para o documento.
 */
export function findScrollContainer(doc: Document): Element {
  const candidates = [
    '[data-automation-id="contentScrollRegion"]',
    '[data-is-scrollable="true"]'
  ];
  for (const sel of candidates) {
    const el = doc.querySelector(sel);
    if (el && el.scrollHeight > el.clientHeight + 1) return el;
  }
  return doc.scrollingElement || doc.documentElement;
}

export function metricsOf(el: Element): IScrollMetrics {
  return { scrollTop: el.scrollTop, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight };
}
