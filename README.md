# Sharepoint SPFx Telemetry Plugin
SPFx plugin to acquire page visualization data from each user view

## what can be calculate with data?
- Daily, weekly, and monthly unique users
- Unique users by business unit and city
- Total views
- Average views per news article
- Views per page or news article
- Average reading time
- News articles published by period
- Percentage of active employees
- News articles published per user and author rankings
- Audience growth per news article after 24 hours, 48 hours, 7 days, and 30 days
- Number of likes
- Number of comments
- Number of shares per news article
- Mobile versus desktop access
- Most searched terms

## Estrutura

| Pasta | Conteúdo |
|---|---|
| [`sql/`](sql/README.md) | Scripts Azure SQL: tabelas, procedures, views `reporting.*`, segurança |
| [`api/`](api/README.md) | API de telemetria em Azure Functions v4 (Node.js 22 + TypeScript) |
| [`spfx/`](spfx/README.md) | SPFx 1.24.2 Application Customizer que coleta a telemetria |
| [`infra/`](infra/README.md) | Bicep: Function App Flex Consumption, Storage, App Insights, Azure SQL |

Fluxo: SPFx → token Entra (`Telemetry.Write`) → API → Managed Identity → Azure SQL → views `reporting.*` → Power BI ou SQL.

Nenhum tenant ID, client ID ou segredo fica no repositório. Os arquivos de configuração reais (`local.settings.json`, `config/serve.json`) estão no `.gitignore` e têm versões `*.sample.json`.
