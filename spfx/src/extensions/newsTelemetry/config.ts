/**
 * Propriedades da extensão (ClientSideComponentProperties).
 * Definidas na ativação no site, nunca no código. Nenhuma é secreta.
 */
export interface INewsTelemetryApplicationCustomizerProperties {
  /** URL base da API, ex.: https://func-telemetria-dev.azurewebsites.net */
  apiBaseUrl?: string;
  /** Recurso Entra da API, ex.: api://<client-id> */
  apiResource?: string;
  trackOnlyNews?: boolean;
  checkpointIntervalSeconds?: number;
  idleTimeoutSeconds?: number;
  sessionTimeoutMinutes?: number;
  minActiveSeconds?: number;
  collectSearch?: boolean;
  collectShare?: boolean;
  collectSocial?: boolean;
  socialMinIntervalMinutes?: number;
  collectUserAgent?: boolean;
  debug?: boolean;
}

export interface ITelemetryConfig {
  apiBaseUrl: string;
  apiResource: string;
  trackOnlyNews: boolean;
  checkpointIntervalSeconds: number;
  idleTimeoutSeconds: number;
  sessionTimeoutMinutes: number;
  minActiveSeconds: number;
  collectSearch: boolean;
  collectShare: boolean;
  collectSocial: boolean;
  socialMinIntervalMinutes: number;
  collectUserAgent: boolean;
  debug: boolean;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

/** Retorna undefined quando a configuração mínima (API) não foi informada. */
export function resolveConfig(p: INewsTelemetryApplicationCustomizerProperties | undefined): ITelemetryConfig | undefined {
  const props = p ?? {};
  const apiBaseUrl = (props.apiBaseUrl ?? '').trim().replace(/\/+$/, '');
  const apiResource = (props.apiResource ?? '').trim();
  if (!/^https:\/\/|^http:\/\/localhost(:\d+)?$/i.test(apiBaseUrl) || !apiResource) {
    return undefined;
  }
  return {
    apiBaseUrl,
    apiResource,
    trackOnlyNews: bool(props.trackOnlyNews, true),
    checkpointIntervalSeconds: clamp(props.checkpointIntervalSeconds, 15, 300, 45),
    idleTimeoutSeconds: clamp(props.idleTimeoutSeconds, 10, 600, 30),
    sessionTimeoutMinutes: clamp(props.sessionTimeoutMinutes, 5, 240, 30),
    minActiveSeconds: clamp(props.minActiveSeconds, 0, 60, 3),
    collectSearch: bool(props.collectSearch, true),
    collectShare: bool(props.collectShare, true),
    collectSocial: bool(props.collectSocial, true),
    socialMinIntervalMinutes: clamp(props.socialMinIntervalMinutes, 5, 1440, 60),
    collectUserAgent: bool(props.collectUserAgent, false),
    debug: bool(props.debug, false)
  };
}
