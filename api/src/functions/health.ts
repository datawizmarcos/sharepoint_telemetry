import { app } from '@azure/functions';
import { version } from '../../package.json';

/** Health check anônimo: não toca no banco nem expõe configuração. */
app.http('health', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'health',
  handler: async () => ({
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
    jsonBody: { status: 'ok', version, timeUtc: new Date().toISOString() },
  }),
});
