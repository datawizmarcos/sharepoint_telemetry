import type { DeviceType } from './contracts';

export interface IDeviceSignals {
  userAgent: string;
  uaDataMobile?: boolean;
  maxTouchPoints: number;
  screenWidth: number;
}

/**
 * Classificação analítica aproximada (Desktop/Tablet/Mobile).
 * Ordem: Client Hints -> user agent -> iPadOS disfarçado de Mac -> largura da tela.
 */
export function classifyDevice(s: IDeviceSignals): DeviceType {
  const ua = s.userAgent || '';
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua)) return 'Tablet';
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return 'Tablet';
  if (/Macintosh/i.test(ua) && s.maxTouchPoints > 1) return 'Tablet';
  if (s.uaDataMobile === true) return 'Mobile';
  if (/iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|Mobile Safari|Opera Mini/i.test(ua)) return 'Mobile';
  if (/Teams\/.*Mobile|TeamsMobile/i.test(ua)) return 'Mobile';
  if (s.uaDataMobile === undefined && s.maxTouchPoints > 0 && s.screenWidth > 0 && s.screenWidth < 600) return 'Mobile';
  return 'Desktop';
}

export function currentDeviceSignals(): IDeviceSignals {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  return {
    userAgent: nav.userAgent,
    uaDataMobile: nav.userAgentData?.mobile,
    maxTouchPoints: nav.maxTouchPoints || 0,
    screenWidth: Math.round(window.screen?.width || window.innerWidth || 0)
  };
}
