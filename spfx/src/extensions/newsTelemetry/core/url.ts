/* eslint-disable @rushstack/no-new-null -- valores vindos do DOM e do SharePoint usam null */
/**
 * Minimização (LGPD): URLs são gravadas sem query string nem fragmento,
 * exceto quando o próprio chamador extrai algo controlado (termo de pesquisa).
 */
export function sanitizeUrl(raw: string | undefined | null, maxLength: number = 1000): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw, typeof location !== 'undefined' ? location.href : 'https://localhost');
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    return `${u.origin}${u.pathname}`.slice(0, maxLength);
  } catch {
    return undefined;
  }
}

/** Caminho relativo ao servidor, sem query (ex.: /sites/intranet/SitePages/x.aspx). */
export function serverRelativePath(raw: string): string {
  try {
    return new URL(raw, 'https://localhost').pathname;
  } catch {
    return raw.split(/[?#]/)[0];
  }
}
