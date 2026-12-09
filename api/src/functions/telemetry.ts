import { app } from '@azure/functions';
import { getIngestionConfig } from '../config';
import * as repo from '../data/repository';
import { authenticated } from '../http/pipeline';
import { httpStatusFor, ingestCheckpoint, ingestEvents, ingestSocialSnapshot } from '../services/ingestion';

/*
 * Endpoints de ingestão. authLevel "anonymous" porque a autenticação é o
 * token Entra validado em authenticated(); CORS é configurado na plataforma
 * (Host.CORS em DEV, siteConfig.cors na Function App).
 */

app.http('telemetry-events', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'telemetry/events',
  handler: authenticated(async (body, who) => {
    const results = await ingestEvents(body, who, repo, getIngestionConfig());
    const rejected = results.filter((r) => r.status === 'Rejected').length;
    return {
      // 207-like: 200 com o resultado por evento; 400 se todos foram rejeitados.
      status: rejected === results.length ? 400 : 200,
      jsonBody: { results },
    };
  }),
});

app.http('telemetry-session-checkpoint', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'telemetry/sessions/checkpoint',
  handler: authenticated(async (body, who) => {
    const status = await ingestCheckpoint(body, who, repo, getIngestionConfig());
    return { status: httpStatusFor(status), jsonBody: { status } };
  }),
});

app.http('telemetry-social-snapshot', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'telemetry/social-snapshot',
  handler: authenticated(async (body, who) => {
    const status = await ingestSocialSnapshot(body, who, repo, getIngestionConfig());
    return { status: httpStatusFor(status), jsonBody: { status } };
  }),
});
