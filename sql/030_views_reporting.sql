/* =============================================================================
   030_views_reporting.sql
   Views analíticas (schema reporting), base para SQL e Power BI.
   Reexecutável (CREATE OR ALTER).

   Datas: colunas *Utc em UTC; colunas *Local e Date* em horário de Brasília
   ('E. South America Standard Time'), que é o que os relatórios agrupam.

   Indicador (seção 3 do escopo) -> view principal
    1  Usuários únicos dia/semana/mês ......... vw_PageViews (COUNT DISTINCT UserObjectId)
    2  Usuários únicos por unidade/cidade ..... vw_PageViews (Department, City)
    3  Total de visualizações ................. vw_PageViews
    4  Média de visualizações por notícia ..... vw_NewsAudience
    5  Visualizações por notícia .............. vw_NewsAudience
    6  Tempo médio de leitura ................. vw_ReadingSessions (IsValidSession = 1)
    7  Notícias publicadas por período ........ vw_News
    8  % de colaboradores ativos .............. vw_PageViews + vw_Users (IsActiveEmployee)
    9  Ranking de autores ..................... vw_News (AuthorObjectId, AuthorName)
   10  Audiência 24h/48h/7d/30d ............... vw_NewsAudience
   11  Curtidas ............................... vw_SocialMetrics
   12  Comentários ............................ vw_SocialMetrics
   13  Compartilhamentos ...................... vw_Shares
   14  Mobile x desktop ....................... vw_PageViews / vw_ReadingSessions (DeviceType)
   15  Termos mais pesquisados ................ vw_SearchTerms
   ========================================================================== */
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* Usuários: dimensão organizacional. */
CREATE OR ALTER VIEW reporting.vw_Users
AS
SELECT u.UserObjectId,
       u.DisplayName,
       u.UserPrincipalName,
       COALESCE(NULLIF(u.Department, N''), N'(não informado)')     AS Department,
       COALESCE(NULLIF(u.City, N''), N'(não informado)')           AS City,
       COALESCE(NULLIF(u.OfficeLocation, N''), N'(não informado)') AS OfficeLocation,
       u.CompanyName,
       u.EmployeeType,
       u.AccountEnabled,
       -- Denominador do % de ativos: conta habilitada e já sincronizada.
       -- Ajustar o filtro de EmployeeType conforme regra do cliente.
       CONVERT(bit, CASE WHEN u.AccountEnabled = 1 AND u.LastSynchronizedAtUtc IS NOT NULL THEN 1 ELSE 0 END) AS IsActiveEmployee,
       u.FirstSeenAtUtc,
       u.LastSynchronizedAtUtc
  FROM dbo.Users AS u;
GO

/* Notícias: páginas com PromotedState = 2. */
CREATE OR ALTER VIEW reporting.vw_News
AS
SELECT p.PageUniqueId,
       p.SiteId,
       p.PageItemId,
       p.Title,
       p.PageUrl,
       p.FirstPublishedAtUtc,
       CONVERT(datetime2(0), p.FirstPublishedAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time') AS FirstPublishedAtLocal,
       CONVERT(date, p.FirstPublishedAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time')          AS PublishedDate,
       COALESCE(p.AuthorObjectId, au.UserObjectId) AS AuthorObjectId,
       p.AuthorUpn,
       COALESCE(au.DisplayName, p.AuthorName)       AS AuthorName,
       au.Department                                AS AuthorDepartment,
       p.CommentsEnabled,
       p.IsActive
  FROM dbo.Pages AS p
  OUTER APPLY (SELECT TOP (1) u.UserObjectId, u.DisplayName, u.Department
                 FROM dbo.Users AS u
                WHERE u.UserObjectId = p.AuthorObjectId
                   OR (p.AuthorObjectId IS NULL AND u.UserPrincipalName = p.AuthorUpn)
                ORDER BY CASE WHEN u.UserObjectId = p.AuthorObjectId THEN 0 ELSE 1 END) AS au
 WHERE p.PromotedState = 2;
GO

/* Visualizações: um registro por PageView válido. */
CREATE OR ALTER VIEW reporting.vw_PageViews
AS
SELECT e.EventId,
       e.OccurredAtUtc,
       CONVERT(datetime2(0), e.OccurredAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time') AS OccurredAtLocal,
       CONVERT(date, e.OccurredAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time')          AS ViewDate,
       e.PageUniqueId,
       p.Title                    AS PageTitle,
       CONVERT(bit, CASE WHEN p.PromotedState = 2 THEN 1 ELSE 0 END) AS IsNews,
       p.FirstPublishedAtUtc,
       DATEDIFF(MINUTE, p.FirstPublishedAtUtc, e.OccurredAtUtc) / 60.0 AS HoursSincePublish,
       e.UserObjectId,
       COALESCE(NULLIF(u.Department, N''), N'(não informado)') AS Department,
       COALESCE(NULLIF(u.City, N''), N'(não informado)')       AS City,
       COALESCE(e.DeviceType, 'Desktop') AS DeviceType,
       e.SessionId,
       e.Referrer,
       e.SiteId
  FROM dbo.TelemetryEvents AS e
  LEFT JOIN dbo.Pages AS p ON p.PageUniqueId = e.PageUniqueId
  LEFT JOIN dbo.Users AS u ON u.UserObjectId = e.UserObjectId
 WHERE e.EventType = 'PageView';
GO

/* Sessões de leitura com dimensões. Sessão válida = ao menos 3 s ativos. */
CREATE OR ALTER VIEW reporting.vw_ReadingSessions
AS
SELECT s.SessionId,
       s.PageUniqueId,
       p.Title AS PageTitle,
       s.UserObjectId,
       COALESCE(NULLIF(u.Department, N''), N'(não informado)') AS Department,
       COALESCE(NULLIF(u.City, N''), N'(não informado)')       AS City,
       s.StartedAtUtc,
       CONVERT(date, s.StartedAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time') AS SessionDate,
       s.EndedAtUtc,
       s.ElapsedSeconds,
       s.ActiveSeconds,
       s.MaxScrollPercent,
       s.CompletedReading,
       COALESCE(s.DeviceType, 'Desktop') AS DeviceType,
       s.CheckpointCount,
       s.CloseReason,
       CONVERT(bit, CASE WHEN s.ActiveSeconds >= 3 THEN 1 ELSE 0 END) AS IsValidSession
  FROM dbo.ReadingSessions AS s
  LEFT JOIN dbo.Pages AS p ON p.PageUniqueId = s.PageUniqueId
  LEFT JOIN dbo.Users AS u ON u.UserObjectId = s.UserObjectId;
GO

/* Audiência por notícia: total e janelas após a publicação (indicador 10). */
CREATE OR ALTER VIEW reporting.vw_NewsAudience
AS
SELECT n.PageUniqueId,
       n.Title,
       n.PublishedDate,
       n.AuthorName,
       COUNT(e.EventId)                AS TotalViews,
       COUNT(DISTINCT e.UserObjectId)  AS UniqueViewers,
       SUM(CASE WHEN e.OccurredAtUtc < DATEADD(HOUR, 24, n.FirstPublishedAtUtc) THEN 1 ELSE 0 END) AS ViewsFirst24h,
       SUM(CASE WHEN e.OccurredAtUtc < DATEADD(HOUR, 48, n.FirstPublishedAtUtc) THEN 1 ELSE 0 END) AS ViewsFirst48h,
       SUM(CASE WHEN e.OccurredAtUtc < DATEADD(DAY, 7, n.FirstPublishedAtUtc)   THEN 1 ELSE 0 END) AS ViewsFirst7d,
       SUM(CASE WHEN e.OccurredAtUtc < DATEADD(DAY, 30, n.FirstPublishedAtUtc)  THEN 1 ELSE 0 END) AS ViewsFirst30d,
       -- Notícias publicadas antes da implantação não têm a janela inicial completa.
       CONVERT(bit, CASE WHEN n.FirstPublishedAtUtc >= (SELECT MIN(t.OccurredAtUtc)
                                                          FROM dbo.TelemetryEvents AS t
                                                         WHERE t.EventType = 'PageView')
                         THEN 1 ELSE 0 END) AS HasFullWindowData
  FROM reporting.vw_News AS n
  LEFT JOIN dbo.TelemetryEvents AS e
         ON e.PageUniqueId = n.PageUniqueId
        AND e.EventType = 'PageView'
 GROUP BY n.PageUniqueId, n.Title, n.PublishedDate, n.AuthorName, n.FirstPublishedAtUtc;
GO

/* Curtidas e comentários: último snapshot bem-sucedido por página. */
CREATE OR ALTER VIEW reporting.vw_SocialMetrics
AS
SELECT x.PageUniqueId,
       p.Title AS PageTitle,
       x.LikeCount,
       x.CommentCount,
       x.CollectedAtUtc AS LastCollectedAtUtc,
       x.Source
  FROM (
        SELECT s.*,
               ROW_NUMBER() OVER (PARTITION BY s.PageUniqueId ORDER BY s.CollectedAtUtc DESC) AS rn
          FROM dbo.SocialSnapshots AS s
         WHERE s.CollectionStatus = 'Success'
       ) AS x
  LEFT JOIN dbo.Pages AS p ON p.PageUniqueId = x.PageUniqueId
 WHERE x.rn = 1;
GO

/* Histórico de snapshots (evolução de curtidas e comentários). */
CREATE OR ALTER VIEW reporting.vw_SocialSnapshotsHistory
AS
SELECT s.PageUniqueId,
       s.CollectedAtUtc,
       CONVERT(date, s.CollectedAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time') AS CollectedDate,
       s.LikeCount,
       s.CommentCount,
       s.CollectionStatus,
       s.Source
  FROM dbo.SocialSnapshots AS s;
GO

/* Compartilhamentos detectados (clique na ação; não garante envio). */
CREATE OR ALTER VIEW reporting.vw_Shares
AS
SELECT e.EventId,
       e.OccurredAtUtc,
       CONVERT(date, e.OccurredAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time') AS ShareDate,
       e.PageUniqueId,
       p.Title AS PageTitle,
       e.UserObjectId,
       e.ActionType,
       e.Channel,
       COALESCE(e.DeviceType, 'Desktop') AS DeviceType
  FROM dbo.TelemetryEvents AS e
  LEFT JOIN dbo.Pages AS p ON p.PageUniqueId = e.PageUniqueId
 WHERE e.EventType = 'Share';
GO

/* Termos pesquisados (normalizados). */
CREATE OR ALTER VIEW reporting.vw_SearchTerms
AS
SELECT s.SearchId,
       s.SearchedAtUtc,
       CONVERT(date, s.SearchedAtUtc AT TIME ZONE 'UTC' AT TIME ZONE 'E. South America Standard Time') AS SearchDate,
       s.SearchTermNormalized AS SearchTerm,
       s.UserObjectId,
       COALESCE(NULLIF(u.Department, N''), N'(não informado)') AS Department,
       COALESCE(NULLIF(u.City, N''), N'(não informado)')       AS City,
       s.SourcePage
  FROM dbo.SearchEvents AS s
  LEFT JOIN dbo.Users AS u ON u.UserObjectId = s.UserObjectId;
GO
