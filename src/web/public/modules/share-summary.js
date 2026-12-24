import { copyTextToClipboard, createEl } from './dom.js';

export function formatSnapshotShareSummary(snapshot) {
  const ev = snapshot?.event || {};
  const ch = snapshot?.chapter || {};
  const lines = [];
  lines.push(`**${ev.title || `Event ${ev.id || ''}`}**`);
  const metaParts = [];
  if (ev.startDate) metaParts.push(String(ev.startDate).slice(0, 10));
  if (ch.title || ch.slug) metaParts.push(ch.title || ch.slug);
  if (ev.id) metaParts.push(`ID ${ev.id}`);
  if (metaParts.length > 0) lines.push(metaParts.join(' · '));
  const counts = [];
  if (Array.isArray(snapshot?.speakers)) counts.push(`${snapshot.speakers.length} speakers`);
  if (Array.isArray(snapshot?.agenda)) counts.push(`${snapshot.agenda.length} sessions`);
  if (Array.isArray(snapshot?.cohostedEvents) && snapshot.cohostedEvents.length > 0) {
    counts.push(`${snapshot.cohostedEvents.length} co-hosts`);
  }
  if (counts.length > 0) lines.push(counts.join(' | '));
  if (ev.url) lines.push(ev.url);
  return lines.join('\n');
}

export function formatReportShareSummary(report) {
  if (!report) return '';
  const ev = report.event || {};
  const ch = report.chapter || {};
  const att = report.attendance || {};
  const t = report.ticketing;
  const f = report.forecast;
  const lines = [];
  lines.push(`**${ev.title || `Event ${ev.id || ''}`}**`);
  const meta = [];
  if (ev.startDate) meta.push(String(ev.startDate).slice(0, 10));
  if (ch.title || ch.slug) meta.push(ch.title || ch.slug);
  if (ev.id) meta.push(`ID ${ev.id}`);
  if (meta.length > 0) lines.push(meta.join(' · '));

  const reg = att.registeredCount ?? t?.activeSold ?? 'N/A';
  const cap = att.capacity ?? t?.totalCapacity ?? 'unlimited';
  lines.push(`Registered: ${reg} / ${cap}${att.checkedInCount !== undefined && att.checkedInCount !== null ? ` · Checked in: ${att.checkedInCount}` : ''}`);
  if (t && Number(t.currentRevenue || 0) > 0) {
    lines.push(`Revenue: ${Number(t.currentRevenue).toFixed(2)} ${t.currency || 'USD'}`);
  }
  if (f && Array.isArray(f.scenarios)) {
    const exp = f.scenarios.find((s) => String(s.name || '').toLowerCase().includes('expected')) || f.scenarios[1];
    if (exp) lines.push(`Forecast (Expected): ${exp.projectedTickets} tickets`);
  }
  if (ev.url) lines.push(ev.url);
  return lines.join('\n');
}

export function createShareSummaryButton(getSummaryText, { label = 'Share Summary', onCopied = null, onError = null } = {}) {
  const btn = createEl('button', {
    className: 'btn btn-secondary btn-small btn-share-summary',
    text: label,
    attrs: { type: 'button' },
  });
  btn.addEventListener('click', async () => {
    try {
      const text = typeof getSummaryText === 'function' ? getSummaryText() : '';
      if (!text) return;
      await copyTextToClipboard(text);
      if (typeof onCopied === 'function') onCopied(text);
    } catch (err) {
      if (typeof onError === 'function') onError(err);
    }
  });
  return btn;
}
