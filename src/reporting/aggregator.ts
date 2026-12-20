import { assertCommunityUrl, type AppConfig } from '../config/config.js';
import type { OrganizerWorkflowService } from '../mcp/workflows.js';
import type {
  BevyOrganizerApiClient,
  OrganizerEventData,
} from '../organizer-api/client.js';
import type { BevyPublicClient } from '../public-api/client.js';
import { ConfigError } from '../shared/errors.js';
import type {
  AnalyticsDashboardSummary,
  AttendanceSummary,
  BevyAgendaItem,
  BevyChapter,
  BevyCohostedEvent,
  BevyEvent,
  ChapterEventsReport,
  EventReport,
  EventSnapshot,
  ReportSource,
} from '../shared/types.js';
import { computeEventTicketingAndForecast } from './analytics.js';

export type { ChapterEventsReport, EventReport } from '../shared/types.js';

export interface BuildEventReportOptions {
  config: AppConfig;
  eventId: string | number;
  publicClient: BevyPublicClient;
  workflowService?: OrganizerWorkflowService;
  organizerApiClient?: BevyOrganizerApiClient;
  oauthAccessToken?: string | null;
  includeMcp?: boolean;
  generatedAt?: string;
  prefetchedModerationCount?: number | null;
  prefetchedModerationError?: string | null;
  prefetchedDashboards?: AnalyticsDashboardSummary[] | null;
  prefetchedDashboardsError?: string | null;
}

export interface BuildChapterReportOptions {
  config: AppConfig;
  chapterRef: string | number;
  publicClient: BevyPublicClient;
  workflowService?: OrganizerWorkflowService;
  organizerApiClient?: BevyOrganizerApiClient;
  oauthAccessToken?: string | null;
  includeMcp?: boolean;
  generatedAt?: string;
  year?: number;
  concurrency?: number;
}

const CLOCK_TIME_REGEX = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i;

function nonEmptyOrNull(value: string | undefined | null): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

function formatChapterLocation(chapter: BevyChapter | null): string | null {
  if (!chapter) {
    return null;
  }
  const parts = [chapter.city, chapter.state, chapter.country]
    .map((part) => nonEmptyOrNull(part))
    .filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(', ') : null;
}

function formatEventLocation(event: BevyEvent): string | null {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const raw of [event.venueAddress, event.city, event.country]) {
    const clean = nonEmptyOrNull(raw);
    if (clean !== null) {
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        parts.push(clean);
      }
    }
  }
  if (parts.length > 0) {
    return parts.join(', ');
  }
  return nonEmptyOrNull(event.venueName);
}

function determineEventFormat(
  event: BevyEvent,
): 'virtual' | 'in-person' | 'hybrid' | 'unknown' {
  const hasPhysicalVenue =
    nonEmptyOrNull(event.venueName) !== null ||
    nonEmptyOrNull(event.venueAddress) !== null ||
    nonEmptyOrNull(event.city) !== null;

  const eventTypeLower = (event.eventType ?? '').toLowerCase();
  if (eventTypeLower.includes('hybrid') || (event.isVirtual === true && hasPhysicalVenue)) {
    return 'hybrid';
  }
  if (event.isVirtual === true) {
    return 'virtual';
  }
  if (event.isVirtual === false || hasPhysicalVenue) {
    return 'in-person';
  }
  return 'unknown';
}

function computeDurationMinutes(
  startDate: string | null,
  endDate: string | null,
): number | null {
  if (!startDate || !endDate) {
    return null;
  }
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  return Math.round((endMs - startMs) / 60_000);
}

function parseClockTimeSeconds(raw: string): number | null {
  const match = CLOCK_TIME_REGEX.exec(raw.trim());
  if (!match) {
    return null;
  }
  const hoursRaw = Number.parseInt(match[1] ?? '', 10);
  const minutes = Number.parseInt(match[2] ?? '', 10);
  const seconds = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  const meridiem = match[4]?.toUpperCase();

  if (
    !Number.isInteger(hoursRaw) ||
    !Number.isInteger(minutes) ||
    !Number.isInteger(seconds) ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return null;
  }

  let hours = hoursRaw;
  if (meridiem) {
    if (hours < 1 || hours > 12) {
      return null;
    }
    if (meridiem === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else if (meridiem === 'PM') {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return hours * 3600 + minutes * 60 + seconds;
}

function computeAgendaItemMinutes(item: BevyAgendaItem): number | null {
  if (isFiniteNonNegativeNumber(item.durationMinutes)) {
    return Math.round(item.durationMinutes);
  }
  const start = nonEmptyOrNull(item.startTime);
  const end = nonEmptyOrNull(item.endTime);
  if (!start || !end) {
    return null;
  }

  const startClock = parseClockTimeSeconds(start);
  const endClock = parseClockTimeSeconds(end);
  if (startClock !== null && endClock !== null) {
    if (endClock < startClock) {
      return null;
    }
    return Math.round((endClock - startClock) / 60);
  }

  return computeDurationMinutes(start, end);
}

function computeTotalScheduledMinutes(items: BevyAgendaItem[]): number | null {
  let total = 0;
  let validCount = 0;
  for (const item of items) {
    const minutes = computeAgendaItemMinutes(item);
    if (minutes !== null) {
      total += minutes;
      validCount += 1;
    }
  }
  return validCount > 0 ? total : null;
}

function collectUniqueStrings(values: Array<string | undefined | null>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const clean = nonEmptyOrNull(raw);
    if (clean !== null) {
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(clean);
      }
    }
  }
  return result;
}

function formatChapterSection(
  chapter: BevyChapter | null,
  event: BevyEvent,
): EventReport['chapter'] {
  if (chapter) {
    return {
      id: chapter.id !== '' ? String(chapter.id) : nonEmptyOrNull(event.chapterId !== undefined ? String(event.chapterId) : null),
      title: nonEmptyOrNull(chapter.title) ?? nonEmptyOrNull(event.chapterTitle),
      slug: nonEmptyOrNull(chapter.slug) ?? nonEmptyOrNull(event.chapterSlug),
      location: formatChapterLocation(chapter),
      url: nonEmptyOrNull(chapter.url),
    };
  }
  return {
    id: event.chapterId !== undefined && String(event.chapterId).trim() !== ''
      ? String(event.chapterId).trim()
      : null,
    title: nonEmptyOrNull(event.chapterTitle),
    slug: nonEmptyOrNull(event.chapterSlug),
    location: null,
    url: null,
  };
}

function buildEventHighlights(report: Omit<EventReport, 'summary'>, completenessScorePct: number, missingSections: string[]): string[] {
  const highlights: string[] = [];

  const formatPart = `Format: ${report.event.format}`;
  const durationPart =
    report.event.durationMinutes !== null
      ? `Duration: ${report.event.durationMinutes} min`
      : report.event.startDate !== null
        ? `Starts: ${report.event.startDate}`
        : 'Schedule pending';
  highlights.push(`${formatPart} | ${durationPart}`);

  if (report.attendance.registeredCount !== null || report.attendance.checkedInCount !== null) {
    const parts: string[] = [];
    if (report.attendance.registeredCount !== null) {
      if (report.attendance.capacity !== null && report.attendance.capacityUtilizationPct !== null) {
        parts.push(
          `${report.attendance.registeredCount}/${report.attendance.capacity} registered (${report.attendance.capacityUtilizationPct}% capacity)`,
        );
      } else {
        parts.push(`${report.attendance.registeredCount} registered`);
      }
    }
    if (report.attendance.checkedInCount !== null) {
      const rateSuffix =
        report.attendance.checkInRatePct !== null
          ? ` (${report.attendance.checkInRatePct}% check-in rate)`
          : '';
      parts.push(`${report.attendance.checkedInCount} checked in${rateSuffix}`);
    }
    highlights.push(`Attendance (${report.attendance.source}): ${parts.join(', ')}`);
  }

  if (report.speakers.totalCount > 0 || report.agenda.totalSessions > 0) {
    const speakerLabel = `${report.speakers.totalCount} speaker${report.speakers.totalCount === 1 ? '' : 's'}`;
    const agendaLabel = `${report.agenda.totalSessions} agenda session${report.agenda.totalSessions === 1 ? '' : 's'}`;
    const minutesLabel =
      report.agenda.totalScheduledMinutes !== null
        ? ` (${report.agenda.totalScheduledMinutes} scheduled min)`
        : '';
    highlights.push(`Program: ${speakerLabel}, ${agendaLabel}${minutesLabel}`);
  }

  if (report.cohosting.cohostCount > 0) {
    const regSuffix =
      report.cohosting.totalCohostRegistrations !== null
        ? ` (${report.cohosting.totalCohostRegistrations} co-host registrations)`
        : '';
    highlights.push(
      `Co-hosting: ${report.cohosting.cohostCount} partner chapter${report.cohosting.cohostCount === 1 ? '' : 's'}${regSuffix}`,
    );
  }

  if (report.engagement.moderationPendingCount !== null || report.engagement.transcriptAvailable) {
    const engagementParts: string[] = [];
    if (report.engagement.moderationPendingCount !== null) {
      engagementParts.push(`${report.engagement.moderationPendingCount} moderation item(s) pending`);
    }
    if (report.engagement.transcriptAvailable) {
      engagementParts.push(
        `transcript summarized (${report.engagement.keyTakeaways.length} takeaway${report.engagement.keyTakeaways.length === 1 ? '' : 's'})`,
      );
    }
    highlights.push(`Engagement: ${engagementParts.join('; ')}`);
  }

  if (report.ticketing) {
    const t = report.ticketing;
    const revStr = `${t.totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t.currency}`;
    highlights.push(
      `Ticketing (${t.source}): ${t.activeSold} sold across ${t.tiers.length} tier${t.tiers.length === 1 ? '' : 's'}, estimated revenue ${revStr}`,
    );
    const expected = report.forecast?.scenarios.find((s) => s.id === 'expected');
    if (expected) {
      const projRevStr = `${expected.projectedRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t.currency}`;
      highlights.push(
        `Forecast (Expected): ${expected.projectedTickets} projected tickets, ${projRevStr}`,
      );
    }
  }

  if (missingSections.length === 0) {
    highlights.push(`Report completeness: ${completenessScorePct}% (all 7 sections populated)`);
  } else {
    highlights.push(
      `Report completeness: ${completenessScorePct}% (missing: ${missingSections.join(', ')})`,
    );
  }

  return highlights;
}

function isToolNotFoundError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'MCP_TOOL_NOT_FOUND'
  );
}

async function aggregateEventSnapshot(params: {
  config: AppConfig;
  communityUrl: string;
  snapshot: EventSnapshot;
  workflowService?: OrganizerWorkflowService;
  organizerApiClient?: BevyOrganizerApiClient;
  oauthAccessToken?: string | null;
  includeMcp: boolean;
  generatedAt: string;
  prefetchedModerationCount?: number | null;
  prefetchedModerationError?: string | null;
  prefetchedDashboards?: AnalyticsDashboardSummary[] | null;
  prefetchedDashboardsError?: string | null;
}): Promise<EventReport> {
  const {
    config,
    communityUrl,
    snapshot,
    workflowService,
    organizerApiClient,
    oauthAccessToken,
    includeMcp,
    generatedAt,
    prefetchedModerationCount,
    prefetchedModerationError,
    prefetchedDashboards,
    prefetchedDashboardsError,
  } = params;
  const ev = snapshot.event;
  const warnings = [...snapshot.warnings];
  const sourcesUsed: ReportSource[] = ['public-api'];
  let mcpContributed = false;
  let organizerSessionContributed = false;

  const startDate = nonEmptyOrNull(ev.startDate);
  const endDate = nonEmptyOrNull(ev.endDate);
  const durationMinutes = computeDurationMinutes(startDate, endDate);
  const format = determineEventFormat(ev);
  const chapterSection = formatChapterSection(snapshot.chapter, ev);

  const speakersSection: EventReport['speakers'] = {
    totalCount: snapshot.speakers.length,
    withBioCount: snapshot.speakers.filter((s) => nonEmptyOrNull(s.bio) !== null).length,
    companiesRepresented: collectUniqueStrings(snapshot.speakers.map((s) => s.company)),
    items: snapshot.speakers,
  };

  const agendaSection: EventReport['agenda'] = {
    totalSessions: snapshot.agenda.length,
    totalScheduledMinutes: computeTotalScheduledMinutes(snapshot.agenda),
    stages: collectUniqueStrings(snapshot.agenda.map((item) => item.stage)),
    items: snapshot.agenda,
  };

  const numericCohostRegs = snapshot.cohostedEvents
    .map((c: BevyCohostedEvent) => c.registrationCount)
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  const totalCohostRegistrations =
    numericCohostRegs.length > 0
      ? numericCohostRegs.reduce((sum, n) => sum + n, 0)
      : null;

  const cohostingSection: EventReport['cohosting'] = {
    allowsCohosting: ev.allowsCohosting,
    cohostCount: snapshot.cohostedEvents.length,
    cohostedChapters: snapshot.cohostedEvents,
    totalCohostRegistrations,
  };

  let registeredCount: number | null =
    typeof ev.registrationCount === 'number' && Number.isFinite(ev.registrationCount)
      ? ev.registrationCount
      : null;
  const capacity: number | null =
    typeof ev.capacity === 'number' && Number.isFinite(ev.capacity) ? ev.capacity : null;
  let checkedInCount: number | null = null;
  let attendanceSource: 'mcp' | 'public-summary' | 'unavailable' =
    registeredCount !== null ? 'public-summary' : 'unavailable';

  let moderationPendingCount: number | null = null;
  let transcriptAvailable = false;
  let transcriptSummary: string | null = null;
  let keyTakeaways: string[] = [];
  let mcpAttendance: AttendanceSummary | null = null;
  let analyticsDashboards: AnalyticsDashboardSummary[] = [];

  if (includeMcp && workflowService) {
    // 1. Attendance summary (+ anonymized velocity)
    try {
      const attendance = await workflowService.getEventAttendanceSummary(ev.id);
      mcpAttendance = attendance;
      if (attendance.registeredCount !== null || attendance.checkedInCount !== null) {
        if (attendance.registeredCount !== null) {
          registeredCount = attendance.registeredCount;
        }
        if (attendance.checkedInCount !== null) {
          checkedInCount = attendance.checkedInCount;
        }
        attendanceSource = 'mcp';
        mcpContributed = true;
      }
    } catch (err) {
      warnings.push(`MCP attendance unavailable: ${formatErrorMessage(err)}`);
    }

    // 2. Moderation queue (reuse prefetched chapter-level result when available)
    if (prefetchedModerationCount !== undefined || prefetchedModerationError !== undefined) {
      if (prefetchedModerationError) {
        warnings.push(`MCP moderation queue unavailable: ${prefetchedModerationError}`);
      } else if (prefetchedModerationCount !== null && prefetchedModerationCount !== undefined) {
        moderationPendingCount = prefetchedModerationCount;
        mcpContributed = true;
      }
    } else {
      try {
        const chapterRef = snapshot.chapter?.id ?? ev.chapterId;
        const modQueue = await workflowService.reviewModerationQueue(
          chapterRef !== undefined && String(chapterRef).trim() !== ''
            ? { chapterId: chapterRef }
            : {},
        );
        moderationPendingCount = modQueue.pendingCount;
        mcpContributed = true;
      } catch (err) {
        warnings.push(`MCP moderation queue unavailable: ${formatErrorMessage(err)}`);
      }
    }

    // 3. Transcript summary (when virtual/hybrid or transcripts exist)
    const isVirtualOrHybrid =
      format === 'virtual' || format === 'hybrid' || ev.isVirtual === true;
    let shouldSummarizeTranscript = false;
    let transcriptId: string | number | undefined;

    try {
      const listings = await workflowService.listEventTranscripts(ev.id);
      if (listings.length > 0) {
        shouldSummarizeTranscript = true;
        transcriptId = listings[0]?.id;
        transcriptAvailable = true;
        mcpContributed = true;
      }
    } catch (err) {
      if (isToolNotFoundError(err)) {
        shouldSummarizeTranscript = isVirtualOrHybrid;
      } else {
        warnings.push(`MCP transcript listing unavailable: ${formatErrorMessage(err)}`);
      }
    }

    if (shouldSummarizeTranscript) {
      try {
        const summaryRes = await workflowService.summarizeEventTranscript({
          eventId: ev.id,
          ...(transcriptId !== undefined ? { transcriptId } : {}),
        });
        transcriptAvailable = true;
        transcriptSummary = nonEmptyOrNull(summaryRes.summary);
        keyTakeaways = [...summaryRes.keyTakeaways];
        mcpContributed = true;
      } catch (err) {
        warnings.push(`MCP transcript summary unavailable: ${formatErrorMessage(err)}`);
      }
    }

    // 4. Optional Analytics Dashboards (reuse prefetched chapter-level result when available)
    if (prefetchedDashboards !== undefined || prefetchedDashboardsError !== undefined) {
      if (prefetchedDashboardsError) {
        warnings.push(`MCP analytics dashboards unavailable: ${prefetchedDashboardsError}`);
      } else if (prefetchedDashboards !== null && prefetchedDashboards !== undefined) {
        analyticsDashboards = [...prefetchedDashboards];
        if (analyticsDashboards.length > 0) {
          mcpContributed = true;
        }
      }
    } else {
      try {
        const chapterRef = snapshot.chapter?.id ?? ev.chapterId;
        analyticsDashboards = await workflowService.listAnalyticsDashboards(
          chapterRef !== undefined && String(chapterRef).trim() !== ''
            ? chapterRef
            : undefined,
        );
        if (analyticsDashboards.length > 0) {
          mcpContributed = true;
        }
      } catch (err) {
        warnings.push(`MCP analytics dashboards unavailable: ${formatErrorMessage(err)}`);
      }
    }
  }

  // Optional Organizer Session / OAuth REST API enrichment (for single event analytics)
  let organizerData: OrganizerEventData | null = null;
  if (
    organizerApiClient &&
    (config.organizerSessionId || (includeMcp && oauthAccessToken))
  ) {
    try {
      organizerData = await organizerApiClient.fetchEventAnalyticsData(ev.id, {
        sessionId: config.organizerSessionId,
        oauthAccessToken: includeMcp ? oauthAccessToken : null,
        currency: ev.currency,
      });
      if (organizerData) {
        for (const w of organizerData.warnings) {
          warnings.push(w);
        }
        const hasAnyData =
          organizerData.tiers.length > 0 ||
          organizerData.discounts.length > 0 ||
          organizerData.attendees !== null ||
          organizerData.orders !== null;
        if (hasAnyData) {
          if (organizerData.source === 'organizer-session') {
            organizerSessionContributed = true;
          } else {
            mcpContributed = true;
          }
          if (organizerData.attendees) {
            if (registeredCount === null) {
              registeredCount = organizerData.attendees.totalCount;
            }
            if (checkedInCount === null) {
              checkedInCount = organizerData.attendees.checkedInCount;
            }
          }
        }
      }
    } catch (err) {
      warnings.push(`Organizer analytics enrichment failed: ${formatErrorMessage(err)}`);
    }
  }

  if (mcpContributed) {
    sourcesUsed.push('community-assistant-mcp');
  }
  if (organizerSessionContributed) {
    sourcesUsed.push('organizer-session-api');
  }

  const { ticketing, forecast } = computeEventTicketingAndForecast({
    snapshot,
    organizerData,
    mcpAttendance,
    generatedAt,
  });

  const capacityUtilizationPct =
    capacity !== null && capacity > 0 && registeredCount !== null
      ? Math.round((registeredCount / capacity) * 1000) / 10
      : null;

  const checkInRatePct =
    registeredCount !== null && registeredCount > 0 && checkedInCount !== null
      ? Math.round((checkedInCount / registeredCount) * 1000) / 10
      : null;

  const noShowCount =
    registeredCount !== null && checkedInCount !== null
      ? Math.max(0, registeredCount - checkedInCount)
      : null;

  const baseReport: Omit<EventReport, 'summary'> = {
    metadata: {
      generatedAt,
      communityUrl,
      eventId: String(ev.id),
      sourcesUsed,
      warnings,
    },
    event: {
      id: String(ev.id),
      title: ev.title,
      status: nonEmptyOrNull(ev.status),
      eventType: nonEmptyOrNull(ev.eventType),
      startDate,
      endDate,
      durationMinutes,
      timezone: nonEmptyOrNull(ev.timezone) ?? nonEmptyOrNull(snapshot.chapter?.timezone),
      format,
      venueName: nonEmptyOrNull(ev.venueName),
      location: formatEventLocation(ev),
      url: nonEmptyOrNull(ev.url),
    },
    chapter: chapterSection,
    speakers: speakersSection,
    agenda: agendaSection,
    cohosting: cohostingSection,
    attendance: {
      registeredCount,
      capacity,
      capacityUtilizationPct,
      checkedInCount,
      checkInRatePct,
      noShowCount,
      source: attendanceSource,
    },
    engagement: {
      moderationPendingCount,
      transcriptAvailable,
      transcriptSummary,
      keyTakeaways,
    },
    ...(ticketing ? { ticketing } : {}),
    ...(forecast ? { forecast } : {}),
    ...(ev.partners && ev.partners.length > 0 ? { partners: ev.partners } : {}),
    ...(analyticsDashboards.length > 0 ? { analyticsDashboards } : {}),
  };

  const sectionChecks: Array<[string, boolean]> = [
    ['eventCore', baseReport.event.title.trim().length > 0 && baseReport.event.startDate !== null],
    ['chapter', baseReport.chapter.id !== null || baseReport.chapter.title !== null],
    ['speakers', baseReport.speakers.totalCount > 0],
    ['agenda', baseReport.agenda.totalSessions > 0],
    ['cohosting', baseReport.cohosting.cohostCount > 0],
    [
      'attendance',
      baseReport.attendance.registeredCount !== null ||
        baseReport.attendance.checkedInCount !== null,
    ],
    [
      'transcript',
      baseReport.engagement.transcriptAvailable ||
        baseReport.engagement.transcriptSummary !== null,
    ],
  ];

  const missingSections: string[] = [];
  let presentCount = 0;
  for (const [sectionName, isPresent] of sectionChecks) {
    if (isPresent) {
      presentCount += 1;
    } else {
      missingSections.push(sectionName);
    }
  }

  const completenessScorePct = Math.round((presentCount / 7) * 100);
  const highlights = buildEventHighlights(baseReport, completenessScorePct, missingSections);

  return {
    ...baseReport,
    summary: {
      highlights,
      completenessScorePct,
      missingSections,
    },
  };
}

export async function buildEventReport(
  options: BuildEventReportOptions,
): Promise<EventReport> {
  const communityUrl = assertCommunityUrl(options.config);
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const includeMcp = Boolean(options.includeMcp);

  const snapshot = await options.publicClient.getFullEventSnapshot(options.eventId);

  return aggregateEventSnapshot({
    config: options.config,
    communityUrl,
    snapshot,
    workflowService: options.workflowService,
    organizerApiClient: options.organizerApiClient,
    oauthAccessToken: options.oauthAccessToken,
    includeMcp,
    generatedAt,
    prefetchedModerationCount: options.prefetchedModerationCount,
    prefetchedModerationError: options.prefetchedModerationError,
    prefetchedDashboards: options.prefetchedDashboards,
    prefetchedDashboardsError: options.prefetchedDashboardsError,
  });
}

function countUniqueSpeakers(reports: EventReport[]): number {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const idlessNames = new Set<string>();
  let uniqueCount = 0;

  for (const report of reports) {
    for (const speaker of report.speakers.items) {
      const idKey = speaker.id !== undefined ? String(speaker.id).trim() : '';
      const nameKey = speaker.name.trim().toLowerCase();

      if (idKey === '' && nameKey === '') {
        continue;
      }

      if (idKey !== '' && seenIds.has(idKey)) {
        if (nameKey !== '') {
          seenNames.add(nameKey);
        }
        continue;
      }

      if (nameKey !== '' && seenNames.has(nameKey)) {
        if (idKey === '' || idlessNames.has(nameKey)) {
          if (idKey !== '') {
            seenIds.add(idKey);
            idlessNames.delete(nameKey);
          }
          continue;
        }
      }

      uniqueCount += 1;
      if (idKey !== '') {
        seenIds.add(idKey);
      } else if (nameKey !== '') {
        idlessNames.add(nameKey);
      }
      if (nameKey !== '') {
        seenNames.add(nameKey);
      }
    }
  }

  return uniqueCount;
}

function extractYearFromDateString(raw: string | undefined): number | null {
  const clean = nonEmptyOrNull(raw);
  if (!clean) {
    return null;
  }
  const leadingMatch = /^(\d{4})-/.exec(clean);
  if (leadingMatch) {
    const year = Number.parseInt(leadingMatch[1]!, 10);
    if (year >= 1970 && year <= 2100) {
      return year;
    }
  }
  const parsedMs = Date.parse(clean);
  if (Number.isFinite(parsedMs)) {
    const year = new Date(parsedMs).getUTCFullYear();
    if (year >= 1970 && year <= 2100) {
      return year;
    }
  }
  return null;
}

export function extractEventYear(event: BevyEvent): number | null {
  return (
    extractYearFromDateString(event.startDate) ??
    extractYearFromDateString(event.endDate)
  );
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]!, idx);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export async function buildChapterReport(
  options: BuildChapterReportOptions,
): Promise<ChapterEventsReport> {
  if (options.year !== undefined) {
    if (!Number.isInteger(options.year) || options.year < 1970 || options.year > 2100) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `Chapter report year must be a 4-digit integer between 1970 and 2100 (received ${String(options.year)}).`,
      );
    }
  }

  const communityUrl = assertCommunityUrl(options.config);
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const includeMcp = Boolean(options.includeMcp);
  const chapterWarnings: string[] = [];

  const [chapterRes, eventsRes] = await Promise.allSettled([
    options.publicClient.getChapter(options.chapterRef),
    options.publicClient.listChapterEvents(options.chapterRef, { allPages: true }),
  ]);

  if (eventsRes.status === 'rejected') {
    throw eventsRes.reason;
  }

  let chapterDetails: BevyChapter | null = null;
  if (chapterRes.status === 'fulfilled') {
    chapterDetails = chapterRes.value;
  } else {
    chapterWarnings.push(`Chapter lookup failed: ${formatErrorMessage(chapterRes.reason)}`);
  }

  const allChapterEvents = eventsRes.value.results;
  const availableYearsSet = new Set<number>();
  for (const ev of allChapterEvents) {
    const yr = extractEventYear(ev);
    if (yr !== null) {
      availableYearsSet.add(yr);
    }
  }
  const availableYears = Array.from(availableYearsSet).sort((a, b) => b - a);

  const filteredEvents =
    options.year !== undefined
      ? allChapterEvents.filter((ev) => extractEventYear(ev) === options.year)
      : allChapterEvents;

  // Pre-fetch chapter-scoped MCP moderation & analytics dashboards once per rollup
  let prefetchedModerationCount: number | null | undefined;
  let prefetchedModerationError: string | null | undefined;
  let prefetchedDashboards: AnalyticsDashboardSummary[] | null | undefined;
  let prefetchedDashboardsError: string | null | undefined;
  if (includeMcp && options.workflowService && filteredEvents.length > 0) {
    const chapterRef = chapterDetails?.id ?? options.chapterRef;
    const [modRes, dashRes] = await Promise.allSettled([
      options.workflowService.reviewModerationQueue(
        chapterRef !== undefined && String(chapterRef).trim() !== ''
          ? { chapterId: chapterRef }
          : {},
      ),
      options.workflowService.listAnalyticsDashboards(
        chapterRef !== undefined && String(chapterRef).trim() !== ''
          ? chapterRef
          : undefined,
      ),
    ]);
    if (modRes.status === 'fulfilled') {
      prefetchedModerationCount = modRes.value.pendingCount;
      prefetchedModerationError = null;
    } else {
      prefetchedModerationCount = null;
      prefetchedModerationError = formatErrorMessage(modRes.reason);
    }
    if (dashRes.status === 'fulfilled') {
      prefetchedDashboards = dashRes.value;
      prefetchedDashboardsError = null;
    } else {
      prefetchedDashboards = null;
      prefetchedDashboardsError = formatErrorMessage(dashRes.reason);
    }
  }

  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 4));
  const eventReports = await mapWithConcurrency(
    filteredEvents,
    concurrency,
    async (ev): Promise<EventReport> => {
      try {
        return await buildEventReport({
          config: options.config,
          eventId: ev.id,
          publicClient: options.publicClient,
          workflowService: options.workflowService,
          organizerApiClient: options.organizerApiClient,
          oauthAccessToken: options.oauthAccessToken,
          includeMcp,
          generatedAt,
          prefetchedModerationCount,
          prefetchedModerationError,
          prefetchedDashboards,
          prefetchedDashboardsError,
        });
      } catch (err) {
        const fallbackSnapshot: EventSnapshot = {
          event: ev,
          chapter: chapterDetails,
          speakers: [...ev.speakers],
          agenda: [...ev.agenda],
          cohostedEvents: [...ev.cohostedEvents],
          warnings: [
            `Event ${String(ev.id)} full snapshot failed: ${formatErrorMessage(err)}`,
          ],
        };
        return aggregateEventSnapshot({
          config: options.config,
          communityUrl,
          snapshot: fallbackSnapshot,
          workflowService: options.workflowService,
          organizerApiClient: options.organizerApiClient,
          oauthAccessToken: options.oauthAccessToken,
          includeMcp,
          generatedAt,
          prefetchedModerationCount,
          prefetchedModerationError,
          prefetchedDashboards,
          prefetchedDashboardsError,
        });
      }
    },
  );

  const sourcesSet = new Set<ReportSource>(['public-api']);
  const warningSet = new Set<string>(chapterWarnings);

  let registrationsSum = 0;
  let hasRegistrations = false;
  let checkedInSum = 0;
  let hasCheckedIn = false;
  let checkInRateSum = 0;
  let checkInRateCount = 0;
  let cohostCollaborationsSum = 0;
  let completenessSum = 0;

  for (const rep of eventReports) {
    for (const src of rep.metadata.sourcesUsed) {
      sourcesSet.add(src);
    }
    for (const w of rep.metadata.warnings) {
      warningSet.add(w);
    }

    if (rep.attendance.registeredCount !== null) {
      registrationsSum += rep.attendance.registeredCount;
      hasRegistrations = true;
    }
    if (rep.attendance.checkedInCount !== null) {
      checkedInSum += rep.attendance.checkedInCount;
      hasCheckedIn = true;
    }
    if (rep.attendance.checkInRatePct !== null) {
      checkInRateSum += rep.attendance.checkInRatePct;
      checkInRateCount += 1;
    }
    cohostCollaborationsSum += rep.cohosting.cohostCount;
    completenessSum += rep.summary.completenessScorePct;
  }

  const firstEventChapter = eventReports[0]?.chapter;
  const chapterSummary: ChapterEventsReport['chapter'] = chapterDetails
    ? {
        id: chapterDetails.id !== '' ? String(chapterDetails.id) : null,
        title: nonEmptyOrNull(chapterDetails.title),
        slug: nonEmptyOrNull(chapterDetails.slug),
        location: formatChapterLocation(chapterDetails),
        url: nonEmptyOrNull(chapterDetails.url),
      }
    : firstEventChapter ?? {
        id: null,
        title: null,
        slug: null,
        location: null,
        url: null,
      };

  const totalEvents = eventReports.length;

  return {
    metadata: {
      generatedAt,
      communityUrl,
      chapterRef: String(options.chapterRef),
      year: options.year ?? null,
      availableYears,
      sourcesUsed: Array.from(sourcesSet),
      warnings: Array.from(warningSet),
    },
    chapter: chapterSummary,
    metrics: {
      totalEvents,
      totalRegistrations: hasRegistrations ? registrationsSum : null,
      totalCheckedIn: hasCheckedIn ? checkedInSum : null,
      averageCheckInRatePct:
        checkInRateCount > 0
          ? Math.round((checkInRateSum / checkInRateCount) * 10) / 10
          : null,
      totalUniqueSpeakers: countUniqueSpeakers(eventReports),
      totalCohostCollaborations: cohostCollaborationsSum,
      averageCompletenessScorePct:
        totalEvents > 0 ? Math.round(completenessSum / totalEvents) : 0,
    },
    events: eventReports,
  };
}
