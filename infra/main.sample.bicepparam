// Copie para main.dev.bicepparam (fora do Git) e preencha.
using './main.bicep'

param namePrefix = 'telemetria'
param environment = 'dev'
param sharePointOrigin = 'https://<tenant>.sharepoint.com'
param authClientId = '<client-id do App Registration da API>'
param sqlAdminLogin = '<seu UPN ou grupo>'
param sqlAdminObjectId = '<object id do admin>'
param sqlAdminPrincipalType = 'User'
param sqlUseFreeLimit = true
param graphSyncEnabled = false
