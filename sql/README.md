# Scripts SQL: Telemetria de notícias SharePoint

Scripts reexecutáveis para Azure SQL Database. Rode na ordem abaixo, conectado com uma conta administradora Entra do servidor.

| Ordem | Arquivo | Conteúdo |
|---|---|---|
| 1 | `001_schemas.sql` | Schema `reporting` |
| 2 | `010_tables.sql` | Tabelas `dbo.*` e o tipo `dbo.UserSyncTableType` |
| 3 | `020_procedures.sql` | Procedures chamadas pela API (dedupe, upsert de sessão, retenção) |
| 4 | `030_views_reporting.sql` | Views `reporting.vw_*`, base dos 15 indicadores |
| 5 | `090_security.sql` | Papéis `telemetry_writer` / `telemetry_reader` e usuário da Managed Identity |

```bash
SERVER=<server>.database.windows.net
DB=<database>
for f in 001_schemas.sql 010_tables.sql 020_procedures.sql 030_views_reporting.sql; do
  sqlcmd -S "$SERVER" -d "$DB" -G -I -b -i "$f"
done
sqlcmd -S "$SERVER" -d "$DB" -G -I -b \
  -v ApiIdentityName="<nome-da-function-app>" ReportingPrincipal="none" \
  -i 090_security.sql
```

## Modelo

| Tabela | Grão | Chave de deduplicação |
|---|---|---|
| `dbo.TelemetryEvents` | 1 evento `PageView` ou `Share` | `EventId` (único) |
| `dbo.ReadingSessions` | 1 sessão de leitura, atualizada a cada checkpoint | `SessionId`; valores só crescem; `Sequence` conta checkpoints |
| `dbo.SocialSnapshots` | 1 leitura de curtidas/comentários | `SnapshotId`; mesmo valor em menos de 60 min é ignorado |
| `dbo.SearchEvents` | 1 pesquisa | `SearchId` |
| `dbo.Pages` | 1 página | `PageUniqueId` |
| `dbo.Users` | 1 usuário (Object ID do Entra, com UPN) | `UserObjectId` |

Todas as procedures devolvem uma linha com `Status`: `Inserted`, `Updated`, `Duplicate`, `Throttled`, `Conflict` ou `Ignored`. `Conflict` indica tentativa de alterar a sessão de outro usuário ou de outra página.

O autor da notícia chega do SPFx como UPN (`AuthorUpn`) e é ligado a `dbo.Users` pelo `UserPrincipalName` sincronizado do Graph, em `reporting.vw_News`.

`010_tables.sql` também evolui bancos criados antes: adiciona colunas que faltam e recria o tipo `dbo.UserSyncTableType` quando ele está desatualizado.

## Segurança

- A API (Managed Identity) só tem `EXECUTE` nas procedures. Ela não lê nem altera tabelas diretamente.
- Leitores de relatório só têm `SELECT` no schema `reporting`.
- Nenhum ID de tenant, client ID ou senha fica nos scripts: o nome da identidade entra por variável do `sqlcmd`.

## Regras a validar com o cliente

- **Leitura concluída**: `MaxScrollPercent >= 90` e `ActiveSeconds >= 20` (coluna calculada em `dbo.ReadingSessions`).
- **Sessão válida** para tempo médio: `ActiveSeconds >= 3` (`reporting.vw_ReadingSessions`).
- **Colaborador ativo** (denominador do % de ativos): conta habilitada e sincronizada (`reporting.vw_Users`). Ajustar se houver filtro por `EmployeeType`.
- **Fuso** dos relatórios: Brasília (`E. South America Standard Time`).
- **Retenção**: `dbo.usp_PurgeTelemetry @RetentionMonths = N`, ainda sem agendamento.

## Testado

Executado duas vezes seguidas (reexecução sem erro) em SQL Server 2022 e com um teste de fumaça das procedures e views usando usuários restritos aos papéis `telemetry_writer` e `telemetry_reader`. A criação do usuário `FROM EXTERNAL PROVIDER` só funciona no Azure SQL e precisa ser validada no ambiente DEV.
