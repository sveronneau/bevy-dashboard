# Bevy Community Manager — Architecture & API Reference

> Technical reference for **Bevy Community Manager** (`bevy-manager`), a zero-dependency Node.js (`>= 22.0.0`) ESM / TypeScript application combining unauthenticated Bevy public GET APIs, optional RAM-only organizer analytics endpoints, Community Assistant MCP over Streamable HTTP with OAuth 2.1 + PKCE, multi-format reporting, a CLI, and a strict-CSP Web Organizer Dashboard.

---

## 1. Design Principles & Runtime Boundaries

1. **Zero External Runtime Dependencies**: Uses built-in Node.js `node:http`, `node:crypto`, `node:fs/promises`, `node:path`, `node:url`, and global `fetch` (`AbortSignal.timeout`). Only `typescript` and `@types/node` are devDependencies.
2. **Strict Boundary Separation**:
   - `BevyPublicClient` (`src/public-api/client.ts`) is strictly read-only (`GET` only, `credentials: 'omit'`, restricted auth/cookie headers stripped before dispatch).
   - `BevyOrganizerApiClient` (`src/organizer-api/client.ts`) accesses `/api/ticket/`, `/api/discount/`, `/api/attendee/`, and `/api/order/` using either a **RAM-only** `Cookie: sessionid=...` (`organizerSessionId`) or an OAuth Bearer token (`oauth-api` fallback), reducing attendee rows in memory to anonymous aggregates with zero PII retained.
   - `McpClient` (`src/mcp/client.ts`) and `OAuthClient` (`src/mcp/oauth.ts`) handle Community Assistant MCP sessions and OAuth 2.1 tokens server-side; browser storage never holds access tokens, refresh tokens, or session cookies.
3. **Resilient Degradation**: Single-event snapshots and reports use `Promise.allSettled` and explicit fallbacks (such as `/api/search/chapter/`, `/people/`, slug-to-ID resolution, and deterministic local transcript summarization) so partial upstream failures surface warnings instead of crashing entire reports.
4. **Strict Browser & Transport Security**: The Web server (`src/web/server.ts`) enforces strict Content Security Policy headers, `Host` / `Sec-Fetch-Site` / `Origin` / `Content-Type` CSRF checks, a `1 MB` JSON body cap, and `HttpOnly; SameSite=Lax` Login-CSRF cookie binding (`bevy_oauth_bind`).

---

## 2. Module Architecture & Directory Breakdown

### End-to-End Application Architecture

```mermaid
flowchart TD
    subgraph Client["Browser Static Assets (src/web/public/)"]
        HTML["index.html & styles.css (Tokenized CSS, sticky .top-chrome, Light/Dark, Forced-Colors)"]
        AppJS["app.js (State & Workflow Orchestrator)"]
        ModDom["modules/dom.js (Safe DOM, Fetch, Dialog & Table Helpers)"]
        ModSvg["modules/svg-charts.js (CSS-Tokenized SVGs & DOMParser Allowlist)"]
        ModCat["modules/mcp-catalog.js (MCP Scope Map & Access Classifier)"]
        ModI18n["modules/i18n.js (EN / fr-CA Main UI Keys)"]
        ModReports["modules/report-views.js (Paid/Free Event & Chapter Report Views)"]
        ModVal["modules/validation.js (aria-invalid, aria-describedby & Error Summary)"]
        ModShare["modules/share-summary.js (Copy ID & Share Summary)"]
        ModPub["modules/public-explorer.js (Event Snapshot View)"]
        ModMcpRes["modules/mcp-results.js (Structured MCP Result Renderer)"]
        ModTool["modules/tool-runner.js (Tools List & Schema Runner)"]
        HTML --> AppJS
        AppJS --> ModDom
        AppJS --> ModSvg
        AppJS --> ModCat
        AppJS --> ModI18n
        AppJS --> ModReports
        AppJS --> ModVal
        AppJS --> ModShare
        AppJS --> ModPub
        AppJS --> ModMcpRes
        AppJS --> ModTool
    end

    subgraph Entrypoints["Server & CLI Entrypoints"]
        WebSrv["src/web/server.ts (HTTP Server, CSP, CSRF, /api/* Routes)"]
        CLI["src/cli/index.ts (bevy-manager CLI: auth, public, mcp, report, serve)"]
    end

    subgraph Shared["Configuration & Contracts"]
        Config["src/config/config.ts (Precedence, URL/SSRF Guard, RAM sessionid)"]
        SharedTypes["src/shared/types.ts & src/shared/errors.ts"]
    end

    subgraph Services["Domain Service Modules (src/)"]
        PubApi["src/public-api/ (client.ts, normalizer.ts)"]
        OrgApi["src/organizer-api/client.ts (PII-Free Aggregates & Cohosting)"]
        McpDisc["src/mcp/discovery.ts (prompt.md, PRM, AS Metadata)"]
        McpOAuth["src/mcp/oauth.ts (PKCE S256, DCR, Single-Flight Refresh)"]
        McpStore["src/mcp/token-store.ts (FileTokenStore 0600, MemoryTokenStore)"]
        McpClient["src/mcp/client.ts (Streamable HTTP, JSON-RPC 2.0, SSE)"]
        McpWork["src/mcp/workflows.ts (OrganizerWorkflowService, 11 Workflows + Tool Runner)"]
        RepAgg["src/reporting/aggregator.ts (Event & Chapter Reports, Completeness)"]
        RepAna["src/reporting/analytics.ts (Velocity, OLS, Forecast Scenarios, Playbook)"]
        RepFmt["src/reporting/formatters.ts (json, markdown, csv, html)"]
    end

    subgraph Persist["Local State & Storage"]
        TabStorage["window.sessionStorage (Public IDs & UI Prefs Only)"]
        RamCookie["Server Process RAM (organizerSessionId)"]
        DiskTokens[".bevy-manager/tokens.json (0600 POSIX, Atomic Rename)"]
    end

    subgraph Upstream["External Bevy Platform"]
        PubEndpoints["Public GET APIs (/api/chapter/, /api/event/, /speaker/, /agenda/, /cohosted_event/)"]
        OrgEndpoints["Organizer REST APIs (/api/ticket/, /api/discount/, /api/attendee/, /api/order/, cohosting)"]
        McpEndpoints["MCP Endpoint (/mcp/community/) & OAuth 2.1 Endpoints"]
    end

    AppJS --> TabStorage
    AppJS -->|"JSON / HTML over /api/*"| WebSrv
    WebSrv --> Config
    CLI --> Config
    WebSrv --> PubApi
    WebSrv --> OrgApi
    WebSrv --> McpWork
    WebSrv --> RepAgg
    WebSrv --> RepFmt
    CLI --> PubApi
    CLI --> OrgApi
    CLI --> McpWork
    CLI --> RepAgg
    CLI --> RepFmt

    McpWork --> McpClient
    McpClient --> McpOAuth
    McpOAuth --> McpDisc
    McpOAuth --> McpStore
    McpStore --> DiskTokens
    OrgApi --> RamCookie

    RepAgg --> PubApi
    RepAgg --> OrgApi
    RepAgg --> McpWork
    RepAgg --> RepAna
    RepFmt --> SharedTypes

    PubApi --> PubEndpoints
    OrgApi --> OrgEndpoints
    McpDisc --> McpEndpoints
    McpOAuth --> McpEndpoints
    McpClient --> McpEndpoints
```

```text
src/
├── index.ts                 # Library barrel re-exporting all public modules
├── config/
│   └── config.ts            # Config loader (CLI > Env > JSON > Defaults), URL/SSRF validation,
│                            # sanitizeConfig(), applyRuntimeConfigUpdate()
├── shared/
│   ├── errors.ts            # Typed error hierarchy (BevyManagerError + 5 domain subclasses)
│   └── types.ts             # Shared interfaces for Bevy entities, MCP workflows, analytics, reports
├── public-api/
│   ├── client.ts            # Strictly read-only BevyPublicClient (GET, credentials: 'omit')
│   └── normalizer.ts        # Allowlist normalizers for chapters, events, speakers, agenda, tiers, partners
├── organizer-api/
│   └── client.ts            # BevyOrganizerApiClient (RAM-only sessionid or OAuth Bearer, PII-free reduction)
├── mcp/
│   ├── discovery.ts         # /agent-setup/prompt.md parser, RFC 9728 PRM & RFC 8414 / OIDC AS discovery
│   ├── token-store.ts       # TokenStore, MemoryTokenStore, FileTokenStore (atomic 0600 JSON store)
│   ├── oauth.ts             # OAuth 2.1 + PKCE (S256), RFC 7591 DCR, RFC 8707 resource, single-flight refresh
│   ├── client.ts            # Streamable HTTP MCP client (JSON-RPC 2.0 + SSE + 401/404 recovery)
│   └── workflows.ts         # OrganizerWorkflowService (workflows, my-chapters, update-event, recordings, dashboards, mod counts & tool runner)
├── reporting/
│   ├── aggregator.ts        # buildEventReport() & buildChapterReport() + 7-section completeness scoring
│   ├── analytics.ts         # computeEventTicketingAndForecast() (tiers, discounts, promos, OLS, scenarios, playbook)
│   └── formatters.ts        # formatEventReport() & formatChapterReport() (json, markdown, csv, html)
├── cli/
│   └── index.ts             # bevy-manager CLI entrypoint (auth, public, mcp, report, serve)
└── web/
    ├── server.ts            # Node HTTP server, CSP/CSRF middleware, API proxies, static asset serving
    └── public/
        ├── index.html       # Strict-CSP dashboard markup (4 workspace tabs + native <dialog>)
        ├── styles.css       # Google/GDG-inspired design system, light/dark, forced-colors, MWG rules
        ├── app.js           # Client state & workflow orchestrator importing pure ES modules
        └── modules/
            ├── dom.js       # Safe DOM/URL/fetch/table/dialog primitives
            ├── svg-charts.js # CSS-tokenized SVG charts & DOMParser HTML allowlist sanitizer
            ├── mcp-catalog.js # Live GDG MCP tool scope map & access classifier
            ├── i18n.js      # English (default) / fr-CA main UI translations (470 keys; generated reports stay English)
            ├── report-views.js # Paid (4-tab) / Free (3-tab) Event, Simulator & Chapter rollup views
            ├── validation.js   # Accessible aria-invalid, aria-describedby & focusable error summary
            ├── share-summary.js # Slack/Discord-ready event summary formatter & Copy/Share buttons
            ├── public-explorer.js # Event snapshot view with Copy ID & Share Summary
            ├── mcp-results.js  # Structured MCP workflow result tables & quick actions
            └── tool-runner.js  # Tool discovery table, filter & schema-driven runner dialog
scripts/
├── lint.mjs                 # Strict tsc --noEmit, recursive JS syntax, web CSP/MWG & hygiene scan
├── build-assets.mjs         # Copies src/web/public/* to dist/src/web/public/ during npm run build
├── run-tests.mjs            # Discovers and executes compiled dist/test/**/*.test.js via node --test
└── e2e-browser.mjs          # Headless Chromium E2E test suite (zero external network/credentials)
.github/workflows/
└── ci.yml                   # GitHub Actions CI: lint, typecheck, tests, MWG scan & headless E2E
```

### Module Responsibilities

| Module | Primary Exports | Responsibility |
|---|---|---|
| `src/config/config.ts` | `loadConfig`, `applyRuntimeConfigUpdate`, `sanitizeConfig`, `assertCommunityUrl`, `validateSafeHttpUrl`, `normalizeMcpEndpoint` | Resolves configuration precedence, blocks embedded credentials & link-local/metadata hosts (`169.254.0.0/16`, `fe80::/10`, `::ffff:169.254.*`), enforces HTTPS for non-loopback hosts unless `allowInsecureHttp` is enabled, protects immutable startup keys (`tokenStorePath`, `serverHost`, `serverPort`), and keeps `organizerSessionId` strictly in RAM. |
| `src/shared/errors.ts` | `BevyManagerError`, `ConfigError`, `PublicApiError`, `McpAuthError`, `McpTransportError`, `ReportError` | Machine-readable error codes (`code`), optional HTTP `statusCode`, `retryable` flag, and structured `details`. |
| `src/shared/types.ts` | `BevyChapter`, `BevyEvent`, `EventSnapshot`, `EventReport`, `ChapterEventsReport`, `EventTicketingAnalytics`, `EventForecastAnalytics`, workflow input/output types | Canonical TypeScript contracts shared across public API, organizer API, MCP workflows, reporting, CLI, and web API. |
| `src/public-api/client.ts` | `BevyPublicClient` | Unauthenticated `GET` client with header sanitization, 406/429 retry, same-origin pagination verification, chapter/event/speaker fallbacks, and `getFullEventSnapshot()`. |
| `src/public-api/normalizer.ts` | `normalizeChapter`, `normalizeEvent`, `normalizeSpeaker`, `normalizeAgendaItem`, `normalizeTicketTier`, `normalizePartner`, `normalizeCohostedEvent` | Allowlist-based field extraction tolerating heterogeneous Bevy payloads (camelCase/snake_case, nested objects, multi-day agendas). |
| `src/organizer-api/client.ts` | `BevyOrganizerApiClient` | Authenticated REST client for PII-free analytics (`/api/ticket/`, `/api/discount/`, `/api/attendee/`, `/api/order/`), standalone tickets/discounts reads, and co-hosting management (`/api/chapters_user_can_add_as_cohost/`, `PATCH /api/event/:id/`, `POST /api/cohosted_event/`, `POST /api/add_all_chapters_as_event_cohosts/`). |
| `src/mcp/discovery.ts` | `resolveMcpEndpoint`, `discoverOAuthMetadata`, `parseWwwAuthenticateHeader` | Parses `/agent-setup/prompt.md`, discovers RFC 9728 Protected Resource Metadata and RFC 8414 / OIDC Authorization Server Metadata, and enforces RFC 8707 resource matching. |
| `src/mcp/token-store.ts` | `FileTokenStore`, `MemoryTokenStore`, `buildTokenStoreKey` | Composite-keyed (`[communityUrl, mcpEndpoint, clientIdOrDcr, sortedScopes]`) token persistence with serialized write queue, temp-file write + atomic rename, and `0600` POSIX permissions (`0700` parent directory). |
| `src/mcp/oauth.ts` | `OAuthClient`, `generatePkcePair`, `ensureClientRegistration`, `createAuthorizationRequest`, `exchangeAuthorizationCode` | PKCE `S256`, RFC 7591 Dynamic Client Registration (`token_endpoint_auth_method: 'none'`), loopback CLI login server, web OAuth pending sessions, and single-flight `refreshAccessToken` lock per `(TokenStore, storeKey)`. |
| `src/mcp/client.ts` | `McpClient`, `MCP_PROTOCOL_VERSION` | Streamable HTTP JSON-RPC 2.0 client (`2025-03-26`), SSE parser, same-origin redirect limiter, 401 refresh + 404 session re-init, `tools/list` cursor pagination, and `DELETE` teardown. |
| `src/mcp/workflows.ts` | `OrganizerWorkflowService` | High-level wrappers for organizer workflows (`draftChapterEvent`, `lookupChapterEvents`, `checkInAttendee`, `reviewModerationQueue`, `getChapterInfo`/`updateChapterInfo`, `searchCommunityContent`, `listEventTranscripts`/`summarizeEventTranscript`, `getMyChapters`, `updateChapterEvent`, `getEventRecordings`, `listAnalyticsDashboards`/`getAnalyticsDashboard`, `getModerationCounts`), validated `callToolByName()`, and deterministic local transcript summarization (`buildDeterministicTranscriptSummary`). |
| `src/reporting/aggregator.ts` | `buildEventReport`, `buildChapterReport`, `extractEventYear` | Combines public snapshots, optional MCP metrics/dashboards, and optional organizer REST data into `EventReport` and `ChapterEventsReport` (bounded concurrency `4`). |
| `src/reporting/analytics.ts` | `computeEventTicketingAndForecast`, `isPaidEventAnalytics` | Computes tier fill/revenue, discount buckets, promo utilization, and—for **paid events only** (`price > 0`, revenue `> 0`, paid tickets, or order value)—daily velocity, OLS slope, cap-constrained scenarios, tier projections, weekly milestones, bottlenecks, and strategy playbook. Free-only events omit `forecast` (`undefined`). |
| `src/reporting/formatters.ts` | `formatEventReport`, `formatChapterReport`, `CSV_REPORT_HEADERS` | Renders `json`, `markdown`, `csv` (RFC 4180, 31 columns, formula-injection neutralized), and `html` (escaped HTML5 with Google styling and inline `<svg>` charts/bars). |
| `src/cli/index.ts` | `runCli`, `getCliHelpText` | Parses CLI flags/subcommands (`auth`, `public`, `mcp`, `report`, `serve`), prints text or `--json` output, and manages process exit codes (`0` success, `1` runtime/config error, `2` unknown flag). |
| `src/web/server.ts` | `createWebServer`, `STRICT_CSP_HEADER`, `REPORT_HTML_CSP_HEADER` | Serves static dashboard assets, enforces CSP/CSRF/Login-CSRF policies, exposes `/api/*` endpoints, and manages runtime client rebuilds on `/api/config`. |

---

## 3. Configuration & Precedence Model

`loadConfig()` in `src/config/config.ts` resolves settings in strict precedence order:

**CLI Flags > Environment Variables > JSON Config File (`BEVY_CONFIG_PATH` / `--config`, default `./bevy-manager.config.json`) > Built-in Defaults**

> **Important Workspace Config Note:** `./bevy-manager.config.json` is listed in `.gitignore` and is **not** tracked in Git. When no config file, environment variable, or CLI flag supplies a URL, `communityUrl` defaults to `undefined` (resulting in `CONFIG_MISSING_URL` when a community-scoped command/route is invoked). In the local workspace, `./bevy-manager.config.json` configures `{ "communityUrl": "https://gdg.community.dev" }`, which serves as the recommended platform URL (paired with example chapter `gdg-montreal` / ID `954`).

Key configuration invariants:
- **URL Validation (`validateSafeHttpUrl`)**: Requires `https:` for all non-loopback hosts unless `allowInsecureHttp: true`. Always rejects embedded URL credentials (`user:pass@host`) and link-local/cloud metadata addresses (`169.254.0.0/16`, `fe80::/10`, `::ffff:169.254.*`, `::169.254.*`).
- **RAM-Only `organizerSessionId`**: Read only from `BEVY_SESSION_ID` at startup or patched via `POST /api/config` in memory. It is **never** read from `bevy-manager.config.json`, **never** written to disk, and **never** returned by `sanitizeConfig()` (which exposes only `hasOrganizerSession: boolean`).
- **Runtime Mutability (`applyRuntimeConfigUpdate`)**: Allows live updates via `POST /api/config` for `communityUrl`, `mcpEndpoint`, `agentSetupUrl`, `oauthClientId`, `oauthRedirectUri`, `oauthScopes`, `organizerSessionId`, `requestTimeoutMs` (`1000..120000`), `publicMaxPages` (`1..500`), and `allowInsecureHttp`. Rejects mutations to `tokenStorePath`, `serverHost`, and `serverPort` (`400 CONFIG_INVALID`). Changing `communityUrl` automatically updates `agentSetupUrl` unless an explicit custom `agentSetupUrl` was configured.

### Complete Configuration Reference (`src/config/config.ts`)

| `AppConfig` Key | Environment Variable | CLI Flag(s) | Default | Validation / Bounds & Runtime Mutability |
|---|---|---|---|---|
| *(config path)* | `BEVY_CONFIG_PATH` | `--config` | `./bevy-manager.config.json` | Optional unless explicitly provided; explicit missing or invalid JSON throws `ConfigError('CONFIG_INVALID')`. Startup only. |
| `communityUrl` | `BEVY_COMMUNITY_URL` | `--community-url` | `undefined` (local `.gitignore`d `bevy-manager.config.json` sets `https://gdg.community.dev`) | Validated HTTP(S) URL (`https:` required for non-loopback unless `allowInsecureHttp`); strips search/hash/trailing slash. **Mutable at runtime.** |
| `mcpEndpoint` | `BEVY_MCP_ENDPOINT` | `--mcp-endpoint` | `undefined` (discovered from `agentSetupUrl`, else `<communityUrl>/mcp/community/`) | Validated HTTP(S) URL; strips search/hash and normalizes `/mcp/community` to `/mcp/community/`. **Mutable at runtime.** |
| `agentSetupUrl` | `BEVY_AGENT_SETUP_URL` | `--agent-setup-url` | `<communityUrl>/agent-setup/prompt.md` when `communityUrl` is set | Validated HTTP(S) URL; auto-tracks `communityUrl` changes unless explicitly overridden. **Mutable at runtime.** |
| `oauthClientId` | `BEVY_OAUTH_CLIENT_ID` | `--oauth-client-id` | `undefined` (triggers RFC 7591 Dynamic Client Registration) | Non-empty trimmed string. **Mutable at runtime.** |
| `oauthRedirectUri` | `BEVY_OAUTH_REDIRECT_URI` | `--oauth-redirect-uri` | `undefined` (CLI: ephemeral `http://127.0.0.1:<port>/oauth/callback`; Web: `http://127.0.0.1:<port>/api/auth/callback`) | Validated HTTP(S) URL. **Mutable at runtime.** |
| `oauthScopes` | `BEVY_OAUTH_SCOPES` | `--oauth-scopes` | `undefined` (defaults to server PRM/AS `scopes_supported`) | Space-delimited string (CLI/Env/JSON) or `string[]` (JSON/runtime patch); deduplicated. **Mutable at runtime.** |
| `organizerSessionId` | `BEVY_SESSION_ID` | *(none; RAM only)* | `undefined` | Env var or `POST /api/config` **RAM only**; never read from JSON config, never written to disk, never returned by `sanitizeConfig()`. **Mutable at runtime.** |
| `tokenStorePath` | `BEVY_TOKEN_STORE_PATH` | `--token-store` | `./.bevy-manager/tokens.json` | Resolved relative to `cwd`; atomic temp-write + `0600` POSIX permissions. **Immutable at runtime.** |
| `requestTimeoutMs` | `BEVY_REQUEST_TIMEOUT_MS` | `--timeout-ms` | `15000` (`DEFAULT_REQUEST_TIMEOUT_MS`) | Integer in `1000..120000`. **Mutable at runtime.** |
| `publicMaxPages` | `BEVY_PUBLIC_MAX_PAGES` | `--max-pages` | `50` (`DEFAULT_PUBLIC_MAX_PAGES`) | Integer in `1..500`. **Mutable at runtime.** |
| `serverHost` | `BEVY_SERVER_HOST` | `--host` | `127.0.0.1` (`DEFAULT_SERVER_HOST`) | Non-empty string. **Immutable at runtime.** |
| `serverPort` | `BEVY_SERVER_PORT` | `--port` | `3847` (`DEFAULT_SERVER_PORT`) | Integer in `0..65535`. **Immutable at runtime.** |
| `allowInsecureHttp` | `BEVY_ALLOW_INSECURE_HTTP` | `--allow-insecure-http`, `--no-allow-insecure-http` | `false` | Boolean (`true`/`1`/`yes`, `false`/`0`/`no`). **Mutable at runtime.** |

---

## 4. Core Subsystem Data Flows

### 4.1 OAuth 2.1 + PKCE Discovery, DCR & Single-Flight Token Lifecycle

Implemented in `src/mcp/discovery.ts`, `src/mcp/oauth.ts`, and `src/mcp/token-store.ts`.

```mermaid
flowchart TD
    Start["Start Auth / getValidAccessToken"] --> ResolveEP["resolveMcpEndpoint()"]
    ResolveEP -->|"config.mcpEndpoint set"| NormEP["normalizeMcpEndpoint()"]
    ResolveEP -->|"Not set: GET agentSetupUrl"| PromptMd["Parse /agent-setup/prompt.md for same-origin /mcp/community/"]
    PromptMd -->|"Found or 404 fallback"| NormEP

    NormEP --> CheckStore{"Token in FileTokenStore? (composite key)"}
    CheckStore -->|"Valid (>15s before expiry)"| ReturnTok["Return accessToken"]
    CheckStore -->|"Expiring <=15s & refreshToken"| RefreshLock["Acquire single-flight lock (WeakMap by store + key)"]
    CheckStore -->|"Missing or no refreshToken"| DiscoverPRM["Discover RFC 9728 PRM (.well-known/oauth-protected-resource)"]

    DiscoverPRM -->|"WWW-Authenticate resource_metadata, path-inserted, or root"| ValidateRes["Verify RFC 8707 resource === canonical mcpEndpoint"]
    ValidateRes --> DiscoverAS["Discover RFC 8414 / OIDC AS Metadata"]
    DiscoverAS --> CheckClient{"config.oauthClientId set?"}
    CheckClient -->|"Yes"| BuildAuth["Generate PKCE S256 + state + authorizationUrl"]
    CheckClient -->|"No"| DCR["POST registration_endpoint (RFC 7591, auth_method: none)"]
    DCR --> BuildAuth

    BuildAuth -->|"CLI: ephemeral 127.0.0.1 callback / Web: /api/auth/login + bevy_oauth_bind cookie"| Exchange["POST token_endpoint (authorization_code + code_verifier + resource)"]
    Exchange --> Persist["FileTokenStore.set(): queue -> tmp write -> 0600 chmod -> atomic rename"]
    RefreshLock -->|"POST refresh_token + resource"| Persist
    RefreshLock -->|"401/TOKEN_EXPIRED/AUTH_DENIED"| DeleteTok["Delete stale token from store"]
    Persist --> ReturnTok
```

### 4.2 Streamable HTTP MCP Transport & `OrganizerWorkflowService`

Implemented in `src/mcp/client.ts` and `src/mcp/workflows.ts`.

```mermaid
flowchart TD
    Call["OrganizerWorkflowService method"] --> ToolsCache{"Cached tools list?"}
    ToolsCache -->|"No / forceRefresh"| ListTools["McpClient.listTools() (tools/list cursor pagination, max 20 pages)"]
    ToolsCache -->|"Yes"| ResolveName["resolveToolName(candidates) or hasTool(candidates)"]
    ListTools --> ResolveName
    ResolveName -->|"Missing"| ErrNotFound["Throw McpTransportError MCP_TOOL_NOT_FOUND"]
    ResolveName -->|"Found"| EnsureInit{"McpClient initialized?"}

    EnsureInit -->|"No"| InitLock["Single-flight initialize() -> POST initialize + notifications/initialized"]
    EnsureInit -->|"Yes"| PostCall["POST JSON-RPC 2.0 (MCP-Protocol-Version: 2025-03-26, Mcp-Session-Id)"]
    InitLock --> PostCall

    PostCall --> Redirects["fetchWithManualSameOriginRedirects() (max 2 hops, same-origin + safe URL)"]
    Redirects -->|"HTTP 401"| CheckScope401{"insufficient_scope?"}
    CheckScope401 -->|"Yes"| ErrScope["Throw McpAuthError INSUFFICIENT_SCOPE"]
    CheckScope401 -->|"No & allowAuthRefresh"| DoRefresh["OAuthClient.refreshAccessToken() -> retry once"]
    Redirects -->|"HTTP 404 & hadSessionId"| Reinit{"allowSessionReinit?"}
    Reinit -->|"Yes"| ResetInit["Clear sessionId -> performInitialize() -> retry once"]
    Reinit -->|"No"| ErrSession["Throw McpTransportError MCP_SESSION_INVALID"]
    Redirects -->|"HTTP 200"| ParseCT{"Content-Type?"}
    ParseCT -->|"text/event-stream"| ParseSSE["parseSseResponse() stream reader matching expected request id"]
    ParseCT -->|"application/json"| ParseJSON["parseJsonRpcResponse() single or batch match"]
    ParseSSE --> CheckErr["Check rpc.error / result.isError -> allowlist normalize output"]
    ParseJSON --> CheckErr
```

**Supported `OrganizerWorkflowService` Workflows & Tool Candidate Resolution:**

| Workflow | Service Method(s) | Candidate MCP Tool Names | Notes / Fallbacks |
|---|---|---|---|
| 1. Draft Event | `draftChapterEvent` | `draft_chapter_event`, `create_event_draft`, `draft_event`, `create_event` | Sends both camelCase and snake_case keys (`chapterId`/`chapter_id`, `startDate`/`start_date`, etc.). |
| 2. Look Up Events | `lookupChapterEvents` | `lookup_chapter_events`, `list_chapter_events`, `search_chapter_events`, `get_events`, `search_events` | Normalizes array via `normalizeEventAllowlist`. |
| 3. Check-In & Attendance | `checkInAttendee`, `getEventAttendanceSummary` | Check-in: `check_in_attendee`, `checkin_attendee`<br>Summary: `get_event_attendance`, `list_event_attendees`, `get_attendance_summary`, `get_event_attendees` | If raw attendee rows are returned, aggregates `registeredCount`, `checkedInCount`, daily `registrationDates`, and `ticketTypeBreakdown` in memory while stripping all PII. |
| 4. Moderation Queue | `reviewModerationQueue`, `getModerationCounts` | Resolve: `resolve_moderation_item`, `review_moderation_queue`, `moderate_item`, `resolve_flag`<br>List: `list_moderation_queue`, `review_moderation_queue`, `get_moderation_queue`, `get_flagged_content`<br>Counts: `get_forum_moderation_counts`, `get_moderation_counts` | Supports `approve`, `reject`, `flag` decisions with optional `note`. Enriches listing with optional `counts` (`flagged`, `pending`, `deletionRequests`, `total`) when available. |
| 5. Chapter Info | `getChapterInfo`, `updateChapterInfo` | Read: `get_chapter_info`, `get_chapter`, `get_chapters`<br>Update: `update_chapter_info`, `edit_chapter_info` | Read-only when no update fields are passed; updates when any mutable field is supplied. *(Note: live GDG MCP exposes `get_chapters`, not `update_chapter_info`.)* |
| 6. Community Search | `searchCommunityContent` | `search_community_content`, `search_community`, `search`, `semantic_search` | Supports `query`, `types`, `chapterId`, `limit`. |
| 7. Virtual Transcripts | `listEventTranscripts`, `summarizeEventTranscript` | List: `list_event_transcripts`, `get_event_transcripts`<br>Summarize: `summarize_event_transcript`, `summarize_transcript`<br>Raw fallback: `get_event_transcript`, `fetch_event_transcript`, `read_event_transcript` | If no server summarizer tool exists, fetches raw transcript/segments and runs `buildDeterministicTranscriptSummary()` locally (`source: 'local-fallback'`), extracting speakers, action items (regex-scored), and top 5 takeaways. |
| 8. Update Event | `updateChapterEvent` | `update_event`, `edit_event` | Sends both camelCase and snake_case keys (`eventId`/`event_id`, `startDate`/`start_date`, `allowsCohosting`/`allows_cohosting`, etc.). |
| 9. Recordings | `getEventRecordings` | `get_event_recordings`, `list_event_recordings` | Returns normalized cloud recording metadata (`id`, `title`, `url`, `durationMinutes`, `status`, `createdAt`). |
| 10. Analytics Dashboards | `listAnalyticsDashboards`, `getAnalyticsDashboard` | List: `list_analytics_dashboards`, `get_analytics_dashboards`<br>Rows: `get_analytics_dashboard`, `read_analytics_dashboard` | `listAnalyticsDashboards` captures optional `slug` and returns `[]` silently if unexposed; `getAnalyticsDashboard` returns normalized `{ dashboard, title, columns, rows }`. |
| 11. My Chapters | `getMyChapters` | `get_my_chapters`, `list_my_chapters` | Allowlist-normalized chapter memberships with `role` and `isLead` (strips emails/PII); powers Step 2 of `#onboarding-gate`. |
| *(Generic Tool Runner)* | `callToolByName` | Any tool present in live `listTools()` | Rejects unknown tool names with `404 MCP_TOOL_NOT_FOUND` before invoking `McpClient.callTool()`. |

### 4.3 Strictly Read-Only `BevyPublicClient` & PII-Free `BevyOrganizerApiClient`

```mermaid
flowchart TD
    PublicReq["BevyPublicClient call"] --> StripHeaders["Enforce GET + credentials: omit + strip auth/cookie/x-api-key headers"]
    StripHeaders --> Retry406["Fetch with timeout + retry on 406/429 (Retry-After capped at 3000ms)"]
    Retry406 --> Pagination["fetchPaginated(): verify same-origin next URL + loop Set + publicMaxPages cap"]

    Pagination --> ChapterFB["getChapter / listChapters: on 403/404 fallback to /api/search/chapter/"]
    Pagination --> ChapterEvFB["listChapterEvents: slug->ID resolve + on 403/404 fallback to /api/search/event/?chapter_id=..."]
    Pagination --> SpeakerFB["getEventSpeakers: on 404 on /speaker/, fallback to /people/ & merge with embedded"]
    Pagination --> Snapshot["getFullEventSnapshot(): Promise.allSettled([chapter, speakers, agenda, cohosted]) -> warnings[] on partial fail"]

    OrgReq["BevyOrganizerApiClient.fetchEventAnalyticsData()"] --> AuthMode{"Auth available?"}
    AuthMode -->|"organizerSessionId (RAM)"| CookieAuth["Cookie: sessionid=... (source: organizer-session)"]
    AuthMode -->|"oauthAccessToken"| BearerAuth["Authorization: Bearer ... (source: oauth-api; returns null on 401/403)"]
    AuthMode -->|"Neither"| ReturnNull["Return null"]

    CookieAuth --> FetchTickets["GET /api/ticket/?event=...&format=json"]
    BearerAuth --> FetchTickets
    FetchTickets --> ParallelRest["Promise.allSettled: /api/discount/, /api/attendee/, /api/order/ (all & authorized_for_payment)"]
    ParallelRest --> PiiReduce["reduceAttendeesAggregate() & reduceOrdersSummary() -> counts, daily dates, ticket/promo tallies (zero PII)"]
```

### 4.4 Reporting & Analytics Pipeline

Implemented in `src/reporting/aggregator.ts`, `src/reporting/analytics.ts`, and `src/reporting/formatters.ts`.

```mermaid
flowchart TD
    BuildEv["buildEventReport()"] --> Snap["BevyPublicClient.getFullEventSnapshot()"]
    Snap --> OptMcp{"includeMcp && workflowService?"}
    OptMcp -->|"Yes"| McpFetch["Attendance + Moderation + Transcripts + Analytics Dashboards"]
    OptMcp -->|"No"| OptOrg
    McpFetch --> OptOrg{"organizerSessionId or (includeMcp && oauthToken)?"}
    OptOrg -->|"Yes"| OrgFetch["BevyOrganizerApiClient.fetchEventAnalyticsData()"]
    OptOrg -->|"No"| Analytics
    OrgFetch --> Analytics["computeEventTicketingAndForecast()"]

    Analytics --> Tiers["Tier fill %, status (sold-out / near-capacity >=85% / under-utilized <25% / healthy / unlimited), allocated buffer"]
    Analytics --> Promos["Discount buckets (0% / N% / 100% comp) & promo code utilization / revenue"]
    Analytics --> Velocity["Continuous daily series -> avgDailyRateAll, avgDailyRate7d, OLS slope (n>=3)"]
    Analytics --> Forecast["Cap-constrained projectWithCaps() -> Conservative / Expected / Optimistic, tierProjections, <=16 weeklyMilestones, playbook"]

    Tiers --> Complete["7-Section Completeness Score: eventCore, chapter, speakers, agenda, cohosting, attendance, transcript"]
    Promos --> Complete
    Forecast --> Complete

    Complete --> Format{"formatEventReport / formatChapterReport"}
    Format -->|"json"| OutJson["Pretty-printed JSON"]
    Format -->|"markdown"| OutMd["Markdown tables + highlights + playbook"]
    Format -->|"csv"| OutCsv["RFC 4180, 31-col CSV_REPORT_HEADERS, '=' '+' '-' '@' tab CR formula-prefix neutralized"]
    Format -->|"html"| OutHtml["Escaped HTML5, Google CSS vars, light/dark color-scheme, text-scale, CSS-tokenized .svg-* classes & forced-colors overrides"]
```

For `buildChapterReport()`:
- Validates `year` in `1970..2100` when provided (`ConfigError('CONFIG_INVALID')` otherwise).
- Fetches chapter metadata and all chapter events in parallel (`Promise.allSettled`); collects `metadata.availableYears` across all chapter events before filtering by `year`.
- Aggregates individual event reports using a bounded worker pool (`concurrency = 4`), falling back to embedded event fields (`aggregateEventSnapshot`) if a per-event snapshot fails.
- Computes chapter-level rollups including `totalEvents`, `totalRegistrations`, `totalCheckedIn`, `averageCheckInRatePct`, `totalUniqueSpeakers` (deduplicated by speaker ID and lowercased name), `totalCohostCollaborations`, and `averageCompletenessScorePct`.

---

## 5. HTTP Server & API Endpoint Contracts (`src/web/server.ts`)

### 5.1 Security Headers & Content Security Policy

Every HTTP response from `createWebServer()` includes base hardening headers via `setSecurityHeaders()`:
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `Cross-Origin-Opener-Policy: same-origin-allow-popups`
- `Cross-Origin-Resource-Policy: same-origin`
- `Permissions-Policy: camera=(), geolocation=(), microphone=()`

Route-specific framing and CSP headers:
- **Dashboard static assets (`/`, `/index.html`, `/styles.css`, `/app.js`, `/modules/*.js`) and `/api/auth/callback` HTML**:
  - `X-Frame-Options: DENY`
  - `Content-Security-Policy` (`STRICT_CSP_HEADER`):
    ```text
    default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
    ```
- **Standalone HTML Reports (`GET /api/reports/event/:id?format=html`, `GET /api/reports/chapter/:chapter?format=html`)**:
  - `X-Frame-Options: SAMEORIGIN`
  - `Content-Security-Policy` (`REPORT_HTML_CSP_HEADER`):
    ```text
    default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'
    ```
- **Caching**: Static assets use `Cache-Control: no-cache`; all `/api/*` JSON responses, OAuth callbacks, and report outputs use `Cache-Control: no-store`.

### 5.2 CSRF & Login-CSRF Protections

Every mutating `POST` route (`/api/config`, `/api/config/reset`, `/api/auth/login`, `/api/auth/complete`, `/api/auth/logout`, `/api/mcp/tools/:toolName/call`, `/api/mcp/workflows/:workflow`, `/api/organizer/events/:id/cohosting`, `/api/organizer/events/:id/cohosts`) runs `validatePostCsrf(req)` and `readJsonBody(req)`:
1. **`Host` Validation (`403 CSRF_INVALID_HOST`)**: Permits only `127.0.0.1`, `localhost`, `[::1]`, `::1`, or the configured non-wildcard `serverHost`, and verifies the port (when specified) matches the listening server port.
2. **`Sec-Fetch-Site` Check (`403 CSRF_SEC_FETCH_SITE`)**: Rejects `cross-site` and `same-site` requests.
3. **`Origin` Check (`403 CSRF_INVALID_ORIGIN` / `403 CSRF_CROSS_ORIGIN`)**: When an `Origin` header is present, it must parse cleanly and match the validated `Host` origin exactly.
4. **`Content-Type` Check (`415 UNSUPPORTED_MEDIA_TYPE`)**: Requires `application/json` (ignoring charset parameters).
5. **Body Cap (`413 PAYLOAD_TOO_LARGE`, `400 INVALID_JSON`)**: Streams request body up to `MAX_JSON_BODY_BYTES = 1 MB` (`1048576` bytes) and requires a JSON object (empty body defaults to `{}`).

**Login-CSRF (`bevy_oauth_bind`)**:
- `POST /api/auth/login` generates a 32-byte random `bindingToken` paired with the single-use `state` (10-minute TTL, cleared whenever `/api/config` or `/api/config/reset` runs) and sets `Set-Cookie: bevy_oauth_bind=<encoded>; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`.
- `GET /api/auth/callback` and `POST /api/auth/complete` (remote callback paste fallback) consume `pendingLogins.get(state)` on first sight, verify `bevy_oauth_bind` using `crypto.timingSafeEqual`, and clear the cookie (`Max-Age=0`) on every outcome.
- `getEffectiveRedirectUri()` defaults to RFC 8252 loopback `http://127.0.0.1:<port>/api/auth/callback` even when `serverHost` is a non-loopback LAN IP, unless an explicit `oauthRedirectUri` (e.g., an `https://` proxy URL) is configured.

### 5.3 Complete Route Reference

#### Static Assets

| Method & Path | Response | Notes |
|---|---|---|
| `GET /`, `GET /index.html` | `200 text/html; charset=utf-8` | Serves dashboard HTML with `STRICT_CSP_HEADER` and `Cache-Control: no-cache`. |
| `GET /styles.css` | `200 text/css; charset=utf-8` | Serves dashboard stylesheet with `STRICT_CSP_HEADER`. |
| `GET /app.js` | `200 application/javascript; charset=utf-8` | Serves ES module client entrypoint with `STRICT_CSP_HEADER`. |
| `GET /modules/dom.js`, `/modules/svg-charts.js`, `/modules/mcp-catalog.js`, `/modules/i18n.js`, `/modules/report-views.js`, `/modules/validation.js`, `/modules/share-summary.js`, `/modules/public-explorer.js`, `/modules/mcp-results.js`, `/modules/tool-runner.js` | `200 application/javascript; charset=utf-8` | Serves all 10 allowlisted browser ES modules (`nosniff`, zero path traversal). |
| `GET /favicon.ico` | `204 No Content` | Prevents load-time console 404 requests. |

#### Health & Runtime Configuration

| Method & Path | Request Body / Query | Response (`200 OK`) | Error Cases |
|---|---|---|---|
| `GET /api/health` | — | `{ ok: true, configured, communityUrl, mcpEndpoint, authenticated, hasOrganizerSession, grantedScopes, redirectUri }` | Works even when `communityUrl` is unconfigured (`configured: false`). |
| `GET /api/config` | — | Sanitized `AppConfig` (`hasOrganizerSession` boolean; excludes `organizerSessionId` and OAuth tokens). | — |
| `POST /api/config` | JSON `RuntimeConfigPatch` (`communityUrl`, `mcpEndpoint`, `agentSetupUrl`, `oauthClientId`, `oauthRedirectUri`, `oauthScopes`, `organizerSessionId`, `requestTimeoutMs`, `publicMaxPages`, `allowInsecureHttp`) | `{ ok: true, config, health }` — rebuilds server runtime clients and clears pending OAuth logins. | `400 CONFIG_INVALID`, `403 CSRF_*`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`. |
| `POST /api/config/reset` | `{}` | `{ ok: true, config, health }` — restores initial startup `AppConfig`. | `403 CSRF_*`, `413`, `415`. |

#### OAuth 2.1 Endpoints

| Method & Path | Request Body / Query | Response | Error Cases |
|---|---|---|---|
| `POST /api/auth/login` | Optional `{ scopes?: string[] \| string }` | `200 { authorizationUrl, state }` + `Set-Cookie: bevy_oauth_bind=...` | `400 CONFIG_MISSING_URL`, `502 AUTH_DISCOVERY_FAILED`, `403 CSRF_*`, `413`, `415`. |
| `GET /api/auth/callback` | Query: `state`, `code`, `error`, `error_description` | `200 text/html` (`renderCallbackHtml`) + clears `bevy_oauth_bind` cookie. | `400` missing state / exchange error, `403` invalid/expired state or missing/mismatched `bevy_oauth_bind`. |
| `POST /api/auth/complete` | `{ callbackUrl: string }` | `200 { ok: true, authenticated: true, mcpEndpoint, health }` + clears `bevy_oauth_bind` cookie. | `400 CONFIG_INVALID` / missing state, `403 CSRF_*` or invalid/expired state or missing/mismatched `bevy_oauth_bind`, `413`, `415`. |
| `POST /api/auth/logout` | `{}` | `200 { ok: true, authenticated: false }` — deletes stored token and closes MCP client session. | `403 CSRF_*`, `413`, `415`. |

#### Public API Proxy (`/api/public/*`)

All `/api/public/*` routes reject non-`GET` methods with `405 METHOD_NOT_ALLOWED` and `Allow: GET`, and require `communityUrl` (`400 CONFIG_MISSING_URL` if unset).

| Method & Path | Query Parameters | Response (`200 OK`) |
|---|---|---|
| `GET /api/public/chapters` | `search`, `page` (`>=1`), `pageSize` (`>=1`), `allPages` (`true\|false\|1\|0`) | `PaginatedResult<BevyChapter>` |
| `GET /api/public/chapters/:chapter/events` | `status`, `search`, `year` (`1970..2100` or `all`), `page`, `pageSize`, `allPages` (defaults to `true` when `search` or `year` is supplied) | `PaginatedResult<BevyEvent>` |
| `GET /api/public/events` | `search`, `status`, `allowsCohosting` (`true\|false\|1\|0`), `year` (`1970..2100` or `all`), `page`, `pageSize`, `allPages` | `PaginatedResult<BevyEvent>` |
| `GET /api/public/events/:id` | — | `EventSnapshot` (`event`, `chapter`, `speakers`, `agenda`, `cohostedEvents`, `warnings`) |
| `GET /api/public/events/:id/cohosts` | — | `PaginatedResult<BevyCohostedEvent>` (fetches `allPages: true`) |

#### MCP Proxy (`/api/mcp/*`)

Requires `communityUrl` and a valid OAuth token (returns `401 AUTH_REQUIRED` if unauthenticated).

| Method & Path | Request Body / Params | Response (`200 OK`) |
|---|---|---|
| `GET /api/mcp/tools` | — | `{ tools: McpToolDefinition[] }` (forces fresh `tools/list`) |
| `GET /api/mcp/my-chapters` | — | `{ chapters: MyChapterMembership[], source: 'mcp' }` |
| `POST /api/mcp/tools/:toolName/call` | Optional `{ args: Record<string, unknown> }` | `{ toolName, result: McpToolCallResult }` (validates tool exists in live catalog; CSRF-protected) |
| `POST /api/mcp/workflows/draft-event` | Required: `chapterId`, `title`, `startDate`; Optional: `endDate`, `description`, `isVirtual`, `eventType` | `DraftEventResult` |
| `POST /api/mcp/workflows/lookup-events` | Required: `chapterId`; Optional: `status`, `query`, `limit` | `{ events: BevyEvent[] }` |
| `POST /api/mcp/workflows/checkin` | Required: `eventId`; Either `action: "summary"` / `summaryOnly: true`, OR `attendeeId` / `registrationId` + optional `checkedIn` (default `true`) | `AttendanceSummary` or `CheckInResult` |
| `POST /api/mcp/workflows/moderation` | Optional: `chapterId`, `status`, `itemId`, `decision` (`approve\|reject\|flag`), `note` | `ModerationQueueResult` (includes optional `counts: ModerationCounts` from `get_forum_moderation_counts`) |
| `POST /api/mcp/workflows/chapter-info` | Required: `chapterId`; Optional updates: `title`, `description`, `city`, `state`, `country`, `timezone`, `website` | `BevyChapter` |
| `POST /api/mcp/workflows/search` | Required: `query`; Optional: `types` (`string[]` or comma-separated `string`), `chapterId`, `limit` | `CommunitySearchResult` |
| `POST /api/mcp/workflows/transcripts` | Required: `eventId`; Optional: `transcriptId`, `summarize` (`boolean`), `action: "summarize"` | `TranscriptSummary` (if `summarize`, `action === "summarize"`, or `transcriptId` provided) else `{ eventId, transcripts: TranscriptListing[] }` |
| `POST /api/mcp/workflows/my-chapters` | `{}` | `{ chapters: MyChapterMembership[], source: 'mcp' }` |
| `POST /api/mcp/workflows/update-event` | Required: `eventId`; Optional: `title`, `description`, `startDate`, `endDate`, `status`, `isVirtual`, `allowsCohosting`, `eventType` | `BevyEvent` |
| `POST /api/mcp/workflows/recordings` | Required: `eventId` | `{ eventId, recordings: EventRecording[] }` |
| `POST /api/mcp/workflows/analytics-dashboard` | Optional: `dashboard` / `slug` / `id`, `chapterId` | `AnalyticsDashboardData` (when `dashboard` provided) else `{ dashboards: AnalyticsDashboardSummary[] }` |
| `POST /api/mcp/workflows/moderation-counts` | `{}` | `ModerationCounts` |
| `POST /api/mcp/workflows/:other` | — | `404 UNKNOWN_WORKFLOW` |

#### Authenticated Organizer REST Proxy (`/api/organizer/*`)

Separate from read-only `/api/public/*`. Requires either a RAM-only `BEVY_SESSION_ID` cookie or a valid OAuth token (returns `401 AUTH_REQUIRED` otherwise). All `POST` routes enforce full CSRF checks.

| Method & Path | Request Body / Params | Response (`200 OK`) |
|---|---|---|
| `GET /api/organizer/events/:id/tickets` | — | `{ eventId, tickets: BevyTicketTier[] }` |
| `GET /api/organizer/events/:id/discounts` | — | `{ eventId, discounts: OrganizerDiscountRecord[] }` |
| `GET /api/organizer/events/:id/cohost-candidates` | — | `{ eventId, chapters: CohostCandidateChapter[] }` |
| `POST /api/organizer/events/:id/cohosting` | `{ allowsCohosting: boolean }` | `OrganizerCohostResult` (`PATCH /api/event/:id/`) |
| `POST /api/organizer/events/:id/cohosts` | `{ chapterIds: (string\|number)[] }` or `{ addAll: true }` | `OrganizerCohostResult` (`POST /api/cohosted_event/` or `/api/add_all_chapters_as_event_cohosts/`) |

#### Reports (`/api/reports/*`)

| Method & Path | Query Parameters | Response & Headers |
|---|---|---|
| `GET /api/reports/event/:id` | `format` (`json\|markdown\|csv\|html`, default `json`), `includeMcp` (`true\|false`), `download` (`true\|false`) | `200` formatted report (`event-<id>-report.<ext>`). Passes `organizerApiClient` and (when `includeMcp=true`) `oauthAccessToken`. |
| `GET /api/reports/chapter/:chapter` | `format` (`json\|markdown\|csv\|html`, default `json`), `includeMcp` (`true\|false`), `download` (`true\|false`), `year` (`1970..2100` or `all`) | `200` formatted report (`chapter-<chapter>[-<year>]-report.<ext>`). |

`Content-Disposition` is set to `attachment; filename="..."` when `download=true`, `format=csv`, or `format=markdown`, and `inline; filename="..."` otherwise. `format=html` applies `X-Frame-Options: SAMEORIGIN` and `REPORT_HTML_CSP_HEADER`.

### 5.4 Error Code & HTTP Status Mapping (`mapErrorToStatus`)

All API errors serialize as `{ "error": { "code": "<CODE>", "message": "<MESSAGE>" } }`:

| Error Class (`src/shared/errors.ts`) | Error Codes | HTTP Status |
|---|---|---|
| `ConfigError` | `CONFIG_INVALID`, `CONFIG_MISSING_URL` | `400` |
| `ReportError` | `REPORT_DATA_UNAVAILABLE` (`404`), `REPORT_FORMAT_INVALID` (`400`) | `404` / `400` |
| `PublicApiError` | `PUBLIC_API_METHOD_FORBIDDEN` (`405`), `PUBLIC_API_HTTP_ERROR`, `PUBLIC_API_PARSE_ERROR`, `PUBLIC_API_PAGINATION_LOOP`, `PUBLIC_API_CROSS_ORIGIN_NEXT` | `405` / upstream `4xx-5xx` / `502` |
| `McpAuthError` | `AUTH_REQUIRED` (`401`), `TOKEN_EXPIRED` (`401`), `AUTH_DISCOVERY_FAILED` (`502`), `AUTH_DENIED` (`403`), `AUTH_STATE_MISMATCH` (`403`), `INSUFFICIENT_SCOPE` (`403`) | `401` / `502` / `403` |
| `McpTransportError` | `MCP_TOOL_NOT_FOUND` (`404`), `MCP_TOOL_DENIED` (`403`), `MCP_HTTP_ERROR`, `MCP_PROTOCOL_ERROR`, `MCP_TOOL_FAILED`, `MCP_SESSION_INVALID` | `404` / `403` / `statusCode` / `502` |
| `BevyManagerError` (HTTP & Organizer API) | `PAYLOAD_TOO_LARGE` (`413`), `INVALID_JSON` (`400`), `CSRF_*` (`403`), `UNSUPPORTED_MEDIA_TYPE` (`415`), `METHOD_NOT_ALLOWED` (`405`), `NOT_FOUND` (`404`), `UNKNOWN_WORKFLOW` (`404`), `INVALID_URL` (`400`), `ORGANIZER_API_HTTP_ERROR` (upstream `4xx-5xx`) | Explicit `statusCode` |
| Unhandled Error | `INTERNAL_ERROR` | `500` |

---

## 6. Build, Lint & Verification Pipeline

- `npm run lint` (`scripts/lint.mjs`): Runs strict `tsc --noEmit -p tsconfig.json`, recursive `node --check` on `src/web/public/**/*.js` and `scripts/*.mjs`, Web CSP/MWG static checks (including `.style.*` and `.banner[hidden]`), and a repository hygiene scan (including `docs/` and `AGENTS.md`) rejecting personal user paths, GitHub tokens, and Gemini API keys.
- `npm run typecheck`: Runs `tsc --noEmit`.
- `npm run build`: Runs `prebuild` (removes stale `dist/`), compiles TypeScript to `dist/`, and runs `postbuild` (`scripts/build-assets.mjs`), copying `src/web/public/**` (including `modules/`) into `dist/src/web/public/`.
- `npm test`: Runs `pretest` (`npm run build`) and executes `scripts/run-tests.mjs` via `node --test` against all `dist/test/**/*.test.js` suites.
- `npm run test:e2e` (`scripts/e2e-browser.mjs`): Launches headless Chromium against the built server and local mock servers with zero external credentials; automated on every push/PR to `main` via `.github/workflows/ci.yml`.
