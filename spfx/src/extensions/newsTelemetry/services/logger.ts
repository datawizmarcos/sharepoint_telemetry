import { Log } from '@microsoft/sp-core-library';

const SOURCE = 'NewsTelemetry';

/** Log silencioso por padrão; com debug=true escreve no console do navegador. */
export class Logger {
  public constructor(private readonly _debug: boolean) {}

  public info(message: string, data?: unknown): void {
    Log.verbose(SOURCE, message);
    if (this._debug) console.info(`[${SOURCE}] ${message}`, data ?? '');
  }

  public warn(message: string, err?: unknown): void {
    Log.warn(SOURCE, message);
    if (this._debug) console.warn(`[${SOURCE}] ${message}`, err ?? '');
  }
}
