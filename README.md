# Bevy Community Manager

A production TypeScript and Node.js application for Bevy chapter organizers integrating the **Bevy Community Assistant MCP server**, **Bevy public read-only HTTP GET APIs**, and **detailed event & chapter reporting**, delivered with both a CLI (`bevy-manager`) and an accessible, CSP-hardened Web Organizer Dashboard.

## Overview

Bevy Community Manager unifies three core organizer capabilities in a single zero-runtime-dependency Node.js application:

1. **Bevy Community Assistant MCP Integration**: Connects over Streamable HTTP (`POST`/`DELETE` + JSON-RPC 2.0 + SSE) with OAuth 2.1 + PKCE (`S256`) sign-in, RFC 9728 Protected Resource Metadata & RFC 8414/OIDC Authorization Server discovery, RFC 8707 `resource` binding, and RFC 7591 Dynamic Client Registration. Supports all seven organizer workflows strictly within the signed-in organizer's permissions:
   - Drafting chapter events
   - Looking up chapter events (including drafts)
   - Checking in attendees & reading aggregate attendance summaries
   - Reviewing and resolving moderation queues
   - Reading and updating chapter information
   - Searching community content
   - Listing and summarizing virtual event transcripts (with deterministic local summary fallback)
2. **Bevy Public APIs Integration**: Unauthenticated, strictly read-only HTTP `GET` client for public chapter directories (`/api/chapter/`), chapter events (`/api/chapter/{chapter}/event/`), public events (`/api/event/`), speaker profiles (`/api/event/{id}/speaker/` and `/people/`), agendas (`/api/event/{id}/agenda/`), and co-hosted events (`/api/cohosted_event/`), using strict allowlist projection and same-origin pagination guards.
3. **Detailed Event & Chapter Reporting**: Aggregates public and optional MCP organizer data into structured metrics, completeness scoring, and four export formats (`json`, `markdown`, `csv`, `html`).

## Prerequisites

- **Node.js `>= 22.0.0`** (ESM)
- **npm** (for TypeScript build and running tests)

## Installation & Build

```sh
npm install
npm run lint
npm run typecheck
npm run build
```

## Configuration

Configuration is resolved in strict precedence order:
**CLI Flags > Environment Variables > JSON Config File (`BEVY_CONFIG_PATH` or `./bevy-manager.config.json`) > Defaults**.

| Config Key | Environment Variable | CLI Flag | Default | Notes |
|---|---|---|---|---|
| `communityUrl` | `BEVY_COMMUNITY_URL` | `--community-url` | *(required for live calls)* | `https://` required unless loopback or `allowInsecureHttp` |
| `mcpEndpoint` | `BEVY_MCP_ENDPOINT` | `--mcp-endpoint` | Discovered via `/agent-setup/prompt.md`, else `<communityUrl>/mcp/community/` | Canonical endpoint URL |
| `agentSetupUrl` | `BEVY_AGENT_SETUP_URL` | `--agent-setup-url` | `<communityUrl>/agent-setup/prompt.md` | Agent setup markdown URL |
| `oauthClientId` | `BEVY_OAUTH_CLIENT_ID` | `--oauth-client-id` | *(Dynamic Client Registration)* | Optional pre-registered client ID |
| `oauthRedirectUri` | `BEVY_OAUTH_REDIRECT_URI` | `--oauth-redirect-uri` | Ephemeral loopback callback | Derived from bound port in CLI/Web |
| `oauthScopes` | `BEVY_OAUTH_SCOPES` | `--oauth-scopes` | *(Server `scopes_supported`)* | Space-delimited scopes |
| `tokenStorePath` | `BEVY_TOKEN_STORE_PATH` | `--token-store` | `./.bevy-manager/tokens.json` | OAuth token cache (`0600` on POSIX) |
| `requestTimeoutMs` | `BEVY_REQUEST_TIMEOUT_MS` | `--timeout-ms` | `15000` | Integer `1000..120000` |
| `publicMaxPages` | `BEVY_PUBLIC_MAX_PAGES` | `--max-pages` | `50` | Integer `1..500` |
| `serverHost` | `BEVY_SERVER_HOST` | `--host` | `127.0.0.1` | Web dashboard bind host |
| `serverPort` | `BEVY_SERVER_PORT` | `--port` | `3847` | Web dashboard bind port (`0..65535`) |
| `allowInsecureHttp` | `BEVY_ALLOW_INSECURE_HTTP` | `--allow-insecure-http` | `false` | Local non-loopback HTTP testing only |
| `organizerSessionId` | `BEVY_SESSION_ID` | *(Runtime RAM only)* | *(optional)* | Optional Bevy `sessionid` cookie in server RAM; unlocks hidden tiers, promo codes, registration velocity, and orders |

Copy `.env.example` to `.env` (or create `./bevy-manager.config.json`) to configure your Bevy community without storing any credentials in source control.

## Bevy Community Assistant MCP & OAuth Setup

1. Configure `BEVY_COMMUNITY_URL=https://your-community.example.com`.
2. Authenticate using either the CLI (`auth login`) or the Web Dashboard (**Connection & Auth** tab):
   - Discovers the MCP endpoint from `/agent-setup/prompt.md` (or uses `BEVY_MCP_ENDPOINT`).
   - Resolves OAuth Protected Resource Metadata (RFC 9728) and Authorization Server Metadata (RFC 8414 / OIDC).
   - Performs RFC 7591 Dynamic Client Registration when `oauthClientId` is omitted.
   - Runs OAuth 2.1 Authorization Code + PKCE (`S256`) with `resource` binding (RFC 8707).
   - Caches tokens keyed by `(communityUrl, mcpEndpoint, clientId, scopes)` with single-flight `refresh_token` handling.
3. All MCP operations run strictly under the organizer's token permissions. `401`/`403`/`insufficient_scope` responses fail cleanly without privilege escalation or unauthenticated fallback.

## Bevy Public APIs

`BevyPublicClient` sends **strictly unauthenticated `GET` requests** (`credentials: 'omit'`, stripping any `Authorization`, `Cookie`, or `X-API-Key` headers):
- `GET /api/chapter/` & `GET /api/chapter/{chapter}/`
- `GET /api/chapter/{chapter}/event/`
- `GET /api/event/` & `GET /api/event/{id}/`
- `GET /api/event/{id}/speaker/` (with `/people/` fallback)
- `GET /api/event/{id}/agenda/`
- `GET /api/cohosted_event/` & `GET /api/cohosted_event/{id}/`

All responses pass through strict allowlist normalizers (`src/public-api/normalizer.ts`) so attendee PII cannot pass through, and pagination `next` links are verified same-origin.

## Detailed Event Reporting

Reports combine public event snapshots (including visible ticket tiers, currency, and sponsors/partners) with optional MCP metrics (`--include-mcp` / `includeMcp=true`) and optional server-side Organizer Session API analytics (`BEVY_SESSION_ID` or RAM-only runtime configuration):
- **Event Metrics**: Format (`virtual`, `in-person`, `hybrid`, `unknown`), duration minutes, speaker counts/bios/companies, agenda session counts/scheduled minutes/stages, co-host chapter count & registrations, capacity utilization %, check-in rate %, no-show count, moderation pending count, transcript summary/takeaways, partners/sponsors, and a 7-section completeness score (`completenessScorePct`).
- **Ticketing, Revenue & Forecasting Analytics**: Ticket tier breakdown (including hidden/access-code tiers when organizer session is present), venue capacity vs. tier-allocated buffer, discount-rate revenue buckets, promo code utilization & revenue, paid/abandoned order totals, daily registration velocity with 7-day/all-time pace & OLS trend, cap-constrained Conservative/Expected/Optimistic forecast scenarios, weekly trajectory milestones, bottleneck alerts, and a prioritized Strategy Playbook.
- **Chapter Rollup Metrics**: Total events, event start dates, total registrations, total checked-in, average check-in rate %, deduplicated unique speakers, total co-host collaborations, and average completeness score.
- **Export Formats**:
  - `json`: Structured `EventReport` / `ChapterEventsReport` JSON (rendered in the dashboard across interactive KPI cards, SVG trajectory & bar charts, live What-If Simulator sliders, and filterable tier/promo tables)
  - `markdown`: Human-readable report with overview, ticketing/revenue, forecast/playbook, partners, highlights, and warnings
  - `csv`: RFC 4180 31-column CSV with spreadsheet formula-injection neutralization
  - `html`: Standalone escaped HTML5 report with `<meta name="color-scheme" content="light dark">`, `<meta name="text-scale" content="scale">`, KPI cards, pure inline `<svg>` charts/bars, and `http:`/`https:` URL validation (`script-src 'none'`)

## CLI Usage

Run via `node dist/src/cli/index.js` or `npx bevy-manager` (after `npm run build`):

```sh
# Help (works without BEVY_COMMUNITY_URL)
node dist/src/cli/index.js --help

# Authenticate to Community Assistant MCP
node dist/src/cli/index.js auth login --community-url https://community.example.com
node dist/src/cli/index.js auth status --community-url https://community.example.com
node dist/src/cli/index.js auth logout --community-url https://community.example.com

# Explore Public APIs (no auth required)
node dist/src/cli/index.js public chapters --search "San Francisco"
node dist/src/cli/index.js public chapter-events sf-cloud-builders
node dist/src/cli/index.js public events --status Published --cohosting
node dist/src/cli/index.js public event 5001
node dist/src/cli/index.js public cohosts 5001

# Run Organizer MCP Workflows
node dist/src/cli/index.js mcp tools
node dist/src/cli/index.js mcp draft-event --chapter 42 --title "Monthly Meetup" --start 2026-11-10T18:00:00Z --virtual
node dist/src/cli/index.js mcp lookup-events --chapter 42 --status Draft
node dist/src/cli/index.js mcp checkin --event 101 --attendee att-2
node dist/src/cli/index.js mcp moderation --chapter 42 --item mod-1 --decision approve --note "Verified"
node dist/src/cli/index.js mcp chapter-info 42 --city "Seattle"
node dist/src/cli/index.js mcp search "workshop" --chapter 42
node dist/src/cli/index.js mcp transcripts 101 --summarize

# Generate Event & Chapter Reports
node dist/src/cli/index.js report event 5001 --format markdown --include-mcp --out ./reports/event-5001.md
node dist/src/cli/index.js report chapter sf-cloud-builders --year 2026 --format csv --out ./reports/chapter.csv

# Start Web Organizer Dashboard & API Server
node dist/src/cli/index.js serve --host 127.0.0.1 --port 3847
```

Add `--json` to any command for machine-readable JSON output.

## Web Organizer Dashboard

Start the dashboard server:

```sh
npm start
```

Open `http://127.0.0.1:3847` in your browser. The dashboard includes four keyboard-accessible tabs (`Public Explorer`, `Organizer Assistant (MCP)`, `Event Reports` with integrated Find & Select Event search, multi-tab interactive analytics, live What-If Simulator, and safe inline HTML preview + Open in New Tab, plus `Connection & Auth` with session-sticky active chapter and RAM-only Organizer Session controls). It follows **Modern Web Guidance** practices for system light/dark themes, OS text scaling (`<meta name="text-scale" content="scale">`), `closedby="any"` dialogs, IME-safe Enter handling, and `:user-invalid` / `aria-invalid` form accessibility.

### HTTP API Endpoints
- `GET /api/health` — Connection and authentication status (works before `communityUrl` is configured)
- `GET /api/config` — Sanitized configuration (zero secrets)
- `POST /api/config`, `POST /api/config/reset` — CSRF-protected ad-hoc runtime configuration updates and reset to server startup defaults
- `POST /api/auth/login`, `GET /api/auth/callback`, `POST /api/auth/logout` — CSRF-protected OAuth 2.1 flow
- `GET /api/public/chapters`, `/api/public/chapters/:chapter/events`, `/api/public/events`, `/api/public/events/:id`, `/api/public/events/:id/cohosts` — Strictly `GET`-only (`405 Method Not Allowed` for non-GET)
- `GET /api/mcp/tools`, `POST /api/mcp/workflows/:workflow` — CSRF-protected organizer MCP workflows
- `GET /api/reports/event/:id`, `GET /api/reports/chapter/:chapter` — Event and chapter reports (`format=json|markdown|csv|html`, `includeMcp=true|false`, `download=true|false`, `year=<YYYY>` for chapter rollup filtering)

## Security Model

- **Zero Hardcoded Credentials**: No tokens, secrets, or personal paths in code or documentation; token files use `0600` permissions on POSIX and are `.gitignore`d.
- **SSRF Validation**: External configuration and OAuth discovery URLs reject embedded credentials, link-local/cloud metadata IPs (`169.254.0.0/16`, `fe80::/10`, `::ffff:169.254.*`), and non-HTTPS non-loopback URLs unless `allowInsecureHttp` is enabled.
- **CSP & XSS Prevention**: Strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`), `X-Frame-Options: DENY` (`SAMEORIGIN` on inline standalone HTML reports), `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy: camera=(), geolocation=(), microphone=()`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, zero `innerHTML` usage, and `http:`/`https:` scheme validation on rendered links.
- **CSRF & Login-CSRF Protection**: Mutating `POST` routes enforce `Content-Type: application/json`, trusted `Host`, `Origin`, and `Sec-Fetch-Site` checks. OAuth login binds single-use, short-lived `state` to an `HttpOnly; SameSite=Lax` cookie verified with constant-time comparison.

## Testing

Run typechecking, build, and the full test suite (using deterministic local mock servers for both Bevy Public APIs and Community Assistant MCP/OAuth):

```sh
npm run lint
npm run typecheck
npm run build
npm test
```
