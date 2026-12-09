# SPFx: News Telemetry Application Customizer

Extensão SPFx 1.24.2 (Heft) que roda em segundo plano nas páginas modernas do site e envia telemetria de leitura de notícias para a API.

## O que coleta

| Dado | Como | Observação |
|---|---|---|
| Visualização (`PageView`) | Uma por navegação, inclusive navegação moderna sem recarregar | Só notícias (`PromotedState = 2`) quando `trackOnlyNews = true` |
| Metadados da notícia | 1 chamada REST ao item em Site Pages por navegação | Título, datas, publicação, tipo de conteúdo, autor (UPN), banner |
| Sessão de leitura | Checkpoints a cada `checkpointIntervalSeconds` e no encerramento | Tempo ativo só com aba visível, foco e interação nos últimos `idleTimeoutSeconds` |
| Profundidade de scroll | Maior % vertical visto, consolidado na sessão | Contêiner de rolagem das páginas modernas |
| Dispositivo | Desktop, Tablet ou Mobile | Client Hints, user agent e toque |
| Origem | `document.referrer` na primeira página e página anterior na navegação interna | URLs gravadas sem query string |
| Pesquisa | Enter em caixas de pesquisa e URL da página de resultados (`q`, `k`) | Só campos de pesquisa são lidos |
| Compartilhamento | Clique em Compartilhar, Copiar link, Teams, e-mail, Viva Engage | Heurística por rótulo; clique não garante envio |
| Curtidas e comentários | Campos `_LikeCount`/`_CommentCount` ou `likedByInformation` + `Comments` | No máximo 1 vez por página a cada `socialMinIntervalMinutes` por navegador |

Não coleta posição do mouse, teclas digitadas fora da pesquisa, conteúdo da página nem tokens. O usuário é identificado pela API a partir do token, não pelo navegador.

Quando a API está fora do ar, os eventos ficam numa fila em memória (até 50) e são reenviados. Nada bloqueia a página.

## Configuração (propriedades da extensão)

| Propriedade | Padrão | Descrição |
|---|---|---|
| `apiBaseUrl` | obrigatória | URL da Function App, ex. `https://func-telemetria-dev.azurewebsites.net` |
| `apiResource` | obrigatória | `api://<client-id>` do App Registration da API |
| `trackOnlyNews` | `true` | Registra só notícias |
| `checkpointIntervalSeconds` | `45` | 15 a 300 |
| `idleTimeoutSeconds` | `30` | Sem interação por mais que isso, o tempo ativo para |
| `sessionTimeoutMinutes` | `30` | Encerra a sessão por inatividade longa |
| `minActiveSeconds` | `3` | Sessões abaixo disso não geram checkpoint |
| `collectSearch`, `collectShare`, `collectSocial` | `true` | Liga ou desliga cada coleta |
| `socialMinIntervalMinutes` | `60` | Intervalo entre leituras sociais da mesma página |
| `collectUserAgent` | `false` | Envia o user agent completo |
| `debug` | `false` | Escreve logs no console do navegador |

Sem `apiBaseUrl` ou `apiResource` a extensão não faz nada.

## Permissão para a API

`config/package-solution.json` pede o escopo `Telemetry.Write` da API **`API Telemetria Intranet DEV`**. Para produção, troque `resource` pelo nome do App Registration do cliente antes do build.

Depois de publicar o pacote, aprove o pedido em SharePoint admin center > Advanced > API access.

## Desenvolvimento

```bash
cd spfx
npm install
cp config/serve.sample.json config/serve.json   # preencha tenant, página e propriedades; o arquivo real não vai para o Git
npm start                                        # heft start: abre a página com a extensão em modo debug
```

## Build e testes

```bash
npm run build        # testes (Jest) + pacote em sharepoint/solution/news-telemetry.sppkg
```

## Implantação

1. Envie `news-telemetry.sppkg` ao App Catalog do tenant e clique em **Enable app**, sem marcar "Add to all sites". A solução não tem features, então nada é ativado sozinho.
2. Aprove o pedido de API em **API access**.
3. **Instale o app no site da intranet** (Conteúdo do site > Novo > Aplicativo, ou `m365 spo app install --id <app-id> --siteUrl <site>`). Sem "Add to all sites", o site só enxerga o código da extensão depois dessa instalação: a custom action do passo 4 existe, mas nada carrega e nenhum erro aparece no console.
4. Ative a extensão **somente no site da intranet**, com as propriedades daquele ambiente:

```bash
m365 login
m365 spo applicationcustomizer add \
  --webUrl "https://<tenant>.sharepoint.com/sites/<intranet>" \
  --title "NewsTelemetry" \
  --clientSideComponentId 76e7506a-8342-4dc5-8d1c-b9a04fe28054 \
  --clientSideComponentProperties '{"apiBaseUrl":"https://<function-app>.azurewebsites.net","apiResource":"api://<client-id>","trackOnlyNews":true}' \
  --scope Site
```

Com PnP PowerShell, o equivalente é `Add-PnPApplicationCustomizer -Title NewsTelemetry -ClientSideComponentId 76e7506a-8342-4dc5-8d1c-b9a04fe28054 -ClientSideComponentProperties '<json>' -Scope Site`.

Para conferir, abra uma notícia com `debug: true` nas propriedades: o console mostra `[NewsTelemetry] Sessão iniciada para ...`. A extensão só registra páginas publicadas como notícia (`PromotedState = 2`).

## Pontos a validar no tenant

- Campos `_LikeCount`/`_CommentCount` e os endpoints `likedByInformation`/`Comments`: o campo `source` de `dbo.SocialSnapshots` mostra qual caminho funcionou.
- Rótulos dos botões de compartilhar no idioma do site.
- Se a página de resultados do Microsoft Search carrega a extensão. Se não carregar, a pesquisa é capturada só pelo Enter na caixa de busca do site.
