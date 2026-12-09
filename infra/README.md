# Infraestrutura (Bicep)

`main.bicep` cria num Resource Group:

| Recurso | Configuração |
|---|---|
| Function App | Flex Consumption, Node.js 22, identidade gerenciada do sistema, HTTPS e TLS 1.2, CORS só para o SharePoint |
| Storage | Sem chave compartilhada; a Function acessa por identidade (Blob, Queue e Table) |
| Application Insights + Log Analytics | Retenção de 30 dias |
| Azure SQL | Autenticação somente Entra ID, banco serverless GP 2 vCores com auto pause, oferta gratuita opcional |

Nenhum segredo é criado. Os App Settings da Function já saem preenchidos com os nomes que a API lê.

## Implantação (DEV)

Pré-requisitos: Azure CLI logado na assinatura DEV, Azure Functions Core Tools v4, `sqlcmd` (go-sqlcmd) e o App Registration DEV já criado.

```bash
cd infra
cp main.sample.bicepparam main.dev.bicepparam      # preencha; o arquivo não vai para o Git
az group create -n rg-telemetria-dev -l brazilsouth
az deployment group create -g rg-telemetria-dev -f main.bicep -p main.dev.bicepparam \
  --query properties.outputs
```

Guarde as saídas `functionAppName`, `functionAppUrl`, `functionPrincipalId`, `sqlServerFqdn` e `sqlDatabaseName`.

### 1. Banco

Libere seu IP no firewall do SQL Server e rode os scripts, passando o nome da Function como identidade da API:

```bash
az sql server firewall-rule create -g rg-telemetria-dev -s <sql-server> -n meu-ip \
  --start-ip-address <seu-ip> --end-ip-address <seu-ip>

cd ../sql
for f in 001_schemas.sql 010_tables.sql 020_procedures.sql 030_views_reporting.sql; do
  sqlcmd -S <sqlServerFqdn> -d <sqlDatabaseName> --authentication-method ActiveDirectoryDefault -I -b -i "$f"
done
sqlcmd -S <sqlServerFqdn> -d <sqlDatabaseName> --authentication-method ActiveDirectoryDefault -I -b \
  -v ApiIdentityName="<functionAppName>" ReportingPrincipal="none" -i 090_security.sql
```

### 2. Código da API

```bash
cd ../api
npm ci && npm run build
func azure functionapp publish <functionAppName>
curl https://<functionAppName>.azurewebsites.net/api/health
```

### 3. Sincronização de usuários (opcional)

A identidade da Function precisa do app role `User.Read.All` no Microsoft Graph. Rode com uma conta Global Admin ou Privileged Role Admin:

```bash
MI=<functionPrincipalId>
GRAPH_SP=$(az ad sp show --id 00000003-0000-0000-c000-000000000000 --query id -o tsv)
ROLE=$(az ad sp show --id 00000003-0000-0000-c000-000000000000 --query "appRoles[?value=='User.Read.All'].id" -o tsv)
az rest --method POST \
  --uri "https://graph.microsoft.com/v1.0/servicePrincipals/$MI/appRoleAssignments" \
  --body "{\"principalId\":\"$MI\",\"resourceId\":\"$GRAPH_SP\",\"appRoleId\":\"$ROLE\"}"

az functionapp config appsettings set -g rg-telemetria-dev -n <functionAppName> --settings GRAPH_SYNC_ENABLED=true
```

Assim a sincronização roda sem client secret.

### 4. SPFx

Use o `functionAppUrl` como `apiBaseUrl` na ativação da extensão (ver [`spfx/README.md`](../spfx/README.md)).

## Observações

- A regra `AllowAllWindowsAzureIps` libera o SQL para serviços do Azure, porque a Function Flex sem VNet não tem IP fixo. Para fechar mais, use VNet integration + Private Endpoint, fora do escopo atual.
- A oferta gratuita do Azure SQL vale para um banco por assinatura. Se já estiver em uso, faça o deploy com `sqlUseFreeLimit = false`.
- Validado no DEV (Brazil South): `az bicep build` compila com um aviso BCP334 inofensivo e o deploy cria tudo, com o SQL na oferta gratuita.
- Sem `local.settings.json`, o publish precisa do flag de linguagem: `func azure functionapp publish <functionAppName> --typescript`.
- O banco serverless pausa após 1 h sem uso; a primeira conexão falha com "not currently available" e funciona ao repetir após uns 20 a 60 s.
