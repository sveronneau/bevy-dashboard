import { ReportError } from '../shared/errors.js';
import type {
  ChapterEventsReport,
  EventReport,
  ReportFormat,
} from '../shared/types.js';
import { isPaidEventAnalytics } from './analytics.js';

interface ReadinessCheckItem {
  label: string;
  ready: boolean;
  detail: string;
}

function buildCommunityReadinessChecklist(report: EventReport): ReadinessCheckItem[] {
  return [
    {
      label: 'Venue or virtual link',
      ready: Boolean(
        report.event.venueName ||
          report.event.location ||
          report.event.format === 'virtual' ||
          report.event.format === 'hybrid',
      ),
      detail:
        report.event.format === 'virtual'
          ? 'Virtual event format set'
          : [report.event.venueName, report.event.location].filter(Boolean).join(' — ') || 'Add venue or mark virtual',
    },
    {
      label: 'Confirmed speakers',
      ready: report.speakers.totalCount > 0,
      detail:
        report.speakers.totalCount > 0
          ? `${report.speakers.totalCount} speaker(s) (${report.speakers.withBioCount} with bio)`
          : 'No speakers published yet',
    },
    {
      label: 'Event agenda',
      ready: report.agenda.totalSessions > 0,
      detail:
        report.agenda.totalSessions > 0
          ? `${report.agenda.totalSessions} session(s), ${report.agenda.totalScheduledMinutes ?? 0} scheduled min`
          : 'No agenda sessions published yet',
    },
    {
      label: 'Co-hosting chapters',
      ready: report.cohosting.cohostCount > 0,
      detail:
        report.cohosting.cohostCount > 0
          ? `${report.cohosting.cohostCount} co-host chapter(s)`
          : report.cohosting.allowsCohosting
            ? 'Co-hosting enabled; no partners added yet'
            : 'Single-chapter event',
    },
    {
      label: 'Check-in / attendance data',
      ready: report.attendance.checkedInCount !== null,
      detail:
        report.attendance.checkedInCount !== null
          ? `${report.attendance.checkedInCount} checked in (${report.attendance.checkInRatePct ?? 0}%)`
          : 'Enable MCP OAuth or post-event check-in for actual attendance',
    },
    {
      label: 'Transcript / recap',
      ready: report.engagement.transcriptAvailable || Boolean(report.engagement.transcriptSummary),
      detail: report.engagement.transcriptSummary
        ? 'Transcript summary available'
        : report.engagement.transcriptAvailable
          ? 'Transcript listed (not summarized yet)'
          : 'No transcript captured',
    },
  ];
}

const VALID_REPORT_FORMATS = new Set<string>(['json', 'markdown', 'csv', 'html']);

export const CSV_REPORT_HEADERS = [
  'event_id',
  'title',
  'status',
  'event_type',
  'format',
  'start_date',
  'end_date',
  'duration_minutes',
  'timezone',
  'location',
  'url',
  'chapter_id',
  'chapter_title',
  'speakers_count',
  'agenda_sessions',
  'scheduled_minutes',
  'allows_cohosting',
  'cohost_count',
  'total_cohost_registrations',
  'registered_count',
  'capacity',
  'capacity_utilization_pct',
  'checked_in_count',
  'check_in_rate_pct',
  'no_show_count',
  'attendance_source',
  'moderation_pending_count',
  'transcript_available',
  'completeness_score_pct',
  'sources_used',
  'warnings',
] as const;

function assertValidFormat(format: ReportFormat): void {
  if (typeof format !== 'string' || !VALID_REPORT_FORMATS.has(format)) {
    throw new ReportError(
      'REPORT_FORMAT_INVALID',
      `Invalid report format "${String(format)}". Expected one of: json, markdown, csv, html.`,
      { details: { format } },
    );
  }
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function eventReportToCsvRow(report: EventReport): string {
  const cells: Array<string | number | boolean | null> = [
    report.event.id,
    report.event.title,
    report.event.status,
    report.event.eventType,
    report.event.format,
    report.event.startDate,
    report.event.endDate,
    report.event.durationMinutes,
    report.event.timezone,
    report.event.location,
    report.event.url,
    report.chapter.id,
    report.chapter.title,
    report.speakers.totalCount,
    report.agenda.totalSessions,
    report.agenda.totalScheduledMinutes,
    report.cohosting.allowsCohosting,
    report.cohosting.cohostCount,
    report.cohosting.totalCohostRegistrations,
    report.attendance.registeredCount,
    report.attendance.capacity,
    report.attendance.capacityUtilizationPct,
    report.attendance.checkedInCount,
    report.attendance.checkInRatePct,
    report.attendance.noShowCount,
    report.attendance.source,
    report.engagement.moderationPendingCount,
    report.engagement.transcriptAvailable,
    report.summary.completenessScorePct,
    report.metadata.sourcesUsed.join('; '),
    report.metadata.warnings.join('; '),
  ];
  return cells.map((cell) => escapeCsvCell(cell)).join(',');
}

function mdCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === '') {
    return 'N/A';
  }
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function fmtPct(value: number | null): string {
  return value === null ? 'N/A' : `${value}%`;
}

function fmtNum(value: number | null): string {
  return value === null ? 'N/A' : String(value);
}

function fmtMoney(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  return `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function formatEventMarkdown(report: EventReport): string {
  const lines: string[] = [];
  lines.push(`# Event Report: ${report.event.title || report.event.id}`);
  lines.push('');
  lines.push(`- **Generated At:** ${report.metadata.generatedAt}`);
  lines.push(`- **Community URL:** ${report.metadata.communityUrl}`);
  lines.push(`- **Event ID:** ${report.metadata.eventId}`);
  lines.push(`- **Sources Used:** ${report.metadata.sourcesUsed.join(', ')}`);
  lines.push(`- **Completeness Score:** ${report.summary.completenessScorePct}%`);
  lines.push('');

  lines.push('## Event Overview');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('|---|---|');
  lines.push(`| Title | ${mdCell(report.event.title)} |`);
  lines.push(`| Status | ${mdCell(report.event.status)} |`);
  lines.push(`| Event Type | ${mdCell(report.event.eventType)} |`);
  lines.push(`| Format | ${mdCell(report.event.format)} |`);
  lines.push(`| Start Date | ${mdCell(report.event.startDate)} |`);
  lines.push(`| End Date | ${mdCell(report.event.endDate)} |`);
  lines.push(
    `| Duration (min) | ${mdCell(report.event.durationMinutes)} |`,
  );
  lines.push(`| Timezone | ${mdCell(report.event.timezone)} |`);
  lines.push(`| Venue | ${mdCell(report.event.venueName)} |`);
  lines.push(`| Location | ${mdCell(report.event.location)} |`);
  lines.push(`| URL | ${mdCell(report.event.url)} |`);
  lines.push('');

  lines.push('## Chapter');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('|---|---|');
  lines.push(`| Chapter ID | ${mdCell(report.chapter.id)} |`);
  lines.push(`| Title | ${mdCell(report.chapter.title)} |`);
  lines.push(`| Slug | ${mdCell(report.chapter.slug)} |`);
  lines.push(`| Location | ${mdCell(report.chapter.location)} |`);
  lines.push(`| URL | ${mdCell(report.chapter.url)} |`);
  lines.push('');

  lines.push('## Attendance & Capacity');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('|---|---|');
  lines.push(`| Registered | ${fmtNum(report.attendance.registeredCount)} |`);
  lines.push(`| Capacity | ${fmtNum(report.attendance.capacity)} |`);
  lines.push(`| Capacity Utilization | ${fmtPct(report.attendance.capacityUtilizationPct)} |`);
  lines.push(`| Checked In | ${fmtNum(report.attendance.checkedInCount)} |`);
  lines.push(`| Check-in Rate | ${fmtPct(report.attendance.checkInRatePct)} |`);
  lines.push(`| No-Shows | ${fmtNum(report.attendance.noShowCount)} |`);
  lines.push(`| Source | ${mdCell(report.attendance.source)} |`);
  lines.push('');

  lines.push('## Speakers');
  lines.push('');
  lines.push(
    `- **Total Speakers:** ${report.speakers.totalCount} (${report.speakers.withBioCount} with bio)`,
  );
  lines.push(
    `- **Companies Represented:** ${report.speakers.companiesRepresented.length > 0 ? report.speakers.companiesRepresented.join(', ') : 'None'}`,
  );
  if (report.speakers.items.length > 0) {
    lines.push('');
    lines.push('| Name | Title | Company | Role |');
    lines.push('|---|---|---|---|');
    for (const s of report.speakers.items) {
      lines.push(
        `| ${mdCell(s.name)} | ${mdCell(s.title)} | ${mdCell(s.company)} | ${mdCell(s.role)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## Agenda');
  lines.push('');
  lines.push(`- **Total Sessions:** ${report.agenda.totalSessions}`);
  lines.push(
    `- **Total Scheduled Minutes:** ${fmtNum(report.agenda.totalScheduledMinutes)}`,
  );
  lines.push(
    `- **Stages:** ${report.agenda.stages.length > 0 ? report.agenda.stages.join(', ') : 'None'}`,
  );
  if (report.agenda.items.length > 0) {
    lines.push('');
    lines.push('| Session | Start | End | Duration (min) | Stage | Speakers |');
    lines.push('|---|---|---|---|---|---|');
    for (const item of report.agenda.items) {
      lines.push(
        `| ${mdCell(item.title)} | ${mdCell(item.startTime)} | ${mdCell(item.endTime)} | ${fmtNum(item.durationMinutes ?? null)} | ${mdCell(item.stage)} | ${mdCell(item.speakers.join(', '))} |`,
      );
    }
  }
  lines.push('');

  lines.push('## Co-hosting');
  lines.push('');
  lines.push(`- **Allows Co-hosting:** ${report.cohosting.allowsCohosting ? 'Yes' : 'No'}`);
  lines.push(`- **Co-host Count:** ${report.cohosting.cohostCount}`);
  lines.push(
    `- **Total Co-host Registrations:** ${fmtNum(report.cohosting.totalCohostRegistrations)}`,
  );
  if (report.cohosting.cohostedChapters.length > 0) {
    lines.push('');
    lines.push('| Co-host ID | Chapter ID | Chapter Title | Slug | Registrations |');
    lines.push('|---|---|---|---|---|');
    for (const ch of report.cohosting.cohostedChapters) {
      lines.push(
        `| ${mdCell(ch.id)} | ${mdCell(ch.chapterId)} | ${mdCell(ch.chapterTitle)} | ${mdCell(ch.chapterSlug)} | ${fmtNum(ch.registrationCount ?? null)} |`,
      );
    }
  }
  lines.push('');

  lines.push('## Engagement & Transcript');
  lines.push('');
  lines.push(
    `- **Moderation Pending Count:** ${fmtNum(report.engagement.moderationPendingCount)}`,
  );
  lines.push(
    `- **Transcript Available:** ${report.engagement.transcriptAvailable ? 'Yes' : 'No'}`,
  );
  if (report.engagement.transcriptSummary) {
    lines.push(`- **Transcript Summary:** ${report.engagement.transcriptSummary}`);
  }
  if (report.engagement.keyTakeaways.length > 0) {
    lines.push('- **Key Takeaways:**');
    for (const t of report.engagement.keyTakeaways) {
      lines.push(`  - ${t}`);
    }
  }
  lines.push('');

  if (report.ticketing && isPaidEventAnalytics(report.ticketing)) {
    const t = report.ticketing;
    lines.push('## Ticketing & Revenue');
    lines.push('');
    lines.push('| Metric | Value |');
    lines.push('|---|---|');
    lines.push(`| Data Source | ${mdCell(t.source)} (${t.includesHiddenTiers ? 'Includes hidden tiers' : 'Visible public tiers only'}) |`);
    lines.push(`| Active Tickets Sold | ${t.activeSold} (${t.paidTicketsSold} paid, ${t.freeOrCompTicketsSold} free/comp) |`);
    lines.push(`| Venue / Allocated Capacity | ${fmtNum(t.totalCapacity)} total / ${fmtNum(t.allocatedTierCapacity)} tier-allocated (${fmtNum(t.unallocatedBuffer)} buffer) |`);
    lines.push(`| Total Revenue | ${fmtMoney(t.totalRevenue, t.currency)} |`);
    lines.push(`| Avg Price (Overall / Paid) | ${fmtMoney(t.avgTicketPriceOverall, t.currency)} / ${fmtMoney(t.avgPaidTicketPrice, t.currency)} |`);
    lines.push(
      `| Promo Redemptions | ${t.promoRedemptionsUsed}${t.promoRedemptionsLimit !== null ? ` / ${t.promoRedemptionsLimit}` : ''}${t.promoUtilizationPct !== null ? ` (${t.promoUtilizationPct}%)` : ''} |`,
    );
    lines.push('');

    if (t.tiers.length > 0) {
      lines.push('### Ticket Tiers');
      lines.push('');
      lines.push('| Tier | Visibility | Price | Sold | Capacity | Fill % | Full / Disc / Comp | Revenue | Status |');
      lines.push('|---|---|---|---|---|---|---|---|---|');
      for (const tier of t.tiers) {
        lines.push(
          `| ${mdCell(tier.title)} | ${tier.visible ? 'Public' : 'Hidden'} | ${fmtMoney(tier.price, t.currency)} | ${tier.sold} | ${fmtNum(tier.capacity)} | ${fmtPct(tier.fillRatePct)} | ${tier.fullPriceSold} / ${tier.discountedSold} / ${tier.compSold} | ${fmtMoney(tier.estimatedRevenue, t.currency)} | ${mdCell(tier.status)} |`,
        );
      }
      lines.push('');
    }

    if (t.discountBuckets.length > 0) {
      lines.push('### Revenue by Discount Tier');
      lines.push('');
      lines.push('| Discount Tier | Tickets | Share | Revenue | Rev Share |');
      lines.push('|---|---|---|---|---|');
      for (const b of t.discountBuckets) {
        lines.push(
          `| ${mdCell(b.label)} | ${b.ticketsSold} | ${b.shareOfTicketsPct}% | ${fmtMoney(b.revenue, t.currency)} | ${b.shareOfRevenuePct}% |`,
        );
      }
      lines.push('');
    }

    if (t.promoCodes.length > 0) {
      lines.push('### Promo Codes');
      lines.push('');
      lines.push('| Code | Tier | Discount | Used | Limit | Utilization | Est. Revenue |');
      lines.push('|---|---|---|---|---|---|---|');
      for (const p of t.promoCodes) {
        lines.push(
          `| ${mdCell(p.code)} | ${mdCell(p.ticketTitle)} | ${p.discountPct}% | ${p.usedCount} | ${fmtNum(p.limitCount)} | ${fmtPct(p.utilizationPct)} | ${fmtMoney(p.estimatedRevenue, t.currency)} |`,
        );
      }
      lines.push('');
    }

    if (t.orders) {
      lines.push('### Order & Checkout Summary');
      lines.push('');
      lines.push(`- **Paid Orders:** ${t.orders.paidOrderCount} (${fmtMoney(t.orders.grossOrderRevenue, t.currency)})`);
      lines.push(`- **Open / Abandoned Checkouts:** ${t.orders.openAbandonedCount} (${fmtMoney(t.orders.openAbandonedValue, t.currency)})`);
      lines.push('');
    }
  }

  if (report.ticketing && !isPaidEventAnalytics(report.ticketing)) {
    const t = report.ticketing;
    lines.push('## Free Event Readiness & RSVP Tiers');
    lines.push('');
    lines.push('| Check | Status | Details |');
    lines.push('|---|---|---|');
    for (const item of buildCommunityReadinessChecklist(report)) {
      lines.push(`| ${mdCell(item.label)} | ${item.ready ? 'Ready' : 'Missing'} | ${mdCell(item.detail)} |`);
    }
    lines.push('');
    if (t.tiers.length > 0) {
      lines.push('### RSVP / Registration Tiers');
      lines.push('');
      lines.push('| Tier | Visibility | Registered | Capacity | Fill % | Status |');
      lines.push('|---|---|---|---|---|---|');
      for (const tier of t.tiers) {
        lines.push(
          `| ${mdCell(tier.title)} | ${tier.visible ? 'Public' : 'Hidden'} | ${tier.sold} | ${fmtNum(tier.capacity)} | ${fmtPct(tier.fillRatePct)} | ${mdCell(tier.status)} |`,
        );
      }
      lines.push('');
    }
  }

  if (report.forecast && isPaidEventAnalytics(report.ticketing)) {
    const f = report.forecast;
    const currency = report.ticketing?.currency ?? 'USD';
    lines.push('## Forecast & Strategy Playbook');
    lines.push('');
    lines.push(
      `- **As Of:** ${f.asOfDate} | **Event Date:** ${f.eventDate ?? 'N/A'} | **Days Remaining:** ${fmtNum(f.daysRemaining)} | **Velocity Source:** ${f.velocitySource}`,
    );
    lines.push(
      `- **Daily Pace (All / 7-day / OLS Slope):** ${fmtNum(f.avgDailyRateAll)}/day / ${fmtNum(f.avgDailyRate7d)}/day / ${f.olsSlopePerDay !== null ? `${f.olsSlopePerDay}` : 'N/A'}`,
    );
    lines.push('');

    if (f.scenarios.length > 0) {
      lines.push('### Scenarios');
      lines.push('');
      lines.push('| Scenario | Daily Rate | Projected Tickets | Projected Revenue | Capacity % | Caps Hit |');
      lines.push('|---|---|---|---|---|---|');
      for (const s of f.scenarios) {
        const caps = [
          s.cappedByTierLimits ? 'Tier Cap' : '',
          s.cappedByVenueCapacity ? 'Venue Cap' : '',
        ]
          .filter(Boolean)
          .join(', ') || 'None';
        lines.push(
          `| ${mdCell(s.label)} | ${s.projectedDailyRate}/day | ${s.projectedTickets} | ${fmtMoney(s.projectedRevenue, currency)} | ${fmtPct(s.projectedCapacityPct)} | ${caps} |`,
        );
      }
      lines.push('');
    }

    if (f.bottlenecks.length > 0) {
      lines.push('### Capacity Bottlenecks');
      lines.push('');
      for (const b of f.bottlenecks) {
        lines.push(`- ${b}`);
      }
      lines.push('');
    }

    if (f.weeklyMilestones.length > 0) {
      lines.push('### Weekly Trajectory Milestones');
      lines.push('');
      lines.push('| Date | Days Out | Conservative | Expected | Optimistic | Expected Revenue |');
      lines.push('|---|---|---|---|---|---|');
      for (const m of f.weeklyMilestones) {
        lines.push(
          `| ${m.date} | ${m.daysOut}d | ${m.conservativeTickets} | ${m.expectedTickets} | ${m.optimisticTickets} | ${fmtMoney(m.expectedRevenue, currency)} |`,
        );
      }
      lines.push('');
    }

    if (f.playbook.length > 0) {
      lines.push('### Strategy Playbook');
      lines.push('');
      for (const action of f.playbook) {
        const impactSuffix = action.impact ? ` _(${action.impact})_` : '';
        lines.push(`- **[${action.priority.toUpperCase()}] ${action.title}${impactSuffix}:** ${action.detail}`);
      }
      lines.push('');
    }
  }

  if (report.partners && report.partners.length > 0) {
    lines.push('## Partners & Sponsors');
    lines.push('');
    lines.push('| Name | Tier | URL |');
    lines.push('|---|---|---|');
    for (const p of report.partners) {
      lines.push(`| ${mdCell(p.name)} | ${mdCell(p.tier)} | ${mdCell(p.url)} |`);
    }
    lines.push('');
  }

  lines.push('## Highlights & Completeness');
  lines.push('');
  lines.push(`- **Completeness Score:** ${report.summary.completenessScorePct}%`);
  lines.push(
    `- **Missing Sections:** ${report.summary.missingSections.length > 0 ? report.summary.missingSections.join(', ') : 'None'}`,
  );
  for (const h of report.summary.highlights) {
    lines.push(`- ${h}`);
  }

  if (report.metadata.warnings.length > 0) {
    lines.push('');
    lines.push('## Warnings');
    lines.push('');
    for (const w of report.metadata.warnings) {
      lines.push(`- ${w}`);
    }
  }

  return lines.join('\n');
}

function formatChapterMarkdown(report: ChapterEventsReport): string {
  const lines: string[] = [];
  lines.push(
    `# Chapter Events Report: ${report.chapter.title ?? report.metadata.chapterRef}`,
  );
  lines.push('');
  lines.push(`- **Generated At:** ${report.metadata.generatedAt}`);
  lines.push(`- **Community URL:** ${report.metadata.communityUrl}`);
  lines.push(`- **Chapter Ref:** ${report.metadata.chapterRef}`);
  if (report.metadata.year !== undefined) {
    lines.push(`- **Year Filter:** ${report.metadata.year ?? 'All years'}`);
  }
  lines.push(`- **Sources Used:** ${report.metadata.sourcesUsed.join(', ')}`);
  lines.push('');

  lines.push('## Chapter Details');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('|---|---|');
  lines.push(`| Chapter ID | ${mdCell(report.chapter.id)} |`);
  lines.push(`| Title | ${mdCell(report.chapter.title)} |`);
  lines.push(`| Slug | ${mdCell(report.chapter.slug)} |`);
  lines.push(`| Location | ${mdCell(report.chapter.location)} |`);
  lines.push(`| URL | ${mdCell(report.chapter.url)} |`);
  lines.push('');

  lines.push('## Chapter Metrics');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('|---|---|');
  lines.push(`| Total Events | ${report.metrics.totalEvents} |`);
  lines.push(`| Total Registrations | ${fmtNum(report.metrics.totalRegistrations)} |`);
  lines.push(`| Total Checked In | ${fmtNum(report.metrics.totalCheckedIn)} |`);
  lines.push(
    `| Average Check-in Rate | ${fmtPct(report.metrics.averageCheckInRatePct)} |`,
  );
  lines.push(`| Total Unique Speakers | ${report.metrics.totalUniqueSpeakers} |`);
  lines.push(
    `| Total Co-host Collaborations | ${report.metrics.totalCohostCollaborations} |`,
  );
  lines.push(
    `| Average Completeness Score | ${report.metrics.averageCompletenessScorePct}% |`,
  );
  lines.push('');

  lines.push('## Events');
  lines.push('');
  if (report.events.length === 0) {
    lines.push('No events found for this chapter.');
  } else {
    lines.push(
      '| Event ID | Title | Format | Status | Start Date | Registered | Checked In | Check-in Rate | Co-hosts | Completeness |',
    );
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const ev of report.events) {
      lines.push(
        `| ${mdCell(ev.event.id)} | ${mdCell(ev.event.title)} | ${mdCell(ev.event.format)} | ${mdCell(ev.event.status)} | ${mdCell(ev.event.startDate)} | ${fmtNum(ev.attendance.registeredCount)} | ${fmtNum(ev.attendance.checkedInCount)} | ${fmtPct(ev.attendance.checkInRatePct)} | ${ev.cohosting.cohostCount} | ${ev.summary.completenessScorePct}% |`,
      );
    }
  }

  if (report.metadata.warnings.length > 0) {
    lines.push('');
    lines.push('## Warnings');
    lines.push('');
    for (const w of report.metadata.warnings) {
      lines.push(`- ${w}`);
    }
  }

  return lines.join('\n');
}

function escapeHtml(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) {
    return '';
  }
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSafeHttpUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (trimmed === '') {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function renderSafeUrlHtml(rawUrl: string | null | undefined): string {
  if (!rawUrl || rawUrl.trim() === '') {
    return 'N/A';
  }
  const safeUrl = getSafeHttpUrl(rawUrl);
  if (!safeUrl) {
    return escapeHtml(rawUrl);
  }
  const escaped = escapeHtml(safeUrl);
  return `<a href="${escaped}" rel="noopener noreferrer">${escaped}</a>`;
}

function htmlTextOrNa(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === '') {
    return 'N/A';
  }
  return escapeHtml(value);
}

const SHARED_HTML_STYLE = `:root {
  color-scheme: light dark;
  --g-blue: #1a73e8;
  --g-green: #1e8e3e;
  --g-yellow: #f9ab00;
  --g-red: #d93025;
  --bg: #f8f9fa;
  --surface: #ffffff;
  --surface-alt: #f1f3f4;
  --text: #202124;
  --muted: #5f6368;
  --border: #dadce0;
  --accent: var(--g-blue);
  --ok-bg: #e6f4ea;
  --ok-text: #137333;
  --ok-border: #1e8e3e;
  --warn-bg: #fef7e0;
  --warn-border: #f9ab00;
  --err-bg: #fce8e6;
  --err-border: #d93025;
}
@media (prefers-color-scheme: dark) {
  :root {
    --g-blue: #8ab4f8;
    --g-green: #81c995;
    --g-yellow: #fdd663;
    --g-red: #f28b82;
    --bg: #131314;
    --surface: #1e1f20;
    --surface-alt: #282a2c;
    --text: #e8eaed;
    --muted: #9aa0a6;
    --border: #3c4043;
    --accent: #8ab4f8;
    --ok-bg: rgba(129, 201, 149, 0.14);
    --ok-text: #a8dab5;
    --ok-border: #81c995;
    --warn-bg: rgba(253, 214, 99, 0.14);
    --warn-border: #fdd663;
    --err-bg: rgba(242, 139, 130, 0.14);
    --err-border: #f28b82;
  }
}
body {
  font-family: "Google Sans Text", "Google Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  margin: 0 auto;
  padding: 2rem 1.5rem 3rem;
  max-width: 1120px;
  line-height: 1.5;
  border-top: 4px solid var(--g-blue);
}
h1, h2, h3 {
  margin-top: 1.5rem;
  margin-bottom: 0.65rem;
  letter-spacing: -0.015em;
}
.meta {
  color: var(--muted);
  font-size: 0.95rem;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin: 0.75rem 0 1.25rem;
  background: var(--surface);
  font-variant-numeric: tabular-nums;
}
th, td {
  border: 1px solid var(--border);
  padding: 0.5625rem 0.875rem;
  text-align: left;
  vertical-align: top;
}
thead th {
  background: var(--surface-alt);
  font-weight: 700;
  font-size: 0.8125rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--muted);
}
a {
  color: var(--accent);
}
.warnings {
  border-left: 4px solid var(--warn-border);
  background: var(--warn-bg);
  padding: 0.75rem 1rem;
  border-radius: 10px;
}
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
  gap: 0.875rem;
  margin: 1rem 0 1.375rem;
}
.kpi-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-top: 3px solid var(--g-blue);
  border-radius: 12px;
  padding: 0.875rem 1rem;
}
.kpi-card:nth-child(4n+2) { border-top-color: var(--g-green); }
.kpi-card:nth-child(4n+3) { border-top-color: var(--g-yellow); }
.kpi-card:nth-child(4n+4) { border-top-color: var(--g-red); }
.kpi-label {
  margin: 0;
  font-size: 0.8rem;
  color: var(--muted);
  font-weight: 600;
}
.kpi-value {
  margin: 0.25rem 0 0;
  font-size: 1.25rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.kpi-sub {
  margin: 0.2rem 0 0;
  font-size: 0.8rem;
  color: var(--muted);
}
.chart-box {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 1rem;
  margin: 0.75rem 0 1.25rem;
}
.chart-box svg {
  width: 100%;
  height: auto;
  display: block;
}
.playbook-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
  gap: 0.875rem;
  margin: 0.75rem 0 1.25rem;
}
.playbook-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-left-width: 4px;
  border-radius: 12px;
  padding: 0.875rem 1rem;
}
.priority-critical { border-left-color: var(--err-border); }
.priority-high { border-left-color: var(--warn-border); }
.priority-medium { border-left-color: var(--accent); }
.priority-info { border-left-color: var(--ok-border); }
.badge-pill {
  display: inline-block;
  padding: 0.15rem 0.55rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  border: 1px solid var(--border);
  background: var(--surface-alt);
}
.svg-track { fill: var(--muted); opacity: 0.28; }
.svg-gridline { stroke: var(--muted); stroke-width: 1; opacity: 0.25; }
.svg-axis-label { fill: currentColor; opacity: 0.78; }
.svg-series-cap { stroke: var(--g-red); stroke-width: 1.5; stroke-dasharray: 6 4; }
.svg-series-cap-label { fill: var(--g-red); }
.svg-series-history { fill: none; stroke: var(--g-blue); stroke-width: 2.5; }
.svg-series-history-dot { fill: var(--g-blue); }
.svg-series-conservative { fill: none; stroke: var(--muted); stroke-width: 2; stroke-dasharray: 4 4; }
.svg-series-expected { fill: none; stroke: var(--g-green); stroke-width: 2.5; stroke-dasharray: 6 3; }
.svg-series-optimistic { fill: none; stroke: var(--g-yellow); stroke-width: 2; stroke-dasharray: 3 3; }
.svg-fill-info { fill: var(--g-blue); }
.svg-fill-ok { fill: var(--g-green); }
.svg-fill-warn { fill: var(--g-yellow); }
.svg-fill-err { fill: var(--g-red); }
.svg-fill-muted { fill: var(--muted); }
@media (forced-colors: active) {
  .svg-gridline { stroke: GrayText; }
  .svg-track { fill: GrayText; }
  .svg-series-history, .svg-series-expected, .svg-series-optimistic, .svg-series-cap { stroke: Highlight; }
  .svg-series-conservative { stroke: CanvasText; }
  .svg-series-history-dot, .svg-series-cap-label, .svg-fill-info, .svg-fill-ok, .svg-fill-warn, .svg-fill-err { fill: Highlight; }
  .svg-fill-muted { fill: GrayText; }
}`;

function wrapHtmlDocument(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="text-scale" content="scale">
  <title>${escapeHtml(title)}</title>
  <style>${SHARED_HTML_STYLE}</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

function buildProgressBarSvg(pct: number, fillClass: string, label: string): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const widthPx = Math.round((clamped / 100) * 180);
  return `<svg viewBox="0 0 180 12" width="180" height="12" role="img" aria-label="${escapeHtml(label)}"><rect x="0" y="0" width="180" height="12" rx="4" class="svg-track"/><rect x="0" y="0" width="${widthPx}" height="12" rx="4" class="${fillClass}"/></svg>`;
}

function buildForecastTrajectorySvg(report: EventReport): string {
  const f = report.forecast;
  const t = report.ticketing;
  if (!f || (f.dailyHistory.length === 0 && f.scenarios.length === 0)) {
    return '';
  }

  const width = 760;
  const height = 240;
  const padL = 52;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const history = f.dailyHistory;
  const milestones = f.weeklyMilestones;
  const activeSold = t?.activeSold ?? report.attendance.registeredCount ?? 0;
  const capacity = t?.totalCapacity ?? report.attendance.capacity ?? 0;
  const maxScenarioTickets = f.scenarios.reduce((m, s) => Math.max(m, s.projectedTickets), 0);
  const maxVal = Math.max(10, activeSold, capacity, maxScenarioTickets);
  const yMax = Math.ceil(maxVal * 1.1);

  const parseDayMs = (iso: string): number => {
    const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00.000Z`);
    return Number.isFinite(ms) ? ms : 0;
  };
  const MS_PER_DAY = 86_400_000;
  const startDayMs =
    history.length > 0
      ? parseDayMs(history[0]!.date)
      : parseDayMs(f.asOfDate);
  const anchorDayMs =
    history.length > 0
      ? parseDayMs(history[history.length - 1]!.date)
      : startDayMs;
  const endDayMs =
    milestones.length > 0
      ? parseDayMs(milestones[milestones.length - 1]!.date)
      : f.eventDate
        ? parseDayMs(f.eventDate)
        : anchorDayMs;
  const spanDays = Math.max(1, (endDayMs - startDayMs) / MS_PER_DAY);
  const xForDate = (iso: string): number => {
    const offsetDays = Math.max(0, (parseDayMs(iso) - startDayMs) / MS_PER_DAY);
    return Math.round(padL + Math.min(1, offsetDays / spanDays) * plotW);
  };
  const anchorDateIso =
    history.length > 0 ? history[history.length - 1]!.date : f.asOfDate;
  const yForVal = (val: number): number =>
    Math.round(padT + plotH - (Math.max(0, val) / yMax) * plotH);

  const svgParts: string[] = [];
  svgParts.push(
    `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Registration history and forecast trajectory">`,
  );

  // Horizontal gridlines
  for (let i = 0; i <= 4; i += 1) {
    const val = Math.round((yMax * i) / 4);
    const y = yForVal(val);
    svgParts.push(
      `<line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" class="svg-gridline"/>`,
    );
    svgParts.push(
      `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" class="svg-axis-label">${val}</text>`,
    );
  }

  // Venue capacity line
  if (capacity > 0) {
    const capY = yForVal(capacity);
    svgParts.push(
      `<line x1="${padL}" y1="${capY}" x2="${width - padR}" y2="${capY}" class="svg-series-cap"/>`,
    );
    svgParts.push(
      `<text x="${width - padR}" y="${Math.max(12, capY - 5)}" text-anchor="end" font-size="11" class="svg-series-cap-label">Capacity: ${capacity}</text>`,
    );
  }

  if (history.length > 0) {
    const pts = history
      .map((pt) => `${xForDate(pt.date)},${yForVal(pt.cumulative)}`)
      .join(' ');
    svgParts.push(
      `<polyline class="svg-series-history" points="${pts}"/>`,
    );
    const lastPt = history[history.length - 1]!;
    svgParts.push(
      `<circle cx="${xForDate(lastPt.date)}" cy="${yForVal(lastPt.cumulative)}" r="4" class="svg-series-history-dot"/>`,
    );
  }

  if (milestones.length > 0) {
    const anchorYVal = history.length > 0 ? history[history.length - 1]!.cumulative : activeSold;
    const anchorCoord = `${xForDate(anchorDateIso)},${yForVal(anchorYVal)}`;
    const makePath = (getter: (m: (typeof milestones)[number]) => number): string =>
      [
        anchorCoord,
        ...milestones.map((m) => `${xForDate(m.date)},${yForVal(getter(m))}`),
      ].join(' ');

    svgParts.push(
      `<polyline class="svg-series-conservative" points="${makePath((m) => m.conservativeTickets)}"/>`,
    );
    svgParts.push(
      `<polyline class="svg-series-expected" points="${makePath((m) => m.expectedTickets)}"/>`,
    );
    svgParts.push(
      `<polyline class="svg-series-optimistic" points="${makePath((m) => m.optimisticTickets)}"/>`,
    );
  }

  const startLabel = history[0]?.date ?? f.asOfDate;
  const endLabel =
    milestones.length > 0
      ? milestones[milestones.length - 1]!.date
      : f.eventDate ?? f.asOfDate;
  svgParts.push(
    `<text x="${padL}" y="${height - 8}" text-anchor="start" font-size="11" class="svg-axis-label">${escapeHtml(startLabel)}</text>`,
  );
  svgParts.push(
    `<text x="${width - padR}" y="${height - 8}" text-anchor="end" font-size="11" class="svg-axis-label">${escapeHtml(endLabel)}</text>`,
  );
  svgParts.push('</svg>');

  return `<div class="chart-box">${svgParts.join('')}</div>`;
}

function formatEventHtml(report: EventReport): string {
  const title = `Event Report: ${report.event.title || report.event.id}`;
  const parts: string[] = [];

  parts.push(`<h1>${escapeHtml(title)}</h1>`);
  parts.push(
    `<p class="meta">Generated: ${escapeHtml(report.metadata.generatedAt)} | Community: ${renderSafeUrlHtml(report.metadata.communityUrl)} | Sources: ${escapeHtml(report.metadata.sourcesUsed.join(', '))}</p>`,
  );

  if (report.ticketing && isPaidEventAnalytics(report.ticketing)) {
    const t = report.ticketing;
    const expected = report.forecast?.scenarios.find((s) => s.id === 'expected');
    parts.push('<div class="kpi-grid">');
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Total Revenue</p><p class="kpi-value">${escapeHtml(fmtMoney(t.totalRevenue, t.currency))}</p><p class="kpi-sub">${escapeHtml(t.source)}</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Active Tickets Sold</p><p class="kpi-value">${t.activeSold}${t.totalCapacity !== null ? ` / ${t.totalCapacity}` : ''}</p><p class="kpi-sub">${t.paidTicketsSold} paid, ${t.freeOrCompTicketsSold} free/comp</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Expected Forecast</p><p class="kpi-value">${expected ? `${expected.projectedTickets} (${escapeHtml(fmtMoney(expected.projectedRevenue, t.currency))})` : 'N/A'}</p><p class="kpi-sub">${report.forecast?.daysRemaining !== null && report.forecast?.daysRemaining !== undefined ? `${report.forecast.daysRemaining}d remaining` : 'Schedule pending'}</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Avg Paid Price</p><p class="kpi-value">${escapeHtml(fmtMoney(t.avgPaidTicketPrice, t.currency))}</p><p class="kpi-sub">Overall: ${escapeHtml(fmtMoney(t.avgTicketPriceOverall, t.currency))}</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Promo Redemptions</p><p class="kpi-value">${t.promoRedemptionsUsed}${t.promoRedemptionsLimit !== null ? ` / ${t.promoRedemptionsLimit}` : ''}</p><p class="kpi-sub">${t.promoUtilizationPct !== null ? `${t.promoUtilizationPct}% utilized` : `${t.promoCodes.length} code(s)`}</p></div>`,
    );
    parts.push('</div>');
  } else {
    parts.push('<div class="kpi-grid">');
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Event Type</p><p class="kpi-value">Free Community</p><p class="kpi-sub">${escapeHtml(report.event.format)}</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Registered / Capacity</p><p class="kpi-value">${escapeHtml(fmtNum(report.attendance.registeredCount))}${report.attendance.capacity !== null ? ` / ${report.attendance.capacity}` : ''}</p><p class="kpi-sub">${escapeHtml(fmtPct(report.attendance.capacityUtilizationPct))} full</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Checked In</p><p class="kpi-value">${escapeHtml(fmtNum(report.attendance.checkedInCount))}</p><p class="kpi-sub">${report.attendance.checkInRatePct !== null ? `${report.attendance.checkInRatePct}% check-in rate` : escapeHtml(report.attendance.source)}</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">No-Shows</p><p class="kpi-value">${escapeHtml(fmtNum(report.attendance.noShowCount))}</p><p class="kpi-sub">${report.cohosting.cohostCount} co-host chapter(s)</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Program</p><p class="kpi-value">${report.speakers.totalCount} speakers</p><p class="kpi-sub">${report.agenda.totalSessions} session(s)</p></div>`,
    );
    parts.push(
      `<div class="kpi-card"><p class="kpi-label">Readiness</p><p class="kpi-value">${report.summary.completenessScorePct}%</p><p class="kpi-sub">${report.summary.missingSections.length} missing section(s)</p></div>`,
    );
    parts.push('</div>');
  }

  parts.push('<h2>Event Overview</h2>');
  parts.push('<table><thead><tr><th scope="col">Field</th><th scope="col">Value</th></tr></thead><tbody>');
  parts.push(`<tr><th scope="row">Event ID</th><td>${escapeHtml(report.event.id)}</td></tr>`);
  parts.push(`<tr><th scope="row">Title</th><td>${htmlTextOrNa(report.event.title)}</td></tr>`);
  parts.push(`<tr><th scope="row">Status</th><td>${htmlTextOrNa(report.event.status)}</td></tr>`);
  parts.push(`<tr><th scope="row">Event Type</th><td>${htmlTextOrNa(report.event.eventType)}</td></tr>`);
  parts.push(`<tr><th scope="row">Format</th><td>${escapeHtml(report.event.format)}</td></tr>`);
  parts.push(`<tr><th scope="row">Start Date</th><td>${htmlTextOrNa(report.event.startDate)}</td></tr>`);
  parts.push(`<tr><th scope="row">End Date</th><td>${htmlTextOrNa(report.event.endDate)}</td></tr>`);
  parts.push(`<tr><th scope="row">Duration (min)</th><td>${escapeHtml(fmtNum(report.event.durationMinutes))}</td></tr>`);
  parts.push(`<tr><th scope="row">Timezone</th><td>${htmlTextOrNa(report.event.timezone)}</td></tr>`);
  parts.push(`<tr><th scope="row">Venue</th><td>${htmlTextOrNa(report.event.venueName)}</td></tr>`);
  parts.push(`<tr><th scope="row">Location</th><td>${htmlTextOrNa(report.event.location)}</td></tr>`);
  parts.push(`<tr><th scope="row">URL</th><td>${renderSafeUrlHtml(report.event.url)}</td></tr>`);
  parts.push('</tbody></table>');

  parts.push('<h2>Chapter</h2>');
  parts.push('<table><thead><tr><th scope="col">Field</th><th scope="col">Value</th></tr></thead><tbody>');
  parts.push(`<tr><th scope="row">Chapter ID</th><td>${htmlTextOrNa(report.chapter.id)}</td></tr>`);
  parts.push(`<tr><th scope="row">Title</th><td>${htmlTextOrNa(report.chapter.title)}</td></tr>`);
  parts.push(`<tr><th scope="row">Slug</th><td>${htmlTextOrNa(report.chapter.slug)}</td></tr>`);
  parts.push(`<tr><th scope="row">Location</th><td>${htmlTextOrNa(report.chapter.location)}</td></tr>`);
  parts.push(`<tr><th scope="row">URL</th><td>${renderSafeUrlHtml(report.chapter.url)}</td></tr>`);
  parts.push('</tbody></table>');

  parts.push('<h2>Attendance &amp; Capacity</h2>');
  parts.push('<table><thead><tr><th scope="col">Metric</th><th scope="col">Value</th></tr></thead><tbody>');
  parts.push(`<tr><th scope="row">Registered</th><td>${escapeHtml(fmtNum(report.attendance.registeredCount))}</td></tr>`);
  parts.push(`<tr><th scope="row">Capacity</th><td>${escapeHtml(fmtNum(report.attendance.capacity))}</td></tr>`);
  parts.push(`<tr><th scope="row">Capacity Utilization</th><td>${escapeHtml(fmtPct(report.attendance.capacityUtilizationPct))}</td></tr>`);
  parts.push(`<tr><th scope="row">Checked In</th><td>${escapeHtml(fmtNum(report.attendance.checkedInCount))}</td></tr>`);
  parts.push(`<tr><th scope="row">Check-in Rate</th><td>${escapeHtml(fmtPct(report.attendance.checkInRatePct))}</td></tr>`);
  parts.push(`<tr><th scope="row">No-Shows</th><td>${escapeHtml(fmtNum(report.attendance.noShowCount))}</td></tr>`);
  parts.push(`<tr><th scope="row">Source</th><td>${escapeHtml(report.attendance.source)}</td></tr>`);
  parts.push('</tbody></table>');

  parts.push('<h2>Speakers</h2>');
  parts.push(
    `<p>Total: ${report.speakers.totalCount} (${report.speakers.withBioCount} with bio) | Companies: ${
      report.speakers.companiesRepresented.length > 0
        ? escapeHtml(report.speakers.companiesRepresented.join(', '))
        : 'None'
    }</p>`,
  );
  if (report.speakers.items.length > 0) {
    parts.push(
      '<table><thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Company</th><th scope="col">Role</th></tr></thead><tbody>',
    );
    for (const s of report.speakers.items) {
      parts.push(
        `<tr><td>${htmlTextOrNa(s.name)}</td><td>${htmlTextOrNa(s.title)}</td><td>${htmlTextOrNa(s.company)}</td><td>${htmlTextOrNa(s.role)}</td></tr>`,
      );
    }
    parts.push('</tbody></table>');
  }

  parts.push('<h2>Agenda</h2>');
  parts.push(
    `<p>Sessions: ${report.agenda.totalSessions} | Scheduled Minutes: ${escapeHtml(fmtNum(report.agenda.totalScheduledMinutes))} | Stages: ${
      report.agenda.stages.length > 0 ? escapeHtml(report.agenda.stages.join(', ')) : 'None'
    }</p>`,
  );
  if (report.agenda.items.length > 0) {
    parts.push(
      '<table><thead><tr><th scope="col">Title</th><th scope="col">Start</th><th scope="col">End</th><th scope="col">Duration (min)</th><th scope="col">Stage</th><th scope="col">Speakers</th></tr></thead><tbody>',
    );
    for (const item of report.agenda.items) {
      parts.push(
        `<tr><td>${htmlTextOrNa(item.title)}</td><td>${htmlTextOrNa(item.startTime)}</td><td>${htmlTextOrNa(item.endTime)}</td><td>${escapeHtml(fmtNum(item.durationMinutes ?? null))}</td><td>${htmlTextOrNa(item.stage)}</td><td>${htmlTextOrNa(item.speakers.join(', '))}</td></tr>`,
      );
    }
    parts.push('</tbody></table>');
  }

  parts.push('<h2>Co-hosting</h2>');
  parts.push(
    `<p>Allows Co-hosting: ${report.cohosting.allowsCohosting ? 'Yes' : 'No'} | Co-host Count: ${report.cohosting.cohostCount} | Total Co-host Registrations: ${escapeHtml(fmtNum(report.cohosting.totalCohostRegistrations))}</p>`,
  );
  if (report.cohosting.cohostedChapters.length > 0) {
    parts.push(
      '<table><thead><tr><th scope="col">ID</th><th scope="col">Chapter ID</th><th scope="col">Chapter Title</th><th scope="col">Slug</th><th scope="col">Registrations</th></tr></thead><tbody>',
    );
    for (const ch of report.cohosting.cohostedChapters) {
      parts.push(
        `<tr><td>${htmlTextOrNa(ch.id)}</td><td>${htmlTextOrNa(ch.chapterId)}</td><td>${htmlTextOrNa(ch.chapterTitle)}</td><td>${htmlTextOrNa(ch.chapterSlug)}</td><td>${escapeHtml(fmtNum(ch.registrationCount ?? null))}</td></tr>`,
      );
    }
    parts.push('</tbody></table>');
  }

  parts.push('<h2>Engagement &amp; Transcript</h2>');
  parts.push(
    `<p>Moderation Pending: ${escapeHtml(fmtNum(report.engagement.moderationPendingCount))} | Transcript Available: ${report.engagement.transcriptAvailable ? 'Yes' : 'No'}</p>`,
  );
  if (report.engagement.transcriptSummary) {
    parts.push(`<p>${escapeHtml(report.engagement.transcriptSummary)}</p>`);
  }
  if (report.engagement.keyTakeaways.length > 0) {
    parts.push('<ul>');
    for (const t of report.engagement.keyTakeaways) {
      parts.push(`<li>${escapeHtml(t)}</li>`);
    }
    parts.push('</ul>');
  }

  if (report.ticketing && isPaidEventAnalytics(report.ticketing)) {
    const t = report.ticketing;
    parts.push('<h2>Ticketing &amp; Revenue</h2>');
    parts.push(
      `<p class="meta">Source: ${escapeHtml(t.source)} (${t.includesHiddenTiers ? 'Includes hidden tiers' : 'Public visible tiers only'}) | Allocated Capacity: ${escapeHtml(fmtNum(t.allocatedTierCapacity))} / ${escapeHtml(fmtNum(t.totalCapacity))} (${escapeHtml(fmtNum(t.unallocatedBuffer))} unallocated buffer)</p>`,
    );
    if (t.tiers.length > 0) {
      parts.push(
        '<table><thead><tr><th scope="col">Tier</th><th scope="col">Visibility</th><th scope="col">Price</th><th scope="col">Sold / Cap</th><th scope="col">Fill Bar</th><th scope="col">Mix (Full/Disc/Comp)</th><th scope="col">Est. Revenue</th><th scope="col">Status</th></tr></thead><tbody>',
      );
      for (const tier of t.tiers) {
        const fillClass =
          tier.status === 'sold-out'
            ? 'svg-fill-err'
            : tier.status === 'near-capacity'
              ? 'svg-fill-warn'
              : 'svg-fill-ok';
        const barHtml =
          tier.fillRatePct !== null
            ? buildProgressBarSvg(tier.fillRatePct, fillClass, `${tier.title} ${tier.fillRatePct}%`)
            : 'Unlimited';
        parts.push(
          `<tr><td>${escapeHtml(tier.title)}</td><td>${tier.visible ? 'Public' : 'Hidden'}</td><td>${escapeHtml(fmtMoney(tier.price, t.currency))}</td><td>${tier.sold} / ${escapeHtml(fmtNum(tier.capacity))}${tier.fillRatePct !== null ? ` (${tier.fillRatePct}%)` : ''}</td><td>${barHtml}</td><td>${tier.fullPriceSold} / ${tier.discountedSold} / ${tier.compSold}</td><td>${escapeHtml(fmtMoney(tier.estimatedRevenue, t.currency))}</td><td><span class="badge-pill">${escapeHtml(tier.status)}</span></td></tr>`,
        );
      }
      parts.push('</tbody></table>');
    }

    if (t.discountBuckets.length > 0) {
      parts.push('<h3>Revenue &amp; Tickets by Discount Rate</h3>');
      parts.push(
        '<table><thead><tr><th scope="col">Discount Tier</th><th scope="col">Tickets</th><th scope="col">Ticket Share</th><th scope="col">Revenue</th><th scope="col">Revenue Bar</th></tr></thead><tbody>',
      );
      for (const b of t.discountBuckets) {
        parts.push(
          `<tr><td>${escapeHtml(b.label)}</td><td>${b.ticketsSold}</td><td>${b.shareOfTicketsPct}%</td><td>${escapeHtml(fmtMoney(b.revenue, t.currency))} (${b.shareOfRevenuePct}%)</td><td>${buildProgressBarSvg(b.shareOfRevenuePct, 'svg-fill-info', `${b.label} ${b.shareOfRevenuePct}%`)}</td></tr>`,
        );
      }
      parts.push('</tbody></table>');
    }

    if (t.promoCodes.length > 0) {
      parts.push('<h3>Promo Codes</h3>');
      parts.push(
        '<table><thead><tr><th scope="col">Code</th><th scope="col">Tier</th><th scope="col">Discount</th><th scope="col">Used / Limit</th><th scope="col">Utilization</th><th scope="col">Est. Revenue</th></tr></thead><tbody>',
      );
      for (const p of t.promoCodes) {
        parts.push(
          `<tr><td><code>${escapeHtml(p.code)}</code></td><td>${htmlTextOrNa(p.ticketTitle)}</td><td>${p.discountPct}%</td><td>${p.usedCount} / ${escapeHtml(fmtNum(p.limitCount))}</td><td>${escapeHtml(fmtPct(p.utilizationPct))}</td><td>${escapeHtml(fmtMoney(p.estimatedRevenue, t.currency))}</td></tr>`,
        );
      }
      parts.push('</tbody></table>');
    }

    if (t.orders) {
      parts.push(
        `<p><strong>Orders:</strong> ${t.orders.paidOrderCount} paid (${escapeHtml(fmtMoney(t.orders.grossOrderRevenue, t.currency))}) | ${t.orders.openAbandonedCount} open/abandoned (${escapeHtml(fmtMoney(t.orders.openAbandonedValue, t.currency))})</p>`,
      );
    }
  }

  if (report.ticketing && !isPaidEventAnalytics(report.ticketing)) {
    const t = report.ticketing;
    parts.push('<h2>Community Readiness Checklist</h2>');
    parts.push('<table><thead><tr><th scope="col">Check</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead><tbody>');
    for (const item of buildCommunityReadinessChecklist(report)) {
      parts.push(
        `<tr><th scope="row">${escapeHtml(item.label)}</th><td>${item.ready ? 'Ready' : 'Missing'}</td><td>${escapeHtml(item.detail)}</td></tr>`,
      );
    }
    parts.push('</tbody></table>');
    if (t.tiers.length > 0) {
      parts.push('<h2>RSVP / Registration Tiers</h2>');
      parts.push('<table><thead><tr><th scope="col">Tier</th><th scope="col">Visibility</th><th scope="col">Registered / Cap</th><th scope="col">Fill %</th><th scope="col">Status</th></tr></thead><tbody>');
      for (const tier of t.tiers) {
        parts.push(
          `<tr><td>${escapeHtml(tier.title)}</td><td>${tier.visible ? 'Public' : 'Hidden'}</td><td>${tier.sold} / ${escapeHtml(fmtNum(tier.capacity))}</td><td>${escapeHtml(fmtPct(tier.fillRatePct))}</td><td>${escapeHtml(tier.status)}</td></tr>`,
        );
      }
      parts.push('</tbody></table>');
    }
  }

  if (report.forecast && isPaidEventAnalytics(report.ticketing)) {
    const f = report.forecast;
    const currency = report.ticketing?.currency ?? 'USD';
    parts.push('<h2>Forecast &amp; Strategy</h2>');
    parts.push(
      `<p class="meta">As Of: ${escapeHtml(f.asOfDate)} | Event Date: ${htmlTextOrNa(f.eventDate)} | Days Remaining: ${escapeHtml(fmtNum(f.daysRemaining))} | Pace Source: ${escapeHtml(f.velocitySource)} | All-time / 7d Rate: ${escapeHtml(fmtNum(f.avgDailyRateAll))} / ${escapeHtml(fmtNum(f.avgDailyRate7d))} per day</p>`,
    );

    const chartSvg = buildForecastTrajectorySvg(report);
    if (chartSvg) {
      parts.push(chartSvg);
    }

    if (f.scenarios.length > 0) {
      parts.push(
        '<table><thead><tr><th scope="col">Scenario</th><th scope="col">Daily Rate</th><th scope="col">Projected Tickets</th><th scope="col">Projected Revenue</th><th scope="col">Capacity %</th><th scope="col">Cap Constraints</th></tr></thead><tbody>',
      );
      for (const s of f.scenarios) {
        const caps = [
          s.cappedByTierLimits ? 'Tier Cap' : '',
          s.cappedByVenueCapacity ? 'Venue Cap' : '',
        ]
          .filter(Boolean)
          .join(', ') || 'None';
        parts.push(
          `<tr><td>${escapeHtml(s.label)}</td><td>${s.projectedDailyRate}/day</td><td>${s.projectedTickets}</td><td>${escapeHtml(fmtMoney(s.projectedRevenue, currency))}</td><td>${escapeHtml(fmtPct(s.projectedCapacityPct))}</td><td>${escapeHtml(caps)}</td></tr>`,
        );
      }
      parts.push('</tbody></table>');
    }

    if (f.playbook.length > 0) {
      parts.push('<h3>Strategy Playbook</h3><div class="playbook-grid">');
      for (const action of f.playbook) {
        const safePriority = ['critical', 'high', 'medium', 'info'].includes(action.priority)
          ? action.priority
          : 'info';
        parts.push(
          `<div class="playbook-card priority-${safePriority}"><p><span class="badge-pill">${escapeHtml(action.priority.toUpperCase())}</span> <strong>${escapeHtml(action.title)}</strong>${action.impact ? ` (${escapeHtml(action.impact)})` : ''}</p><p class="meta">${escapeHtml(action.detail)}</p></div>`,
        );
      }
      parts.push('</div>');
    }
  }

  if (report.partners && report.partners.length > 0) {
    parts.push('<h2>Partners &amp; Sponsors</h2>');
    parts.push('<table><thead><tr><th scope="col">Name</th><th scope="col">Tier</th><th scope="col">URL</th></tr></thead><tbody>');
    for (const p of report.partners) {
      parts.push(
        `<tr><td>${escapeHtml(p.name)}</td><td>${htmlTextOrNa(p.tier)}</td><td>${renderSafeUrlHtml(p.url)}</td></tr>`,
      );
    }
    parts.push('</tbody></table>');
  }

  parts.push('<h2>Summary &amp; Completeness</h2>');
  parts.push(
    `<p>Completeness Score: ${report.summary.completenessScorePct}% | Missing Sections: ${
      report.summary.missingSections.length > 0
        ? escapeHtml(report.summary.missingSections.join(', '))
        : 'None'
    }</p>`,
  );
  parts.push('<ul>');
  for (const h of report.summary.highlights) {
    parts.push(`<li>${escapeHtml(h)}</li>`);
  }
  parts.push('</ul>');

  if (report.metadata.warnings.length > 0) {
    parts.push('<div class="warnings"><h2>Warnings</h2><ul>');
    for (const w of report.metadata.warnings) {
      parts.push(`<li>${escapeHtml(w)}</li>`);
    }
    parts.push('</ul></div>');
  }

  return wrapHtmlDocument(title, parts.join('\n'));
}

function formatChapterHtml(report: ChapterEventsReport): string {
  const title = `Chapter Events Report: ${report.chapter.title ?? report.metadata.chapterRef}`;
  const parts: string[] = [];

  parts.push(`<h1>${escapeHtml(title)}</h1>`);
  const yearMeta =
    typeof report.metadata.year === 'number' ? ` | Year: ${report.metadata.year}` : '';
  parts.push(
    `<p class="meta">Generated: ${escapeHtml(report.metadata.generatedAt)} | Community: ${renderSafeUrlHtml(report.metadata.communityUrl)}${yearMeta} | Sources: ${escapeHtml(report.metadata.sourcesUsed.join(', '))}</p>`,
  );

  parts.push('<h2>Chapter Details</h2>');
  parts.push('<table><thead><tr><th scope="col">Field</th><th scope="col">Value</th></tr></thead><tbody>');
  parts.push(`<tr><th scope="row">Chapter ID</th><td>${htmlTextOrNa(report.chapter.id)}</td></tr>`);
  parts.push(`<tr><th scope="row">Title</th><td>${htmlTextOrNa(report.chapter.title)}</td></tr>`);
  parts.push(`<tr><th scope="row">Slug</th><td>${htmlTextOrNa(report.chapter.slug)}</td></tr>`);
  parts.push(`<tr><th scope="row">Location</th><td>${htmlTextOrNa(report.chapter.location)}</td></tr>`);
  parts.push(`<tr><th scope="row">URL</th><td>${renderSafeUrlHtml(report.chapter.url)}</td></tr>`);
  parts.push('</tbody></table>');

  parts.push('<h2>Rollup Metrics</h2>');
  parts.push('<table><thead><tr><th scope="col">Metric</th><th scope="col">Value</th></tr></thead><tbody>');
  parts.push(`<tr><th scope="row">Total Events</th><td>${report.metrics.totalEvents}</td></tr>`);
  parts.push(`<tr><th scope="row">Total Registrations</th><td>${escapeHtml(fmtNum(report.metrics.totalRegistrations))}</td></tr>`);
  parts.push(`<tr><th scope="row">Total Checked In</th><td>${escapeHtml(fmtNum(report.metrics.totalCheckedIn))}</td></tr>`);
  parts.push(`<tr><th scope="row">Average Check-in Rate</th><td>${escapeHtml(fmtPct(report.metrics.averageCheckInRatePct))}</td></tr>`);
  parts.push(`<tr><th scope="row">Total Unique Speakers</th><td>${report.metrics.totalUniqueSpeakers}</td></tr>`);
  parts.push(`<tr><th scope="row">Total Co-host Collaborations</th><td>${report.metrics.totalCohostCollaborations}</td></tr>`);
  parts.push(`<tr><th scope="row">Average Completeness Score</th><td>${report.metrics.averageCompletenessScorePct}%</td></tr>`);
  parts.push('</tbody></table>');

  parts.push('<h2>Events</h2>');
  if (report.events.length === 0) {
    parts.push('<p>No events found for this chapter.</p>');
  } else {
    parts.push(
      '<table><thead><tr><th scope="col">ID</th><th scope="col">Title</th><th scope="col">URL</th><th scope="col">Format</th><th scope="col">Status</th><th scope="col">Start Date</th><th scope="col">Registered</th><th scope="col">Checked In</th><th scope="col">Check-in Rate</th><th scope="col">Completeness</th></tr></thead><tbody>',
    );
    for (const ev of report.events) {
      parts.push(
        `<tr><td>${escapeHtml(ev.event.id)}</td><td>${htmlTextOrNa(ev.event.title)}</td><td>${renderSafeUrlHtml(ev.event.url)}</td><td>${escapeHtml(ev.event.format)}</td><td>${htmlTextOrNa(ev.event.status)}</td><td>${htmlTextOrNa(ev.event.startDate)}</td><td>${escapeHtml(fmtNum(ev.attendance.registeredCount))}</td><td>${escapeHtml(fmtNum(ev.attendance.checkedInCount))}</td><td>${escapeHtml(fmtPct(ev.attendance.checkInRatePct))}</td><td>${ev.summary.completenessScorePct}%</td></tr>`,
      );
    }
    parts.push('</tbody></table>');
  }

  if (report.metadata.warnings.length > 0) {
    parts.push('<div class="warnings"><h2>Warnings</h2><ul>');
    for (const w of report.metadata.warnings) {
      parts.push(`<li>${escapeHtml(w)}</li>`);
    }
    parts.push('</ul></div>');
  }

  return wrapHtmlDocument(title, parts.join('\n'));
}

export function formatEventReport(
  report: EventReport,
  format: ReportFormat,
): string {
  assertValidFormat(format);

  switch (format) {
    case 'json':
      return JSON.stringify(report, null, 2);
    case 'markdown':
      return formatEventMarkdown(report);
    case 'csv':
      return [CSV_REPORT_HEADERS.join(','), eventReportToCsvRow(report)].join('\r\n');
    case 'html':
      return formatEventHtml(report);
  }
}

export function formatChapterReport(
  report: ChapterEventsReport,
  format: ReportFormat,
): string {
  assertValidFormat(format);

  switch (format) {
    case 'json':
      return JSON.stringify(report, null, 2);
    case 'markdown':
      return formatChapterMarkdown(report);
    case 'csv':
      return [
        CSV_REPORT_HEADERS.join(','),
        ...report.events.map((ev) => eventReportToCsvRow(ev)),
      ].join('\r\n');
    case 'html':
      return formatChapterHtml(report);
  }
}
