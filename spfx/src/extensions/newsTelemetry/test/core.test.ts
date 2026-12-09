import { ActiveTimer } from '../core/activeTimer';
import { classifyDevice } from '../core/device';
import { newId, normalizeGuid } from '../core/ids';
import { scrollPercent } from '../core/scroll';
import { isSearchInput, searchTermFromUrl } from '../core/searchDetector';
import { detectShareAction, type IElementLike } from '../core/shareDetector';
import { sanitizeUrl } from '../core/url';
import { resolveConfig } from '../config';
import { upnFromClaims } from '../core/claims';

describe('ActiveTimer', () => {
  const visible = { visible: true, focused: true };

  it('conta tempo com aba visível, foco e interação recente', () => {
    const t = new ActiveTimer(30000, 0);
    for (let s = 1; s <= 10; s++) t.tick(s * 1000, visible);
    expect(t.activeMs).toBe(10000);
  });

  it('para de contar após o tempo de inatividade e volta com nova interação', () => {
    const t = new ActiveTimer(5000, 0);
    for (let s = 1; s <= 20; s++) t.tick(s * 1000, visible);
    expect(t.activeMs).toBe(5000);
    t.interaction(20000);
    for (let s = 21; s <= 22; s++) t.tick(s * 1000, visible);
    expect(t.activeMs).toBe(7000);
  });

  it('não conta aba oculta nem janela sem foco', () => {
    const t = new ActiveTimer(30000, 0);
    t.tick(1000, { visible: false, focused: true });
    t.tick(2000, { visible: true, focused: false });
    expect(t.activeMs).toBe(0);
  });

  it('ignora saltos grandes entre ticks (computador suspenso)', () => {
    const t = new ActiveTimer(600000, 0);
    t.tick(1000, visible);
    t.tick(301000, visible);
    expect(t.activeMs).toBe(1000);
  });
});

describe('classifyDevice', () => {
  const base = { maxTouchPoints: 0, screenWidth: 1920 };
  it('desktop', () => expect(classifyDevice({ ...base, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130' })).toBe('Desktop'));
  it('iPhone', () => expect(classifyDevice({ ...base, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' })).toBe('Mobile'));
  it('Android celular', () => expect(classifyDevice({ ...base, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36' })).toBe('Mobile'));
  it('Android tablet', () => expect(classifyDevice({ ...base, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X710) Safari/537.36' })).toBe('Tablet'));
  it('iPad com iPadOS (UA de Mac + toque)', () =>
    expect(classifyDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 5, screenWidth: 1024 })).toBe('Tablet'));
  it('Client Hints mobile', () => expect(classifyDevice({ ...base, userAgent: 'Mozilla/5.0', uaDataMobile: true })).toBe('Mobile'));
});

describe('scrollPercent', () => {
  it('calcula o percentual visto', () => expect(scrollPercent({ scrollTop: 500, clientHeight: 500, scrollHeight: 2000 })).toBe(50));
  it('fim da página = 100', () => expect(scrollPercent({ scrollTop: 1500, clientHeight: 500, scrollHeight: 2000 })).toBe(100));
  it('página sem rolagem = 100', () => expect(scrollPercent({ scrollTop: 0, clientHeight: 800, scrollHeight: 800 })).toBe(100));
});

describe('ids', () => {
  it('gera GUID v4', () => expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
  it('normaliza GUID do SharePoint', () =>
    expect(normalizeGuid('{A1B2C3D4-0000-4000-8000-000000000001}')).toBe('a1b2c3d4-0000-4000-8000-000000000001'));
  it('rejeita valor inválido', () => expect(normalizeGuid('abc')).toBeUndefined());
});

describe('sanitizeUrl', () => {
  it('remove query string e fragmento', () =>
    expect(sanitizeUrl('https://x.sharepoint.com/sites/a/SitePages/n.aspx?source=email&id=1#top')).toBe('https://x.sharepoint.com/sites/a/SitePages/n.aspx'));
  it('rejeita esquemas não http', () => expect(sanitizeUrl(['javascript', 'alert(1)'].join(':'))).toBeUndefined());
});

describe('searchTermFromUrl', () => {
  it('lê q da página de pesquisa do site', () =>
    expect(searchTermFromUrl('https://x.sharepoint.com/sites/a/_layouts/15/search.aspx/siteall?q=f%C3%A9rias%20coletivas')).toBe('férias coletivas'));
  it('ignora páginas que não são de pesquisa', () => expect(searchTermFromUrl('https://x.sharepoint.com/sites/a/SitePages/n.aspx?q=abc')).toBeUndefined());
  it('ignora termo de 1 caractere', () => expect(searchTermFromUrl('https://x.sharepoint.com/_layouts/15/search.aspx?q=a')).toBeUndefined());
});

describe('isSearchInput', () => {
  function input(attrs: Record<string, string>, inSearch: boolean = false): HTMLInputElement {
    const el = document.createElement('input');
    for (const k of Object.keys(attrs)) el.setAttribute(k, attrs[k]);
    if (inSearch) {
      const wrap = document.createElement('div');
      wrap.setAttribute('role', 'search');
      wrap.appendChild(el);
    }
    return el;
  }
  it('aceita type=search', () => expect(isSearchInput(input({ type: 'search' }))).toBe(true));
  it('aceita campo dentro de role=search', () => expect(isSearchInput(input({ type: 'text' }, true))).toBe(true));
  it('recusa campo comum', () => expect(isSearchInput(input({ type: 'text', 'aria-label': 'Nome' }))).toBe(false));
  it('recusa senha mesmo dentro de role=search', () => expect(isSearchInput(input({ type: 'password' }, true))).toBe(false));
});

describe('detectShareAction', () => {
  function el(tag: string, attrs: Record<string, string>, text: string = '', parent?: HTMLElement): HTMLElement {
    const e = document.createElement(tag);
    for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
    e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  const asLike = (e: HTMLElement): IElementLike => e as unknown as IElementLike;

  it('botão Compartilhar', () => expect(detectShareAction(asLike(el('button', { 'aria-label': 'Compartilhar' })))).toEqual({ actionType: 'ShareButton' }));
  it('copiar link', () => expect(detectShareAction(asLike(el('button', {}, 'Copiar link')))).toEqual({ actionType: 'CopyLink', channel: 'Link' }));
  it('item de menu Teams', () =>
    expect(detectShareAction(asLike(el('button', { role: 'menuitem' }, 'Teams')))).toEqual({ actionType: 'ShareMenu', channel: 'Teams' }));
  it('clique no ícone dentro do botão', () => {
    const btn = el('button', { 'data-automation-id': 'shareButton' });
    const icon = el('i', { 'data-icon-name': 'Share' }, '', btn);
    expect(detectShareAction(asLike(icon))?.actionType).toBe('ShareButton');
  });
  it('link comum para Teams não conta', () => expect(detectShareAction(asLike(el('a', { href: '#' }, 'Abrir no Teams')))).toBeUndefined());
  it('link "Shared Documents" não conta', () => expect(detectShareAction(asLike(el('a', { href: '#' }, 'Shared Documents')))).toBeUndefined());
  it('botão qualquer não conta', () => expect(detectShareAction(asLike(el('button', {}, 'Curtir')))).toBeUndefined());
});

describe('resolveConfig', () => {
  it('desliga sem apiBaseUrl/apiResource', () => expect(resolveConfig({})).toBeUndefined());
  it('recusa http fora de localhost', () => expect(resolveConfig({ apiBaseUrl: 'http://api.exemplo.com', apiResource: 'api://x' })).toBeUndefined());
  it('aplica padrões e limites', () => {
    const c = resolveConfig({ apiBaseUrl: 'https://f.azurewebsites.net/', apiResource: 'api://x', checkpointIntervalSeconds: 1 });
    expect(c?.apiBaseUrl).toBe('https://f.azurewebsites.net');
    expect(c?.checkpointIntervalSeconds).toBe(15);
    expect(c?.trackOnlyNews).toBe(true);
    expect(c?.collectUserAgent).toBe(false);
  });
});

describe('upnFromClaims', () => {
  it('extrai UPN do login de claims', () => expect(upnFromClaims('i:0#.f|membership|Fulano@Datawiz.com.br')).toBe('fulano@datawiz.com.br'));
});
