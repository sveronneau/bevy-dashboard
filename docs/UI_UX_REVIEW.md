# Web Organizer Dashboard — UI/UX Review & Concrete Change Proposals

> **Status:** All 16 proposals (`P0-1`–`P0-5`, `P1-1`–`P1-7`, `P2-1`–`P2-4`) have been implemented on branch `feat/ux-redesign-and-docs` (PR #2) (`src/web/public/index.html`, `src/web/public/styles.css`, `src/web/public/app.js`, and `src/reporting/formatters.ts`). See [WEB_UI.md](WEB_UI.md) for the updated user & engineering guide.

## 1. Executive Summary & Evaluation Scope

This review evaluates the Bevy Community Manager Web Organizer Dashboard (`src/web/public/index.html`, `src/web/public/styles.css`, `src/web/public/app.js`) alongside its visual parity target in standalone HTML reports (`src/reporting/formatters.ts` — `SHARED_HTML_STYLE`, `buildProgressBarSvg`, `buildForecastTrajectorySvg`, `formatEventHtml`, `formatChapterHtml`) and HTTP contract (`src/web/server.ts`). The evaluation centers on the current uncommitted redesign inspired by `https://developers.google.com/program` and `https://gdg.community.dev/`.

### What Works Well Today
- **Cohesive Google / GDG Visual System & Report Parity**: The `.google-accent-bar`, sticky translucent `.site-header`, GDG bracket `.brand-logo`, `.hero-banner` radial backdrop with `.hero-graphic`, `.card-eyebrow` tags, Material 3 pill buttons (`.btn`), segmented pill `.tablist` with `.tab-icon`s, Google palette variables (`--g-blue`, `--g-green`, `--g-yellow`, `--g-red`), and `font-variant-numeric: tabular-nums` align cleanly with `SHARED_HTML_STYLE` in `src/reporting/formatters.ts`.
- **Light/Dark, High-Contrast & Motion Support**: Full `color-scheme: light dark` token overrides (`@media (prefers-color-scheme: dark)`), Windows High Contrast / `@media (forced-colors: active)` rules, `@media (prefers-reduced-motion: reduce)`, and `<meta name="text-scale" content="scale">` without root `html { font-size }` overrides.
- **Strict CSP & DOM Safety**: `STRICT_CSP_HEADER` (`default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`) is enforced with zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `setAttribute('style', ...)`, or inline `style="..."` attributes. HTML report previews use `DOMParser` plus strict element, attribute, SVG, class, and `http:`/`https:` URL allowlists in `renderSafeHtmlReport()` / `cloneSafeReportNode()`.
- **Modern Web Guidance (MWG) Foundations**: Native `<dialog id="detail-dialog" closedby="any">` (without redundant `role="dialog"` or `aria-modal`, paired with a pointer fallback when `'closedBy' in HTMLDialogElement.prototype` is false), `dialog:modal { overscroll-behavior: contain; }`, `:user-invalid` <-> `aria-invalid` synchronization, and IME composition guards (`event.isComposing || event.keyCode === 229`) in `#report-event-finder`.
- **Rich Interactive Analytics**: Single-event JSON reports provide a 6-card KPI strip, 4 nested accessible subtabs (`Forecast & Strategy`, `Revenue & Discounts`, `Tiers & Promo Codes`, `Event Details & Program`), an interactive SVG forecast chart (`buildForecastChartSvgNode`), and a live 4-slider `Interactive What-If Simulator`.

### Key Friction Areas Identified
1. **Persistent Hero & Cold-Start Emptiness**: `.hero-banner` consumes significant above-the-fold height across every tab, while `#panel-public` starts blank even when `health.configured === true` (e.g., `https://gdg.community.dev`) and an active chapter (e.g., `gdg-montreal` / `954`) is set.
2. **Out-of-View Feedback & Missing Busy States**: `#status-banner` and `#error-banner` sit above `.tabs-bar`, scrolling out of sight on long forms (`#panel-mcp`, `#panel-reports`, `#panel-auth`), and async requests do not set `aria-busy` or disable submit buttons to prevent duplicate submissions.
3. **Chapter Slug vs. Numeric ID & Cross-Tab Friction**: Typing a slug (e.g., `gdg-montreal`) into `#cfg-default-chapter` or `#events-chapter` populates MCP chapter inputs (`#draft-chapter-id`, `#lookup-chapter-id`, etc.) with the slug instead of resolving the numeric ID (`954`), and `Public Explorer` offers no direct handoff into `Event Reports`.
4. **Report Finder, Download Error Handling & Simulator Edge Cases**: `#btn-download-report` navigates the main tab via `window.location.assign(url)` (exposing raw JSON errors on failure); `#report-event-finder` lacks pagination, status filtering, and clear selection; `renderJsonChapterReport()` omits interactive year grouping despite `metadata.availableYears`; the What-If Simulator lacks a Reset button, dynamic `#sim-extra-cap` bounds, and clear disclosure of its `$15` fallback price; and SVG colors use hardcoded hex values that ignore dark/high-contrast themes.
5. **MCP & Auth Usability**: `#mcp-workflow-output` is buried below 6 cards with raw JSON only; MCP forms look active when signed out; Check-In does not clearly communicate the `attendeeId` OR `registrationId` requirement; `#draft-start` uses plain text without ISO guidance; and `#panel-auth` does not auto-refresh after the OAuth popup closes.
6. **Responsive & Keyboard Accessibility Details**: `dialog` uses `100vh` rather than `100dvh`; `.field-checkbox` top-padding misaligns stacked checkboxes; `.table-wrap` lacks keyboard scroll focusability; and `.tablist` / `.report-tablist` lack horizontal overflow cues on mobile.

### Proposal Summary
This document specifies **16 concrete change proposals** prioritized across **P0 (5 proposals)**, **P1 (7 proposals)**, and **P2 (4 proposals)**—every one designed to preserve `STRICT_CSP_HEADER`, MWG invariants enforced by `scripts/lint.mjs`, and all assertions in `test/web-and-cli.test.ts` (including keeping `#report-year` / `#report-event-search-year` absent and `#form-reports` single-form).

---

## 2. Grounded Findings Across Core UX Dimensions

### 2.1 First-Load, Visual Hierarchy & Hero Persistence
- **Full-Height Hero Across All Tabs (`index.html`, `styles.css`)**: `<section class="hero-banner">` sits directly above `#status-banner`, `#error-banner`, and `.tabs-bar` in `index.html` (lines 50–76) and remains at full padding (`1.75rem 2rem`, `margin-bottom: 1.5rem`) regardless of which tab is active or whether the user has already configured a community and active chapter. Once an organizer is working inside `#panel-mcp`, `#panel-reports`, or `#panel-auth`, the hero pushes the active workspace below the fold on laptop viewports (`768px–900px` height).
- **Empty Initial State in `#panel-public` (`app.js`)**: `refreshHealthAndConfig()` (lines 492–502) only populates `#badge-community`, `#badge-auth`, `#auth-status-summary`, `#config-summary`, and `#form-adhoc-config`. Even when `health.configured === true` (e.g., `https://gdg.community.dev` from `bevy-manager.config.json`) or `sessionChapter` is restored from `window.sessionStorage`, `#public-chapters-output`, `#public-events-output`, and `#public-event-detail-output` remain empty until the user submits a form.
- **Inconsistent Eyebrow & Heading Hierarchy (`index.html`)**: `Chapters Directory` and `Public Events` include `.card-eyebrow` labels (`Public API`), while `Event Snapshot & Co-hosted Chapters` and all 6 MCP workflow cards omit `.card-eyebrow`, weakening visual scanning across `.grid-two` cards.

### 2.2 Async Feedback, Loading States & Banner Visibility
- **Off-Screen Status & Error Banners (`index.html`, `app.js`)**: `#status-banner` and `#error-banner` (lines 78–79) are static flow blocks above `.tabs-bar`. When a user scrolls down to submit `#form-mcp-transcripts`, `#form-reports`, or `#btn-auth-login`, `showStatus()` and `showError()` (lines 67–79) update DOM text at the top of `<main>`, outside the visible viewport.
- **No In-Flight `aria-busy` or Duplicate-Submit Guard (`app.js`)**: All handlers (`formAdhocConfig`, `form-public-chapters`, `form-public-events`, `form-public-event-detail`, `btn-mcp-tools`, all 6 MCP workflow forms, `runReportEventSearch`, and `form-reports`) invoke `fetchJsonApi()` / `postJsonApi()` without disabling the triggering button, setting `aria-busy="true"`, or preventing double-clicks during slow Bevy pagination (`publicMaxPages` up to `500` pages).
- **Non-Dismissible Persistent Banners (`index.html`, `app.js`)**: Banners remain visible until the next `clearBanners()` call; users cannot dismiss an old error or success banner after reading it, and `clearBanners()` sets `textContent = ''` directly on the container rather than preserving a structured close button.

### 2.3 Session Chapter, Deep-Linking & Navigation Flows
- **Heavy `#badge-chapter` Routing (`app.js`)**: Clicking `#badge-chapter` (lines 512–518) switches to `#tab-auth` and focuses `#cfg-default-chapter`, forcing the user to navigate away from their current task and submit the entire `#form-adhoc-config` form (`POST /api/config`), even though `sessionChapter` is purely client-side session state.
- **Ephemeral `sessionStorage` Without URL Sync (`app.js`)**: `SESSION_CHAPTER_KEY` (`bevy_manager_session_chapter`), `SESSION_EVENT_KEY` (`bevy_manager_session_event`), and `SESSION_COMMUNITY_KEY` (`bevy_manager_session_community`) live exclusively in `window.sessionStorage` (lines 248–275). Opening a link in a new tab or bookmarking a report loses active tab, chapter, and selected event context.
- **Slug vs. Numeric ID Mismatch in `setSessionChapter` (`app.js`)**: When `#cfg-default-chapter`, `#events-chapter`, `#report-event-search-chapter`, or `#form-reports` sets `setSessionChapter({ input: ... })` with a slug (e.g., `gdg-montreal`), `getMcpChapterValue(ch)` (lines 282–285) falls back to `ch.input || ch.slug`, pushing `gdg-montreal` into `#draft-chapter-id`, `#lookup-chapter-id`, `#mod-chapter-id`, `#chinfo-id`, and `#search-chapter`. Only clicking a row in `Chapters Directory` or generating a JSON chapter report populates `ch.id` (e.g., `954`). MCP tools that expect a numeric `chapterId` can fail unless resolved via `/api/public/chapters`.
- **Missing `Public Explorer` -> `Event Reports` Handoff (`app.js`)**: In `#public-events-output` (lines 858–887) and `renderEventSnapshot()` (lines 678–777, used inside `#detail-dialog` and `#public-event-detail-output`), users can inspect an event or open its external URL, but there is no `Open in Event Reports` action to call `setSessionEvent()`, switch to `#tab-reports`, and immediately prepare or run a report.

### 2.4 Event Reports, Finder & Analytics Experience
- **`#report-event-finder` Missing Pagination, Status Filter & Clear Action (`index.html`, `app.js`)**: `runReportEventSearch()` (lines 1195–1280) passes `pageSize=25` when `#report-event-search-chapter` is blank and omits `status` filtering entirely. There is no `Load More` / page indicator, no status dropdown (`Published`, `Draft`, etc.), and no `Clear` button to reset `#report-target`, `sessionEvent`, and `#report-selected-event-info`.
- **Intentional Removal of Year Form Inputs vs. Post-Load Year Grouping (`index.html`, `app.js`, `src/reporting/aggregator.ts`)**: `index.html` intentionally omits `#report-year` and `#report-event-search-year` (enforced by `test/web-and-cli.test.ts` line 515) to avoid premature filtering before discovering an event. However, `buildChapterReport()` already returns `metadata.availableYears` and per-event `startDate` (`src/reporting/aggregator.ts` lines 828–835, 940), yet `renderJsonChapterReport()` (`app.js` lines 2348–2410) ignores `availableYears` completely and renders a static `report.events` table whose rows cannot be clicked to open a Single Event Report.
- **`#btn-download-report` Raw Navigation on Error (`app.js`)**: Clicking `#btn-download-report` (lines 2679–2688) calls `window.location.assign(url)`. If the backend returns `400`, `404`, or `502` JSON (`sendJsonResponse` in `src/web/server.ts`), the browser navigates away from the dashboard to display raw JSON error text instead of showing `#error-banner`.
- **What-If Simulator Limitations (`app.js`, lines 1739–1837)**:
  - No `Reset Simulator` button to return the 4 sliders (`#sim-extra-cap`, `#sim-daily-rate`, `#sim-surge`, `#sim-price-pct`) to baseline defaults.
  - `#sim-extra-cap` is hardcoded to `min="-50"`, `max="200"`, `step="5"` (line 1776), which is disproportionately small for large conferences (`1000+` capacity) or allows negative capacity adjustments below `activeSold` before clamping.
  - Line 1746 sets `baseUnitPrice = t && t.avgTicketPriceOverall > 0 ? t.avgTicketPriceOverall : 15;`, silently inventing a `$15` price assumption for free/unpriced events without labeling it as an assumed unit price in the UI.
- **Hardcoded SVG Hex Colors vs. Theme Tokens (`app.js`, `src/reporting/formatters.ts`)**:
  - `app.js`: `createProgressBarSvgNode` (`#94a3b8`), `createSegmentedTierSvg` (`#94a3b8`, `#1a73e8`, `#1e8e3e`, `#9aa0a6`), `buildForecastChartSvgNode` (`#94a3b8`, `#d93025`, `#1a73e8`, `#9aa0a6`, `#1e8e3e`, `#f9ab00`, `#9334e6`), `buildRevenueTabNodes` (`#1a73e8`, `#d93025`, `#f9ab00`, `#1e8e3e`), and `.legend-swatch-*` in `styles.css` (lines 1076–1081) use hardcoded light-mode hex literals instead of CSS variables (`--g-blue`, `--g-green`, `--g-yellow`, `--g-red`) or CSS classes.
  - `src/reporting/formatters.ts`: `buildProgressBarSvg` (`#cbd5e1`), `buildForecastTrajectorySvg` (`#94a3b8`, `#ef4444`, `#2563eb`, `#16a34a`, `#f59e0b`), and `formatEventHtml` (`#dc2626`, `#d97706`, `#16a34a`, `#2563eb`) use Tailwind-era hex values that diverge from `SHARED_HTML_STYLE`'s Google palette (`--g-blue: #1a73e8`, `--g-green: #1e8e3e`, `--g-yellow: #f9ab00`, `--g-red: #d93025`) and do not adapt in dark mode or `forced-colors`.
- **Nested Report Subtab IDs & Scanability (`app.js`)**: `createNestedReportTabs` (lines 1619–1700) uses fixed IDs (`report-subtab-forecast`, etc.) and `#report-promo-filter` without indicating counts (e.g., tier count, promo code count, playbook action count, warning count) on the tab pills.

### 2.5 MCP Workflows & Auth UX
- **Buried Raw JSON Output (`index.html`, `app.js`)**: `#mcp-workflow-output` (lines 437–442) sits at the very bottom below all 6 `.grid-two` cards, and `showMcpResult()` (lines 943–950) renders only a `<pre class="code-block">` JSON dump rather than formatted tables/actions (e.g., clickable `Select` / `Copy ID` / `Check In` actions on `lookup-events` or `moderation` results, or readable takeaway lists for `transcripts`).
- **Unauthenticated Form Ambiguity (`index.html`, `app.js`)**: When `health.authenticated === false`, all 6 MCP workflow cards look identical to enabled controls; submitting any card produces a server error only after round-trip, with no inline sign-in prompt or link to `#tab-auth` / `#btn-auth-login`.
- **Check-In Mutual Requirement Cue (`index.html`, lines 304–331)**: Neither `#checkin-attendee-id` nor `#checkin-reg-id` has `required` (correctly, since either suffices), yet no helper text explains *"Provide either Attendee ID or Registration ID to check in, or leave both blank and click Attendance Summary."* Submitting with both blank triggers a backend `CONFIG_INVALID` error (`src/web/server.ts` line 1098).
- **Plain Text Date Inputs for Draft Event (`index.html`, lines 250–256)**: `#draft-start` and `#draft-end` use `type="text"` with UTC `Z` placeholders, providing no client-side ISO 8601 format hint, validation feedback, or quick `"Now + 7d"` / date-time helper.
- **OAuth Popup Return & Blank `organizerSessionId` Clarity (`index.html`, `app.js`)**:
  - `btn-auth-login` (lines 640–660) opens the OAuth URL via `window.open(..., '_blank', 'noopener,noreferrer')`. Because `noopener` isolates the popup, the user must manually click `#btn-auth-refresh` upon returning to the dashboard; there is no `window` `focus` or `document` `visibilitychange` listener to refresh `/api/health` automatically when a login attempt is pending.
  - `#cfg-organizer-session` is cleared on submit (`cfgOrganizerSession.value = ''`, line 579), and `applyRuntimeConfigUpdate` (`src/config/config.ts` lines 898–902) preserves `current.organizerSessionId` when omitted. However, the UI does not state that leaving the password field blank keeps an active RAM cookie intact (while `#btn-cfg-clear-session` clears it).

### 2.6 Responsive, Accessibility & MWG Details
- **Mobile Viewport Units in `<dialog>` (`styles.css`, lines 745, 781)**: `dialog` uses `max-height: calc(100vh - 3rem)` and `.dialog-body` uses `max-height: calc(100vh - 9rem)`. On mobile browsers with dynamic address bars, `100vh` can overflow the visible viewport; `100dvh` (with `100vh` fallback) prevents clipped dialog headers/content.
- **Checkbox Vertical Alignment When Stacked (`styles.css`, lines 519–524)**: `.field-checkbox` sets `padding-top: 1.25rem` to align with adjacent labeled inputs in a multi-column `.form-row`. When a `.form-row` wraps to one column on narrow screens—or when `.field-checkbox` sits alone (such as `#report-include-mcp` in `index.html` line 501, inside `.field-checkbox` at lines 500–503)—`padding-top: 1.25rem` leaves awkward whitespace above the checkbox.
- **Keyboard Scrolling on `.table-wrap` (`app.js`, `styles.css`)**: Wide tables (especially Event Tiers, Promo Codes, and Chapter Events) overflow horizontally inside `.table-wrap` (`overflow-x: auto`). Without `tabindex="0"`, `role="region"`, and an `aria-label`, keyboard-only users cannot focus `.table-wrap` to scroll horizontally with arrow keys.
- **Overflow Scroll Cue on `.tablist` / `.report-tablist` (`styles.css`, lines 368–378, 993–1004)**: Both tablists use `overflow-x: auto; flex-wrap: nowrap;`, which clips outer tabs on narrow mobile viewports without any visual fade/scroll cue or scrollbar hint.

---

## 3. Prioritized Concrete Change Proposals (P0 / P1 / P2)

### Priority 0 (P0) — High Impact: Error Prevention, Feedback Visibility & Core Navigation

#### P0-1: Viewport-Visible Feedback Toast/Banner Region + Dismiss & Busy States
- **Problem & Evidence**: `#status-banner` and `#error-banner` (`index.html` lines 78–79) sit above `.tabs-bar` and scroll out of view when users work in `#panel-mcp`, `#panel-reports`, or `#panel-auth`. Async actions in `app.js` never set `aria-busy` or disable submit buttons, and banners lack a dismiss button.
- **Concrete Proposed Change**:
  1. Keep `#status-banner` (`role="status"`, `aria-live="polite"`) and `#error-banner` (`role="alert"`, `aria-live="assertive"`) in the DOM, and wrap them in a sticky/docked `.banner-region` container (`position: sticky; top: 4.5rem; z-index: 25;` on desktop/tablet, respecting `prefers-reduced-motion`).
  2. Inside `showStatus()` and `showError()`, populate a `<span class="banner-text">` child and append a `<button type="button" class="btn btn-small banner-dismiss" aria-label="Dismiss notification">Dismiss</button>` that invokes `clearBanners()` (without using `innerHTML`).
  3. Add a `withBusyAction(triggerEl, asyncFn)` helper in `app.js` that sets `triggerEl.disabled = true`, `triggerEl.setAttribute('aria-busy', 'true')`, and restores both in `finally` across all fetch/POST handlers.
- **User Impact**: Eliminates missed feedback on long panels, stops accidental double-submissions (e.g., duplicate `draft-event` or `checkin` calls), and gives users control to clear banners.
- **CSP & MWG Compliance Verification**:
  - Uses `createEl('span')` and `createEl('button')` + `textContent`; zero `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`, zero `setAttribute('style', ...)` or inline `style="..."`.
  - Preserves `STRICT_CSP_HEADER` (`style-src 'self'`), `<meta name="color-scheme" content="light dark">`, `<meta name="text-scale" content="scale">`, `prefers-reduced-motion`, and non-color `::before` cues (`✓` / `!`) on `.banner`.
  - Does not alter `<dialog>`, `#form-reports`, or removed year inputs.

#### P0-2: Safe Fetch-Based Download in `#btn-download-report` (No Blind Navigation on Error)
- **Problem & Evidence**: `#btn-download-report` (`app.js` lines 2679–2688) calls `window.location.assign(url)`. When `/api/reports/...` returns HTTP `400`, `404`, or `502`, the server sends a JSON error payload (`src/web/server.ts` lines 1333–1336), causing the browser to leave the dashboard and render raw JSON.
- **Concrete Proposed Change**:
  1. Replace `window.location.assign(url)` in the `#btn-download-report` click listener with `withBusyAction(btnDownload, async () => { ... })` that calls `await fetch(url)`.
  2. If `!res.ok`, parse the JSON `{ error: { code, message } }` (with text fallback) and call `showError(msg)` in-place without leaving the dashboard.
  3. If `res.ok`, read `await res.blob()`, extract the filename from `Content-Disposition` (fallback `report.<ext>`), create an object URL via `URL.createObjectURL(blob)`, trigger a synthetic `<a download="...">` click (not appended with `style` attributes; `createEl('a', { attrs: { href: objectUrl, download: filename, hidden: '' } })`), and revoke via `URL.revokeObjectURL(objectUrl)` inside a `setTimeout(..., 1000)`.
- **User Impact**: Prevents destructive navigation loss when exporting invalid event IDs, unconfigured communities, or failed upstream requests.
- **CSP & MWG Compliance Verification**:
  - `fetch()` targets same-origin `/api/reports/*` (`default-src 'self'`).
  - Zero `innerHTML`, zero `setAttribute('style', ...)`, uses `hidden` HTML attribute rather than inline styles, and preserves `STRICT_CSP_HEADER` and all `test/web-and-cli.test.ts` report route contracts.

#### P0-3: Automatic Chapter Slug-to-ID Resolution in `setSessionChapter()`
- **Problem & Evidence**: Typing a slug such as `gdg-montreal` into `#cfg-default-chapter`, `#events-chapter`, or `#report-event-search-chapter` calls `setSessionChapter({ input: value })` (`app.js` lines 588, 838, 1202). `getMcpChapterValue(ch)` (lines 282–285) then writes `gdg-montreal` into `#draft-chapter-id`, `#lookup-chapter-id`, `#mod-chapter-id`, `#chinfo-id`, and `#search-chapter`, even though MCP endpoints expect numeric chapter IDs (e.g., `954`).
- **Concrete Proposed Change**:
  1. Add an async `resolveSessionChapterMetadata(ref)` helper in `app.js` that queries `GET /api/public/chapters?search=<ref>` when `sessionChapter` has `input` set but is missing either `id` or `slug` (and `health.configured === true`).
  2. Match an exact case-insensitive `ch.slug === ref` or `String(ch.id) === ref` (or single exact result) and merge `{ id, slug, title, input }` via `setSessionChapter(..., { force: false })`.
  3. Trigger resolution after `formAdhocConfig` submit (when `#cfg-default-chapter` is provided) and on `refreshHealthAndConfig()` if `sessionChapter` only has `input`.
- **User Impact**: Guarantees seamless cross-tab continuity where entering `gdg-montreal` auto-populates `gdg-montreal` in Public/Report inputs and `954` in MCP Chapter ID inputs.
- **CSP & MWG Compliance Verification**:
  - Pure `fetchJsonApi()` + `sessionStorage` JSON update of public chapter identifiers (zero secrets/PII); zero DOM sinks, zero inline styles, full `STRICT_CSP_HEADER` compliance.

#### P0-4: Contextual Quick-Switch Chapter Popover/Control on `#badge-chapter` + Direct `Public Explorer` -> `Event Reports` CTA
- **Problem & Evidence**: Clicking `#badge-chapter` (`app.js` lines 512–518) forces users out of their active tab into `#tab-auth` (`#form-adhoc-config`). Meanwhile, `#public-events-output` (`app.js` lines 858–887) and `renderEventSnapshot()` (lines 678–777) lack any `Open in Event Reports` button.
- **Concrete Proposed Change**:
  1. Add a lightweight native `<dialog id="chapter-picker-dialog" closedby="any" aria-labelledby="chapter-picker-title">` (reusing the existing `closedBy` fallback helper) or inline bar triggered by `#badge-chapter`, containing a single chapter search/input + `Set Active Chapter` / `Clear` buttons and a link to `Connection & Auth` if community URL is unconfigured.
  2. In `#public-events-output` table rows and at the top of `renderEventSnapshot()` (rendered in `#detail-dialog` and `#public-event-detail-output`), add an `Open in Event Reports` `<button type="button" class="btn btn-primary btn-small">` that calls `setSessionEvent({ id: ev.id, title: ev.title, startDate: ev.startDate })`, sets `#report-scope` to `'event'` + calls `syncReportScopeUi()`, closes `#detail-dialog` if open, activates `#tab-reports`, and optionally triggers report generation or focuses `Generate Report`.
- **User Impact**: Reduces chapter switching from a multi-field config submit to 1 click from any tab, and eliminates manual Event ID copy/paste between `Public Explorer` and `Event Reports`.
- **CSP & MWG Compliance Verification**:
  - If adding `<dialog id="chapter-picker-dialog" closedby="any">`, omit `role="dialog"` and `aria-modal`, apply `dialog:modal { overscroll-behavior: contain; }`, and attach the same `closedBy` pointer fallback—preserving `scripts/lint.mjs` rules (`indexHtml` check on `role="dialog"|aria-modal`, `stylesCss` `dialog:modal` rule, zero `body:has(dialog[open])`).
  - Preserves `#form-reports` single-form structure and `#report-year` absence in `test/web-and-cli.test.ts`.

#### P0-5: Unauthenticated MCP Inline Gate & Check-In Mutual Requirement Cue
- **Problem & Evidence**: When `health.authenticated === false`, `#panel-mcp` displays 6 active forms with no inline warning, causing immediate `401 AUTH_REQUIRED` errors on submit. In `#form-mcp-checkin` (`index.html` lines 304–331), neither `#checkin-attendee-id` nor `#checkin-reg-id` explains that at least one is required for check-in (while `Attendance Summary` only needs `#checkin-event-id`).
- **Concrete Proposed Change**:
  1. Add a `<div id="mcp-auth-callout" class="warnings-box" hidden>` at the top of `#panel-mcp` (toggled in `renderHealthAndConfig()` whenever `!health.authenticated`) explaining that Community Assistant MCP tools require OAuth sign-in, with a `<button type="button" class="btn btn-secondary btn-small">` that navigates to `#tab-auth` and focuses `#btn-auth-login`.
  2. Add a `<p class="help-text">` inside `#form-mcp-checkin` stating: *"Check-In requires Event ID plus either Attendee ID or Registration ID. Attendance Summary requires Event ID only."* In the submit handler (`app.js` line 1015), validate client-side that `attendeeId || registrationId` is non-empty, calling `setAttribute('aria-invalid', 'true')` and `showError(...)` before issuing a doomed `POST`.
- **User Impact**: Prevents predictable `AUTH_REQUIRED` and `CONFIG_INVALID` round-trip failures on first use.
- **CSP & MWG Compliance Verification**:
  - Uses `.warnings-box` and `hidden` attribute (no `style="..."`), `createEl` / static HTML, and integrates with the existing `aria-invalid` / `:user-invalid` system.

---

### Priority 1 (P1) — Medium Impact: Report Workflows, Analytics Polish & MCP Usability

#### P1-1: Compact Hero Mode & Guided Cold-Start Auto-Load in `#panel-public`
- **Problem & Evidence**: `.hero-banner` (`index.html` lines 50–76) occupies full vertical height across all 4 tabs, and `#panel-public` starts completely empty even when `https://gdg.community.dev` is configured.
- **Concrete Proposed Change**:
  1. Add a `.hero-banner.hero-compact` CSS modifier (`padding: 0.875rem 1.25rem;`) hiding `.hero-subtitle` and `.hero-visual` once the user switches away from `#tab-public` or sets an active community/chapter, or include a user-toggleable collapse state in `sessionStorage`.
  2. On initial `refreshHealthAndConfig()`, if `health.configured === true` and `sessionChapter` is already set, automatically populate `#public-events-output` (first page of active chapter events) or display a non-empty starter card in `#public-chapters-output` with a 1-click `Load Chapters` / `Load <sessionChapter> Events` CTA.
- **User Impact**: Brings operational forms and tables above the fold while preserving the `developers.google.com/program` hero greeting on initial landing.
- **CSP & MWG Compliance Verification**:
  - Pure CSS class toggle (`heroBanner.classList.toggle('hero-compact', ...)`); zero inline styles, zero `innerHTML`, zero `html { font-size }` overrides.

#### P1-2: Interactive Year Grouping & Clickable Event Drilldown in `renderJsonChapterReport()`
- **Problem & Evidence**: Year filter inputs (`#report-year` and `#report-event-search-year`) were intentionally removed from `#form-reports` (`index.html`, verified by `test/web-and-cli.test.ts` line 515). However, `buildChapterReport()` already computes `metadata.availableYears` (`src/reporting/aggregator.ts` line 940), and `renderJsonChapterReport()` (`app.js` lines 2348–2410) neither surfaces interactive year-grouping pills/tabs over the loaded `report.events` nor lets users click an event row to open its Single Event Report.
- **Concrete Proposed Change**:
  1. Keep `#report-year` and `#report-event-search-year` **permanently absent** from `index.html`.
  2. Inside `renderJsonChapterReport(report)` (post-load output inside `#report-output`), read `report.metadata.availableYears` and render a client-side filter strip (`All Years` + one `<button type="button" class="badge-pill">` per year, using `aria-pressed`) that filters the rendered `report.events` rows and recalculates the visible summary KPIs purely in memory without adding form inputs or extra network calls.
  3. Add an `Inspect Report` `<button type="button" class="btn btn-secondary btn-small">` column to each row in `renderJsonChapterReport()`'s events table that calls `setSessionEvent()`, switches `#report-scope` to `'event'`, and submits/loads that event's Single Event Report.
- **User Impact**: Restores annual trend comparison and chapter-to-event drilldown right where organizers inspect rollup data, without cluttering `#form-reports`.
- **CSP & MWG Compliance Verification**:
  - Strictly preserves `assert.ok(!/id="report-year"|id="report-event-search-year"/.test(htmlText))` and single-`<form id="form-reports">` assertions in `test/web-and-cli.test.ts`.
  - Pure DOM node manipulation via `createEl()` and `replaceChildren()`.

#### P1-3: Enhance `#report-event-finder` with Status Filter, Load More & Clear Selection
- **Problem & Evidence**: `#report-event-finder` (`index.html` lines 481–498, `app.js` lines 1195–1280) hardcodes `pageSize=25` when no chapter is specified, has no status filter, and offers no `Clear` button for `#report-target` / `sessionEvent`.
- **Concrete Proposed Change**:
  1. Inside `<div id="report-event-finder">` (still inside `<form id="form-reports">`, with **no** nested `<form>` and **no** year input), add an optional `<select id="report-event-search-status">` (`All statuses`, `Published`, `Draft`, `Completed`) and pass `status` in `runReportEventSearch()`'s query string.
  2. When `data.next` or `data.count > events.length` is returned by `/api/public/events` or `/api/public/chapters/:chapter/events`, render a `Load all pages` / `Next page` button below `#report-event-search-results` using `page` or `allPages=true`.
  3. Add a `Clear Selection` `<button type="button" id="btn-report-clear-selection" class="btn btn-secondary btn-small">` next to `#report-selected-event-info` that calls `setSessionEvent(null)` and clears `#report-target`.
- **User Impact**: Prevents users from missing older or non-first-page events when searching across large communities.
- **CSP & MWG Compliance Verification**:
  - Keeps `<form id="form-reports">` free of any nested `<form>` tags and keeps `#report-year` / `#report-event-search-year` absent (`test/web-and-cli.test.ts` lines 515–521).
  - Preserves IME composition guard (`event.isComposing || event.keyCode === 229`) on finder search inputs.

#### P1-4: What-If Simulator Reset, Dynamic Capacity Bounds & Assumed Unit-Price Disclosure
- **Problem & Evidence**: In `buildForecastTabNodes()` (`app.js` lines 1739–1837), `#sim-extra-cap` is fixed to `[-50, 200]` regardless of event size, there is no Reset button, and `baseUnitPrice` silently falls back to `15` (line 1746) when `t.avgTicketPriceOverall === 0` or `t` is absent.
- **Concrete Proposed Change**:
  1. Compute dynamic slider bounds from `baseCap` / `activeSold` (e.g., `const capSpan = Math.max(200, Math.ceil((baseCap || activeSold || 100) * 0.5 / 10) * 10);`, `min = -Math.min(capSpan, Math.max(0, (baseCap || 0) - activeSold))`, `max = capSpan`, `step = capSpan >= 500 ? 10 : 5`).
  2. Add a `Reset to Baseline` `<button type="button" class="btn btn-secondary btn-small">` in `.simulator-panel` header that restores initial slider values (`defaultExtra`, `Number(baseRate.toFixed(1))`, `1.3`, `0`) and calls `updateSimulator()`.
  3. Track `const isAssumedUnitPrice = !(t && t.avgTicketPriceOverall > 0);`—when `true`, display `Unit price: ${fmtCurrency(effUnitPrice, currency)} (assumed baseline)` on the `Simulated Revenue` KPI card (or `$0` with explicit free-event note when `t && t.totalRevenue === 0 && t.tiers.every(tier => tier.price === 0)`).
- **User Impact**: Makes the simulator trustworthy for both 30-person workshops and 2,000-person DevFests, and prevents organizers from mistaking simulated `$15` revenue for real paid ticket pricing.
- **CSP & MWG Compliance Verification**:
  - Pure DOM & JS math inside `buildForecastTabNodes()`; zero inline styles or unsafe DOM sinks.

#### P1-5: CSS-Tokenized SVG Charts & Semantic Classes (`app.js`, `styles.css`, `src/reporting/formatters.ts`)
- **Problem & Evidence**: `app.js` (`createProgressBarSvgNode`, `createSegmentedTierSvg`, `buildForecastChartSvgNode`, `buildRevenueTabNodes`) and `src/reporting/formatters.ts` (`buildProgressBarSvg`, `buildForecastTrajectorySvg`, `formatEventHtml`) embed hardcoded hex fills/strokes (`#94a3b8`, `#1a73e8`, `#1e8e3e`, `#d93025`, `#f9ab00`, `#9334e6`, `#2563eb`, `#16a34a`, `#dc2626`, `#d97706`, `#cbd5e1`). In dark mode and `forced-colors: active`, these colors lose contrast or diverge from CSS variables (`--g-blue`, `--g-green`, `--g-yellow`, `--g-red`), and `.legend-swatch-*` in `styles.css` (lines 1076–1081) also hardcodes light-mode hex values.
- **Concrete Proposed Change**:
  1. Replace hardcoded `fill` / `stroke` attributes in `app.js` SVG nodes with semantic CSS classes (e.g., `.svg-gridline`, `.svg-track`, `.svg-series-history`, `.svg-series-expected`, `.svg-series-conservative`, `.svg-series-optimistic`, `.svg-series-sim`, `.svg-series-cap`, `.svg-fill-ok`, `.svg-fill-warn`, `.svg-fill-err`, `.svg-fill-info`, `.svg-fill-muted`) styled in `styles.css` using `var(--g-blue)`, `var(--g-green)`, `var(--g-yellow)`, `var(--g-red)`, `var(--text-muted)`, and `@media (forced-colors: active)` overrides (`Highlight`, `CanvasText`, `GrayText`).
  2. Update `.legend-swatch-*` in `styles.css` (lines 1076–1081) to reference `var(--g-blue)`, `var(--g-green)`, `var(--text-muted)`, `var(--g-yellow)`, `var(--g-red)`, and a `--g-purple` dark/light token (`#9334e6` / `#c58af9`).
  3. Apply the same CSS-class approach in `src/reporting/formatters.ts` `SHARED_HTML_STYLE` (where `style-src 'unsafe-inline'` in `REPORT_HTML_CSP_HEADER` already permits the `<style>` block) and allow the semantic SVG classes in `app.js`'s `SAFE_SVG_ATTRS` (adding `'class'`) with an explicit `SAFE_SVG_CLASSES` allowlist in `cloneSafeReportNode()`.
- **User Impact**: Ensures crisp, WCAG-compliant chart legibility across Light Mode, Dark Mode, and Windows High Contrast, and unifies dashboard and exported HTML report visuals.
- **CSP & MWG Compliance Verification**:
  - Uses CSS classes in external `styles.css` only—zero `setAttribute('style', ...)` and zero inline `style="..."` attributes in dashboard HTML/JS.
  - Strict `SAFE_SVG_CLASSES` allowlist in `cloneSafeReportNode()` prevents arbitrary class injection from parsed HTML reports.

#### P1-6: Structured MCP Output Cards, Actionable Rows & Sticky Output Dock
- **Problem & Evidence**: `#mcp-workflow-output` (`index.html` lines 437–442) sits below 6 cards and `showMcpResult()` (`app.js` lines 943–950) renders only `<pre class="code-block">` JSON. Users must scroll down after every workflow submit and manually copy IDs out of JSON.
- **Concrete Proposed Change**:
  1. Keep `#mcp-workflow-output` (preserving existing DOM ID) inside a clean two-column or sticky-bottom/top drawer/card with a `Jump to Result` / auto-scroll (`scrollIntoView({ behavior: 'smooth', block: 'nearest' })` gated on `!prefersReducedMotion`) or place a compact `Latest Workflow Result` card directly below `MCP Server Tools`.
  2. Upgrade `showMcpResult(title, payload, workflowType)` to render structured DOM summaries above a collapsible `<details class="raw-json-details">` (`Raw JSON Payload`):
     - `lookup-events` / `search`: Table with `Use in Check-In`, `Use in Transcripts`, and `Open in Event Reports` buttons.
     - `moderation`: Queue table with inline `Approve` / `Reject` / `Flag` buttons that pre-fill `#mod-item-id` and `#mod-decision`.
     - `checkin` (`summary`): KPI cards matching `.metrics-grid` (`Registered`, `Checked In`, `Rate %`).
     - `transcripts` (`summarize`): Summary paragraph + `Key Takeaways` and `Action Items` lists.
- **User Impact**: Turns `Organizer Assistant (MCP)` from a raw API tester into a connected organizer workflow where event/item IDs flow across actions with 1 click.
- **CSP & MWG Compliance Verification**:
  - Built solely with `createEl()`, `createTable()`, and `<details>`—zero `innerHTML`, zero inline styles, full `STRICT_CSP_HEADER` compliance.

#### P1-7: Auto-Refresh OAuth Status on Tab Return + Explicit `organizerSessionId` Preservation Copy & `datetime-local` Helper
- **Problem & Evidence**:
  1. Clicking `#btn-auth-login` (`app.js` lines 640–660) opens an `noopener` tab; returning to the dashboard does not refresh `#badge-auth` or `#auth-status-summary` until `#btn-auth-refresh` is clicked manually.
  2. `#cfg-organizer-session` (`index.html` line 560) clears on submit (`app.js` line 579) while `applyRuntimeConfigUpdate` (`src/config/config.ts` lines 898–902) retains the existing server RAM cookie if omitted—which is not explained to users.
  3. `#draft-start` and `#draft-end` (`index.html` lines 250–256) use plain `type="text"` without ISO 8601 validation or format helpers.
- **Concrete Proposed Change**:
  1. Track `let pendingOAuthRefresh = false;` when `#btn-auth-login` opens the authorization URL; listen to `window` `'focus'` and `document` `'visibilitychange'` (when `document.visibilityState === 'visible'`) to call `refreshHealthAndConfig()` once (clearing the flag if `health.authenticated` becomes `true` or after a short window).
  2. Add a `<p id="cfg-session-hint" class="help-text">` below `#cfg-organizer-session` dynamically updated in `renderHealthAndConfig()`: when `health.hasOrganizerSession` is `true`, display *"An active session cookie is stored in server RAM. Leave blank to keep it, enter a new cookie to replace it, or click Clear Session Cookie."*
  3. Add ISO 8601 regex/date validation (`pattern` or custom validity check on blur/submit) plus an optional quick `datetime-local` picker sync or `"Use local ISO timestamp"` helper button next to `#draft-start` / `#draft-end` (keeping `#draft-start` and `#draft-end` IDs and `Z`/offset ISO support intact).
- **User Impact**: Eliminates stale `"Signed out"` badges after OAuth completion, prevents accidental confusion about RAM cookie persistence, and catches malformed draft timestamps before submission.
- **CSP & MWG Compliance Verification**:
  - Never stores `organizerSessionId` or OAuth tokens in `sessionStorage`/`localStorage` (`input[type="password"]` remains cleared on submit).
  - Preserves `:user-invalid` <-> `aria-invalid` synchronization in `app.js` (lines 2691–2773).

---

### Priority 2 (P2) — Polish, Responsive Ergonomics & Accessibility Refinements

#### P2-1: Dynamic Viewport Height (`100dvh`) for `<dialog>` & `.dialog-body`
- **Problem & Evidence**: `styles.css` lines 745 and 781 set `max-height: calc(100vh - 3rem);` on `dialog` and `max-height: calc(100vh - 9rem);` on `.dialog-body`, which can clip under dynamic mobile browser toolbars.
- **Concrete Proposed Change**: Add progressive `100dvh` declarations after the `100vh` fallbacks (`max-height: calc(100vh - 3rem); max-height: calc(100dvh - 3rem);` and `calc(100dvh - 9rem)` on `.dialog-body`).
- **User Impact**: Prevents clipped close buttons or cut-off snapshot tables on iOS/Android mobile browsers.
- **CSP & MWG Compliance Verification**: External `styles.css` only; preserves `dialog:modal { overscroll-behavior: contain; }`, `dialog::backdrop { overflow: hidden; overscroll-behavior: contain; }`, and native `<dialog closedby="any">`.

#### P2-2: Responsive `.field-checkbox` Alignment & Consistent `.card-eyebrow` Metadata
- **Problem & Evidence**: `.field-checkbox` (`styles.css` lines 519–524) hardcodes `padding-top: 1.25rem`, causing excess top gap on standalone checkboxes (`#report-include-mcp`) and single-column mobile forms. Meanwhile, some cards (`Event Snapshot & Co-hosted Chapters`, MCP cards) omit `.card-eyebrow`.
- **Concrete Proposed Change**: Keep `padding-top: 0` on `.field-checkbox` by default and apply `align-self: end; padding-bottom: 0.5625rem;` only inside multi-column `.form-row` via `@media (min-width: 36rem)` (or target `.form-row > .field-checkbox` when paired with sibling `.field` controls). Add consistent `.card-eyebrow` labels (`Public API`, `Workflow 1–7`, `Session & OAuth`) across cards.
- **User Impact**: Removes awkward vertical gaps in `#form-reports` and stacked mobile forms while tightening visual rhythm.
- **CSP & MWG Compliance Verification**: Pure external CSS & static HTML text; zero `html { font-size }` overrides, full `text-scale: scale` compatibility.

#### P2-3: Keyboard-Accessible Horizontal Scroll Regions for `.table-wrap` & Mobile `.tablist` Overflow Cues
- **Problem & Evidence**: `createTable()` and `createKeyValueTable()` (`app.js` lines 81–130) render `<div class="table-wrap">` without `tabindex="0"` or `role="region"`/`aria-label`. `.tablist` (`styles.css` lines 368–378) and `.report-tablist` (lines 993–1004) clip overflowing tabs horizontally on narrow viewports with no scroll hint.
- **Concrete Proposed Change**:
  1. In `createTable()` and `createKeyValueTable()` (and `cloneSafeReportNode()` when wrapping `TABLE`), accept/set `tabindex="0"`, `role="region"`, and a descriptive `aria-label` (e.g., `"Scrollable data table"`) on `.table-wrap`, plus `:focus-visible` outline styling in `styles.css`.
  2. Add subtle CSS scroll-shadow / `mask-image` or `scrollbar-width: thin` styling on `.tablist` and `.report-tablist` (with `forced-colors: active` fallback) so narrow-screen users see that more tabs exist horizontally.
- **User Impact**: Enables keyboard-only users to pan wide financial/promo tables with Left/Right arrows and improves mobile tab discoverability.
- **CSP & MWG Compliance Verification**: Pure HTML attributes via `createEl()` + external `styles.css`; zero inline styles or `innerHTML`.

#### P2-4: Scoped Nested Report Tab IDs, Subtab Count Badges & `sessionStorage` URL Hash Sync
- **Problem & Evidence**: `createNestedReportTabs()` (`app.js` lines 1644–1645) assigns global IDs (`report-subtab-forecast`) without surface counts, and `#report-promo-filter` only filters client-side with no result count readout. Additionally, refreshing or copying a URL drops the active top-level tab (`#tab-public`, `#tab-mcp`, `#tab-reports`, `#tab-auth`).
- **Concrete Proposed Change**:
  1. Suffix `createNestedReportTabs()` IDs with a monotonic instance counter (`let reportInstanceSeq = 0;`) so re-rendered reports never risk duplicate ID collisions during transitions, and include concise count labels on subtabs (e.g., `Tiers & Promo Codes (4/12)` or `Event Details & Program (85%)`).
  2. Sync the active top-level tab key (`public`, `mcp`, `reports`, `auth`) to `window.location.hash` (`#tab=reports`) using `history.replaceState` on `activateTab()` and restore it on page load (never placing secrets, cookies, or tokens in the URL).
- **User Impact**: Lets organizers bookmark or refresh directly into `#tab=reports` or `#tab=mcp` and immediately see where data density lives across report subtabs.
- **CSP & MWG Compliance Verification**: Uses safe `history.replaceState` with allowlisted tab keys only (`public|mcp|reports|auth`); zero PII/secrets in URLs, zero `innerHTML`, zero inline styles.

---

## 4. Verification Matrix Against `scripts/lint.mjs` & `test/web-and-cli.test.ts`

Before implementing any proposal above, verify the resulting changes against every automated check already enforced in the repository:

| Check / Invariant | Enforcement Location | Verified Compatibility Across P0–P2 |
|---|---|---|
| Zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` | `scripts/lint.mjs`, `test/web-and-cli.test.ts` | All dynamic DOM nodes use `createEl()`, `createSvgEl()`, `textContent`, `DOMParser` + `cloneSafeReportNode()` allowlists, and `replaceChildren()`. |
| Zero `setAttribute('style', ...)` or inline `style="..."` | `scripts/lint.mjs`, `test/web-and-cli.test.ts`, `STRICT_CSP_HEADER` (`style-src 'self'`) | All visual states (`.hero-compact`, `.banner-dismiss`, `.svg-series-*`, `hidden` download anchor) use CSS classes or HTML `hidden` attribute in `styles.css`. |
| `<meta name="color-scheme" content="light dark">` & `<meta name="text-scale" content="scale">` | `scripts/lint.mjs`, `test/web-and-cli.test.ts` | Preserved untouched; SVG hex cleanup (P1-5) improves light/dark and `forced-colors` compliance. |
| Native `<dialog closedby="any">` without `role="dialog"` / `aria-modal` + `closedBy` fallback | `scripts/lint.mjs`, `test/web-and-cli.test.ts` | Preserved on `#detail-dialog` and any optional `#chapter-picker-dialog` (P0-4). |
| `dialog:modal { overscroll-behavior: contain; }`, no `body:has(dialog[open])`, no `html { font-size }` | `scripts/lint.mjs`, `test/web-and-cli.test.ts` | `100dvh` upgrade (P2-1) and `.field-checkbox` fix (P2-2) preserve all modal scroll-containment and font-scale rules. |
| `:user-invalid` <-> `aria-invalid` sync + IME guard (`event.isComposing`) | `test/web-and-cli.test.ts` | Preserved on all existing and new controls (`#draft-start` ISO check in P1-7, Check-In check in P0-5, finder in P1-3). |
| `#report-year` / `#report-event-search-year` absent & single `<form id="form-reports">` | `test/web-and-cli.test.ts` (lines 515–521) | Post-load interactive year pills live inside `#report-output` via `renderJsonChapterReport()` (P1-2); `#report-event-finder` additions (P1-3) add no nested `<form>` and no year inputs. |
| Zero secrets/tokens/cookies in `sessionStorage`, `localStorage`, or URLs | `src/web/server.ts`, `test/web-and-cli.test.ts` | `sessionStorage` and `#tab=...` hash (P2-4) store only public chapter/event IDs and tab keys; `organizerSessionId` stays password-masked and server RAM-only (P1-7). |
