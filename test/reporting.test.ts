import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { loadConfig, type AppConfig } from '../src/config/config.js';
import { McpClient } from '../src/mcp/client.js';
import { buildTokenStoreKey, MemoryTokenStore } from '../src/mcp/token-store.js';
import { OrganizerWorkflowService } from '../src/mcp/workflows.js';
import { BevyPublicClient } from '../src/public-api/client.js';
import {
  buildChapterReport,
  buildEventReport,
  type ChapterEventsReport,
  type EventReport,
} from '../src/reporting/aggregator.js';
import {
  CSV_REPORT_HEADERS,
  formatChapterReport,
  formatEventReport,
} from '../src/reporting/formatters.js';
import { ConfigError, ReportError } from '../src/shared/errors.js';
import type { ReportFormat } from '../src/shared/types.js';
import { MockBevyPublicServer } from './mocks/mock-bevy-public-server.js';
import { MockMcpOAuthServer } from './mocks/mock-mcp-oauth-server.js';

const publicServers: MockBevyPublicServer[] = [];
const mcpServers: MockMcpOAuthServer[] = [];

async function startPublicServer(
  options?: ConstructorParameters<typeof MockBevyPublicServer>[0],
): Promise<MockBevyPublicServer> {
  const srv = new MockBevyPublicServer(options);
  await srv.start();
  publicServers.push(srv);
  return srv;
}

async function startMcpServer(
  options?: ConstructorParameters<typeof MockMcpOAuthServer>[0],
): Promise<MockMcpOAuthServer> {
  const srv = new MockMcpOAuthServer(options);
  await srv.start();
  mcpServers.push(srv);
  return srv;
}

async function makeConfig(
  communityUrl: string,
  overrides: Partial<AppConfig> = {},
): Promise<AppConfig> {
  const base = await loadConfig({
    env: {
      BEVY_COMMUNITY_URL: communityUrl,
    },
  });
  return {
    ...base,
    ...overrides,
  };
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

afterEach(async () => {
  while (publicServers.length > 0) {
    const srv = publicServers.pop();
    if (srv) {
      await srv.close();
    }
  }
  while (mcpServers.length > 0) {
    const srv = mcpServers.pop();
    if (srv) {
      await srv.stop();
    }
  }
});

describe('Detailed Event Reporting Engine (M4)', () => {
  it('aggregates public event snapshot accurately with HH:MM agenda parsing and hybrid format detection', async () => {
    const srv = await startPublicServer();
    const config = await makeConfig(srv.baseUrl);
    const publicClient = new BevyPublicClient(config);

    const report = await buildEventReport({
      config,
      eventId: 5001,
      publicClient,
      generatedAt: '2026-10-16T00:00:00.000Z',
    });

    assert.equal(report.metadata.generatedAt, '2026-10-16T00:00:00.000Z');
    assert.equal(report.metadata.communityUrl, srv.baseUrl);
    assert.equal(report.metadata.eventId, '5001');
    assert.deepEqual(report.metadata.sourcesUsed, ['public-api']);

    assert.equal(report.event.id, '5001');
    assert.equal(report.event.title, 'Zero Trust & Streamable MCP Workshop');
    assert.equal(report.event.status, 'Completed');
    assert.equal(report.event.eventType, 'Hybrid Workshop');
    assert.equal(report.event.format, 'hybrid');
    assert.equal(report.event.durationMinutes, 120);
    assert.equal(report.event.timezone, 'America/Los_Angeles');
    assert.equal(report.event.venueName, 'Mission Tech Hub');
    assert.equal(report.event.location, '500 Howard St, San Francisco, US');

    assert.equal(report.chapter.id, '101');
    assert.equal(report.chapter.title, 'San Francisco Cloud Builders');
    assert.equal(report.chapter.slug, 'sf-cloud-builders');
    assert.equal(report.chapter.location, 'San Francisco, CA, US');

    assert.equal(report.speakers.totalCount, 2);
    assert.equal(report.speakers.withBioCount, 2);
    assert.deepEqual(report.speakers.companiesRepresented, [
      'Analytical Engines',
      'Compiler Labs',
    ]);

    assert.equal(report.agenda.totalSessions, 2);
    // 45 min (explicit duration_minutes) + 55 min (17:50 to 18:45 HH:MM) = 100
    assert.equal(report.agenda.totalScheduledMinutes, 100);
    assert.deepEqual(report.agenda.stages, ['Main Hall']);

    assert.equal(report.cohosting.allowsCohosting, true);
    assert.equal(report.cohosting.cohostCount, 2);
    assert.equal(report.cohosting.totalCohostRegistrations, 77);

    assert.equal(report.attendance.registeredCount, 185);
    assert.equal(report.attendance.capacity, 220);
    assert.equal(report.attendance.capacityUtilizationPct, 84.1);
    assert.equal(report.attendance.checkedInCount, null);
    assert.equal(report.attendance.checkInRatePct, null);
    assert.equal(report.attendance.noShowCount, null);
    assert.equal(report.attendance.source, 'public-summary');

    assert.equal(report.engagement.moderationPendingCount, null);
    assert.equal(report.engagement.transcriptAvailable, false);
    assert.equal(report.engagement.transcriptSummary, null);
    assert.deepEqual(report.engagement.keyTakeaways, []);

    // 6 of 7 sections present (missing transcript) => Math.round(6/7 * 100) = 86
    assert.equal(report.summary.completenessScorePct, 86);
    assert.deepEqual(report.summary.missingSections, ['transcript']);
    assert.ok(report.summary.highlights.length >= 4);
  });

  it('enriches event report with authenticated MCP attendance, moderation, and transcript data', async () => {
    const publicSrv = await startPublicServer({
      chapters: [
        {
          id: 42,
          title: 'Seattle Cloud Organizers',
          slug: 'seattle-cloud',
          city: 'Seattle',
          state: 'WA',
          country: 'US',
          timezone: 'America/Los_Angeles',
          url: 'https://community.example.com/seattle-cloud/',
        },
      ],
      events: [
        {
          id: 101,
          title: 'Spring Community Summit',
          slug: 'spring-community-summit',
          status: 'Completed',
          event_type: 'Virtual',
          chapter_id: 42,
          start_date: '2026-05-15T17:00:00Z',
          end_date: '2026-05-15T19:00:00Z',
          is_virtual: true,
          url: 'https://community.example.com/events/101/',
          registration_count: 3,
          capacity: 100,
          allows_cohosting: true,
        },
      ],
      speakersByEvent: {
        '101': [
          { id: 10, name: 'Maya Chen', company: 'Cloud Builders', bio: 'Organizer' },
        ],
      },
      agendaByEvent: {
        '101': [
          { id: 20, title: 'Opening', start_time: '9:00 AM', end_time: '10:30 AM', stage: 'Virtual Main' },
          { id: 21, title: 'Afternoon Panel', start_time: '1:15 PM', end_time: '2:00 PM', stage: 'Virtual Main' },
          { id: 22, title: 'ISO Workshop', start_time: '2026-05-15T18:00:00Z', end_time: '2026-05-15T18:45:00Z' },
        ],
      },
      cohostedEvents: [
        { id: 901, source_event_id: 101, chapter_id: 43, chapter_title: 'Portland Cloud', registration_count: 15 },
      ],
    });

    const mcpSrv = await startMcpServer();
    const tokenStore = new MemoryTokenStore();
    const config = await makeConfig(publicSrv.baseUrl, {
      mcpEndpoint: mcpSrv.mcpEndpoint,
      oauthClientId: 'reporting-test-client',
    });

    const tokenPair = mcpSrv.issueTokenPair({ clientId: 'reporting-test-client' });
    const storeKey = buildTokenStoreKey({
      communityUrl: config.communityUrl!,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      oauthClientId: config.oauthClientId,
      oauthScopes: config.oauthScopes,
    });
    await tokenStore.set(storeKey, {
      communityUrl: config.communityUrl!,
      mcpEndpoint: mcpSrv.mcpEndpoint,
      issuer: mcpSrv.issuer,
      clientId: 'reporting-test-client',
      accessToken: tokenPair.accessToken,
      refreshToken: tokenPair.refreshToken,
      tokenType: 'Bearer',
      scope: 'organizer:read organizer:write',
      expiresAt: Date.now() + 3600_000,
    });

    const mcpClient = new McpClient({ config, tokenStore });
    const workflowService = new OrganizerWorkflowService(mcpClient);
    const publicClient = new BevyPublicClient(config);

    try {
      const report = await buildEventReport({
        config,
        eventId: 101,
        publicClient,
        workflowService,
        includeMcp: true,
        generatedAt: '2026-05-16T00:00:00.000Z',
      });

      assert.deepEqual(report.metadata.sourcesUsed, [
        'public-api',
        'community-assistant-mcp',
      ]);
      assert.equal(report.event.format, 'virtual');
      assert.equal(report.agenda.totalScheduledMinutes, 90 + 45 + 45);
      assert.equal(report.attendance.source, 'mcp');
      assert.equal(report.attendance.registeredCount, 3);
      assert.equal(report.attendance.checkedInCount, 1);
      assert.equal(report.attendance.checkInRatePct, 33.3);
      assert.equal(report.attendance.noShowCount, 2);
      assert.equal(report.attendance.capacityUtilizationPct, 3);
      assert.equal(report.engagement.moderationPendingCount, 2);
      assert.equal(report.engagement.transcriptAvailable, true);
      assert.ok(report.engagement.transcriptSummary?.includes('Spring Community Summit'));
      assert.ok(report.engagement.keyTakeaways.length > 0);
      assert.equal(report.summary.completenessScorePct, 100);
      assert.deepEqual(report.summary.missingSections, []);
    } finally {
      await mcpClient.close();
    }
  });

  it('determines event format (virtual, in-person, hybrid, unknown) and 7-section completeness accurately', async () => {
    const srv = await startPublicServer({
      events: [
        {
          id: 7001,
          title: 'Pure Virtual',
          start_date: '2026-09-01T10:00:00Z',
          is_virtual: true,
        },
        {
          id: 7002,
          title: 'In-Person Meetup',
          start_date: '2026-09-02T10:00:00Z',
          is_virtual: false,
          city: 'Austin',
        },
        {
          id: 7003,
          title: 'Unknown Format Minimal',
        },
        {
          id: 7004,
          title: 'Hybrid via Type',
          event_type: 'Hybrid Conference',
          is_virtual: false,
        },
      ],
      speakersByEvent: {},
      agendaByEvent: {},
      cohostedEvents: [],
    });

    const config = await makeConfig(srv.baseUrl);
    const publicClient = new BevyPublicClient(config);

    const rVirtual = await buildEventReport({ config, eventId: 7001, publicClient });
    assert.equal(rVirtual.event.format, 'virtual');
    assert.equal(rVirtual.summary.completenessScorePct, 14); // 1/7 = 14.28 -> 14
    assert.deepEqual(rVirtual.summary.missingSections, [
      'chapter',
      'speakers',
      'agenda',
      'cohosting',
      'attendance',
      'transcript',
    ]);

    const rInPerson = await buildEventReport({ config, eventId: 7002, publicClient });
    assert.equal(rInPerson.event.format, 'in-person');

    const rUnknown = await buildEventReport({ config, eventId: 7003, publicClient });
    assert.equal(rUnknown.event.format, 'unknown');
    assert.equal(rUnknown.summary.completenessScorePct, 0); // startDate missing => eventCore missing too
    assert.deepEqual(rUnknown.summary.missingSections, [
      'eventCore',
      'chapter',
      'speakers',
      'agenda',
      'cohosting',
      'attendance',
      'transcript',
    ]);

    const rHybrid = await buildEventReport({ config, eventId: 7004, publicClient });
    assert.equal(rHybrid.event.format, 'hybrid');
  });

  it('handles partial/missing data and unauthenticated MCP gracefully without throwing', async () => {
    const publicSrv = await startPublicServer({
      events: [
        {
          id: 8001,
          title: 'Bare Event',
          status: 'Published',
          start_date: '2026-10-01T12:00:00Z',
          is_virtual: true,
        },
      ],
      speakersByEvent: {},
      agendaByEvent: {},
      cohostedEvents: [],
    });

    const mcpSrv = await startMcpServer();
    const config = await makeConfig(publicSrv.baseUrl, {
      mcpEndpoint: mcpSrv.mcpEndpoint,
    });
    // Empty token store -> unauthenticated MCP
    const mcpClient = new McpClient({ config, tokenStore: new MemoryTokenStore() });
    const workflowService = new OrganizerWorkflowService(mcpClient);
    const publicClient = new BevyPublicClient(config);

    const report = await buildEventReport({
      config,
      eventId: 8001,
      publicClient,
      workflowService,
      includeMcp: true,
    });

    assert.deepEqual(report.metadata.sourcesUsed, ['public-api']);
    assert.ok(report.metadata.warnings.length >= 2);
    assert.equal(report.speakers.totalCount, 0);
    assert.equal(report.agenda.totalSessions, 0);
    assert.equal(report.agenda.totalScheduledMinutes, null);
    assert.equal(report.cohosting.cohostCount, 0);
    assert.equal(report.cohosting.totalCohostRegistrations, null);
    assert.equal(report.attendance.registeredCount, null);
    assert.equal(report.attendance.checkedInCount, null);
    assert.equal(report.attendance.source, 'unavailable');
    assert.equal(report.engagement.transcriptAvailable, false);

    for (const fmt of ['json', 'markdown', 'csv', 'html'] as const) {
      const rendered = formatEventReport(report, fmt);
      assert.ok(rendered.length > 0);
    }
  });

  it('computes chapter rollup metrics, deduplicates speakers, and tolerates missing chapter endpoint', async () => {
    const publicSrv = await startPublicServer({
      chapters: [
        {
          id: 201,
          title: 'Chapter Rollup Test',
          slug: 'rollup-test',
          city: 'Denver',
          state: 'CO',
          country: 'US',
          url: 'https://community.example.com/rollup-test/',
        },
      ],
      events: [
        {
          id: 601,
          title: 'Event One',
          chapter_id: 201,
          start_date: '2026-08-01T17:00:00Z',
          end_date: '2026-08-01T18:00:00Z',
          is_virtual: true,
          registration_count: 50,
          capacity: 100,
          allows_cohosting: true,
          speakers: [{ id: 1, name: 'Ada Lovelace', company: 'Engines' }],
        },
        {
          id: 602,
          title: 'Event Two',
          chapter_id: 201,
          start_date: '2026-08-15T17:00:00Z',
          end_date: '2026-08-15T18:00:00Z',
          is_virtual: false,
          city: 'Denver',
          registration_count: 30,
          capacity: 50,
          allows_cohosting: false,
          speakers: [
            // Same speaker without id (dedup by normalized lowercase name) + a new speaker
            { name: 'ada lovelace' },
            { id: 2, name: 'Grace Hopper' },
          ],
        },
      ],
      speakersByEvent: {},
      agendaByEvent: {},
      cohostedEvents: [
        { id: 910, source_event_id: 601, chapter_id: 202, registration_count: 10 },
      ],
    });

    // Simulate /api/chapter/201/ returning 404 while /api/chapter/201/event/ still works
    publicSrv.setRouteOverride('/api/chapter/201/', {
      statusCode: 404,
      json: { detail: 'Chapter endpoint disabled' },
    });

    const config = await makeConfig(publicSrv.baseUrl);
    const publicClient = new BevyPublicClient(config);

    const chapterReport = await buildChapterReport({
      config,
      chapterRef: 201,
      publicClient,
      generatedAt: '2026-08-20T00:00:00.000Z',
    });

    assert.equal(chapterReport.metadata.chapterRef, '201');
    assert.ok(chapterReport.metadata.warnings.some((w) => w.includes('Chapter lookup failed')));
    assert.equal(chapterReport.metrics.totalEvents, 2);
    assert.equal(chapterReport.metrics.totalRegistrations, 80);
    assert.equal(chapterReport.metrics.totalCheckedIn, null);
    assert.equal(chapterReport.metrics.averageCheckInRatePct, null);
    assert.equal(chapterReport.metrics.totalUniqueSpeakers, 2);
    assert.equal(chapterReport.metrics.totalCohostCollaborations, 1);
    assert.ok(chapterReport.metrics.averageCompletenessScorePct > 0);

    // Empty chapter rollup edge case
    publicSrv.setChapters([
      { id: 202, title: 'Empty Chapter', slug: 'empty-chapter' },
    ]);
    const emptyReport = await buildChapterReport({
      config,
      chapterRef: 'empty-chapter',
      publicClient,
    });
    assert.equal(emptyReport.metrics.totalEvents, 0);
    assert.equal(emptyReport.metrics.totalRegistrations, null);
    assert.equal(emptyReport.metrics.totalCheckedIn, null);
    assert.equal(emptyReport.metrics.averageCheckInRatePct, null);
    assert.equal(emptyReport.metrics.totalUniqueSpeakers, 0);
    assert.equal(emptyReport.metrics.totalCohostCollaborations, 0);
    assert.equal(emptyReport.metrics.averageCompletenessScorePct, 0);
  });

  it('filters chapter rollup reports by year with availableYears, bounded concurrency, and validation', async () => {
    const publicSrv = await startPublicServer({
      chapters: [
        { id: 301, title: 'Montreal Builders', slug: 'montreal-builders' },
      ],
      events: [
        {
          id: 801,
          title: '2026 Summit',
          chapter_id: 301,
          start_date: '2026-11-06T08:30:00-05:00',
          end_date: '2026-11-06T18:30:00-05:00',
          registration_count: 120,
        },
        {
          id: 802,
          title: '2025 Meetup',
          chapter_id: 301,
          start_date: '2025-06-12T18:00:00Z',
          end_date: '2025-06-12T20:00:00Z',
          registration_count: 80,
        },
        {
          id: 803,
          title: '2026 Winter Workshop',
          chapter_id: 301,
          start_date: '2026-02-10T18:00:00Z',
          end_date: '2026-02-10T20:00:00Z',
          registration_count: 60,
        },
      ],
      speakersByEvent: {},
      agendaByEvent: {},
      cohostedEvents: [],
    });

    const config = await makeConfig(publicSrv.baseUrl);
    const publicClient = new BevyPublicClient(config);

    const report2026 = await buildChapterReport({
      config,
      chapterRef: 'montreal-builders',
      publicClient,
      year: 2026,
      concurrency: 2,
      generatedAt: '2026-12-01T00:00:00.000Z',
    });

    assert.equal(report2026.metadata.year, 2026);
    assert.deepEqual(report2026.metadata.availableYears, [2026, 2025]);
    assert.equal(report2026.metrics.totalEvents, 2);
    assert.equal(report2026.metrics.totalRegistrations, 180);
    assert.deepEqual(
      report2026.events.map((e) => e.event.id),
      ['801', '803'],
    );

    const md = formatChapterReport(report2026, 'markdown');
    assert.match(md, /- \*\*Year Filter:\*\* 2026/);
    assert.match(md, /2026-11-06T08:30:00-05:00/);

    const html = formatChapterReport(report2026, 'html');
    assert.match(html, /\| Year: 2026 \|/);

    await assert.rejects(
      () =>
        buildChapterReport({
          config,
          chapterRef: 'montreal-builders',
          publicClient,
          year: 1800,
        }),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_INVALID',
    );
  });

  it('formats JSON, Markdown, 31-col formula-safe CSV, and XSS-safe HTML with URL validation', () => {
    const maliciousEventReport: EventReport = {
      metadata: {
        generatedAt: '2026-10-16T00:00:00.000Z',
        communityUrl: 'https://community.example.com',
        eventId: '999',
        sourcesUsed: ['public-api'],
        warnings: ['-cmd|calc', 'Warning with <script>alert(1)</script>'],
      },
      event: {
        id: '999',
        title: '=HYPERLINK("http://evil.example","Click") <img src=x onerror=alert(1)>',
        status: '+STATUS',
        eventType: '@SUM(A1:A2)',
        startDate: '2026-10-16T10:00:00Z',
        endDate: '2026-10-16T11:30:00Z',
        durationMinutes: 90,
        timezone: '\tUTC',
        format: 'hybrid',
        venueName: 'Main Venue',
        location: '\rReturnLoc, "Quoted"',
        url: 'javascript:alert(document.cookie)',
      },
      chapter: {
        id: '101',
        title: 'Chapter "One" | Pipe',
        slug: 'chapter-one',
        location: 'San Francisco, CA',
        url: 'https://community.example.com/chapter-one/',
      },
      speakers: {
        totalCount: 1,
        withBioCount: 1,
        companiesRepresented: ['Acme'],
        items: [{ id: 1, name: 'Ada <script>xss</script>', company: 'Acme', bio: 'Bio' }],
      },
      agenda: {
        totalSessions: 1,
        totalScheduledMinutes: 90,
        stages: ['Main'],
        items: [{ id: 1, title: 'Intro', startTime: '10:00', endTime: '11:30', speakers: ['Ada'] }],
      },
      cohosting: {
        allowsCohosting: true,
        cohostCount: 1,
        cohostedChapters: [{ id: 5, sourceEventId: 999, chapterId: 102, registrationCount: 12 }],
        totalCohostRegistrations: 12,
      },
      attendance: {
        registeredCount: 100,
        capacity: 120,
        capacityUtilizationPct: 83.3,
        checkedInCount: 80,
        checkInRatePct: 80,
        noShowCount: 20,
        source: 'mcp',
      },
      engagement: {
        moderationPendingCount: 1,
        transcriptAvailable: true,
        transcriptSummary: 'Summary <script>bad()</script>',
        keyTakeaways: ['Takeaway 1'],
      },
      summary: {
        highlights: ['Highlight <b>safe</b>'],
        completenessScorePct: 100,
        missingSections: [],
      },
    };

    const chapterReport: ChapterEventsReport = {
      metadata: {
        generatedAt: '2026-10-16T00:00:00.000Z',
        communityUrl: 'https://community.example.com',
        chapterRef: '101',
        sourcesUsed: ['public-api'],
        warnings: maliciousEventReport.metadata.warnings,
      },
      chapter: {
        ...maliciousEventReport.chapter,
        url: 'data:text/html,<script>alert(1)</script>',
      },
      metrics: {
        totalEvents: 1,
        totalRegistrations: 100,
        totalCheckedIn: 80,
        averageCheckInRatePct: 80,
        totalUniqueSpeakers: 1,
        totalCohostCollaborations: 1,
        averageCompletenessScorePct: 100,
      },
      events: [maliciousEventReport],
    };

    // Invalid format throws ReportError('REPORT_FORMAT_INVALID')
    assert.throws(
      () => formatEventReport(maliciousEventReport, 'xml' as ReportFormat),
      (err) => err instanceof ReportError && err.code === 'REPORT_FORMAT_INVALID',
    );
    assert.throws(
      () => formatChapterReport(chapterReport, 'yaml' as ReportFormat),
      (err) => err instanceof ReportError && err.code === 'REPORT_FORMAT_INVALID',
    );

    // JSON
    const jsonOut = formatEventReport(maliciousEventReport, 'json');
    assert.deepEqual(JSON.parse(jsonOut), maliciousEventReport);
    const chapterJsonOut = formatChapterReport(chapterReport, 'json');
    assert.deepEqual(JSON.parse(chapterJsonOut), chapterReport);

    // Markdown
    const mdOut = formatEventReport(maliciousEventReport, 'markdown');
    assert.ok(mdOut.includes('# Event Report:'));
    assert.ok(mdOut.includes('Chapter "One" \\| Pipe'));
    const chapterMdOut = formatChapterReport(chapterReport, 'markdown');
    assert.ok(chapterMdOut.includes('# Chapter Events Report:'));

    // CSV: exact 31-column header & formula injection neutralization
    const csvOut = formatEventReport(maliciousEventReport, 'csv');
    const csvLines = csvOut.split('\r\n');
    assert.equal(csvLines.length, 2);
    const headerCells = parseCsvLine(csvLines[0]!);
    assert.equal(headerCells.length, 31);
    assert.deepEqual(headerCells, [...CSV_REPORT_HEADERS]);

    const rowCells = parseCsvLine(csvLines[1]!);
    assert.equal(rowCells.length, 31);
    // Title starting with '=' prefixed with '\''
    assert.ok(rowCells[1]!.startsWith("'=HYPERLINK("));
    // Status starting with '+' prefixed with '\''
    assert.equal(rowCells[2], "'+STATUS");
    // Event type starting with '@' prefixed with '\''
    assert.equal(rowCells[3], "'@SUM(A1:A2)");
    // Timezone starting with '\t' prefixed with '\''
    assert.equal(rowCells[8], "'\tUTC");
    // Location starting with '\r' prefixed with '\'' (and RFC 4180 quoted)
    assert.equal(rowCells[9], "'\rReturnLoc, \"Quoted\"");
    // Warnings starting with '-' prefixed with '\''
    assert.ok(rowCells[30]!.startsWith("'-cmd|calc"));

    const chapterCsvOut = formatChapterReport(chapterReport, 'csv');
    const chapterCsvLines = chapterCsvOut.split('\r\n');
    assert.equal(chapterCsvLines.length, 2);
    assert.deepEqual(parseCsvLine(chapterCsvLines[0]!), [...CSV_REPORT_HEADERS]);

    // HTML: standalone, dark mode, escaped XSS, safe URL scheme enforcement
    const htmlOut = formatEventReport(maliciousEventReport, 'html');
    assert.ok(htmlOut.startsWith('<!DOCTYPE html>'));
    assert.ok(htmlOut.includes('<meta name="color-scheme" content="light dark">'));
    assert.ok(htmlOut.includes('<meta name="text-scale" content="scale">'));
    assert.ok(htmlOut.includes('color-scheme: light dark'));
    assert.ok(!htmlOut.includes('<script>'));
    assert.ok(!htmlOut.includes('<img src=x'));
    assert.ok(htmlOut.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!htmlOut.includes('href="javascript:'));
    assert.ok(htmlOut.includes('javascript:alert(document.cookie)'));
    assert.ok(
      htmlOut.includes('<a href="https://community.example.com/chapter-one/" rel="noopener noreferrer">'),
    );

    const chapterHtmlOut = formatChapterReport(chapterReport, 'html');
    assert.ok(chapterHtmlOut.startsWith('<!DOCTYPE html>'));
    assert.ok(!chapterHtmlOut.includes('<script>'));
    assert.ok(!chapterHtmlOut.includes('href="data:'));
    assert.ok(!chapterHtmlOut.includes('href="javascript:'));
  });

  it('computes rich ticketing, discount buckets, promo utilization, forecast scenarios, and playbook with Organizer API & MCP', async () => {
    const publicSrv = await startPublicServer({
      chapters: [{ id: 954, title: 'GDG Montreal', slug: 'gdg-montreal' }],
      events: [
        {
          id: 128961,
          title: "DevFest MTL '26",
          chapter_id: 954,
          start_date: '2026-11-06T08:30:00-05:00',
          end_date: '2026-11-06T18:30:00-05:00',
          total_capacity: 351,
          total_attendees: 185,
          currency: 'CAD',
          partners_list: [
            { id: 1, name: 'Acme Cloud <script>xss</script>', website: 'https://acme.example.com', tier: 'Gold' },
          ],
          tickets: [
            {
              id: 1,
              title: 'General Admission',
              price: 45,
              total_count: 150,
              available: 15,
              visible: true,
              sale_start_date_naive: '2026-09-01T00:00:00',
            },
          ],
        },
      ],
      speakersByEvent: {},
      agendaByEvent: {},
      cohostedEvents: [],
    });

    const config = await makeConfig(publicSrv.baseUrl);
    const publicClient = new BevyPublicClient(config);

    // 1. Public-visible-only ticketing + estimated pace fallback
    const publicOnlyReport = await buildEventReport({
      config,
      eventId: 128961,
      publicClient,
      generatedAt: '2026-10-16T00:00:00.000Z',
    });
    assert.ok(publicOnlyReport.ticketing);
    assert.equal(publicOnlyReport.ticketing.source, 'public-visible-only');
    assert.equal(publicOnlyReport.ticketing.includesHiddenTiers, false);
    assert.equal(publicOnlyReport.ticketing.currency, 'CAD');
    assert.equal(publicOnlyReport.ticketing.activeSold, 135);
    assert.equal(publicOnlyReport.ticketing.totalRevenue, 6075);
    assert.ok(publicOnlyReport.forecast);
    assert.equal(publicOnlyReport.forecast.velocitySource, 'estimated');
    assert.equal(publicOnlyReport.forecast.scenarios.length, 3);
    assert.ok(publicOnlyReport.forecast.playbook.some((a) => a.category === 'capacity'));
    assert.ok(publicOnlyReport.forecast.playbook.some((a) => a.category === 'data'));

    // 2. Full-parity Organizer Session API enrichment
    const fakeOrganizerClient = {
      fetchEventAnalyticsData: async () => ({
        source: 'organizer-session' as const,
        tiers: [
          {
            id: 1,
            title: 'General Admission',
            price: 45,
            currency: 'CAD',
            capacity: 150,
            available: 10,
            sold: 140,
            fillRatePct: 93.3,
            visible: true,
            accessCodeRequired: false,
            saleStartDate: '2026-09-01T00:00:00',
          },
          {
            id: 2,
            title: 'Students',
            price: 20,
            currency: 'CAD',
            capacity: 60,
            available: 20,
            sold: 40,
            visible: false,
            accessCodeRequired: true,
          },
          {
            id: 3,
            title: 'Sponsors',
            price: 0,
            currency: 'CAD',
            capacity: 30,
            available: 25,
            sold: 5,
            visible: false,
            accessCodeRequired: true,
          },
        ],
        discounts: [
          {
            id: 101,
            code: 'DEV25',
            ticketId: 1,
            discountPct: 25,
            totalCount: 40,
            availableCount: 20,
            usedCount: 20,
          },
          {
            id: 102,
            code: 'UNUSED50',
            ticketId: 2,
            discountPct: 50,
            totalCount: 25,
            availableCount: 25,
            usedCount: 0,
          },
        ],
        attendees: {
          totalCount: 185,
          checkedInCount: 12,
          registrationDates: [
            { date: '2026-10-05', count: 15 },
            { date: '2026-10-06', count: 12 },
            { date: '2026-10-10', count: 25 },
            { date: '2026-10-14', count: 35 },
            { date: '2026-10-15', count: 28 },
          ],
          ticketTypeCounts: { 'General Admission': 140, Students: 40, Sponsors: 5 },
          discountCodeCounts: { DEV25: 20 },
        },
        orders: {
          paidOrderCount: 170,
          openAbandonedCount: 4,
          grossOrderRevenue: 6875,
          openAbandonedValue: 180,
        },
        warnings: [],
      }),
    };

    const fullReport = await buildEventReport({
      config: { ...config, organizerSessionId: 'ram-session-secret' },
      eventId: 128961,
      publicClient,
      organizerApiClient: fakeOrganizerClient as unknown as import('../src/organizer-api/client.js').BevyOrganizerApiClient,
      generatedAt: '2026-10-16T00:00:00.000Z',
    });

    assert.ok(fullReport.metadata.sourcesUsed.includes('organizer-session-api'));
    assert.ok(fullReport.ticketing);
    assert.equal(fullReport.ticketing.includesHiddenTiers, true);
    assert.equal(fullReport.ticketing.activeSold, 185);
    assert.equal(fullReport.ticketing.allocatedTierCapacity, 240);
    assert.equal(fullReport.ticketing.unallocatedBuffer, 111);
    assert.equal(fullReport.ticketing.promoRedemptionsUsed, 20);
    assert.equal(fullReport.ticketing.promoRedemptionsLimit, 65);
    assert.equal(fullReport.ticketing.orders?.openAbandonedCount, 4);
    assert.ok(fullReport.ticketing.discountBuckets.some((b) => b.discountPct === 25));

    assert.ok(fullReport.forecast);
    assert.equal(fullReport.forecast.velocitySource, 'organizer-session');
    assert.equal(fullReport.forecast.daysRemaining, 21);
    assert.equal(fullReport.forecast.scenarios.length, 3);
    assert.ok(fullReport.forecast.weeklyMilestones.length >= 2);
    assert.ok(fullReport.forecast.playbook.some((a) => a.category === 'capacity'));
    assert.ok(fullReport.forecast.playbook.some((a) => a.category === 'promo'));
    assert.ok(fullReport.forecast.playbook.some((a) => a.category === 'checkout'));

    // Formatters render rich sections cleanly, keep 31-col CSV, and escape XSS
    const richMd = formatEventReport(fullReport, 'markdown');
    assert.ok(richMd.includes('## Ticketing & Revenue'));
    assert.ok(richMd.includes('## Forecast & Strategy Playbook'));
    assert.ok(richMd.includes('## Partners & Sponsors'));

    const richHtml = formatEventReport(fullReport, 'html');
    assert.ok(richHtml.includes('<svg viewBox="0 0 760 240"'));
    assert.ok(richHtml.includes('class="svg-series-history"'));
    assert.ok(richHtml.includes('class="svg-track"'));
    assert.ok(richHtml.includes('@media (forced-colors: active)'));
    assert.ok(richHtml.includes('Strategy Playbook'));
    assert.ok(!richHtml.includes('<script>xss</script>'));
    assert.ok(richHtml.includes('Acme Cloud &lt;script&gt;xss&lt;/script&gt;'));

    const richCsv = formatEventReport(fullReport, 'csv');
    const richCsvLines = richCsv.split('\r\n');
    assert.equal(parseCsvLine(richCsvLines[0]!).length, 31);
    assert.deepEqual(parseCsvLine(richCsvLines[0]!), [...CSV_REPORT_HEADERS]);
  });

  it('omits forecasting and revenue noise for free community events while keeping RSVP tiers & readiness checks', async () => {
    const config = await makeConfig('https://gdg.community.dev');
    const publicClient = new BevyPublicClient(config);
    publicClient.getFullEventSnapshot = async () => ({
      event: {
        id: 777001,
        title: 'GDG Montreal Free Meetup',
        status: 'Published',
        eventType: 'Meetup',
        isVirtual: false,
        venueName: 'Google Montreal',
        city: 'Montreal',
        country: 'CA',
        startDate: '2026-12-01T18:00:00Z',
        registrationCount: 85,
        capacity: 100,
        allowsCohosting: true,
        ticketTiers: [
          {
            id: 'free-1',
            title: 'General RSVP (Free)',
            price: 0,
            currency: 'CAD',
            capacity: 100,
            available: 15,
            sold: 85,
            visible: true,
            accessCodeRequired: false,
          },
        ],
        speakers: [],
        agenda: [],
        cohostedEvents: [],
      },
      chapter: { id: 954, title: 'GDG Montreal', slug: 'gdg-montreal' },
      speakers: [],
      agenda: [],
      cohostedEvents: [],
      warnings: [],
    });

    const freeReport = await buildEventReport({
      config,
      eventId: 777001,
      publicClient,
      includeMcp: false,
      generatedAt: '2026-11-10T12:00:00Z',
    });

    assert.ok(freeReport.ticketing);
    assert.equal(freeReport.ticketing.totalRevenue, 0);
    assert.equal(freeReport.forecast, undefined, 'Free events must not generate revenue/ticket forecasting');

    const freeMd = formatEventReport(freeReport, 'markdown');
    assert.ok(freeMd.includes('## Free Event Readiness & RSVP Tiers'));
    assert.ok(freeMd.includes('### RSVP / Registration Tiers'));
    assert.ok(!freeMd.includes('## Ticketing & Revenue'));
    assert.ok(!freeMd.includes('## Forecast & Strategy Playbook'));

    const freeHtml = formatEventReport(freeReport, 'html');
    assert.ok(freeHtml.includes('Free Community'));
    assert.ok(freeHtml.includes('Community Readiness Checklist'));
    assert.ok(freeHtml.includes('RSVP / Registration Tiers'));
    assert.ok(!freeHtml.includes('Expected Forecast'));
    assert.ok(!freeHtml.includes('Total Revenue'));
    assert.ok(!freeHtml.includes('Forecast &amp; Strategy'));
  });
});
