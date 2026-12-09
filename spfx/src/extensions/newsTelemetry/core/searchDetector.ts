/* eslint-disable @rushstack/no-new-null -- valores vindos do DOM e do SharePoint usam null */
const SEARCH_PAGE = /\/(_layouts\/15\/search\.aspx|search\.aspx|_layouts\/15\/osssearchresults\.aspx)/i;
const TERM_PARAMS = ['q', 'k', 'query', 'searchTerm'];

/** Termo de pesquisa a partir da URL de uma página de resultados do SharePoint. */
export function searchTermFromUrl(href: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (!SEARCH_PAGE.test(url.pathname)) return undefined;
  for (const p of TERM_PARAMS) {
    const v = url.searchParams.get(p);
    if (v && v.trim()) return normalizeTerm(v);
  }
  // Formato /search.aspx/siteall?q=... já coberto; formato com hash (#k=termo):
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const k = hash.get('k') || hash.get('q');
  return k ? normalizeTerm(k) : undefined;
}

export function normalizeTerm(raw: string): string | undefined {
  const t = raw.replace(/\s+/g, ' ').trim().slice(0, 255);
  return t.length >= 2 ? t : undefined;
}

export interface IInputLike {
  tagName: string;
  type?: string;
  value?: string;
  getAttribute(name: string): string | null;
  closest?(selector: string): unknown;
}

/**
 * Considera "caixa de pesquisa" apenas campos explicitamente de busca:
 * type=search, role=searchbox/combobox dentro de role=search, ou ids/rótulos de busca.
 * Nada digitado em outros campos é lido (LGPD).
 */
export function isSearchInput(el: IInputLike | null): boolean {
  if (!el || el.tagName.toUpperCase() !== 'INPUT') return false;
  const type = (el.type || el.getAttribute('type') || '').toLowerCase();
  if (type === 'password' || type === 'email' || type === 'hidden') return false;
  if (type === 'search') return true;
  const role = (el.getAttribute('role') || '').toLowerCase();
  const label = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('id') || ''}`;
  const inSearchRegion = typeof el.closest === 'function' && !!el.closest('[role="search"], form[role="search"], #sbcId, [data-automation-id*="search" i]');
  if (inSearchRegion && (role === 'searchbox' || role === 'combobox' || type === 'text' || type === '')) return true;
  return /\b(search|pesquis|buscar|procurar)/i.test(label);
}
