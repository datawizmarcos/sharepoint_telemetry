# API de Telemetria (Azure Functions v4, Node.js 22, TypeScript)

Recebe os eventos do SPFx, valida o token do Entra ID e grava no Azure SQL por procedures, usando Managed Identity.

## Endpoints

| Método | Rota | Corpo | Resposta |
|---|---|---|---|
| POST | `/api/telemetry/events` | `{ payloadVersion: 1, events: [...] }` (1 a 20 eventos `PageView`, `Share`, `Search`) | 200 com status por evento; 400 se todos forem rejeitados |
| POST | `/api/telemetry/sessions/checkpoint` | checkpoint da sessão de leitura | 201 criada, 200 atualizada, 409 sessão de outro usuário |
| POST | `/api/telemetry/social-snapshot` | curtidas e comentários da página | 201 gravado, 200 duplicado ou sem mudança |
| GET | `/api/health` | | 200, anônimo, não acessa o banco |
| timer | `sync-users` | | Graph `/users` para `dbo.Users`, agenda em `GRAPH_SYNC_SCHEDULE` |

O contrato completo dos payloads está em [`src/contracts/schemas.ts`](src/contracts/schemas.ts).

## Segurança

- Todo POST exige `Authorization: Bearer <token>` emitido para esta API (token v2).
- São validados: assinatura (JWKS do tenant), emissor `https://login.microsoftonline.com/<tenant>/v2.0`, audiência (`<client-id>` ou `api://<client-id>`), validade, tenant em `ALLOWED_TENANT_IDS`, escopo `Telemetry.Write` e a claim `oid`.
- Usuário e tenant vêm **só do token**. Qualquer `userObjectId` enviado no corpo é ignorado.
- Corpo limitado a 32 KB, `Content-Type: application/json`, datas aceitas entre 72 h no passado e 5 min no futuro.
- Erros 500 não expõem detalhes; o `invocationId` permite achar o erro no Application Insights.
- O banco é acessado com Managed Identity (`azure-active-directory-default`). A identidade só tem `EXECUTE` nas procedures.

## Rodar localmente

Pré-requisitos: Node.js 22, [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local), Azure CLI logado (`az login`) com uma conta que tenha acesso ao banco DEV.

```bash
cd api
npm install
cp local.settings.sample.json local.settings.json   # preencha os valores; o arquivo real não vai para o Git
npm test
npm start                                            # func start em http://localhost:7071
```

Para testar com um token real do tenant DEV:

```bash
TOKEN=$(az account get-access-token --scope "api://<client-id>/Telemetry.Write" --query accessToken -o tsv)
curl -s http://localhost:7071/api/telemetry/events \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d @samples/pageview.json   # ajuste occurredAtUtc para a hora atual (janela de 72 h)
```

> O Azure CLI só consegue esse token se o app `Microsoft Azure CLI` (`04b07795-8ddb-461a-bbee-02f9e1bf7b46`) estiver autorizado no escopo, em **Expose an API > Add a client application**. Faça isso só no App Registration DEV.

## Configuração

Veja `local.settings.sample.json`. Em Azure, os mesmos nomes viram App Settings da Function App.

| Variável | Uso |
|---|---|
| `AUTH_TENANT_ID`, `AUTH_CLIENT_ID`, `AUTH_AUDIENCE` | Identificação da API no Entra |
| `AUTH_REQUIRED_SCOPE` | Padrão `Telemetry.Write` |
| `ALLOWED_TENANT_IDS` | Tenants aceitos (padrão: `AUTH_TENANT_ID`) |
| `SQL_SERVER`, `SQL_DATABASE` | Banco; sem usuário nem senha |
| `SQL_MANAGED_IDENTITY_CLIENT_ID` | Só se usar user-assigned managed identity |
| `GRAPH_SYNC_ENABLED`, `GRAPH_SYNC_SCHEDULE` | Liga e agenda a sincronização de usuários |
| `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET` | **Só em DEV local.** Em Azure ficam vazios e a Managed Identity é usada |
| `SOCIAL_MIN_INTERVAL_MINUTES`, `MAX_EVENT_AGE_HOURS` | Regras de ingestão |

## Testes

- `npm test`: 22 testes unitários (validação de token com chaves geradas no teste, contratos, regras de ingestão).
- O repositório SQL foi testado contra SQL Server 2022 local com um usuário restrito ao papel `telemetry_writer`: inserção, duplicado, checkpoint com sequência, conflito de usuário, snapshot repetido e merge de usuários por TVP.
