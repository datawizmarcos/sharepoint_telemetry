/* =============================================================================
   020_procedures.sql
   Procedures usadas pela API. A identidade da API só recebe EXECUTE nelas,
   sem acesso direto às tabelas (ver 090_security.sql).
   Reexecutável (CREATE OR ALTER).

   Todas retornam um result set de uma linha com a coluna Status:
   Inserted | Updated | Duplicate | Throttled | Conflict
   ========================================================================== */
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------------------------------------------------------------------------
   Garante a linha mínima do usuário (enriquecida depois pela sincronização).
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_EnsureUser
    @UserObjectId uniqueidentifier,
    @TenantId     uniqueidentifier
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE UserObjectId = @UserObjectId)
    BEGIN
        INSERT INTO dbo.Users (UserObjectId, TenantId)
        SELECT @UserObjectId, @TenantId
        WHERE NOT EXISTS (SELECT 1 FROM dbo.Users WITH (UPDLOCK, HOLDLOCK) WHERE UserObjectId = @UserObjectId);
    END
END
GO

/* ---------------------------------------------------------------------------
   Metadados da página. Valores NULL não sobrescrevem valores conhecidos.
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_UpsertPage
    @PageUniqueId        uniqueidentifier,
    @TenantId            uniqueidentifier,
    @SiteId              uniqueidentifier,
    @WebId               uniqueidentifier,
    @PageItemId          int              = NULL,
    @Title               nvarchar(400)    = NULL,
    @PageUrl             nvarchar(1000)   = NULL,
    @FirstPublishedAtUtc datetime2(3)     = NULL,
    @CreatedAtUtc        datetime2(3)     = NULL,
    @ModifiedAtUtc       datetime2(3)     = NULL,
    @AuthorObjectId      uniqueidentifier = NULL,
    @AuthorName          nvarchar(256)    = NULL,
    @AuthorUpn           nvarchar(256)    = NULL,
    @EditorObjectId      uniqueidentifier = NULL,
    @PromotedState       tinyint          = NULL,
    @ContentTypeId       varchar(512)     = NULL,
    @BannerImageUrl      nvarchar(1000)   = NULL,
    @CommentsEnabled     bit              = NULL,
    @FromSync            bit              = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    UPDATE dbo.Pages WITH (UPDLOCK, HOLDLOCK)
       SET SiteId              = @SiteId,
           WebId               = @WebId,
           PageItemId          = COALESCE(@PageItemId, PageItemId),
           Title               = COALESCE(@Title, Title),
           PageUrl             = COALESCE(@PageUrl, PageUrl),
           FirstPublishedAtUtc = COALESCE(@FirstPublishedAtUtc, FirstPublishedAtUtc),
           CreatedAtUtc        = COALESCE(@CreatedAtUtc, CreatedAtUtc),
           ModifiedAtUtc       = COALESCE(@ModifiedAtUtc, ModifiedAtUtc),
           AuthorObjectId      = COALESCE(@AuthorObjectId, AuthorObjectId),
           AuthorName          = COALESCE(@AuthorName, AuthorName),
           AuthorUpn           = COALESCE(LOWER(@AuthorUpn), AuthorUpn),
           EditorObjectId      = COALESCE(@EditorObjectId, EditorObjectId),
           PromotedState       = COALESCE(@PromotedState, PromotedState),
           ContentTypeId       = COALESCE(@ContentTypeId, ContentTypeId),
           BannerImageUrl      = COALESCE(@BannerImageUrl, BannerImageUrl),
           CommentsEnabled     = COALESCE(@CommentsEnabled, CommentsEnabled),
           IsActive            = 1,
           LastSynchronizedAtUtc = CASE WHEN @FromSync = 1 THEN SYSUTCDATETIME() ELSE LastSynchronizedAtUtc END
     WHERE PageUniqueId = @PageUniqueId;

    IF @@ROWCOUNT = 0
    BEGIN
        INSERT INTO dbo.Pages
            (PageUniqueId, TenantId, SiteId, WebId, PageItemId, Title, PageUrl, FirstPublishedAtUtc,
             CreatedAtUtc, ModifiedAtUtc, AuthorObjectId, AuthorName, AuthorUpn, EditorObjectId, PromotedState,
             ContentTypeId, BannerImageUrl, CommentsEnabled, LastSynchronizedAtUtc)
        VALUES
            (@PageUniqueId, @TenantId, @SiteId, @WebId, @PageItemId, @Title, @PageUrl, @FirstPublishedAtUtc,
             @CreatedAtUtc, @ModifiedAtUtc, @AuthorObjectId, @AuthorName, LOWER(@AuthorUpn), @EditorObjectId, @PromotedState,
             @ContentTypeId, @BannerImageUrl, @CommentsEnabled,
             CASE WHEN @FromSync = 1 THEN SYSUTCDATETIME() END);

        COMMIT;
        SELECT 'Inserted' AS Status;
        RETURN;
    END

    COMMIT;
    SELECT 'Updated' AS Status;
END
GO

/* ---------------------------------------------------------------------------
   Evento pontual (PageView, Share). Deduplicado por EventId.
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_InsertTelemetryEvent
    @EventId        uniqueidentifier,
    @EventType      varchar(40),
    @OccurredAtUtc  datetime2(3),
    @TenantId       uniqueidentifier,
    @SiteId         uniqueidentifier,
    @WebId          uniqueidentifier,
    @PageUniqueId   uniqueidentifier = NULL,
    @UserObjectId   uniqueidentifier,
    @SessionId      uniqueidentifier = NULL,
    @DeviceType     varchar(10)      = NULL,
    @ScreenWidth    smallint         = NULL,
    @Referrer       nvarchar(1000)   = NULL,
    @PreviousPage   nvarchar(1000)   = NULL,
    @UserAgent      nvarchar(512)    = NULL,
    @ActionType     varchar(40)      = NULL,
    @Channel        varchar(40)      = NULL,
    @PayloadVersion smallint         = 1
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (SELECT 1 FROM dbo.TelemetryEvents WHERE EventId = @EventId)
    BEGIN
        SELECT 'Duplicate' AS Status;
        RETURN;
    END

    EXEC dbo.usp_EnsureUser @UserObjectId = @UserObjectId, @TenantId = @TenantId;

    BEGIN TRY
        INSERT INTO dbo.TelemetryEvents
            (EventId, EventType, OccurredAtUtc, TenantId, SiteId, WebId, PageUniqueId, UserObjectId,
             SessionId, DeviceType, ScreenWidth, Referrer, PreviousPage, UserAgent, ActionType, Channel, PayloadVersion)
        VALUES
            (@EventId, @EventType, @OccurredAtUtc, @TenantId, @SiteId, @WebId, @PageUniqueId, @UserObjectId,
             @SessionId, @DeviceType, @ScreenWidth, @Referrer, @PreviousPage, @UserAgent, @ActionType, @Channel, @PayloadVersion);

        SELECT 'Inserted' AS Status;
    END TRY
    BEGIN CATCH
        -- 2627/2601: outra requisição gravou o mesmo EventId em paralelo.
        IF ERROR_NUMBER() IN (2627, 2601)
        BEGIN
            SELECT 'Duplicate' AS Status;
            RETURN;
        END;
        THROW;
    END CATCH
END
GO

/* ---------------------------------------------------------------------------
   Checkpoint de sessão de leitura. Idempotente:
   - valores acumulados só crescem (reenvio não distorce);
   - @Sequence é o número do checkpoint no navegador (1, 2, 3...);
   - uma sessão não pode ser alterada por outro usuário (Conflict).
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_UpsertReadingSession
    @SessionId         uniqueidentifier,
    @TenantId          uniqueidentifier,
    @PageUniqueId      uniqueidentifier,
    @UserObjectId      uniqueidentifier,
    @StartedAtUtc      datetime2(3),
    @LastActivityAtUtc datetime2(3),
    @EndedAtUtc        datetime2(3)  = NULL,
    @ElapsedSeconds    int,
    @ActiveSeconds     int,
    @MaxScrollPercent  tinyint,
    @DeviceType        varchar(10)   = NULL,
    @Sequence          int,
    @CloseReason       varchar(20)   = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ExistingUser uniqueidentifier, @ExistingPage uniqueidentifier;

    BEGIN TRAN;

    SELECT @ExistingUser = UserObjectId, @ExistingPage = PageUniqueId
      FROM dbo.ReadingSessions WITH (UPDLOCK, HOLDLOCK)
     WHERE SessionId = @SessionId;

    IF @ExistingUser IS NULL
    BEGIN
        INSERT INTO dbo.ReadingSessions
            (SessionId, TenantId, PageUniqueId, UserObjectId, StartedAtUtc, LastActivityAtUtc, EndedAtUtc,
             ElapsedSeconds, ActiveSeconds, MaxScrollPercent, DeviceType, CheckpointCount, LastSequence, CloseReason)
        VALUES
            (@SessionId, @TenantId, @PageUniqueId, @UserObjectId, @StartedAtUtc, @LastActivityAtUtc, @EndedAtUtc,
             @ElapsedSeconds, @ActiveSeconds, @MaxScrollPercent, @DeviceType, 1, @Sequence, @CloseReason);

        COMMIT;
        EXEC dbo.usp_EnsureUser @UserObjectId = @UserObjectId, @TenantId = @TenantId;
        SELECT 'Inserted' AS Status;
        RETURN;
    END

    IF @ExistingUser <> @UserObjectId OR @ExistingPage <> @PageUniqueId
    BEGIN
        COMMIT;
        SELECT 'Conflict' AS Status;
        RETURN;
    END

    UPDATE dbo.ReadingSessions
       SET LastActivityAtUtc = CASE WHEN @LastActivityAtUtc > LastActivityAtUtc THEN @LastActivityAtUtc ELSE LastActivityAtUtc END,
           EndedAtUtc        = COALESCE(@EndedAtUtc, EndedAtUtc),
           ElapsedSeconds    = CASE WHEN @ElapsedSeconds   > ElapsedSeconds   THEN @ElapsedSeconds   ELSE ElapsedSeconds   END,
           ActiveSeconds     = CASE WHEN @ActiveSeconds    > ActiveSeconds    THEN @ActiveSeconds    ELSE ActiveSeconds    END,
           MaxScrollPercent  = CASE WHEN @MaxScrollPercent > MaxScrollPercent THEN @MaxScrollPercent ELSE MaxScrollPercent END,
           DeviceType        = COALESCE(DeviceType, @DeviceType),
           CheckpointCount   = CheckpointCount + CASE WHEN @Sequence > LastSequence THEN 1 ELSE 0 END,
           LastSequence      = CASE WHEN @Sequence > LastSequence THEN @Sequence ELSE LastSequence END,
           CloseReason       = COALESCE(@CloseReason, CloseReason),
           UpdatedAtUtc      = SYSUTCDATETIME()
     WHERE SessionId = @SessionId;

    COMMIT;
    SELECT 'Updated' AS Status;
END
GO

/* ---------------------------------------------------------------------------
   Snapshot social. Deduplicado por SnapshotId e limitado a um snapshot
   bem-sucedido por página a cada @MinIntervalMinutes.
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_InsertSocialSnapshot
    @SnapshotId              uniqueidentifier,
    @TenantId                uniqueidentifier,
    @PageUniqueId            uniqueidentifier,
    @CollectedAtUtc          datetime2(3),
    @CollectedByUserObjectId uniqueidentifier,
    @LikeCount               int          = NULL,
    @CommentCount            int          = NULL,
    @Source                  varchar(100),
    @CollectionStatus        varchar(20),
    @MinIntervalMinutes      int          = 60
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (SELECT 1 FROM dbo.SocialSnapshots WHERE SnapshotId = @SnapshotId)
    BEGIN
        SELECT 'Duplicate' AS Status;
        RETURN;
    END

    IF @CollectionStatus = 'Success'
       AND EXISTS (SELECT 1
                     FROM dbo.SocialSnapshots
                    WHERE PageUniqueId = @PageUniqueId
                      AND CollectionStatus = 'Success'
                      AND CollectedAtUtc > DATEADD(MINUTE, -@MinIntervalMinutes, @CollectedAtUtc)
                      AND LikeCount = @LikeCount
                      AND CommentCount = @CommentCount)
    BEGIN
        -- Mesmo valor dentro da janela: não grava de novo.
        SELECT 'Throttled' AS Status;
        RETURN;
    END

    BEGIN TRY
        INSERT INTO dbo.SocialSnapshots
            (SnapshotId, TenantId, PageUniqueId, CollectedAtUtc, CollectedByUserObjectId,
             LikeCount, CommentCount, Source, CollectionStatus)
        VALUES
            (@SnapshotId, @TenantId, @PageUniqueId, @CollectedAtUtc, @CollectedByUserObjectId,
             @LikeCount, @CommentCount, @Source, @CollectionStatus);

        SELECT 'Inserted' AS Status;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER() IN (2627, 2601)
        BEGIN
            SELECT 'Duplicate' AS Status;
            RETURN;
        END;
        THROW;
    END CATCH
END
GO

/* ---------------------------------------------------------------------------
   Evento de pesquisa. O termo é normalizado aqui (trim, minúsculas,
   espaços repetidos) para o ranking de termos.
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_InsertSearchEvent
    @SearchId      uniqueidentifier,
    @TenantId      uniqueidentifier,
    @UserObjectId  uniqueidentifier,
    @SearchTerm    nvarchar(255),
    @SearchedAtUtc datetime2(3),
    @SourcePage    nvarchar(1000)   = NULL,
    @ResultPage    nvarchar(1000)   = NULL,
    @SessionId     uniqueidentifier = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Normalized nvarchar(255) = LOWER(LTRIM(RTRIM(@SearchTerm)));
    WHILE CHARINDEX(N'  ', @Normalized) > 0
        SET @Normalized = REPLACE(@Normalized, N'  ', N' ');

    IF @Normalized = N''
    BEGIN
        SELECT 'Ignored' AS Status;
        RETURN;
    END

    IF EXISTS (SELECT 1 FROM dbo.SearchEvents WHERE SearchId = @SearchId)
    BEGIN
        SELECT 'Duplicate' AS Status;
        RETURN;
    END

    EXEC dbo.usp_EnsureUser @UserObjectId = @UserObjectId, @TenantId = @TenantId;

    BEGIN TRY
        INSERT INTO dbo.SearchEvents
            (SearchId, TenantId, UserObjectId, SearchTerm, SearchTermNormalized, SearchedAtUtc, SourcePage, ResultPage, SessionId)
        VALUES
            (@SearchId, @TenantId, @UserObjectId, LTRIM(RTRIM(@SearchTerm)), @Normalized, @SearchedAtUtc, @SourcePage, @ResultPage, @SessionId);

        SELECT 'Inserted' AS Status;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER() IN (2627, 2601)
        BEGIN
            SELECT 'Duplicate' AS Status;
            RETURN;
        END;
        THROW;
    END CATCH
END
GO

/* ---------------------------------------------------------------------------
   Sincronização de usuários em lote (Graph -> API -> SQL).
   Usuários ausentes do lote não são alterados.
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_MergeUsers
    @TenantId uniqueidentifier,
    @Users    dbo.UserSyncTableType READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now datetime2(3) = SYSUTCDATETIME();
    DECLARE @Result TABLE (Action nvarchar(10));

    MERGE dbo.Users WITH (HOLDLOCK) AS t
    USING @Users AS s
       ON t.UserObjectId = s.UserObjectId
    WHEN MATCHED THEN
        UPDATE SET DisplayName           = s.DisplayName,
                   UserPrincipalName     = LOWER(s.UserPrincipalName),
                   Department            = s.Department,
                   OfficeLocation        = s.OfficeLocation,
                   City                  = s.City,
                   CompanyName           = s.CompanyName,
                   EmployeeType          = s.EmployeeType,
                   AccountEnabled        = s.AccountEnabled,
                   LastSynchronizedAtUtc = @Now
    WHEN NOT MATCHED BY TARGET THEN
        INSERT (UserObjectId, TenantId, DisplayName, UserPrincipalName, Department, OfficeLocation, City, CompanyName,
                EmployeeType, AccountEnabled, LastSynchronizedAtUtc)
        VALUES (s.UserObjectId, @TenantId, s.DisplayName, LOWER(s.UserPrincipalName), s.Department, s.OfficeLocation, s.City, s.CompanyName,
                s.EmployeeType, s.AccountEnabled, @Now)
    OUTPUT $action INTO @Result;

    SELECT SUM(CASE WHEN Action = 'INSERT' THEN 1 ELSE 0 END) AS InsertedCount,
           SUM(CASE WHEN Action = 'UPDATE' THEN 1 ELSE 0 END) AS UpdatedCount
      FROM @Result;
END
GO

/* ---------------------------------------------------------------------------
   Retenção (LGPD). Prazo definido pela contratante; nada é apagado
   automaticamente até um job chamar esta procedure.
--------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_PurgeTelemetry
    @RetentionMonths int,
    @BatchSize       int = 5000
AS
BEGIN
    SET NOCOUNT ON;

    IF @RetentionMonths IS NULL OR @RetentionMonths < 1
        THROW 50001, 'RetentionMonths deve ser >= 1.', 1;

    DECLARE @Cutoff datetime2(3) = DATEADD(MONTH, -@RetentionMonths, SYSUTCDATETIME());
    DECLARE @Rows int = 1, @Events int = 0, @Sessions int = 0, @Searches int = 0, @Snapshots int = 0;

    WHILE @Rows > 0
    BEGIN
        DELETE TOP (@BatchSize) FROM dbo.TelemetryEvents WHERE OccurredAtUtc < @Cutoff;
        SET @Rows = @@ROWCOUNT; SET @Events += @Rows;
    END

    SET @Rows = 1;
    WHILE @Rows > 0
    BEGIN
        DELETE TOP (@BatchSize) FROM dbo.ReadingSessions WHERE StartedAtUtc < @Cutoff;
        SET @Rows = @@ROWCOUNT; SET @Sessions += @Rows;
    END

    SET @Rows = 1;
    WHILE @Rows > 0
    BEGIN
        DELETE TOP (@BatchSize) FROM dbo.SearchEvents WHERE SearchedAtUtc < @Cutoff;
        SET @Rows = @@ROWCOUNT; SET @Searches += @Rows;
    END

    SET @Rows = 1;
    WHILE @Rows > 0
    BEGIN
        DELETE TOP (@BatchSize) FROM dbo.SocialSnapshots WHERE CollectedAtUtc < @Cutoff;
        SET @Rows = @@ROWCOUNT; SET @Snapshots += @Rows;
    END

    SELECT @Cutoff AS CutoffUtc, @Events AS EventsDeleted, @Sessions AS SessionsDeleted,
           @Searches AS SearchesDeleted, @Snapshots AS SnapshotsDeleted;
END
GO
