import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  DEFAULT_PUBLIC_MAX_PAGES,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_SERVER_HOST,
  DEFAULT_SERVER_PORT,
  type AppConfig,
} from '../src/config/config.js';
import { BevyPublicClient } from '../src/public-api/client.js';
import {
  normalizeAgendaItem,
  normalizeChapter,
  normalizeCohostedEvent,
  normalizeEvent,
  normalizeSpeaker,
} from '../src/public-api/normalizer.js';
import { ConfigError, PublicApiError } from '../src/shared/errors.js';
import { MockBevyPublicServer } from './mocks/mock-bevy-public-server.js';

const FORBIDDEN_PII_KEYS = [
  'email',
  'phone',
  'phone_number',
  'mobile',
  'address',
  'street',
  'tickets',
  'attendees',
  'registrations_pii',
];

function makeConfig(baseUrl?: string, overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    communityUrl: baseUrl,
    tokenStorePath: './.bevy-manager/tokens.json',
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    publicMaxPages: DEFAULT_PUBLIC_MAX_PAGES,
    serverHost: DEFAULT_SERVER_HOST,
    serverPort: DEFAULT_SERVER_PORT,
    allowInsecureHttp: false,
    ...overrides,
  };
}

function assertNoForbiddenPiiKeys(value: unknown, context = 'root'): void {
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoForbiddenPiiKeys(item, `${context}[${idx}]`));
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, val] of Object.entries(value)) {
      assert.equal(
        FORBIDDEN_PII_KEYS.includes(key),
        false,
        `Forbidden PII key "${key}" leaked at ${context}.${key}`,
      );
      assertNoForbiddenPiiKeys(val, `${context}.${key}`);
    }
  }
}

describe('public-api normalizer allowlist & DRF variations', () => {
  it('normalizes chapters, speakers, agenda, cohosted events, and events with strict PII stripping', () => {
    const chapter = normalizeChapter({
      pk: 10,
      name: 'Berlin Builders',
      slug: 'berlin-builders',
      about: 'Cloud meetup',
      city: 'Berlin',
      country: 'DE',
      time_zone: 'Europe/Berlin',
      absolute_url: 'https://community.example.com/berlin/',
      logo: { url: 'https://cdn.example.com/berlin.png' },
      members_count: 350,
      email: 'leak@example.com',
      phone_number: '+49-30-0000',
    });
    assert.deepEqual(chapter, {
      id: 10,
      title: 'Berlin Builders',
      slug: 'berlin-builders',
      description: 'Cloud meetup',
      city: 'Berlin',
      country: 'DE',
      timezone: 'Europe/Berlin',
      url: 'https://community.example.com/berlin/',
      logoUrl: 'https://cdn.example.com/berlin.png',
      memberCount: 350,
    });
    assertNoForbiddenPiiKeys(chapter);

    const speaker = normalizeSpeaker({
      speaker_id: 'sp-9',
      first_name: 'Grace',
      last_name: 'Hopper',
      headline: 'Rear Admiral',
      organization: 'Compiler Corp',
      biography: 'Pioneer in compilers',
      speaker_role: 'Keynote',
      photo_url: 'https://cdn.example.com/grace.png',
      email: 'grace@example.com',
      mobile: '+1-555-1234',
      address: '100 Main St',
    });
    assert.deepEqual(speaker, {
      id: 'sp-9',
      name: 'Grace Hopper',
      title: 'Rear Admiral',
      company: 'Compiler Corp',
      bio: 'Pioneer in compilers',
      role: 'Keynote',
      avatarUrl: 'https://cdn.example.com/grace.png',
    });
    assertNoForbiddenPiiKeys(speaker);

    const agendaItem = normalizeAgendaItem({
      session_id: 22,
      topic: 'Intro Session',
      summary: 'Overview',
      start: '10:00',
      end: '10:45',
      duration: 45,
      room: 'Stage A',
      topic_track: 'Platform',
      presenters: [{ name: 'Ada Lovelace', email: 'ada@example.com' }, 'Grace Hopper'],
      attendees: ['a@b.com'],
    });
    assert.deepEqual(agendaItem, {
      id: 22,
      title: 'Intro Session',
      description: 'Overview',
      startTime: '10:00',
      endTime: '10:45',
      durationMinutes: 45,
      stage: 'Stage A',
      track: 'Platform',
      speakers: ['Ada Lovelace', 'Grace Hopper'],
    });
    assertNoForbiddenPiiKeys(agendaItem);

    const cohost = normalizeCohostedEvent({
      pk: 77,
      source_event: { id: 500 },
      chapter: { id: 12, title: 'Paris Chapter', slug: 'paris' },
      attendee_count: 64,
      email: 'cohost@example.com',
    });
    assert.deepEqual(cohost, {
      id: 77,
      sourceEventId: 500,
      chapterId: 12,
      chapterTitle: 'Paris Chapter',
      chapterSlug: 'paris',
      registrationCount: 64,
    });
    assertNoForbiddenPiiKeys(cohost);

    const event = normalizeEvent({
      id: 500,
      title: 'Distributed Systems Day',
      chapter: { id: 10, title: 'Berlin Builders', slug: 'berlin-builders' },
      start: '2026-09-01T09:00:00Z',
      end: '2026-09-01T17:00:00Z',
      is_virtual: false,
      allows_cohosting: true,
      attendee_count: 240,
      max_attendees: 300,
      people: [{ id: 1, name: 'Ada Lovelace', email: 'ada@example.com' }],
      schedule: [{ title: 'Welcome', start_time: '09:00', speakers: ['Ada Lovelace'] }],
      email: 'private@example.com',
      phone: '555-1212',
      street: 'Private Rd',
      address: 'Private Rd',
      tickets: [{ id: 1 }],
      attendees: [{ id: 2 }],
      registrations_pii: [{ id: 3 }],
    });
    assert.equal(event.id, 500);
    assert.equal(event.chapterId, 10);
    assert.equal(event.chapterTitle, 'Berlin Builders');
    assert.equal(event.chapterSlug, 'berlin-builders');
    assert.equal(event.startDate, '2026-09-01T09:00:00Z');
    assert.equal(event.endDate, '2026-09-01T17:00:00Z');
    assert.equal(event.isVirtual, false);
    assert.equal(event.allowsCohosting, true);
    assert.equal(event.registrationCount, 240);
    assert.equal(event.capacity, 300);
    assert.equal(event.speakers.length, 1);
    assert.equal(event.agenda.length, 1);
    assertNoForbiddenPiiKeys(event);
  });

  it('handles missing optional fields and non-object inputs gracefully', () => {
    const emptyEvent = normalizeEvent({});
    assert.equal(emptyEvent.id, '');
    assert.equal(emptyEvent.title, '');
    assert.equal(emptyEvent.allowsCohosting, false);
    assert.deepEqual(emptyEvent.speakers, []);
    assert.deepEqual(emptyEvent.agenda, []);
    assert.deepEqual(emptyEvent.cohostedEvents, []);

    const minimalChapter = normalizeChapter(null);
    assert.deepEqual(minimalChapter, { id: '', title: '' });
  });
});

describe('BevyPublicClient against MockBevyPublicServer', () => {
  let server: MockBevyPublicServer;
  let baseUrl: string;

  beforeEach(async () => {
    server = new MockBevyPublicServer();
    const started = await server.start();
    baseUrl = started.baseUrl;
  });

  afterEach(async () => {
    await server.close();
  });

  it('retrieves all public endpoints cleanly without sending any auth credentials', async () => {
    const client = new BevyPublicClient(makeConfig(baseUrl));

    const chapters = await client.listChapters();
    assert.equal(chapters.count, 3);
    assert.equal(chapters.results.length, 3);
    assert.equal(chapters.results[0]?.slug, 'sf-cloud-builders');
    assertNoForbiddenPiiKeys(chapters);

    const chapterById = await client.getChapter(101);
    assert.equal(chapterById.title, 'San Francisco Cloud Builders');
    assert.equal(chapterById.memberCount, 1420);
    assertNoForbiddenPiiKeys(chapterById);

    const chapterBySlug = await client.getChapter('nyc-ai-systems');
    assert.equal(chapterBySlug.id, 102);

    const chapterEvents = await client.listChapterEvents('sf-cloud-builders', {
      status: 'Completed',
    });
    assert.equal(chapterEvents.results.length, 1);
    assert.equal(chapterEvents.results[0]?.id, 5001);
    assertNoForbiddenPiiKeys(chapterEvents);

    const cohostingEvents = await client.listEvents({ allowsCohosting: true });
    assert.equal(cohostingEvents.results.length, 2);
    assertNoForbiddenPiiKeys(cohostingEvents);

    const singleEvent = await client.getEvent(5001);
    assert.equal(singleEvent.title, 'Zero Trust & Streamable MCP Workshop');
    assert.equal(singleEvent.venueAddress, '500 Howard St');
    assertNoForbiddenPiiKeys(singleEvent);

    const cohosted = await client.listCohostedEvents(5001);
    assert.equal(cohosted.results.length, 2);
    assertNoForbiddenPiiKeys(cohosted);

    const singleCohost = await client.getCohostedEvent(9002);
    assert.equal(singleCohost.sourceEventId, 5001);
    assert.equal(singleCohost.chapterSlug, 'london-web-sec');
    assertNoForbiddenPiiKeys(singleCohost);

    assert.ok(server.requests.length > 0);
    for (const req of server.requests) {
      assert.equal(req.method, 'GET');
      assert.equal(req.headers.authorization, undefined);
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers['x-api-key'], undefined);
      assert.equal(req.headers['proxy-authorization'], undefined);
    }
  });

  it('enforces GET-only safety and strips restricted headers if passed internally', async () => {
    const client = new BevyPublicClient(makeConfig(baseUrl));

    await assert.rejects(
      () => client.requestGet(`${baseUrl}/api/chapter/`, { method: 'POST' }),
      (err: unknown) => err instanceof PublicApiError && err.code === 'PUBLIC_API_METHOD_FORBIDDEN',
    );
    await assert.rejects(
      () => client.requestGet(`${baseUrl}/api/chapter/`, { method: 'delete' }),
      (err: unknown) => err instanceof PublicApiError && err.code === 'PUBLIC_API_METHOD_FORBIDDEN',
    );

    // Passing restricted headers internally should strip them completely
    await client.requestGet(`${baseUrl}/api/chapter/`, {
      headers: {
        Authorization: 'Bearer leaked-token',
        Cookie: 'session=secret',
        'X-API-Key': 'secret-key',
        'X-Custom-Safe': 'ok',
      },
    });

    const lastReq = server.requests[server.requests.length - 1];
    assert.ok(lastReq);
    assert.equal(lastReq.headers.authorization, undefined);
    assert.equal(lastReq.headers.cookie, undefined);
    assert.equal(lastReq.headers['x-api-key'], undefined);
    assert.equal(lastReq.headers['x-custom-safe'], 'ok');
  });

  it('merges and deduplicates speakers with /people/ 404 fallback and handles 404 on both as []', async () => {
    const client = new BevyPublicClient(makeConfig(baseUrl));

    // Event 5001 has embedded Ada Lovelace (no bio) + /speaker/ with richer Ada Lovelace + Grace Hopper
    const event5001 = await client.getEvent(5001);
    const mergedSpeakers = await client.getEventSpeakers(5001, event5001);
    assert.equal(mergedSpeakers.length, 2);
    const ada = mergedSpeakers.find((s) => s.name === 'Ada Lovelace');
    assert.ok(ada);
    assert.equal(ada.bio, 'Author of algorithmic notes and security reviewer.');
    assert.equal(ada.avatarUrl, 'https://cdn.example.com/speakers/ada.png');
    assertNoForbiddenPiiKeys(mergedSpeakers);

    // Event 5002 has 404 on /speaker/ and falls back to /people/
    const fallbackSpeakers = await client.getEventSpeakers(5002);
    assert.equal(fallbackSpeakers.length, 1);
    assert.equal(fallbackSpeakers[0]?.name, 'Alan Turing');
    assertNoForbiddenPiiKeys(fallbackSpeakers);

    // Event 5003 has 404 on both /speaker/ and /people/ -> []
    const noneSpeakers = await client.getEventSpeakers(5003);
    assert.deepEqual(noneSpeakers, []);
  });

  it('merges and deduplicates agenda items and treats 404 as []', async () => {
    const client = new BevyPublicClient(makeConfig(baseUrl));

    const event5001 = await client.getEvent(5001);
    const agenda = await client.getEventAgenda(5001, event5001);
    assert.equal(agenda.length, 2);
    assert.equal(agenda[0]?.title, 'Opening Keynote');
    assert.equal(agenda[0]?.description, 'Deep dive into zero trust architecture.');
    assert.equal(agenda[1]?.title, 'Live MCP Demo');
    assertNoForbiddenPiiKeys(agenda);

    const missingAgenda = await client.getEventAgenda(5003);
    assert.deepEqual(missingAgenda, []);
  });

  it('supports bare arrays, pagination across all pages, publicMaxPages truncation, loop detection, and cross-origin guards', async () => {
    // Bare array mode
    server.setBareArrayPaths(['/api/chapter/', '/api/event/5001/speaker/']);
    const bareClient = new BevyPublicClient(makeConfig(baseUrl));
    const bareChapters = await bareClient.listChapters({ allPages: true });
    assert.equal(bareChapters.count, 3);
    assert.equal(bareChapters.next, null);
    assert.equal(bareChapters.results.length, 3);
    const bareSpeakers = await bareClient.getEventSpeakers(5001);
    assert.equal(bareSpeakers.length, 2);

    // Paginated multi-page mode (pageSize=1 over 3 chapters)
    server.setBareArrayPaths([]);
    const pagedAll = await bareClient.listChapters({ pageSize: 1, allPages: true });
    assert.equal(pagedAll.results.length, 3);
    assert.equal(pagedAll.next, null);
    assert.equal(pagedAll.truncated, undefined);

    // publicMaxPages truncation
    const truncatedClient = new BevyPublicClient(
      makeConfig(baseUrl, { publicMaxPages: 2 }),
    );
    const truncated = await truncatedClient.listChapters({ pageSize: 1, allPages: true });
    assert.equal(truncated.results.length, 2);
    assert.equal(truncated.truncated, true);
    assert.ok(truncated.next !== null);

    // Pagination loop detection
    server.setRouteOverride('/api/chapter/', {
      statusCode: 200,
      json: {
        count: 2,
        next: `${baseUrl}/api/chapter/`,
        previous: null,
        results: [{ id: 1, title: 'Loop Chapter' }],
      },
    });
    await assert.rejects(
      () => bareClient.listChapters({ allPages: true }),
      (err: unknown) => err instanceof PublicApiError && err.code === 'PUBLIC_API_PAGINATION_LOOP',
    );

    // Cross-origin next link guard
    server.setRouteOverride('/api/chapter/', {
      statusCode: 200,
      json: {
        count: 2,
        next: 'https://evil.example.com/api/chapter/?page=2',
        previous: null,
        results: [{ id: 1, title: 'Cross Origin Chapter' }],
      },
    });
    await assert.rejects(
      () => bareClient.listChapters({ allPages: true }),
      (err: unknown) => err instanceof PublicApiError && err.code === 'PUBLIC_API_CROSS_ORIGIN_NEXT',
    );
  });

  it('handles HTTP 404/500 errors, invalid JSON, empty arrays, and missing communityUrl', async () => {
    const missingUrlClient = new BevyPublicClient(makeConfig(undefined));
    await assert.rejects(
      () => missingUrlClient.listChapters(),
      (err: unknown) => err instanceof ConfigError && err.code === 'CONFIG_MISSING_URL',
    );

    const client = new BevyPublicClient(makeConfig(baseUrl));

    // HTTP 404
    await assert.rejects(
      () => client.getEvent(999999),
      (err: unknown) =>
        err instanceof PublicApiError &&
        err.code === 'PUBLIC_API_HTTP_ERROR' &&
        err.statusCode === 404 &&
        err.retryable === false,
    );

    // HTTP 500
    server.setRouteOverride('/api/event/', {
      statusCode: 500,
      json: { detail: 'Internal Server Error' },
    });
    await assert.rejects(
      () => client.listEvents(),
      (err: unknown) =>
        err instanceof PublicApiError &&
        err.code === 'PUBLIC_API_HTTP_ERROR' &&
        err.statusCode === 500 &&
        err.retryable === true,
    );
    server.clearRouteOverrides();

    // Malformed JSON
    server.setRouteOverride('/api/chapter/', {
      statusCode: 200,
      rawBody: '{not-valid-json',
    });
    await assert.rejects(
      () => client.listChapters(),
      (err: unknown) => err instanceof PublicApiError && err.code === 'PUBLIC_API_PARSE_ERROR',
    );

    // Empty result array
    server.setRouteOverride('/api/chapter/', {
      statusCode: 200,
      json: { count: 0, next: null, previous: null, results: [] },
    });
    const empty = await client.listChapters();
    assert.equal(empty.count, 0);
    assert.deepEqual(empty.results, []);
  });

  it('builds full event snapshots with chapterSlug fallback and partial failure resilience', async () => {
    const client = new BevyPublicClient(makeConfig(baseUrl));

    // Full snapshot with all sub-resources
    const full = await client.getFullEventSnapshot(5001);
    assert.equal(full.event.id, 5001);
    assert.equal(full.chapter?.id, 101);
    assert.equal(full.speakers.length, 2);
    assert.equal(full.agenda.length, 2);
    assert.equal(full.cohostedEvents.length, 2);
    assert.deepEqual(full.warnings, []);
    assertNoForbiddenPiiKeys(full);

    // Event 5003 has chapter_slug only (no chapter_id) and 404 on speaker/people/agenda
    const slugFallback = await client.getFullEventSnapshot(5003);
    assert.equal(slugFallback.chapter?.id, 103);
    assert.equal(slugFallback.chapter?.slug, 'london-web-sec');
    assert.deepEqual(slugFallback.speakers, []);
    assert.deepEqual(slugFallback.agenda, []);
    assert.deepEqual(slugFallback.cohostedEvents, []);
    assert.deepEqual(slugFallback.warnings, []);

    // Partial failures (500 on chapter, speakers, agenda, cohosted_event) produce warnings without throwing
    server.setRouteOverride('/api/chapter/101/', { statusCode: 500, json: { detail: 'err' } });
    server.setRouteOverride('/api/event/5001/speaker/', { statusCode: 500, json: { detail: 'err' } });
    server.setRouteOverride('/api/event/5001/agenda/', { statusCode: 500, json: { detail: 'err' } });
    server.setRouteOverride('/api/cohosted_event/', { statusCode: 500, json: { detail: 'err' } });

    const degraded = await client.getFullEventSnapshot(5001);
    assert.equal(degraded.event.id, 5001);
    assert.equal(degraded.chapter, null);
    assert.equal(degraded.speakers.length, 1); // falls back to embedded speaker
    assert.equal(degraded.agenda.length, 1); // falls back to embedded agenda
    assert.equal(degraded.cohostedEvents.length, 1); // falls back to embedded cohost
    assert.equal(degraded.warnings.length, 4);
    assertNoForbiddenPiiKeys(degraded);
  });

  it('normalizes live Bevy fields and handles 403/404 fallbacks with links.next pagination', async () => {
    const liveEventPayload = {
      id: 128961,
      title: "DevFest MTL '26",
      status: 'Published',
      is_virtual_event: false,
      total_attendees: 368,
      total_capacity: 351,
      event_timezone: 'America/Toronto',
      venue_city: 'Montréal',
      venue_country: 'CA',
      allows_cohosting: true,
      chapter: {
        id: 954,
        title: 'GDG Montreal',
        city: 'Montreal',
        state: 'QC',
        country: 'CA',
        country_name: 'Canada',
        timezone: 'America/Toronto',
        relative_url: '/gdg-montreal/',
        url: 'https://gdg.example.test/gdg-montreal/',
        picture: { url: 'https://cdn.example.test/gdg-mtl.png' },
      },
      agenda: {
        multiday: false,
        days: [
          {
            title: 'Day 1',
            agenda: [
              { id: 1, title: 'Opening Keynote', start_time: '09:00', end_time: '09:45' },
            ],
          },
        ],
      },
    };

    const normalized = normalizeEvent(liveEventPayload);
    assert.equal(normalized.isVirtual, false);
    assert.equal(normalized.registrationCount, 368);
    assert.equal(normalized.capacity, 351);
    assert.equal(normalized.timezone, 'America/Toronto');
    assert.equal(normalized.chapterSlug, 'gdg-montreal');
    assert.equal(normalized.agenda.length, 1);
    assert.equal(normalized.agenda[0]?.title, 'Opening Keynote');

    const normalizedCh = normalizeChapter(liveEventPayload.chapter);
    assert.equal(normalizedCh.slug, 'gdg-montreal');
    assert.equal(normalizedCh.logoUrl, 'https://cdn.example.test/gdg-mtl.png');

    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const reqUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(reqUrl);
      const u = new URL(reqUrl);
      const jsonRes = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });

      if (u.pathname === '/api/chapter/') {
        return jsonRes({ detail: 'You do not have permission to perform this action.' }, 403);
      }
      if (u.pathname === '/api/chapter/954/' || u.pathname === '/api/chapter/gdg-montreal/') {
        return jsonRes({ detail: 'You do not have permission to perform this action.' }, 403);
      }
      if (u.pathname === '/api/search/chapter/') {
        const page = u.searchParams.get('page') ?? '1';
        if (page === '1') {
          return jsonRes({
            count: 2,
            links: {
              next: 'https://gdg.example.test/api/search/chapter/?q=montreal&page=2',
              previous: null,
            },
            results: [
              {
                id: 954,
                title: 'GDG Montreal',
                url: 'https://gdg.example.test/gdg-montreal/',
                picture: { url: 'https://cdn.example.test/gdg-mtl.png' },
                member_count: 1942,
              },
            ],
          });
        }
        return jsonRes({
          count: 2,
          links: { next: null, previous: 'https://gdg.example.test/api/search/chapter/?q=montreal&page=1' },
          results: [
            {
              id: 2459,
              title: 'GDG on Campus Polytechnique Montréal',
              url: 'https://gdg.example.test/gdg-on-campus-poly/',
            },
          ],
        });
      }
      if (u.pathname === '/api/chapter/gdg-montreal/event/') {
        return jsonRes({ detail: 'Not found' }, 404);
      }
      if (u.pathname === '/api/chapter/954/event/') {
        return jsonRes({
          count: 1,
          links: { next: null, previous: null },
          results: [{ id: 128961, title: "DevFest MTL '26", status: 'Published' }],
        });
      }
      if (u.pathname === '/api/event/128961/') {
        return jsonRes(liveEventPayload);
      }
      if (
        u.pathname === '/api/event/128961/speaker/' ||
        u.pathname === '/api/event/128961/people/' ||
        u.pathname === '/api/event/128961/agenda/'
      ) {
        return jsonRes({ detail: 'Not found' }, 404);
      }
      if (u.pathname === '/api/cohosted_event/') {
        return jsonRes({ count: 0, next: null, previous: null, results: [] });
      }
      return jsonRes({ detail: 'Unhandled route' }, 404);
    };

    const liveClient = new BevyPublicClient(makeConfig('https://gdg.example.test'), {
      fetchImpl: mockFetch,
    });

    const chapters = await liveClient.listChapters({ search: 'montreal', allPages: true });
    assert.equal(chapters.results.length, 2);
    assert.equal(chapters.results[0]?.id, 954);
    assert.equal(chapters.results[0]?.slug, 'gdg-montreal');

    const events = await liveClient.listChapterEvents('gdg-montreal');
    assert.equal(events.results.length, 1);
    assert.equal(events.results[0]?.id, 128961);
    assert.ok(requestedUrls.some((u) => u.includes('/api/chapter/954/event/')));

    const snapshot = await liveClient.getFullEventSnapshot(128961);
    assert.equal(snapshot.chapter?.id, 954);
    assert.equal(snapshot.chapter?.title, 'GDG Montreal');
    assert.equal(snapshot.chapter?.slug, 'gdg-montreal');
    assert.equal(snapshot.agenda.length, 1);
    assert.deepEqual(snapshot.warnings, []);
    assertNoForbiddenPiiKeys(snapshot);
  });

  it('retries transient HTTP 406 and 429 responses on GET and succeeds on 200', async () => {
    let attempts = 0;
    const retryFetch: typeof fetch = async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ detail: 'Not Acceptable' }), {
          status: 406,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (attempts === 2) {
        return new Response(JSON.stringify({ detail: 'Too Many Requests' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '0' },
        });
      }
      return new Response(JSON.stringify({ id: 954, title: 'GDG Montreal' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const client = new BevyPublicClient(makeConfig('https://gdg.example.test'), {
      fetchImpl: retryFetch,
    });
    const chapter = await client.getChapter(954);
    assert.equal(attempts, 3);
    assert.equal(chapter.id, 954);
    assert.equal(chapter.title, 'GDG Montreal');
  });

  it('extracts public ticketTiers, currency, and partners without leaking raw tickets or PII', () => {
    const ev = normalizeEvent({
      id: 128961,
      title: "DevFest MTL '26",
      currency: 'CAD',
      total_capacity: 351,
      total_attendees: 100,
      tickets: [
        {
          id: 901,
          title: 'General Admission',
          price: 45,
          total_count: 150,
          available: 90,
          visible: true,
          access_code_required: false,
          sale_start_date_naive: '2026-09-01T00:00:00',
          waitlist_enabled: true,
        },
        {
          id: 902,
          title: 'Early Bird',
          price: '25.00',
          total_count: 50,
          available: 0,
          visible: true,
        },
      ],
      partners_list: [
        { id: 1, name: 'Google Cloud', website: 'https://cloud.google.com', tier: 'Gold' },
      ],
      attendees: [{ email: 'secret@example.com' }],
    });

    assert.equal(ev.currency, 'CAD');
    assert.equal(ev.ticketTiers?.length, 2);
    assert.deepEqual(ev.ticketTiers?.[0], {
      id: 901,
      title: 'General Admission',
      price: 45,
      currency: 'CAD',
      capacity: 150,
      available: 90,
      sold: 60,
      visible: true,
      accessCodeRequired: false,
      saleStartDate: '2026-09-01T00:00:00',
      waitlistEnabled: true,
    });
    assert.equal(ev.ticketTiers?.[1]?.sold, 50);
    assert.equal(ev.partners?.length, 1);
    assert.equal(ev.partners?.[0]?.name, 'Google Cloud');
    assert.equal(ev.partners?.[0]?.tier, 'Gold');
    assertNoForbiddenPiiKeys(ev);
  });

  it('falls back to /api/search/event/?chapter_id=... when /api/chapter/{id}/event/ returns 403 or 404', async () => {
    server.clearRouteOverrides();
    server.setRouteOverride('/api/chapter/954/event/', {
      statusCode: 403,
      json: { detail: 'Forbidden' },
    });
    server.setRouteOverride('/api/search/event/', {
      statusCode: 200,
      json: {
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 88001,
            title: 'GDG Montreal Search Fallback Meetup',
            status: 'Published',
            chapter_id: 954,
            start_date: '2026-12-10T18:00:00Z',
          },
        ],
      },
    });

    const client = new BevyPublicClient(makeConfig(baseUrl));
    const res = await client.listChapterEvents(954);
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0]?.id, 88001);
    assert.equal(res.results[0]?.title, 'GDG Montreal Search Fallback Meetup');
    const searchReq = server.requests.find((r) =>
      r.url.includes('/api/search/event/'),
    );
    assert.ok(searchReq, 'Expected fallback request to /api/search/event/');
    assert.match(searchReq.url, /chapter_id=954/);
  });
});
