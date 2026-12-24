import {
  createCopyIdButton,
  createEl,
  createKeyValueTable,
  createSafeLink,
  createTable,
} from './dom.js';
import {
  createShareSummaryButton,
  formatSnapshotShareSummary,
} from './share-summary.js';

let ctx = {
  t: (k) => k,
  openEventInReports: () => {},
  showStatus: () => {},
  showError: () => {},
};

export function configurePublicExplorer(next) {
  ctx = { ...ctx, ...next };
}

const t = (k, v) => ctx.t(k, v);
const openEventInReports = (ev, auto) => ctx.openEventInReports(ev, auto);
const showStatus = (m) => ctx.showStatus(m);
const showError = (m) => ctx.showError(m);

export function renderEventSnapshot(snapshot) {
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
  if (ev && ev.id) {
    actionRow.appendChild(
      createCopyIdButton(ev.id, {
        label: t('ui.copyId'),
        onCopied: (id) => showStatus(t('ui.copiedId', { id })),
        onError: (err) => showError(err.message),
      }),
    );
  }
  if (snapshot.chapter && snapshot.chapter.id) {
    actionRow.appendChild(
      createCopyIdButton(snapshot.chapter.id, {
        label: `${t('ui.copyId')} (${t('ui.chapter')})`,
        onCopied: (id) => showStatus(t('ui.copiedId', { id })),
        onError: (err) => showError(err.message),
      }),
    );
  }
  actionRow.appendChild(
    createShareSummaryButton(() => formatSnapshotShareSummary(snapshot), {
      label: t('ui.shareSummary'),
      onCopied: () => showStatus(t('ui.copiedSummary')),
      onError: (err) => showError(err.message),
    }),
  );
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
        [t('th.name'), t('th.title'), t('th.company'), t('th.role'), t('th.avatar')],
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
        [t('th.session'), t('th.start'), t('th.end'), t('th.stage'), t('th.speakers')],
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
        [t('th.cohostId'), t('th.chapterId'), t('th.chapterTitle'), t('th.registrations')],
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

