// =============================================================================
// Infraestrutura da API de telemetria (DEV ou produção econômica)
// - Function App Flex Consumption (Node.js 22), identidade gerenciada do sistema
// - Storage da Function acessado por identidade (sem chaves em app settings)
// - Application Insights + Log Analytics
// - Azure SQL com autenticação somente Entra ID, banco serverless
// Nenhum segredo é criado ou armazenado aqui.
// =============================================================================

targetScope = 'resourceGroup'

@description('Região dos recursos.')
param location string = resourceGroup().location

@description('Prefixo curto dos nomes (letras minúsculas e números).')
@maxLength(12)
param namePrefix string = 'telemetria'

@description('Ambiente: dev, hml ou prd.')
@allowed([ 'dev', 'hml', 'prd' ])
param environment string = 'dev'

@description('Origem do SharePoint que chama a API (CORS), ex.: https://contoso.sharepoint.com')
param sharePointOrigin string

@description('Tenant ID do App Registration da API.')
param authTenantId string = tenant().tenantId

@description('Client ID do App Registration da API.')
param authClientId string

@description('Tenants aceitos nos tokens, separados por vírgula. Vazio = authTenantId.')
param allowedTenantIds string = ''

@description('Login (UPN ou nome do grupo) do administrador Entra do SQL Server.')
param sqlAdminLogin string

@description('Object ID do usuário ou grupo administrador Entra do SQL Server.')
param sqlAdminObjectId string

@description('Tipo do administrador do SQL.')
@allowed([ 'User', 'Group' ])
param sqlAdminPrincipalType string = 'User'

@description('Usa a oferta gratuita do Azure SQL (uma por assinatura).')
param sqlUseFreeLimit bool = true

@description('Liga a sincronização diária de usuários pelo Graph (exige app role User.Read.All na identidade).')
param graphSyncEnabled bool = false

@description('Retenção de logs no Log Analytics (dias).')
param logRetentionDays int = 30

var suffix = uniqueString(resourceGroup().id, namePrefix, environment)
var baseName = '${namePrefix}-${environment}'
var storageName = take(toLower(replace('st${namePrefix}${environment}${suffix}', '-', '')), 24)
var functionAppName = 'func-${baseName}-${take(suffix, 6)}'
var sqlServerName = 'sql-${baseName}-${take(suffix, 6)}'
var sqlDatabaseName = 'sqldb-${baseName}'
var deploymentContainer = 'app-package'
var tags = {
  project: 'telemetria-sharepoint'
  environment: environment
}

// ---------------------------------------------------------------- Monitoring
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-${baseName}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: logRetentionDays
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${baseName}'
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
    DisableLocalAuth: false
  }
}

// ---------------------------------------------------------------- Storage
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource packageContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: deploymentContainer
}

// ---------------------------------------------------------------- Function App
resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'asp-${baseName}'
  location: location
  tags: tags
  kind: 'functionapp'
  sku: {
    tier: 'FlexConsumption'
    name: 'FC1'
  }
  properties: {
    reserved: true
  }
}

resource functionApp 'Microsoft.Web/sites@2024-04-01' = {
  name: functionAppName
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deploymentContainer}'
          authentication: {
            type: 'SystemAssignedIdentity'
          }
        }
      }
      scaleAndConcurrency: {
        maximumInstanceCount: 40
        instanceMemoryMB: 2048
      }
      runtime: {
        name: 'node'
        version: '22'
      }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      cors: {
        allowedOrigins: [ sharePointOrigin ]
        supportCredentials: false
      }
      appSettings: [
        { name: 'AzureWebJobsStorage__accountName', value: storage.name }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
        { name: 'AUTH_TENANT_ID', value: authTenantId }
        { name: 'AUTH_CLIENT_ID', value: authClientId }
        { name: 'AUTH_AUDIENCE', value: 'api://${authClientId}' }
        { name: 'AUTH_REQUIRED_SCOPE', value: 'Telemetry.Write' }
        { name: 'ALLOWED_TENANT_IDS', value: empty(allowedTenantIds) ? authTenantId : allowedTenantIds }
        { name: 'SQL_SERVER', value: sqlServer.properties.fullyQualifiedDomainName }
        { name: 'SQL_DATABASE', value: sqlDatabaseName }
        { name: 'GRAPH_SYNC_ENABLED', value: string(graphSyncEnabled) }
        { name: 'GRAPH_SYNC_SCHEDULE', value: '0 0 5 * * *' }
        { name: 'GRAPH_TENANT_ID', value: authTenantId }
        { name: 'SOCIAL_MIN_INTERVAL_MINUTES', value: '60' }
        { name: 'MAX_EVENT_AGE_HOURS', value: '72' }
      ]
    }
  }
}

// Identidade da Function -> Storage (host, timers e pacote de deploy)
var storageRoles = [
  'b7e6dc6d-f1e8-4753-8033-0f276bb0955b' // Storage Blob Data Owner
  '974c5e8b-45b9-4653-ba55-5f855dd0fb88' // Storage Queue Data Contributor
  '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3' // Storage Table Data Contributor
]

resource storageRoleAssignments 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for roleId in storageRoles: {
  name: guid(storage.id, functionApp.id, roleId)
  scope: storage
  properties: {
    principalId: functionApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleId)
  }
}]

// ---------------------------------------------------------------- Azure SQL
resource sqlServer 'Microsoft.Sql/servers@2023-08-01' = {
  name: sqlServerName
  location: location
  tags: tags
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      login: sqlAdminLogin
      sid: sqlAdminObjectId
      tenantId: tenant().tenantId
      principalType: sqlAdminPrincipalType
    }
  }
}

// Permite serviços do Azure (a Function sem VNet). Para restringir, usar Private Endpoint.
resource sqlAllowAzure 'Microsoft.Sql/servers/firewallRules@2023-08-01' = {
  parent: sqlServer
  name: 'AllowAllWindowsAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

resource sqlDatabase 'Microsoft.Sql/servers/databases@2025-01-01' = {
  parent: sqlServer
  name: sqlDatabaseName
  location: location
  tags: tags
  sku: {
    name: 'GP_S_Gen5_2'
    tier: 'GeneralPurpose'
    family: 'Gen5'
    capacity: 2
  }
  properties: {
    autoPauseDelay: 60
    minCapacity: json('0.5')
    requestedBackupStorageRedundancy: 'Local'
    useFreeLimit: sqlUseFreeLimit
    freeLimitExhaustionBehavior: sqlUseFreeLimit ? 'AutoPause' : null
  }
}

// ---------------------------------------------------------------- Outputs
output functionAppName string = functionApp.name
output functionAppUrl string = 'https://${functionApp.properties.defaultHostName}'
output functionPrincipalId string = functionApp.identity.principalId
output sqlServerFqdn string = sqlServer.properties.fullyQualifiedDomainName
output sqlDatabaseName string = sqlDatabase.name
output appInsightsName string = appInsights.name
