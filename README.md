# Bevy Community Manager

A zero-runtime-dependency TypeScript and Node.js app for Bevy and Google Developer Group (GDG) chapter organizers. Manage events, check-ins, moderation, transcripts, and rich reports from either a **local Web Dashboard** or the **`bevy-manager` CLI**.

> **Start in 30 seconds (no config file needed):**
> ```sh
> npm install && npm run build && npm start
> ```
> Open **`http://127.0.0.1:3847`**, click **Sign in with Bevy OAuth** (or **Continue in Public Mode**), pick your chapter (e.g., `gdg-montreal` / `954`), and explore.

## Documentation Index

- **[Architecture & API Reference](docs/ARCHITECTURE.md)** — How everything connects, module map, all 6 ES modules, OAuth/MCP/Public/Reporting diagrams, HTTP routes, error codes, and security model.
- **[Web Organizer Dashboard Guide](docs/WEB_UI.md)** — Plain-English guide to the 4 tabs, 3-group MCP workflows, `(i)` popovers, dark/light & `fr-CA` switches, session keys, Paid vs. Free reports, and MWG/CSP rules.
- **[UI/UX Review & Change Proposals](docs/UI_UX_REVIEW.md)** — Historical PR #2 UX evaluation and proposal log.

---

## Overview

1. **Bevy Community Assistant MCP Integration (`src/mcp/`)**:
   - Connects over Streamable HTTP (`POST`/`DELETE`, `MCP-Protocol-Version: 2025-03-26`, JSON-RPC 2.0 + `text/event-stream` SSE parsing, `Mcp-Session-Id` tracking, same-origin manual redirect handling up to 2 hops, automatic `401` token refresh & `404` session re-initialization).
   - Authenticates via **OAuth 2.1 + PKCE (`S256`)** with `/agent-setup/prompt.md` discovery, **RFC 9728** Protected Resource Metadata, **RFC 8414 / OIDC** Authorization Server Metadata, **RFC 8707** `resource` binding, **RFC 7591** Dynamic Client Registration (when `oauthClientId` is omitted), and single-flight `refresh_token` locking backed by atomic `0600` POSIX file persistence (`FileTokenStore`).
   - Executes 11 permission-scoped organizer workflows: drafting chapter events, looking up chapter events (including drafts), checking in attendees & reading attendance summaries, reviewing/resolving moderation queues (enriched with moderation counts), reading/updating chapter info, searching community content, listing/summarizing virtual event transcripts (with deterministic local summary fallback), listing organized chapters (`get_my_chapters`), updating events, fetching cloud recordings, and listing/reading analytics dashboards—plus a schema-driven generic MCP tool runner (`callToolByName`).
2. **Bevy Public APIs Integration (`src/public-api/`)**:
   - Strictly unauthenticated HTTP `GET` client (`credentials: 'omit'`, stripping `Authorization`, `Cookie`, `X-API-Key`, `Proxy-Authorization`, and `Set-Cookie`).
   - Supports `/api/chapter/`, `/api/chapter/{chapter}/event/` (with slug-to-ID resolution, `/api/search/chapter/` fallback on 403/404, and `/api/search/event/?chapter_id={id}` fallback on 403/404), `/api/event/`, `/api/event/{id}/speaker/` (with `/people/` fallback), `/api/event/{id}/agenda/`, and `/api/cohosted_event/`, plus visible public `ticketTiers`, `currency`, and `partners`.
   - Enforces strict allowlist normalization (`normalizer.ts`) with zero attendee PII retention and same-origin pagination verification with cycle detection.
3. **Organizer Session API Enrichment & Reporting (`src/organizer-api/`, `src/reporting/`)**:
   - Optional server-RAM `organizerSessionId` (`BEVY_SESSION_ID` or runtime `POST /api/config`) unlocks `/api/ticket/`, `/api/discount/`, `/api/attendee/` (reduced in-memory to aggregate counts, daily registration dates, ticket-type counts, and discount-code counts with zero PII retained), and `/api/order/` (paid vs. open/abandoned checkout recovery value). When absent, public visible tiers are analyzed and OAuth Bearer mode falls back silently on `401`/`403`.
   - Computes 7-section `completenessScorePct`, tier fill/status (`sold-out`, `near-capacity`, `under-utilized`, `healthy`, `unlimited`), discount revenue buckets, promo utilization, daily registration velocity (all-time, 7-day, OLS slope), cap-constrained `Conservative`/`Expected`/`Optimistic` forecast scenarios, weekly milestones, bottlenecks, and a prioritized Strategy Playbook.
   - Exports in four formats: `json`, `markdown`, `csv` (RFC 4180, 31-column `CSV_REPORT_HEADERS`, formula-injection neutralization), and `html` (escaped HTML5 with light/dark `color-scheme`, `text-scale: scale`, KPI cards, pure inline `<svg>` charts/bars, and `http:`/`https:` link validation).

---

## Site & Application Overview

```mermaid
flowchart TD
    subgraph ClientLayer["User Entrypoints"]
        Browser["Web Organizer Dashboard (index.html, styles.css, app.js, modules/*)"]
        CLI["CLI: bevy-manager (auth, public, mcp, report, serve)"]
    end

    subgraph WebUI["Site Navigation & Native Dialogs"]
        Gate["2-Step Onboarding Gate (Step 1 OAuth or Public Mode, Step 2 Chapter Picker or Skip)"]
        Tabs["4 Tabs: Public Explorer, MCP (3 Task Groups + REST), Reports (Paid 4-tab / Free 3-tab), Auth"]
        Dialogs["4 Native Dialogs: detail, chapter-picker, mcp-tool-runner, confirm-action"]
        Gate --> Tabs
        Tabs --> Dialogs
    end

    subgraph ServerLayer["Local Node.js Server (src/web/server.ts)"]
        API["HTTP API & Security Middleware (Strict CSP, CSRF Checks, 1 MB Cap, bevy_oauth_bind)"]
    end

    subgraph Core["Zero-Dependency Core Services (src/)"]
        Config["config.ts (CLI > Env > JSON > Defaults, SSRF Guard)"]
        PublicClient["BevyPublicClient (GET only, credentials omit, PII-free)"]
        OrgClient["BevyOrganizerApiClient (RAM sessionid or OAuth Bearer, PII-free)"]
        OAuth["OAuthClient & Discovery (OAuth 2.1, PKCE S256, DCR)"]
        McpClient["McpClient & OrganizerWorkflowService (11 Workflows + Tool Runner)"]
        Reporting["Reporting & Analytics (aggregator, analytics, json/md/csv/html)"]
    end

    subgraph Storage["Local Storage Boundaries"]
        SessStore["Browser Storage (6 sessionStorage IDs/UI + 2 localStorage theme/lang prefs)"]
        RamSess["Server RAM (organizerSessionId Cookie Only)"]
        TokenFile["FileTokenStore (.bevy-manager/tokens.json, 0600 POSIX)"]
    end

    subgraph Bevy["External Bevy Platform (gdg.community.dev)"]
        BevyPublic["Public REST GET APIs (/api/chapter/, /api/event/, /api/cohosted_event/)"]
        BevyOrg["Organizer REST APIs (/api/ticket/, /api/discount/, /api/attendee/, /api/order/, cohosting)"]
        BevyMcp["Community Assistant MCP (/mcp/community/) & OAuth Endpoints"]
    end

    Browser --> WebUI
    Browser -->|"sessionStorage sync"| SessStore
    Tabs -->|"Fetch /api/*"| API
    CLI --> Core
    API --> Core
    Config --> PublicClient
    Config --> OrgClient
    Config --> OAuth
    Config --> McpClient
    OrgClient -->|"RAM only"| RamSess
    OAuth --> TokenFile
    McpClient --> OAuth
    Reporting --> PublicClient
    Reporting --> OrgClient
    Reporting --> McpClient
    PublicClient --> BevyPublic
    OrgClient --> BevyOrg
    OAuth --> BevyMcp
    McpClient --> BevyMcp
```

---

## Prerequisites & Quickstart

- **Node.js `>= 22.0.0`** (ESM)
- **npm**

### Install, Lint, Typecheck, Build & Test

```sh
npm install
npm run lint
npm run typecheck
npm run build
npm test
```

| Script | Underlying Command | Purpose |
|---|---|---|
| `npm run lint` | `node scripts/lint.mjs` | Runs strict `tsc --noEmit`, recursive `node --check` on `src/web/public/**/*.js` & `scripts/*.mjs`, Web CSP/MWG static checks, and repo hygiene scan (including `docs/` and `AGENTS.md`) |
| `npm run typecheck` | `tsc --noEmit` | Full TypeScript typecheck across `src/**/*.ts` and `test/**/*.ts` |
| `npm run build` | `prebuild` clean + `tsc -p tsconfig.json` + `node scripts/build-assets.mjs` | Wipes `dist/`, compiles TypeScript, and copies `src/web/public/**` (including `modules/`) into `dist/src/web/public/` |
| `npm test` | `npm run build` + `node scripts/run-tests.mjs` | Runs `node --test` across all `dist/test/**/*.test.js` suites using deterministic local mock servers |
| `npm run test:e2e` | `node scripts/e2e-browser.mjs` | Runs the headless Chromium E2E suite against the built server & local mocks (automated in `.github/workflows/ci.yml`) |
| `npm start` | `node dist/src/cli/index.js serve` | Launches the Web Organizer Dashboard & HTTP API server on `http://127.0.0.1:3847` |

### Quickstart (GDG Default Example)

Create a local `.gitignore`d `./bevy-manager.config.json` (recommended default for GDG communities):

```json
{
  "communityUrl": "https://gdg.community.dev"
}
```

Or copy `.env.example` to `.env` (loading with `node --env-file=.env dist/src/cli/index.js ...`), then start the Web Dashboard or run CLI commands against an example GDG chapter such as `gdg-montreal` (chapter ID `954`):

```sh
npm run build
npm start
# Open http://127.0.0.1:3847 in your browser

# Or explore directly via CLI:
node dist/src/cli/index.js public chapter-events gdg-montreal
node dist/src/cli/index.js report chapter gdg-montreal --year 2026 --format markdown
```

> **Note:** In `src/config/config.ts`, `communityUrl` defaults to `undefined` when no JSON config file, environment variable, or `--community-url` flag is supplied. The active local `.gitignore`d `./bevy-manager.config.json` sets `https://gdg.community.dev` as the recommended community target.

---

## Configuration

Configuration is resolved in strict precedence order:
**CLI Flags > Environment Variables > JSON Config File (`BEVY_CONFIG_PATH` / `--config`, else `./bevy-manager.config.json`) > Defaults**.

- If `BEVY_CONFIG_PATH` or `--config` is explicitly provided and missing/invalid JSON, loading fails with `ConfigError('CONFIG_INVALID')`. An absent default `./bevy-manager.config.json` is silently ignored.
- All external HTTP(S) URLs are validated by `validateSafeHttpUrl()` (rejecting embedded `user:pass@` credentials, link-local/cloud metadata hosts `169.254.0.0/16`, `fe80::/10`, `::ffff:169.254.*`, and non-HTTPS non-loopback URLs unless `allowInsecureHttp` is enabled).

### Complete Configuration & Environment Variable Reference (14 Env Vars)

| Config Key (`AppConfig`) | Environment Variable | CLI Flag(s) | Default | Validation & Runtime Mutability |
|---|---|---|---|---|
| *(config file path)* | `BEVY_CONFIG_PATH` | `--config <path>` | `./bevy-manager.config.json` | Optional unless explicitly set. Startup only. |
| `communityUrl` | `BEVY_COMMUNITY_URL` | `--community-url <url>` | `undefined` *(local `.gitignore`d `bevy-manager.config.json` sets `https://gdg.community.dev`)* | `https:` required unless loopback (`localhost`, `127.0.0.1`, `[::1]`) or `allowInsecureHttp`; trailing slash/search/hash stripped. **Mutable via `POST /api/config`.** |
| `mcpEndpoint` | `BEVY_MCP_ENDPOINT` | `--mcp-endpoint <url>` | `undefined` *(discovered via `agentSetupUrl`, else `<communityUrl>/mcp/community/`)* | Validated URL; strips search/hash; normalizes `/mcp/community` to `/mcp/community/`. **Mutable via `POST /api/config`.** |
| `agentSetupUrl` | `BEVY_AGENT_SETUP_URL` | `--agent-setup-url <url>` | `<communityUrl>/agent-setup/prompt.md` *(when `communityUrl` set)* | Validated HTTP(S) URL; auto-updates when `communityUrl` changes unless explicitly overridden. **Mutable via `POST /api/config`.** |
| `oauthClientId` | `BEVY_OAUTH_CLIENT_ID` | `--oauth-client-id <id>` | `undefined` *(triggers RFC 7591 Dynamic Client Registration)* | Non-empty string. **Mutable via `POST /api/config`.** |
| `oauthRedirectUri` | `BEVY_OAUTH_REDIRECT_URI` | `--oauth-redirect-uri <uri>` | `undefined` *(CLI: ephemeral `http://127.0.0.1:<port>/oauth/callback`; Web: `http://127.0.0.1:<port>/api/auth/callback`)* | Validated HTTP(S) URL. **Mutable via `POST /api/config`.** |
| `oauthScopes` | `BEVY_OAUTH_SCOPES` | `--oauth-scopes <scopes>` | `undefined` *(uses server PRM/AS `scopes_supported`)* | Space-delimited string (CLI/Env/JSON) or `string[]` (JSON/runtime patch); deduplicated. **Mutable via `POST /api/config`.** |
| `organizerSessionId` | `BEVY_SESSION_ID` | *(none — server RAM only)* | `undefined` | **Env var or runtime `POST /api/config` RAM only.** Never read from JSON config files, never written to disk, never returned by `sanitizeConfig()` (exposed only as boolean `hasOrganizerSession`). |
| `tokenStorePath` | `BEVY_TOKEN_STORE_PATH` | `--token-store <path>` | `./.bevy-manager/tokens.json` | Resolved relative to `cwd`; atomic temp-file writes with `0600` POSIX permissions. **Immutable at runtime.** |
| `requestTimeoutMs` | `BEVY_REQUEST_TIMEOUT_MS` | `--timeout-ms <ms>` | `15000` | Integer `1000..120000`. **Mutable via `POST /api/config`.** |
| `publicMaxPages` | `BEVY_PUBLIC_MAX_PAGES` | `--max-pages <n>` | `50` | Integer `1..500`. **Mutable via `POST /api/config`.** |
| `serverHost` | `BEVY_SERVER_HOST` | `--host <host>` | `127.0.0.1` | Bind hostname. **Immutable at runtime.** |
| `serverPort` | `BEVY_SERVER_PORT` | `--port <port>` | `3847` | Integer `0..65535`. **Immutable at runtime.** |
| `allowInsecureHttp` | `BEVY_ALLOW_INSECURE_HTTP` | `--allow-insecure-http`, `--no-allow-insecure-http` | `false` | Boolean (`true`/`1`/`yes`, `false`/`0`/`no`). **Mutable via `POST /api/config`.** |

Attempting to modify `tokenStorePath`, `serverHost`, or `serverPort` via `POST /api/config` throws `ConfigError('CONFIG_INVALID')` (`400`).

---

## CLI Reference (`bevy-manager`)

Run via `node dist/src/cli/index.js` or `npx bevy-manager` (after `npm run build`).

### Exit Codes & Global Flags

- **Exit codes**: `0` on success or `--help` / `-h` / `help` / empty arguments (without requiring `communityUrl`); `1` on configuration or runtime errors; `2` on unknown CLI flags or missing flag values.
- **Global config flags** (supported on any command): `--config <path>`, `--community-url <url>`, `--mcp-endpoint <url>`, `--agent-setup-url <url>`, `--oauth-client-id <id>`, `--oauth-redirect-uri <uri>`, `--oauth-scopes <scopes>`, `--token-store <path>`, `--timeout-ms <ms>`, `--max-pages <n>`, `--host <host>`, `--port <port>`, `--allow-insecure-http`, `--no-allow-insecure-http`.
- **Global output/help flags**: `--json` (machine-readable JSON output for stdout and errors), `--help`, `-h`.

### Commands & Subcommands (19 Commands)

#### Authentication (`auth`)
- `auth login [--scopes <space-separated>]` — Runs interactive loopback OAuth 2.1 + PKCE (`S256`) login.
- `auth status` — Displays sanitized OAuth token and endpoint status (safe to run even before `communityUrl` is configured).
- `auth logout` — Clears the stored OAuth token for the active `(communityUrl, mcpEndpoint, clientId, scopes)` key.

#### Public API Explorer (`public` — unauthenticated `GET` only)
- `public chapters [--search <q>] [--page <n>] [--page-size <n>] [--all]` — Lists public chapters.
- `public chapter-events [<chapter> | --chapter <c>] [--status <s>] [--page <n>] [--page-size <n>] [--all]` — Lists public events for a chapter slug or numeric ID (e.g., `gdg-montreal` or `954`).
- `public events [--search <q>] [--status <s>] [--cohosting] [--page <n>] [--page-size <n>] [--all]` — Lists public events across the community.
- `public event [<eventId> | --event <id>]` — Fetches a full `EventSnapshot` (event, chapter, speakers with `/people/` fallback, agenda, and co-hosted events).
- `public cohosts [<eventId> | --event <id>]` — Fetches all pages of co-hosted chapter records for an event.

#### Organizer Assistant MCP Workflows (`mcp` — requires OAuth 2.1 login)
- `mcp tools` — Lists tools exposed by the Community Assistant MCP server (`tools/list`).
- `mcp draft-event --chapter <id> --title <t> --start <iso> [--end <iso>] [--description <d>] [--event-type <type>] [--virtual]` — Creates a draft chapter event.
- `mcp lookup-events --chapter <id> [--status <s>] [--query <q>] [--limit <n>]` — Looks up chapter events (including drafts).
- `mcp checkin --event <id> [--attendee <id> | --registration <id>] [--undo]` — Checks an attendee in (or undoes check-in with `--undo`). Requires `--attendee` or `--registration`.
- `mcp moderation [--chapter <id>] [--status <s>] [--item <id> --decision approve|reject|flag [--note <n>]]` — Lists the moderation queue or resolves an item (`--item` and `--decision` must be supplied together).
- `mcp chapter-info [<chapter> | --chapter <id>] [--title <t>] [--description <d>] [--city <c>] [--state <s>] [--country <co>] [--timezone <tz>] [--website <url>]` — Reads chapter info if no update flags are given; updates chapter info when any update flag is provided.
- `mcp search [<query> | --query <q>] [--chapter <id>] [--types <t1,t2>] [--limit <n>]` — Searches community content via MCP.
- `mcp transcripts [<eventId> | --event <id>] [--summarize] [--transcript-id <id>]` — Lists event transcripts, or summarizes a transcript when `--summarize` or `--transcript-id` is passed (with deterministic local summary fallback if no server summary tool is available).

#### Event & Chapter Reporting (`report`)
- `report event [<eventId> | --event <id>] [--format json|markdown|csv|html] [--out <path>] [--include-mcp]` — Generates a single event report enriched with public snapshot data, optional MCP metrics (`--include-mcp`), and optional Organizer Session API ticketing/forecasting analytics.
- `report chapter [<chapter> | --chapter <c>] [--year <YYYY>] [--format json|markdown|csv|html] [--out <path>] [--include-mcp]` — Generates a chapter rollup report. `--year` validates a 4-digit integer in `1970..2100`. *(Note: `--year` remains supported in the CLI and `/api/reports/chapter/:chapter?year=<YYYY>` HTTP endpoint, while Year filter inputs were intentionally removed from the Web Dashboard UI.)*

#### Web Dashboard Server (`serve`)
- `serve [--host <h>] [--port <p>]` — Starts the Web Organizer Dashboard & HTTP API server until `SIGINT`/`SIGTERM`.

```sh
# Examples
node dist/src/cli/index.js auth login --community-url https://gdg.community.dev
node dist/src/cli/index.js public chapters --search "Montreal"
node dist/src/cli/index.js public chapter-events gdg-montreal --all
node dist/src/cli/index.js mcp lookup-events --chapter 954 --status Draft
node dist/src/cli/index.js report event 128961 --format html --include-mcp --out ./reports/event-128961.html
node dist/src/cli/index.js report chapter gdg-montreal --year 2026 --format csv --out ./reports/gdg-montreal-2026.csv
node dist/src/cli/index.js serve --host 127.0.0.1 --port 3847
```

---

## Web Organizer Dashboard & HTTP API

Start the server (`npm start` or `node dist/src/cli/index.js serve`) and open `http://127.0.0.1:3847`.

### Dashboard Highlights

- **2-Step OAuth & Chapter Onboarding Gate (`#onboarding-gate`)**:
  - Starts with **Step 1 — Bevy OAuth 2.1 + PKCE Sign-In** (auto-configuring `https://gdg.community.dev`, inline error recovery with collapsible advanced options, optional remote callback paste form via `POST /api/auth/complete`, and a **Continue in Public Mode** escape hatch).
  - Once authenticated, advances to **Step 2 — Select Your Chapter** (calls `GET /api/mcp/my-chapters` via `get_my_chapters` first to display **Your Organized Chapters** with role badges, falling back silently to `/api/public/chapters` when empty, unavailable, or searching).
  - Signing out returns cleanly to Step 1.
- **Design Language**: Redesigned UI inspired by `https://developers.google.com/program` and `https://gdg.community.dev/`, featuring a 4-color `.google-accent-bar`, sticky frosted `.site-header` with GDG bracket logo, collapsible `.hero-banner` with quick CTAs (`Open Event Reports`, `Configure Connection`, `Compact Banner`), sticky dismissible `.banner-region` status/error notifications, `withBusyAction()` duplicate-submit/`aria-busy` guards, Material 3 pill buttons/tabs, CSS-tokenized `.svg-*` charts, Google palette tokens, tabular numerals, light/dark `color-scheme`, OS `text-scale: scale`, `forced-colors: active`, and `prefers-reduced-motion` support.
- **Header Badges, Theme/Language Controls & Session Persistence**:
  - Clickable `#badge-community` jumps to Connection & Auth settings; clickable `#badge-chapter` opens the native `<dialog id="chapter-picker-dialog" closedby="any">` quick-switch modal (`Ctrl+K` / `Cmd+K` outside onboarding & open dialogs) to set, search, or clear the active chapter without leaving the current tab; `#badge-auth` shows live MCP OAuth state.
  - Header controls include a **Dark Mode (default) / Light Mode** toggle (`#btn-theme-toggle`, `localStorage` `bevy_manager_theme`) and an **English (default) / French (`fr-CA`)** switcher (`#btn-lang-en` / `#btn-lang-fr`, `localStorage` `bevy_manager_lang`, `470` EN/FR keys in `src/web/public/modules/i18n.js` covering the **main UI**; generated report bodies stay English).
  - `window.sessionStorage` persists **6** public identifiers/UI prefs only (zero secrets): `bevy_manager_session_chapter` (`{ id, slug, title, input }`), `bevy_manager_session_event` (`{ id, title, startDate }`), `bevy_manager_session_community`, `bevy_manager_hero_compact`, `bevy_manager_gate_skip_public`, and `bevy_manager_gate_skip_chapter`.
  - Setting an active chapter (e.g., `gdg-montreal` / `954`) triggers `resolveSessionChapterMetadata()` to populate public chapter inputs with `slug || id || input` and MCP numeric chapter inputs with `id || input || slug`; switching `communityUrl` clears stale chapter/event session state.
- **4 Accessible Workspace Tabs** (full `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation + `#tab=public|mcp|reports|auth` URL hash sync):
  1. **Public Explorer**: Guided cold-start starters (auto-re-rendered when toggling `EN <-> FR`), Chapters Directory (clicking a chapter title sets the active session chapter), Public Events (paginated `20`/page + **Show All**, with **Snapshot** modal via native `<dialog id="detail-dialog" closedby="any">` and **Report** handoff into Event Reports), and inline Event Snapshot & Co-hosts (with **Open in Event Reports** CTA).
  2. **Organizer Assistant (MCP)**: Inline unauthenticated callout (`#mcp-auth-callout`), tool discovery with granted OAuth scopes strip, live filter, scope/status badges (`Ready`, `Missing: <scope>`, `Staff-Only`), and **Run Tool** schema-driven runner (`#mcp-tool-runner-dialog` -> `POST /api/mcp/tools/:toolName/call`), reusable confirmation modal (`#confirm-action-dialog`) for write/destructive actions, prominent **Workflow Result** card (`#mcp-result-card`), Workflows 1–10 organized into **3 collapsible `.mcp-group` task sections** (**Events** open by default, **Attendees & Moderation** collapsed, **Chapter & Media** collapsed), floating **`(i)` technical popovers** (`24x24px` desktop / `44x44px` touch, `Escape` / outside-click close), and a 4th collapsed **Advanced Organizer REST** card (`/api/organizer/events/:id/*` for tickets, discounts, and co-hosting management).
  3. **Event Reports**:
     - Switch between **Single Event Report** and **Chapter Rollup Report**.
     - Integrated **Find & Select Event** subpanel (`#report-event-finder`) inside `#form-reports` with auto-filled active chapter, status filter (`#report-event-search-status`), pagination (**Previous** / **Next** / **Load All Pages**), **Clear Selection**, IME-safe `Enter` handling, and one-click row selection (`#report-selected-event-bar`). Year filter inputs were intentionally removed from the Web UI; **Download Export** uses `fetch()` + `Blob` + `URL.createObjectURL()` so HTTP errors show in-place.
     - **JSON Chapter Rollup Report**: Post-load interactive year-filter pills (`All Years` + available years) recomputing KPIs in memory, plus per-row **Inspect Report** single-event drilldown.
     - **JSON Single Event Report**: Executive KPI strip + 4 instance-scoped accessible nested subtabs with count labels:
       - *Forecast & Strategy*: CSS-tokenized SVG trajectory chart, 4-slider live **What-If Simulator** (with **Reset to Baseline**, dynamic capacity bounds, and free/assumed `$15` baseline unit-price disclosure), bottlenecks, scenarios, tier projections, weekly milestones, and prioritized Strategy Playbook.
       - *Revenue & Discounts*: Discount-rate revenue tables with inline SVG progress bars, tier fill bars, and paid/abandoned order cards.
       - *Tiers & Promo Codes*: Public vs. hidden tier tables, per-tier segmented SVG mix cards (Full/Discounted/Comp), and live promo code search filter with match counter.
       - *Event Details & Program*: Metadata, highlights, speakers, agenda, co-hosts, partners/sponsors, engagement/transcripts, analytics dashboards, warnings, and collapsible Raw JSON payload.
     - **HTML Report Preview**: `renderSafeHtmlReport()` parses server-generated HTML with `DOMParser` and clones nodes exclusively through strict tag/SVG/class (`SAFE_SVG_CLASSES`)/URL allowlists, paired with an **Open in New Tab** toolbar link.
  4. **Connection & Auth**: Ad-hoc runtime configuration (`POST /api/config`) without restarting the server—including RAM-only `organizerSessionId` (`type="password"`, never saved to `sessionStorage` or disk, cleared from the input on submit, with dynamic `#cfg-session-hint`), **Clear Session Cookie**, **Reset to Startup Defaults**, collapsible Advanced Connection Settings, OAuth 2.1 popup sign-in/sign-out/refresh (displaying **Granted OAuth Scopes** in `#auth-status-summary`, with auto-refresh on tab `focus` / `visibilitychange`), and the Active Sanitized Configuration table.

### HTTP API Endpoints (`src/web/server.ts`)

| Method & Path | Query / Body Parameters | Behavior & Notes |
|---|---|---|
| `GET /`, `/index.html`, `/styles.css`, `/app.js`, `/modules/*.js`, `/favicon.ico` | — | Serves dashboard assets (`Cache-Control: no-cache`, `STRICT_CSP_HEADER`), allowlisted ES modules (`dom.js`, `svg-charts.js`, `mcp-catalog.js`, `i18n.js`, `report-views.js`, `validation.js`), and `204` for `/favicon.ico`. |
| `GET /api/health` | — | Returns `{ ok, configured, communityUrl, mcpEndpoint, authenticated, hasOrganizerSession, grantedScopes, redirectUri }` (works before `communityUrl` is set). `redirectUri` defaults to RFC 8252 loopback `http://127.0.0.1:<port>/api/auth/callback` even when bound to a non-loopback `serverHost`. |
| `GET /api/config` | — | Returns `sanitizeConfig(activeConfig)` (`hasOrganizerSession` boolean; zero secrets/tokens). |
| `POST /api/config` | JSON `RuntimeConfigPatch` | Applies mutable runtime config in memory, rebuilds clients, clears pending logins, returns `{ ok, config, health }`. Rejects immutable keys (`tokenStorePath`, `serverHost`, `serverPort`) with `400`. |
| `POST /api/config/reset` | `{}` | Restores server startup configuration and returns `{ ok, config, health }`. |
| `POST /api/auth/login` | Optional `{ scopes }` | Starts OAuth 2.1 + PKCE flow, returns `{ authorizationUrl, state }`, sets `HttpOnly; SameSite=Lax` cookie `bevy_oauth_bind` (10-min TTL). |
| `GET /api/auth/callback` | `state`, `code`, `error`, `error_description` | Verifies single-use `state` and constant-time `bevy_oauth_bind` cookie; renders HTML completion/error page. |
| `POST /api/auth/complete` | `{ callbackUrl }` | Completes OAuth from a pasted remote callback URL; enforces full CSRF checks, single-use `state`, and constant-time `bevy_oauth_bind` cookie. |
| `POST /api/auth/logout` | `{}` | Clears stored OAuth token for active config and closes MCP client. |
| `GET /api/public/chapters` | `search`, `page`, `pageSize`, `allPages` | Read-only proxy (`/api/public/*` returns `405 Method Not Allowed` with `Allow: GET` for non-`GET`). |
| `GET /api/public/chapters/:chapter/events` | `status`, `search`, `year` (`1970..2100` or `all`), `page`, `pageSize`, `allPages` | Defaults to `allPages=true` when `search` or `year` is supplied. |
| `GET /api/public/events` | `search`, `status`, `allowsCohosting`, `year`, `page`, `pageSize`, `allPages` | Community-wide public event search. |
| `GET /api/public/events/:id` | — | Returns full `EventSnapshot`. |
| `GET /api/public/events/:id/cohosts` | — | Returns all pages of co-hosted chapter records. |
| `GET /api/mcp/tools` | — | Lists discovered MCP server tools (`{ tools }`). |
| `GET /api/mcp/my-chapters` | — | Lists chapters the authenticated user organizes via `get_my_chapters` (`{ chapters, source: 'mcp' }`). |
| `POST /api/mcp/tools/:toolName/call` | `{ args?: object }` | Generic schema-driven MCP tool execution against the connected server (CSRF-protected; validates tool exists in live catalog). |
| `POST /api/mcp/workflows/:workflow` | JSON workflow payload | `:workflow` in `draft-event`, `lookup-events`, `checkin` (supports `action: "summary"` / `summaryOnly: true`), `moderation` (enriched with `get_forum_moderation_counts` when available), `chapter-info`, `search`, `transcripts`, `my-chapters`, `update-event`, `recordings`, `analytics-dashboard`, `moderation-counts`. Unknown workflow returns `404 UNKNOWN_WORKFLOW`. |
| `GET /api/organizer/events/:id/tickets` | — | Authenticated REST read of event tickets (`BEVY_SESSION_ID` or OAuth token; `401 AUTH_REQUIRED` otherwise). |
| `GET /api/organizer/events/:id/discounts` | — | Authenticated REST read of event discount codes. |
| `GET /api/organizer/events/:id/cohost-candidates` | — | Authenticated REST list of eligible co-host chapters (`/api/chapters_user_can_add_as_cohost/`). |
| `POST /api/organizer/events/:id/cohosting` | `{ allowsCohosting: boolean }` | Authenticated CSRF-protected `PATCH /api/event/:id/` toggling `allows_cohosting`. |
| `POST /api/organizer/events/:id/cohosts` | `{ chapterIds: (string\|number)[] }` or `{ addAll: true }` | Authenticated CSRF-protected `POST /api/cohosted_event/` or `/api/add_all_chapters_as_event_cohosts/`. |
| `GET /api/reports/event/:id` | `format=json\|markdown\|csv\|html`, `includeMcp=true\|false`, `download=true\|false` | Generates single event report (`attachment` on `download=true`, `csv`, or `markdown`; `inline` otherwise). |
| `GET /api/reports/chapter/:chapter` | `format=json\|markdown\|csv\|html`, `includeMcp=true\|false`, `download=true\|false`, `year=<YYYY>\|all` | Generates chapter rollup report (`year` `1970..2100` or `all`). |

---

## Security & Modern Web Guidance Model

- **Strict Content Security Policy**:
  - Dashboard HTML & OAuth callback (`STRICT_CSP_HEADER`): `default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` with `X-Frame-Options: DENY`.
  - Standalone HTML reports (`REPORT_HTML_CSP_HEADER`): `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'` with `X-Frame-Options: SAMEORIGIN`.
  - Global headers on all responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy: camera=(), geolocation=(), microphone=()`.
- **Zero Unsafe DOM Sinks or Inline Style Mutations**: `scripts/lint.mjs` fails if any `src/web/public/**/*.js` module uses `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `setAttribute('style', ...)`, or `.style.*` mutations.
- **MWG Invariants Enforced by `scripts/lint.mjs`**:
  - `<meta name="color-scheme" content="light dark">` and `<meta name="text-scale" content="scale">` in `index.html`.
  - Native `<dialog id="detail-dialog" closedby="any">`, `<dialog id="chapter-picker-dialog" closedby="any">`, `<dialog id="mcp-tool-runner-dialog" closedby="any">`, and `<dialog id="confirm-action-dialog" closedby="any">` without redundant `role="dialog"` or `aria-modal`.
  - `dialog:modal { overscroll-behavior: contain; }` in `styles.css`, with no `body:has(dialog[open])` scroll locks or `html { font-size: ... }` root overrides.
  - Repository hygiene scan blocking personal user paths, GitHub tokens, and API key literals.
- **CSRF & Login-CSRF Defenses**: All mutating `POST` routes require `Content-Type: application/json`, a `1 MB` max body, trusted `Host` (matching active host & bound port), matching `Origin` (when present), and `Sec-Fetch-Site` rejecting `cross-site` / `same-site`. OAuth login binds single-use `state` to the `HttpOnly; SameSite=Lax` `bevy_oauth_bind` cookie verified via `crypto.timingSafeEqual`.
- **Credential Hygiene**: OAuth tokens are stored in `tokenStorePath` with `0600` POSIX permissions; `organizerSessionId` (`BEVY_SESSION_ID`) lives strictly in server RAM; public API calls use `credentials: 'omit'` and allowlist normalizers.
