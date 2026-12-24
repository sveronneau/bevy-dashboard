export const SVG_NS = 'http://www.w3.org/2000/svg';

export function isLoopbackPageHost() {
  const h = (window.location.hostname || '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1';
}

export function isSafeHttpUrl(rawUrl) {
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

export function isValidIsoTimestamp(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    return false;
  }
  return !Number.isNaN(Date.parse(trimmed));
}

export function createEl(tag, options = {}) {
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

export function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

export function createSafeLink(rawUrl, label) {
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

export function fmtCurrency(amount, currency, lang = 'en') {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) {
    return 'N/A';
  }
  const cur = currency || 'USD';
  const locale = lang === 'fr' ? 'fr-CA' : 'en-CA';
  return `${Number(amount).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
}

export function formatEventDate(rawDate) {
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

export function createBadgePill(text, variant = 'neutral') {
  const variantClass = variant === 'neutral' ? 'badge-pill' : `badge-pill badge-pill-${variant}`;
  return createEl('span', { className: variantClass, text });
}

export function createKpiCard(label, value, subText) {
  const card = createEl('div', { className: 'kpi-card' });
  card.appendChild(createEl('p', { className: 'kpi-label', text: label }));
  card.appendChild(createEl('p', { className: 'kpi-value', text: value }));
  if (subText) {
    card.appendChild(createEl('p', { className: 'kpi-sub', text: subText }));
  }
  return card;
}

export async function withBusyAction(triggerEl, asyncFn) {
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

export function createTable(headers, rows, regionLabel = 'Scrollable data table') {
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

export function createKeyValueTable(entries, regionLabel = 'Details table') {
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

export function wireDialogBackdropClose(dialogEl) {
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

export async function fetchJsonApi(url, options = {}) {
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

export async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  if (!value) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(value);
    return true;
  }
  throw new Error('Clipboard API unavailable in this browser context.');
}

export function createCopyIdButton(idValue, { label = 'Copy ID', ariaLabel = null, onCopied = null, onError = null } = {}) {
  const btn = createEl('button', {
    className: 'btn btn-secondary btn-small btn-copy-id',
    text: label,
    attrs: {
      type: 'button',
      'aria-label': ariaLabel || `${label}: ${idValue}`,
    },
  });
  btn.addEventListener('click', async () => {
    try {
      await copyTextToClipboard(String(idValue));
      if (typeof onCopied === 'function') onCopied(String(idValue));
    } catch (err) {
      if (typeof onError === 'function') onError(err);
    }
  });
  return btn;
}

export function createSkeletonBlock(lines = 4, label = 'Loading...') {
  const box = createEl('div', {
    className: 'skeleton-block',
    attrs: { role: 'status', 'aria-busy': 'true', 'aria-label': label },
  });
  for (let i = 0; i < lines; i += 1) {
    box.appendChild(createEl('div', { className: i === lines - 1 ? 'skeleton-line skeleton-short' : 'skeleton-line' }));
  }
  return box;
}

export function createCancellableRequest() {
  let controller = null;
  return {
    start() {
      if (controller) controller.abort();
      controller = new AbortController();
      return controller.signal;
    },
    cancel() {
      if (controller) {
        controller.abort();
        controller = null;
      }
    },
    done(signal) {
      if (controller && controller.signal === signal) {
        controller = null;
      }
    },
  };
}

export async function postJsonApi(url, bodyObj = {}, options = {}) {
  return fetchJsonApi(url, {
    ...options,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers || {}),
    },
    body: JSON.stringify(bodyObj),
  });
}
