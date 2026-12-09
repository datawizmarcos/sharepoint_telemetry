import { BaseApplicationCustomizer } from '@microsoft/sp-application-base';
import { resolveConfig, type INewsTelemetryApplicationCustomizerProperties } from './config';
import { Logger } from './services/logger';
import { PageInfoService } from './services/pageInfoService';
import { SocialService } from './services/socialService';
import { TelemetryClient } from './services/telemetryClient';
import { TelemetryController } from './tracking/telemetryController';

export type { INewsTelemetryApplicationCustomizerProperties };

/**
 * Application Customizer de telemetria de notícias.
 * Roda em segundo plano em todas as páginas modernas do site onde foi ativado,
 * sem interface e sem bloquear a renderização.
 */
export default class NewsTelemetryApplicationCustomizer
  extends BaseApplicationCustomizer<INewsTelemetryApplicationCustomizerProperties> {

  private _controller: TelemetryController | undefined;

  public onInit(): Promise<void> {
    const cfg = resolveConfig(this.properties);
    const log = new Logger(cfg?.debug ?? false);
    if (!cfg) {
      log.warn('apiBaseUrl/apiResource não configurados: telemetria desligada.');
      return Promise.resolve();
    }

    // Tudo assíncrono e protegido: nenhuma falha pode afetar a página.
    this._start(cfg, log).catch((err) => log.warn('Falha ao iniciar telemetria', err));
    return Promise.resolve();
  }

  protected onDispose(): void {
    this._controller?.dispose();
    this._controller = undefined;
    super.onDispose();
  }

  private async _start(cfg: NonNullable<ReturnType<typeof resolveConfig>>, log: Logger): Promise<void> {
    const tokenProvider = await this.context.aadTokenProviderFactory.getTokenProvider();
    const client = new TelemetryClient(cfg, tokenProvider, log);
    client.warmUp().catch(() => undefined);

    const controller = new TelemetryController(
      cfg,
      client,
      new PageInfoService(this.context.spHttpClient, log),
      new SocialService(this.context.spHttpClient, log),
      log
    );
    controller.attachGlobalListeners();
    this._controller = controller;

    this.context.application.navigatedEvent.add(this, () => {
      controller.onNavigated(this.context.pageContext).catch((err) => log.warn('Falha na navegação', err));
    });
    // Garante a primeira página mesmo se o evento inicial já tiver ocorrido.
    await controller.onNavigated(this.context.pageContext);
  }
}
