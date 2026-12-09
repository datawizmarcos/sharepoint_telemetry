import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { AuthError, extractBearer, validateAccessToken, type CallerIdentity } from '../auth/validateToken';
import { getIngestionConfig } from '../config';

export class BadRequestError extends Error {
  constructor(
    message: string,
    public readonly details?: string[],
  ) {
    super(message);
    this.name = 'BadRequestError';
  }
}

export type AuthenticatedHandler = (
  body: unknown,
  who: CallerIdentity,
  context: InvocationContext,
) => Promise<HttpResponseInit>;

const NO_STORE = { 'Cache-Control': 'no-store' };

async function readJsonBody(request: HttpRequest, maxBytes: number): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new BadRequestError('Payload acima do limite.');

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new BadRequestError('Content-Type deve ser application/json.');
  }

  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new BadRequestError('Payload acima do limite.');
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequestError('JSON inválido.');
  }
}

/**
 * Pipeline comum dos endpoints de ingestão:
 * token Entra -> limite e parse do corpo -> handler -> códigos HTTP.
 * Erros internos nunca expõem detalhes ao navegador.
 */
export function authenticated(handler: AuthenticatedHandler) {
  return async (request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> => {
    const cfg = getIngestionConfig();
    try {
      const token = extractBearer(request.headers.get('authorization'));
      const who = await validateAccessToken(token);
      const body = await readJsonBody(request, cfg.maxBodyBytes);
      const response = await handler(body, who, context);
      return { ...response, headers: { ...NO_STORE, ...(response.headers as Record<string, string>) } };
    } catch (err) {
      if (err instanceof AuthError) {
        context.warn(`Auth rejeitada: ${err.message}`);
        return { status: err.status, headers: NO_STORE, jsonBody: { error: err.status === 401 ? 'unauthorized' : 'forbidden' } };
      }
      if (err instanceof BadRequestError) {
        return { status: 400, headers: NO_STORE, jsonBody: { error: 'bad_request', message: err.message, details: err.details } };
      }
      context.error('Falha ao processar telemetria', err);
      return { status: 500, headers: NO_STORE, jsonBody: { error: 'internal_error', invocationId: context.invocationId } };
    }
  };
}
