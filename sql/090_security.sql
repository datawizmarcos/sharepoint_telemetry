/* =============================================================================
   090_security.sql
   Usuários e permissões mínimas. Executar conectado como administrador
   Entra do Azure SQL Server.

   Variáveis sqlcmd (nenhum ID fica no script):
     ApiIdentityName     nome da Managed Identity da Function App
                         (normalmente o nome da própria Function App)
     ReportingPrincipal  usuário ou grupo Entra de leitura (Power BI),
                         opcional: passe none para pular

   Exemplo:
     sqlcmd -S <server>.database.windows.net -d <database> -G \
       -v ApiIdentityName="func-telemetria-dev" ReportingPrincipal="none" \
       -i 090_security.sql
   ========================================================================== */
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* Papéis */
IF DATABASE_PRINCIPAL_ID(N'telemetry_writer') IS NULL
    CREATE ROLE telemetry_writer AUTHORIZATION dbo;
IF DATABASE_PRINCIPAL_ID(N'telemetry_reader') IS NULL
    CREATE ROLE telemetry_reader AUTHORIZATION dbo;
GO

/* Escrita: somente EXECUTE nas procedures usadas pela API (sem acesso a tabelas). */
GRANT EXECUTE ON OBJECT::dbo.usp_InsertTelemetryEvent  TO telemetry_writer;
GRANT EXECUTE ON OBJECT::dbo.usp_UpsertReadingSession  TO telemetry_writer;
GRANT EXECUTE ON OBJECT::dbo.usp_UpsertPage            TO telemetry_writer;
GRANT EXECUTE ON OBJECT::dbo.usp_InsertSocialSnapshot  TO telemetry_writer;
GRANT EXECUTE ON OBJECT::dbo.usp_InsertSearchEvent     TO telemetry_writer;
GRANT EXECUTE ON OBJECT::dbo.usp_MergeUsers            TO telemetry_writer;
GRANT EXECUTE ON TYPE::dbo.UserSyncTableType           TO telemetry_writer;
GO

/* Leitura analítica: somente as views do schema reporting. */
GRANT SELECT ON SCHEMA::reporting TO telemetry_reader;
GO

/* Managed Identity da API */
DECLARE @api sysname = N'$(ApiIdentityName)';
IF @api NOT IN (N'', N'none') AND DATABASE_PRINCIPAL_ID(@api) IS NULL
    EXEC (N'CREATE USER ' + N'[' + @api + N'] FROM EXTERNAL PROVIDER;');
IF @api NOT IN (N'', N'none')
    EXEC (N'ALTER ROLE telemetry_writer ADD MEMBER [' + @api + N'];');
GO

/* Leitor de relatórios (opcional) */
DECLARE @rep sysname = N'$(ReportingPrincipal)';
IF @rep NOT IN (N'', N'none') AND DATABASE_PRINCIPAL_ID(@rep) IS NULL
    EXEC (N'CREATE USER [' + @rep + N'] FROM EXTERNAL PROVIDER;');
IF @rep NOT IN (N'', N'none')
    EXEC (N'ALTER ROLE telemetry_reader ADD MEMBER [' + @rep + N'];');
GO
