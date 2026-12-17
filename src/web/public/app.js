const statusBanner = document.getElementById('status-banner');
const errorBanner = document.getElementById('error-banner');
const badgeCommunity = document.getElementById('badge-community');
const badgeChapter = document.getElementById('badge-chapter');
const badgeAuth = document.getElementById('badge-auth');

const detailDialog = document.getElementById('detail-dialog');
const detailDialogTitle = document.getElementById('detail-dialog-title');
const detailDialogBody = document.getElementById('detail-dialog-body');
const btnDialogClose = document.getElementById('btn-dialog-close');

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
  statusBanner.textContent = '';
  errorBanner.hidden = true;
  errorBanner.textContent = '';
}

function showStatus(message) {
  errorBanner.hidden = true;
  errorBanner.textContent = '';
  statusBanner.textContent = message;
  statusBanner.hidden = false;
}

function showError(message) {
  statusBanner.hidden = true;
  statusBanner.textContent = '';
  errorBanner.textContent = message;
  errorBanner.hidden = false;
}

function createTable(headers, rows) {
  const wrap = createEl('div', { className: 'table-wrap' });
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

function createKeyValueTable(entries) {
  const wrap = createEl('div', { className: 'table-wrap' });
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

if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutsideDialog = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  detailDialog.addEventListener('pointerdown', (e) => {
    pressedOutside = isOutsideDialog(e, detailDialog);
  });
  detailDialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && isOutsideDialog(e, detailDialog)) {
      detailDialog.close();
    }
    pressedOutside = false;
  });
}

// Accessible Tab Management (scoped to top-level workspace tabs)
const tabButtons = Array.from(document.querySelectorAll('.tabs-bar [role="tab"]'));
const tabPanels = Array.from(document.querySelectorAll('.container > [role="tabpanel"]'));

function activateTab(nextTab, moveFocus = false) {
  for (const tab of tabButtons) {
    const selected = tab === nextTab;
    tab.setAttribute('aria-selected', selected ? 'true' : 'false');
    tab.setAttribute('tabindex', selected ? '0' : '-1');
  }
  const targetPanelId = nextTab.getAttribute('aria-controls');
  for (const panel of tabPanels) {
    panel.hidden = panel.id !== targetPanelId;
  }
  if (typeof nextTab.scrollIntoView === 'function') {
    nextTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  if (moveFocus) {
    nextTab.focus();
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
  for (const id of ['draft-chapter-id', 'lookup-chapter-id', 'mod-chapter-id', 'chinfo-id', 'search-chapter']) {
    applyChapterToInput(document.getElementById(id), mcpVal, prevVals, force);
  }
  const rScope = document.getElementById('report-scope');
  if (rScope && rScope.value === 'chapter') {
    applyChapterToInput(document.getElementById('report-target'), publicVal, prevVals, force);
  }
  updateChapterBadge();
}

function updateSelectedEventInfo() {
  const infoEl = document.getElementById('report-selected-event-info');
  const rScope = document.getElementById('report-scope');
  if (!infoEl || !rScope) return;
  if (rScope.value === 'event' && sessionEvent && sessionEvent.id) {
    const dateMatch = typeof sessionEvent.startDate === 'string'
      ? /^(\d{4}-\d{2}-\d{2})/.exec(sessionEvent.startDate.trim())
      : null;
    const datePart = dateMatch ? `${dateMatch[1]}, ` : '';
    infoEl.textContent = `Selected event: ${sessionEvent.title || 'Event'} (${datePart}ID ${sessionEvent.id})`;
    infoEl.hidden = false;
  } else {
    infoEl.hidden = true;
    infoEl.textContent = '';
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
  badgeCommunity.textContent = health.configured
    ? `Community: ${health.communityUrl}`
    : 'Community: Not configured (click to set)';
  badgeCommunity.className = `badge badge-button ${health.configured ? 'badge-ok' : 'badge-warn'}`;

  badgeAuth.textContent = health.authenticated
    ? 'MCP Auth: Connected'
    : 'MCP Auth: Signed out';
  badgeAuth.className = `badge ${health.authenticated ? 'badge-ok' : 'badge-warn'}`;

  authStatusSummary.replaceChildren(
    createKeyValueTable([
      ['Configured', health.configured ? 'Yes' : 'No'],
      ['Community URL', createSafeLink(health.communityUrl, health.communityUrl || 'Not configured')],
      ['MCP Endpoint', health.mcpEndpoint || 'Auto-discovered on login'],
      ['Authenticated', health.authenticated ? 'Yes' : 'No'],
      ['Organizer Session', health.hasOrganizerSession ? 'Active (server RAM)' : 'Not configured'],
      ['OAuth Callback URI', health.redirectUri || 'N/A'],
    ]),
  );

  configSummary.replaceChildren(
    createKeyValueTable(
      Object.entries(cfg).map(([key, val]) => [
        key,
        Array.isArray(val) ? val.join(' ') : val === null ? 'null' : String(val),
      ]),
    ),
  );

  populateConfigForm(cfg, health);

  const nextCommunity = health.communityUrl || null;
  if (activeCommunityUrl && nextCommunity && activeCommunityUrl !== nextCommunity) {
    setSessionChapter(null, { force: true });
    setSessionEvent(null);
  }
  activeCommunityUrl = nextCommunity;
  writeSessionJson(SESSION_COMMUNITY_KEY, activeCommunityUrl);
  if (sessionChapter) {
    setSessionChapter(sessionChapter, { force: false });
  } else {
    updateChapterBadge();
  }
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
  const authTab = document.getElementById('tab-auth');
  if (authTab) {
    activateTab(authTab, false);
  }
  cfgCommunityUrl.focus();
});

badgeChapter.addEventListener('click', () => {
  const authTab = document.getElementById('tab-auth');
  if (authTab) {
    activateTab(authTab, false);
  }
  cfgDefaultChapter.focus();
});

formAdhocConfig.addEventListener('submit', async (event) => {
  event.preventDefault();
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
    if (defaultChapterVal !== '') {
      setSessionChapter({ input: defaultChapterVal }, { force: true });
    } else if (communityChanged || sessionChapter) {
      setSessionChapter(null, { force: true });
    }
    renderHealthAndConfig(result.health, result.config);
    showStatus(
      result.health.configured
        ? `Updated runtime configuration for ${result.health.communityUrl}.`
        : 'Updated runtime configuration (no Community URL configured).',
    );
  } catch (err) {
    showError(err.message);
  }
});

if (btnCfgClearSession) {
  btnCfgClearSession.addEventListener('click', async () => {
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
}

btnCfgReset.addEventListener('click', async () => {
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

document.getElementById('btn-auth-refresh').addEventListener('click', () => {
  clearBanners();
  void refreshHealthAndConfig().then(() => showStatus('Connection status refreshed.'));
});

document.getElementById('btn-auth-login').addEventListener('click', async () => {
  clearBanners();
  try {
    const data = await postJsonApi('/api/auth/login', {});
    const safeAuthUrl = isSafeHttpUrl(data.authorizationUrl);
    if (!safeAuthUrl) {
      throw new Error('Server returned an unsafe or invalid OAuth authorizationUrl.');
    }
    showStatus('Opening Bevy OAuth authorization URL...');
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

document.getElementById('btn-auth-logout').addEventListener('click', async () => {
  clearBanners();
  try {
    await postJsonApi('/api/auth/logout', {});
    await refreshHealthAndConfig();
    showStatus('Signed out and cleared cached OAuth tokens.');
  } catch (err) {
    showError(err.message);
  }
});

// Public Explorer
const publicChaptersOutput = document.getElementById('public-chapters-output');
const publicEventsOutput = document.getElementById('public-events-output');
const publicEventDetailOutput = document.getElementById('public-event-detail-output');

function renderEventSnapshot(snapshot) {
  const nodes = [];
  const ev = snapshot.event;
  nodes.push(
    createKeyValueTable([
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
    ]),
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

document.getElementById('form-public-chapters').addEventListener('submit', async (event) => {
  event.preventDefault();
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
            type: 'button',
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
      ),
    );
    showStatus(`Loaded ${data.results.length} public chapter(s).`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-public-events').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanners();
  try {
    const chapter = document.getElementById('events-chapter').value.trim();
    if (chapter) {
      setSessionChapter({ input: chapter });
    }
    const status = document.getElementById('events-status').value.trim();
    const search = document.getElementById('events-search').value.trim();
    const cohosting = document.getElementById('events-cohosting').checked;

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
        ['ID', 'Title', 'Status', 'Starts', 'Link', 'Inspect'],
        data.results.map((ev) => {
          const inspectBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: 'Snapshot',
            attrs: { type: 'button' },
          });
          inspectBtn.addEventListener('click', async () => {
            clearBanners();
            try {
              document.getElementById('public-event-id').value = String(ev.id);
              const snapshot = await fetchJsonApi(`/api/public/events/${encodeURIComponent(String(ev.id))}`);
              openDetailDialog(`Event Snapshot: ${snapshot.event.title}`, renderEventSnapshot(snapshot));
            } catch (err) {
              showError(err.message);
            }
          });
          return [
            ev.id,
            ev.title,
            ev.status,
            ev.startDate,
            createSafeLink(ev.url, 'Open'),
            inspectBtn,
          ];
        }),
      ),
    );
    showStatus(`Loaded ${data.results.length} public event(s).`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-public-event-detail').addEventListener('submit', async (event) => {
  event.preventDefault();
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

document.getElementById('btn-public-cohosts').addEventListener('click', async () => {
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
      ),
    );
    showStatus(`Loaded ${data.results.length} co-hosted chapter record(s).`);
  } catch (err) {
    showError(err.message);
  }
});

// MCP Workflows
const mcpToolsOutput = document.getElementById('mcp-tools-output');
const mcpWorkflowOutput = document.getElementById('mcp-workflow-output');

function showMcpResult(title, payload) {
  const heading = createEl('h3', { text: title });
  const pre = createEl('pre', {
    className: 'code-block',
    text: JSON.stringify(payload, null, 2),
  });
  mcpWorkflowOutput.replaceChildren(heading, pre);
}

document.getElementById('btn-mcp-tools').addEventListener('click', async () => {
  clearBanners();
  try {
    const data = await fetchJsonApi('/api/mcp/tools');
    const tools = Array.isArray(data.tools) ? data.tools : [];
    if (tools.length === 0) {
      mcpToolsOutput.replaceChildren(createEl('p', { className: 'muted', text: 'No MCP tools returned.' }));
      return;
    }
    mcpToolsOutput.replaceChildren(
      createTable(
        ['Tool Name', 'Description'],
        tools.map((t) => [t.name, t.description || '']),
      ),
    );
    showStatus(`Discovered ${tools.length} MCP tool(s).`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-mcp-draft').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanners();
  try {
    const chapterId = document.getElementById('draft-chapter-id').value.trim();
    setSessionChapter({ input: chapterId });
    const result = await postJsonApi('/api/mcp/workflows/draft-event', {
      chapterId,
      title: document.getElementById('draft-title').value.trim(),
      startDate: document.getElementById('draft-start').value.trim(),
      endDate: document.getElementById('draft-end').value.trim() || undefined,
      eventType: document.getElementById('draft-type').value.trim() || undefined,
      isVirtual: document.getElementById('draft-virtual').checked,
      description: document.getElementById('draft-desc').value.trim() || undefined,
    });
    showMcpResult('Draft Event Result', result);
    showStatus(`Drafted event "${result.title}" (${result.status}).`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-mcp-lookup').addEventListener('submit', async (event) => {
  event.preventDefault();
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
    showMcpResult('Chapter Events Lookup', result);
    showStatus(`Found ${result.events ? result.events.length : 0} chapter event(s).`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-mcp-checkin').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanners();
  try {
    const result = await postJsonApi('/api/mcp/workflows/checkin', {
      eventId: document.getElementById('checkin-event-id').value.trim(),
      attendeeId: document.getElementById('checkin-attendee-id').value.trim() || undefined,
      registrationId: document.getElementById('checkin-reg-id').value.trim() || undefined,
      checkedIn: !document.getElementById('checkin-undo').checked,
    });
    showMcpResult('Check-In Result', result);
    showStatus(`Updated check-in status for event ${result.eventId}.`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('btn-mcp-attendance-summary').addEventListener('click', async () => {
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
    showMcpResult('Attendance Summary', result);
    showStatus(`Loaded attendance summary for event ${eventId}.`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-mcp-moderation').addEventListener('submit', async (event) => {
  event.preventDefault();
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
    showMcpResult('Moderation Queue Result', result);
    showStatus(`Moderation queue: ${result.pendingCount} pending.`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-mcp-chapter-info').addEventListener('submit', async (event) => {
  event.preventDefault();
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
    showMcpResult('Chapter Info Result', result);
    showStatus(`Loaded/updated chapter info for "${result.title}".`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-mcp-search').addEventListener('submit', async (event) => {
  event.preventDefault();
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
    showMcpResult('Community Search Result', result);
    showStatus(`Search returned ${result.totalCount} hit(s).`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('btn-list-transcripts').addEventListener('click', async () => {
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
    showMcpResult('Event Transcripts', result);
    showStatus(`Listed transcripts for event ${eventId}.`);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById('form-mcp-transcripts').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanners();
  try {
    const result = await postJsonApi('/api/mcp/workflows/transcripts', {
      eventId: document.getElementById('transcript-event-id').value.trim(),
      transcriptId: document.getElementById('transcript-id').value.trim() || undefined,
      summarize: true,
    });
    showMcpResult('Transcript Summary', result);
    showStatus(`Summarized transcript (${result.source}).`);
  } catch (err) {
    showError(err.message);
  }
});

// Event & Chapter Reports
const reportOutput = document.getElementById('report-output');
const reportScopeSelect = document.getElementById('report-scope');
const reportTargetLabel = document.getElementById('report-target-label');
const reportTargetInput = document.getElementById('report-target');
const reportEventFinder = document.getElementById('report-event-finder');
const reportEventSearchQuery = document.getElementById('report-event-search-query');
const reportEventSearchChapter = document.getElementById('report-event-search-chapter');
const btnReportEventSearch = document.getElementById('btn-report-event-search');
const reportEventSearchResults = document.getElementById('report-event-search-results');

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

async function runReportEventSearch() {
  clearBanners();
  try {
    const query = reportEventSearchQuery.value.trim();
    const chapter = reportEventSearchChapter.value.trim();

    if (chapter) {
      setSessionChapter({ input: chapter });
    }

    const qs = new URLSearchParams();
    if (query) qs.set('search', query);
    if (!chapter) {
      qs.set('pageSize', '25');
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
    );

    if (sessionEvent && sessionEvent.id) {
      for (const b of tableWrap.querySelectorAll('button[data-event-id]')) {
        if (b.getAttribute('data-event-id') === String(sessionEvent.id)) {
          const rowEl = b.closest('tr');
          if (rowEl) rowEl.classList.add('is-selected');
        }
      }
    }

    reportEventSearchResults.replaceChildren(tableWrap);
    showStatus(`Found ${events.length} event(s). Select one to populate Selected Event ID.`);
  } catch (err) {
    showError(err.message);
  }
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

function createProgressBarSvgNode(pct, fillHex, ariaLabel) {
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
      fill: '#94a3b8',
      opacity: '0.3',
    }),
  );
  svg.appendChild(
    createSvgEl('rect', {
      x: 0,
      y: 0,
      width: Math.round((clamped / 100) * 180),
      height: 12,
      rx: 4,
      fill: fillHex,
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
    svg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 200, height: 12, rx: 4, fill: '#94a3b8', opacity: '0.25' }));
    return svg;
  }
  let cursor = 0;
  if (fullW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: fullW, height: 12, fill: '#2563eb' }));
    cursor += fullW;
  }
  if (discW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: discW, height: 12, fill: '#16a34a' }));
    cursor += discW;
  }
  if (compW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: compW, height: 12, fill: '#94a3b8' }));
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
        stroke: '#94a3b8',
        'stroke-width': 1,
        opacity: '0.25',
      }),
    );
    const labelText = createSvgEl('text', {
      x: padL - 8,
      y: y + 4,
      'text-anchor': 'end',
      'font-size': 11,
      fill: 'currentColor',
      opacity: '0.75',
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
        stroke: '#ef4444',
        'stroke-width': 1.5,
        'stroke-dasharray': '6 4',
      }),
    );
    const capText = createSvgEl('text', {
      x: width - padR,
      y: Math.max(13, capY - 5),
      'text-anchor': 'end',
      'font-size': 11,
      fill: '#ef4444',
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
        fill: 'none',
        stroke: '#2563eb',
        'stroke-width': 2.5,
        points: pts,
      }),
    );
    svg.appendChild(
      createSvgEl('circle', {
        cx: xForIdx(histAnchorIdx),
        cy: yForVal(history[history.length - 1].cumulative),
        r: 4,
        fill: '#2563eb',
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
        fill: 'none',
        stroke: '#94a3b8',
        'stroke-width': 2,
        'stroke-dasharray': '4 4',
        points: buildPts((m) => m.conservativeTickets),
      }),
    );
    svg.appendChild(
      createSvgEl('polyline', {
        fill: 'none',
        stroke: '#16a34a',
        'stroke-width': 2.5,
        'stroke-dasharray': '6 3',
        points: buildPts((m) => m.expectedTickets),
      }),
    );
    svg.appendChild(
      createSvgEl('polyline', {
        fill: 'none',
        stroke: '#f59e0b',
        'stroke-width': 2,
        'stroke-dasharray': '3 3',
        points: buildPts((m) => m.optimisticTickets),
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
        fill: 'none',
        stroke: '#8b5cf6',
        'stroke-width': 3,
        'stroke-dasharray': '8 3',
        points: simPts,
      }),
    );
  }

  const startLbl = createSvgEl('text', {
    x: padL,
    y: height - 8,
    'text-anchor': 'start',
    'font-size': 11,
    fill: 'currentColor',
    opacity: '0.75',
  });
  startLbl.textContent = history[0]?.date || f?.asOfDate || '';
  svg.appendChild(startLbl);

  const endLbl = createSvgEl('text', {
    x: width - padR,
    y: height - 8,
    'text-anchor': 'end',
    'font-size': 11,
    fill: 'currentColor',
    opacity: '0.75',
  });
  endLbl.textContent =
    milestones.length > 0
      ? milestones[milestones.length - 1].date
      : f?.eventDate || f?.asOfDate || '';
  svg.appendChild(endLbl);

  return svg;
}

function createNestedReportTabs(tabsSpec) {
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
    const btnId = `report-subtab-${spec.id}`;
    const panelId = `report-subpanel-${spec.id}`;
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
  const baseUnitPrice = t && t.avgTicketPriceOverall > 0 ? t.avgTicketPriceOverall : 15;
  const daysRem = f.daysRemaining ?? 14;
  const stepsCount = Math.max(1, f.weeklyMilestones.length || Math.ceil(Math.max(7, daysRem) / 7));

  const simPanel = createEl('div', { className: 'simulator-panel' });
  simPanel.appendChild(createEl('h3', { text: 'Interactive What-If Simulator' }));
  simPanel.appendChild(
    createEl('p', {
      className: 'help-text',
      text: 'Adjust capacity buffer, registration pace, final-week surge, or average price to simulate ticket & revenue outcomes live.',
    }),
  );

  const controlsGrid = createEl('div', { className: 'simulator-controls' });
  const defaultExtra = t && t.unallocatedBuffer && t.unallocatedBuffer > 0 ? t.unallocatedBuffer : 0;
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

  const sCap = createSlider('sim-extra-cap', 'Capacity Adjustment (seats)', -50, 200, 5, defaultExtra, (v) => `${v >= 0 ? '+' : ''}${v}`);
  const sRate = createSlider('sim-daily-rate', 'Daily Registration Pace', 0, Math.max(30, Math.ceil((baseRate || 5) * 3)), 0.5, Number(baseRate.toFixed(1)), (v) => `${v}/day`);
  const sSurge = createSlider('sim-surge', 'Final-Week Surge Multiplier', 1, 3, 0.1, 1.3, (v) => `${Number(v).toFixed(1)}x`);
  const sPrice = createSlider('sim-price-pct', 'Avg Price Adjustment', -50, 50, 5, 0, (v) => `${v >= 0 ? '+' : ''}${v}%`);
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

    simKpis.replaceChildren(
      createKpiCard('Simulated Tickets', String(simFinalTickets), `+${simAdded} new registrations`),
      createKpiCard('Simulated Revenue', fmtCurrency(simRevenue, currency), `Unit price: ${fmtCurrency(effUnitPrice, currency)}`),
      createKpiCard('Delta vs Expected', `${revDelta >= 0 ? '+' : ''}${fmtCurrency(revDelta, currency)}`, revDelta >= 0 ? 'Upside gain' : 'Below baseline'),
      createKpiCard('Capacity Fill', capPct, effCap ? `Target cap: ${effCap}` : 'No capacity limit'),
    );

    chartMount.replaceChildren(buildForecastChartSvgNode(report, { extraSeats, simPoints }));
  };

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
          createProgressBarSvgNode(b.shareOfRevenuePct || b.shareOfTicketsPct, '#2563eb', `${b.label}`),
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
          const color =
            tier.status === 'sold-out' ? '#dc2626' : tier.status === 'near-capacity' ? '#d97706' : '#16a34a';
          return [
            tier.title,
            fmtCurrency(tier.price, t.currency),
            `${tier.sold} / ${tier.capacity ?? '∞'}`,
            tier.fillRatePct !== null ? `${tier.fillRatePct}%` : 'Unlimited',
            tier.fillRatePct !== null
              ? createProgressBarSvgNode(tier.fillRatePct, color, `${tier.title} ${tier.fillRatePct}%`)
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
    filterRow.appendChild(filterInput);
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
    nodes.push(
      createNestedReportTabs([
        { id: 'forecast', label: 'Forecast & Strategy', nodes: buildForecastTabNodes(report) },
        { id: 'revenue', label: 'Revenue & Discounts', nodes: buildRevenueTabNodes(report) },
        { id: 'tiers', label: 'Tiers & Promo Codes', nodes: buildTiersAndPromosTabNodes(report) },
        { id: 'details', label: 'Event Details & Program', nodes: buildProgramAndDetailsTabNodes(report, rawJsonText) },
      ]),
    );
  } else {
    for (const n of buildProgramAndDetailsTabNodes(report, rawJsonText)) {
      nodes.push(n);
    }
  }

  return nodes;
}

function renderJsonChapterReport(report) {
  const nodes = [];
  const grid = createEl('div', { className: 'metrics-grid' });
  const cards = [
    ['Total Events', report.metrics.totalEvents],
    ['Total Registrations', report.metrics.totalRegistrations ?? 'N/A'],
    ['Total Checked In', report.metrics.totalCheckedIn ?? 'N/A'],
    [
      'Avg Check-in Rate',
      report.metrics.averageCheckInRatePct !== null ? `${report.metrics.averageCheckInRatePct}%` : 'N/A',
    ],
    ['Unique Speakers', report.metrics.totalUniqueSpeakers],
    ['Co-host Collabs', report.metrics.totalCohostCollaborations],
    ['Avg Completeness', `${report.metrics.averageCompletenessScorePct}%`],
  ];
  for (const [label, val] of cards) {
    const card = createEl('div', { className: 'metric-card' });
    card.appendChild(createEl('p', { className: 'metric-label', text: label }));
    card.appendChild(createEl('p', { className: 'metric-value', text: val }));
    grid.appendChild(card);
  }
  nodes.push(grid);

  nodes.push(
    createKeyValueTable([
      ['Chapter', report.chapter.title || report.metadata.chapterRef || 'N/A'],
      ['Sources Used', report.metadata.sourcesUsed.join(', ')],
    ]),
  );

  if (report.events.length > 0) {
    nodes.push(
      createTable(
        ['Date', 'Event ID', 'Title', 'Format', 'Registered', 'Checked In', 'Co-hosts', 'Completeness'],
        report.events.map((ev) => [
          formatEventDate(ev.event.startDate),
          ev.event.id,
          ev.event.title,
          ev.event.format,
          ev.attendance.registeredCount,
          ev.attendance.checkedInCount,
          ev.cohosting.cohostCount,
          `${ev.summary.completenessScorePct}%`,
        ]),
      ),
    );
  } else {
    nodes.push(createEl('p', { className: 'muted', text: 'No events found for the selected filter.' }));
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
      if (SAFE_SVG_ATTRS.has(attr.name)) {
        svgOut.setAttribute(attr.name, attr.value);
      }
    }
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && tagName === 'TEXT') {
        svgOut.appendChild(document.createTextNode(child.textContent || ''));
      } else {
        const safeSvgChild = cloneSafeReportNode(child);
        if (safeSvgChild && SAFE_SVG_REPORT_TAGS.has(safeSvgChild.tagName.toUpperCase())) {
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
    const wrap = createEl('div', { className: 'table-wrap' });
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

document.getElementById('form-reports').addEventListener('submit', async (event) => {
  event.preventDefault();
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

document.getElementById('btn-download-report').addEventListener('click', () => {
  clearBanners();
  try {
    const { url } = buildReportUrl(true);
    window.location.assign(url);
    showStatus('Report download started.');
  } catch (err) {
    showError(err.message);
  }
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
