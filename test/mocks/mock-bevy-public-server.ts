import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedPublicRequest {
  method: string;
  url: string;
  pathname: string;
  query: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
}

export interface RouteOverride {
  statusCode?: number;
  json?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
}

export interface MockBevyPublicServerOptions {
  chapters?: Record<string, unknown>[];
  events?: Record<string, unknown>[];
  speakersByEvent?: Record<string, Record<string, unknown>[]>;
  peopleByEvent?: Record<string, Record<string, unknown>[]>;
  agendaByEvent?: Record<string, Record<string, unknown>[]>;
  cohostedEvents?: Record<string, unknown>[];
  bareArrayPaths?: string[];
  defaultPageSize?: number;
}

function createDefaultChapters(): Record<string, unknown>[] {
  return [
    {
      id: 101,
      title: 'San Francisco Cloud Builders',
      slug: 'sf-cloud-builders',
      description: 'Cloud native talks and workshops in San Francisco.',
      city: 'San Francisco',
      state: 'CA',
      country: 'US',
      timezone: 'America/Los_Angeles',
      url: 'https://community.example.com/sf-cloud-builders/',
      logo_url: 'https://cdn.example.com/chapters/sf-logo.png',
      member_count: 1420,
      email: 'chapter-private@example.com',
      phone_number: '+1-415-555-0101',
    },
    {
      id: 102,
      title: 'New York AI & Systems',
      slug: 'nyc-ai-systems',
      description: 'Distributed systems and AI engineering in NYC.',
      city: 'New York',
      state: 'NY',
      country: 'US',
      timezone: 'America/New_York',
      url: 'https://community.example.com/nyc-ai-systems/',
      logo: { url: 'https://cdn.example.com/chapters/nyc-logo.png' },
      member_count: 980,
    },
    {
      id: 103,
      title: 'London Web & Security',
      slug: 'london-web-sec',
      city: 'London',
      country: 'UK',
      timezone: 'Europe/London',
      url: 'https://community.example.com/london-web-sec/',
      member_count: 640,
    },
  ];
}

function createDefaultEvents(): Record<string, unknown>[] {
  return [
    {
      id: 5001,
      title: 'Zero Trust & Streamable MCP Workshop',
      slug: 'zero-trust-mcp-workshop',
      description: 'Hands-on session covering MCP, OAuth 2.1, and API boundaries.',
      short_description: 'MCP & OAuth 2.1 workshop',
      status: 'Completed',
      event_type: { title: 'Hybrid Workshop', slug: 'hybrid' },
      chapter: {
        id: 101,
        title: 'San Francisco Cloud Builders',
        slug: 'sf-cloud-builders',
        timezone: 'America/Los_Angeles',
      },
      start_date: '2026-10-15T17:00:00Z',
      end_date: '2026-10-15T19:00:00Z',
      is_virtual: true,
      venue: {
        name: 'Mission Tech Hub',
        address: '500 Howard St',
        city: 'San Francisco',
        country: 'US',
      },
      url: 'https://community.example.com/events/details/zero-trust-mcp-workshop/',
      registration_count: 185,
      capacity: 220,
      allows_cohosting: true,
      speakers: [
        {
          id: 1,
          name: 'Ada Lovelace',
          job_title: 'Principal Architect',
          company: 'Analytical Engines',
          email: 'ada-pii@example.com',
          phone: '+1-555-0199',
        },
      ],
      agenda: [
        {
          id: 11,
          title: 'Opening Keynote',
          start_time: '17:00',
          end_time: '17:45',
          stage: 'Main Hall',
          speakers: ['Ada Lovelace'],
        },
      ],
      cohosted_events: [
        {
          id: 9001,
          source_event: 5001,
          chapter: {
            id: 102,
            title: 'New York AI & Systems',
            slug: 'nyc-ai-systems',
          },
          attendee_count: 45,
        },
      ],
      attendees: [{ name: 'Private Attendee', email: 'attendee@example.com' }],
      tickets: [{ code: 'SECRET-TICKET-1', email: 'buyer@example.com' }],
      registrations_pii: [{ phone_number: '+1-555-9999', street: '123 Main St' }],
      email: 'organizer-leak@example.com',
      phone: '+1-555-0000',
      mobile: '+1-555-0001',
      address: '999 Private Ave',
      street: '999 Private Ave',
    },
    {
      id: 5002,
      title: 'NYC Systems Night',
      slug: 'nyc-systems-night',
      status: 'Published',
      event_type_title: 'Meetup',
      chapter_id: 102,
      chapter_title: 'New York AI & Systems',
      chapter_slug: 'nyc-ai-systems',
      start: '2026-11-20T18:30:00Z',
      end: '2026-11-20T20:30:00Z',
      timezone: 'America/New_York',
      is_virtual: false,
      venue_name: 'SoHo Loft',
      city: 'New York',
      country: 'US',
      url: 'https://community.example.com/events/details/nyc-systems-night/',
      attendee_count: 90,
      capacity: 120,
      allows_cohosting: false,
    },
    {
      id: 5003,
      title: 'Global Virtual Security Townhall',
      slug: 'global-virtual-security-townhall',
      status: 'Draft',
      chapter_slug: 'london-web-sec',
      start_date: '2026-12-05T15:00:00Z',
      end_date: '2026-12-05T16:30:00Z',
      is_virtual: true,
      allows_cohosting: true,
    },
  ];
}

function createDefaultSpeakers(): Record<string, Record<string, unknown>[]> {
  return {
    '5001': [
      {
        id: 1,
        full_name: 'Ada Lovelace',
        job_title: 'Principal Architect',
        company_name: 'Analytical Engines',
        bio: 'Author of algorithmic notes and security reviewer.',
        role: 'Keynote Speaker',
        avatar_url: 'https://cdn.example.com/speakers/ada.png',
        email: 'ada-speaker@example.com',
        mobile: '+1-555-8888',
      },
      {
        id: 2,
        first_name: 'Grace',
        last_name: 'Hopper',
        title: 'Distinguished Engineer',
        organization: 'Compiler Labs',
        bio: 'Builds reliable toolchains.',
        role: 'Panelist',
        phone_number: '+1-555-7777',
      },
    ],
  };
}

function createDefaultPeople(): Record<string, Record<string, unknown>[]> {
  return {
    '5002': [
      {
        id: 3,
        name: 'Alan Turing',
        title: 'Research Lead',
        company: 'Bletchley Org',
        email: 'alan-private@example.com',
      },
    ],
  };
}

function createDefaultAgenda(): Record<string, Record<string, unknown>[]> {
  return {
    '5001': [
      {
        id: 11,
        title: 'Opening Keynote',
        description: 'Deep dive into zero trust architecture.',
        start_time: '17:00',
        end_time: '17:45',
        duration_minutes: 45,
        stage: 'Main Hall',
        track: 'Security',
        speakers: [{ name: 'Ada Lovelace', email: 'ada-hidden@example.com' }],
      },
      {
        id: 12,
        title: 'Live MCP Demo',
        start: '17:50',
        end: '18:45',
        room: 'Main Hall',
        speakers: ['Grace Hopper'],
        attendees: ['secret@example.com'],
      },
    ],
  };
}

function createDefaultCohostedEvents(): Record<string, unknown>[] {
  return [
    {
      id: 9001,
      source_event: 5001,
      chapter_id: 102,
      chapter_title: 'New York AI & Systems',
      chapter_slug: 'nyc-ai-systems',
      registration_count: 45,
      email: 'cohost-pii@example.com',
    },
    {
      id: 9002,
      source_event_id: 5001,
      chapter: {
        id: 103,
        title: 'London Web & Security',
        slug: 'london-web-sec',
      },
      attendee_count: 32,
      phone: '+44-20-5555-0100',
    },
  ];
}

export class MockBevyPublicServer {
  private server: http.Server | null = null;
  private baseUrlValue = '';
  private portValue = 0;

  readonly requests: RecordedPublicRequest[] = [];
  private chapters: Record<string, unknown>[];
  private events: Record<string, unknown>[];
  private speakersByEvent: Record<string, Record<string, unknown>[]>;
  private peopleByEvent: Record<string, Record<string, unknown>[]>;
  private agendaByEvent: Record<string, Record<string, unknown>[]>;
  private cohostedEvents: Record<string, unknown>[];
  private bareArrayPaths: Set<string>;
  private defaultPageSize: number;
  private routeOverrides = new Map<string, RouteOverride>();

  constructor(options: MockBevyPublicServerOptions = {}) {
    this.chapters = options.chapters ?? createDefaultChapters();
    this.events = options.events ?? createDefaultEvents();
    this.speakersByEvent = options.speakersByEvent ?? createDefaultSpeakers();
    this.peopleByEvent = options.peopleByEvent ?? createDefaultPeople();
    this.agendaByEvent = options.agendaByEvent ?? createDefaultAgenda();
    this.cohostedEvents = options.cohostedEvents ?? createDefaultCohostedEvents();
    this.bareArrayPaths = new Set(options.bareArrayPaths ?? []);
    this.defaultPageSize = options.defaultPageSize ?? 10;
  }

  get baseUrl(): string {
    return this.baseUrlValue;
  }

  get port(): number {
    return this.portValue;
  }

  resetRequests(): void {
    this.requests.length = 0;
  }

  setRouteOverride(pathOrUrl: string, override: RouteOverride): void {
    this.routeOverrides.set(pathOrUrl, override);
  }

  clearRouteOverrides(): void {
    this.routeOverrides.clear();
  }

  setBareArrayPaths(paths: string[]): void {
    this.bareArrayPaths = new Set(paths);
  }

  setDefaultPageSize(pageSize: number): void {
    this.defaultPageSize = pageSize;
  }

  setChapters(chapters: Record<string, unknown>[]): void {
    this.chapters = chapters;
  }

  setEvents(events: Record<string, unknown>[]): void {
    this.events = events;
  }

  setSpeakersForEvent(eventId: string | number, speakers: Record<string, unknown>[]): void {
    this.speakersByEvent[String(eventId)] = speakers;
  }

  setPeopleForEvent(eventId: string | number, people: Record<string, unknown>[]): void {
    this.peopleByEvent[String(eventId)] = people;
  }

  setAgendaForEvent(eventId: string | number, agenda: Record<string, unknown>[]): void {
    this.agendaByEvent[String(eventId)] = agenda;
  }

  setCohostedEvents(cohosted: Record<string, unknown>[]): void {
    this.cohostedEvents = cohosted;
  }

  async start(): Promise<{ baseUrl: string; port: number }> {
    if (this.server) {
      return { baseUrl: this.baseUrlValue, port: this.portValue };
    }

    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });

    const address = this.server.address() as AddressInfo;
    this.portValue = address.port;
    this.baseUrlValue = `http://127.0.0.1:${address.port}`;
    return { baseUrl: this.baseUrlValue, port: this.portValue };
  }

  async close(): Promise<void> {
    if (!this.server) {
      return;
    }
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve, reject) => {
      srv.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
      srv.closeAllConnections?.();
    });
  }

  private sendJson(
    res: http.ServerResponse,
    statusCode: number,
    payload: unknown,
    extraHeaders?: Record<string, string>,
  ): void {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
      'content-type': 'application/json; charset=utf-8',
      ...extraHeaders,
    });
    res.end(body);
  }

  private sendPaginated(
    res: http.ServerResponse,
    reqUrl: URL,
    items: Record<string, unknown>[],
  ): void {
    if (this.bareArrayPaths.has(reqUrl.pathname)) {
      this.sendJson(res, 200, items);
      return;
    }

    const pageParam = Number.parseInt(reqUrl.searchParams.get('page') ?? '1', 10);
    const page = Number.isInteger(pageParam) && pageParam >= 1 ? pageParam : 1;
    const sizeParam = Number.parseInt(
      reqUrl.searchParams.get('page_size') ?? String(this.defaultPageSize),
      10,
    );
    const pageSize = Number.isInteger(sizeParam) && sizeParam >= 1 ? sizeParam : this.defaultPageSize;

    const startIdx = (page - 1) * pageSize;
    const slice = items.slice(startIdx, startIdx + pageSize);
    const total = items.length;

    let next: string | null = null;
    if (startIdx + pageSize < total) {
      const nextUrl = new URL(reqUrl.toString());
      nextUrl.searchParams.set('page', String(page + 1));
      next = nextUrl.toString();
    }

    let previous: string | null = null;
    if (page > 1) {
      const prevUrl = new URL(reqUrl.toString());
      prevUrl.searchParams.set('page', String(page - 1));
      previous = prevUrl.toString();
    }

    this.sendJson(res, 200, {
      count: total,
      next,
      previous,
      results: slice,
    });
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, this.baseUrlValue || 'http://127.0.0.1');

    const query: Record<string, string> = {};
    for (const [k, v] of parsedUrl.searchParams.entries()) {
      query[k] = v;
    }

    this.requests.push({
      method,
      url: rawUrl,
      pathname: parsedUrl.pathname,
      query,
      headers: { ...req.headers },
    });

    if (method !== 'GET') {
      this.sendJson(res, 405, { detail: `Method ${method} not allowed.` });
      return;
    }

    const fullPathWithSearch = `${parsedUrl.pathname}${parsedUrl.search}`;
    const override =
      this.routeOverrides.get(fullPathWithSearch) ??
      this.routeOverrides.get(parsedUrl.pathname);
    if (override) {
      const status = override.statusCode ?? 200;
      if (override.rawBody !== undefined) {
        res.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          ...override.headers,
        });
        res.end(override.rawBody);
        return;
      }
      this.sendJson(res, status, override.json ?? {}, override.headers);
      return;
    }

    const pathname = parsedUrl.pathname;

    // GET /api/chapter/
    if (pathname === '/api/chapter/') {
      const search = parsedUrl.searchParams.get('search')?.trim().toLowerCase();
      const filtered = search
        ? this.chapters.filter((ch) => {
            const title = String(ch.title ?? ch.name ?? '').toLowerCase();
            const city = String(ch.city ?? '').toLowerCase();
            return title.includes(search) || city.includes(search);
          })
        : this.chapters;
      this.sendPaginated(res, parsedUrl, filtered);
      return;
    }

    // GET /api/chapter/:chapter/event/
    const chapterEventsMatch = /^\/api\/chapter\/([^/]+)\/event\/$/.exec(pathname);
    if (chapterEventsMatch) {
      const chapterRef = decodeURIComponent(chapterEventsMatch[1]!);
      const matchedChapter = this.chapters.find(
        (ch) =>
          String(ch.id) === chapterRef ||
          String(ch.slug ?? '') === chapterRef,
      );
      if (!matchedChapter) {
        this.sendJson(res, 404, { detail: 'Chapter not found.' });
        return;
      }
      const statusFilter = parsedUrl.searchParams.get('status')?.trim().toLowerCase();
      const filtered = this.events.filter((ev) => {
        const chObj = ev.chapter as Record<string, unknown> | undefined;
        const evChapterId = ev.chapter_id ?? ev.chapterId ?? chObj?.id;
        const evChapterSlug = ev.chapter_slug ?? ev.chapterSlug ?? chObj?.slug;
        const matchesChapter =
          String(evChapterId ?? '') === String(matchedChapter.id) ||
          (matchedChapter.slug !== undefined &&
            String(evChapterSlug ?? '') === String(matchedChapter.slug));
        if (!matchesChapter) {
          return false;
        }
        if (statusFilter) {
          return String(ev.status ?? '').toLowerCase() === statusFilter;
        }
        return true;
      });
      this.sendPaginated(res, parsedUrl, filtered);
      return;
    }

    // GET /api/chapter/:chapter/
    const singleChapterMatch = /^\/api\/chapter\/([^/]+)\/$/.exec(pathname);
    if (singleChapterMatch) {
      const ref = decodeURIComponent(singleChapterMatch[1]!);
      const chapter = this.chapters.find(
        (ch) => String(ch.id) === ref || String(ch.slug ?? '') === ref,
      );
      if (!chapter) {
        this.sendJson(res, 404, { detail: 'Chapter not found.' });
        return;
      }
      this.sendJson(res, 200, chapter);
      return;
    }

    // GET /api/event/
    if (pathname === '/api/event/') {
      const statusFilter = parsedUrl.searchParams.get('status')?.trim().toLowerCase();
      const cohostingParam = parsedUrl.searchParams.get('allows_cohosting');
      const search = parsedUrl.searchParams.get('search')?.trim().toLowerCase();

      const filtered = this.events.filter((ev) => {
        if (statusFilter && String(ev.status ?? '').toLowerCase() !== statusFilter) {
          return false;
        }
        if (cohostingParam !== null) {
          const want = cohostingParam === 'true';
          const actual = Boolean(ev.allows_cohosting ?? ev.allowsCohosting ?? false);
          if (actual !== want) {
            return false;
          }
        }
        if (search) {
          const title = String(ev.title ?? ev.name ?? '').toLowerCase();
          const desc = String(ev.description ?? '').toLowerCase();
          if (!title.includes(search) && !desc.includes(search)) {
            return false;
          }
        }
        return true;
      });
      this.sendPaginated(res, parsedUrl, filtered);
      return;
    }

    // GET /api/event/:id/speaker/
    const speakerMatch = /^\/api\/event\/([^/]+)\/speaker\/$/.exec(pathname);
    if (speakerMatch) {
      const eventId = decodeURIComponent(speakerMatch[1]!);
      const list = this.speakersByEvent[eventId];
      if (!list) {
        this.sendJson(res, 404, { detail: 'Speakers not found.' });
        return;
      }
      if (this.bareArrayPaths.has(pathname)) {
        this.sendJson(res, 200, list);
      } else {
        this.sendPaginated(res, parsedUrl, list);
      }
      return;
    }

    // GET /api/event/:id/people/
    const peopleMatch = /^\/api\/event\/([^/]+)\/people\/$/.exec(pathname);
    if (peopleMatch) {
      const eventId = decodeURIComponent(peopleMatch[1]!);
      const list = this.peopleByEvent[eventId];
      if (!list) {
        this.sendJson(res, 404, { detail: 'People not found.' });
        return;
      }
      if (this.bareArrayPaths.has(pathname)) {
        this.sendJson(res, 200, list);
      } else {
        this.sendPaginated(res, parsedUrl, list);
      }
      return;
    }

    // GET /api/event/:id/agenda/
    const agendaMatch = /^\/api\/event\/([^/]+)\/agenda\/$/.exec(pathname);
    if (agendaMatch) {
      const eventId = decodeURIComponent(agendaMatch[1]!);
      const list = this.agendaByEvent[eventId];
      if (!list) {
        this.sendJson(res, 404, { detail: 'Agenda not found.' });
        return;
      }
      if (this.bareArrayPaths.has(pathname)) {
        this.sendJson(res, 200, list);
      } else {
        this.sendPaginated(res, parsedUrl, list);
      }
      return;
    }

    // GET /api/event/:id/
    const singleEventMatch = /^\/api\/event\/([^/]+)\/$/.exec(pathname);
    if (singleEventMatch) {
      const eventId = decodeURIComponent(singleEventMatch[1]!);
      const event = this.events.find(
        (ev) => String(ev.id) === eventId || String(ev.slug ?? '') === eventId,
      );
      if (!event) {
        this.sendJson(res, 404, { detail: 'Event not found.' });
        return;
      }
      this.sendJson(res, 200, event);
      return;
    }

    // GET /api/cohosted_event/
    if (pathname === '/api/cohosted_event/') {
      const sourceEvent = parsedUrl.searchParams.get('source_event')?.trim();
      const filtered = sourceEvent
        ? this.cohostedEvents.filter((item) => {
            const rawSource = item.source_event ?? item.source_event_id ?? item.sourceEventId;
            const sourceId =
              typeof rawSource === 'object' && rawSource !== null
                ? (rawSource as Record<string, unknown>).id
                : rawSource;
            return String(sourceId ?? '') === sourceEvent;
          })
        : this.cohostedEvents;
      this.sendPaginated(res, parsedUrl, filtered);
      return;
    }

    // GET /api/cohosted_event/:id/
    const singleCohostedMatch = /^\/api\/cohosted_event\/([^/]+)\/$/.exec(pathname);
    if (singleCohostedMatch) {
      const cohostId = decodeURIComponent(singleCohostedMatch[1]!);
      const item = this.cohostedEvents.find((c) => String(c.id) === cohostId);
      if (!item) {
        this.sendJson(res, 404, { detail: 'Cohosted event not found.' });
        return;
      }
      this.sendJson(res, 200, item);
      return;
    }

    this.sendJson(res, 404, { detail: `Unknown public API route: ${pathname}` });
  }
}
