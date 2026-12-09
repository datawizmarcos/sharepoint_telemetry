/* =============================================================================
   001_schemas.sql
   Telemetria de notícias SharePoint: schemas.
   Reexecutável.
   ========================================================================== */
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF SCHEMA_ID(N'reporting') IS NULL
    EXEC (N'CREATE SCHEMA reporting AUTHORIZATION dbo;');
GO
