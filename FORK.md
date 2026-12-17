# Forskelle mellem tvup/master og LibreChat-AI/LibreChat:main

Analyseret 2026-12-17.

- **Upstream:** `LibreChat-AI/LibreChat:main` = `b3701195f6` (2026-12-15). Samme commit som `upstream/main`; remoten `danny-avila/LibreChat` er det samme repo.
- **Fork:** `tvup/master` = `f5f277695e`
- **Status:** 87 commits foran, 0 bagud. Forken er fuldt synkroniseret med upstream.
- **Nettodiff:** 136 filer, +8.604 / −842 linjer

Historikken er rodet, fordi meget er tilføjet og senere fjernet igen (admin-GUI, "Quote selection", StreamAudio-ændringer og andet). Analysen bygger derfor på den samlede forskel mellem de to grene, ikke på de enkelte commits.

Gentag analysen med:

```sh
git fetch upstream main
git rev-list --left-right --count HEAD...upstream/main
git diff --stat upstream/main HEAD
```

## Det vi har lavet selv

| Område | Hvad | Hvor |
|---|---|---|
| **Device Flow (RFC 8628)** | Login for CLI-klienter: `/oauth/device/code`, `/oauth/token`, `/oauth/refresh`, godkendelsessiden `/device`, en liste over enheder i Indstillinger og `deviceAuth` i yaml-konfigurationen. Det er den største og bedst testede del. | `packages/api/src/device/*`, `packages/data-schemas/src/methods/deviceAuth.ts`, `client/src/components/Device`, `api/server/middleware/requireJwtAuth.js`, `packages/api/src/middleware/remoteAgentAuth.ts` |
| **Admin-backend** | Endpoints under `/api/admin/` til dashboard, bannere, samtaler, filer, sessioner, logs, endpoints, MCP (inkl. reinitialize), transaktioner, social mappings, modeller, ban-status/violations og impersonation. Alle at læse for roller med `ACCESS_ADMIN`; at ændre noget kræver rollen ADMIN. | `api/server/routes/admin/*`, `packages/api/src/admin/*` |
| **OpenAI-modelstyring** | Siden `/admin/openai-models` og et filter på modelkataloget, så admin kan skjule modeller | `client/src/components/Admin/OpenAIModelsPage.tsx`, `packages/api/src/admin/modelOverrideService.ts`, en `filterModels`-hook i `createModelsService` |
| **Konti** | Foretrukket navn, liste over tilknyttede konti, admin-styret kobling fra e-mail til konto, og automatisk sammenkobling af konti via verificeret e-mail (`linkVerifiedAccounts: true`) | `api/strategies/socialLogin.js`, `packages/api/src/auth/social.ts`, `api/server/routes/user.js` |
| **TTS** | Cache af oplæsninger på disk (`data/tts-cache`, `speech.tts.cacheMaxAgeDays`) | `api/server/services/Files/Audio/TTSService.js` |
| **Værktøjer** | AtlasCloud-billedgenerering, FluxAPI-rettelser (stopper når et billede afvises af moderation), `/api/files/from-url` til kald fra andre tjenester, og en egen code interpreter (`code-shim/`) | `api/app/clients/tools/structured/*`, `api/server/routes/files/from-url.js` |
| **Responses API** | Nye samtaler får titel fra `metadata.title` eller fra første prompt | `packages/api/src/agents/responses/foreground.ts` |
| **`/v1/models`** | Agenter viser nu også `model` og `context_length` | `api/server/controllers/agents/openai.js`, `packages/data-schemas/src/methods/agent.ts` |
| **Diverse** | Statiske sider `/terms` og `/privacy`, `scripts/upgrade.sh`, `.nvmrc` sat til Node 22, og `ai-tokenizer` som afhængighed i rodens `package.json` | |

## Hvor vi ændrer upstreams opførsel

Her opstår merge-konflikterne ved hver opgradering.

1. **Admin-routes samlet i én router** (`api/server/routes/admin/index.js`). Upstreams 10+ separate `app.use('/api/admin/...')` er erstattet af `routes.admin` i både `api/server/index.js` og `api/server/experimental.js`. Hver gang upstream tilføjer en admin-route, skal den også ind i vores router.
2. **`/api/roles` kan kun læses.** Alle de PUT-endpoints, upstream bruger til at ændre rettigheder (prompts, agents, skills, agent-events …), er fjernet. Klienten bruger i stedet `PATCH /api/admin/roles/:name/permissions`. Hvis en rolle ikke findes, returneres standardrollen i stedet for 404.
3. **`EndpointController`** skjuler endpoints der ikke har nogen modeller (agents undtaget). Upstream viser dem.
4. **`MCPManager`** sender `__caller_user_id` med i argumenterne til **alle** MCP-tool-kald.
5. **`checkBan`** gemmer kun ban for den nøgle der faktisk er bannet, så et bruger-ban ikke smitter af på en delt IP. Det er en reel fejlrettelse.
6. **`uaParser`**: `NON_BROWSER_VIOLATION_SCORE=0` slår tjekket af user-agent fra.
7. **FluxAPI-schemaet** (`packages/api/src/tools/registry/definitions.ts`): tal- og boolean-felter er lavet om til `string`.
8. **Sessioner** (`packages/data-schemas/src/methods/session.ts`): når en bruger logges ud alle steder eller bannes, slettes enhedssessionerne også.
9. **`docker-compose.yml`**: upstreams `admin-panel`-service er fjernet. I stedet er der ~35 bind mounts af enkeltfiler og `dist`-mapper, et eksternt netværk `ai-network`, `CONFIG_BYPASS_VALIDATION=true` og en hardkodet sti til `/home/tvup/Projects/atlascloud-mcp`.

## Ting værd at kigge på

- **`__caller_user_id` sendes til alle MCP-servere,** også eksterne (`packages/api/src/mcp/MCPManager.ts`). Det afslører brugerens LibreChat-id over for tredjepart. Servere med `additionalProperties: false` kan desuden afvise kaldet. Det bør begrænses til de servere der bruger feltet, fx atlascloud.
- **`linkVerifiedAccounts: true`** går bevidst imod upstream. Upstream afviser login når e-mailen tilhører en konto hos en anden udbyder, og har en åben branch netop om det sikkerhedsproblem (Google/Microsoft med samme e-mail). Vores version stoler på udbyderens `email_verified`. Det er fint for Google, men værd at overveje for OpenID/Microsoft.
- **Kode der peger på en slettet route:** `updateSkillPermissions` i `packages/data-provider/src/api-endpoints.ts:786` og `packages/data-provider/src/data-service.ts:2304` peger stadig på `PUT /api/roles/:name/skills`, som vi har fjernet. Funktionen kaldes ingen steder, så den bør slettes.
- **Bind mounts:** vi kører upstreams `librechat-dev:latest`-image med vores egne filer lagt ovenpå. Hvis imaget og vores checkout ikke kommer fra samme upstream-commit, kører de mountede filer mod en anden version af resten af koden. Hver ny fil, vi ændrer, skal også tilføjes som mount.
- **Adgang til samtaler og logs:** alle roller med `ACCESS_ADMIN` kan læse `/api/admin/conversations` og `/api/admin/logs`, altså alle brugeres samtaler. Det er en bevidst beslutning, men en privatlivsmæssig konsekvens man skal være opmærksom på.
- **Småting:** AtlasCloud-manifestet (`api/app/clients/tools/manifest.json`) har `icon: https://example.com/icon.png` som pladsholder, og `/impersonate/return` laver Mongoose-opslag direkte i `/api`.

## Kandidater til at sende upstream

Disse er små, generelle og ville gøre forken mindre:

- rettelsen i `checkBan`
- at score `0` slår `uaParser` fra
- `model` og `context_length` i `/v1/models`
- titler på samtaler i Responses API
- `force` i `reinspectServer`

Device Flow er stor, men gennemarbejdet og kunne også være interessant for upstream.
