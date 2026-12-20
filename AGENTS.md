---
description: Bevy Community Manager engineering invariants, OAuth/CSRF rules, CSP/MWG guardrails, and documentation parity requirements.
---

# Bevy Community Manager Rules

## 1. Product & Startup Contracts
- Default target Bevy community URL in UI flows to `https://gdg.community.dev` without prompting users for it (keep `loadConfig()` returning unconfigured when env/file/CLI omit it so unit tests continue to pass).
- Start the Web Organizer Dashboard on the 2-step `#onboarding-gate`: **Step 1 (OAuth Sign-In)** -> **Step 2 (Organizer Chapter Picker)**, with a per-tab `Continue in Public Mode` escape hatch (`bevy_manager_gate_skip_public`).
- Keep `#report-year` and `#report-event-search-year` absent from `src/web/public/index.html`, and keep `<form id="form-reports">` free of nested `<form>` elements. Post-load year filtering lives inside `#report-output` via `renderJsonChapterReport()`.
- Render HTML report previews visually via `new DOMParser()` + strict tag/SVG/class/URL allowlists (`cloneSafeReportNode()`), never raw HTML source, `innerHTML`, or `<iframe>`.
- Resolve chapter slugs to numeric IDs (`resolveSessionChapterMetadata()`) so public inputs receive `slug || id || input` while MCP inputs receive `id || input || slug`.

## 2. Strict CSP, CSS `[hidden]`, & MWG Invariants
- Never introduce `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `setAttribute('style', ...)`, or inline `style="..."` attributes in `src/web/public/`.
- Preserve `STRICT_CSP_HEADER` (`default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`) and `REPORT_HTML_CSP_HEADER`.
- Keep `<meta name="color-scheme" content="light dark">` and `<meta name="text-scale" content="scale">` in `index.html`; never add root `html { font-size: ... }` or `body:has(dialog[open])` in `styles.css`.
- Use native `<dialog closedby="any">` without redundant `role="dialog"` or `aria-modal`, paired with `dialog:modal { overscroll-behavior: contain; }`, `dialog::backdrop { overflow: hidden; overscroll-behavior: contain; }`, and progressive `100dvh` heights.
- **Always pair `display: flex | grid | inline-flex` classes with explicit `.class[hidden] { display: none; }`** whenever an element using that class can carry the `hidden` attribute (e.g., `.banner[hidden]`, `.stack-form[hidden]`, `.callout-row[hidden]`, `.selected-event-bar[hidden]`, `.btn[hidden]`). Otherwise CSS overrides UA `[hidden]` and renders empty boxes.
- Use CSS-tokenized `.svg-*` classes (filtered through `SAFE_SVG_CLASSES` in `src/web/public/modules/svg-charts.js`) and `@media (forced-colors: active)` overrides in both `styles.css` and `src/reporting/formatters.ts` instead of hardcoded hex chart colors.
- Keep `organizerSessionId` strictly in server RAM (`type="password" autocomplete="off"`, cleared from the input on submit, never persisted to disk or browser storage).

## 3. Bevy OAuth 2.1 (RFC 8252) & Security Rules
- Bevy DCR (`POST /o/register/`) rejects non-loopback `http://` redirect URIs with HTTP 400 (`invalid_redirect_uri`). Keep `getEffectiveRedirectUri()` defaulting to `http://127.0.0.1:<port>/api/auth/callback` unless an explicit `oauthRedirectUri` (e.g., `https://...`) is configured.
- Preserve CSRF checks (`Host`, `Sec-Fetch-Site`, `Origin`, `Content-Type: application/json`, 1 MB body cap) on all mutating `POST` routes, and preserve single-use `state` + constant-time `bevy_oauth_bind` `HttpOnly; SameSite=Lax` cookie validation on both `GET /api/auth/callback` and `POST /api/auth/complete`.

## 4. Documentation Parity & Repo Hygiene
- Whenever HTTP endpoints, CLI flags, dialogs, `sessionStorage` keys, or major Web UI flows change, update `README.md`, `docs/ARCHITECTURE.md`, and `docs/WEB_UI.md` in the same task (and keep heading numbering sequential).
- Never commit `bevy-manager.config.json`, personal user paths, usernames, OAuth tokens, or API keys.
- Run `npm run lint`, `npm run typecheck`, `npm test`, and MWG `legacy-scan` before committing or declaring UI work complete.
