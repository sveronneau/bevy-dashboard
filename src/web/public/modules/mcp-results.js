import {
  createBadgePill,
  createEl,
  createSafeLink,
  createTable,
} from './dom.js';

let ctx = {
  t: (k) => k,
  showStatus: () => {},
  openEventInReports: () => {},
  setSessionChapter: () => {},
  getMcpWorkflowOutput: () => null,
  getMcpResultCard: () => null,
  getPrefersReducedMotion: () => false,
  onResultShown: () => {},
};

export function configureMcpResults(next) {
  ctx = { ...ctx, ...next };
}

const t = (k, v) => ctx.t(k, v);
const showStatus = (m) => ctx.showStatus(m);
const openEventInReports = (ev, auto) => ctx.openEventInReports(ev, auto);
const setSessionChapter = (ch, opts) => ctx.setSessionChapter(ch, opts);

export function showMcpResult(title, payload, workflowType = 'generic') {
  const nodes = [createEl('h3', { text: title })];

  if (workflowType === 'lookup-events' && payload && Array.isArray(payload.events)) {
    if (payload.events.length === 0) {
      nodes.push(createEl('p', { className: 'muted', text: t('ui.noMatchingChapterEvents') }));
    } else {
      nodes.push(
        createTable(
          [t('th.eventId'), t('th.title'), t('th.status'), t('th.start'), t('th.actions')],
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
          [t('th.type'), t('th.id'), t('th.title'), t('th.snippetStatus'), t('th.actions')],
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
          [t('th.itemId'), t('th.status'), t('th.typeTitle'), t('th.resolveAction')],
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
          [t('th.transcriptId'), t('th.titleSession'), t('th.duration'), t('th.action')],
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
          [t('th.id'), t('th.chapter'), t('th.role'), t('th.location'), t('th.action')],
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
          [t('th.id'), t('th.title'), t('th.status'), t('th.durationMin'), t('th.link')],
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
          [t('th.slugId'), t('th.title'), t('th.summary'), t('th.action')],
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
          [t('th.id'), t('th.title'), t('th.price'), t('th.sold'), t('th.capacity'), t('th.visible')],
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
          [t('th.code'), t('th.discountPct'), t('th.amount'), t('th.used'), t('th.limit'), t('th.available')],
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
          [t('th.id'), t('th.chapter'), t('th.location'), t('th.action')],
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

  const mcpWorkflowOutput = ctx.getMcpWorkflowOutput();
  const mcpResultCard = ctx.getMcpResultCard();
  if (mcpWorkflowOutput) mcpWorkflowOutput.replaceChildren(...nodes);
  if (typeof ctx.onResultShown === 'function') ctx.onResultShown();
  if (mcpResultCard && typeof mcpResultCard.scrollIntoView === 'function') {
    mcpResultCard.scrollIntoView({ behavior: ctx.getPrefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
  }
}

