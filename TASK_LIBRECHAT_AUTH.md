# Opgave: OAuth 2.0 / Device Flow authentication i LibreChat til lcc CLI

## Baggrund

værktøjet **lcc** (terminal coding agent) kommunikerer med en LibreChat-instans via HTTP. I dag autentificerer lcc sig mod LibreChat med en **statisk API-nøgle** (`LIBRECHAT_API_KEY` eller `apiKey` i `config.json`). Der er ingen brugerstyring forbundet med denne nøgle.

Ønsket er at **LibreChat selv styrer brugere og authentificering**, også når kald foretages via API'et fra eksterne klienter som lcc. Brugeren skal kunne logge ind gennem LibreChat, og lcc skal modtage et token (access token + refresh token), som bruges i alle fremtidige API-kald.

Dette svarer til mønsteret som GitHub CLI (`gh auth login`) og Azure CLI bruger (OAuth 2.0 Device Authorization Grant, RFC 8628).

## Mål

1. En bruger kan køre `lcc auth` (eller lignende) og blive guidet til at godkende sig i en browser mod LibreChat.
2. LibreChat udsteder et **access token** og et **refresh token** til klienten (lcc).
3. lcc gemmer tokenet lokalt og sender det som `Authorization: Bearer <access_token>` i alle kald til LibreChat.
4. Når access token udløber, fornyer lcc det automatisk med refresh token.
5. Hvis refresh også fejler, beder lcc brugeren logge ind igen.
6. Eksisterende statisk API-nøgle (`LIBRECHAT_API_KEY`) skal fortsat virke som fallback, men ikke være påkrævet når OAuth flow er implementeret.

## Krævede ændringer i LibreChat

### 1. Nye endpoints

LibreChat skal udstille følgende endpoints (eksempel på stier, kan tilpasses):

#### A) Start enhedsflow
```
POST /oauth/device/code
Content-Type: application/json

{
  "client_id": "lcc",
  "scope": "openid email"
}
```

**Svar (200):**
```json
{
  "device_code": "string",
  "user_code": "ABCD-1234",
  "verification_uri": "https://librechat.example.com/device",
  "verification_uri_complete": "https://librechat.example.com/device?user_code=ABCD-1234",
  "expires_in": 900,
  "interval": 5
}
```

#### B) Token endpoint (polling)
```
POST /oauth/token
Content-Type: application/json

{
  "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
  "device_code": "string",
  "client_id": "lcc"
}
```

**Svar ved succes (200):**
```json
{
  "access_token": "string",
  "refresh_token": "string",
  "expires_in": 3600,
  "token_type": "Bearer"
}
```

**Svar ved pending (400):**
```json
{
  "error": "authorization_pending"
}
```

#### C) Refresh endpoint
```
POST /oauth/refresh
Content-Type: application/json

{
  "grant_type": "refresh_token",
  "refresh_token": "string",
  "client_id": "lcc"
}
```

**Svar (200):**
```json
{
  "access_token": "string",
  "refresh_token": "string", // valgfri, ny refresh token rotation
  "expires_in": 3600
}
```

#### D) (Valgfri) Revoke endpoint
```
POST /oauth/revoke
```

### 2. Auth-middleware på API-endpoints

Alle eksisterende API-endpoints i LibreChat (fx chat, agents, tools, osv.) skal kunne valideres med enten:
- Eksisterende session-cookie (web-login), eller
- `Authorization: Bearer <access_token>` fra OAuth flowet

Hvis token er gyldigt, identificeres brugeren og requesten køres i den bruger kontekst.

### 3. Brugergrænseflade til enhedsgodkendelse

En side (fx `/device`) hvor brugeren kan:
- Indtaste `user_code` vist af lcc
- Se hvilken klient der anmoder om adgang (fx "lcc CLI")
- Godkende eller afvise adgang
- Se hvilke scopes der anmodes om

## Hvordan lcc vil forbruge det (til orientering)

lcc (separat repo) vil implementere:

1. `lcc auth` — starter device flow, viser `user_code` og åbner browser.
2. Gemmer `access_token`, `refresh_token`, `expires_at` i `~/.config/lcc/config.json`.
3. Hvert API-kald til LibreChat sender `Authorization: Bearer <access_token>`.
4. Ved `401 Unauthorized` forsøger lcc automatisk at forny via `/oauth/refresh`.
5. Hvis refresh fejler, viser lcc fejl og vejleder brugeren til at køre `lcc auth` igen.

## Eksempel på brugerflow

```bash
$ lcc
⚠ Ingen autentificering fundet.
$ lcc auth
Åbn https://librechat.din-virksomhed.dk/device og indtast koden: ABCD-1234
Venter på at du godkender login...
✓ Logget ind. Token gemt.
# Alle fremtidige kald til LibreChat bruger nu access_token automatisk
```

## Acceptkriterier

- [ ] `POST /oauth/device/code` returnerer device_code, user_code, verification_uri
- [ ] `POST /oauth/token` udveksler device_code for access_token + refresh_token
- [ ] `POST /oauth/refresh` fornyer access_token med refresh_token
- [ ] API-endpoints accepterer `Authorization: Bearer <access_token>`
- [ ] Udstedt token knyttes til en eksisterende LibreChat-bruger
- [ ] Ugyldigt eller udløbet token returnerer `401 Unauthorized`
- [ ] Eksisterende statisk API-nøgle (LIBRECHAT_API_KEY) fortsat fungerer som fallback

## Ejer / Ansvar

Denne opgave tilhører **LibreChat-projektet** (backend). lcc-projektet vil implementere klient-siden, når endpoints er tilgængelige.

## Åbne spørgsmål (til afklaring)

- Skal device flow være aktivt som standard, eller kræve en feature-flag / admin-aktivering?
- Hvilke scopes skal understøttes (fx `openid`, `email`, `chat`, `agents`)?
- Skal access tokens have korte levetider (fx 1 time) med refresh rotation?
- Skal der være et dashboard i LibreChat til at se og administrer aktive enheds-tokens?
