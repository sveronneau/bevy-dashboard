import {
  createBadgePill,
  createEl,
  createKeyValueTable,
  createKpiCard,
  createSafeLink,
  createSvgEl,
  createTable,
  fetchJsonApi,
  fmtCurrency,
  formatEventDate,
  isLoopbackPageHost,
  isSafeHttpUrl,
  isValidIsoTimestamp,
  postJsonApi,
  wireDialogBackdropClose,
  withBusyAction,
} from './modules/dom.js';
import {
  DEFAULT_LANG,
  applyStaticTranslations,
  normalizeLang,
  translate,
} from './modules/i18n.js';
import {
  DESTRUCTIVE_TOOL_PREFIX_RE,
  WRITE_TOOL_PREFIX_RE,
  classifyToolAccess,
} from './modules/mcp-catalog.js';
import {
  renderSafeHtmlReport,
} from './modules/svg-charts.js';
import {
  configureReportViews,
  renderJsonChapterReport,
  renderJsonEventReport,
} from './modules/report-views.js';
import { initAccessibleValidation } from './modules/validation.js';

const statusBanner = document.getElementById('status-banner');
const errorBanner = document.getElementById('error-banner');
const badgeCommunity = document.getElementById('badge-community');
const badgeChapter = document.getElementById('badge-chapter');
const badgeAuth = document.getElementById('badge-auth');
const btnThemeToggle = document.getElementById('btn-theme-toggle');
const themeToggleLabel = document.getElementById('theme-toggle-label');
const btnLangEn = document.getElementById('btn-lang-en');
const btnLangFr = document.getElementById('btn-lang-fr');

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
const gateCommunityUrl = document.getElementById('gate-community-url');
const gateOauthClientId = document.getElementById('gate-oauth-client-id');
const gateOrganizerSession = document.getElementById('gate-organizer-session');
const gateChapterError = document.getElementById('gate-chapter-error');
const formGateChapter = document.getElementById('form-gate-chapter');
const gateChapterInput = document.getElementById('gate-chapter-input');
const btnGateChapterSearch = document.getElementById('btn-gate-chapter-search');
const btnGateChapterSkip = document.getElementById('btn-gate-chapter-skip');
const btnGateLogout = document.getElementById('btn-gate-logout');
const gateChapterResults = document.getElementById('gate-chapter-results');

const DEFAULT_BEVY_COMMUNITY_URL = 'https://gdg.community.dev';
const SESSION_HERO_COMPACT_KEY = 'bevy_manager_hero_compact';
const SESSION_GATE_SKIP_KEY = 'bevy_manager_gate_skip_public';
const SESSION_GATE_SKIP_CHAPTER_KEY = 'bevy_manager_gate_skip_chapter';
const PREF_THEME_KEY = 'bevy_manager_theme';
const PREF_LANG_KEY = 'bevy_manager_lang';
const prefersReducedMotion =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let currentTheme = 'dark';
let currentLang = DEFAULT_LANG;
let latestHealth = null;
let inFlightChapterResolution = null;
let coldStartInitialized = false;
let pendingOAuthRefreshAt = 0;
let reportInstanceSeq = 0;
let gateChaptersLoadedFor = null;
let userToggledIncludeMcp = false;
let statusDismissTimer = null;

function readLocalPref(key, fallback) {
  try {
    const val = window.localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function writeLocalPref(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage access errors
  }
}

function t(key, vars = null) {
  return translate(key, currentLang, vars);
}

function syncThemeUi() {
  document.documentElement.dataset.theme = currentTheme;
  if (btnThemeToggle) {
    const isLight = currentTheme === 'light';
    btnThemeToggle.setAttribute('aria-pressed', isLight ? 'true' : 'false');
    btnThemeToggle.setAttribute('aria-label', t(isLight ? 'theme.aria.toDark' : 'theme.aria.toLight'));
  }
  if (themeToggleLabel) {
    themeToggleLabel.textContent = t(currentTheme === 'light' ? 'theme.toDark' : 'theme.toLight');
  }
}

function setTheme(nextTheme, { persist = true } = {}) {
  currentTheme = nextTheme === 'light' ? 'light' : 'dark';
  if (persist) {
    writeLocalPref(PREF_THEME_KEY, currentTheme);
  }
  syncThemeUi();
}

function applyLanguageUi() {
  applyStaticTranslations(currentLang, document);
  if (btnLangEn) {
    btnLangEn.setAttribute('aria-pressed', currentLang === 'en' ? 'true' : 'false');
  }
  if (btnLangFr) {
    btnLangFr.setAttribute('aria-pressed', currentLang === 'fr' ? 'true' : 'false');
  }
  syncThemeUi();
  const activeTab = tabButtons.find((tab) => tab.getAttribute('aria-selected') === 'true');
  syncHeroCompactState(activeTab ? activeTab.id : 'tab-public');
  updateChapterBadge();
  if (latestHealth) {
    renderAuthStatusSummary(latestHealth);
    badgeCommunity.textContent = latestHealth.configured
      ? t('header.badge.community.set', { url: latestHealth.communityUrl })
      : t('header.badge.community.unset');
    badgeAuth.textContent = latestHealth.authenticated
      ? t('header.badge.auth.ok')
      : t('header.badge.auth.out');
    if (cfgSessionHint) {
      cfgSessionHint.textContent = t(
        latestHealth.hasOrganizerSession ? 'auth.cfg.sessionHint.active' : 'auth.cfg.sessionHint.empty',
      );
    }
    if (gateCommunityNote) {
      const activeUrl = latestHealth.communityUrl || DEFAULT_BEVY_COMMUNITY_URL;
      gateCommunityNote.replaceChildren(
        document.createTextNode(t('gate.auth.targetCommunity')),
        createEl('strong', { text: activeUrl }),
      );
    }
  }
  if (publicChaptersOutput && publicChaptersOutput.querySelector('[data-starter=chapters]')) {
    publicChaptersOutput.replaceChildren();
    renderColdStartStarters();
  }
  if (publicEventsOutput && publicEventsOutput.querySelector('[data-starter=events]')) {
    publicEventsOutput.replaceChildren();
    renderColdStartStarters();
  }
  if (typeof syncReportScopeUi === 'function' && typeof reportScopeSelect !== 'undefined' && reportScopeSelect) {
    syncReportScopeUi();
  }
}

function setLanguage(nextLang, { persist = true } = {}) {
  currentLang = normalizeLang(nextLang);
  if (persist) {
    writeLocalPref(PREF_LANG_KEY, currentLang);
  }
  applyLanguageUi();
}

if (btnThemeToggle) {
  btnThemeToggle.addEventListener('click', () => {
    setTheme(currentTheme === 'dark' ? 'light' : 'dark');
  });
}
if (btnLangEn) {
  btnLangEn.addEventListener('click', () => setLanguage('en'));
}
if (btnLangFr) {
  btnLangFr.addEventListener('click', () => setLanguage('fr'));
}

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

function readGateSkipChapter() {
  try {
    return window.sessionStorage.getItem(SESSION_GATE_SKIP_CHAPTER_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeGateSkipChapter(skip) {
  try {
    if (skip) {
      window.sessionStorage.setItem(SESSION_GATE_SKIP_CHAPTER_KEY, 'true');
    } else {
      window.sessionStorage.removeItem(SESSION_GATE_SKIP_CHAPTER_KEY);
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
                text: t('ui.select'),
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
                showStatus(t('toast.welcomeChapterId', { label: ch.title || ch.id, id: ch.id }));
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
          createEl('p', { className: 'muted', text: t('ui.noMatchingChapters') }),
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
  const skippedChapter = readGateSkipChapter();

  if (gateCommunityNote) {
    const activeUrl = latestHealth.communityUrl || DEFAULT_BEVY_COMMUNITY_URL;
    gateCommunityNote.replaceChildren(
      document.createTextNode(t('gate.auth.targetCommunity')),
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
  if (isAuthenticated && !hasChapter && !skippedChapter) {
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

function clearBanners() {
  if (statusDismissTimer) {
    clearTimeout(statusDismissTimer);
    statusDismissTimer = null;
  }
  statusBanner.hidden = true;
  statusBanner.replaceChildren();
  errorBanner.hidden = true;
  errorBanner.replaceChildren();
}

function renderBannerContent(bannerEl, message) {
  const textSpan = createEl('span', { className: 'banner-text', text: message });
  const dismissBtn = createEl('button', {
    className: 'btn btn-secondary btn-small banner-dismiss',
    text: t('toast.bannerDismiss'),
    attrs: {
      type: 'button',
      'aria-label': t('toast.bannerDismissAria'),
    },
  });
  dismissBtn.addEventListener('click', clearBanners);
  bannerEl.replaceChildren(textSpan, dismissBtn);
}

let statusDismissDelayMs = 4500;
function scheduleStatusDismiss() {
  if (statusDismissTimer) {
    clearTimeout(statusDismissTimer);
    statusDismissTimer = null;
  }
  statusDismissTimer = setTimeout(() => {
    statusBanner.hidden = true;
    statusBanner.replaceChildren();
    statusDismissTimer = null;
  }, statusDismissDelayMs);
}

function pauseStatusDismiss() {
  if (statusDismissTimer) {
    clearTimeout(statusDismissTimer);
    statusDismissTimer = null;
  }
}

function showStatus(message) {
  pauseStatusDismiss();
  errorBanner.hidden = true;
  errorBanner.replaceChildren();
  renderBannerContent(statusBanner, message);
  statusBanner.hidden = false;
  statusDismissDelayMs = typeof message === 'string' && message.length > 70 ? 7000 : 4500;
  scheduleStatusDismiss();
}

if (statusBanner) {
  statusBanner.addEventListener('pointerenter', pauseStatusDismiss);
  statusBanner.addEventListener('focusin', pauseStatusDismiss);
  statusBanner.addEventListener('pointerleave', () => {
    if (!statusBanner.hidden) scheduleStatusDismiss();
  });
  statusBanner.addEventListener('focusout', (e) => {
    if (!statusBanner.hidden && !statusBanner.contains(e.relatedTarget)) {
      scheduleStatusDismiss();
    }
  });
}

function showError(message) {
  pauseStatusDismiss();
  statusBanner.hidden = true;
  statusBanner.replaceChildren();
  renderBannerContent(errorBanner, message);
  errorBanner.hidden = false;
}

window.addEventListener('unhandledrejection', (event) => {
  const msg = event.reason instanceof Error ? event.reason.message : String(event.reason || 'Unexpected error');
  showError(msg);
});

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
    btnHeroToggle.textContent = t(effectiveCompact ? 'hero.btn.expand' : 'hero.btn.compact');
    btnHeroToggle.setAttribute('aria-expanded', effectiveCompact ? 'false' : 'true');
  }
  const heroBtnReports = document.getElementById('hero-btn-reports');
  if (heroBtnReports) {
    heroBtnReports.hidden = activeTabId === 'tab-reports';
  }
}

if (btnHeroToggle) {
  btnHeroToggle.addEventListener('click', () => {
    const isCurrentlyCompact = heroBanner ? heroBanner.classList.contains('hero-compact') : readHeroCompactPref();
    writeHeroCompactPref(!isCurrentlyCompact);
    const activeTab = tabButtons.find((tab) => tab.getAttribute('aria-selected') === 'true');
    if (heroBanner) {
      const nextCompact = !isCurrentlyCompact;
      heroBanner.classList.toggle('hero-compact', nextCompact);
      btnHeroToggle.textContent = t(nextCompact ? 'hero.btn.expand' : 'hero.btn.compact');
      btnHeroToggle.setAttribute('aria-expanded', nextCompact ? 'false' : 'true');
      const heroBtnReports = document.getElementById('hero-btn-reports');
      if (heroBtnReports && activeTab) {
        heroBtnReports.hidden = activeTab.id === 'tab-reports';
      }
    }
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
    badgeChapter.textContent = t('header.badge.chapter.set', { label: labelName, idSuffix });
    badgeChapter.className = 'badge badge-button badge-chapter-active';
  } else {
    badgeChapter.textContent = t('header.badge.chapter.unset');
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

function renderAuthStatusSummary(health) {
  if (!authStatusSummary || !health) return;
  const grantedScopesList = Array.isArray(health.grantedScopes) ? health.grantedScopes : [];
  authStatusSummary.replaceChildren(
    createKeyValueTable(
      [
        [t('auth.status.configured'), health.configured ? t('auth.status.yes') : t('auth.status.no')],
        [t('auth.status.communityUrl'), createSafeLink(health.communityUrl, health.communityUrl || t('auth.status.notConfigured'))],
        [t('auth.status.mcpEndpoint'), health.mcpEndpoint || 'Auto-discovered on login'],
        [t('auth.status.authenticated'), health.authenticated ? t('auth.status.yes') : t('auth.status.no')],
        [t('auth.status.scopes'), grantedScopesList.length > 0 ? grantedScopesList.join(', ') : health.authenticated ? t('auth.status.serverDefault') : t('auth.status.none')],
        [t('auth.status.orgSession'), health.hasOrganizerSession ? t('auth.status.activeRam') : t('auth.status.notConfigured')],
        [t('auth.status.redirectUri'), health.redirectUri || 'N/A'],
      ],
      'Authentication status table',
    ),
  );
}
function renderHealthAndConfig(health, cfg) {
  latestHealth = health;
  badgeCommunity.textContent = health.configured
    ? t('header.badge.community.set', { url: health.communityUrl })
    : t('header.badge.community.unset');
  badgeCommunity.className = `badge badge-button badge-compact-hide ${health.configured ? 'badge-ok' : 'badge-warn'}`;

  badgeAuth.textContent = health.authenticated
    ? t('header.badge.auth.ok')
    : t('header.badge.auth.out');
  badgeAuth.className = `badge ${health.authenticated ? 'badge-ok' : 'badge-warn'}`;

  if (mcpAuthCallout) {
    mcpAuthCallout.hidden = Boolean(health.authenticated);
  }
  const includeMcpEl = document.getElementById('report-include-mcp');
  if (includeMcpEl && !userToggledIncludeMcp) {
    includeMcpEl.checked = Boolean(health.authenticated);
  }
  if (cfgSessionHint) {
    cfgSessionHint.textContent = t(
      health.hasOrganizerSession ? 'auth.cfg.sessionHint.active' : 'auth.cfg.sessionHint.empty',
    );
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

  renderAuthStatusSummary(health);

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
            createEl('span', { className: 'banner-text', text: t('ui.popupBlocked') }),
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
        showStatus(t('toast.oauthSignedIn'));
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

if (btnGateChapterSkip) {
  btnGateChapterSkip.addEventListener('click', () => {
    writeGateSkipChapter(true);
    syncOnboardingGate();
    showStatus(t('toast.skippedChapter'));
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
      showStatus(t('toast.publicMode'));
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
      showStatus(t('toast.welcomeChapter', { label }));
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
    const confirmed = await confirmAction({
      title: t('confirm.logout.title'),
      message: t('confirm.logout.msg'),
      confirmLabel: t('confirm.logout.btn'),
      destructive: true,
    });
    if (!confirmed) return;
    await withBusyAction(btnGateLogout, async () => {
      try {
        await postJsonApi('/api/auth/logout', {});
        pendingOAuthRefreshAt = 0;
        writeGateSkipPublic(false);
        writeGateSkipChapter(false);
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

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if ((onboardingGate && !onboardingGate.hidden) || document.querySelector('dialog[open]')) {
      return;
    }
    e.preventDefault();
    if (badgeChapter && typeof badgeChapter.click === 'function') {
      badgeChapter.click();
    }
  }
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
    showStatus(t('toast.clearedChapter'));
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
      showStatus(t('toast.clearedChapter'));
      return;
    }
    const submitBtn = event.submitter || formChapterPicker.querySelector('button[type="submit"]');
    await withBusyAction(submitBtn, async () => {
      setSessionChapter({ input: val }, { force: true });
      await resolveSessionChapterMetadata(val);
      chapterPickerDialog.close();
      const label = sessionChapter && (sessionChapter.title || sessionChapter.slug || sessionChapter.id) || val;
      showStatus(t('toast.setChapter', { label }));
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
          chapterPickerResults.replaceChildren(createEl('p', { className: 'muted', text: t('ui.noChaptersFound') }));
          return;
        }
        chapterPickerResults.replaceChildren(
          createTable(
            ['ID', 'Chapter', 'Location', 'Action'],
            results.map((ch) => {
              const selectBtn = createEl('button', {
                className: 'btn btn-primary btn-small',
                text: t('ui.select'),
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
                showStatus(t('toast.setChapterId', { label: ch.title || ch.id, id: ch.id }));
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
        showStatus(t('toast.clearedCookie'));
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

btnCfgReset.addEventListener('click', async () => {
  const confirmed = await confirmAction({
    title: t('confirm.reset.title'),
    message: t('confirm.reset.msg'),
    confirmLabel: t('confirm.reset.btn'),
    destructive: true,
  });
  if (!confirmed) return;
  await withBusyAction(btnCfgReset, async () => {
    clearBanners();
    try {
      const result = await postJsonApi('/api/config/reset', {});
      if (cfgOrganizerSession) {
        cfgOrganizerSession.value = '';
      }
      writeGateSkipChapter(false);
      setSessionChapter(null, { force: true });
      setSessionEvent(null);
      renderHealthAndConfig(result.health, result.config);
      showStatus(t('toast.resetDone'));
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
    showStatus(t('toast.statusRefreshed'));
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
      showStatus(t('toast.oauthOpening'));
      const popup = window.open(safeAuthUrl, '_blank', 'noopener,noreferrer');
      if (!popup) {
        const link = createSafeLink(safeAuthUrl, 'Complete OAuth Sign-In');
        authStatusSummary.appendChild(
          createEl('p', { text: t('ui.oauthTabFallback') }),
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
  const confirmed = await confirmAction({
    title: t('confirm.logout.title'),
    message: t('confirm.logout.msg'),
    confirmLabel: t('confirm.logout.btn'),
    destructive: true,
  });
  if (!confirmed) return;
  await withBusyAction(btnAuthLogout, async () => {
    clearBanners();
    try {
      await postJsonApi('/api/auth/logout', {});
      pendingOAuthRefreshAt = 0;
      writeGateSkipPublic(false);
      writeGateSkipChapter(false);
      gateChaptersLoadedFor = null;
      await refreshHealthAndConfig();
      showStatus(t('toast.signedOut'));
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
    publicChaptersOutput.replaceChildren(
      createEl('p', {
        className: 'muted',
        text: t('ui.starterChapters', { url: latestHealth.communityUrl }),
        attrs: { 'data-starter': 'chapters' },
      }),
    );
  }
  if (publicEventsOutput && publicEventsOutput.childNodes.length === 0) {
    const chapterVal = getPublicChapterValue(sessionChapter);
    if (chapterVal) {
      void loadPublicEvents({ chapter: chapterVal, triggerEl: null });
    } else {
      const box = createEl('div', { className: 'starter-box', attrs: { 'data-starter': 'events' } });
      box.appendChild(createEl('p', { className: 'muted', text: t('ui.starterEvents') }));
      const btn = createEl('button', {
        className: 'btn btn-secondary btn-small',
        text: t('ui.loadRecentEvents'),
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
    text: t('ui.openInReports'),
    attrs: { type: 'button' },
  });
  openReportBtn.addEventListener('click', () => {
    openEventInReports({ id: ev.id, title: ev.title || '', startDate: ev.startDate || '' }, false);
    showStatus(t('toast.loadedEventReport', { label: ev.title || ev.id, id: ev.id }));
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
    nodes.push(createEl('h3', { text: t('ui.chapter') }));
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

  nodes.push(createEl('h3', { text: t('ui.speakersCount', { count: snapshot.speakers.length }) }));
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
    nodes.push(createEl('p', { className: 'muted', text: t('ui.noPublicSpeakers') }));
  }

  nodes.push(createEl('h3', { text: t('ui.agendaCount', { count: snapshot.agenda.length }) }));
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
    nodes.push(createEl('p', { className: 'muted', text: t('ui.noPublicAgenda') }));
  }

  nodes.push(createEl('h3', { text: t('ui.cohostedCount', { count: snapshot.cohostedEvents.length }) }));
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
    nodes.push(createEl('p', { className: 'muted', text: t('ui.noCohostedChapters') }));
  }

  if (Array.isArray(snapshot.warnings) && snapshot.warnings.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: t('ui.warnings') }));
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
        publicChaptersOutput.replaceChildren(createEl('p', { className: 'muted', text: t('ui.noChaptersFound') }));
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
              showStatus(t('toast.setChapter', { label: ch.title || ch.id }));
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
      showStatus(t('toast.loadedPublicChapters', { count: data.results.length }));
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
        publicEventsOutput.replaceChildren(createEl('p', { className: 'muted', text: t('ui.noPublicEvents') }));
        return;
      }

      const allRows = data.results;
      const PAGE_SIZE = 20;
      let currentPage = 1;
      let showAll = false;

      const renderPublicEventsPage = () => {
        const total = allRows.length;
        const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
        if (currentPage > totalPages) currentPage = totalPages;
        const startIdx = showAll ? 0 : (currentPage - 1) * PAGE_SIZE;
        const pageRows = showAll ? allRows : allRows.slice(startIdx, startIdx + PAGE_SIZE);

        const tableEl = createTable(
          ['ID', 'Title', 'Status', 'Starts', 'Link', 'Actions'],
          pageRows.map((ev) => {
            const actionsWrap = createEl('div', { className: 'action-group' });
            const inspectBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: t('events.snapshot'),
              attrs: { type: 'button', 'aria-label': `${t('events.snapshot')}: ${ev.title || ev.id}` },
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
              text: t('events.report'),
              attrs: { type: 'button', 'aria-label': `${t('events.report')}: ${ev.title || ev.id}` },
            });
            reportBtn.addEventListener('click', () => {
              openEventInReports({ id: ev.id, title: ev.title || '', startDate: ev.startDate || '' }, false);
              showStatus(t('toast.loadedEventReport', { label: ev.title || ev.id, id: ev.id }));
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
        );
        tableEl.classList.add('table-scroll-cap');

        const nodes = [tableEl];
        if (total > PAGE_SIZE) {
          const bar = createEl('div', { className: 'finder-pagination' });
          const shownEnd = Math.min(total, startIdx + pageRows.length);
          bar.appendChild(
            createEl('span', {
              className: 'muted',
              text: showAll
                ? t('events.showingAll', { total })
                : t('events.showingPage', { start: startIdx + 1, end: shownEnd, total, page: currentPage, pages: totalPages }),
            }),
          );
          const nav = createEl('div', { className: 'action-group' });
          if (!showAll) {
            const prevBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: t('events.prev'),
              attrs: { type: 'button', ...(currentPage <= 1 ? { disabled: '' } : {}) },
            });
            prevBtn.addEventListener('click', () => {
              if (currentPage > 1) {
                currentPage -= 1;
                renderPublicEventsPage();
              }
            });
            const nextBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: t('events.next'),
              attrs: { type: 'button', ...(currentPage >= totalPages ? { disabled: '' } : {}) },
            });
            nextBtn.addEventListener('click', () => {
              if (currentPage < totalPages) {
                currentPage += 1;
                renderPublicEventsPage();
              }
            });
            nav.appendChild(prevBtn);
            nav.appendChild(nextBtn);
          }
          const toggleAllBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: showAll ? t('events.paginate', { size: PAGE_SIZE }) : t('events.showAll', { total }),
            attrs: { type: 'button' },
          });
          toggleAllBtn.addEventListener('click', () => {
            showAll = !showAll;
            currentPage = 1;
            renderPublicEventsPage();
          });
          nav.appendChild(toggleAllBtn);
          bar.appendChild(nav);
          nodes.push(bar);
        }

        publicEventsOutput.replaceChildren(...nodes);
      };

      renderPublicEventsPage();
      if (triggerEl) {
        showStatus(t('toast.loadedPublicEvents', { count: data.results.length }));
      }
    } catch (err) {
      if (triggerEl) {
        showError(err.message);
      } else {
        publicEventsOutput.replaceChildren(createEl('p', { className: 'muted', text: t('ui.unableAutoLoad', { err: err.message }) }));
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
      showStatus(t('toast.loadedSnapshot', { id: snapshot.event.id }));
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
          createEl('p', { className: 'muted', text: t('ui.noCohostedForEvent', { eventId }) }),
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
      showStatus(t('toast.loadedCohosts', { count: data.results.length }));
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
    text: t('ui.quickCheckIn'),
    attrs: { type: 'button' },
  });
  checkInBtn.addEventListener('click', () => {
    document.getElementById('checkin-event-id').value = idStr;
    document.getElementById('checkin-event-id').focus();
    showStatus(t('toast.filledCheckIn', { id: idStr }));
  });
  const transcriptBtn = createEl('button', {
    className: 'btn btn-secondary btn-small',
    text: t('ui.quickTranscripts'),
    attrs: { type: 'button' },
  });
  transcriptBtn.addEventListener('click', () => {
    document.getElementById('transcript-event-id').value = idStr;
    document.getElementById('recordings-event-id').value = idStr;
    document.getElementById('transcript-event-id').focus();
    showStatus(t('toast.filledTranscripts', { id: idStr }));
  });
  const orgBtn = createEl('button', {
    className: 'btn btn-secondary btn-small',
    text: t('ui.quickOrgEdit'),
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
    showStatus(t('toast.filledOrgEdit', { id: idStr }));
  });
  const reportBtn = createEl('button', {
    className: 'btn btn-primary btn-small',
    text: t('ui.openReport'),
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
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noMatchingChapterEvents') }));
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
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noCommunityHits') }));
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
    const grid = createEl('div', { className: 'kpi-grid' });
    const countEntries = payload.counts
      ? [
          ['Total Awaiting', payload.counts.total ?? payload.pendingCount ?? items.length],
          ['Flagged', payload.counts.flagged ?? 0],
          ['Pending Approval', payload.counts.pending ?? 0],
          ['Deletion Requests', payload.counts.deletionRequests ?? 0],
        ]
      : [['Pending Items', payload.pendingCount ?? items.length]];
    for (const [label, value] of countEntries) {
      const card = createEl('div', { className: 'kpi-card' });
      card.appendChild(createEl('p', { className: 'kpi-label', text: label }));
      card.appendChild(createEl('p', { className: 'kpi-value', text: String(value) }));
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
                showStatus(t('toast.prefilledMod', { decision, id: itemId }));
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
    const grid = createEl('div', { className: 'kpi-grid' });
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
      const card = createEl('div', { className: 'kpi-card' });
      card.appendChild(createEl('p', { className: 'kpi-label', text: label }));
      card.appendChild(createEl('p', { className: 'kpi-value', text: String(val) }));
      grid.appendChild(card);
    }
    nodes.push(grid);
  } else if (workflowType === 'transcripts-list' && payload && Array.isArray(payload.transcripts)) {
    if (payload.transcripts.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noTranscripts') }));
    } else {
      nodes.push(
        createTable(
          ['Transcript ID', 'Title / Session', 'Duration', 'Action'],
          payload.transcripts.map((tr) => {
            const trId = tr.id ?? tr.transcriptId ?? '';
            const selBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: t('ui.selectId'),
              attrs: { type: 'button' },
            });
            selBtn.addEventListener('click', () => {
              document.getElementById('transcript-id').value = String(trId);
              document.getElementById('transcript-id').focus();
              showStatus(t('toast.selectedTranscript', { id: trId }));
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
      nodes.push(createEl('h4', { text: t('ui.keyTakeaways') }));
      const ul = createEl('ul');
      for (const item of payload.keyTakeaways) {
        ul.appendChild(createEl('li', { text: String(item) }));
      }
      nodes.push(ul);
    }
    if (Array.isArray(payload.actionItems) && payload.actionItems.length > 0) {
      nodes.push(createEl('h4', { text: t('ui.actionItems') }));
      const ul = createEl('ul');
      for (const item of payload.actionItems) {
        ul.appendChild(createEl('li', { text: String(item) }));
      }
      nodes.push(ul);
    }
  } else if (workflowType === 'my-chapters' && payload && Array.isArray(payload.chapters)) {
    if (payload.chapters.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noOrganizedChapters') }));
    } else {
      nodes.push(
        createTable(
          ['ID', 'Chapter', 'Role', 'Location', 'Action'],
          payload.chapters.map((ch) => {
            const setBtn = createEl('button', {
              className: 'btn btn-primary btn-small',
              text: t('ui.setActive'),
              attrs: { type: 'button' },
            });
            setBtn.addEventListener('click', () => {
              setSessionChapter(
                { id: String(ch.id), slug: ch.slug || '', title: ch.title || '', input: ch.slug || String(ch.id) },
                { force: true },
              );
              showStatus(t('toast.setChapter', { label: ch.title || ch.id }));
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
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noRecordings') }));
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
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noDashboards') }));
    } else {
      nodes.push(
        createTable(
          ['Slug / ID', 'Title', 'Summary', 'Action'],
          payload.dashboards.map((d) => {
            const ref = d.slug || d.id || '';
            const openBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: t('ui.selectDashboard'),
              attrs: { type: 'button' },
            });
            openBtn.addEventListener('click', () => {
              const inputEl = document.getElementById('analytics-dashboard-slug');
              if (inputEl) {
                inputEl.value = String(ref);
                inputEl.focus();
              }
              showStatus(t('toast.selectedDashboard', { ref }));
            });
            return [ref || 'N/A', d.title || '', d.summary || '', ref ? openBtn : 'N/A'];
          }),
          'Analytics dashboards table',
        ),
      );
    }
  } else if (workflowType === 'analytics-dashboard' && payload && Array.isArray(payload.rows)) {
    if (payload.rows.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: `${t('ui.noDashboardRows')}"${payload.dashboard}".` }));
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
    const grid = createEl('div', { className: 'kpi-grid' });
    for (const [label, value] of [
      ['Total Awaiting', payload.total ?? 0],
      ['Flagged Posts', payload.flagged ?? 0],
      ['Pending Approval', payload.pending ?? 0],
      ['Deletion Requests', payload.deletionRequests ?? 0],
    ]) {
      const card = createEl('div', { className: 'kpi-card' });
      card.appendChild(createEl('p', { className: 'kpi-label', text: label }));
      card.appendChild(createEl('p', { className: 'kpi-value', text: String(value) }));
      grid.appendChild(card);
    }
    nodes.push(grid);
  } else if (workflowType === 'organizer-tickets' && payload && Array.isArray(payload.tickets)) {
    if (payload.tickets.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noTickets') }));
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
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noDiscounts') }));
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
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noCohostCandidates') }));
    } else {
      nodes.push(
        createTable(
          ['ID', 'Chapter', 'Location', 'Action'],
          payload.chapters.map((ch) => {
            const addBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: t('ui.queueId'),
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
              showStatus(t('toast.queuedCohost', { id: nextId }));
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
  rawDetails.appendChild(createEl('summary', { text: t('ui.rawJsonPayload') }));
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
    showStatus(t('toast.filledNextWeek'));
  });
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

  const access = classifyToolAccess(tool, latestHealth?.grantedScopes);
  const metaNodes = [createEl('span', { className: access.badgeClass, text: access.label })];
  if (DESTRUCTIVE_TOOL_PREFIX_RE.test(tool.name)) {
    metaNodes.push(createEl('span', { className: 'badge badge-err', text: t('ui.confirmRequired') }));
  } else if (WRITE_TOOL_PREFIX_RE.test(tool.name)) {
    metaNodes.push(createEl('span', { className: 'badge badge-warn', text: t('ui.writeOp') }));
  } else {
    metaNodes.push(createEl('span', { className: 'badge badge-neutral', text: t('ui.readOnly') }));
  }
  mcpToolRunnerMeta.replaceChildren(...metaNodes);

  const schema = tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
  const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);
  const propEntries = Object.entries(properties);

  if (propEntries.length === 0) {
    mcpToolRunnerFields.replaceChildren(
      createEl('p', { className: 'muted', text: t('ui.toolNoFields') }),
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
          select.appendChild(createEl('option', { text: t('ui.omit'), attrs: { value: '' } }));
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
        showStatus(t('toast.ranTool', { name: toolName }));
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
    strip.appendChild(createEl('strong', { text: t('ui.grantedScopes') }));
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
          (tool) =>
            String(tool.name || '').toLowerCase().includes(needle) ||
            String(tool.description || '').toLowerCase().includes(needle),
        )
      : discoveredMcpTools;
    countLabel.textContent = `Showing ${filtered.length} of ${discoveredMcpTools.length} tools`;
    if (filtered.length === 0) {
      tableHost.replaceChildren(createEl('p', { className: 'muted', text: t('ui.noToolsMatch') }));
      return;
    }
    tableHost.replaceChildren(
      createTable(
        ['Tool Name', 'Description', 'Scope / Status', 'Action'],
        filtered.map((tool) => {
          const access = classifyToolAccess(tool, latestHealth?.grantedScopes);
          const runBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: t('ui.runTool'),
            attrs: { type: 'button' },
          });
          runBtn.addEventListener('click', () => openMcpToolRunner(tool));
          return [
            tool.name,
            tool.description || '',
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
        mcpToolsOutput.replaceChildren(createEl('p', { className: 'muted', text: t('ui.noMcpTools') }));
        return;
      }
      renderDiscoveredTools('');
      showStatus(t('toast.discoveredTools', { count: discoveredMcpTools.length }));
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
      showStatus(t('toast.draftedEvent', { title: result.title, status: result.status }));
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
      showStatus(t('toast.foundChapterEvents', { count: result.events ? result.events.length : 0 }));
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
      showStatus(t('toast.updatedCheckIn', { id: result.eventId }));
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
      showStatus(t('toast.loadedAttendance', { id: eventId }));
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
      const itemId = document.getElementById('mod-item-id').value.trim() || undefined;
      const decision = document.getElementById('mod-decision').value || undefined;
      if (itemId && (decision === 'reject' || decision === 'flag')) {
        const confirmed = await confirmAction({
          title: t('confirm.mod.title'),
          message: t('confirm.mod.msg', { decision, itemId }),
          confirmLabel: t('dialog.confirm'),
          destructive: decision === 'reject',
        });
        if (!confirmed) return;
      }
      const result = await postJsonApi('/api/mcp/workflows/moderation', {
        chapterId,
        status: document.getElementById('mod-status').value.trim() || undefined,
        itemId,
        decision,
        note: document.getElementById('mod-note').value.trim() || undefined,
      });
      showMcpResult('Moderation Queue Result', result, 'moderation');
      showStatus(t('toast.modQueue', { count: result.pendingCount }));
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
      showStatus(t('toast.chapterInfoDone', { title: result.title }));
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
      showStatus(t('toast.searchHits', { count: result.totalCount }));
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
      showStatus(t('toast.listedTranscripts', { id: eventId }));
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
      showStatus(t('toast.summarizedTranscript', { source: result.source }));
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
          title: t('confirm.updateEvent.title'),
          message: t('confirm.updateEvent.msg', { eventId }),
          confirmLabel: t('confirm.updateEvent.btn'),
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
        showStatus(t('toast.updatedEvent', { id: eventId }));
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
        showStatus(t('toast.loadedRecordings', { count: result.recordings ? result.recordings.length : 0 }));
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
        showStatus(t('toast.foundDashboards', { count: result.dashboards ? result.dashboards.length : 0 }));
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
          showStatus(t('toast.foundDashboards', { count: result.dashboards ? result.dashboards.length : 0 }));
        } else {
          showMcpResult(`Analytics Dashboard: ${dashboard}`, result, 'analytics-dashboard');
          showStatus(t('toast.loadedDashboardRows', { count: result.rows ? result.rows.length : 0, name: dashboard }));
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
        showStatus(t('toast.modTotals', { count: result.total ?? 0 }));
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
        showStatus(t('toast.foundMyChapters', { count: result.chapters ? result.chapters.length : 0 }));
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
        showStatus(t('toast.loadedTickets', { count: result.tickets ? result.tickets.length : 0 }));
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
        showStatus(t('toast.loadedDiscounts', { count: result.discounts ? result.discounts.length : 0 }));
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
        showStatus(t('toast.foundCohostCandidates', { count: result.chapters ? result.chapters.length : 0 }));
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
        title: t(allowsCohosting ? 'confirm.cohostToggle.enableTitle' : 'confirm.cohostToggle.disableTitle'),
        message: t('confirm.cohostToggle.msg', {
          action: allowsCohosting ? t('mcp.orgRest.btnEnableCohost') : t('mcp.orgRest.btnDisableCohost'),
          eventId,
        }),
        confirmLabel: t(allowsCohosting ? 'mcp.orgRest.btnEnableCohost' : 'mcp.orgRest.btnDisableCohost'),
        destructive: false,
      });
      if (!confirmed) return;
      const result = await postJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/cohosting`, {
        allowsCohosting,
      });
      showMcpResult(`Co-hosting Setting Updated (Event ${eventId})`, result, 'generic');
      showStatus(t(allowsCohosting ? 'toast.cohostingEnabled' : 'toast.cohostingDisabled', { id: eventId }));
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
          title: t('confirm.cohostAdd.title'),
          message: t('confirm.cohostAdd.msg', { ids: chapterIds.join(', '), eventId }),
          confirmLabel: t('confirm.cohostAdd.btn'),
          destructive: false,
        });
        if (!confirmed) return;
        const result = await postJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/cohosts`, { chapterIds });
        showMcpResult(`Added Co-hosts (Event ${eventId})`, result, 'generic');
        showStatus(t('toast.addedCohosts', { count: chapterIds.length, id: eventId }));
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
          title: t('confirm.cohostAddAll.title'),
          message: t('confirm.cohostAddAll.msg', { eventId }),
          confirmLabel: t('confirm.cohostAddAll.btn'),
          destructive: true,
        });
        if (!confirmed) return;
        const result = await postJsonApi(`/api/organizer/events/${encodeURIComponent(eventId)}/cohosts`, { addAll: true });
        showMcpResult(`Added All Chapters as Co-hosts (Event ${eventId})`, result, 'generic');
        showStatus(t('toast.addedAllCohosts', { id: eventId }));
      } catch (err) {
        showError(err.message);
      }
    });
  });
}

// Event & Chapter Reports
const reportOutput = document.getElementById('report-output');
const reportScopeSelect = document.getElementById('report-scope');
const reportIncludeMcpCheckbox = document.getElementById('report-include-mcp');
if (reportIncludeMcpCheckbox) {
  reportIncludeMcpCheckbox.addEventListener('change', () => {
    userToggledIncludeMcp = true;
  });
}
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
    showStatus(t('toast.clearedEvent'));
  });
}

function syncReportScopeUi() {
  const isChapter = reportScopeSelect.value === 'chapter';
  reportEventFinder.hidden = isChapter;

  if (isChapter) {
    reportTargetLabel.textContent = t('reports.target.chapter');
    reportTargetInput.placeholder = t('reports.target.chapter.ph');
    const cur = reportTargetInput.value.trim();
    const sessionChVal = getPublicChapterValue(sessionChapter);
    if (sessionChVal && (cur === '' || (sessionEvent && cur === sessionEvent.id))) {
      reportTargetInput.value = sessionChVal;
    }
  } else {
    reportTargetLabel.textContent = t('reports.target.event');
    reportTargetInput.placeholder = t('reports.target.event.ph');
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
          createEl('p', { className: 'muted', text: t('ui.noMatchingEvents') }),
        );
        showStatus(t('ui.noMatchingEvents'));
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
            text: t('ui.prevPage'),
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
            text: t('ui.nextPage'),
            attrs: { type: 'button' },
          });
          nextBtn.addEventListener('click', () => {
            void runReportEventSearch({ page: page + 1, allPages: false, triggerEl: nextBtn });
          });
          const allBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: t('ui.loadAllPages'),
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
      showStatus(t('toast.foundReportEvents', { count: events.length }));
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

// Report view renderers extracted to ./modules/report-views.js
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
                createEl('h3', { text: t('ui.rawJsonPayload') }),
                createEl('pre', { className: 'code-block', text }),
              ]
            : renderJsonEventReport(parsed, text);
        reportOutput.replaceChildren(...rendered);
      } else if (format === 'html') {
        reportOutput.replaceChildren(...renderSafeHtmlReport(text, url));
      } else {
        reportOutput.replaceChildren(createEl('pre', { className: 'code-block', text }));
      }
      showStatus(t('toast.generatedReport', { scope, format }));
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
      showStatus(t('toast.downloadedExport', { filename }));
    } catch (err) {
      showError(err.message);
    }
  });
});

// Configure extracted ES modules & accessible form validation
configureReportViews({
  lang: () => currentLang,
  t,
  onOpenEvent: openEventInReports,
  onStatus: showStatus,
});
initAccessibleValidation(document);

// Initialize saved theme (dark default) and language (English default) before fetching health
setTheme(readLocalPref(PREF_THEME_KEY, 'dark'), { persist: false });
setLanguage(readLocalPref(PREF_LANG_KEY, DEFAULT_LANG), { persist: false });

// Initialize on load
void refreshHealthAndConfig();

// Close open .info-tip popovers on outside click or Escape
document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  for (const tip of document.querySelectorAll('details.info-tip[open]')) {
    if (!target || !tip.contains(target)) {
      tip.open = false;
    }
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  for (const tip of document.querySelectorAll('details.info-tip[open]')) {
    tip.open = false;
    tip.querySelector('summary')?.focus();
  }
});
