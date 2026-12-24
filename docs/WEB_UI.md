# Bevy Community Manager — Web Organizer Dashboard Guide

> Complete user and engineering guide for the Web Organizer Dashboard (`src/web/public/index.html`, `src/web/public/styles.css`, `src/web/public/app.js`, and `src/web/public/modules/{dom,svg-charts,mcp-catalog,i18n,report-views,validation}.js`) served by `bevy-manager serve`.

---

## Site Map & User Navigation Flow

```mermaid
flowchart TD
    Entry["Open http://127.0.0.1:3847"] --> GateCheck{"Authenticated or Public Mode?"}

    subgraph Gate["Onboarding Gate (#onboarding-gate)"]
        Step1["Step 1: OAuth Sign-In (#gate-step-auth) + Remote Callback Paste + Advanced Drawer"]
        Step2["Step 2: Select Chapter (#gate-step-chapter) via get_my_chapters or Public Search"]
        Step1 -->|"OAuth complete"| Step2
    end

    GateCheck -->|"Signed out"| Step1
    GateCheck -->|"Signed in, no chapter"| Step2
    Step1 -->|"Continue in Public Mode"| Workspace
    Step2 -->|"Chapter selected"| Workspace
    GateCheck -->|"Ready"| Workspace

    subgraph Workspace["Main Dashboard Workspace"]
        Header["Sticky .top-chrome: Header Badges (#badge-community, #badge-chapter, #badge-auth) & Banners"]
        Hero["Hero Banner (Quick CTAs: Reports, Connect, Compact Toggle)"]

        subgraph TabBar["4 Top-Level Tabs (hash tab=public, mcp, reports, auth)"]
            TabPublic["Tab 1: Public Explorer (#panel-public) — Chapters, Paginated Events, Snapshot & Co-hosts"]
            TabMcp["Tab 2: MCP (#panel-mcp) — Tools, Result Card, 3 Groups (Events, Attendees, Chapter/Media) + REST"]
            TabReports["Tab 3: Event Reports (#panel-reports) — Scope Switcher, Event Finder, Formats (json/md/csv/html)"]
            TabAuth["Tab 4: Connection & Auth (#panel-auth) — Ad-hoc Config, RAM sessionid, OAuth Controls"]
        end

        subgraph ReportViews["Event Reports Output (#report-output)"]
            SubForecast["Paid Subtab 1: Forecast & Strategy (SVG Trajectory & Live What-If Simulator)"]
            SubRevenue["Paid Subtab 2: Revenue & Discounts (SVG Progress Bars & Orders)"]
            SubTiers["Paid Subtab 3: Tiers & Promo Codes (Mix Bars & Search Filter)"]
            SubDetails["Paid Subtab 4: Event Details & Program (Metadata, Speakers, Raw JSON)"]
            FreeView["Free Event View (3 Subtabs: Attendance, Program & Readiness, Partners & Details)"]
            ChapterView["Chapter Rollup View (Post-load Year Filter Pills & Drill-down)"]
            HtmlPreview["Safe HTML Preview (DOMParser Allowlist + Open in New Tab)"]
        end

        Header --> TabBar
        Hero --> TabReports
        Hero --> TabAuth
        TabReports --> ReportViews
    end

    subgraph Dialogs["Native Modal Dialogs (closedby=any, No role/aria-modal)"]
        DlgDetail["#detail-dialog (Event Snapshot Preview)"]
        DlgChapter["#chapter-picker-dialog (Quick Chapter Switch / Clear)"]
        DlgTool["#mcp-tool-runner-dialog (Schema-Driven Form + Raw JSON Override)"]
        DlgConfirm["#confirm-action-dialog (Gate Write & Destructive Actions)"]
    end

    Header -->|"#badge-community"| TabAuth
    Header -->|"#badge-chapter"| DlgChapter
    TabPublic -->|"Snapshot button"| DlgDetail
    TabPublic -->|"Report / Open in Event Reports"| TabReports
    TabMcp -->|"Run Tool"| DlgTool
    TabMcp -->|"Write/delete workflow or REST mutation"| DlgConfirm
    DlgTool -->|"Write/destructive tool"| DlgConfirm
    TabMcp -->|"Result quick-links"| TabReports
    ChapterView -->|"Inspect Report"| ReportViews
```

---

## 1. Startup Flow: 2-Step OAuth & Chapter Onboarding Gate

When opened in a browser, the dashboard starts with a guided two-step onboarding gate (`#onboarding-gate`) before showing the full workspace:

1. **Step 1 — OAuth Sign-In (`#gate-step-auth`)**:
   - Shown automatically while `health.authenticated === false` (unless the user explicitly clicks **Continue in Public Mode**, persisted for the tab in `sessionStorage` as `bevy_manager_gate_skip_public`).
   - Automatically configures `https://gdg.community.dev` via `POST /api/config` if the server starts unconfigured.
   - **Sign in with Bevy OAuth** (`#btn-gate-oauth-login`) starts the OAuth 2.1 + PKCE flow in a new tab (using the RFC 8252 `http://127.0.0.1:<port>/api/auth/callback` redirect URI even when the dashboard is served on a LAN IP) and refreshes automatically when returning to the dashboard. When accessed from a non-loopback LAN host, a remote callback paste box (`#form-gate-callback` → `POST /api/auth/complete`) lets you finish sign-in securely if your remote browser redirects to `127.0.0.1`.
   - If OAuth returns an error (such as Dynamic Client Registration HTTP 400), the error renders inline and opens the collapsible **Advanced sign-in options** drawer so the user can enter a custom Community URL, OAuth Client ID, or RAM-only `sessionid` cookie.
2. **Step 2 — Select Your Chapter (`#gate-step-chapter`)**:
   - Shown automatically once OAuth completes (`health.authenticated === true`) if no session chapter is selected yet.
   - When authenticated and no search query is entered, calls `GET /api/mcp/my-chapters` (`get_my_chapters`) first to show **Your Organized Chapters** with role badges (e.g. `Lead Organizer`), falling back silently to `/api/public/chapters` when empty, unavailable, or searching across all chapters.
   - Selecting a chapter sets `sessionChapter`, resolves both slug and numeric ID, dismisses the gate, and pre-fills Public Explorer, Event Reports, and Community Assistant MCP forms.

Signing out (`#btn-gate-logout` or `#btn-auth-logout`) clears tokens and `bevy_manager_gate_skip_public`, returning the user to Step 1.

## 2. Visual Design System & Accessibility Foundations

The Web Organizer Dashboard uses a design system inspired by `https://developers.google.com/program` and `https://gdg.community.dev/`, implemented with pure CSS variables and zero third-party frameworks or CDNs:

- **Top Brand Accent & Sticky `.top-chrome`**:
  - `.google-accent-bar` renders a 4px four-color Google gradient bar (`#4285f4`, `#ea4335`, `#fbbc04`, `#34a853`) across the top edge.
  - `.top-chrome` wraps `.site-header` (frosted translucent background, GDG bracket `.brand-logo` SVG, live badges, theme/language toggles) and `.banner-region` together as a single sticky bar on `>= 48rem` (static on mobile), paired with `scroll-padding-top: 9rem` on `html` and `scroll-margin-top: 9rem` on cards/anchors so keyboard focus is never hidden behind sticky chrome.
- **Hero Banner & Quick CTAs**:
  - `.hero-banner` combines a subtle multi-radial Google-tinted backdrop, `.hero-eyebrow` pill (`GDG & Bevy Organizer Suite`), editorial headline/subtitle, `.hero-graphic` trajectory SVG illustration, and three action buttons:
    - `#hero-btn-reports`: Activates `#tab-reports` and focuses `#report-event-search-query`.
    - `#hero-btn-connect`: Activates `#tab-auth` and focuses `#cfg-community-url`.
    - `#btn-hero-toggle`: Persists compact/expanded banner preference in `sessionStorage` (`bevy_manager_hero_compact`). Secondary tabs automatically render `.hero-banner.hero-compact` to keep forms above the fold.
- **Design & Ergonomics Upgrades**:
  - **Single-Row Glassmorphic Topbar**: Deep obsidian dark palette (`#0d1117` / `#161b22` with hairline borders) and airy light palette (`#f6f8fa` / `#ffffff`); `#badge-community` hides compactly below `64rem`, `#badge-chapter` uses tonal blue (`.badge-chapter-active`) with a `Ctrl+K` / `Cmd+K` quick-switch shortcut, and mobile (`<48rem`) uses a non-sticky header to maximize above-the-fold space.
  - **Clean 4-Column Mobile Tabs**: Single tonal active pill indicator (zero double underline) that switches to a 4-column equal-width grid below `48rem` (zero horizontal scrollbar or mid-word clipping).
  - **Bento Public Explorer & Paginated Events**: Full-width **Public Events** card on top with client-side pagination (`20`/page + **Show All**) inside a sticky-header scrollable container (`.table-scroll-cap`), paired with balanced 2-column **Chapters Directory** and **Event Snapshot** cards underneath.
  - **Auto-Dismiss Status Toasts & Step 2 Skip**: Success banners auto-dismiss after `4.5s` (`7s` for longer messages, paused on hover/focus and resumed on leave), error banners stay sticky until dismissed, and **Onboarding Step 2** includes **Skip for now** (`#btn-gate-chapter-skip`) so signed-in users can jump straight to Public Explorer or Event Reports.
  - **Grouped MCP Workflows & Technical Popovers**: `#panel-mcp` splits Workflows 1–10 into 3 focused `<details class="mcp-group">` sections (**Events** open by default, **Attendees & Moderation** collapsed, **Chapter & Media** collapsed) plus a collapsed **Advanced Organizer REST** group; technical endpoint/scope notes live behind `24×24px` (`44×44px` touch) `<details class="info-tip">` `(i)` popovers that close on outside click or `Escape`, and `scroll-padding-top` prevents sticky `.top-chrome` from obscuring keyboard focus.

- **Google Color Tokens, Dark-Default Theme & Typography**:
  - Defaults to **Dark Mode** (`<html lang="en" data-theme="dark">`) with a header toggle (`#btn-theme-toggle`) switching between dark and light palettes (`:root[data-theme="dark"]` / `:root[data-theme="light"]`, persisted in `localStorage` as `bevy_manager_theme`).
  - **Unified Design Tokens & KPI Cards**: Typography (`--text-*`), spacing (`--space-*`), border radii (`--radius*`), and theme glows live inside `:root` / `:root[data-theme="light"]` (zero hex or `rgba()` outside `:root`; `51/51` `gap`s, `50/50` `border-radius`, and `49/51` `font-size` rules consume tokens). Both Single Event and Chapter Rollup reports share unified `.kpi-grid` / `.kpi-card` styling; Organizer REST uses `.eyebrow-rest` and playbook copy uses `.playbook-impact`.
  - **English (default) / French (`fr-CA`) Main UI**: `#btn-lang-en` / `#btn-lang-fr` (`min-height: 1.5rem` = `24px`, `44px` on `pointer: coarse`) backed by **`470` EN/FR keys** in `src/web/public/modules/i18n.js` (`localStorage` `bevy_manager_lang`). Toggling languages dynamically updates header badges, `#panel-public` starter cards, `#panel-auth`'s OAuth status summary, placeholders, toasts, and confirmations via `textContent` / `setAttribute` only. Generated report output bodies stay English.
  - Light and dark palettes define `--g-blue`, `--g-green`, `--g-yellow`, `--g-red`, `--bg`, `--surface`, `--surface-alt`, `--tonal-bg`, `--ok-*`, `--warn-*`, `--err-*`.
  - Font stack prioritizes `"Google Sans Text"`, `"Google Sans"`, and system sans-serif fonts; numeric tables, KPI values, and report metrics enable `font-variant-numeric: tabular-nums`.
  - Cards include `.card-eyebrow` uppercase labels and Material 3 pill buttons (`.btn`, `.btn-primary`, `.btn-secondary`, `.btn-small`) and segmented pill tablists (`.tablist`, `.report-tablist`).
- **Accessibility & OS Integration**:
  - `<meta name="color-scheme" content="light dark">` and `<meta name="text-scale" content="scale">` respect OS theme and text-scaling preferences (no root `html { font-size }` override).
  - `@media (prefers-reduced-motion: reduce)` collapses animation/transition durations and disables smooth scrolling.
  - `@media (forced-colors: active)` adapts cards, badges, tabs, buttons, and dialogs to `Canvas`, `CanvasText`, and `Highlight` system colors.
  - Status (`#status-banner`, `role="status"`, `aria-live="polite"`) and error (`#error-banner`, `role="alert"`, `aria-live="assertive"`) banners live inside a sticky `.banner-region`, pair color with non-color cues (`✓` and `!` via `::before`), and include a dismiss button (`.banner-dismiss`).
  - Async actions use `withBusyAction()` to disable triggering buttons and set `aria-busy="true"` while requests are in flight.
  - Scrollable `.table-wrap` regions set `tabindex="0"`, `role="region"`, and `aria-label` for keyboard horizontal panning; `.tablist` and `.report-tablist` expose subtle scrollbars and `scroll-padding-inline` on narrow screens.

---

## 3. Header Status Badges, Runtime Config & Session Persistence

### 3.1 Header Badges

Three live status indicators sit inside `.header-badges`:
1. **`#badge-community`** (`<button>`): Displays `Community: <url>` (green `.badge-ok`) when configured or `Community: Not configured (click to set)` (amber `.badge-warn`). Clicking switches to `#tab-auth` and focuses `#cfg-community-url`.
2. **`#badge-chapter`** (`<button>`): Displays `Chapter: <title> (<id>)` (`.badge-ok`) when a session chapter is active or `Chapter: Not set (click to set)` (`.badge-neutral`). Clicking opens the native `<dialog id="chapter-picker-dialog" closedby="any">` quick-switch modal to set, search, or clear the active chapter without leaving the current tab (or jump to Connection Settings).
3. **`#badge-auth`** (`<span>`): Displays `MCP Auth: Connected` (`.badge-ok`) or `MCP Auth: Signed out` (`.badge-warn`).

### 3.2 `window.sessionStorage` Persistence (Zero Secrets)

Client-side state persists across page reloads within the browser tab via **six** `sessionStorage` keys (public identifiers and UI preferences only), plus two non-secret `localStorage` UI preferences (`bevy_manager_theme` = `'dark' | 'light'`, defaulting to `'dark'`; `bevy_manager_lang` = `'en' | 'fr'`, defaulting to `'en'`). Tokens and `organizerSessionId` are **never** written to browser storage:

| Key | Stored Shape | Purpose |
|---|---|---|
| `bevy_manager_session_chapter` | `{ id, slug, title, input }` | Synchronizes the active chapter across Public Explorer, MCP workflows, and Event Reports. |
| `bevy_manager_session_event` | `{ id, title, startDate }` | Remembers the currently selected event for Single Event Reports (`#report-target` and `#report-selected-event-info`). |
| `bevy_manager_session_community` | `string \| null` | Tracks the active `communityUrl`; switching to a different community automatically clears stale chapter and event session state. |
| `bevy_manager_hero_compact` | `'true' \| 'false'` | Remembers whether the organizer compacted the hero banner across reloads. |
| `bevy_manager_gate_skip_public` | `'true'` | Remembers if the organizer explicitly bypassed the Step 1 OAuth gate to use public read-only mode in the current tab. |
| `bevy_manager_gate_skip_chapter` | `'true'` | Remembers if a signed-in organizer clicked **Skip for now** on Step 2 to jump directly into the dashboard without picking a chapter. |

**Public Slug vs. MCP Numeric ID Syncing (`setSessionChapter` & `resolveSessionChapterMetadata`)**:
- Public API inputs (`#cfg-default-chapter`, `#events-chapter`, `#report-event-search-chapter`, and `#report-target` when `#report-scope` is `chapter`) receive `getPublicChapterValue()` (`slug || id || input`, e.g., `gdg-montreal`).
- MCP workflow inputs (`#draft-chapter-id`, `#lookup-chapter-id`, `#mod-chapter-id`, `#chinfo-id`, `#search-chapter`, `#analytics-chapter-id`) receive `getMcpChapterValue()` (`id || input || slug`, e.g., `954`).
- When a user enters a slug or ID without full metadata (and `health.configured` is true), `resolveSessionChapterMetadata()` queries `/api/public/chapters?search=<ref>` in the background to enrich `{ id, slug, title }` so MCP forms automatically receive the numeric ID (e.g., `954`).
- `applyChapterToInput()` only overwrites inputs that are empty or match the previous session chapter value (`force: true` overrides on explicit selection or reset).

### 3.3 Ad-hoc Runtime Config & RAM-Only `organizerSessionId`

On `#panel-auth`, `#form-adhoc-config` lets organizers configure the server at runtime without restarting:
- Placeholder values illustrate the recommended GDG defaults: `https://gdg.community.dev` (`#cfg-community-url`) and `gdg-montreal` / `954` (`#cfg-default-chapter`). Note that `./bevy-manager.config.json` is `.gitignore`d in the repository; if no config file, env var, or CLI flag is set, the server starts unconfigured until updated here.
- `#cfg-organizer-session` (`type="password"`, `autocomplete="off"`) submits `organizerSessionId` to `POST /api/config`, where the server keeps it **strictly in RAM** (never persisted to disk or returned by `/api/config`). Immediately after submission, `app.js` clears `cfgOrganizerSession.value = ''`, and `#cfg-session-hint` explains when an active RAM cookie is retained if the field is left blank.
- `#btn-cfg-clear-session` sends `POST /api/config` with `{ organizerSessionId: null }` to clear the server-side cookie from RAM.
- `#btn-cfg-reset` sends `POST /api/config/reset` and clears both `sessionChapter` and `sessionEvent`.

---

## 4. Workspace Tabs Walkthrough

Top-level navigation uses `<div role="tablist" aria-label="Organizer Dashboard Views">` with full `ArrowLeft` / `ArrowRight` / `Home` / `End` keyboard navigation (`activateTab`) and URL hash synchronization (`#tab=public|mcp|reports|auth` via `history.replaceState` with allowlisted keys only).

### 4.1 Tab 1: Public Explorer (`#tab-public` / `#panel-public`)

All operations in this tab call strictly read-only `/api/public/*` endpoints (`GET` only, no credentials):
- **Guided Cold-Start Starters**: On initial load when `health.configured` is true, empty panels display 1-click `.starter-box` CTAs (`Load Chapters`, `Load Recent Events`) or auto-load the active `sessionChapter`'s first page of events.
- **Chapters Directory (`#form-public-chapters`)**: Searches `/api/public/chapters`. Clicking a chapter title button in `#public-chapters-output` calls `setSessionChapter(..., { force: true })` and syncs both public slugs and MCP numeric IDs across the dashboard.
- **Public Events (`#form-public-events`)**: Queries `/api/public/chapters/:chapter/events` (when `#events-chapter` is filled, also updating `sessionChapter` and triggering metadata resolution) or `/api/public/events` with optional `status`, `search`, and `allowsCohosting` (`#events-cohosting`). Each row includes **Snapshot** (opens `<dialog id="detail-dialog">`) and **Report** (jumps directly to `#tab-reports` via `openEventInReports()`) buttons.
- **Event Snapshot & Co-hosted Chapters (`#form-public-event-detail`)**:
  - **Inspect Event** renders `renderEventSnapshot()` inline inside `#public-event-detail-output` (with an **Open in Event Reports** CTA, event metadata, chapter, speakers, agenda, co-hosted chapters, warnings).
  - **Load Co-hosts** (`#btn-public-cohosts`) fetches `/api/public/events/:id/cohosts`.

### 4.2 Tab 2: Organizer Assistant (MCP) (`#tab-mcp` / `#panel-mcp`)

Requires OAuth 2.1 authentication (`#badge-auth` connected):
- **Unauthenticated Callout (`#mcp-auth-callout`)**: Displays an inline warning and **Go to Connection & Auth** button when `health.authenticated` is false.
- **MCP Server Tools & Dynamic Tool Runner (`#btn-mcp-tools`)**: Calls `GET /api/mcp/tools`, displays granted OAuth scopes from `/api/health`, provides a live filter input, tags each tool with a scope/access badge (`Ready`, `Missing: <scope>`, or `Staff-Only`), and adds a **Run Tool** button opening `<dialog id="mcp-tool-runner-dialog" closedby="any">` with schema-driven form inputs (plus Raw JSON override) targeting `POST /api/mcp/tools/:toolName/call`. Write and destructive tools are gated through `<dialog id="confirm-action-dialog" closedby="any">`.
- **Prominent Workflow Result Card (`#mcp-result-card`)**: Positioned directly below `MCP Server Tools` and auto-scrolled into view on completion (respecting `prefers-reduced-motion`). Renders structured DOM tables/KPIs/action buttons (quick links into Check-In, Transcripts/Recordings, Update Event/Organizer REST, Event Reports, and Moderation pre-fill) above a collapsible `<details class="raw-json-details">` Raw JSON Payload.
- **Grouped Workflow Cards** (3 collapsible `<details class="mcp-group">` task groups, each submitting `POST /api/mcp/workflows/:workflow` or `GET /api/mcp/my-chapters`):
  - **Events (open by default)**:
    1. `Draft Chapter Event` (`#form-mcp-draft`) -> `draft-event` (includes `#draft-start-picker` `datetime-local` sync, **Fill Next Week (+7d)** helper, and ISO 8601 validation)
    2. `Look Up Chapter Events` (`#form-mcp-lookup`) -> `lookup-events`
    3. `Update Event` (`#form-mcp-update-event`) -> `update-event` (confirmed via `#confirm-action-dialog`)
  - **Attendees & Moderation (collapsed)**:
    4. `Attendee Check-In & Attendance` (`#form-mcp-checkin` + `#btn-mcp-attendance-summary`) -> `checkin` (requires `attendeeId` or `registrationId` for check-in; Event ID only for summary)
    5. `Moderation Queue` (`#form-mcp-moderation`) -> `moderation` (list queue or resolve with `approve` / `reject` / `flag`, enriched with `get_forum_moderation_counts` when available)
  - **Chapter & Media (collapsed)**:
    6. `Chapter Info` (`#form-mcp-chapter-info`) -> `chapter-info` (read-only when optional fields are blank; note live GDG MCP exposes `get_chapters` only)
    7. `Search & Virtual Transcripts` (`#form-mcp-search` -> `search`, `#btn-list-transcripts` / `#form-mcp-transcripts` -> `transcripts`)
    8. `Recordings & Analytics Dashboards` (`#form-mcp-recordings` -> `recordings`, `#btn-list-analytics-dashboards` / `#form-mcp-analytics-dashboard` -> `analytics-dashboard`, plus **Get Moderation Counts** and **Get My Chapters**)
- **Advanced Organizer REST Group (collapsed, `#form-org-rest`, `.card-org-rest`)**: Separated from read-only `/api/public/*` routes; calls `/api/organizer/events/:id/*` to load tickets, discounts, and eligible co-host chapters, toggle `allows_cohosting`, and add selected or all chapters as co-hosts (all mutations confirmed via `#confirm-action-dialog`, with technical endpoint details tucked inside a floating `(i)` popover).

### 4.3 Tab 3: Event Reports (`#tab-reports` / `#panel-reports`)

Generates single-event or chapter-rollup reports via `GET /api/reports/event/:id` and `GET /api/reports/chapter/:chapter`:

- **Report Scope & Single-Form Constraint**:
  - `#report-scope` switches between `Single Event Report` (`event`) and `Chapter Rollup Report` (`chapter`), calling `syncReportScopeUi()` to toggle `#report-event-finder` visibility and update `#report-target-label` / `#report-target` placeholder (`Search below or enter Event ID (e.g. 128961)` vs `e.g. gdg-montreal or 954`).
  - **Single `<form id="form-reports">` Constraint**: `#report-event-finder` uses `<div>` + `<button type="button" id="btn-report-event-search">` inside `#form-reports` (never a nested `<form>`). Pressing `Enter` in `#report-event-search-query` or `#report-event-search-chapter` triggers `runReportEventSearch()` with an explicit IME composition guard (`event.isComposing || event.keyCode === 229`).
- **Removed Year UI Filter Inputs**:
  - Year filter inputs (`#report-year`, `#report-event-search-year`) were **intentionally removed** from the Web UI to keep the report finder and chapter rollup form streamlined. Backend API routes (`/api/reports/chapter/:chapter?year=...`, `/api/public/...?year=...`) and the CLI (`report chapter --year <YYYY>`) continue to support `year` filtering, and chapter JSON payloads still expose `metadata.availableYears`.
- **Find & Select Event (`#report-event-finder`)**:
  - Searches chapter events (when `#report-event-search-chapter` is filled, auto-synced with active chapter) or global events (`pageSize=25`), with optional status filtering (`#report-event-search-status`), pagination (**Previous Page** / **Next Page** / **Load All Pages**), and **Clear Selection** (`#btn-report-clear-selection`).
  - Clicking `Select` highlights the row (`.is-selected`), sets `sessionEvent`, populates `#report-target`, and reveals `#report-selected-event-bar`.
- **Formats & Output Modes (`#report-format`, `#report-include-mcp`)**:
  - `#report-include-mcp` automatically defaults to **checked** when signed in via OAuth (unless manually toggled during the session) and **unchecked** in public mode.
  - `json` (Interactive Summary), `markdown` (`.md`), `csv` (`.csv`, 31 columns), `html` (`.html`).
  - **Generate Report** fetches inline and renders into `#report-output`; **Download Export** (`#btn-download-report`) uses `fetch()` + `Blob` + `URL.createObjectURL()` so HTTP errors appear cleanly in `#error-banner` without navigating away from the dashboard.
- **Interactive Chapter Rollup View (`renderJsonChapterReport`)**:
  - Provides post-load year-filter pills (`All Years` + available years from `metadata.availableYears` or event dates) that recompute visible KPIs in memory—keeping `#report-year` inputs absent from `#form-reports`—plus an **Inspect Report** button on every event row to drill into its Single Event Report.

#### Interactive JSON Single Event Report (`renderJsonEventReport`)

The dashboard automatically adapts between **Paid Events** (any tier with `price > 0`, revenue `> 0`, paid tickets sold, or order value) and **Free Community Events** (zero-dollar meetups/workshops):

- **Free Community Events** (`Free Community Event` badge, `forecast` omitted): Skip revenue KPIs, `$0.00` prices, discount buckets, promo codes, abandoned checkouts, forecasting curves, and the What-If simulator. Instead, they show a 6-card community KPI strip (`Registered / Capacity`, `Checked In`, `No-Shows`, `Speakers & Agenda`, `Co-hosts & Partners`, `Event Readiness`) and **3 purposeful subtabs**:
  1. **`Attendance & Reach`**: Capacity fill & check-in SVG progress bars, RSVP/registration tier counts (no prices/revenue), and co-host registration reach.
  2. **`Program & Readiness`**: Actionable **Community Readiness Checklist** (venue/virtual link, speakers, agenda, co-hosts, check-in data, transcript/recap), highlights, speakers, agenda schedule, and engagement/transcript summary.
  3. **`Partners, Co-hosts & Details`**: Event/chapter metadata, co-hosting chapters, sponsors/partners, MCP analytics dashboards, warnings, and collapsible Raw JSON payload.
- **Paid Events** (`Paid Event` badge): Render the full ticketing & forecasting suite below:
1. **Header Bar & Badges**: Event title/ID, source pills (`public-api`, `community-assistant-mcp`, `organizer-session-api`), and tier visibility pill (`All Tiers (incl. Hidden)` vs `Visible Public Tiers Only`).
2. **6-Card Executive KPI Strip** (`.kpi-grid`): Current Revenue, Forecasted Tickets, Active Sold / Capacity, Avg Paid Price, Promo Redemptions, and Abandoned Checkouts (or Program & Completeness when order metrics are absent).
3. **4 Nested Accessible Subtabs** (`createNestedReportTabs` with monotonic instance-scoped IDs and count labels, `.report-tablist` with `ArrowLeft`/`ArrowRight`/`Home`/`End` navigation):
   - **Subtab 1 — `Forecast & Strategy` (`#report-subtab-<n>-forecast`)**:
     - Interactive inline `<svg>` trajectory chart (`buildForecastChartSvgNode`, styled with CSS-tokenized `.svg-*` classes for light/dark/`forced-colors` support) plotting historical cumulative registrations, Conservative/Expected/Optimistic projections, venue capacity dashed line, and the live What-If curve.
     - **Interactive What-If Simulator** (`.simulator-panel`) with dynamic capacity slider bounds, **Reset to Baseline** button, explicit disclosure when using free-event or assumed `15.00` baseline unit pricing, color-coded delta KPI (`.sim-delta-pos` / `.sim-delta-neg`), polite `role="status" aria-live="polite"` summary readout for screen readers, and 4 live range sliders (`#sim-extra-cap`, `#sim-daily-rate`, `#sim-surge`, `#sim-price-pct`).
     - Capacity bottlenecks `.warnings-box`, Forecast Scenarios table, Tier-by-Tier Projections table, Weekly Trajectory Milestones table, and Priority-coded Action Strategy Playbook cards (`.playbook-card.priority-*`).
   - **Subtab 2 — `Revenue & Discounts` (`#report-subtab-<n>-revenue`)**:
     - Revenue & Tickets by Discount Rate table with inline CSS-tokenized `<svg>` progress bars (`createProgressBarSvgNode`), Revenue & Capacity by Ticket Tier table, and Order & Checkout Conversion KPI cards.
   - **Subtab 3 — `Tiers & Promo Codes` (`#report-subtab-<n>-tiers`)**:
     - All Ticket Tiers table, Per-Tier Composition Drilldown cards (`.tier-card` with segmented full/discounted/comp `<svg>` mix bar via `createSegmentedTierSvg`), and Promo Codes table with live client-side search (`#report-promo-filter`) and match count readout (`.promo-count-label`).
   - **Subtab 4 — `Event Details & Program` (`#report-subtab-<n>-details`)**:
     - Event & Chapter Metadata key-value table, Highlights list, Speakers, Agenda, Co-hosting Chapters, Partners & Sponsors, Engagement & Transcript, Community Assistant Analytics Dashboards, Warnings, and collapsible `<details class="raw-json-details">` Raw JSON Payload.

#### Safe HTML Report Preview (`renderSafeHtmlReport`)

When `format === 'html'`, the dashboard renders a rich preview **without** using `innerHTML` or an `<iframe>`:
- Parses the server HTML string via `new DOMParser().parseFromString(htmlText, 'text/html')`.
- Recursively clones `doc.body.childNodes` through strict allowlists (`SAFE_HTML_REPORT_TAGS`, `SAFE_SVG_REPORT_TAGS`, `SAFE_SVG_ATTRS`, `SAFE_SVG_CLASSES`, `SAFE_HTML_REPORT_CLASSES`), stripping scripts, inline styles, and event handlers, wrapping `<table>` in keyboard-accessible `.table-wrap` regions, and validating `<a href>` with `isSafeHttpUrl()`.
- Displays an `.html-report-toolbar` containing an **Open in New Tab** link (`target="_blank" rel="noopener noreferrer"`) pointing directly to the `/api/reports/...` URL (which is served under `REPORT_HTML_CSP_HEADER`).

### 4.4 Tab 4: Connection & Auth (`#tab-auth` / `#panel-auth`)

- **Ad-hoc Runtime Configuration (`#form-adhoc-config`)** with collapsible `<details class="advanced-settings">` (`agentSetupUrl`, `oauthRedirectUri`, `requestTimeoutMs`, `publicMaxPages`, `allowInsecureHttp`) and dynamic `#cfg-session-hint`.
- **Community Assistant OAuth 2.1**:
  - **Start OAuth Sign-In (`#btn-auth-login`)**: Calls `POST /api/auth/login`, validates `authorizationUrl` via `isSafeHttpUrl()`, opens a new tab (`window.open(..., '_blank', 'noopener,noreferrer')`) with an inline fallback link if popups are blocked, and auto-refreshes `/api/health` on `focus` / `visibilitychange` when returning to the dashboard.
  - **Sign Out (`#btn-auth-logout`)** & **Refresh Status (`#btn-auth-refresh`)**: Updates `#auth-status-summary` and `#config-summary`.

---

## 5. Native Modal Dialogs & Form Validation

- **Native `<dialog id="detail-dialog" closedby="any">`, `<dialog id="chapter-picker-dialog" closedby="any">`, `<dialog id="mcp-tool-runner-dialog" closedby="any">`, & `<dialog id="confirm-action-dialog" closedby="any">`**:
  - Use native top-layer `.showModal()`, `closedby="any"` light-dismiss with a shared `wireDialogBackdropClose()` `pointerdown`/`pointerup` fallback, and progressive `100dvh` height limits (`100vh` fallback) for mobile browsers.
  - Explicitly omits `role="dialog"` and `aria-modal="true"` (implicit on native modal `<dialog>`).
  - Scroll containment uses `dialog:modal { overscroll-behavior: contain; }` without `body:has(dialog[open])`.
- **Accessible Form Validation**:
  - CSS styles `:is(input, select, textarea):is(:user-invalid, .user-invalid-fallback)` with `--err-border`.
  - An IIFE in `app.js` initializes `aria-invalid="false"` on all inputs/selects/textareas and synchronizes `aria-invalid` with `:user-invalid` (or `.user-invalid-fallback` via `CSS.supports('selector(:user-invalid)')`) across `blur`, `input`, `change`, `invalid`, and `reset` events.

---

## 6. Strict CSP & Modern Web Guidance (MWG) Invariants

Every UI change is gated by `npm run lint` (`scripts/lint.mjs`) and `src/web/server.ts` headers:

1. **Strict CSP (`STRICT_CSP_HEADER`)**:
   - `default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`
   - Zero inline `<script>` or `<style>` tags in `index.html`; zero `style="..."` attributes.
2. **Zero Unsafe DOM Sinks (`scripts/lint.mjs`)**:
   - All `src/web/public/**/*.js` modules must **never** contain `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `setAttribute('style', ...)`, or `.style.*` mutations. All DOM construction uses `createElement` / `createElementNS`, `textContent`, `replaceChildren`, and `DOMParser` allowlist cloning (`src/web/public/modules/svg-charts.js`).
3. **Mandatory MWG Checks (`scripts/lint.mjs`)**:
   - `index.html` must include `<meta name="color-scheme" content="light dark">` and `<meta name="text-scale" content="scale">`.
   - `index.html` must **not** declare `role="dialog"` or `aria-modal` on native `<dialog>`.
   - `styles.css` must include `dialog:modal { overscroll-behavior: contain; }`.
   - `styles.css` must **not** use `body:has(dialog[open])` or root `html { font-size: ... }`.
4. **Repository Hygiene (`scripts/lint.mjs`)**:
   - All checked files must remain free of personal user paths and hardcoded API/token literals.
