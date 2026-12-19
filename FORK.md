# Forskelle mellem tvup/master og LibreChat-AI/LibreChat:main

Analyseret 2026-12-19.

- **Upstream:** `LibreChat-AI/LibreChat:main` = `b3701195f6` (2026-12-15). Samme commit som `upstream/main`; remoten `danny-avila/LibreChat` er det samme repo.
- **Fork:** `tvup/master`, den commit der indeholder denne version af filen.
- **Status:** 110 commits foran, 0 bagud. Forken er fuldt synkroniseret med upstream.
- **Nettodiff:** 117 filer, +7.982 / −26 linjer. 64 filer er nye, 53 er upstream-filer vi har ændret, og ingen upstream-filer er slettet.
- **Siden 2026-12-17** er forskellen skåret fra 136 filer og −842 linjer: ni ændringer af upstreams opførsel er fjernet eller flyttet ud i egne filer, så kun `checkBan` og `uaParser` er tilbage.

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
| **Admin-backend** | Endpoints under `/api/admin/` til dashboard, bannere, samtaler, filer, sessioner, logs, endpoints, MCP (inkl. reinitialize), transaktioner, social mappings, ban-status/violations og impersonation. Impersonation går på tværs af admin- og chat-domænet med en engangskode, der indløses på chat-domænet, og chatten viser et gult banner med "End impersonation" så længe den impersonerer (`impersonate.js`, én linje i `api/server/index.js`). Alle at læse for roller med `ACCESS_ADMIN`; at ændre noget kræver rollen ADMIN. Routerne samles i `api/server/routes/admin/fork.js`, der mountes efter upstreams admin-routes. | `api/server/routes/admin/*`, `packages/api/src/admin/*` |
| **Konti** | Foretrukket navn, liste over tilknyttede konti, admin-styret kobling fra e-mail til konto, og automatisk sammenkobling af konti via verificeret e-mail (`linkVerifiedAccounts: true`) | `api/strategies/socialLogin.js`, `packages/api/src/auth/social.ts`, `api/server/routes/user.js` |
| **TTS** | Cache af oplæsninger på disk på tværs af brugere (`data/tts-cache`, `speech.tts.cacheMaxAgeDays`, 0 slår den fra). Den lægger sig om upstreams `TTSService.prototype.ttsRequest` ved opstart, så `TTSService.js` er upstreams egen. Upstreams `cacheMaxEntries` er noget andet: den gemmer kun i browserfanen | `api/server/services/Files/Audio/ttsCache.js`, to linjer i `api/server/index.js` |
| **Værktøjer** | Billedgenerering med Flux og Atlas Cloud ligger som MCP-servere uden for repoet (`tvup/flux-mcp`, `tvup/atlascloud-mcp`) og er kun konfigureret i `librechat.yaml`. Den tidligere kodefortolker ligger i `tvup/code-shim` og er ikke i brug | – |
| **Responses API** | Nye samtaler får titel fra `metadata.title` eller fra første prompt | `packages/api/src/agents/responses/foreground.ts` |
| **`/v1/models`** | Agenter viser nu også `model` og `context_length` | `api/server/controllers/agents/openai.js`, `packages/data-schemas/src/methods/agent.ts` |
| **Docker** | `docker-compose.yml` er upstreams egen. Forkens mounts, `CONFIG_BYPASS_VALIDATION=true` og deaktiveringen af upstreams `admin-panel` ligger i `docker-compose.fork.yml`; det maskinspecifikke (netværket `ai-network`, `./data`, stien til `atlascloud-mcp`) ligger i den gitignorede `docker-compose.override.yml`. `.env` indlæser dem med `COMPOSE_FILE=docker-compose.yml:docker-compose.fork.yml:docker-compose.override.yml`. | `docker-compose.fork.yml` |
| **Diverse** | Statiske sider `/terms` og `/privacy`, `scripts/upgrade.sh`, `.nvmrc` sat til Node 22, og `ai-tokenizer` som afhængighed i rodens `package.json` | |

## Hvor vi ændrer upstreams opførsel

Her opstår merge-konflikterne ved hver opgradering.

1. **`checkBan`** gemmer kun ban for den nøgle der faktisk er bannet, så et bruger-ban ikke smitter af på en delt IP. Det er en reel fejlrettelse.
2. **`uaParser`** lader en klient, der er logget ind med Device Flow (lc), komme forbi browsertjekket. Alle andre klienter bliver tjekket som hos upstream. lc's `create_image` henter billedet via `/api/files/download`, som ligger efter tjekket.
3. **`routes/admin/users.js`** slår upstreams eget `DELETE /api/admin/users/:id` til (to udkommenterede linjer). Det sletter en bruger med alt, hvad brugeren ejer, og kræver `manage:users`. Forkens sletning af kun kontoen ligger på `DELETE /api/admin/users/:id/account`.

## Ting værd at kigge på

- **`linkVerifiedAccounts: true`** går bevidst imod upstream. Upstream afviser login når e-mailen tilhører en konto hos en anden udbyder, og har en åben branch netop om det sikkerhedsproblem (Google/Microsoft med samme e-mail). Vores version stoler på udbyderens `email_verified`. Det er fint for Google, men værd at overveje for OpenID/Microsoft.
- **Bind mounts:** vi kører upstreams `librechat-dev:latest`-image med vores egne filer lagt ovenpå. Hvis imaget og vores checkout ikke kommer fra samme upstream-commit, kører de mountede filer mod en anden version af resten af koden. Hver ny fil, vi ændrer, skal også tilføjes som mount i `docker-compose.fork.yml`.
- **Adgang til samtaler og logs:** kun ADMIN-rollen kan læse `/api/admin/conversations` (undtagen `/stats`), `/api/admin/logs` (undtagen `/system-info`) og indholdet af andres filer (`/api/admin/files/:id/content`). Andre roller med `ACCESS_ADMIN`, som `JUNIOR_ADMIN`, ser tal, fillister og sessioner, men ikke hvad brugerne har skrevet.
- **Småting:** `impersonate.js` laver Mongoose-opslag direkte i `/api`.

## Kandidater til at sende upstream

Disse er små, generelle og ville gøre forken mindre:

- rettelsen i `checkBan`
- `model` og `context_length` i `/v1/models`
- titler på samtaler i Responses API
- `force` i `reinspectServer`

Device Flow er stor, men gennemarbejdet og kunne også være interessant for upstream.
