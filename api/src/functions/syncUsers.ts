import { app, type InvocationContext, type Timer } from '@azure/functions';
import { getGraphConfig } from '../config';
import { mergeUsers } from '../data/repository';
import { graphCredential, listMemberUsers } from '../graph/graphUsers';

/**
 * Sincronização diária de atributos organizacionais (Graph -> dbo.Users).
 * Agenda configurável por GRAPH_SYNC_SCHEDULE (CRON de 6 campos, UTC).
 * Desligada por padrão: GRAPH_SYNC_ENABLED=true para ativar.
 */
app.timer('sync-users', {
  schedule: '%GRAPH_SYNC_SCHEDULE%',
  runOnStartup: false,
  handler: async (_timer: Timer, context: InvocationContext) => {
    const cfg = getGraphConfig();
    if (!cfg.enabled) {
      context.log('sync-users desligado (GRAPH_SYNC_ENABLED != true).');
      return;
    }

    const credential = graphCredential(cfg);
    let inserted = 0;
    let updated = 0;
    let pages = 0;
    for await (const batch of listMemberUsers(credential)) {
      if (!batch.length) continue;
      const r = await mergeUsers(cfg.tenantId, batch);
      inserted += r.inserted;
      updated += r.updated;
      pages++;
    }
    context.log(`sync-users concluído: ${pages} página(s), ${inserted} novos, ${updated} atualizados.`);
  },
});
