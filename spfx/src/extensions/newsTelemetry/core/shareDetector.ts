/* eslint-disable @rushstack/no-new-null -- valores vindos do DOM e do SharePoint usam null */
export interface IShareAction {
  actionType: string;
  channel?: string;
}

export interface IElementLike {
  getAttribute(name: string): string | null;
  textContent: string | null;
  parentElement: IElementLike | null;
  tagName: string;
}

const SHARE_WORDS = /\b(share(?!d)|compartilhar|partilhar|compartir)/i;
const COPY_LINK = /(copy\s*link|copiar\s*(o\s*)?link|copiar\s*v[ií]nculo)/i;
const EMAIL = /(e-?mail|send\s*by\s*email|enviar\s*por\s*e-?mail)/i;
const TEAMS = /\bteams\b/i;
const VIVA = /(viva\s*engage|yammer)/i;

function describe(el: IElementLike): string {
  return [
    el.getAttribute('data-automation-id'),
    el.getAttribute('aria-label'),
    el.getAttribute('title'),
    el.getAttribute('name'),
    el.getAttribute('data-icon-name'),
    (el.textContent || '').slice(0, 80)
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Identifica, pelo elemento clicado, uma ação de compartilhamento do SharePoint.
 * Heurística por rótulos (pt-BR e en): pode precisar de ajuste se a
 * Microsoft mudar a interface. Um clique não garante o envio.
 */
export function detectShareAction(target: IElementLike | null, maxDepth: number = 5): IShareAction | undefined {
  let el = target;
  for (let depth = 0; el && depth < maxDepth; depth++, el = el.parentElement) {
    const tag = el.tagName.toUpperCase();
    const role = el.getAttribute('role') || '';
    const clickable = tag === 'BUTTON' || tag === 'A' || /button|menuitem/i.test(role);
    if (!clickable) continue;

    const label = describe(el);
    // Canais só contam dentro de um menu (menuitem) ou com palavra de compartilhar no rótulo,
    // para não confundir com links comuns para Teams ou e-mail.
    const shareContext = SHARE_WORDS.test(label) || /menuitem/i.test(role);
    if (COPY_LINK.test(label)) return { actionType: 'CopyLink', channel: 'Link' };
    if (shareContext && TEAMS.test(label)) return { actionType: 'ShareMenu', channel: 'Teams' };
    if (shareContext && VIVA.test(label)) return { actionType: 'ShareMenu', channel: 'VivaEngage' };
    if (shareContext && EMAIL.test(label)) return { actionType: 'ShareMenu', channel: 'Email' };
    if (SHARE_WORDS.test(label)) return { actionType: 'ShareButton' };
    return undefined;
  }
  return undefined;
}
