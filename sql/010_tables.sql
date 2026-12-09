/* =============================================================================
   010_tables.sql
   Tabelas da telemetria. Reexecutável: cria apenas o que ainda não existe.

   Convenções:
   - Todas as datas em UTC, datetime2(3).
   - Usuário sempre identificado pelo Object ID do Entra ID (claim "oid" do token),
     nunca por nome ou e-mail nos eventos.
   - EventId / SessionId / SnapshotId / SearchId são gerados no navegador (GUID)
     e servem para deduplicação.
   ========================================================================== */
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------------------------------------------------------------------------
   dbo.Users: dimensão organizacional (preenchida pela sincronização do Graph;
   linha mínima criada no primeiro evento do usuário).
--------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.Users', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Users
    (
        UserObjectId          uniqueidentifier NOT NULL,
        TenantId              uniqueidentifier NOT NULL,
        DisplayName           nvarchar(256)    NULL,
        UserPrincipalName     nvarchar(256)    NULL,
        Department            nvarchar(256)    NULL,
        OfficeLocation        nvarchar(256)    NULL,
        City                  nvarchar(128)    NULL,
        CompanyName           nvarchar(256)    NULL,
        EmployeeType          nvarchar(64)     NULL,
        AccountEnabled        bit              NULL,
        FirstSeenAtUtc        datetime2(3)     NOT NULL CONSTRAINT DF_Users_FirstSeen DEFAULT (SYSUTCDATETIME()),
        LastSynchronizedAtUtc datetime2(3)     NULL,
        CONSTRAINT PK_Users PRIMARY KEY CLUSTERED (UserObjectId)
    );
END
GO

-- Evolução de esquema (bancos criados antes da coluna existir)
IF COL_LENGTH(N'dbo.Users', N'UserPrincipalName') IS NULL
    ALTER TABLE dbo.Users ADD UserPrincipalName nvarchar(256) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Users_Upn' AND object_id = OBJECT_ID(N'dbo.Users'))
    CREATE INDEX IX_Users_Upn ON dbo.Users (UserPrincipalName) WHERE UserPrincipalName IS NOT NULL;
GO

/* ---------------------------------------------------------------------------
   dbo.Pages: metadados das páginas/notícias (enviados pelo SPFx na
   navegação e, opcionalmente, por sincronização central).
--------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.Pages', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Pages
    (
        PageUniqueId          uniqueidentifier NOT NULL,
        TenantId              uniqueidentifier NOT NULL,
        SiteId                uniqueidentifier NOT NULL,
        WebId                 uniqueidentifier NOT NULL,
        PageItemId            int              NULL,
        Title                 nvarchar(400)    NULL,
        PageUrl               nvarchar(1000)   NULL,
        FirstPublishedAtUtc   datetime2(3)     NULL,
        CreatedAtUtc          datetime2(3)     NULL,
        ModifiedAtUtc         datetime2(3)     NULL,
        AuthorObjectId        uniqueidentifier NULL,
        AuthorName            nvarchar(256)    NULL,
        AuthorUpn             nvarchar(256)    NULL,   -- vindo do SPFx; ligado a Users por UPN
        EditorObjectId        uniqueidentifier NULL,
        PromotedState         tinyint          NULL,   -- 2 = notícia publicada
        ContentTypeId         varchar(512)     NULL,
        BannerImageUrl        nvarchar(1000)   NULL,
        CommentsEnabled       bit              NULL,
        IsActive              bit              NOT NULL CONSTRAINT DF_Pages_IsActive DEFAULT (1),
        FirstSeenAtUtc        datetime2(3)     NOT NULL CONSTRAINT DF_Pages_FirstSeen DEFAULT (SYSUTCDATETIME()),
        LastSynchronizedAtUtc datetime2(3)     NULL,
        CONSTRAINT PK_Pages PRIMARY KEY CLUSTERED (PageUniqueId)
    );

    CREATE INDEX IX_Pages_Published ON dbo.Pages (PromotedState, FirstPublishedAtUtc) INCLUDE (AuthorObjectId, SiteId);
END
GO

IF COL_LENGTH(N'dbo.Pages', N'AuthorUpn') IS NULL
    ALTER TABLE dbo.Pages ADD AuthorUpn nvarchar(256) NULL;
GO

/* ---------------------------------------------------------------------------
   dbo.TelemetryEvents: eventos pontuais (PageView, Share).
   EventId é a chave de deduplicação; EventKey é a chave clusterizada
   sequencial para inserção barata.
--------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.TelemetryEvents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TelemetryEvents
    (
        EventKey        bigint IDENTITY(1,1) NOT NULL,
        EventId         uniqueidentifier NOT NULL,
        EventType       varchar(40)      NOT NULL,
        OccurredAtUtc   datetime2(3)     NOT NULL,
        ReceivedAtUtc   datetime2(3)     NOT NULL CONSTRAINT DF_TelemetryEvents_Received DEFAULT (SYSUTCDATETIME()),
        TenantId        uniqueidentifier NOT NULL,
        SiteId          uniqueidentifier NOT NULL,
        WebId           uniqueidentifier NOT NULL,
        PageUniqueId    uniqueidentifier NULL,
        UserObjectId    uniqueidentifier NOT NULL,
        SessionId       uniqueidentifier NULL,
        DeviceType      varchar(10)      NULL,
        ScreenWidth     smallint         NULL,
        Referrer        nvarchar(1000)   NULL,
        PreviousPage    nvarchar(1000)   NULL,
        UserAgent       nvarchar(512)    NULL,
        ActionType      varchar(40)      NULL,   -- Share: ShareButton, CopyLink, SendByEmail...
        Channel         varchar(40)      NULL,   -- Share: Teams, Email, Link... quando identificável
        PayloadVersion  smallint         NOT NULL CONSTRAINT DF_TelemetryEvents_PayloadVersion DEFAULT (1),
        CONSTRAINT PK_TelemetryEvents PRIMARY KEY CLUSTERED (EventKey),
        CONSTRAINT UQ_TelemetryEvents_EventId UNIQUE NONCLUSTERED (EventId),
        CONSTRAINT CK_TelemetryEvents_EventType CHECK (EventType IN ('PageView', 'Share')),
        CONSTRAINT CK_TelemetryEvents_DeviceType CHECK (DeviceType IS NULL OR DeviceType IN ('Desktop', 'Tablet', 'Mobile'))
    );

    CREATE INDEX IX_TelemetryEvents_Type_Date ON dbo.TelemetryEvents (EventType, OccurredAtUtc)
        INCLUDE (UserObjectId, PageUniqueId, DeviceType);
    CREATE INDEX IX_TelemetryEvents_Page ON dbo.TelemetryEvents (PageUniqueId, EventType, OccurredAtUtc);
END
GO

/* ---------------------------------------------------------------------------
   dbo.ReadingSessions: uma linha por sessão de leitura, consolidada a cada
   checkpoint (upsert idempotente, valores só crescem).
--------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.ReadingSessions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ReadingSessions
    (
        SessionId          uniqueidentifier NOT NULL,
        TenantId           uniqueidentifier NOT NULL,
        PageUniqueId       uniqueidentifier NOT NULL,
        UserObjectId       uniqueidentifier NOT NULL,
        StartedAtUtc       datetime2(3)     NOT NULL,
        LastActivityAtUtc  datetime2(3)     NOT NULL,
        EndedAtUtc         datetime2(3)     NULL,
        ElapsedSeconds     int              NOT NULL CONSTRAINT DF_ReadingSessions_Elapsed DEFAULT (0),
        ActiveSeconds      int              NOT NULL CONSTRAINT DF_ReadingSessions_Active  DEFAULT (0),
        MaxScrollPercent   tinyint          NOT NULL CONSTRAINT DF_ReadingSessions_Scroll  DEFAULT (0),
        DeviceType         varchar(10)      NULL,
        CheckpointCount    int              NOT NULL CONSTRAINT DF_ReadingSessions_Checkpoints DEFAULT (0),
        LastSequence       int              NOT NULL CONSTRAINT DF_ReadingSessions_LastSeq DEFAULT (0),
        CloseReason        varchar(20)      NULL,
        -- Regra inicial de leitura concluída (validar com o cliente):
        -- 90% de scroll e pelo menos 20 segundos ativos.
        CompletedReading AS (CONVERT(bit, CASE WHEN MaxScrollPercent >= 90 AND ActiveSeconds >= 20 THEN 1 ELSE 0 END)) PERSISTED,
        CreatedAtUtc       datetime2(3)     NOT NULL CONSTRAINT DF_ReadingSessions_Created DEFAULT (SYSUTCDATETIME()),
        UpdatedAtUtc       datetime2(3)     NOT NULL CONSTRAINT DF_ReadingSessions_Updated DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_ReadingSessions PRIMARY KEY CLUSTERED (SessionId),
        CONSTRAINT CK_ReadingSessions_Scroll CHECK (MaxScrollPercent BETWEEN 0 AND 100),
        CONSTRAINT CK_ReadingSessions_Seconds CHECK (ActiveSeconds >= 0 AND ElapsedSeconds >= 0),
        CONSTRAINT CK_ReadingSessions_CloseReason CHECK (CloseReason IS NULL OR CloseReason IN ('Navigation', 'Hidden', 'Timeout', 'Unload'))
    );

    CREATE INDEX IX_ReadingSessions_Page ON dbo.ReadingSessions (PageUniqueId, StartedAtUtc) INCLUDE (UserObjectId, ActiveSeconds, MaxScrollPercent);
    CREATE INDEX IX_ReadingSessions_User ON dbo.ReadingSessions (UserObjectId, StartedAtUtc);
END
GO

/* ---------------------------------------------------------------------------
   dbo.SocialSnapshots: curtidas e comentários lidos pelo SPFx.
--------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.SocialSnapshots', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SocialSnapshots
    (
        SnapshotId               uniqueidentifier NOT NULL,
        TenantId                 uniqueidentifier NOT NULL,
        PageUniqueId             uniqueidentifier NOT NULL,
        CollectedAtUtc           datetime2(3)     NOT NULL,
        CollectedByUserObjectId  uniqueidentifier NOT NULL,
        LikeCount                int              NULL,
        CommentCount             int              NULL,
        Source                   varchar(100)     NOT NULL,
        CollectionStatus         varchar(20)      NOT NULL,
        CONSTRAINT PK_SocialSnapshots PRIMARY KEY NONCLUSTERED (SnapshotId),
        CONSTRAINT CK_SocialSnapshots_Status CHECK (CollectionStatus IN ('Success', 'Unavailable', 'Error'))
    );

    CREATE CLUSTERED INDEX CIX_SocialSnapshots_Page_Date ON dbo.SocialSnapshots (PageUniqueId, CollectedAtUtc);
END
GO

/* ---------------------------------------------------------------------------
   dbo.SearchEvents: termos pesquisados quando capturáveis com segurança.
--------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.SearchEvents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SearchEvents
    (
        SearchKey             bigint IDENTITY(1,1) NOT NULL,
        SearchId              uniqueidentifier NOT NULL,
        TenantId              uniqueidentifier NOT NULL,
        UserObjectId          uniqueidentifier NOT NULL,
        SearchTerm            nvarchar(255)    NOT NULL,
        SearchTermNormalized  nvarchar(255)    NOT NULL,
        SearchedAtUtc         datetime2(3)     NOT NULL,
        SourcePage            nvarchar(1000)   NULL,
        ResultPage            nvarchar(1000)   NULL,
        SessionId             uniqueidentifier NULL,
        ReceivedAtUtc         datetime2(3)     NOT NULL CONSTRAINT DF_SearchEvents_Received DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_SearchEvents PRIMARY KEY CLUSTERED (SearchKey),
        CONSTRAINT UQ_SearchEvents_SearchId UNIQUE NONCLUSTERED (SearchId)
    );

    CREATE INDEX IX_SearchEvents_Term_Date ON dbo.SearchEvents (SearchTermNormalized, SearchedAtUtc);
END
GO

/* ---------------------------------------------------------------------------
   dbo.UserSyncTableType: parâmetro tabela para a sincronização em lote.
--------------------------------------------------------------------------- */
-- Tipo sem UserPrincipalName (versão anterior): recria. Tipos não aceitam ALTER.
IF TYPE_ID(N'dbo.UserSyncTableType') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.table_types tt
                   JOIN sys.columns c ON c.object_id = tt.type_table_object_id
                  WHERE tt.name = N'UserSyncTableType' AND c.name = N'UserPrincipalName')
BEGIN
    IF OBJECT_ID(N'dbo.usp_MergeUsers', N'P') IS NOT NULL DROP PROCEDURE dbo.usp_MergeUsers;
    DROP TYPE dbo.UserSyncTableType;
END
GO

IF TYPE_ID(N'dbo.UserSyncTableType') IS NULL
BEGIN
    CREATE TYPE dbo.UserSyncTableType AS TABLE
    (
        UserObjectId   uniqueidentifier NOT NULL PRIMARY KEY,
        DisplayName    nvarchar(256)    NULL,
        UserPrincipalName nvarchar(256) NULL,
        Department     nvarchar(256)    NULL,
        OfficeLocation nvarchar(256)    NULL,
        City           nvarchar(128)    NULL,
        CompanyName    nvarchar(256)    NULL,
        EmployeeType   nvarchar(64)     NULL,
        AccountEnabled bit              NULL
    );
END
GO
