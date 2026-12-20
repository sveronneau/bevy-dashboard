const statusBanner = document.getElementById('status-banner');
const errorBanner = document.getElementById('error-banner');
const badgeCommunity = document.getElementById('badge-community');
const badgeChapter = document.getElementById('badge-chapter');
const badgeAuth = document.getElementById('badge-auth');

const detailDialog = document.getElementById('detail-dialog');
const detailDialogTitle = document.getElementById('detail-dialog-title');
const detailDialogBody = document.getElementById('detail-dialog-body');
const btnDialogClose = document.getElementById('btn-dialog-close');

const chapterPickerDialog = document.getElementById('chapter-picker-dialog');
const btnChapterPickerClose = document.getElementById('btn-chapter-picker-close');
const formChapterPicker = document.getElementById('form-chapter-picker');
const chapterPickerInput = document.getElementById('chapter-picker-input');
const btnChapterPickerSearch = document.getElementById('btn-chapter-picker-search');
const btnChapterPickerClear = document.getElementById('btn-chapter-picker-clear');
const btnChapterPickerConfig = document.getElementById('btn-chapter-picker-config');
const chapterPickerResults = document.getElementById('chapter-picker-results');

const heroBanner = document.getElementById('hero-banner');
const bannerRegion = document.querySelector('.banner-region');
const tabsBar = document.querySelector('.tabs-bar');
const btnHeroToggle = document.getElementById('btn-hero-toggle');
const mcpAuthCallout = document.getElementById('mcp-auth-callout');
const btnMcpGotoAuth = document.getElementById('btn-mcp-goto-auth');
const mcpResultCard = document.getElementById('mcp-result-card');
const cfgSessionHint = document.getElementById('cfg-session-hint');

const onboardingGate = document.getElementById('onboarding-gate');
const gateStepInd1 = document.getElementById('gate-step-ind-1');
const gateStepInd2 = document.getElementById('gate-step-ind-2');
const gateStepAuth = document.getElementById('gate-step-auth');
const gateStepChapter = document.getElementById('gate-step-chapter');
const gateCommunityNote = document.getElementById('gate-community-note');
const gateAuthError = document.getElementById('gate-auth-error');
const gateAuthStatus = document.getElementById('gate-auth-status');
const gateAuthOptions = document.getElementById('gate-auth-options');
const btnGateOauthLogin = document.getElementById('btn-gate-oauth-login');
const btnGateAuthRefresh = document.getElementById('btn-gate-auth-refresh');
const btnGateSkipPublic = document.getElementById('btn-gate-skip-public');
const formGateCallback = document.getElementById('form-gate-callback');
const gateCallbackUrl = document.getElementById('gate-callback-url');
const formGateConfig = document.getElementById('form-gate-config');

function isLoopbackPageHost() {
  const h = (window.location.hostname || '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1';
}
const gateCommunityUrl = document.getElementById('gate-community-url');
const gateOauthClientId = document.getElementById('gate-oauth-client-id');
const gateOrganizerSession = document.getElementById('gate-organizer-session');
const gateChapterError = document.getElementById('gate-chapter-error');
const formGateChapter = document.getElementById('form-gate-chapter');
const gateChapterInput = document.getElementById('gate-chapter-input');
const btnGateChapterSearch = document.getElementById('btn-gate-chapter-search');
const btnGateLogout = document.getElementById('btn-gate-logout');
const gateChapterResults = document.getElementById('gate-chapter-results');

const DEFAULT_BEVY_COMMUNITY_URL = 'https://gdg.community.dev';
const SESSION_HERO_COMPACT_KEY = 'bevy_manager_hero_compact';
const SESSION_GATE_SKIP_KEY = 'bevy_manager_gate_skip_public';
const prefersReducedMotion =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let latestHealth = null;
let inFlightChapterResolution = null;
let coldStartInitialized = false;
let pendingOAuthRefreshAt = 0;
let reportInstanceSeq = 0;
let gateChaptersLoadedFor = null;

function readGateSkipPublic() {
  try {
    return window.sessionStorage.getItem(SESSION_GATE_SKIP_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeGateSkipPublic(skip) {
  try {
    if (skip) {
      window.sessionStorage.setItem(SESSION_GATE_SKIP_KEY, 'true');
    } else {
      window.sessionStorage.removeItem(SESSION_GATE_SKIP_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

function setGateBanner(el, message) {
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.replaceChildren();
    return;
  }
  el.replaceChildren(createEl('span', { className: 'banner-text', text: message }));
  el.hidden = false;
}

function setWorkspaceVisible(visible) {
  if (heroBanner) heroBanner.hidden = !visible;
  if (bannerRegion) bannerRegion.hidden = !visible;
  if (tabsBar) tabsBar.hidden = !visible;
  if (!visible) {
    for (const panel of tabPanels) {
      panel.hidden = true;
    }
  } else {
    const activeTab = tabButtons.find((t) => t.getAttribute('aria-selected') === 'true') || tabButtons[0];
    if (activeTab) {
      const targetPanelId = activeTab.getAttribute('aria-controls');
      for (const panel of tabPanels) {
        panel.hidden = panel.id !== targetPanelId;
      }
      syncHeroCompactState(activeTab.id);
    }
  }
}

async function runGateChapterSearch({ query = '', triggerEl = null, silent = false } = {}) {
  await withBusyAction(triggerEl, async () => {
    if (!silent) {
      setGateBanner(gateChapterError, '');
    }
    try {
      const trimmedQuery = query.trim();
      const renderChapterRows = (headingText, rows, isMembership) => {
        const nodes = [];
        if (headingText) {
          nodes.push(createEl('h3', { text: headingText }));
        }
        const headers = isMembership
          ? ['ID', 'Chapter', 'Role', 'Location', 'Action']
          : ['ID', 'Chapter', 'Location', 'Action'];
        nodes.push(
          createTable(
            headers,
            rows.map((ch) => {
              const selectBtn = createEl('button', {
                className: 'btn btn-primary btn-small',
                text: 'Select',
                attrs: { type: 'button' },
              });
              selectBtn.addEventListener('click', () => {
                writeGateSkipPublic(false);
                setSessionChapter(
                  {
                    id: String(ch.id),
                    slug: ch.slug || '',
                    title: ch.title || '',
                    input: ch.slug || String(ch.id),
                  },
                  { force: true },
                );
                syncOnboardingGate();
                if (typeof loadPublicEvents === 'function') {
                  void loadPublicEvents({ chapter: getPublicChapterValue(sessionChapter), triggerEl: null });
                }
                showStatus(`Welcome! Active chapter set to "${ch.title || ch.id}" (${ch.id}).`);
              });
              const locationStr = [ch.city, ch.state, ch.country].filter(Boolean).join(', ');
              if (isMembership) {
                const roleBadge = createEl('span', {
                  className: ch.isLead ? 'role-badge role-badge-lead' : 'role-badge',
                  text: ch.role || 'Organizer',
                });
                return [
                  ch.id,
                  ch.title || ch.slug || ch.id,
                  roleBadge,
                  locationStr,
                  selectBtn,
                ];
              }
              return [
                ch.id,
                ch.title || ch.slug || ch.id,
                locationStr,
                selectBtn,
              ];
            }),
            isMembership ? 'Your organized chapters table' : 'Available chapters table',
          ),
        );
        gateChapterResults.replaceChildren(...nodes);
      };

      // Phase 1: When authenticated and not filtering, prefer MCP get_my_chapters
      if (latestHealth && latestHealth.authenticated && !trimmedQuery) {
        try {
          const mine = await fetchJsonApi('/api/mcp/my-chapters');
          const myChapters = Array.isArray(mine.chapters) ? mine.chapters : [];
          if (myChapters.length > 0) {
            renderChapterRows('Your Organized Chapters', myChapters, true);
            return;
          }
        } catch {
          // Silently fall back to public chapter directory
        }
      }

      const qs = new URLSearchParams();
      if (trimmedQuery) {
        qs.set('search', trimmedQuery);
      }
      const data = await fetchJsonApi(`/api/public/chapters${qs.toString() ? `?${qs.toString()}` : ''}`);
      const results = Array.isArray(data.results) ? data.results : [];
      if (results.length === 0) {
        gateChapterResults.replaceChildren(
          createEl('p', { className: 'muted', text: 'No matching chapters found. You can still enter your chapter slug or ID above.' }),
        );
        return;
      }
      renderChapterRows(trimmedQuery ? 'Matching Chapters' : 'Chapters Directory', results, false);
    } catch (err) {
      setGateBanner(gateChapterError, err.message);
    }
  });
}

function syncOnboardingGate() {
  if (!onboardingGate || !latestHealth) return;
  const isAuthenticated = Boolean(latestHealth.authenticated);
  const hasChapter = Boolean(sessionChapter && getPublicChapterValue(sessionChapter));
  const skippedToPublic = readGateSkipPublic();

  if (gateCommunityNote) {
    const activeUrl = latestHealth.communityUrl || DEFAULT_BEVY_COMMUNITY_URL;
    gateCommunityNote.replaceChildren(
      document.createTextNode('Target community: '),
      createEl('strong', { text: activeUrl }),
    );
  }
  if (gateCommunityUrl && !gateCommunityUrl.value) {
    gateCommunityUrl.value = latestHealth.communityUrl || DEFAULT_BEVY_COMMUNITY_URL;
  }

  // Step 1: Require OAuth Sign-In first unless user explicitly chose public read-only mode
  if (!isAuthenticated && !skippedToPublic) {
    onboardingGate.hidden = false;
    gateStepAuth.hidden = false;
    gateStepChapter.hidden = true;
    gateStepInd1.className = 'step-pill is-active';
    gateStepInd2.className = 'step-pill';
    setWorkspaceVisible(false);
    return;
  }

  // Step 2: After OAuth Sign-In completes, ask which chapter the user organizes
  if (isAuthenticated && !hasChapter) {
    onboardingGate.hidden = false;
    gateStepAuth.hidden = true;
    gateStepChapter.hidden = false;
    gateStepInd1.className = 'step-pill is-done';
    gateStepInd2.className = 'step-pill is-active';
    setWorkspaceVisible(false);
    const loadKey = latestHealth.communityUrl || '';
    if (latestHealth.configured && gateChaptersLoadedFor !== loadKey) {
      gateChaptersLoadedFor = loadKey;
      void runGateChapterSearch({ query: gateChapterInput.value.trim(), silent: true });
    }
    if (gateChapterInput && document.activeElement !== gateChapterInput) {
      gateChapterInput.focus();
    }
    return;
  }

  // Authenticated + chapter selected, OR explicitly skipped to public mode
  onboardingGate.hidden = true;
  setWorkspaceVisible(true);
}

function isSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) {
    el.className = options.className;
  }
  if (options.text !== undefined) {
    el.textContent = String(options.text);
  }
  if (options.attrs) {
    for (const [key, val] of Object.entries(options.attrs)) {
      if (val !== undefined && val !== null) {
        el.setAttribute(key, String(val));
      }
    }
  }
  return el;
}

function createSafeLink(rawUrl, label) {
  const safeUrl = isSafeHttpUrl(rawUrl);
  if (!safeUrl) {
    return createEl('span', { text: label ?? (rawUrl || 'N/A') });
  }
  return createEl('a', {
    text: label ?? safeUrl,
    attrs: {
      href: safeUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
    },
  });
}

function clearBanners() {
  statusBanner.hidden = true;
  statusBanner.replaceChildren();
  errorBanner.hidden = true;
  errorBanner.replaceChildren();
}

function renderBannerContent(bannerEl, message) {
  const textSpan = createEl('span', { className: 'banner-text', text: message });
  const dismissBtn = createEl('button', {
    className: 'btn btn-secondary btn-small banner-dismiss',
    text: 'Dismiss',
    attrs: {
      type: 'button',
      'aria-label': 'Dismiss notification',
    },
  });
  dismissBtn.addEventListener('click', clearBanners);
  bannerEl.replaceChildren(textSpan, dismissBtn);
}

function showStatus(message) {
  errorBanner.hidden = true;
  errorBanner.replaceChildren();
  renderBannerContent(statusBanner, message);
  statusBanner.hidden = false;
}

function showError(message) {
  statusBanner.hidden = true;
  statusBanner.replaceChildren();
  renderBannerContent(errorBanner, message);
  errorBanner.hidden = false;
}

async function withBusyAction(triggerEl, asyncFn) {
  if (triggerEl && triggerEl.getAttribute && triggerEl.getAttribute('aria-busy') === 'true') {
    return;
  }
  const prevDisabled = triggerEl ? Boolean(triggerEl.disabled) : false;
  if (triggerEl) {
    triggerEl.disabled = true;
    triggerEl.setAttribute('aria-busy', 'true');
  }
  try {
    return await asyncFn();
  } finally {
    if (triggerEl) {
      triggerEl.disabled = prevDisabled;
      triggerEl.removeAttribute('aria-busy');
    }
  }
}

function createTable(headers, rows, regionLabel = 'Scrollable data table') {
  const wrap = createEl('div', {
    className: 'table-wrap',
    attrs: {
      tabindex: '0',
      role: 'region',
      'aria-label': regionLabel,
    },
  });
  const table = createEl('table');
  const thead = createEl('thead');
  const headRow = createEl('tr');
  for (const h of headers) {
    headRow.appendChild(createEl('th', { text: h, attrs: { scope: 'col' } }));
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = createEl('tbody');
  for (const row of rows) {
    const tr = createEl('tr');
    for (const cell of row) {
      const td = createEl('td');
      if (cell instanceof Node) {
        td.appendChild(cell);
      } else {
        td.textContent = cell === null || cell === undefined || cell === '' ? 'N/A' : String(cell);
      }
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function createKeyValueTable(entries, regionLabel = 'Details table') {
  const wrap = createEl('div', {
    className: 'table-wrap',
    attrs: {
      tabindex: '0',
      role: 'region',
      'aria-label': regionLabel,
    },
  });
  const table = createEl('table');
  const tbody = createEl('tbody');
  for (const [label, value] of entries) {
    const tr = createEl('tr');
    tr.appendChild(createEl('th', { text: label, attrs: { scope: 'row' } }));
    const td = createEl('td');
    if (value instanceof Node) {
      td.appendChild(value);
    } else {
      td.textContent = value === null || value === undefined || value === '' ? 'N/A' : String(value);
    }
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function openDetailDialog(title, contentNodes) {
  detailDialogTitle.textContent = title;
  detailDialogBody.replaceChildren(...contentNodes);
  if (typeof detailDialog.showModal === 'function') {
    detailDialog.showModal();
  }
}

btnDialogClose.addEventListener('click', () => {
  detailDialog.close();
});

function wireDialogBackdropClose(dialogEl) {
  if (!dialogEl || 'closedBy' in HTMLDialogElement.prototype) {
    return;
  }
  const isOutsideDialog = (e) => {
    const r = dialogEl.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialogEl.addEventListener('pointerdown', (e) => {
    pressedOutside = isOutsideDialog(e);
  });
  dialogEl.addEventListener('pointerup', (e) => {
    if (pressedOutside && isOutsideDialog(e)) {
      dialogEl.close();
    }
    pressedOutside = false;
  });
}

const mcpToolRunnerDialog = document.getElementById('mcp-tool-runner-dialog');
const mcpToolRunnerTitle = document.getElementById('mcp-tool-runner-title');
const mcpToolRunnerDesc = document.getElementById('mcp-tool-runner-desc');
const mcpToolRunnerMeta = document.getElementById('mcp-tool-runner-meta');
const mcpToolRunnerError = document.getElementById('mcp-tool-runner-error');
const mcpToolRunnerFields = document.getElementById('mcp-tool-runner-fields');
const mcpToolRunnerRawJson = document.getElementById('mcp-tool-runner-raw-json');
const formMcpToolRunner = document.getElementById('form-mcp-tool-runner');
const btnToolRunnerClose = document.getElementById('btn-tool-runner-close');
const btnToolRunnerCancel = document.getElementById('btn-tool-runner-cancel');
const btnToolRunnerSubmit = document.getElementById('btn-tool-runner-submit');

const confirmActionDialog = document.getElementById('confirm-action-dialog');
const confirmActionTitle = document.getElementById('confirm-action-title');
const confirmActionMessage = document.getElementById('confirm-action-message');
const btnConfirmClose = document.getElementById('btn-confirm-close');
const btnConfirmCancel = document.getElementById('btn-confirm-cancel');
const btnConfirmAccept = document.getElementById('btn-confirm-accept');

wireDialogBackdropClose(detailDialog);
wireDialogBackdropClose(chapterPickerDialog);
wireDialogBackdropClose(mcpToolRunnerDialog);
wireDialogBackdropClose(confirmActionDialog);

let activeConfirmResolve = null;

function settleConfirmDialog(accepted) {
  const resolve = activeConfirmResolve;
  activeConfirmResolve = null;
  if (confirmActionDialog && confirmActionDialog.open) {
    confirmActionDialog.close();
  }
  if (typeof resolve === 'function') {
    resolve(Boolean(accepted));
  }
}

if (btnConfirmClose) {
  btnConfirmClose.addEventListener('click', () => settleConfirmDialog(false));
}
if (btnConfirmCancel) {
  btnConfirmCancel.addEventListener('click', () => settleConfirmDialog(false));
}
if (btnConfirmAccept) {
  btnConfirmAccept.addEventListener('click', () => settleConfirmDialog(true));
}
if (confirmActionDialog) {
  confirmActionDialog.addEventListener('cancel', () => {
    settleConfirmDialog(false);
  });
  confirmActionDialog.addEventListener('close', () => {
    if (activeConfirmResolve) {
      settleConfirmDialog(false);
    }
  });
}

function confirmAction({ title = 'Confirm Action', message = 'Are you sure?', confirmLabel = 'Confirm', destructive = false } = {}) {
  if (!confirmActionDialog || typeof confirmActionDialog.showModal !== 'function') {
    return Promise.resolve(true);
  }
  if (activeConfirmResolve) {
    settleConfirmDialog(false);
  }
  confirmActionTitle.textContent = title;
  confirmActionMessage.textContent = message;
  btnConfirmAccept.textContent = confirmLabel;
  btnConfirmAccept.className = destructive ? 'btn btn-danger' : 'btn btn-primary';
  return new Promise((resolve) => {
    activeConfirmResolve = resolve;
    confirmActionDialog.showModal();
  });
}

// Accessible Tab Management (scoped to top-level workspace tabs)
const tabButtons = Array.from(document.querySelectorAll('.tabs-bar [role="tab"]'));
const tabPanels = Array.from(document.querySelectorAll('.container > [role="tabpanel"]'));
const TAB_HASH_KEYS = new Map([
  ['tab-public', 'public'],
  ['tab-mcp', 'mcp'],
  ['tab-reports', 'reports'],
  ['tab-auth', 'auth'],
]);
const HASH_KEY_TO_TAB_ID = new Map([
  ['public', 'tab-public'],
  ['mcp', 'tab-mcp'],
  ['reports', 'tab-reports'],
  ['auth', 'tab-auth'],
]);

function readHeroCompactPref() {
  try {
    return window.sessionStorage.getItem(SESSION_HERO_COMPACT_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeHeroCompactPref(isCompact) {
  try {
    window.sessionStorage.setItem(SESSION_HERO_COMPACT_KEY, isCompact ? 'true' : 'false');
  } catch {
    // Ignore storage access errors
  }
}

function syncHeroCompactState(activeTabId) {
  if (!heroBanner) return;
  const userCompact = readHeroCompactPref();
  const effectiveCompact = userCompact || (activeTabId && activeTabId !== 'tab-public');
  heroBanner.classList.toggle('hero-compact', Boolean(effectiveCompact));
  if (btnHeroToggle) {
    btnHeroToggle.textContent = userCompact ? 'Expand Banner' : 'Compact Banner';
    btnHeroToggle.setAttribute('aria-expanded', userCompact ? 'false' : 'true');
  }
}

if (btnHeroToggle) {
  btnHeroToggle.addEventListener('click', () => {
    const nextCompact = !readHeroCompactPref();
    writeHeroCompactPref(nextCompact);
    const activeTab = tabButtons.find((t) => t.getAttribute('aria-selected') === 'true');
    syncHeroCompactState(activeTab ? activeTab.id : 'tab-public');
  });
}

function activateTab(nextTab, moveFocus = false, options = {}) {
  for (const tab of tabButtons) {
    const selected = tab === nextTab;
    tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    tab.setAttribute('tabindex', selected ? '0' : '-1');
  }
  const targetPanelId = nextTab.getAttribute('aria-controls');
  for (const panel of tabPanels) {
    panel.hidden = panel.id !== targetPanelId;
  }
  syncHeroCompactState(nextTab.id);
  const hashKey = TAB_HASH_KEYS.get(nextTab.id);
  if (hashKey && options.updateHash !== false && typeof history !== 'undefined' && typeof history.replaceState === 'function') {
    const nextHash = `#tab=${hashKey}`;
    if (window.location.hash !== nextHash) {
      history.replaceState(null, '', nextHash);
    }
  }
  if (typeof nextTab.scrollIntoView === 'function') {
    nextTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  if (moveFocus) {
    nextTab.focus();
  }
}

function restoreTabFromHash() {
  const match = /^#tab=([a-z]+)$/i.exec(window.location.hash || '');
  if (!match) {
    syncHeroCompactState('tab-public');
    return;
  }
  const tabId = HASH_KEY_TO_TAB_ID.get(match[1].toLowerCase());
  const target = tabId ? document.getElementById(tabId) : null;
  if (target) {
    activateTab(target, false, { updateHash: false });
  } else {
    syncHeroCompactState('tab-public');
  }
}

for (let i = 0; i < tabButtons.length; i += 1) {
  const tab = tabButtons[i];
  tab.addEventListener('click', () => activateTab(tab, false));
  tab.addEventListener('keydown', (event) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (i + 1) % tabButtons.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (i - 1 + tabButtons.length) % tabButtons.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabButtons.length - 1;
    }
    if (nextIndex !== -1) {
      event.preventDefault();
      activateTab(tabButtons[nextIndex], true);
    }
  });
}

restoreTabFromHash();
window.addEventListener('hashchange', restoreTabFromHash);

async function fetchJsonApi(url, options = {}) {
  const res = await fetch(url, options);
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const payload = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const message =
      payload && typeof payload === 'object' && payload.error && payload.error.message
        ? `[${payload.error.code || res.status}] ${payload.error.message}`
        : `Request failed with HTTP ${res.status}`;
    throw new Error(message);
  }
  return payload;
}

async function postJsonApi(url, bodyObj = {}) {
  return fetchJsonApi(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(bodyObj),
  });
}

// Connection & Auth Status + Ad-hoc Config
const authStatusSummary = document.getElementById('auth-status-summary');
const configSummary = document.getElementById('config-summary');
const formAdhocConfig = document.getElementById('form-adhoc-config');
const cfgCommunityUrl = document.getElementById('cfg-community-url');
const cfgMcpEndpoint = document.getElementById('cfg-mcp-endpoint');
const cfgOauthClientId = document.getElementById('cfg-oauth-client-id');
const cfgOauthScopes = document.getElementById('cfg-oauth-scopes');
const cfgDefaultChapter = document.getElementById('cfg-default-chapter');
const cfgOrganizerSession = document.getElementById('cfg-organizer-session');
const cfgAgentSetupUrl = document.getElementById('cfg-agent-setup-url');
const cfgOauthRedirectUri = document.getElementById('cfg-oauth-redirect-uri');
const cfgTimeoutMs = document.getElementById('cfg-timeout-ms');
const cfgMaxPages = document.getElementById('cfg-max-pages');
const cfgAllowInsecureHttp = document.getElementById('cfg-allow-insecure-http');
const btnCfgClearSession = document.getElementById('btn-cfg-clear-session');
const btnCfgReset = document.getElementById('btn-cfg-reset');

// Session-sticky Chapter & Selected Event state (public identifiers only, zero secrets)
const SESSION_CHAPTER_KEY = 'bevy_manager_session_chapter';
const SESSION_EVENT_KEY = 'bevy_manager_session_event';
const SESSION_COMMUNITY_KEY = 'bevy_manager_session_community';

function readSessionJson(key) {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeSessionJson(key, value) {
  try {
    if (value === null || value === undefined) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

let sessionChapter = readSessionJson(SESSION_CHAPTER_KEY);
let sessionEvent = readSessionJson(SESSION_EVENT_KEY);
let activeCommunityUrl = readSessionJson(SESSION_COMMUNITY_KEY);

function getPublicChapterValue(ch) {
  if (!ch) return '';
  return ch.slug || ch.id || ch.input || '';
}

function getMcpChapterValue(ch) {
  if (!ch) return '';
  return ch.id || ch.input || ch.slug || '';
}

function sameChapterRef(a, b) {
  if (!a || !b) return false;
  const aVals = [a.id, a.slug, a.input].filter(Boolean).map((v) => String(v).toLowerCase());
  const bVals = [b.id, b.slug, b.input].filter(Boolean).map((v) => String(v).toLowerCase());
  return aVals.some((v) => bVals.includes(v));
}

function updateChapterBadge() {
  if (sessionChapter && getPublicChapterValue(sessionChapter)) {
    const labelName = sessionChapter.title || getPublicChapterValue(sessionChapter);
    const idSuffix =
      sessionChapter.id && sessionChapter.title && String(sessionChapter.id) !== sessionChapter.title
        ? ` (${sessionChapter.id})`
        : '';
    badgeChapter.textContent = `Chapter: ${labelName}${idSuffix}`;
    badgeChapter.className = 'badge badge-button badge-ok';
  } else {
    badgeChapter.textContent = 'Chapter: Not set (click to set)';
    badgeChapter.className = 'badge badge-button badge-neutral';
  }
}

function applyChapterToInput(inputEl, nextVal, prevVals, force) {
  if (!inputEl) return;
  const cur = inputEl.value.trim();
  if (force || cur === '' || prevVals.includes(cur)) {
    inputEl.value = nextVal;
  }
}

function setSessionChapter(next, options = {}) {
  const force = Boolean(options.force);
  const prevVals = sessionChapter
    ? [
        getPublicChapterValue(sessionChapter),
        getMcpChapterValue(sessionChapter),
        sessionChapter.input || '',
      ].filter(Boolean)
    : [];

  if (next === null) {
    sessionChapter = null;
    writeSessionJson(SESSION_CHAPTER_KEY, null);
    for (const id of [
      'cfg-default-chapter',
      'events-chapter',
      'report-event-search-chapter',
      'draft-chapter-id',
      'lookup-chapter-id',
      'mod-chapter-id',
      'chinfo-id',
      'search-chapter',
      'analytics-chapter-id',
    ]) {
      applyChapterToInput(document.getElementById(id), '', prevVals, force);
    }
    const rScope = document.getElementById('report-scope');
    if (rScope && rScope.value === 'chapter') {
      applyChapterToInput(document.getElementById('report-target'), '', prevVals, force);
    }
    updateChapterBadge();
    return;
  }

  const normalized = {
    id: next.id !== undefined && next.id !== null ? String(next.id).trim() : '',
    slug: typeof next.slug === 'string' ? next.slug.trim() : '',
    title: typeof next.title === 'string' ? next.title.trim() : '',
    input: next.input !== undefined && next.input !== null ? String(next.input).trim() : '',
  };

  if (sessionChapter && sameChapterRef(sessionChapter, normalized)) {
    sessionChapter = {
      id: normalized.id || sessionChapter.id || '',
      slug: normalized.slug || sessionChapter.slug || '',
      title: normalized.title || sessionChapter.title || '',
      input: normalized.input || sessionChapter.input || '',
    };
  } else {
    sessionChapter = normalized;
  }

  if (!getPublicChapterValue(sessionChapter)) {
    sessionChapter = null;
    writeSessionJson(SESSION_CHAPTER_KEY, null);
    updateChapterBadge();
    return;
  }

  writeSessionJson(SESSION_CHAPTER_KEY, sessionChapter);
  const publicVal = getPublicChapterValue(sessionChapter);
  const mcpVal = getMcpChapterValue(sessionChapter);

  for (const id of ['cfg-default-chapter', 'events-chapter', 'report-event-search-chapter']) {
    applyChapterToInput(document.getElementById(id), publicVal, prevVals, force);
  }
  for (const id of ['draft-chapter-id', 'lookup-chapter-id', 'mod-chapter-id', 'chinfo-id', 'search-chapter', 'analytics-chapter-id']) {
    applyChapterToInput(document.getElementById(id), mcpVal, prevVals, force);
  }
  const rScope = document.getElementById('report-scope');
  if (rScope && rScope.value === 'chapter') {
    applyChapterToInput(document.getElementById('report-target'), publicVal, prevVals, force);
  }
  updateChapterBadge();
}

async function resolveSessionChapterMetadata(ref) {
  const trimmed = typeof ref === 'string' ? ref.trim() : '';
  if (!trimmed || !latestHealth || !latestHealth.configured) {
    return;
  }
  if (
    sessionChapter &&
    sameChapterRef(sessionChapter, { input: trimmed }) &&
    sessionChapter.id &&
    sessionChapter.slug
  ) {
    return;
  }
  const cacheKey = `${latestHealth.communityUrl || ''}|${trimmed.toLowerCase()}`;
  if (inFlightChapterResolution === cacheKey) {
    return;
  }
  inFlightChapterResolution = cacheKey;
  try {
    const qs = new URLSearchParams({ search: trimmed });
    const data = await fetchJsonApi(`/api/public/chapters?${qs.toString()}`);
    const results = Array.isArray(data.results) ? data.results : [];
    const targetLower = trimmed.toLowerCase();
    const matched =
      results.find(
        (ch) =>
          (typeof ch.slug === 'string' && ch.slug.toLowerCase() === targetLower) ||
          String(ch.id) === trimmed,
      ) || (results.length === 1 ? results[0] : null);
    if (matched) {
      setSessionChapter(
        {
          id: String(matched.id),
          slug: matched.slug || '',
          title: matched.title || '',
          input: trimmed,
        },
        { force: false },
      );
    }
  } catch {
    // Non-fatal metadata enrichment; keep user-entered chapter reference
  } finally {
    if (inFlightChapterResolution === cacheKey) {
      inFlightChapterResolution = null;
    }
  }
}

function updateSelectedEventInfo() {
  const barEl = document.getElementById('report-selected-event-bar');
  const infoEl = document.getElementById('report-selected-event-info');
  const clearBtn = document.getElementById('btn-report-clear-selection');
  const rScope = document.getElementById('report-scope');
  if (!infoEl || !rScope) return;
  if (rScope.value === 'event' && sessionEvent && sessionEvent.id) {
    const dateMatch = typeof sessionEvent.startDate === 'string'
      ? /^(\d{4}-\d{2}-\d{2})/.exec(sessionEvent.startDate.trim())
      : null;
    const datePart = dateMatch ? `${dateMatch[1]}, ` : '';
    infoEl.textContent = `Selected event: ${sessionEvent.title || 'Event'} (${datePart}ID ${sessionEvent.id})`;
    infoEl.hidden = false;
    if (clearBtn) clearBtn.hidden = false;
    if (barEl) barEl.hidden = false;
  } else {
    infoEl.hidden = true;
    infoEl.textContent = '';
    if (clearBtn) clearBtn.hidden = true;
    if (barEl) barEl.hidden = true;
  }
}

function setSessionEvent(ev) {
  if (ev === null) {
    sessionEvent = null;
    writeSessionJson(SESSION_EVENT_KEY, null);
    updateSelectedEventInfo();
    return;
  }
  sessionEvent = {
    id: String(ev.id),
    title: typeof ev.title === 'string' ? ev.title : '',
    startDate: typeof ev.startDate === 'string' ? ev.startDate : '',
  };
  writeSessionJson(SESSION_EVENT_KEY, sessionEvent);
  const rScope = document.getElementById('report-scope');
  const rTarget = document.getElementById('report-target');
  if (rScope && rScope.value === 'event' && rTarget) {
    rTarget.value = sessionEvent.id;
  }
  updateSelectedEventInfo();
}

function populateConfigForm(cfg, health) {
  cfgCommunityUrl.value = cfg.communityUrl || '';
  cfgMcpEndpoint.value = cfg.mcpEndpoint || '';
  cfgOauthClientId.value = cfg.oauthClientId || '';
  cfgOauthScopes.value = Array.isArray(cfg.oauthScopes) ? cfg.oauthScopes.join(' ') : '';
  cfgAgentSetupUrl.value = cfg.agentSetupUrl || '';
  cfgOauthRedirectUri.value = cfg.oauthRedirectUri || '';
  if (health && health.redirectUri) {
    cfgOauthRedirectUri.placeholder = `Auto (${health.redirectUri})`;
  }
  cfgTimeoutMs.value = cfg.requestTimeoutMs !== undefined && cfg.requestTimeoutMs !== null ? String(cfg.requestTimeoutMs) : '';
  cfgMaxPages.value = cfg.publicMaxPages !== undefined && cfg.publicMaxPages !== null ? String(cfg.publicMaxPages) : '';
  cfgAllowInsecureHttp.checked = Boolean(cfg.allowInsecureHttp);
}

function renderHealthAndConfig(health, cfg) {
  latestHealth = health;
  badgeCommunity.textContent = health.configured
    ? `Community: ${health.communityUrl}`
    : 'Community: Not configured (click to set)';
  badgeCommunity.className = `badge badge-button ${health.configured ? 'badge-ok' : 'badge-warn'}`;

  badgeAuth.textContent = health.authenticated
    ? 'MCP Auth: Connected'
    : 'MCP Auth: Signed out';
  badgeAuth.className = `badge ${health.authenticated ? 'badge-ok' : 'badge-warn'}`;

  if (mcpAuthCallout) {
    mcpAuthCallout.hidden = Boolean(health.authenticated);
  }
  if (cfgSessionHint) {
    cfgSessionHint.textContent = health.hasOrganizerSession
      ? 'An active session cookie is stored in server RAM. Leave blank to keep it, enter a new cookie to replace it, or click Clear Session Cookie.'
      : 'Optional Bevy sessionid cookie stored in server RAM only (never saved to browser storage or disk).';
  }
  if (health.authenticated) {
    pendingOAuthRefreshAt = 0;
    writeGateSkipPublic(false);
    setGateBanner(gateAuthError, '');
    setGateBanner(gateAuthStatus, '');
    if (formGateCallback) {
      formGateCallback.hidden = true;
    }
    if (gateCallbackUrl) {
      gateCallbackUrl.value = '';
    }
  }

  const grantedScopesList = Array.isArray(health.grantedScopes) ? health.grantedScopes : [];
  authStatusSummary.replaceChildren(
    createKeyValueTable(
      [
        ['Configured', health.configured ? 'Yes' : 'No'],
        ['Community URL', createSafeLink(health.communityUrl, health.communityUrl || 'Not configured')],
        ['MCP Endpoint', health.mcpEndpoint || 'Auto-discovered on login'],
        ['Authenticated', health.authenticated ? 'Yes' : 'No'],
        ['Granted OAuth Scopes', grantedScopesList.length > 0 ? grantedScopesList.join(', ') : health.authenticated ? 'Server default' : 'None'],
        ['Organizer Session', health.hasOrganizerSession ? 'Active (server RAM)' : 'Not configured'],
        ['OAuth Callback URI', health.redirectUri || 'N/A'],
      ],
      'Authentication status table',
    ),
  );

  configSummary.replaceChildren(
    createKeyValueTable(
      Object.entries(cfg).map(([key, val]) => [
        key,
        Array.isArray(val) ? val.join(' ') : val === null ? 'null' : String(val),
      ]),
      'Active sanitized configuration table',
    ),
  );

  populateConfigForm(cfg, health);
  if (gateOauthClientId && document.activeElement !== gateOauthClientId) {
    gateOauthClientId.value = cfg.oauthClientId || '';
  }

  const nextCommunity = health.communityUrl || null;
  if (activeCommunityUrl && nextCommunity && activeCommunityUrl !== nextCommunity) {
    setSessionChapter(null, { force: true });
    setSessionEvent(null);
    gateChaptersLoadedFor = null;
  }
  activeCommunityUrl = nextCommunity;
  writeSessionJson(SESSION_COMMUNITY_KEY, activeCommunityUrl);
  if (sessionChapter) {
    setSessionChapter(sessionChapter, { force: false });
    if (health.configured && (!sessionChapter.id || !sessionChapter.slug) && sessionChapter.input) {
      void resolveSessionChapterMetadata(sessionChapter.input);
    }
  } else {
    updateChapterBadge();
  }

  syncOnboardingGate();

  if (!coldStartInitialized && health.configured) {
    coldStartInitialized = true;
    renderColdStartStarters();
  }
}

async function ensureCommunityConfiguredForGate() {
  if (latestHealth && latestHealth.configured) {
    return latestHealth;
  }
  const targetUrl = (gateCommunityUrl && gateCommunityUrl.value.trim()) || DEFAULT_BEVY_COMMUNITY_URL;
  const payload = { communityUrl: targetUrl };
  const clientId = gateOauthClientId ? gateOauthClientId.value.trim() : '';
  if (clientId) {
    payload.oauthClientId = clientId;
  }
  const result = await postJsonApi('/api/config', payload);
  renderHealthAndConfig(result.health, result.config);
  return result.health;
}

if (btnGateOauthLogin) {
  btnGateOauthLogin.addEventListener('click', async () => {
    await withBusyAction(btnGateOauthLogin, async () => {
      setGateBanner(gateAuthError, '');
      setGateBanner(gateAuthStatus, '');
      try {
        await ensureCommunityConfiguredForGate();
        const data = await postJsonApi('/api/auth/login', {});
        const safeAuthUrl = isSafeHttpUrl(data.authorizationUrl);
        if (!safeAuthUrl) {
          throw new Error('Server returned an unsafe or invalid OAuth authorizationUrl.');
        }
        pendingOAuthRefreshAt = Date.now();
        const isRemote = !isLoopbackPageHost();
        if (formGateCallback && isRemote) {
          formGateCallback.hidden = false;
        }
        const popup = window.open(safeAuthUrl, '_blank', 'noopener,noreferrer');
        if (popup) {
          setGateBanner(
            gateAuthStatus,
            isRemote
              ? 'Opened Bevy / Google OAuth sign-in in a new tab. After approving, paste the redirected 127.0.0.1 callback URL below (or return here if running on the host PC).'
              : 'Opened Bevy / Google OAuth sign-in in a new tab. Once approved, return here to select your chapter.',
          );
        } else {
          gateAuthStatus.replaceChildren(
            createEl('span', { className: 'banner-text', text: 'Popup blocked. Continue sign-in here: ' }),
          );
          gateAuthStatus.lastChild.appendChild(createSafeLink(safeAuthUrl, 'Complete Bevy OAuth Sign-In'));
          gateAuthStatus.hidden = false;
        }
      } catch (err) {
        setGateBanner(gateAuthError, err.message);
        if (gateAuthOptions) {
          gateAuthOptions.open = true;
        }
      }
    });
  });
}

if (formGateCallback) {
  formGateCallback.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = event.submitter || formGateCallback.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      setGateBanner(gateAuthError, '');
      setGateBanner(gateAuthStatus, '');
      try {
        const callbackUrl = gateCallbackUrl ? gateCallbackUrl.value.trim() : '';
        if (!callbackUrl) {
          throw new Error('Paste the full callback URL from the sign-in tab.');
        }
        await postJsonApi('/api/auth/complete', { callbackUrl });
        pendingOAuthRefreshAt = 0;
        if (gateCallbackUrl) gateCallbackUrl.value = '';
        formGateCallback.hidden = true;
        await refreshHealthAndConfig();
        showStatus('Signed in via Bevy OAuth! Select your chapter to continue.');
      } catch (err) {
        setGateBanner(gateAuthError, err.message);
      }
    });
  });
}

if (btnGateAuthRefresh) {
  btnGateAuthRefresh.addEventListener('click', async () => {
    await withBusyAction(btnGateAuthRefresh, async () => {
      setGateBanner(gateAuthError, '');
      setGateBanner(gateAuthStatus, '');
      await refreshHealthAndConfig();
      if (latestHealth && !latestHealth.authenticated) {
        setGateBanner(gateAuthStatus, 'Still signed out. Complete OAuth approval in the sign-in tab, or adjust advanced options below.');
      }
    });
  });
}

if (btnGateSkipPublic) {
  btnGateSkipPublic.addEventListener('click', async () => {
    await withBusyAction(btnGateSkipPublic, async () => {
      setGateBanner(gateAuthError, '');
      try {
        await ensureCommunityConfiguredForGate();
      } catch (err) {
        setGateBanner(gateAuthError, err.message);
        return;
      }
      writeGateSkipPublic(true);
      syncOnboardingGate();
      showStatus('Continuing in public read-only mode. Sign in via Connection & Auth anytime for MCP workflows.');
    });
  });
}

if (formGateConfig) {
  formGateConfig.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = event.submitter || formGateConfig.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      setGateBanner(gateAuthError, '');
      setGateBanner(gateAuthStatus, '');
      try {
        const communityUrl = (gateCommunityUrl && gateCommunityUrl.value.trim()) || DEFAULT_BEVY_COMMUNITY_URL;
        const oauthClientId = gateOauthClientId ? gateOauthClientId.value.trim() : '';
        const organizerSessionId = gateOrganizerSession ? gateOrganizerSession.value.trim() : '';
        const payload = {
          communityUrl,
          oauthClientId: oauthClientId || null,
        };
        if (organizerSessionId) {
          payload.organizerSessionId = organizerSessionId;
        }
        const result = await postJsonApi('/api/config', payload);
        if (gateOrganizerSession) {
          gateOrganizerSession.value = '';
        }
        renderHealthAndConfig(result.health, result.config);
        setGateBanner(gateAuthStatus, 'Saved connection options. Click Sign in with Bevy OAuth to continue.');
      } catch (err) {
        setGateBanner(gateAuthError, err.message);
      }
    });
  });
}

if (formGateChapter) {
  formGateChapter.addEventListener('submit', async (event) => {
    event.preventDefault();
    const val = gateChapterInput.value.trim();
    if (!val) {
      setGateBanner(gateChapterError, 'Please enter or select a chapter slug or ID.');
      gateChapterInput.setAttribute('aria-invalid', 'true');
      gateChapterInput.focus();
      return;
    }
    const submitBtn = event.submitter || formGateChapter.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      setGateBanner(gateChapterError, '');
      gateChapterInput.setAttribute('aria-invalid', 'false');
      writeGateSkipPublic(false);
      setSessionChapter({ input: val }, { force: true });
      await resolveSessionChapterMetadata(val);
      syncOnboardingGate();
      const label = (sessionChapter && (sessionChapter.title || sessionChapter.slug || sessionChapter.id)) || val;
      showStatus(`Welcome! Active chapter set to "${label}".`);
    });
  });
}

if (btnGateChapterSearch) {
  btnGateChapterSearch.addEventListener('click', () => {
    void runGateChapterSearch({ query: gateChapterInput.value.trim(), triggerEl: btnGateChapterSearch });
  });
}

if (btnGateLogout) {
  btnGateLogout.addEventListener('click', async () => {
    await withBusyAction(btnGateLogout, async () => {
      try {
        await postJsonApi('/api/auth/logout', {});
        pendingOAuthRefreshAt = 0;
        writeGateSkipPublic(false);
        gateChaptersLoadedFor = null;
        await refreshHealthAndConfig();
      } catch (err) {
        setGateBanner(gateChapterError, err.message);
      }
    });
  });
}

async function refreshHealthAndConfig() {
  try {
    const [health, cfg] = await Promise.all([
      fetchJsonApi('/api/health'),
      fetchJsonApi('/api/config'),
    ]);
    renderHealthAndConfig(health, cfg);
  } catch (err) {
    showError(err.message);
  }
}

badgeCommunity.addEventListener('click', () => {
  if (onboardingGate && !onboardingGate.hidden) {
    if (gateAuthOptions) {
      gateAuthOptions.open = true;
    }
    if (gateCommunityUrl) {
      gateCommunityUrl.focus();
    }
    return;
  }
  const authTab = document.getElementById('tab-auth');
  if (authTab) {
    activateTab(authTab, false);
  }
  cfgCommunityUrl.focus();
});

badgeChapter.addEventListener('click', () => {
  if (chapterPickerDialog && typeof chapterPickerDialog.showModal === 'function') {
    chapterPickerInput.value = getPublicChapterValue(sessionChapter);
    chapterPickerResults.replaceChildren();
    chapterPickerDialog.showModal();
    chapterPickerInput.focus();
    return;
  }
  const authTab = document.getElementById('tab-auth');
  if (authTab) {
    activateTab(authTab, false);
  }
  cfgDefaultChapter.focus();
});

if (btnChapterPickerClose) {
  btnChapterPickerClose.addEventListener('click', () => {
    chapterPickerDialog.close();
  });
}

if (btnChapterPickerClear) {
  btnChapterPickerClear.addEventListener('click', () => {
    setSessionChapter(null, { force: true });
    chapterPickerInput.value = '';
    chapterPickerDialog.close();
    showStatus('Cleared active session chapter.');
  });
}

if (btnChapterPickerConfig) {
  btnChapterPickerConfig.addEventListener('click', () => {
    chapterPickerDialog.close();
    const authTab = document.getElementById('tab-auth');
    if (authTab) {
      activateTab(authTab, false);
    }
    cfgCommunityUrl.focus();
  });
}

if (formChapterPicker) {
  formChapterPicker.addEventListener('submit', async (event) => {
    event.preventDefault();
    const val = chapterPickerInput.value.trim();
    if (!val) {
      setSessionChapter(null, { force: true });
      chapterPickerDialog.close();
      showStatus('Cleared active session chapter.');
      return;
    }
    const submitBtn = event.submitter || formChapterPicker.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      setSessionChapter({ input: val }, { force: true });
      await resolveSessionChapterMetadata(val);
      chapterPickerDialog.close();
      const label = sessionChapter && (sessionChapter.title || sessionChapter.slug || sessionChapter.id) || val;
      showStatus(`Active session chapter set to "${label}".`);
    });
  });
}

if (btnChapterPickerSearch) {
  btnChapterPickerSearch.addEventListener('click', async () => {
    await withBusyAction(btnChapterPickerSearch, async () => {
      clearBanners();
      try {
        const search = chapterPickerInput.value.trim();
        const qs = new URLSearchParams();
        if (search) qs.set('search', search);
        const data = await fetchJsonApi(`/api/public/chapters${qs.toString() ? `?${qs.toString()}` : ''}`);
        const results = Array.isArray(data.results) ? data.results : [];
        if (results.length === 0) {
          chapterPickerResults.replaceChildren(createEl('p', { className: 'muted', text: 'No chapters found.' }));
          return;
        }
        chapterPickerResults.replaceChildren(
          createTable(
            ['ID', 'Chapter', 'Location', 'Action'],
            results.map((ch) => {
              const selectBtn = createEl('button', {
                className: 'btn btn-primary btn-small',
                text: 'Select',
                attrs: { type: 'button' },
              });
              selectBtn.addEventListener('click', () => {
                setSessionChapter(
                  {
                    id: String(ch.id),
                    slug: ch.slug || '',
                    title: ch.title || '',
                    input: ch.slug || String(ch.id),
                  },
                  { force: true },
                );
                chapterPickerDialog.close();
                showStatus(`Active session chapter set to "${ch.title || ch.id}" (${ch.id}).`);
              });
              return [
                ch.id,
                ch.title || ch.slug || ch.id,
                [ch.city, ch.state, ch.country].filter(Boolean).join(', '),
                selectBtn,
              ];
            }),
            'Chapter picker results table',
          ),
        );
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

if (btnMcpGotoAuth) {
  btnMcpGotoAuth.addEventListener('click', () => {
    const authTab = document.getElementById('tab-auth');
    if (authTab) {
      activateTab(authTab, false);
    }
    const loginBtn = document.getElementById('btn-auth-login');
    if (loginBtn) {
      loginBtn.focus();
    }
  });
}

const heroBtnReports = document.getElementById('hero-btn-reports');
if (heroBtnReports) {
  heroBtnReports.addEventListener('click', () => {
    const reportsTab = document.getElementById('tab-reports');
    if (reportsTab) {
      activateTab(reportsTab, false);
    }
    const finderQuery = document.getElementById('report-event-search-query');
    if (finderQuery) {
      finderQuery.focus();
    }
  });
}

const heroBtnConnect = document.getElementById('hero-btn-connect');
if (heroBtnConnect) {
  heroBtnConnect.addEventListener('click', () => {
    const authTab = document.getElementById('tab-auth');
    if (authTab) {
      activateTab(authTab, false);
    }
    cfgCommunityUrl.focus();
  });
}

formAdhocConfig.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formAdhocConfig.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const prevCommunity = activeCommunityUrl;
      const defaultChapterVal = cfgDefaultChapter.value.trim();
      const optionalOrNull = (input) => {
        const trimmed = input.value.trim();
        return trimmed === '' ? null : trimmed;
      };
      const payload = {
        allowInsecureHttp: cfgAllowInsecureHttp.checked,
        communityUrl: optionalOrNull(cfgCommunityUrl),
        mcpEndpoint: optionalOrNull(cfgMcpEndpoint),
        oauthClientId: optionalOrNull(cfgOauthClientId),
        oauthScopes: optionalOrNull(cfgOauthScopes),
        agentSetupUrl: optionalOrNull(cfgAgentSetupUrl),
        oauthRedirectUri: optionalOrNull(cfgOauthRedirectUri),
      };
      const timeoutRaw = cfgTimeoutMs.value.trim();
      if (timeoutRaw !== '') {
        payload.requestTimeoutMs = Number(timeoutRaw);
      }
      const maxPagesRaw = cfgMaxPages.value.trim();
      if (maxPagesRaw !== '') {
        payload.publicMaxPages = Number(maxPagesRaw);
      }
      const orgSessionVal = cfgOrganizerSession ? cfgOrganizerSession.value.trim() : '';
      if (orgSessionVal !== '') {
        payload.organizerSessionId = orgSessionVal;
      }

      const result = await postJsonApi('/api/config', payload);
      if (cfgOrganizerSession) {
        cfgOrganizerSession.value = '';
      }
      const communityChanged = Boolean(
        prevCommunity && result.health.communityUrl && prevCommunity !== result.health.communityUrl,
      );
      if (communityChanged) {
        setSessionEvent(null);
      }
      renderHealthAndConfig(result.health, result.config);
      if (defaultChapterVal !== '') {
        setSessionChapter({ input: defaultChapterVal }, { force: true });
      } else if (communityChanged) {
        setSessionChapter(null, { force: true });
      }
      if (defaultChapterVal !== '' && result.health.configured) {
        void resolveSessionChapterMetadata(defaultChapterVal);
      }
      showStatus(
        result.health.configured
          ? `Updated runtime configuration for ${result.health.communityUrl}.`
          : 'Updated runtime configuration (no Community URL configured).',
      );
    } catch (err) {
      showError(err.message);
    }
  });
});

if (btnCfgClearSession) {
  btnCfgClearSession.addEventListener('click', async () => {
    await withBusyAction(btnCfgClearSession, async () => {
      clearBanners();
      try {
        const result = await postJsonApi('/api/config', { organizerSessionId: null });
        if (cfgOrganizerSession) {
          cfgOrganizerSession.value = '';
        }
        renderHealthAndConfig(result.health, result.config);
        showStatus('Cleared server-side organizer session cookie from RAM.');
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

btnCfgReset.addEventListener('click', async () => {
  await withBusyAction(btnCfgReset, async () => {
    clearBanners();
    try {
      const result = await postJsonApi('/api/config/reset', {});
      if (cfgOrganizerSession) {
        cfgOrganizerSession.value = '';
      }
      setSessionChapter(null, { force: true });
      setSessionEvent(null);
      renderHealthAndConfig(result.health, result.config);
      showStatus('Reset runtime configuration to server startup defaults.');
    } catch (err) {
      showError(err.message);
    }
  });
});

const btnAuthRefresh = document.getElementById('btn-auth-refresh');
btnAuthRefresh.addEventListener('click', async () => {
  await withBusyAction(btnAuthRefresh, async () => {
    clearBanners();
    await refreshHealthAndConfig();
    showStatus('Connection status refreshed.');
  });
});

const btnAuthLogin = document.getElementById('btn-auth-login');
btnAuthLogin.addEventListener('click', async () => {
  await withBusyAction(btnAuthLogin, async () => {
    clearBanners();
    try {
      const data = await postJsonApi('/api/auth/login', {});
      const safeAuthUrl = isSafeHttpUrl(data.authorizationUrl);
      if (!safeAuthUrl) {
        throw new Error('Server returned an unsafe or invalid OAuth authorizationUrl.');
      }
      pendingOAuthRefreshAt = Date.now();
      showStatus('Opening Bevy OAuth authorization URL. Status will refresh automatically when you return.');
      const popup = window.open(safeAuthUrl, '_blank', 'noopener,noreferrer');
      if (!popup) {
        const link = createSafeLink(safeAuthUrl, 'Complete OAuth Sign-In');
        authStatusSummary.appendChild(
          createEl('p', { text: 'If the sign-in tab did not open automatically, continue here: ' }),
        );
        authStatusSummary.lastChild.appendChild(link);
      }
    } catch (err) {
      showError(err.message);
    }
  });
});

let lastOAuthReturnPollAt = 0;
const handlePotentialOAuthReturn = () => {
  if (!pendingOAuthRefreshAt) return;
  const now = Date.now();
  if (now - pendingOAuthRefreshAt > 10 * 60 * 1000) {
    pendingOAuthRefreshAt = 0;
    return;
  }
  if (now - lastOAuthReturnPollAt < 1000) {
    return;
  }
  lastOAuthReturnPollAt = now;
  void refreshHealthAndConfig();
};

window.addEventListener('focus', handlePotentialOAuthReturn);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    handlePotentialOAuthReturn();
  }
});

const btnAuthLogout = document.getElementById('btn-auth-logout');
btnAuthLogout.addEventListener('click', async () => {
  await withBusyAction(btnAuthLogout, async () => {
    clearBanners();
    try {
      await postJsonApi('/api/auth/logout', {});
      pendingOAuthRefreshAt = 0;
      writeGateSkipPublic(false);
      gateChaptersLoadedFor = null;
      await refreshHealthAndConfig();
      showStatus('Signed out and cleared cached OAuth tokens.');
    } catch (err) {
      showError(err.message);
    }
  });
});

// Public Explorer
const publicChaptersOutput = document.getElementById('public-chapters-output');
const publicEventsOutput = document.getElementById('public-events-output');
const publicEventDetailOutput = document.getElementById('public-event-detail-output');

function openEventInReports(ev, autoGenerate = false) {
  if (!ev || !ev.id) return;
  if (detailDialog && detailDialog.open) {
    detailDialog.close();
  }
  const rScope = document.getElementById('report-scope');
  const rTarget = document.getElementById('report-target');
  if (rScope) {
    rScope.value = 'event';
  }
  setSessionEvent({
    id: ev.id,
    title: ev.title || '',
    startDate: ev.startDate || '',
  });
  syncReportScopeUi();
  if (rTarget) {
    rTarget.value = String(ev.id);
  }
  const reportsTab = document.getElementById('tab-reports');
  if (reportsTab) {
    activateTab(reportsTab, false);
  }
  if (autoGenerate) {
    const formReports = document.getElementById('form-reports');
    if (formReports && typeof formReports.requestSubmit === 'function') {
      formReports.requestSubmit();
    } else if (formReports) {
      formReports.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    }
  } else if (rTarget) {
    rTarget.focus();
  }
}

function renderColdStartStarters() {
  if (publicChaptersOutput && publicChaptersOutput.childNodes.length === 0) {
    const box = createEl('div', { className: 'starter-box' });
    box.appendChild(createEl('p', { className: 'muted', text: `Ready to browse chapters on ${latestHealth.communityUrl}.` }));
    const btn = createEl('button', {
      className: 'btn btn-secondary btn-small',
      text: 'Load Chapters',
      attrs: { type: 'button' },
    });
    btn.addEventListener('click', () => {
      const form = document.getElementById('form-public-chapters');
      if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
    });
    box.appendChild(btn);
    publicChaptersOutput.replaceChildren(box);
  }
  if (publicEventsOutput && publicEventsOutput.childNodes.length === 0) {
    const chapterVal = getPublicChapterValue(sessionChapter);
    if (chapterVal) {
      void loadPublicEvents({ chapter: chapterVal, triggerEl: null });
    } else {
      const box = createEl('div', { className: 'starter-box' });
      box.appendChild(createEl('p', { className: 'muted', text: 'Search by chapter or load recent community events.' }));
      const btn = createEl('button', {
        className: 'btn btn-secondary btn-small',
        text: 'Load Recent Events',
        attrs: { type: 'button' },
      });
      btn.addEventListener('click', () => {
        const form = document.getElementById('form-public-events');
        if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
      });
      box.appendChild(btn);
      publicEventsOutput.replaceChildren(box);
    }
  }
}

function renderEventSnapshot(snapshot) {
  const nodes = [];
  const ev = snapshot.event;

  const actionRow = createEl('div', { className: 'form-actions' });
  const openReportBtn = createEl('button', {
    className: 'btn btn-primary btn-small',
    text: 'Open in Event Reports',
    attrs: { type: 'button' },
  });
  openReportBtn.addEventListener('click', () => {
    openEventInReports({ id: ev.id, title: ev.title || '', startDate: ev.startDate || '' }, false);
    showStatus(`Loaded event "${ev.title || ev.id}" (ID ${ev.id}) into Event Reports.`);
  });
  actionRow.appendChild(openReportBtn);
  nodes.push(actionRow);

  nodes.push(
    createKeyValueTable(
      [
        ['Event ID', ev.id],
        ['Title', ev.title],
        ['Status', ev.status],
        ['Type', ev.eventType],
        ['Start', ev.startDate],
        ['End', ev.endDate],
        ['Virtual', ev.isVirtual === undefined ? 'Unknown' : ev.isVirtual ? 'Yes' : 'No'],
        ['Venue', ev.venueName],
        ['Location', [ev.venueAddress, ev.city, ev.country].filter(Boolean).join(', ')],
        ['URL', createSafeLink(ev.url)],
        ['Registered / Capacity', `${ev.registrationCount ?? 'N/A'} / ${ev.capacity ?? 'N/A'}`],
        ['Allows Co-hosting', ev.allowsCohosting ? 'Yes' : 'No'],
      ],
      'Event overview table',
    ),
  );

  if (snapshot.chapter) {
    nodes.push(createEl('h3', { text: 'Chapter' }));
    const chRows = [
      ['Chapter ID', snapshot.chapter.id],
      ['Title', snapshot.chapter.title],
      ['Location', [snapshot.chapter.city, snapshot.chapter.state, snapshot.chapter.country].filter(Boolean).join(', ')],
      ['URL', createSafeLink(snapshot.chapter.url)],
    ];
    if (snapshot.chapter.logoUrl) {
      chRows.push(['Logo URL', createSafeLink(snapshot.chapter.logoUrl, 'Chapter Logo')]);
    }
    nodes.push(createKeyValueTable(chRows));
  }

  nodes.push(createEl('h3', { text: `Speakers (${snapshot.speakers.length})` }));
  if (snapshot.speakers.length > 0) {
    nodes.push(
      createTable(
        ['Name', 'Title', 'Company', 'Role', 'Avatar'],
        snapshot.speakers.map((s) => [
          s.name,
          s.title,
          s.company,
          s.role,
          s.avatarUrl ? createSafeLink(s.avatarUrl, 'Avatar') : 'N/A',
        ]),
      ),
    );
  } else {
    nodes.push(createEl('p', { className: 'muted', text: 'No public speaker records available.' }));
  }

  nodes.push(createEl('h3', { text: `Agenda (${snapshot.agenda.length})` }));
  if (snapshot.agenda.length > 0) {
    nodes.push(
      createTable(
        ['Session', 'Start', 'End', 'Stage', 'Speakers'],
        snapshot.agenda.map((a) => [
          a.title,
          a.startTime,
          a.endTime,
          a.stage,
          Array.isArray(a.speakers) ? a.speakers.join(', ') : '',
        ]),
      ),
    );
  } else {
    nodes.push(createEl('p', { className: 'muted', text: 'No public agenda items available.' }));
  }

  nodes.push(createEl('h3', { text: `Co-hosted Chapters (${snapshot.cohostedEvents.length})` }));
  if (snapshot.cohostedEvents.length > 0) {
    nodes.push(
      createTable(
        ['Co-host ID', 'Chapter ID', 'Chapter Title', 'Registrations'],
        snapshot.cohostedEvents.map((c) => [
          c.id,
          c.chapterId,
          c.chapterTitle || c.chapterSlug,
          c.registrationCount,
        ]),
      ),
    );
  } else {
    nodes.push(createEl('p', { className: 'muted', text: 'No co-hosted chapters.' }));
  }

  if (Array.isArray(snapshot.warnings) && snapshot.warnings.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: 'Warnings:' }));
    const ul = createEl('ul');
    for (const w of snapshot.warnings) {
      ul.appendChild(createEl('li', { text: w }));
    }
    warnBox.appendChild(ul);
    nodes.push(warnBox);
  }

  return nodes;
}

const formPublicChapters = document.getElementById('form-public-chapters');
formPublicChapters.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formPublicChapters.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const search = document.getElementById('chapters-search').value.trim();
      const qs = new URLSearchParams();
      if (search) {
        qs.set('search', search);
      }
      const querySuffix = qs.toString() ? `?${qs.toString()}` : '';
      const data = await fetchJsonApi(`/api/public/chapters${querySuffix}`);
      if (!data.results || data.results.length === 0) {
        publicChaptersOutput.replaceChildren(createEl('p', { className: 'muted', text: 'No chapters found.' }));
        return;
      }
      publicChaptersOutput.replaceChildren(
        createTable(
          ['ID', 'Chapter', 'Location', 'Members', 'Link'],
          data.results.map((ch) => {
            const btn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: ch.title || String(ch.id),
              attrs: { type: 'button' },
            });
            btn.addEventListener('click', () => {
              setSessionChapter(
                {
                  id: String(ch.id),
                  slug: ch.slug || '',
                  title: ch.title || '',
                  input: ch.slug || String(ch.id),
                },
                { force: true },
              );
              showStatus(`Active session chapter set to "${ch.title || ch.id}".`);
            });
            return [
              ch.id,
              btn,
              [ch.city, ch.state, ch.country].filter(Boolean).join(', '),
              ch.memberCount,
              createSafeLink(ch.url, 'Open'),
            ];
          }),
          'Public chapters directory table',
        ),
      );
      showStatus(`Loaded ${data.results.length} public chapter(s).`);
    } catch (err) {
      showError(err.message);
    }
  });
});

async function loadPublicEvents({ chapter = '', status = '', search = '', cohosting = false, triggerEl = null } = {}) {
  await withBusyAction(triggerEl, async () => {
    try {
      if (chapter) {
        setSessionChapter({ input: chapter });
        void resolveSessionChapterMetadata(chapter);
      }
      const qs = new URLSearchParams();
      if (status) qs.set('status', status);
      if (search) qs.set('search', search);
      if (cohosting) qs.set('allowsCohosting', 'true');

      const basePath = chapter
        ? `/api/public/chapters/${encodeURIComponent(chapter)}/events`
        : '/api/public/events';
      const data = await fetchJsonApi(`${basePath}${qs.toString() ? `?${qs.toString()}` : ''}`);
      if (!data.results || data.results.length === 0) {
        publicEventsOutput.replaceChildren(createEl('p', { className: 'muted', text: 'No public events found.' }));
        return;
      }

      publicEventsOutput.replaceChildren(
        createTable(
          ['ID', 'Title', 'Status', 'Starts', 'Link', 'Actions'],
          data.results.map((ev) => {
            const actionsWrap = createEl('div', { className: 'action-group' });
            const inspectBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: 'Snapshot',
              attrs: { type: 'button' },
            });
            inspectBtn.addEventListener('click', async () => {
              await withBusyAction(inspectBtn, async () => {
                clearBanners();
                try {
                  document.getElementById('public-event-id').value = String(ev.id);
                  const snapshot = await fetchJsonApi(`/api/public/events/${encodeURIComponent(String(ev.id))}`);
                  openDetailDialog(`Event Snapshot: ${snapshot.event.title}`, renderEventSnapshot(snapshot));
                } catch (err) {
                  showError(err.message);
                }
              });
            });
            const reportBtn = createEl('button', {
              className: 'btn btn-primary btn-small',
              text: 'Report',
              attrs: { type: 'button', 'aria-label': `Open ${ev.title || ev.id} in Event Reports` },
            });
            reportBtn.addEventListener('click', () => {
              openEventInReports({ id: ev.id, title: ev.title || '', startDate: ev.startDate || '' }, false);
              showStatus(`Loaded event "${ev.title || ev.id}" (ID ${ev.id}) into Event Reports.`);
            });
            actionsWrap.appendChild(inspectBtn);
            actionsWrap.appendChild(reportBtn);
            return [
              ev.id,
              ev.title,
              ev.status,
              ev.startDate,
              createSafeLink(ev.url, 'Open'),
              actionsWrap,
            ];
          }),
          'Public events table',
        ),
      );
      if (triggerEl) {
        showStatus(`Loaded ${data.results.length} public event(s).`);
      }
    } catch (err) {
      if (triggerEl) {
        showError(err.message);
      } else {
        publicEventsOutput.replaceChildren(createEl('p', { className: 'muted', text: `Unable to auto-load events: ${err.message}` }));
      }
    }
  });
}

const formPublicEvents = document.getElementById('form-public-events');
formPublicEvents.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanners();
  const submitBtn = event.submitter || formPublicEvents.querySelector('button[type="submit"]');
  await loadPublicEvents({
    chapter: document.getElementById('events-chapter').value.trim(),
    status: document.getElementById('events-status').value.trim(),
    search: document.getElementById('events-search').value.trim(),
    cohosting: document.getElementById('events-cohosting').checked,
    triggerEl: submitBtn,
  });
});

const formPublicEventDetail = document.getElementById('form-public-event-detail');
formPublicEventDetail.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formPublicEventDetail.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const eventId = document.getElementById('public-event-id').value.trim();
      const snapshot = await fetchJsonApi(`/api/public/events/${encodeURIComponent(eventId)}`);
      publicEventDetailOutput.replaceChildren(...renderEventSnapshot(snapshot));
      showStatus(`Loaded snapshot for event ${snapshot.event.id}.`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const btnPublicCohosts = document.getElementById('btn-public-cohosts');
btnPublicCohosts.addEventListener('click', async () => {
  await withBusyAction(btnPublicCohosts, async () => {
    clearBanners();
    try {
      const eventId = document.getElementById('public-event-id').value.trim();
      if (!eventId) {
        throw new Error('Enter an Event ID to load co-hosted chapters.');
      }
      const data = await fetchJsonApi(`/api/public/events/${encodeURIComponent(eventId)}/cohosts`);
      if (!data.results || data.results.length === 0) {
        publicEventDetailOutput.replaceChildren(
          createEl('p', { className: 'muted', text: `No co-hosted chapters found for event ${eventId}.` }),
        );
        return;
      }
      publicEventDetailOutput.replaceChildren(
        createTable(
          ['Co-host ID', 'Source Event', 'Chapter ID', 'Chapter Title', 'Registrations'],
          data.results.map((c) => [
            c.id,
            c.sourceEventId,
            c.chapterId,
            c.chapterTitle || c.chapterSlug,
            c.registrationCount,
          ]),
          'Co-hosted chapters table',
        ),
      );
      showStatus(`Loaded ${data.results.length} co-hosted chapter record(s).`);
    } catch (err) {
      showError(err.message);
    }
  });
});

// MCP Workflows
const mcpToolsOutput = document.getElementById('mcp-tools-output');
const mcpWorkflowOutput = document.getElementById('mcp-workflow-output');

function createEventQuickActions(eventId, title, startDate) {
  const group = createEl('div', { className: 'action-group' });
  const idStr = String(eventId);
  const checkInBtn = createEl('button', {
    className: 'btn btn-secondary btn-small',
    text: 'Check-In',
    attrs: { type: 'button' },
  });
  checkInBtn.addEventListener('click', () => {
    document.getElementById('checkin-event-id').value = idStr;
    document.getElementById('checkin-event-id').focus();
    showStatus(`Filled Check-In Event ID with ${idStr}.`);
  });
  const transcriptBtn = createEl('button', {
    className: 'btn btn-secondary btn-small',
    text: 'Transcripts',
    attrs: { type: 'button' },
  });
  transcriptBtn.addEventListener('click', () => {
    document.getElementById('transcript-event-id').value = idStr;
    document.getElementById('recordings-event-id').value = idStr;
    document.getElementById('transcript-event-id').focus();
    showStatus(`Filled Transcripts & Recordings Event ID with ${idStr}.`);
  });
  const orgBtn = createEl('button', {
    className: 'btn btn-secondary btn-small',
    text: 'Organizer / Edit',
    attrs: { type: 'button' },
  });
  orgBtn.addEventListener('click', () => {
    const updateEl = document.getElementById('update-event-id');
    const orgEl = document.getElementById('org-event-id');
    if (updateEl) updateEl.value = idStr;
    if (orgEl) {
      orgEl.value = idStr;
      orgEl.focus();
    }
    showStatus(`Filled Update Event & Organizer REST Event ID with ${idStr}.`);
  });
  const reportBtn = createEl('button', {
    className: 'btn btn-primary btn-small',
    text: 'Open Report',
    attrs: { type: 'button' },
  });
  reportBtn.addEventListener('click', () => {
    openEventInReports({ id: idStr, title: title || '', startDate: startDate || '' }, false);
  });
  group.appendChild(checkInBtn);
  group.appendChild(transcriptBtn);
  group.appendChild(orgBtn);
  group.appendChild(reportBtn);
  return group;
}

function showMcpResult(title, payload, workflowType = 'generic') {
  const nodes = [createEl('h3', { text: title })];

  if (workflowType === 'lookup-events' && payload && Array.isArray(payload.events)) {
    if (payload.events.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No matching chapter events returned.' }));
    } else {
      nodes.push(
        createTable(
          ['Event ID', 'Title', 'Status', 'Start', 'Actions'],
          payload.events.map((ev) => [
            ev.id ?? ev.eventId,
            ev.title || '',
            ev.status || '',
            ev.startDate || '',
            ev.id || ev.eventId
              ? createEventQuickActions(ev.id ?? ev.eventId, ev.title, ev.startDate)
              : 'N/A',
          ]),
          'MCP chapter events table',
        ),
      );
    }
  } else if (workflowType === 'search' && payload && Array.isArray(payload.hits || payload.results)) {
    const hits = payload.hits || payload.results;
    if (hits.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No community search hits returned.' }));
    } else {
      nodes.push(
        createTable(
          ['Type', 'ID', 'Title', 'Snippet / Status', 'Actions'],
          hits.map((hit) => {
            const idVal = hit.id ?? hit.eventId ?? '';
            const isEvent = String(hit.type || '').toLowerCase().includes('event') || Boolean(hit.eventId);
            return [
              hit.type || 'item',
              idVal,
              hit.title || hit.name || '',
              hit.snippet || hit.summary || hit.status || '',
              isEvent && idVal ? createEventQuickActions(idVal, hit.title, hit.startDate) : 'N/A',
            ];
          }),
          'Community search hits table',
        ),
      );
    }
  } else if (workflowType === 'moderation' && payload) {
    const items = Array.isArray(payload.items) ? payload.items : Array.isArray(payload.queue) ? payload.queue : [];
    const grid = createEl('div', { className: 'metrics-grid' });
    const countEntries = payload.counts
      ? [
          ['Total Awaiting', payload.counts.total ?? payload.pendingCount ?? items.length],
          ['Flagged', payload.counts.flagged ?? 0],
          ['Pending Approval', payload.counts.pending ?? 0],
          ['Deletion Requests', payload.counts.deletionRequests ?? 0],
        ]
      : [['Pending Items', payload.pendingCount ?? items.length]];
    for (const [label, value] of countEntries) {
      const card = createEl('div', { className: 'metric-card' });
      card.appendChild(createEl('p', { className: 'metric-label', text: label }));
      card.appendChild(createEl('p', { className: 'metric-value', text: String(value) }));
      grid.appendChild(card);
    }
    nodes.push(grid);

    if (items.length > 0) {
      nodes.push(
        createTable(
          ['Item ID', 'Status', 'Type / Title', 'Resolve Action'],
          items.map((item) => {
            const itemId = item.id ?? item.itemId ?? '';
            const group = createEl('div', { className: 'action-group' });
            for (const decision of ['approve', 'reject', 'flag']) {
              const btn = createEl('button', {
                className: decision === 'approve' ? 'btn btn-primary btn-small' : 'btn btn-secondary btn-small',
                text: decision.charAt(0).toUpperCase() + decision.slice(1),
                attrs: { type: 'button' },
              });
              btn.addEventListener('click', () => {
                document.getElementById('mod-item-id').value = String(itemId);
                document.getElementById('mod-decision').value = decision;
                document.getElementById('mod-decision').focus();
                showStatus(`Pre-filled moderation decision "${decision}" for item ${itemId}. Click Run Moderation Action to submit.`);
              });
              group.appendChild(btn);
            }
            return [
              itemId,
              item.status || 'N/A',
              item.title || item.summary || item.type || 'Item',
              itemId ? group : 'N/A',
            ];
          }),
          'Moderation queue table',
        ),
      );
    }
  } else if (workflowType === 'checkin-summary' && payload) {
    const grid = createEl('div', { className: 'metrics-grid' });
    const summaryPairs = [
      ['Registered', payload.registeredCount ?? payload.totalRegistered ?? 'N/A'],
      ['Checked In', payload.checkedInCount ?? payload.totalCheckedIn ?? 'N/A'],
      [
        'Check-in Rate',
        payload.checkInRatePct !== undefined && payload.checkInRatePct !== null
          ? `${payload.checkInRatePct}%`
          : payload.rate !== undefined && payload.rate !== null
            ? `${payload.rate}%`
            : 'N/A',
      ],
      ['No-Shows', payload.noShowCount ?? 'N/A'],
    ];
    for (const [label, val] of summaryPairs) {
      const card = createEl('div', { className: 'metric-card' });
      card.appendChild(createEl('p', { className: 'metric-label', text: label }));
      card.appendChild(createEl('p', { className: 'metric-value', text: String(val) }));
      grid.appendChild(card);
    }
    nodes.push(grid);
  } else if (workflowType === 'transcripts-list' && payload && Array.isArray(payload.transcripts)) {
    if (payload.transcripts.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No transcripts available for this event.' }));
    } else {
      nodes.push(
        createTable(
          ['Transcript ID', 'Title / Session', 'Duration', 'Action'],
          payload.transcripts.map((tr) => {
            const trId = tr.id ?? tr.transcriptId ?? '';
            const selBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: 'Select ID',
              attrs: { type: 'button' },
            });
            selBtn.addEventListener('click', () => {
              document.getElementById('transcript-id').value = String(trId);
              document.getElementById('transcript-id').focus();
              showStatus(`Selected transcript ID ${trId}.`);
            });
            return [trId, tr.title || tr.sessionTitle || 'Transcript', tr.duration || 'N/A', trId ? selBtn : 'N/A'];
          }),
          'Event transcripts table',
        ),
      );
    }
  } else if (workflowType === 'transcripts-summary' && payload) {
    if (payload.summary) {
      nodes.push(createEl('p', { text: payload.summary }));
    }
    if (Array.isArray(payload.keyTakeaways) && payload.keyTakeaways.length > 0) {
      nodes.push(createEl('h4', { text: 'Key Takeaways' }));
      const ul = createEl('ul');
      for (const item of payload.keyTakeaways) {
        ul.appendChild(createEl('li', { text: String(item) }));
      }
      nodes.push(ul);
    }
    if (Array.isArray(payload.actionItems) && payload.actionItems.length > 0) {
      nodes.push(createEl('h4', { text: 'Action Items' }));
      const ul = createEl('ul');
      for (const item of payload.actionItems) {
        ul.appendChild(createEl('li', { text: String(item) }));
      }
      nodes.push(ul);
    }
  } else if (workflowType === 'my-chapters' && payload && Array.isArray(payload.chapters)) {
    if (payload.chapters.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No organized chapters returned by get_my_chapters.' }));
    } else {
      nodes.push(
        createTable(
          ['ID', 'Chapter', 'Role', 'Location', 'Action'],
          payload.chapters.map((ch) => {
            const setBtn = createEl('button', {
              className: 'btn btn-primary btn-small',
              text: 'Set Active',
              attrs: { type: 'button' },
            });
            setBtn.addEventListener('click', () => {
              setSessionChapter(
                { id: String(ch.id), slug: ch.slug || '', title: ch.title || '', input: ch.slug || String(ch.id) },
                { force: true },
              );
              showStatus(`Active session chapter set to "${ch.title || ch.id}".`);
            });
            const roleBadge = createEl('span', {
              className: ch.isLead ? 'role-badge role-badge-lead' : 'role-badge',
              text: ch.role || 'Organizer',
            });
            return [ch.id, ch.title || ch.slug || ch.id, roleBadge, [ch.city, ch.state, ch.country].filter(Boolean).join(', '), setBtn];
          }),
          'My organized chapters table',
        ),
      );
    }
  } else if (workflowType === 'recordings' && payload && Array.isArray(payload.recordings)) {
    if (payload.recordings.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No cloud recordings returned for this event.' }));
    } else {
      nodes.push(
        createTable(
          ['ID', 'Title', 'Status', 'Duration (min)', 'Link'],
          payload.recordings.map((rec) => [
            rec.id ?? 'N/A',
            rec.title || 'Recording',
            rec.status || 'N/A',
            rec.durationMinutes ?? 'N/A',
            rec.url ? createSafeLink(rec.url, 'Open Recording') : 'N/A',
          ]),
          'Event recordings table',
        ),
      );
    }
  } else if (workflowType === 'analytics-dashboards-list' && payload && Array.isArray(payload.dashboards)) {
    if (payload.dashboards.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No analytics dashboards available.' }));
    } else {
      nodes.push(
        createTable(
          ['Slug / ID', 'Title', 'Summary', 'Action'],
          payload.dashboards.map((d) => {
            const ref = d.slug || d.id || '';
            const openBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: 'Select Dashboard',
              attrs: { type: 'button' },
            });
            openBtn.addEventListener('click', () => {
              const inputEl = document.getElementById('analytics-dashboard-slug');
              if (inputEl) {
                inputEl.value = String(ref);
                inputEl.focus();
              }
              showStatus(`Selected analytics dashboard "${ref}". Click Fetch Dashboard Rows to inspect.`);
            });
            return [ref || 'N/A', d.title || '', d.summary || '', ref ? openBtn : 'N/A'];
          }),
          'Analytics dashboards table',
        ),
      );
    }
  } else if (workflowType === 'analytics-dashboard' && payload && Array.isArray(payload.rows)) {
    if (payload.rows.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: `No rows returned for dashboard "${payload.dashboard}".` }));
    } else {
      const cols = Array.isArray(payload.columns) && payload.columns.length > 0
        ? payload.columns
        : Object.keys(payload.rows[0] || {});
      nodes.push(
        createTable(
          cols,
          payload.rows.slice(0, 100).map((row) => cols.map((col) => {
            const val = row[col];
            if (val === null || val === undefined) return '';
            return typeof val === 'object' ? JSON.stringify(val) : String(val);
          })),
          'Analytics dashboard rows table',
        ),
      );
    }
  } else if (workflowType === 'moderation-counts' && payload) {
    const grid = createEl('div', { className: 'metrics-grid' });
    for (const [label, value] of [
      ['Total Awaiting', payload.total ?? 0],
      ['Flagged Posts', payload.flagged ?? 0],
      ['Pending Approval', payload.pending ?? 0],
      ['Deletion Requests', payload.deletionRequests ?? 0],
    ]) {
      const card = createEl('div', { className: 'metric-card' });
      card.appendChild(createEl('p', { className: 'metric-label', text: label }));
      card.appendChild(createEl('p', { className: 'metric-value', text: String(value) }));
      grid.appendChild(card);
    }
    nodes.push(grid);
  } else if (workflowType === 'organizer-tickets' && payload && Array.isArray(payload.tickets)) {
    if (payload.tickets.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No tickets returned.' }));
    } else {
      nodes.push(
        createTable(
          ['ID', 'Title', 'Price', 'Sold', 'Capacity', 'Visible'],
          payload.tickets.map((t) => [
            t.id,
            t.title,
            `${t.currency || ''} ${t.price ?? 0}`.trim(),
            t.sold ?? t.quantitySold ?? 'N/A',
            t.capacity ?? t.quantity ?? 'Unlimited',
            t.visible === false ? 'Hidden' : 'Yes',
          ]),
          'Organizer ticket tiers table',
        ),
      );
    }
  } else if (workflowType === 'organizer-discounts' && payload && Array.isArray(payload.discounts)) {
    if (payload.discounts.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No discount codes returned.' }));
    } else {
      nodes.push(
        createTable(
          ['Code', 'Discount %', 'Amount', 'Used', 'Limit', 'Available'],
          payload.discounts.map((d) => [
            d.code,
            `${d.discountPct ?? 0}%`,
            d.discountAmount ?? 'N/A',
            d.usedCount ?? 0,
            d.totalCount ?? 'Unlimited',
            d.availableCount ?? 'N/A',
          ]),
          'Organizer discount codes table',
        ),
      );
    }
  } else if (workflowType === 'organizer-cohost-candidates' && payload && Array.isArray(payload.chapters)) {
    if (payload.chapters.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: 'No eligible co-host chapters returned.' }));
    } else {
      nodes.push(
        createTable(
          ['ID', 'Chapter', 'Location', 'Action'],
          payload.chapters.map((ch) => {
            const addBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: 'Queue ID',
              attrs: { type: 'button' },
            });
            addBtn.addEventListener('click', () => {
              const inputEl = document.getElementById('org-cohost-chapter-ids');
              if (!inputEl) return;
              const existing = inputEl.value.split(',').map((s) => s.trim()).filter(Boolean);
              const nextId = String(ch.id);
              if (!existing.includes(nextId)) {
                existing.push(nextId);
              }
              inputEl.value = existing.join(', ');
              showStatus(`Queued chapter ID ${nextId} for co-hosting.`);
            });
            return [ch.id, ch.title || ch.slug || ch.id, [ch.city, ch.state, ch.country].filter(Boolean).join(', '), addBtn];
          }),
          'Co-host candidate chapters table',
        ),
      );
    }
  } else if (payload && typeof payload === 'object') {
    const kvEntries = Object.entries(payload)
      .filter(([, v]) => v !== undefined && (typeof v !== 'object' || v === null))
      .map(([k, v]) => [k, v === null ? 'null' : String(v)]);
    if (kvEntries.length > 0) {
      nodes.push(createKeyValueTable(kvEntries, `${title} details`));
    }
    const evId = payload.eventId ?? (workflowType === 'draft-event' ? payload.id : null);
    if (evId) {
      const actions = createEl('div', { className: 'form-actions' });
      actions.appendChild(createEventQuickActions(evId, payload.title, payload.startDate));
      nodes.push(actions);
    }
  }

  const rawDetails = createEl('details', { className: 'raw-json-details' });
  rawDetails.appendChild(createEl('summary', { text: 'Raw JSON Payload' }));
  rawDetails.appendChild(
    createEl('pre', {
      className: 'code-block',
      text: JSON.stringify(payload, null, 2),
    }),
  );
  nodes.push(rawDetails);

  mcpWorkflowOutput.replaceChildren(...nodes);
  if (mcpResultCard && typeof mcpResultCard.scrollIntoView === 'function') {
    mcpResultCard.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'nearest' });
  }
}

function isValidIsoTimestamp(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    return false;
  }
  return !Number.isNaN(Date.parse(trimmed));
}

const draftStartInput = document.getElementById('draft-start');
const draftEndInput = document.getElementById('draft-end');
const draftStartPicker = document.getElementById('draft-start-picker');
const btnDraftFillNextWeek = document.getElementById('btn-draft-fill-next-week');

if (draftStartPicker && draftStartInput) {
  draftStartPicker.addEventListener('change', () => {
    if (!draftStartPicker.value) return;
    const d = new Date(draftStartPicker.value);
    if (Number.isNaN(d.getTime())) return;
    draftStartInput.value = d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    draftStartInput.setAttribute('aria-invalid', 'false');
    if (draftEndInput && !draftEndInput.value.trim()) {
      const end = new Date(d.getTime() + 2 * 60 * 60 * 1000);
      draftEndInput.value = end.toISOString().replace(/\.\d{3}Z$/, 'Z');
      draftEndInput.setAttribute('aria-invalid', 'false');
    }
  });
}

if (btnDraftFillNextWeek && draftStartInput) {
  btnDraftFillNextWeek.addEventListener('click', () => {
    const start = new Date();
    start.setUTCDate(start.getUTCDate() + 7);
    start.setUTCHours(18, 0, 0, 0);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    draftStartInput.value = start.toISOString().replace(/\.\d{3}Z$/, 'Z');
    draftStartInput.setAttribute('aria-invalid', 'false');
    if (draftEndInput) {
      draftEndInput.value = end.toISOString().replace(/\.\d{3}Z$/, 'Z');
      draftEndInput.setAttribute('aria-invalid', 'false');
    }
    showStatus('Filled draft start/end dates with next week (18:00-20:00 UTC).');
  });
}

const MCP_TOOL_SCOPES = {
  add_reaction: ['forum:write'],
  add_upvote: ['forum:write'],
  apply_tag: ['forum:write'],
  archive_tag: ['event:write', 'forum:write'],
  checkin_attendee: ['attendee:write'],
  create_category: ['forum:write'],
  create_event: ['event:write'],
  create_forum_comment: ['forum:write'],
  create_forum_post: ['forum:write'],
  create_newsletter: ['newsletter:write'],
  create_tag: ['event:write', 'forum:write'],
  delete_category: ['forum:write'],
  delete_forum_comment: ['forum:write'],
  delete_forum_post: ['forum:write'],
  delete_newsletter: ['newsletter:write'],
  delete_tag: ['event:write', 'forum:write'],
  discard_homepage_draft: ['admin:write'],
  fetch: ['chapter:read', 'event:read', 'forum:read'],
  filter_discussions_by_tag: ['forum:read'],
  flag_content: ['forum:write'],
  follow_discussion: ['forum:follow'],
  follow_tag: ['forum:follow'],
  get_analytics_dashboard: ['analytics:read'],
  get_categories: ['forum:read'],
  get_chapter_members: ['chapter:read'],
  get_chapter_team: ['chapter:read'],
  get_chapters: ['chapter:read'],
  get_discussion_follow_state: ['forum:read'],
  get_event_attendees: ['attendee:read'],
  get_event_recordings: ['recording:read'],
  get_event_transcripts: ['recording:read'],
  get_events: ['event:read'],
  get_feature_flag_targeting: ['admin:read'],
  get_feature_flags: ['admin:read'],
  get_flagged_content: ['forum:moderate', 'forum:read'],
  get_forum_comments: ['forum:read'],
  get_forum_discussions: ['forum:read'],
  get_forum_moderation_counts: ['forum:moderate', 'forum:read'],
  get_homepage: ['admin:read'],
  get_leaderboard: ['gamification:read'],
  get_my_chapters: ['user:read'],
  get_newsletter_audiences: ['newsletter:read'],
  get_newsletters: ['newsletter:read'],
  get_reactions: ['forum:read'],
  get_settings: ['admin:read'],
  get_style_settings: ['admin:read'],
  get_tags: ['forum:read'],
  list_analytics_dashboards: ['analytics:read'],
  list_settings: ['admin:read'],
  list_taxonomy_tags: ['event:read', 'forum:read'],
  lock_discussion: ['forum:moderate', 'forum:write'],
  mark_as_answer: ['forum:write'],
  merge_discussions: ['forum:moderate'],
  move_reply: ['forum:moderate'],
  pin_reply: ['forum:moderate'],
  publish_homepage: ['admin:write'],
  read_event_transcript: ['recording:read'],
  read_forum_discussion: ['forum:read'],
  read_newsletter: ['newsletter:read'],
  remove_reaction: ['forum:write'],
  remove_tag: ['forum:write'],
  remove_upvote: ['forum:write'],
  reset_feature_flag: ['admin:write'],
  resolve_flag: ['forum:moderate'],
  search: ['chapter:read', 'event:read'],
  search_events: ['event:read'],
  search_members: ['admin:read'],
  semantic_search: ['ai:read'],
  set_feature_flag: ['admin:write'],
  set_feature_flag_targeting: ['admin:write'],
  set_setting: ['admin:read', 'admin:write'],
  set_style_settings: ['admin:write'],
  unarchive_tag: ['event:write', 'forum:write'],
  unfollow_discussion: ['forum:follow'],
  unfollow_tag: ['forum:follow'],
  unlock_discussion: ['forum:moderate', 'forum:write'],
  unpin_reply: ['forum:moderate'],
  update_category: ['forum:write'],
  update_event: ['event:write'],
  update_forum_comment: ['forum:write'],
  update_forum_post: ['forum:write'],
  update_homepage_draft: ['admin:write'],
  update_newsletter: ['newsletter:write'],
  update_tag: ['event:write', 'forum:write'],
  upload_style_image: ['admin:write'],
};

const DESTRUCTIVE_TOOL_PREFIX_RE = /^(delete_|discard_|reset_|publish_|merge_|archive_|unarchive_|resolve_|lock_|unlock_|set_feature_flag|set_style_settings|set_setting)/i;
const WRITE_TOOL_PREFIX_RE = /^(create_|update_|checkin_|add_|remove_|apply_|flag_|follow_|unfollow_|mark_|move_|pin_|unpin_|upload_)/i;

function classifyToolAccess(tool) {
  const scopes = MCP_TOOL_SCOPES[tool.name] || [];
  const desc = String(tool.description || '');
  const isStaffOnly = /bevy staff only/i.test(desc) || scopes.some((s) => s.startsWith('admin:'));
  const granted = new Set((latestHealth && Array.isArray(latestHealth.grantedScopes)) ? latestHealth.grantedScopes : []);
  if (isStaffOnly) {
    return { status: 'staff-only', label: 'Staff-Only', badgeClass: 'badge badge-warn', scopes };
  }
  if (granted.size > 0 && scopes.length > 0) {
    const missing = scopes.filter((s) => !granted.has(s));
    if (missing.length > 0) {
      return { status: 'missing-scope', label: `Missing: ${missing.join(', ')}`, badgeClass: 'badge badge-err', scopes };
    }
    return { status: 'ready', label: 'Ready', badgeClass: 'badge badge-ok', scopes };
  }
  if (scopes.length > 0) {
    return { status: 'unknown', label: scopes.join(', '), badgeClass: 'badge badge-neutral', scopes };
  }
  return { status: 'ready', label: 'Available', badgeClass: 'badge badge-ok', scopes: [] };
}

let discoveredMcpTools = [];
let activeRunnerTool = null;
let activeRunnerGetters = [];

function openMcpToolRunner(tool) {
  if (!mcpToolRunnerDialog || !tool) return;
  activeRunnerTool = tool;
  activeRunnerGetters = [];
  mcpToolRunnerTitle.textContent = `Run Tool: ${tool.name}`;
  mcpToolRunnerDesc.textContent = tool.description || 'Execute this MCP tool directly against the connected server.';
  setGateBanner(mcpToolRunnerError, '');
  if (mcpToolRunnerRawJson) mcpToolRunnerRawJson.value = '';

  const access = classifyToolAccess(tool);
  const metaNodes = [createEl('span', { className: access.badgeClass, text: access.label })];
  if (DESTRUCTIVE_TOOL_PREFIX_RE.test(tool.name)) {
    metaNodes.push(createEl('span', { className: 'badge badge-err', text: 'Confirmation Required' }));
  } else if (WRITE_TOOL_PREFIX_RE.test(tool.name)) {
    metaNodes.push(createEl('span', { className: 'badge badge-warn', text: 'Write Operation' }));
  } else {
    metaNodes.push(createEl('span', { className: 'badge badge-neutral', text: 'Read-Only' }));
  }
  mcpToolRunnerMeta.replaceChildren(...metaNodes);

  const schema = tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
  const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);
  const propEntries = Object.entries(properties);

  if (propEntries.length === 0) {
    mcpToolRunnerFields.replaceChildren(
      createEl('p', { className: 'muted', text: 'This tool declares no structured input fields. Submit directly or pass Raw JSON arguments below.' }),
    );
  } else {
    const fieldNodes = [];
    for (const [key, rawProp] of propEntries) {
      const prop = rawProp && typeof rawProp === 'object' ? rawProp : {};
      const isRequired = requiredSet.has(key);
      const propType = Array.isArray(prop.type) ? prop.type.find((t) => t !== 'null') || 'string' : (prop.type || 'string');
      const inputId = `mcp-arg-${key}`;
      const labelText = `${key}${isRequired ? ' *' : ''}${propType ? ` (${propType})` : ''}`;
      const desc = typeof prop.description === 'string' ? prop.description : '';

      if (propType === 'boolean') {
        const wrap = createEl('div', { className: 'field field-checkbox' });
        const input = createEl('input', { attrs: { id: inputId, type: 'checkbox' } });
        const label = createEl('label', { text: labelText, attrs: { for: inputId } });
        wrap.appendChild(input);
        wrap.appendChild(label);
        fieldNodes.push(wrap);
        if (desc) fieldNodes.push(createEl('p', { className: 'help-text', text: desc }));
        activeRunnerGetters.push(() => (input.checked ? [key, true] : isRequired ? [key, false] : null));
      } else if (Array.isArray(prop.enum) && prop.enum.length > 0) {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const select = createEl('select', { attrs: { id: inputId, ...(isRequired ? { required: '' } : {}) } });
        if (!isRequired) {
          select.appendChild(createEl('option', { text: '(omit)', attrs: { value: '' } }));
        }
        for (const optVal of prop.enum) {
          select.appendChild(createEl('option', { text: String(optVal), attrs: { value: String(optVal) } }));
        }
        wrap.appendChild(select);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          if (select.value === '' && !isRequired) return null;
          if (propType === 'number' || propType === 'integer') return [key, Number(select.value)];
          return [key, select.value];
        });
      } else if (propType === 'number' || propType === 'integer') {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const input = createEl('input', { attrs: { id: inputId, type: 'number', ...(propType === 'integer' ? { step: '1' } : { step: 'any' }), ...(isRequired ? { required: '' } : {}) } });
        wrap.appendChild(input);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          const v = input.value.trim();
          if (v === '') return null;
          const n = Number(v);
          if (!Number.isFinite(n)) throw new Error(`Field "${key}" must be a valid number.`);
          return [key, n];
        });
      } else if (propType === 'object' || propType === 'array') {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const textarea = createEl('textarea', { attrs: { id: inputId, rows: '3', spellcheck: 'false', placeholder: propType === 'array' ? '[]' : '{}', ...(isRequired ? { required: '' } : {}) } });
        wrap.appendChild(textarea);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          const v = textarea.value.trim();
          if (v === '') return null;
          try {
            return [key, JSON.parse(v)];
          } catch {
            throw new Error(`Field "${key}" must be valid JSON.`);
          }
        });
      } else {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const input = createEl('input', { attrs: { id: inputId, type: 'text', ...(isRequired ? { required: '' } : {}) } });
        wrap.appendChild(input);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          const v = input.value.trim();
          return v === '' && !isRequired ? null : [key, input.value];
        });
      }
    }
    mcpToolRunnerFields.replaceChildren(...fieldNodes);
  }

  mcpToolRunnerDialog.showModal();
}

if (btnToolRunnerClose) {
  btnToolRunnerClose.addEventListener('click', () => mcpToolRunnerDialog.close());
}
if (btnToolRunnerCancel) {
  btnToolRunnerCancel.addEventListener('click', () => mcpToolRunnerDialog.close());
}
if (formMcpToolRunner) {
  if (mcpToolRunnerRawJson) {
    const syncRunnerRequiredState = () => {
      const hasRaw = mcpToolRunnerRawJson.value.trim() !== '';
      for (const fieldEl of mcpToolRunnerFields.querySelectorAll('input, select, textarea')) {
        if (hasRaw) {
          if (fieldEl.hasAttribute('required')) {
            fieldEl.dataset.wasRequired = 'true';
            fieldEl.removeAttribute('required');
          }
        } else if (fieldEl.dataset.wasRequired === 'true') {
          fieldEl.setAttribute('required', '');
        }
      }
    };
    mcpToolRunnerRawJson.addEventListener('input', syncRunnerRequiredState);
  }
  formMcpToolRunner.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!activeRunnerTool) return;
    await withBusyAction(btnToolRunnerSubmit, async () => {
      setGateBanner(mcpToolRunnerError, '');
      try {
        let args = {};
        const rawOverride = mcpToolRunnerRawJson ? mcpToolRunnerRawJson.value.trim() : '';
        if (rawOverride !== '') {
          let parsed;
          try {
            parsed = JSON.parse(rawOverride);
          } catch {
            throw new Error('Raw JSON Arguments Override must be valid JSON.');
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Raw JSON Arguments Override must be a JSON object.');
          }
          args = parsed;
        } else {
          for (const getter of activeRunnerGetters) {
            const pair = getter();
            if (pair !== null) {
              args[pair[0]] = pair[1];
            }
          }
        }

        const isDestructive = DESTRUCTIVE_TOOL_PREFIX_RE.test(activeRunnerTool.name);
        const isWrite = WRITE_TOOL_PREFIX_RE.test(activeRunnerTool.name);
        if (isDestructive || isWrite) {
          const confirmed = await confirmAction({
            title: isDestructive ? `Confirm Destructive Tool: ${activeRunnerTool.name}` : `Confirm Write Tool: ${activeRunnerTool.name}`,
            message: `Execute "${activeRunnerTool.name}" against ${latestHealth && latestHealth.communityUrl ? latestHealth.communityUrl : 'the connected Bevy community'}?`,
            confirmLabel: isDestructive ? 'Yes, Execute Tool' : 'Execute Write Tool',
            destructive: isDestructive,
          });
          if (!confirmed) {
            return;
          }
        }

        const toolName = activeRunnerTool.name;
        const data = await postJsonApi(`/api/mcp/tools/${encodeURIComponent(toolName)}/call`, { args });
        mcpToolRunnerDialog.close();
        showMcpResult(`MCP Tool: ${toolName}`, data.result, 'generic');
        showStatus(`Executed MCP tool "${toolName}".`);
      } catch (err) {
        setGateBanner(mcpToolRunnerError, err.message);
      }
    });
  });
}

function renderDiscoveredTools(filterQuery = '') {
  const nodes = [];
  const granted = (latestHealth && Array.isArray(latestHealth.grantedScopes)) ? latestHealth.grantedScopes : [];
  if (granted.length > 0) {
    const strip = createEl('div', { className: 'tool-scope-strip' });
    strip.appendChild(createEl('strong', { text: 'Granted OAuth Scopes:' }));
    for (const scope of granted) {
      strip.appendChild(createEl('span', { className: 'badge badge-ok', text: scope }));
    }
    nodes.push(strip);
  }

  const filterRow = createEl('div', { className: 'filter-row' });
  const filterInput = createEl('input', {
    attrs: {
      type: 'search',
      placeholder: 'Filter tools by name or description...',
      'aria-label': 'Filter discovered MCP tools',
      value: filterQuery,
    },
  });
  const countLabel = createEl('span', { className: 'promo-count-label', text: '' });
  filterRow.appendChild(filterInput);
  filterRow.appendChild(countLabel);
  nodes.push(filterRow);

  const tableHost = createEl('div');
  nodes.push(tableHost);

  const updateFilteredTable = (q) => {
    const needle = String(q || '').trim().toLowerCase();
    const filtered = needle
      ? discoveredMcpTools.filter(
          (t) =>
            String(t.name || '').toLowerCase().includes(needle) ||
            String(t.description || '').toLowerCase().includes(needle),
        )
      : discoveredMcpTools;
    countLabel.textContent = `Showing ${filtered.length} of ${discoveredMcpTools.length} tools`;
    if (filtered.length === 0) {
      tableHost.replaceChildren(createEl('p', { className: 'muted', text: 'No tools match your filter.' }));
      return;
    }
    tableHost.replaceChildren(
      createTable(
        ['Tool Name', 'Description', 'Scope / Status', 'Action'],
        filtered.map((t) => {
          const access = classifyToolAccess(t);
          const runBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: 'Run Tool',
            attrs: { type: 'button' },
          });
          runBtn.addEventListener('click', () => openMcpToolRunner(t));
          return [
            t.name,
            t.description || '',
            createEl('span', { className: access.badgeClass, text: access.label }),
            runBtn,
          ];
        }),
        'Discovered MCP tools table',
      ),
    );
  };

  filterInput.addEventListener('input', () => updateFilteredTable(filterInput.value));
  updateFilteredTable(filterQuery);
  mcpToolsOutput.replaceChildren(...nodes);
}

const btnMcpTools = document.getElementById('btn-mcp-tools');
btnMcpTools.addEventListener('click', async () => {
  await withBusyAction(btnMcpTools, async () => {
    clearBanners();
    try {
      const data = await fetchJsonApi('/api/mcp/tools');
      discoveredMcpTools = Array.isArray(data.tools) ? data.tools : [];
      if (discoveredMcpTools.length === 0) {
        mcpToolsOutput.replaceChildren(createEl('p', { className: 'muted', text: 'No MCP tools returned.' }));
        return;
      }
      renderDiscoveredTools('');
      showStatus(`Discovered ${discoveredMcpTools.length} MCP tool(s). Click Run Tool on any row to execute it.`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const formMcpDraft = document.getElementById('form-mcp-draft');
formMcpDraft.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formMcpDraft.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const startVal = draftStartInput.value.trim();
      const endVal = draftEndInput.value.trim();
      if (!isValidIsoTimestamp(startVal)) {
        draftStartInput.setAttribute('aria-invalid', 'true');
        draftStartInput.focus();
        throw new Error('Start Date must be a valid ISO 8601 timestamp (e.g. 2026-11-10T18:00:00Z).');
      }
      if (endVal && !isValidIsoTimestamp(endVal)) {
        draftEndInput.setAttribute('aria-invalid', 'true');
        draftEndInput.focus();
        throw new Error('End Date must be a valid ISO 8601 timestamp (e.g. 2026-11-10T20:00:00Z).');
      }
      const chapterId = document.getElementById('draft-chapter-id').value.trim();
      setSessionChapter({ input: chapterId });
      const result = await postJsonApi('/api/mcp/workflows/draft-event', {
        chapterId,
        title: document.getElementById('draft-title').value.trim(),
        startDate: startVal,
        endDate: endVal || undefined,
        eventType: document.getElementById('draft-type').value.trim() || undefined,
        isVirtual: document.getElementById('draft-virtual').checked,
        description: document.getElementById('draft-desc').value.trim() || undefined,
      });
      showMcpResult('Draft Event Result', result, 'draft-event');
      showStatus(`Drafted event "${result.title}" (${result.status}).`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const formMcpLookup = document.getElementById('form-mcp-lookup');
formMcpLookup.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formMcpLookup.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const chapterId = document.getElementById('lookup-chapter-id').value.trim();
      setSessionChapter({ input: chapterId });
      const limitRaw = document.getElementById('lookup-limit').value.trim();
      const result = await postJsonApi('/api/mcp/workflows/lookup-events', {
        chapterId,
        status: document.getElementById('lookup-status').value.trim() || undefined,
        query: document.getElementById('lookup-query').value.trim() || undefined,
        limit: limitRaw ? Number(limitRaw) : undefined,
      });
      showMcpResult('Chapter Events Lookup', result, 'lookup-events');
      showStatus(`Found ${result.events ? result.events.length : 0} chapter event(s).`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const formMcpCheckin = document.getElementById('form-mcp-checkin');
formMcpCheckin.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formMcpCheckin.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const attendeeEl = document.getElementById('checkin-attendee-id');
      const regEl = document.getElementById('checkin-reg-id');
      const attendeeId = attendeeEl.value.trim();
      const registrationId = regEl.value.trim();
      if (!attendeeId && !registrationId) {
        attendeeEl.setAttribute('aria-invalid', 'true');
        regEl.setAttribute('aria-invalid', 'true');
        attendeeEl.focus();
        throw new Error('Provide either Attendee ID or Registration ID to submit a check-in (or click Attendance Summary).');
      }
      attendeeEl.setAttribute('aria-invalid', 'false');
      regEl.setAttribute('aria-invalid', 'false');
      const result = await postJsonApi('/api/mcp/workflows/checkin', {
        eventId: document.getElementById('checkin-event-id').value.trim(),
        attendeeId: attendeeId || undefined,
        registrationId: registrationId || undefined,
        checkedIn: !document.getElementById('checkin-undo').checked,
      });
      showMcpResult('Check-In Result', result, 'checkin');
      showStatus(`Updated check-in status for event ${result.eventId}.`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const btnMcpAttendanceSummary = document.getElementById('btn-mcp-attendance-summary');
btnMcpAttendanceSummary.addEventListener('click', async () => {
  await withBusyAction(btnMcpAttendanceSummary, async () => {
    clearBanners();
    try {
      const eventId = document.getElementById('checkin-event-id').value.trim();
      if (!eventId) {
        throw new Error('Enter an Event ID first.');
      }
      const result = await postJsonApi('/api/mcp/workflows/checkin', {
        eventId,
        action: 'summary',
      });
      showMcpResult('Attendance Summary', result, 'checkin-summary');
      showStatus(`Loaded attendance summary for event ${eventId}.`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const formMcpModeration = document.getElementById('form-mcp-moderation');
formMcpModeration.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formMcpModeration.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const chapterId = document.getElementById('mod-chapter-id').value.trim() || undefined;
      if (chapterId) {
        setSessionChapter({ input: chapterId });
      }
      const result = await postJsonApi('/api/mcp/workflows/moderation', {
        chapterId,
        status: document.getElementById('mod-status').value.trim() || undefined,
        itemId: document.getElementById('mod-item-id').value.trim() || undefined,
        decision: document.getElementById('mod-decision').value || undefined,
        note: document.getElementById('mod-note').value.trim() || undefined,
      });
      showMcpResult('Moderation Queue Result', result, 'moderation');
      showStatus(`Moderation queue: ${result.pendingCount} pending.`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const formMcpChapterInfo = document.getElementById('form-mcp-chapter-info');
formMcpChapterInfo.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formMcpChapterInfo.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const chapterId = document.getElementById('chinfo-id').value.trim();
      setSessionChapter({ input: chapterId });
      const result = await postJsonApi('/api/mcp/workflows/chapter-info', {
        chapterId,
        title: document.getElementById('chinfo-title').value.trim() || undefined,
        city: document.getElementById('chinfo-city').value.trim() || undefined,
        timezone: document.getElementById('chinfo-timezone').value.trim() || undefined,
        description: document.getElementById('chinfo-desc').value.trim() || undefined,
      });
      showMcpResult('Chapter Info Result', result, 'chapter-info');
      showStatus(`Loaded/updated chapter info for "${result.title}".`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const formMcpSearch = document.getElementById('form-mcp-search');
formMcpSearch.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formMcpSearch.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const chapterId = document.getElementById('search-chapter').value.trim() || undefined;
      if (chapterId) {
        setSessionChapter({ input: chapterId });
      }
      const result = await postJsonApi('/api/mcp/workflows/search', {
        query: document.getElementById('search-query').value.trim(),
        chapterId,
      });
      showMcpResult('Community Search Result', result, 'search');
      showStatus(`Search returned ${result.totalCount} hit(s).`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const btnListTranscripts = document.getElementById('btn-list-transcripts');
btnListTranscripts.addEventListener('click', async () => {
  await withBusyAction(btnListTranscripts, async () => {
    clearBanners();
    try {
      const eventId = document.getElementById('transcript-event-id').value.trim();
      if (!eventId) {
        throw new Error('Enter an Event ID first.');
      }
      const result = await postJsonApi('/api/mcp/workflows/transcripts', {
        eventId,
        summarize: false,
      });
      showMcpResult('Event Transcripts', result, 'transcripts-list');
      showStatus(`Listed transcripts for event ${eventId}.`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const formMcpTranscripts = document.getElementById('form-mcp-transcripts');
formMcpTranscripts.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formMcpTranscripts.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const result = await postJsonApi('/api/mcp/workflows/transcripts', {
        eventId: document.getElementById('transcript-event-id').value.trim(),
        transcriptId: document.getElementById('transcript-id').value.trim() || undefined,
        summarize: true,
      });
      showMcpResult('Transcript Summary', result, 'transcripts-summary');
      showStatus(`Summarized transcript (${result.source}).`);
    } catch (err) {
      showError(err.message);
    }
  });
});

// Phase 3: Update Event, Recordings, Analytics Dashboards, Moderation Counts & My Chapters
const formMcpUpdateEvent = document.getElementById('form-mcp-update-event');
if (formMcpUpdateEvent) {
  const updateVirtualEl = document.getElementById('update-event-virtual');
  const updateCohostingEl = document.getElementById('update-event-cohosting');
  if (updateVirtualEl) {
    updateVirtualEl.addEventListener('change', () => {
      updateVirtualEl.dataset.touched = 'true';
    });
  }
  if (updateCohostingEl) {
    updateCohostingEl.addEventListener('change', () => {
      updateCohostingEl.dataset.touched = 'true';
    });
  }
  formMcpUpdateEvent.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = event.submitter || formMcpUpdateEvent.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      clearBanners();
      try {
        const eventId = document.getElementById('update-event-id').value.trim();
        if (!eventId) throw new Error('Enter an Event ID to update.');
        const confirmed = await confirmAction({
          title: 'Confirm Event Update',
          message: `Apply updates to event ${eventId} via MCP update_event?`,
          confirmLabel: 'Update Event',
          destructive: false,
        });
        if (!confirmed) return;
        const payload = {
          eventId,
          title: document.getElementById('update-event-title').value.trim() || undefined,
          status: document.getElementById('update-event-status').value.trim() || undefined,
          eventType: document.getElementById('update-event-type').value.trim() || undefined,
          startDate: document.getElementById('update-event-start').value.trim() || undefined,
          endDate: document.getElementById('update-event-end').value.trim() || undefined,
          description: document.getElementById('update-event-desc').value.trim() || undefined,
        };
        if (updateVirtualEl && (updateVirtualEl.checked || updateVirtualEl.dataset.touched === 'true')) {
          payload.isVirtual = Boolean(updateVirtualEl.checked);
        }
        if (updateCohostingEl && (updateCohostingEl.checked || updateCohostingEl.dataset.touched === 'true')) {
          payload.allowsCohosting = Boolean(updateCohostingEl.checked);
        }
        const result = await postJsonApi('/api/mcp/workflows/update-event', payload);
        if (updateVirtualEl) delete updateVirtualEl.dataset.touched;
        if (updateCohostingEl) delete updateCohostingEl.dataset.touched;
        showMcpResult('Updated Event Result', result, 'generic');
        showStatus(`Updated event ${eventId}.`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const formMcpRecordings = document.getElementById('form-mcp-recordings');
if (formMcpRecordings) {
  formMcpRecordings.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = event.submitter || formMcpRecordings.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      clearBanners();
      try {
        const eventId = document.getElementById('recordings-event-id').value.trim();
        const result = await postJsonApi('/api/mcp/workflows/recordings', { eventId });
        showMcpResult(`Recordings for Event ${eventId}`, result, 'recordings');
        showStatus(`Loaded ${result.recordings ? result.recordings.length : 0} recording(s).`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const btnListAnalyticsDashboards = document.getElementById('btn-list-analytics-dashboards');
if (btnListAnalyticsDashboards) {
  btnListAnalyticsDashboards.addEventListener('click', async () => {
    await withBusyAction(btnListAnalyticsDashboards, async () => {
      clearBanners();
      try {
        const chapterId = document.getElementById('analytics-chapter-id').value.trim() || undefined;
        const result = await postJsonApi('/api/mcp/workflows/analytics-dashboard', { chapterId });
        showMcpResult('Analytics Dashboards', result, 'analytics-dashboards-list');
        showStatus(`Found ${result.dashboards ? result.dashboards.length : 0} analytics dashboard(s).`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const formMcpAnalyticsDashboard = document.getElementById('form-mcp-analytics-dashboard');
if (formMcpAnalyticsDashboard) {
  formMcpAnalyticsDashboard.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = event.submitter || formMcpAnalyticsDashboard.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      clearBanners();
      try {
        const dashboard = document.getElementById('analytics-dashboard-slug').value.trim() || undefined;
        const chapterId = document.getElementById('analytics-chapter-id').value.trim() || undefined;
        const result = await postJsonApi('/api/mcp/workflows/analytics-dashboard', { dashboard, chapterId });
        if (!dashboard) {
          showMcpResult('Analytics Dashboards', result, 'analytics-dashboards-list');
          showStatus(`Found ${result.dashboards ? result.dashboards.length : 0} analytics dashboard(s).`);
        } else {
          showMcpResult(`Analytics Dashboard: ${dashboard}`, result, 'analytics-dashboard');
          showStatus(`Loaded ${result.rows ? result.rows.length : 0} row(s) from dashboard "${dashboard}".`);
        }
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const btnMcpModerationCounts = document.getElementById('btn-mcp-moderation-counts');
if (btnMcpModerationCounts) {
  btnMcpModerationCounts.addEventListener('click', async () => {
    await withBusyAction(btnMcpModerationCounts, async () => {
      clearBanners();
      try {
        const result = await postJsonApi('/api/mcp/workflows/moderation-counts', {});
        showMcpResult('Forum Moderation Counts', result, 'moderation-counts');
        showStatus(`Moderation totals: ${result.total ?? 0} awaiting review.`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const btnMcpMyChapters = document.getElementById('btn-mcp-my-chapters');
if (btnMcpMyChapters) {
  btnMcpMyChapters.addEventListener('click', async () => {
    await withBusyAction(btnMcpMyChapters, async () => {
      clearBanners();
      try {
        const result = await fetchJsonApi('/api/mcp/my-chapters');
        showMcpResult('My Organized Chapters', result, 'my-chapters');
        showStatus(`Found ${result.chapters ? result.chapters.length : 0} organized chapter(s).`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

// Phase 4: Authenticated Organizer REST (/api/organizer/*)
function requireOrgEventId() {
  const el = document.getElementById('org-event-id');
  const val = el ? el.value.trim() : '';
  if (!val) {
    if (el) el.focus();
    throw new Error('Enter an Event ID in the Organizer REST card first.');
  }
  return val;
}

const btnOrgTickets = document.getElementById('btn-org-tickets');
if (btnOrgTickets) {
  btnOrgTickets.addEventListener('click', async () => {
    await withBusyAction(btnOrgTickets, async () => {
      clearBanners();
      try {
        const eventId = requireOrgEventId();
        const result = await fetchJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/tickets`);
        showMcpResult(`Organizer Tickets (Event ${eventId})`, result, 'organizer-tickets');
        showStatus(`Loaded ${result.tickets ? result.tickets.length : 0} ticket tier(s).`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const btnOrgDiscounts = document.getElementById('btn-org-discounts');
if (btnOrgDiscounts) {
  btnOrgDiscounts.addEventListener('click', async () => {
    await withBusyAction(btnOrgDiscounts, async () => {
      clearBanners();
      try {
        const eventId = requireOrgEventId();
        const result = await fetchJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/discounts`);
        showMcpResult(`Organizer Discounts (Event ${eventId})`, result, 'organizer-discounts');
        showStatus(`Loaded ${result.discounts ? result.discounts.length : 0} discount code(s).`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const btnOrgCohostCandidates = document.getElementById('btn-org-cohost-candidates');
if (btnOrgCohostCandidates) {
  btnOrgCohostCandidates.addEventListener('click', async () => {
    await withBusyAction(btnOrgCohostCandidates, async () => {
      clearBanners();
      try {
        const eventId = requireOrgEventId();
        const result = await fetchJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/cohost-candidates`);
        showMcpResult(`Eligible Co-host Chapters (Event ${eventId})`, result, 'organizer-cohost-candidates');
        showStatus(`Found ${result.chapters ? result.chapters.length : 0} eligible co-host chapter(s).`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

async function submitSetCohosting(allowsCohosting, triggerBtn) {
  await withBusyAction(triggerBtn, async () => {
    clearBanners();
    try {
      const eventId = requireOrgEventId();
      const confirmed = await confirmAction({
        title: allowsCohosting ? 'Enable Co-hosting?' : 'Disable Co-hosting?',
        message: `${allowsCohosting ? 'Enable' : 'Disable'} co-hosting on event ${eventId} via PATCH /api/event/${eventId}/?`,
        confirmLabel: allowsCohosting ? 'Enable Co-hosting' : 'Disable Co-hosting',
        destructive: false,
      });
      if (!confirmed) return;
      const result = await postJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/cohosting`, {
        allowsCohosting,
      });
      showMcpResult(`Co-hosting Setting Updated (Event ${eventId})`, result, 'generic');
      showStatus(`Set allows_cohosting=${allowsCohosting} for event ${eventId}.`);
    } catch (err) {
      showError(err.message);
    }
  });
}

const btnOrgEnableCohosting = document.getElementById('btn-org-enable-cohosting');
if (btnOrgEnableCohosting) {
  btnOrgEnableCohosting.addEventListener('click', () => submitSetCohosting(true, btnOrgEnableCohosting));
}
const btnOrgDisableCohosting = document.getElementById('btn-org-disable-cohosting');
if (btnOrgDisableCohosting) {
  btnOrgDisableCohosting.addEventListener('click', () => submitSetCohosting(false, btnOrgDisableCohosting));
}

const btnOrgAddCohosts = document.getElementById('btn-org-add-cohosts');
if (btnOrgAddCohosts) {
  btnOrgAddCohosts.addEventListener('click', async () => {
    await withBusyAction(btnOrgAddCohosts, async () => {
      clearBanners();
      try {
        const eventId = requireOrgEventId();
        const rawIds = (document.getElementById('org-cohost-chapter-ids')?.value || '').trim();
        const chapterIds = rawIds.split(',').map((s) => s.trim()).filter(Boolean);
        if (chapterIds.length === 0) {
          throw new Error('Enter one or more comma-separated chapter IDs (or load co-host candidates and click Queue ID).');
        }
        const confirmed = await confirmAction({
          title: 'Add Co-host Chapters?',
          message: `Add chapter(s) [${chapterIds.join(', ')}] as co-hosts on event ${eventId}?`,
          confirmLabel: 'Add Co-hosts',
          destructive: false,
        });
        if (!confirmed) return;
        const result = await postJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/cohosts`, { chapterIds });
        showMcpResult(`Added Co-hosts (Event ${eventId})`, result, 'generic');
        showStatus(`Added ${chapterIds.length} co-host chapter(s) to event ${eventId}.`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

const btnOrgAddAllCohosts = document.getElementById('btn-org-add-all-cohosts');
if (btnOrgAddAllCohosts) {
  btnOrgAddAllCohosts.addEventListener('click', async () => {
    await withBusyAction(btnOrgAddAllCohosts, async () => {
      clearBanners();
      try {
        const eventId = requireOrgEventId();
        const confirmed = await confirmAction({
          title: 'Add ALL Chapters as Co-hosts?',
          message: `This will call POST /api/add_all_chapters_as_event_cohosts/ for event ${eventId}, adding every eligible chapter in your community as a co-host.`,
          confirmLabel: 'Yes, Add All Chapters',
          destructive: true,
        });
        if (!confirmed) return;
        const result = await postJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/cohosts`, { addAll: true });
        showMcpResult(`Added All Chapters as Co-hosts (Event ${eventId})`, result, 'generic');
        showStatus(`Added all eligible chapters as co-hosts for event ${eventId}.`);
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

// Event & Chapter Reports
const reportOutput = document.getElementById('report-output');
const reportScopeSelect = document.getElementById('report-scope');
const reportTargetLabel = document.getElementById('report-target-label');
const reportTargetInput = document.getElementById('report-target');
const reportEventFinder = document.getElementById('report-event-finder');
const reportEventSearchQuery = document.getElementById('report-event-search-query');
const reportEventSearchChapter = document.getElementById('report-event-search-chapter');
const reportEventSearchStatus = document.getElementById('report-event-search-status');
const btnReportEventSearch = document.getElementById('btn-report-event-search');
const btnReportClearSelection = document.getElementById('btn-report-clear-selection');
const reportEventSearchResults = document.getElementById('report-event-search-results');

if (btnReportClearSelection) {
  btnReportClearSelection.addEventListener('click', () => {
    setSessionEvent(null);
    if (reportScopeSelect.value === 'event') {
      reportTargetInput.value = '';
    }
    for (const tr of reportEventSearchResults.querySelectorAll('tbody tr.is-selected')) {
      tr.classList.remove('is-selected');
    }
    for (const b of reportEventSearchResults.querySelectorAll('button[data-event-id]')) {
      b.textContent = 'Select';
    }
    showStatus('Cleared selected event.');
  });
}

function formatEventDate(rawDate) {
  if (typeof rawDate !== 'string' || rawDate.trim() === '') {
    return 'N/A';
  }
  const trimmed = rawDate.trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  const label = match ? match[1] : trimmed;
  return createEl('span', {
    text: label,
    attrs: { title: trimmed },
  });
}

function syncReportScopeUi() {
  const isChapter = reportScopeSelect.value === 'chapter';
  reportEventFinder.hidden = isChapter;

  if (isChapter) {
    reportTargetLabel.textContent = 'Chapter ID or Slug';
    reportTargetInput.placeholder = 'e.g. gdg-montreal or 954';
    const cur = reportTargetInput.value.trim();
    const sessionChVal = getPublicChapterValue(sessionChapter);
    if (sessionChVal && (cur === '' || (sessionEvent && cur === sessionEvent.id))) {
      reportTargetInput.value = sessionChVal;
    }
  } else {
    reportTargetLabel.textContent = 'Selected Event ID';
    reportTargetInput.placeholder = 'Search below or enter Event ID (e.g. 128961)';
    const cur = reportTargetInput.value.trim();
    const sessionChVals = sessionChapter
      ? [getPublicChapterValue(sessionChapter), getMcpChapterValue(sessionChapter), sessionChapter.input || '']
      : [];
    if (sessionEvent && sessionEvent.id && (cur === '' || sessionChVals.includes(cur))) {
      reportTargetInput.value = sessionEvent.id;
    }
  }
  updateSelectedEventInfo();
}

async function runReportEventSearch({ page = 1, allPages = false, triggerEl = btnReportEventSearch } = {}) {
  await withBusyAction(triggerEl, async () => {
    clearBanners();
    try {
      const query = reportEventSearchQuery.value.trim();
      const chapter = reportEventSearchChapter.value.trim();
      const status = reportEventSearchStatus ? reportEventSearchStatus.value.trim() : '';

      if (chapter) {
        setSessionChapter({ input: chapter });
        void resolveSessionChapterMetadata(chapter);
      }

      const qs = new URLSearchParams();
      if (query) qs.set('search', query);
      if (status) qs.set('status', status);
      if (allPages) {
        qs.set('allPages', 'true');
      } else {
        if (!chapter) {
          qs.set('pageSize', '25');
        }
        if (page > 1) {
          qs.set('page', String(page));
        }
      }

      const basePath = chapter
        ? `/api/public/chapters/${encodeURIComponent(chapter)}/events`
        : '/api/public/events';
      const data = await fetchJsonApi(`${basePath}${qs.toString() ? `?${qs.toString()}` : ''}`);
      const events = Array.isArray(data.results) ? data.results : [];

      if (events.length === 0) {
        reportEventSearchResults.replaceChildren(
          createEl('p', { className: 'muted', text: 'No matching events found.' }),
        );
        showStatus('No matching events found.');
        return;
      }

      const tableWrap = createTable(
        ['Date', 'Event ID', 'Title', 'Status', 'Action'],
        events.map((ev) => {
          const isCurrent = sessionEvent && String(sessionEvent.id) === String(ev.id);
          const selectBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: isCurrent ? 'Selected' : 'Select',
            attrs: { type: 'button', 'data-event-id': String(ev.id) },
          });
          selectBtn.addEventListener('click', (clickEvent) => {
            const clickedBtn = clickEvent.currentTarget;
            for (const tr of tableWrap.querySelectorAll('tbody tr')) {
              tr.classList.remove('is-selected');
            }
            for (const b of tableWrap.querySelectorAll('button[data-event-id]')) {
              b.textContent = 'Select';
            }
            const rowEl = clickedBtn.closest('tr');
            if (rowEl) {
              rowEl.classList.add('is-selected');
            }
            clickedBtn.textContent = 'Selected';
            setSessionEvent({
              id: ev.id,
              title: ev.title || '',
              startDate: ev.startDate || '',
            });
            showStatus(
              `Selected event "${ev.title || ev.id}" (ID ${ev.id}). Click Generate Report to build the report.`,
            );
          });
          return [
            formatEventDate(ev.startDate),
            ev.id,
            ev.title,
            ev.status || 'N/A',
            selectBtn,
          ];
        }),
        'Event finder search results table',
      );

      if (sessionEvent && sessionEvent.id) {
        for (const b of tableWrap.querySelectorAll('button[data-event-id]')) {
          if (b.getAttribute('data-event-id') === String(sessionEvent.id)) {
            const rowEl = b.closest('tr');
            if (rowEl) rowEl.classList.add('is-selected');
          }
        }
      }

      const outNodes = [tableWrap];
      const hasMore = Boolean(data.next);
      if (!allPages && (hasMore || page > 1)) {
        const pager = createEl('div', { className: 'finder-pagination' });
        const countLabel = typeof data.count === 'number'
          ? `Showing ${events.length} of ${data.count} matching event(s) (page ${page})`
          : `Showing ${events.length} event(s) (page ${page})`;
        pager.appendChild(createEl('span', { className: 'muted', text: countLabel }));
        const pagerBtns = createEl('div', { className: 'action-group' });
        if (page > 1) {
          const prevBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: 'Previous Page',
            attrs: { type: 'button' },
          });
          prevBtn.addEventListener('click', () => {
            void runReportEventSearch({ page: page - 1, allPages: false, triggerEl: prevBtn });
          });
          pagerBtns.appendChild(prevBtn);
        }
        if (hasMore) {
          const nextBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: 'Next Page',
            attrs: { type: 'button' },
          });
          nextBtn.addEventListener('click', () => {
            void runReportEventSearch({ page: page + 1, allPages: false, triggerEl: nextBtn });
          });
          const allBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: 'Load All Pages',
            attrs: { type: 'button' },
          });
          allBtn.addEventListener('click', () => {
            void runReportEventSearch({ page: 1, allPages: true, triggerEl: allBtn });
          });
          pagerBtns.appendChild(nextBtn);
          pagerBtns.appendChild(allBtn);
        }
        pager.appendChild(pagerBtns);
        outNodes.push(pager);
      }

      reportEventSearchResults.replaceChildren(...outNodes);
      showStatus(`Found ${events.length} event(s). Select one to populate Selected Event ID.`);
    } catch (err) {
      showError(err.message);
    }
  });
}

btnReportEventSearch.addEventListener('click', () => {
  void runReportEventSearch();
});

for (const inputEl of [reportEventSearchQuery, reportEventSearchChapter]) {
  inputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      void runReportEventSearch();
    }
  });
}

reportScopeSelect.addEventListener('change', syncReportScopeUi);
syncReportScopeUi();
if (sessionChapter) {
  setSessionChapter(sessionChapter, { force: false });
} else {
  updateChapterBadge();
}

function buildReportUrl(download = false) {
  const scope = reportScopeSelect.value;
  const target = document.getElementById('report-target').value.trim();
  const format = document.getElementById('report-format').value;
  const includeMcp = document.getElementById('report-include-mcp').checked;

  if (!target) {
    throw new Error('Enter an Event ID or Chapter ID / Slug.');
  }

  const base =
    scope === 'chapter'
      ? `/api/reports/chapter/${encodeURIComponent(target)}`
      : `/api/reports/event/${encodeURIComponent(target)}`;

  const qs = new URLSearchParams({
    format,
    includeMcp: includeMcp ? 'true' : 'false',
  });
  if (download) {
    qs.set('download', 'true');
  }
  return { url: `${base}?${qs.toString()}`, scope, format, target };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

function fmtCurrency(amount, currency) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) {
    return 'N/A';
  }
  const cur = currency || 'USD';
  return `${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
}

function createBadgePill(text, variant = 'neutral') {
  const variantClass = variant === 'neutral' ? 'badge-pill' : `badge-pill badge-pill-${variant}`;
  return createEl('span', { className: variantClass, text });
}

function createKpiCard(label, value, subText) {
  const card = createEl('div', { className: 'kpi-card' });
  card.appendChild(createEl('p', { className: 'kpi-label', text: label }));
  card.appendChild(createEl('p', { className: 'kpi-value', text: value }));
  if (subText) {
    card.appendChild(createEl('p', { className: 'kpi-sub', text: subText }));
  }
  return card;
}

function createProgressBarSvgNode(pct, fillClass, ariaLabel) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const svg = createSvgEl('svg', {
    viewBox: '0 0 180 12',
    width: 180,
    height: 12,
    role: 'img',
    'aria-label': ariaLabel,
  });
  svg.appendChild(
    createSvgEl('rect', {
      x: 0,
      y: 0,
      width: 180,
      height: 12,
      rx: 4,
      class: 'svg-track',
    }),
  );
  svg.appendChild(
    createSvgEl('rect', {
      x: 0,
      y: 0,
      width: Math.round((clamped / 100) * 180),
      height: 12,
      rx: 4,
      class: fillClass,
    }),
  );
  return svg;
}

function createSegmentedTierSvg(tier) {
  const total = Math.max(1, Number(tier.sold) || 0);
  const fullW = Math.round(((tier.fullPriceSold || 0) / total) * 200);
  const discW = Math.round(((tier.discountedSold || 0) / total) * 200);
  const compW = Math.max(0, 200 - fullW - discW);
  const svg = createSvgEl('svg', {
    viewBox: '0 0 200 12',
    width: 200,
    height: 12,
    role: 'img',
    'aria-label': `${tier.title} ticket mix: ${tier.fullPriceSold} full, ${tier.discountedSold} discounted, ${tier.compSold} comp`,
  });
  if ((tier.sold || 0) === 0) {
    svg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 200, height: 12, rx: 4, class: 'svg-track' }));
    return svg;
  }
  let cursor = 0;
  if (fullW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: fullW, height: 12, class: 'svg-fill-info' }));
    cursor += fullW;
  }
  if (discW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: discW, height: 12, class: 'svg-fill-ok' }));
    cursor += discW;
  }
  if (compW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: compW, height: 12, class: 'svg-fill-muted' }));
  }
  return svg;
}

function buildForecastChartSvgNode(report, simState) {
  const f = report.forecast;
  const t = report.ticketing;
  const width = 760;
  const height = 250;
  const padL = 52;
  const padR = 24;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const history = f?.dailyHistory || [];
  const milestones = f?.weeklyMilestones || [];
  const activeSold = t ? t.activeSold : (report.attendance.registeredCount ?? 0);
  const baseCap = t?.totalCapacity ?? report.attendance.capacity ?? 0;
  const simCap = baseCap > 0 ? Math.max(0, baseCap + (simState?.extraSeats || 0)) : 0;
  const maxScenario = (f?.scenarios || []).reduce((m, s) => Math.max(m, s.projectedTickets), 0);
  const simFinalTickets = simState?.simPoints?.length
    ? simState.simPoints[simState.simPoints.length - 1]
    : 0;
  const maxVal = Math.max(10, activeSold, baseCap, simCap, maxScenario, simFinalTickets);
  const yMax = Math.ceil(maxVal * 1.12);

  const totalSteps = Math.max(2, history.length + Math.max(milestones.length, 1));
  const xForIdx = (idx) => Math.round(padL + (idx / Math.max(1, totalSteps - 1)) * plotW);
  const yForVal = (val) => Math.round(padT + plotH - (Math.max(0, val) / yMax) * plotH);

  const svg = createSvgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': 'Interactive cumulative registrations and forecast trajectory chart',
  });

  for (let i = 0; i <= 4; i += 1) {
    const val = Math.round((yMax * i) / 4);
    const y = yForVal(val);
    svg.appendChild(
      createSvgEl('line', {
        x1: padL,
        y1: y,
        x2: width - padR,
        y2: y,
        class: 'svg-gridline',
      }),
    );
    const labelText = createSvgEl('text', {
      x: padL - 8,
      y: y + 4,
      'text-anchor': 'end',
      'font-size': 11,
      class: 'svg-axis-label',
    });
    labelText.textContent = String(val);
    svg.appendChild(labelText);
  }

  if (simCap > 0) {
    const capY = yForVal(simCap);
    svg.appendChild(
      createSvgEl('line', {
        x1: padL,
        y1: capY,
        x2: width - padR,
        y2: capY,
        class: 'svg-series-cap',
      }),
    );
    const capText = createSvgEl('text', {
      x: width - padR,
      y: Math.max(13, capY - 5),
      'text-anchor': 'end',
      'font-size': 11,
      class: 'svg-series-cap-label',
    });
    capText.textContent = simState && simState.extraSeats !== 0
      ? `Simulated Capacity: ${simCap}`
      : `Venue Capacity: ${simCap}`;
    svg.appendChild(capText);
  }

  const histAnchorIdx = Math.max(0, history.length - 1);
  if (history.length > 0) {
    const pts = history.map((pt, idx) => `${xForIdx(idx)},${yForVal(pt.cumulative)}`).join(' ');
    svg.appendChild(
      createSvgEl('polyline', {
        points: pts,
        class: 'svg-series-history',
      }),
    );
    svg.appendChild(
      createSvgEl('circle', {
        cx: xForIdx(histAnchorIdx),
        cy: yForVal(history[history.length - 1].cumulative),
        r: 4,
        class: 'svg-series-history-dot',
      }),
    );
  }

  const anchorYVal = history.length > 0 ? history[history.length - 1].cumulative : activeSold;
  const anchorCoord = `${xForIdx(histAnchorIdx)},${yForVal(anchorYVal)}`;

  if (milestones.length > 0) {
    const buildPts = (getter) =>
      [
        anchorCoord,
        ...milestones.map((m, i) => `${xForIdx(histAnchorIdx + 1 + i)},${yForVal(getter(m))}`),
      ].join(' ');
    svg.appendChild(
      createSvgEl('polyline', {
        points: buildPts((m) => m.conservativeTickets),
        class: 'svg-series-conservative',
      }),
    );
    svg.appendChild(
      createSvgEl('polyline', {
        points: buildPts((m) => m.expectedTickets),
        class: 'svg-series-expected',
      }),
    );
    svg.appendChild(
      createSvgEl('polyline', {
        points: buildPts((m) => m.optimisticTickets),
        class: 'svg-series-optimistic',
      }),
    );
  }

  if (simState && Array.isArray(simState.simPoints) && simState.simPoints.length > 0) {
    const simPts = [
      anchorCoord,
      ...simState.simPoints.map((val, i) => `${xForIdx(histAnchorIdx + 1 + i)},${yForVal(val)}`),
    ].join(' ');
    svg.appendChild(
      createSvgEl('polyline', {
        points: simPts,
        class: 'svg-series-sim',
      }),
    );
  }

  const startLbl = createSvgEl('text', {
    x: padL,
    y: height - 8,
    'text-anchor': 'start',
    'font-size': 11,
    class: 'svg-axis-label',
  });
  startLbl.textContent = history[0]?.date || f?.asOfDate || '';
  svg.appendChild(startLbl);

  const endLbl = createSvgEl('text', {
    x: width - padR,
    y: height - 8,
    'text-anchor': 'end',
    'font-size': 11,
    class: 'svg-axis-label',
  });
  endLbl.textContent =
    milestones.length > 0
      ? milestones[milestones.length - 1].date
      : f?.eventDate || f?.asOfDate || '';
  svg.appendChild(endLbl);

  return svg;
}

function createNestedReportTabs(tabsSpec) {
  reportInstanceSeq += 1;
  const seq = reportInstanceSeq;
  const container = createEl('div');
  const tablist = createEl('div', {
    className: 'report-tablist',
    attrs: { role: 'tablist', 'aria-label': 'Event Report Views' },
  });
  const panels = [];
  const buttons = [];

  const activate = (nextIdx, moveFocus = false) => {
    for (let i = 0; i < buttons.length; i += 1) {
      const selected = i === nextIdx;
      buttons[i].setAttribute('aria-selected', selected ? 'true' : 'false');
      buttons[i].setAttribute('tabindex', selected ? '0' : '-1');
      panels[i].hidden = !selected;
    }
    if (typeof buttons[nextIdx].scrollIntoView === 'function') {
      buttons[nextIdx].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (moveFocus) {
      buttons[nextIdx].focus();
    }
  };

  tabsSpec.forEach((spec, idx) => {
    const btnId = `report-subtab-${seq}-${spec.id}`;
    const panelId = `report-subpanel-${seq}-${spec.id}`;
    const btn = createEl('button', {
      className: 'report-tab-btn',
      text: spec.label,
      attrs: {
        type: 'button',
        role: 'tab',
        id: btnId,
        'aria-controls': panelId,
        'aria-selected': idx === 0 ? 'true' : 'false',
        tabindex: idx === 0 ? '0' : '-1',
      },
    });
    btn.addEventListener('click', () => activate(idx, false));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        activate((idx + 1) % buttons.length, true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        activate((idx - 1 + buttons.length) % buttons.length, true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        activate(0, true);
      } else if (e.key === 'End') {
        e.preventDefault();
        activate(buttons.length - 1, true);
      }
    });

    const panel = createEl('section', {
      className: 'report-tabpanel',
      attrs: {
        role: 'tabpanel',
        id: panelId,
        'aria-labelledby': btnId,
      },
    });
    if (idx !== 0) {
      panel.hidden = true;
    }
    for (const node of spec.nodes) {
      panel.appendChild(node);
    }

    buttons.push(btn);
    panels.push(panel);
    tablist.appendChild(btn);
  });

  container.appendChild(tablist);
  for (const p of panels) {
    container.appendChild(p);
  }
  return container;
}

function buildForecastTabNodes(report) {
  const nodes = [];
  const f = report.forecast;
  const t = report.ticketing;
  const currency = t?.currency || 'USD';

  if (!f) {
    nodes.push(createEl('p', { className: 'muted', text: 'Forecast analytics are unavailable for this event.' }));
    return nodes;
  }

  nodes.push(
    createEl('p', {
      className: 'help-text',
      text: `As of ${f.asOfDate} | Event Date: ${f.eventDate || 'N/A'} | Days Remaining: ${f.daysRemaining ?? 'N/A'} | Velocity Source: ${f.velocitySource} | All-time Rate: ${f.avgDailyRateAll ?? 'N/A'}/day | 7d Rate: ${f.avgDailyRate7d ?? 'N/A'}/day`,
    }),
  );

  // Interactive Chart + What-If Simulator
  const chartWrap = createEl('div', { className: 'svg-chart-wrap' });
  const chartMount = createEl('div');
  const legend = createEl('div', { className: 'chart-legend' });
  const legendDefs = [
    ['legend-swatch-history', 'Historical'],
    ['legend-swatch-expected', 'Expected'],
    ['legend-swatch-conservative', 'Conservative'],
    ['legend-swatch-optimistic', 'Optimistic'],
    ['legend-swatch-sim', 'What-If Simulator'],
    ['legend-swatch-cap', 'Capacity'],
  ];
  for (const [swatchCls, lbl] of legendDefs) {
    const item = createEl('span', { className: 'legend-item' });
    item.appendChild(createEl('span', { className: `legend-swatch ${swatchCls}` }));
    item.appendChild(createEl('span', { text: lbl }));
    legend.appendChild(item);
  }

  const activeSold = t ? t.activeSold : (report.attendance.registeredCount ?? 0);
  const baseRevenue = t ? t.totalRevenue : 0;
  const baseCap = t?.totalCapacity ?? report.attendance.capacity;
  const expectedScenario = f.scenarios.find((s) => s.id === 'expected');
  const baseRate = expectedScenario
    ? expectedScenario.projectedDailyRate
    : (f.avgDailyRate7d ?? f.avgDailyRateAll ?? 2);
  const isFreeOnlyEvent = Boolean(
    t &&
    t.totalRevenue === 0 &&
    Array.isArray(t.tiers) &&
    t.tiers.length > 0 &&
    t.tiers.every((tier) => Number(tier.price) === 0),
  );
  const hasRealAvgPrice = Boolean(t && t.avgTicketPriceOverall > 0);
  const isAssumedUnitPrice = !hasRealAvgPrice && !isFreeOnlyEvent;
  const baseUnitPrice = hasRealAvgPrice ? t.avgTicketPriceOverall : isFreeOnlyEvent ? 0 : 15;
  const daysRem = f.daysRemaining ?? 14;
  const stepsCount = Math.max(1, f.weeklyMilestones.length || Math.ceil(Math.max(7, daysRem) / 7));

  const simPanel = createEl('div', { className: 'simulator-panel' });
  const simHeader = createEl('div', { className: 'simulator-header' });
  simHeader.appendChild(createEl('h3', { text: 'Interactive What-If Simulator' }));
  const btnSimReset = createEl('button', {
    className: 'btn btn-secondary btn-small',
    text: 'Reset to Baseline',
    attrs: { type: 'button' },
  });
  simHeader.appendChild(btnSimReset);
  simPanel.appendChild(simHeader);
  simPanel.appendChild(
    createEl('p', {
      className: 'help-text',
      text: isAssumedUnitPrice
        ? 'Adjust capacity buffer, registration pace, final-week surge, or average price. Note: no paid ticket average is available, so revenue uses an assumed 15.00 baseline unit price.'
        : 'Adjust capacity buffer, registration pace, final-week surge, or average price to simulate ticket & revenue outcomes live.',
    }),
  );

  const controlsGrid = createEl('div', { className: 'simulator-controls' });
  const defaultExtra = t && t.unallocatedBuffer && t.unallocatedBuffer > 0 ? t.unallocatedBuffer : 0;
  const capSpan = Math.max(200, Math.ceil(((baseCap || activeSold || 100) * 0.5) / 10) * 10);
  const minCapAdj = baseCap && baseCap > 0 ? -Math.min(capSpan, Math.max(0, baseCap - activeSold)) : -50;
  const capStep = capSpan >= 500 ? 10 : 5;
  const clampedDefaultExtra = Math.max(minCapAdj, Math.min(capSpan, defaultExtra));
  const defaultRate = Number(baseRate.toFixed(1));
  const defaultSurge = 1.3;
  const defaultPricePct = 0;

  const createSlider = (id, label, min, max, step, initial, formatter) => {
    const row = createEl('div', { className: 'simulator-slider-row' });
    const head = createEl('div', { className: 'simulator-slider-head' });
    head.appendChild(createEl('label', { text: label, attrs: { for: id } }));
    const valSpan = createEl('span', { text: formatter(initial) });
    head.appendChild(valSpan);
    const input = createEl('input', {
      attrs: { id, type: 'range', min: String(min), max: String(max), step: String(step), value: String(initial) },
    });
    row.appendChild(head);
    row.appendChild(input);
    controlsGrid.appendChild(row);
    return { input, valSpan, formatter };
  };

  const sCap = createSlider('sim-extra-cap', 'Capacity Adjustment (seats)', minCapAdj, capSpan, capStep, clampedDefaultExtra, (v) => `${v >= 0 ? '+' : ''}${v}`);
  const sRate = createSlider('sim-daily-rate', 'Daily Registration Pace', 0, Math.max(30, Math.ceil((baseRate || 5) * 3)), 0.5, defaultRate, (v) => `${v}/day`);
  const sSurge = createSlider('sim-surge', 'Final-Week Surge Multiplier', 1, 3, 0.1, defaultSurge, (v) => `${Number(v).toFixed(1)}x`);
  const sPrice = createSlider('sim-price-pct', 'Avg Price Adjustment', -50, 50, 5, defaultPricePct, (v) => `${v >= 0 ? '+' : ''}${v}%`);
  simPanel.appendChild(controlsGrid);

  const simKpis = createEl('div', { className: 'simulator-kpis' });
  simPanel.appendChild(simKpis);

  const updateSimulator = () => {
    const extraSeats = Number(sCap.input.value);
    const rate = Number(sRate.input.value);
    const surge = Number(sSurge.input.value);
    const pricePct = Number(sPrice.input.value);

    sCap.valSpan.textContent = sCap.formatter(extraSeats);
    sRate.valSpan.textContent = sRate.formatter(rate);
    sSurge.valSpan.textContent = sSurge.formatter(surge);
    sPrice.valSpan.textContent = sPrice.formatter(pricePct);

    const effCap = baseCap !== null && baseCap > 0 ? Math.max(activeSold, baseCap + extraSeats) : null;
    const effUnitPrice = Math.max(0, baseUnitPrice * (1 + pricePct / 100));

    const simPoints = [];
    for (let w = 1; w <= stepsCount; w += 1) {
      const elapsedDays = daysRem > 0 ? Math.min(daysRem, Math.round((daysRem * w) / stepsCount)) : w * 7;
      const normalDays = Math.max(0, elapsedDays - Math.min(7, elapsedDays));
      const surgeDays = elapsedDays - normalDays;
      const rawAdded = Math.round(normalDays * rate + surgeDays * rate * surge);
      let projTickets = activeSold + rawAdded;
      if (effCap !== null) {
        projTickets = Math.min(effCap, projTickets);
      }
      simPoints.push(projTickets);
    }

    const simFinalTickets = simPoints.length > 0 ? simPoints[simPoints.length - 1] : activeSold;
    const simAdded = Math.max(0, simFinalTickets - activeSold);
    const simRevenue = Math.round((baseRevenue + simAdded * effUnitPrice) * 100) / 100;
    const baselineRev = expectedScenario ? expectedScenario.projectedRevenue : baseRevenue;
    const revDelta = Math.round((simRevenue - baselineRev) * 100) / 100;
    const capPct = effCap && effCap > 0 ? `${Math.round((simFinalTickets / effCap) * 1000) / 10}%` : 'Unlimited';
    const unitPriceSub = isFreeOnlyEvent
      ? 'Free event (0.00 unit price)'
      : isAssumedUnitPrice
        ? `Unit price: ${fmtCurrency(effUnitPrice, currency)} (assumed baseline)`
        : `Unit price: ${fmtCurrency(effUnitPrice, currency)}`;

    simKpis.replaceChildren(
      createKpiCard('Simulated Tickets', String(simFinalTickets), `+${simAdded} new registrations`),
      createKpiCard('Simulated Revenue', fmtCurrency(simRevenue, currency), unitPriceSub),
      createKpiCard('Delta vs Expected', `${revDelta >= 0 ? '+' : ''}${fmtCurrency(revDelta, currency)}`, revDelta >= 0 ? 'Upside gain' : 'Below baseline'),
      createKpiCard('Capacity Fill', capPct, effCap ? `Target cap: ${effCap}` : 'No capacity limit'),
    );

    chartMount.replaceChildren(buildForecastChartSvgNode(report, { extraSeats, simPoints }));
  };

  btnSimReset.addEventListener('click', () => {
    sCap.input.value = String(clampedDefaultExtra);
    sRate.input.value = String(defaultRate);
    sSurge.input.value = String(defaultSurge);
    sPrice.input.value = String(defaultPricePct);
    updateSimulator();
  });

  for (const ctrl of [sCap, sRate, sSurge, sPrice]) {
    ctrl.input.addEventListener('input', updateSimulator);
  }
  updateSimulator();

  chartWrap.appendChild(chartMount);
  chartWrap.appendChild(legend);
  nodes.push(chartWrap);
  nodes.push(simPanel);

  if (f.bottlenecks.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: 'Capacity Bottlenecks:' }));
    const ul = createEl('ul');
    for (const b of f.bottlenecks) {
      ul.appendChild(createEl('li', { text: b }));
    }
    warnBox.appendChild(ul);
    nodes.push(warnBox);
  }

  if (f.scenarios.length > 0) {
    nodes.push(createEl('h3', { text: 'Forecast Scenarios' }));
    nodes.push(
      createTable(
        ['Scenario', 'Daily Pace', 'Projected Tickets', 'Projected Revenue', 'Capacity %', 'Cap Constraints'],
        f.scenarios.map((s) => [
          s.label,
          `${s.projectedDailyRate}/day`,
          s.projectedTickets,
          fmtCurrency(s.projectedRevenue, currency),
          s.projectedCapacityPct !== null ? `${s.projectedCapacityPct}%` : 'N/A',
          [s.cappedByTierLimits ? 'Tier Cap' : '', s.cappedByVenueCapacity ? 'Venue Cap' : ''].filter(Boolean).join(', ') || 'None',
        ]),
      ),
    );
  }

  if (f.tierProjections.length > 0) {
    nodes.push(createEl('h3', { text: 'Tier-by-Tier Projections' }));
    nodes.push(
      createTable(
        ['Tier', 'Current Sold', 'Capacity', 'Projected Sold', 'Projected Revenue', 'Sell-Out ETA', 'Bottleneck'],
        f.tierProjections.map((tp) => [
          tp.title,
          tp.currentSold,
          tp.capacity ?? 'Unlimited',
          tp.projectedSold,
          fmtCurrency(tp.projectedRevenue, currency),
          tp.daysToSellOut !== null ? (tp.daysToSellOut === 0 ? 'Sold out' : `${tp.daysToSellOut}d`) : 'N/A',
          tp.bottleneck ? createBadgePill('Bottleneck', 'warn') : createBadgePill('OK', 'ok'),
        ]),
      ),
    );
  }

  if (f.weeklyMilestones.length > 0) {
    nodes.push(createEl('h3', { text: 'Weekly Trajectory Milestones' }));
    nodes.push(
      createTable(
        ['Date', 'Days Out', 'Conservative', 'Expected', 'Optimistic', 'Expected Revenue'],
        f.weeklyMilestones.map((m) => [
          m.date,
          `${m.daysOut}d`,
          m.conservativeTickets,
          m.expectedTickets,
          m.optimisticTickets,
          fmtCurrency(m.expectedRevenue, currency),
        ]),
      ),
    );
  }

  if (f.playbook.length > 0) {
    nodes.push(createEl('h3', { text: 'Action Strategy Playbook' }));
    const pbGrid = createEl('div', { className: 'playbook-grid' });
    for (const action of f.playbook) {
      const card = createEl('div', { className: `playbook-card priority-${action.priority}` });
      const headP = createEl('p');
      const badgeVar =
        action.priority === 'critical'
          ? 'err'
          : action.priority === 'high'
            ? 'warn'
            : action.priority === 'medium'
              ? 'info'
              : 'ok';
      headP.appendChild(createBadgePill(action.priority.toUpperCase(), badgeVar));
      headP.appendChild(createEl('strong', { text: ` ${action.title}` }));
      card.appendChild(headP);
      card.appendChild(createEl('p', { className: 'help-text', text: action.detail }));
      if (action.impact) {
        card.appendChild(createEl('p', { className: 'sim-delta-pos', text: `Impact: ${action.impact}` }));
      }
      pbGrid.appendChild(card);
    }
    nodes.push(pbGrid);
  }

  return nodes;
}

function buildRevenueTabNodes(report) {
  const nodes = [];
  const t = report.ticketing;
  if (!t) {
    nodes.push(createEl('p', { className: 'muted', text: 'Ticketing and revenue breakdown are unavailable for this event.' }));
    return nodes;
  }

  if (t.discountBuckets.length > 0) {
    nodes.push(createEl('h3', { text: 'Revenue & Tickets by Discount Rate' }));
    nodes.push(
      createTable(
        ['Discount Rate', 'Tickets Sold', 'Ticket Share', 'Revenue', 'Revenue Share', 'Visual Bar'],
        t.discountBuckets.map((b) => [
          b.label,
          b.ticketsSold,
          `${b.shareOfTicketsPct}%`,
          fmtCurrency(b.revenue, t.currency),
          `${b.shareOfRevenuePct}%`,
          createProgressBarSvgNode(b.shareOfRevenuePct || b.shareOfTicketsPct, 'svg-fill-info', `${b.label}`),
        ]),
      ),
    );
  }

  if (t.tiers.length > 0) {
    nodes.push(createEl('h3', { text: 'Revenue & Capacity by Ticket Tier' }));
    nodes.push(
      createTable(
        ['Tier', 'Price', 'Sold / Capacity', 'Fill Rate', 'Fill Bar', 'Est. Revenue', 'Avg Effective Price'],
        t.tiers.map((tier) => {
          const fillClass =
            tier.status === 'sold-out' ? 'svg-fill-err' : tier.status === 'near-capacity' ? 'svg-fill-warn' : 'svg-fill-ok';
          return [
            tier.title,
            fmtCurrency(tier.price, t.currency),
            `${tier.sold} / ${tier.capacity ?? '∞'}`,
            tier.fillRatePct !== null ? `${tier.fillRatePct}%` : 'Unlimited',
            tier.fillRatePct !== null
              ? createProgressBarSvgNode(tier.fillRatePct, fillClass, `${tier.title} ${tier.fillRatePct}%`)
              : 'Unlimited',
            fmtCurrency(tier.estimatedRevenue, t.currency),
            fmtCurrency(tier.avgEffectivePrice, t.currency),
          ];
        }),
      ),
    );
  }

  if (t.orders) {
    nodes.push(createEl('h3', { text: 'Order & Checkout Conversion' }));
    const ordGrid = createEl('div', { className: 'kpi-grid' });
    ordGrid.appendChild(createKpiCard('Paid Orders', String(t.orders.paidOrderCount), fmtCurrency(t.orders.grossOrderRevenue, t.currency)));
    ordGrid.appendChild(createKpiCard('Open / Abandoned Checkouts', String(t.orders.openAbandonedCount), `${fmtCurrency(t.orders.openAbandonedValue, t.currency)} potential recovery`));
    nodes.push(ordGrid);
  }

  return nodes;
}

function buildTiersAndPromosTabNodes(report) {
  const nodes = [];
  const t = report.ticketing;
  if (!t) {
    nodes.push(createEl('p', { className: 'muted', text: 'Ticket tier and promo code metrics are unavailable.' }));
    return nodes;
  }

  if (t.tiers.length > 0) {
    nodes.push(createEl('h3', { text: 'All Ticket Tiers' }));
    nodes.push(
      createTable(
        ['Tier', 'Visibility', 'Price', 'Sold / Cap', 'Mix (Full/Disc/Comp)', 'Est. Revenue', 'Status'],
        t.tiers.map((tier) => {
          const statusVariant =
            tier.status === 'sold-out' ? 'err' : tier.status === 'near-capacity' ? 'warn' : tier.status === 'healthy' ? 'ok' : 'neutral';
          return [
            tier.title,
            tier.visible ? createBadgePill('Public', 'ok') : createBadgePill('Hidden', 'warn'),
            fmtCurrency(tier.price, t.currency),
            `${tier.sold} / ${tier.capacity ?? '∞'}`,
            `${tier.fullPriceSold} / ${tier.discountedSold} / ${tier.compSold}`,
            fmtCurrency(tier.estimatedRevenue, t.currency),
            createBadgePill(tier.status, statusVariant),
          ];
        }),
      ),
    );

    nodes.push(createEl('h3', { text: 'Per-Tier Composition Drilldown' }));
    const tierGrid = createEl('div', { className: 'tier-cards-grid' });
    for (const tier of t.tiers) {
      const card = createEl('div', { className: 'tier-card' });
      const head = createEl('div', { className: 'tier-card-head' });
      head.appendChild(createEl('strong', { text: tier.title }));
      head.appendChild(createBadgePill(tier.visible ? 'Public' : 'Hidden', tier.visible ? 'ok' : 'warn'));
      card.appendChild(head);
      card.appendChild(
        createEl('p', {
          className: 'help-text',
          text: `${tier.sold} / ${tier.capacity ?? 'Unlimited'} sold | Revenue: ${fmtCurrency(tier.estimatedRevenue, t.currency)}`,
        }),
      );
      card.appendChild(createSegmentedTierSvg(tier));
      card.appendChild(
        createEl('p', {
          className: 'kpi-sub',
          text: `Full: ${tier.fullPriceSold} | Discounted: ${tier.discountedSold} | Comp: ${tier.compSold}`,
        }),
      );
      tierGrid.appendChild(card);
    }
    nodes.push(tierGrid);
  }

  nodes.push(createEl('h3', { text: `Promo Codes (${t.promoCodes.length})` }));
  if (t.promoCodes.length === 0) {
    nodes.push(
      createEl('p', {
        className: 'muted',
        text: t.includesHiddenTiers
          ? 'No promo codes configured for this event.'
          : 'Promo codes require Organizer Session (BEVY_SESSION_ID) access.',
      }),
    );
  } else {
    const filterRow = createEl('div', { className: 'filter-row' });
    filterRow.appendChild(createEl('label', { text: 'Filter promo codes:', attrs: { for: 'report-promo-filter' } }));
    const filterInput = createEl('input', {
      attrs: { id: 'report-promo-filter', type: 'search', placeholder: 'Filter by code or tier...' },
    });
    const promoCountLabel = createEl('span', { className: 'promo-count-label' });
    filterRow.appendChild(filterInput);
    filterRow.appendChild(promoCountLabel);
    nodes.push(filterRow);

    const promoTableMount = createEl('div');
    const renderPromoTable = (query) => {
      const q = (query || '').trim().toLowerCase();
      const filtered = q
        ? t.promoCodes.filter(
            (p) =>
              p.code.toLowerCase().includes(q) ||
              (p.ticketTitle || '').toLowerCase().includes(q) ||
              (p.title || '').toLowerCase().includes(q),
          )
        : t.promoCodes;
      promoCountLabel.textContent = `Showing ${filtered.length} of ${t.promoCodes.length} promo codes`;
      if (filtered.length === 0) {
        promoTableMount.replaceChildren(createEl('p', { className: 'muted', text: 'No matching promo codes.' }));
        return;
      }
      promoTableMount.replaceChildren(
        createTable(
          ['Code', 'Linked Tier', 'Discount', 'Used / Limit', 'Utilization', 'Eff. Price', 'Est. Revenue'],
          filtered.map((p) => [
            createEl('code', { text: p.code }),
            p.ticketTitle || 'N/A',
            `${p.discountPct}%`,
            `${p.usedCount} / ${p.limitCount ?? '∞'}`,
            p.utilizationPct !== null ? `${p.utilizationPct}%` : 'N/A',
            fmtCurrency(p.unitEffectivePrice, t.currency),
            fmtCurrency(p.estimatedRevenue, t.currency),
          ]),
          'Promo codes table',
        ),
      );
    };
    filterInput.addEventListener('input', () => renderPromoTable(filterInput.value));
    renderPromoTable('');
    nodes.push(promoTableMount);
  }

  return nodes;
}

function buildProgramAndDetailsTabNodes(report, rawJsonText) {
  const nodes = [];

  nodes.push(createEl('h3', { text: 'Event & Chapter Metadata' }));
  nodes.push(
    createKeyValueTable([
      ['Event', `${report.event.title} (${report.event.id})`],
      ['Status / Format', `${report.event.status || 'N/A'} | ${report.event.format}`],
      ['Start Date', report.event.startDate || 'N/A'],
      ['End Date', report.event.endDate || 'N/A'],
      ['Duration', report.event.durationMinutes !== null ? `${report.event.durationMinutes} min` : 'N/A'],
      ['Timezone', report.event.timezone || 'N/A'],
      ['Venue / Location', [report.event.venueName, report.event.location].filter(Boolean).join(' — ') || 'N/A'],
      ['Chapter', report.chapter.title || report.chapter.id || 'N/A'],
      ['Event URL', createSafeLink(report.event.url)],
      ['Chapter URL', createSafeLink(report.chapter.url)],
      ['Sources Used', report.metadata.sourcesUsed.join(', ')],
      ['Attendance Source', report.attendance.source],
    ]),
  );

  if (report.summary.highlights.length > 0) {
    nodes.push(createEl('h3', { text: 'Highlights' }));
    const ul = createEl('ul');
    for (const h of report.summary.highlights) {
      ul.appendChild(createEl('li', { text: h }));
    }
    nodes.push(ul);
  }

  if (report.speakers.items.length > 0) {
    nodes.push(createEl('h3', { text: `Speakers (${report.speakers.totalCount})` }));
    nodes.push(
      createTable(
        ['Name', 'Title', 'Company', 'Role'],
        report.speakers.items.map((s) => [s.name, s.title, s.company, s.role]),
      ),
    );
  }

  if (report.agenda.items.length > 0) {
    nodes.push(createEl('h3', { text: `Agenda (${report.agenda.totalSessions} sessions)` }));
    nodes.push(
      createTable(
        ['Session', 'Start', 'End', 'Duration (min)', 'Stage', 'Speakers'],
        report.agenda.items.map((a) => [
          a.title,
          a.startTime,
          a.endTime,
          a.durationMinutes,
          a.stage,
          Array.isArray(a.speakers) ? a.speakers.join(', ') : '',
        ]),
      ),
    );
  }

  if (report.cohosting.cohostedChapters.length > 0) {
    nodes.push(createEl('h3', { text: `Co-hosting Chapters (${report.cohosting.cohostCount})` }));
    nodes.push(
      createTable(
        ['Co-host ID', 'Chapter ID', 'Chapter Title', 'Registrations'],
        report.cohosting.cohostedChapters.map((c) => [c.id, c.chapterId, c.chapterTitle || c.chapterSlug, c.registrationCount]),
      ),
    );
  }

  if (Array.isArray(report.partners) && report.partners.length > 0) {
    nodes.push(createEl('h3', { text: `Partners & Sponsors (${report.partners.length})` }));
    nodes.push(
      createTable(
        ['Name', 'Tier', 'URL'],
        report.partners.map((p) => [p.name, p.tier, p.url ? createSafeLink(p.url, p.url) : 'N/A']),
      ),
    );
  }

  if (report.engagement.transcriptSummary || report.engagement.moderationPendingCount !== null) {
    nodes.push(createEl('h3', { text: 'Engagement & Transcript' }));
    nodes.push(
      createEl('p', {
        text: `Moderation pending: ${report.engagement.moderationPendingCount ?? 'N/A'} | Transcript available: ${report.engagement.transcriptAvailable ? 'Yes' : 'No'}`,
      }),
    );
    if (report.engagement.transcriptSummary) {
      nodes.push(createEl('p', { text: report.engagement.transcriptSummary }));
    }
    if (report.engagement.keyTakeaways.length > 0) {
      const ul = createEl('ul');
      for (const kt of report.engagement.keyTakeaways) {
        ul.appendChild(createEl('li', { text: kt }));
      }
      nodes.push(ul);
    }
  }

  if (Array.isArray(report.analyticsDashboards) && report.analyticsDashboards.length > 0) {
    nodes.push(createEl('h3', { text: 'Community Assistant Analytics Dashboards' }));
    nodes.push(
      createTable(
        ['ID', 'Title', 'Summary'],
        report.analyticsDashboards.map((d) => [d.id, d.title, d.summary]),
      ),
    );
  }

  if (report.metadata.warnings.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: 'Warnings:' }));
    const ul = createEl('ul');
    for (const w of report.metadata.warnings) {
      ul.appendChild(createEl('li', { text: w }));
    }
    warnBox.appendChild(ul);
    nodes.push(warnBox);
  }

  if (rawJsonText) {
    const details = createEl('details', { className: 'raw-json-details' });
    details.appendChild(createEl('summary', { text: 'Raw JSON Payload' }));
    details.appendChild(createEl('pre', { className: 'code-block', text: rawJsonText }));
    nodes.push(details);
  }

  return nodes;
}

function renderJsonEventReport(report, rawJsonText) {
  const nodes = [];
  const t = report.ticketing;
  const f = report.forecast;

  const headerBar = createEl('div', { className: 'report-header-bar' });
  headerBar.appendChild(createEl('h3', { text: `${report.event.title || 'Event'} (ID ${report.event.id})` }));
  const badges = createEl('div', { className: 'report-badges' });
  for (const src of report.metadata.sourcesUsed) {
    badges.appendChild(
      createBadgePill(
        src,
        src === 'organizer-session-api' ? 'ok' : src === 'community-assistant-mcp' ? 'info' : 'neutral',
      ),
    );
  }
  if (t) {
    badges.appendChild(
      createBadgePill(
        t.includesHiddenTiers ? 'All Tiers (incl. Hidden)' : 'Visible Public Tiers Only',
        t.includesHiddenTiers ? 'ok' : 'warn',
      ),
    );
  }
  headerBar.appendChild(badges);
  nodes.push(headerBar);

  // Executive KPI Strip
  const grid = createEl('div', { className: 'kpi-grid' });
  if (t) {
    const expected = f?.scenarios?.find((s) => s.id === 'expected');
    grid.appendChild(
      createKpiCard(
        'Current Revenue',
        fmtCurrency(t.totalRevenue, t.currency),
        `${t.paidTicketsSold} paid / ${t.freeOrCompTicketsSold} free/comp`,
      ),
    );
    grid.appendChild(
      createKpiCard(
        'Forecasted Tickets',
        expected ? `${expected.projectedTickets}` : String(t.activeSold),
        expected ? `Projected Rev: ${fmtCurrency(expected.projectedRevenue, t.currency)}` : (f?.eventDate || 'Schedule pending'),
      ),
    );
    grid.appendChild(
      createKpiCard(
        'Active Sold / Capacity',
        `${t.activeSold}${t.totalCapacity !== null ? ` / ${t.totalCapacity}` : ''}`,
        t.unallocatedBuffer !== null ? `${t.unallocatedBuffer} unallocated buffer` : 'No venue cap limit',
      ),
    );
    grid.appendChild(
      createKpiCard(
        'Avg Paid Price',
        fmtCurrency(t.avgPaidTicketPrice, t.currency),
        `Overall avg: ${fmtCurrency(t.avgTicketPriceOverall, t.currency)}`,
      ),
    );
    grid.appendChild(
      createKpiCard(
        'Promo Redemptions',
        `${t.promoRedemptionsUsed}${t.promoRedemptionsLimit !== null ? ` / ${t.promoRedemptionsLimit}` : ''}`,
        t.promoUtilizationPct !== null ? `${t.promoUtilizationPct}% utilized` : `${t.promoCodes.length} promo code(s)`,
      ),
    );
    if (t.orders) {
      grid.appendChild(
        createKpiCard(
          'Abandoned Checkouts',
          String(t.orders.openAbandonedCount),
          fmtCurrency(t.orders.openAbandonedValue, t.currency),
        ),
      );
    } else {
      grid.appendChild(
        createKpiCard(
          'Program & Completeness',
          `${report.summary.completenessScorePct}%`,
          `${report.speakers.totalCount} speakers, ${report.agenda.totalSessions} sessions`,
        ),
      );
    }
  } else {
    const basicCards = [
      ['Format', report.event.format],
      ['Registered', report.attendance.registeredCount ?? 'N/A'],
      ['Checked In', report.attendance.checkedInCount ?? 'N/A'],
      ['Check-in Rate', report.attendance.checkInRatePct !== null ? `${report.attendance.checkInRatePct}%` : 'N/A'],
      ['Speakers', report.speakers.totalCount],
      ['Agenda Sessions', report.agenda.totalSessions],
      ['Co-hosts', report.cohosting.cohostCount],
      ['Completeness', `${report.summary.completenessScorePct}%`],
    ];
    for (const [lbl, val] of basicCards) {
      grid.appendChild(createKpiCard(lbl, String(val)));
    }
  }
  nodes.push(grid);

  if (t || f) {
    const playbookCount = f && Array.isArray(f.playbook) ? f.playbook.length : 0;
    const bucketCount = t && Array.isArray(t.discountBuckets) ? t.discountBuckets.length : 0;
    const tierCount = t && Array.isArray(t.tiers) ? t.tiers.length : 0;
    const promoCount = t && Array.isArray(t.promoCodes) ? t.promoCodes.length : 0;
    nodes.push(
      createNestedReportTabs([
        { id: 'forecast', label: playbookCount > 0 ? `Forecast & Strategy (${playbookCount})` : 'Forecast & Strategy', nodes: buildForecastTabNodes(report) },
        { id: 'revenue', label: bucketCount > 0 ? `Revenue & Discounts (${bucketCount})` : 'Revenue & Discounts', nodes: buildRevenueTabNodes(report) },
        { id: 'tiers', label: `Tiers & Promo Codes (${tierCount}/${promoCount})`, nodes: buildTiersAndPromosTabNodes(report) },
        { id: 'details', label: `Event Details & Program (${report.summary.completenessScorePct}%)`, nodes: buildProgramAndDetailsTabNodes(report, rawJsonText) },
      ]),
    );
  } else {
    for (const n of buildProgramAndDetailsTabNodes(report, rawJsonText)) {
      nodes.push(n);
    }
  }

  return nodes;
}

function extractEventYear(startDate) {
  if (typeof startDate !== 'string') return null;
  const match = /^(\d{4})-/.exec(startDate.trim());
  return match ? Number(match[1]) : null;
}

function renderJsonChapterReport(report) {
  const nodes = [];
  const kpiMount = createEl('div');
  const tableMount = createEl('div');

  const yearsSet = new Set(
    Array.isArray(report.metadata?.availableYears)
      ? report.metadata.availableYears.filter((y) => Number.isFinite(Number(y))).map(Number)
      : [],
  );
  for (const ev of report.events) {
    const y = extractEventYear(ev.event.startDate);
    if (y !== null) yearsSet.add(y);
  }
  const availableYears = Array.from(yearsSet).sort((a, b) => b - a);
  let selectedYear = null;

  const renderFiltered = () => {
    const filteredEvents =
      selectedYear === null
        ? report.events
        : report.events.filter((ev) => extractEventYear(ev.event.startDate) === selectedYear);

    let totalReg = 0;
    let hasReg = false;
    let totalChecked = 0;
    let hasChecked = false;
    const rateValues = [];
    const speakerNames = new Set();
    let totalCohosts = 0;
    let completenessSum = 0;

    for (const ev of filteredEvents) {
      if (typeof ev.attendance.registeredCount === 'number') {
        totalReg += ev.attendance.registeredCount;
        hasReg = true;
      }
      if (typeof ev.attendance.checkedInCount === 'number') {
        totalChecked += ev.attendance.checkedInCount;
        hasChecked = true;
      }
      if (typeof ev.attendance.checkInRatePct === 'number') {
        rateValues.push(ev.attendance.checkInRatePct);
      }
      if (Array.isArray(ev.speakers?.items)) {
        for (const s of ev.speakers.items) {
          if (s.name) speakerNames.add(s.name);
        }
      }
      totalCohosts += Number(ev.cohosting?.cohostCount) || 0;
      completenessSum += Number(ev.summary?.completenessScorePct) || 0;
    }

    const avgCheckIn =
      rateValues.length > 0
        ? Math.round((rateValues.reduce((a, b) => a + b, 0) / rateValues.length) * 10) / 10
        : null;
    const avgCompleteness =
      filteredEvents.length > 0 ? Math.round(completenessSum / filteredEvents.length) : 0;

    const useBaseline = selectedYear === null;
    const grid = createEl('div', { className: 'metrics-grid' });
    const cards = [
      ['Total Events', useBaseline ? report.metrics.totalEvents : filteredEvents.length],
      ['Total Registrations', useBaseline ? (report.metrics.totalRegistrations ?? 'N/A') : (hasReg ? totalReg : 'N/A')],
      ['Total Checked In', useBaseline ? (report.metrics.totalCheckedIn ?? 'N/A') : (hasChecked ? totalChecked : 'N/A')],
      [
        'Avg Check-in Rate',
        useBaseline
          ? (report.metrics.averageCheckInRatePct !== null ? `${report.metrics.averageCheckInRatePct}%` : 'N/A')
          : (avgCheckIn !== null ? `${avgCheckIn}%` : 'N/A'),
      ],
      ['Unique Speakers', useBaseline ? report.metrics.totalUniqueSpeakers : speakerNames.size],
      ['Co-host Collabs', useBaseline ? report.metrics.totalCohostCollaborations : totalCohosts],
      ['Avg Completeness', `${useBaseline ? report.metrics.averageCompletenessScorePct : avgCompleteness}%`],
    ];
    for (const [label, val] of cards) {
      const card = createEl('div', { className: 'metric-card' });
      card.appendChild(createEl('p', { className: 'metric-label', text: label }));
      card.appendChild(createEl('p', { className: 'metric-value', text: val }));
      grid.appendChild(card);
    }
    kpiMount.replaceChildren(grid);

    if (filteredEvents.length > 0) {
      tableMount.replaceChildren(
        createTable(
          ['Date', 'Event ID', 'Title', 'Format', 'Registered', 'Checked In', 'Co-hosts', 'Completeness', 'Action'],
          filteredEvents.map((ev) => {
            const inspectBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: 'Inspect Report',
              attrs: { type: 'button' },
            });
            inspectBtn.addEventListener('click', () => {
              openEventInReports(
                {
                  id: ev.event.id,
                  title: ev.event.title || '',
                  startDate: ev.event.startDate || '',
                },
                true,
              );
            });
            return [
              formatEventDate(ev.event.startDate),
              ev.event.id,
              ev.event.title,
              ev.event.format,
              ev.attendance.registeredCount,
              ev.attendance.checkedInCount,
              ev.cohosting.cohostCount,
              `${ev.summary.completenessScorePct}%`,
              inspectBtn,
            ];
          }),
          'Chapter rollup events table',
        ),
      );
    } else {
      tableMount.replaceChildren(createEl('p', { className: 'muted', text: 'No events found for the selected year.' }));
    }
  };

  nodes.push(kpiMount);
  nodes.push(
    createKeyValueTable(
      [
        ['Chapter', report.chapter.title || report.metadata.chapterRef || 'N/A'],
        ['Sources Used', report.metadata.sourcesUsed.join(', ')],
      ],
      'Chapter metadata table',
    ),
  );

  if (availableYears.length > 0) {
    const strip = createEl('div', {
      className: 'year-filter-strip',
      attrs: { role: 'group', 'aria-label': 'Filter loaded chapter events by year' },
    });
    strip.appendChild(createEl('span', { className: 'year-filter-label', text: 'Filter loaded events by year:' }));
    const yearButtons = [];
    const syncPressed = () => {
      for (const entry of yearButtons) {
        entry.btn.setAttribute('aria-pressed', entry.year === selectedYear ? 'true' : 'false');
      }
    };
    const makeYearBtn = (label, yearVal) => {
      const btn = createEl('button', {
        className: 'badge-pill',
        text: label,
        attrs: { type: 'button', 'aria-pressed': yearVal === selectedYear ? 'true' : 'false' },
      });
      btn.addEventListener('click', () => {
        selectedYear = yearVal;
        syncPressed();
        renderFiltered();
      });
      yearButtons.push({ btn, year: yearVal });
      strip.appendChild(btn);
    };
    makeYearBtn(`All Years (${report.events.length})`, null);
    for (const yr of availableYears) {
      const count = report.events.filter((ev) => extractEventYear(ev.event.startDate) === yr).length;
      makeYearBtn(`${yr} (${count})`, yr);
    }
    nodes.push(strip);
  }

  nodes.push(tableMount);
  renderFiltered();

  if (report.metadata.warnings.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: 'Warnings:' }));
    const ul = createEl('ul');
    for (const w of report.metadata.warnings) {
      ul.appendChild(createEl('li', { text: w }));
    }
    warnBox.appendChild(ul);
    nodes.push(warnBox);
  }

  return nodes;
}

const SAFE_HTML_REPORT_TAGS = new Set([
  'H1',
  'H2',
  'H3',
  'H4',
  'P',
  'UL',
  'OL',
  'LI',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'DIV',
  'SECTION',
  'ARTICLE',
  'DETAILS',
  'SUMMARY',
  'SPAN',
  'STRONG',
  'EM',
  'CODE',
  'A',
]);

const SAFE_SVG_REPORT_TAGS = new Set([
  'SVG',
  'RECT',
  'LINE',
  'POLYLINE',
  'PATH',
  'CIRCLE',
  'TEXT',
  'G',
]);

const SAFE_SVG_ATTRS = new Set([
  'viewBox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'text-anchor',
  'font-size',
  'opacity',
  'role',
  'aria-label',
  'class',
]);

const SAFE_SVG_CLASSES = new Set([
  'svg-track',
  'svg-gridline',
  'svg-axis-label',
  'svg-series-cap',
  'svg-series-cap-label',
  'svg-series-history',
  'svg-series-history-dot',
  'svg-series-conservative',
  'svg-series-expected',
  'svg-series-optimistic',
  'svg-series-sim',
  'svg-fill-info',
  'svg-fill-ok',
  'svg-fill-warn',
  'svg-fill-err',
  'svg-fill-muted',
]);

const SAFE_HTML_REPORT_CLASSES = new Set([
  'meta',
  'warnings',
  'kpi-grid',
  'kpi-card',
  'kpi-label',
  'kpi-value',
  'kpi-sub',
  'chart-box',
  'playbook-grid',
  'playbook-card',
  'priority-critical',
  'priority-high',
  'priority-medium',
  'priority-info',
  'badge-pill',
]);

function cloneSafeReportNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return document.createTextNode(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const tagName = node.tagName.toUpperCase();

  if (SAFE_SVG_REPORT_TAGS.has(tagName)) {
    const svgOut = document.createElementNS(SVG_NS, tagName === 'SVG' ? 'svg' : tagName.toLowerCase());
    for (const attr of node.attributes) {
      if (attr.name === 'class') {
        const safeCls = attr.value
          .split(/\s+/)
          .filter((c) => SAFE_SVG_CLASSES.has(c));
        if (safeCls.length > 0) {
          svgOut.setAttribute('class', safeCls.join(' '));
        }
      } else if (SAFE_SVG_ATTRS.has(attr.name)) {
        svgOut.setAttribute(attr.name, attr.value);
      }
    }
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (tagName === 'TEXT') {
          svgOut.appendChild(document.createTextNode(child.textContent || ''));
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const safeSvgChild = cloneSafeReportNode(child);
        if (
          safeSvgChild &&
          safeSvgChild.nodeType === Node.ELEMENT_NODE &&
          SAFE_SVG_REPORT_TAGS.has(safeSvgChild.tagName.toUpperCase())
        ) {
          svgOut.appendChild(safeSvgChild);
        }
      }
    }
    return svgOut;
  }

  if (!SAFE_HTML_REPORT_TAGS.has(tagName)) {
    return null;
  }

  const outEl = document.createElement(tagName.toLowerCase());
  if (tagName === 'TH') {
    const scope = node.getAttribute('scope');
    if (scope === 'col' || scope === 'row') {
      outEl.setAttribute('scope', scope);
    }
  }
  if (tagName === 'P' || tagName === 'DIV' || tagName === 'SPAN' || tagName === 'SECTION') {
    const cls = (node.getAttribute('class') || '')
      .split(/\s+/)
      .filter((c) => SAFE_HTML_REPORT_CLASSES.has(c));
    if (cls.length > 0) {
      outEl.className = cls.join(' ');
    }
  }
  if (tagName === 'A') {
    const safeHref = isSafeHttpUrl(node.getAttribute('href'));
    if (!safeHref) {
      const span = document.createElement('span');
      span.textContent = node.textContent || '';
      return span;
    }
    outEl.setAttribute('href', safeHref);
    outEl.setAttribute('target', '_blank');
    outEl.setAttribute('rel', 'noopener noreferrer');
  }

  for (const child of node.childNodes) {
    const safeChild = cloneSafeReportNode(child);
    if (safeChild) {
      outEl.appendChild(safeChild);
    }
  }

  if (tagName === 'TABLE') {
    const wrap = createEl('div', {
      className: 'table-wrap',
      attrs: {
        tabindex: '0',
        role: 'region',
        'aria-label': 'Scrollable report table',
      },
    });
    wrap.appendChild(outEl);
    return wrap;
  }
  return outEl;
}

function renderSafeHtmlReport(htmlText, reportUrl) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');

  const toolbar = createEl('div', { className: 'html-report-toolbar' });
  toolbar.appendChild(
    createEl('span', { className: 'muted', text: 'Rendered HTML report preview' }),
  );
  if (typeof reportUrl === 'string' && reportUrl.startsWith('/api/reports/')) {
    toolbar.appendChild(
      createEl('a', {
        className: 'btn btn-secondary btn-small',
        text: 'Open in New Tab',
        attrs: {
          href: reportUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
    );
  }

  const preview = createEl('div', { className: 'html-report-preview' });
  for (const child of doc.body.childNodes) {
    const safeChild = cloneSafeReportNode(child);
    if (safeChild) {
      preview.appendChild(safeChild);
    }
  }

  return [toolbar, preview];
}

const formReports = document.getElementById('form-reports');
formReports.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = event.submitter || formReports.querySelector('button[type="submit"]');
  await withBusyAction(submitBtn, async () => {
    clearBanners();
    try {
      const { url, scope, format, target } = buildReportUrl(false);
      if (scope === 'chapter') {
        setSessionChapter({ input: target });
      }
      const res = await fetch(url);
      const text = await res.text();
      if (!res.ok) {
        let msg = `Report request failed with HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text);
          if (parsed && parsed.error && parsed.error.message) {
            msg = `[${parsed.error.code || res.status}] ${parsed.error.message}`;
          }
        } catch {
          // Keep HTTP fallback message
        }
        throw new Error(msg);
      }

      if (format === 'json') {
        const parsed = JSON.parse(text);
        if (scope === 'chapter' && parsed.chapter) {
          setSessionChapter({
            id: parsed.chapter.id || '',
            slug: parsed.chapter.slug || '',
            title: parsed.chapter.title || '',
            input: target,
          });
        } else if (scope === 'event' && parsed.event) {
          setSessionEvent({
            id: parsed.event.id,
            title: parsed.event.title || '',
            startDate: parsed.event.startDate || '',
          });
          if (
            parsed.chapter &&
            (!sessionChapter ||
              sameChapterRef(sessionChapter, {
                id: parsed.chapter.id,
                slug: parsed.chapter.slug,
                input: parsed.chapter.slug || parsed.chapter.id,
              }))
          ) {
            setSessionChapter({
              id: parsed.chapter.id || '',
              slug: parsed.chapter.slug || '',
              title: parsed.chapter.title || '',
              input: parsed.chapter.slug || parsed.chapter.id || '',
            });
          }
        }
        const rendered =
          scope === 'chapter'
            ? [
                ...renderJsonChapterReport(parsed),
                createEl('h3', { text: 'Raw JSON Payload' }),
                createEl('pre', { className: 'code-block', text }),
              ]
            : renderJsonEventReport(parsed, text);
        reportOutput.replaceChildren(...rendered);
      } else if (format === 'html') {
        reportOutput.replaceChildren(...renderSafeHtmlReport(text, url));
      } else {
        reportOutput.replaceChildren(createEl('pre', { className: 'code-block', text }));
      }
      showStatus(`Generated ${scope} report (${format}).`);
    } catch (err) {
      showError(err.message);
    }
  });
});

const btnDownloadReport = document.getElementById('btn-download-report');
btnDownloadReport.addEventListener('click', async () => {
  await withBusyAction(btnDownloadReport, async () => {
    clearBanners();
    try {
      const { url, format } = buildReportUrl(true);
      const res = await fetch(url);
      if (!res.ok) {
        const text = await res.text();
        let msg = `Report download failed with HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text);
          if (parsed && parsed.error && parsed.error.message) {
            msg = `[${parsed.error.code || res.status}] ${parsed.error.message}`;
          }
        } catch {
          // Keep HTTP fallback message
        }
        throw new Error(msg);
      }
      const disposition = res.headers.get('content-disposition') || '';
      const fnMatch = /filename="([^"]+)"/i.exec(disposition);
      const extMap = { json: 'json', markdown: 'md', csv: 'csv', html: 'html' };
      const filename = fnMatch ? fnMatch[1] : `bevy-report.${extMap[format] || 'txt'}`;
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = createEl('a', {
        attrs: {
          href: objectUrl,
          download: filename,
          hidden: '',
        },
      });
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 1000);
      showStatus(`Downloaded report export "${filename}".`);
    } catch (err) {
      showError(err.message);
    }
  });
});

// Accessible aria-invalid <-> :user-invalid sync (Modern Web Guidance)
(() => {
  const supportsUserInvalid =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('selector(:user-invalid)');
  const dirtyControls = new WeakSet();
  const flaggedControls = new WeakSet();

  const syncAriaInvalid = (el) => {
    if (!el || typeof el.matches !== 'function' || !el.matches('input, select, textarea')) {
      return;
    }
    const invalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : dirtyControls.has(el) && !el.validity.valid;
    if (!supportsUserInvalid) {
      el.classList.toggle('user-invalid-fallback', invalid);
    }
    if (invalid) {
      el.setAttribute('aria-invalid', 'true');
      flaggedControls.add(el);
    } else if (flaggedControls.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      flaggedControls.delete(el);
    }
  };

  document.querySelectorAll('input, select, textarea').forEach((el) => {
    if (!el.hasAttribute('aria-invalid')) {
      el.setAttribute('aria-invalid', 'false');
    }
  });

  document.addEventListener(
    'blur',
    (e) => {
      if (e.target && typeof e.target.matches === 'function' && e.target.matches('input, select, textarea')) {
        dirtyControls.add(e.target);
        syncAriaInvalid(e.target);
      }
    },
    true,
  );
  document.addEventListener('input', (e) => {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('aria-invalid')) {
      if (e.target.getAttribute('aria-invalid') === 'true' && e.target.validity && e.target.validity.valid) {
        flaggedControls.add(e.target);
      }
      syncAriaInvalid(e.target);
    }
  });
  document.addEventListener(
    'change',
    (e) => {
      if (e.target && typeof e.target.matches === 'function' && e.target.matches('input, select, textarea')) {
        dirtyControls.add(e.target);
        syncAriaInvalid(e.target);
      }
    },
    true,
  );
  document.addEventListener(
    'invalid',
    (e) => {
      if (e.target) {
        dirtyControls.add(e.target);
        syncAriaInvalid(e.target);
      }
    },
    true,
  );
  document.addEventListener(
    'reset',
    (e) => {
      const elements = e.target && e.target.elements ? Array.from(e.target.elements) : [];
      setTimeout(() => {
        for (const el of elements) {
          dirtyControls.delete(el);
          el.classList.remove('user-invalid-fallback');
          syncAriaInvalid(el);
        }
      });
    },
    true,
  );
})();

// Initialize on load
void refreshHealthAndConfig();
