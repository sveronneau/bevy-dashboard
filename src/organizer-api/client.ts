import { assertCommunityUrl, type AppConfig } from '../config/config.js';
import { normalizeTicketTier } from '../public-api/normalizer.js';
import { BevyManagerError, McpAuthError } from '../shared/errors.js';
import type {
  BevyTicketTier,
  CohostCandidateChapter,
  EventOrderSummary,
  OrganizerCohostResult,
} from '../shared/types.js';

type UnknownRecord = Record<string, unknown>;

export interface OrganizerDiscountRecord {
  id: number | string;
  code: string;
  title?: string;
  ticketId?: number | string | null;
  discountPct: number;
  discountAmount?: number | null;
  totalCount: number | null;
  availableCount: number | null;
  usedCount: number;
}

export interface OrganizerAttendeeAggregate {
  totalCount: number;
  checkedInCount: number;
  registrationDates: Array<{ date: string; count: number }>;
  ticketTypeCounts: Record<string, number>;
  discountCodeCounts: Record<string, number>;
}

export interface OrganizerEventData {
  source: 'organizer-session' | 'oauth-api';
  tiers: BevyTicketTier[];
  discounts: OrganizerDiscountRecord[];
  attendees: OrganizerAttendeeAggregate | null;
  orders: EventOrderSummary | null;
  warnings: string[];
}

export interface FetchEventAnalyticsOptions {
  sessionId?: string;
  oauthAccessToken?: string | null;
  currency?: string;
}

export interface BevyOrganizerApiClientOptions {
  fetchImpl?: typeof fetch;
}

const RETRY_DELAYS_MS = [250, 750] as const;
const MAX_RETRY_AFTER_MS = 3000;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function asId(value: unknown): number | string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
      const parsed = Number(cleaned);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

function sanitizeHeaderSecret(raw: string | undefined | null): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const clean = raw.replace(/[\r\n]+/g, '').trim();
  return clean.length > 0 ? clean : undefined;
}

function computeRetryDelayMs(response: Response, attempt: number): number {
  const retryAfterRaw = response.headers.get('retry-after');
  if (retryAfterRaw !== null && /^\d+$/.test(retryAfterRaw.trim())) {
    const seconds = Number.parseInt(retryAfterRaw.trim(), 10);
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, seconds * 1000));
  }
  return RETRY_DELAYS_MS[attempt] ?? 750;
}

function extractResultsAndNext(payload: unknown): {
  items: unknown[];
  next: string | null;
} {
  if (Array.isArray(payload)) {
    return { items: payload, next: null };
  }
  if (isRecord(payload) && Array.isArray(payload.results)) {
    const links = isRecord(payload.links) ? payload.links : undefined;
    const rawNext = payload.next ?? links?.next;
    const next =
      typeof rawNext === 'string' && rawNext.trim() !== '' ? rawNext.trim() : null;
    return { items: payload.results, next };
  }
  return { items: [], next: null };
}

function normalizeDiscountRecord(raw: unknown): OrganizerDiscountRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  const code =
    asString(raw.code) ??
    asString(raw.promo_code) ??
    asString(raw.title) ??
    asString(raw.name);
  if (!code) {
    return null;
  }
  const id = asId(raw.id ?? raw.pk) ?? code;
  const ticketId =
    asId(raw.ticket_id ?? raw.ticket) ??
    (isRecord(raw.ticket) ? asId(raw.ticket.id ?? raw.ticket.pk) : undefined) ??
    null;

  const discountType = (asString(raw.discount_type ?? raw.type) ?? '').toLowerCase();
  const explicitPct =
    asNumber(raw.discount_percent) ??
    asNumber(raw.percent_off) ??
    asNumber(raw.discount_percentage);
  const explicitAmt = asNumber(raw.discount_amount ?? raw.amount_off);
  const genericAmount = asNumber(raw.amount ?? raw.discount);

  let discountPct = 0;
  if (explicitPct !== null) {
    discountPct = Math.max(0, Math.min(100, explicitPct));
  } else if (discountType === 'percent' && genericAmount !== null) {
    discountPct = Math.max(0, Math.min(100, genericAmount));
  } else if (
    discountType === '' &&
    explicitAmt === null &&
    genericAmount !== null &&
    genericAmount > 0 &&
    genericAmount <= 100
  ) {
    discountPct = genericAmount;
  }

  const totalCount =
    asNumber(raw.total_count ?? raw.max_uses ?? raw.quantity) ?? null;
  const availableCount =
    asNumber(raw.available_count ?? raw.available) ?? null;
  const explicitUsed = asNumber(raw.used_count ?? raw.times_used ?? raw.used);
  const usedCount =
    explicitUsed !== null && explicitUsed >= 0
      ? explicitUsed
      : totalCount !== null && availableCount !== null
        ? Math.max(0, totalCount - availableCount)
        : 0;

  return {
    id,
    code,
    ...(asString(raw.title ?? raw.name) !== undefined
      ? { title: asString(raw.title ?? raw.name) }
      : {}),
    ticketId,
    discountPct,
    discountAmount:
      explicitAmt ?? (discountType === 'fixed' || discountType === 'amount' ? genericAmount : null),
    totalCount,
    availableCount,
    usedCount,
  };
}

function reduceAttendeesAggregate(rawItems: unknown[]): OrganizerAttendeeAggregate {
  const dateCounts = new Map<string, number>();
  const ticketTypeCounts: Record<string, number> = Object.create(null) as Record<string, number>;
  const discountCodeCounts: Record<string, number> = Object.create(null) as Record<string, number>;
  let totalCount = 0;
  let checkedInCount = 0;

  for (const item of rawItems) {
    if (!isRecord(item)) {
      continue;
    }
    totalCount += 1;

    if (Boolean(item.checked_in ?? item.checkedIn ?? item.is_checked_in)) {
      checkedInCount += 1;
    }

    const rawDate =
      asString(item.created_at) ??
      asString(item.registered_at) ??
      asString(item.created) ??
      asString(item.registration_date);
    if (rawDate) {
      const match = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
      if (match && match[1]) {
        dateCounts.set(match[1], (dateCounts.get(match[1]) ?? 0) + 1);
      }
    }

    const ticketObj = isRecord(item.ticket) ? item.ticket : undefined;
    const ticketTitle =
      asString(item.ticket_title) ??
      asString(item.ticket_type) ??
      asString(ticketObj?.title) ??
      asString(ticketObj?.name);
    if (ticketTitle) {
      ticketTypeCounts[ticketTitle] = (ticketTypeCounts[ticketTitle] ?? 0) + 1;
    }

    const discountObj = isRecord(item.discount) ? item.discount : undefined;
    const discountCode =
      asString(item.discount_code) ??
      asString(item.promo_code) ??
      asString(discountObj?.code);
    if (discountCode) {
      discountCodeCounts[discountCode] = (discountCodeCounts[discountCode] ?? 0) + 1;
    }
  }

  const registrationDates = Array.from(dateCounts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  return {
    totalCount,
    checkedInCount,
    registrationDates,
    ticketTypeCounts,
    discountCodeCounts,
  };
}

function reduceOrdersSummary(
  allOrders: unknown[],
  abandonedOrders: unknown[],
): EventOrderSummary {
  const seenIds = new Set<string>();
  let paidOrderCount = 0;
  let openAbandonedCount = 0;
  let grossOrderRevenue = 0;
  let openAbandonedValue = 0;

  const extractAmount = (rec: UnknownRecord): number => {
    const val =
      asNumber(rec.total_amount) ??
      asNumber(rec.amount) ??
      asNumber(rec.total) ??
      asNumber(rec.price) ??
      asNumber(rec.subtotal) ??
      0;
    return val > 0 ? val : 0;
  };

  const classifyOrder = (raw: unknown, forceAbandoned: boolean): void => {
    if (!isRecord(raw)) {
      return;
    }
    const idVal = asId(raw.id ?? raw.pk ?? raw.order_id);
    if (idVal !== undefined) {
      const idStr = String(idVal);
      if (seenIds.has(idStr)) {
        return;
      }
      seenIds.add(idStr);
    }

    const status = (asString(raw.status) ?? '').toLowerCase();
    const amount = extractAmount(raw);

    if (
      forceAbandoned ||
      status === 'authorized_for_payment' ||
      status === 'pending' ||
      status === 'open'
    ) {
      openAbandonedCount += 1;
      openAbandonedValue += amount;
    } else if (
      status === 'paid' ||
      status === 'completed' ||
      status === 'complete' ||
      status === 'succeeded' ||
      status === 'confirmed'
    ) {
      paidOrderCount += 1;
      grossOrderRevenue += amount;
    }
  };

  for (const raw of abandonedOrders) {
    classifyOrder(raw, true);
  }
  for (const raw of allOrders) {
    classifyOrder(raw, false);
  }

  return {
    paidOrderCount,
    openAbandonedCount,
    grossOrderRevenue: Math.round(grossOrderRevenue * 100) / 100,
    openAbandonedValue: Math.round(openAbandonedValue * 100) / 100,
  };
}

class OrganizerHttpStatusError extends BevyManagerError {
  constructor(statusCode: number, method: string, url: string) {
    super(
      'ORGANIZER_API_HTTP_ERROR',
      `Organizer API ${method} ${url} returned HTTP ${statusCode}`,
      { statusCode },
    );
    this.name = 'OrganizerHttpStatusError';
  }
}

interface ResolvedAuthHeader {
  source: 'organizer-session' | 'oauth-api';
  headerName: 'Cookie' | 'Authorization';
  headerValue: string;
}

function normalizeCohostCandidate(raw: unknown): CohostCandidateChapter | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = asId(raw.id ?? raw.pk ?? raw.chapter_id);
  const title = asString(raw.title ?? raw.name);
  if (id === undefined || !title) {
    return null;
  }
  return {
    id,
    title,
    ...(asString(raw.slug) ? { slug: asString(raw.slug) } : {}),
    ...(asString(raw.city) ? { city: asString(raw.city) } : {}),
    ...(asString(raw.state) ? { state: asString(raw.state) } : {}),
    ...(asString(raw.country) ? { country: asString(raw.country) } : {}),
    ...(asString(raw.url) ? { url: asString(raw.url) } : {}),
  };
}

export class BevyOrganizerApiClient {
  private readonly config: AppConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: AppConfig, options: BevyOrganizerApiClientOptions = {}) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private resolveAuthHeader(options: FetchEventAnalyticsOptions = {}): ResolvedAuthHeader | null {
    const sessionId = sanitizeHeaderSecret(
      options.sessionId ?? this.config.organizerSessionId,
    );
    if (sessionId) {
      return {
        source: 'organizer-session',
        headerName: 'Cookie',
        headerValue: `sessionid=${sessionId}`,
      };
    }
    const oauthToken = sanitizeHeaderSecret(options.oauthAccessToken);
    if (oauthToken) {
      return {
        source: 'oauth-api',
        headerName: 'Authorization',
        headerValue: `Bearer ${oauthToken}`,
      };
    }
    return null;
  }

  private requireAuthHeader(options: FetchEventAnalyticsOptions = {}): ResolvedAuthHeader {
    const resolved = this.resolveAuthHeader(options);
    if (!resolved) {
      throw new McpAuthError(
        'AUTH_REQUIRED',
        'Organizer REST endpoint requires either a Bevy OAuth sign-in token or an organizer sessionid cookie.',
      );
    }
    return resolved;
  }

  private buildApiEndpoint(
    pathname: string,
    query: Record<string, string | number> = {},
  ): { url: string; origin: string } {
    const baseUrl = assertCommunityUrl(this.config);
    const baseParsed = new URL(baseUrl);
    const basePath = baseParsed.pathname.replace(/\/+$/, '');
    const u = new URL(`${baseParsed.origin}${basePath}${pathname}`);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, String(v));
    }
    return { url: u.toString(), origin: baseParsed.origin };
  }

  private async requestJsonWithAuth(
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    authHeaderName: 'Cookie' | 'Authorization',
    authHeaderValue: string,
    body?: unknown,
  ): Promise<unknown> {
    const headers = new Headers();
    headers.set('accept', 'application/json, text/plain;q=0.9, */*;q=0.1');
    headers.set(authHeaderName, authHeaderValue);
    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers.set('content-type', 'application/json');
      serializedBody = JSON.stringify(body);
    }

    const maxAttempts = method === 'GET' ? 3 : 1;
    const initialOrigin = new URL(url).origin;
    let currentUrl = url;
    let response!: Response;
    let rawText = '';

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let redirectCount = 0;
      while (true) {
        response = await this.fetchImpl(currentUrl, {
          method,
          credentials: 'omit',
          redirect: 'manual',
          headers,
          body: serializedBody,
          signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location') ?? '';
          if (
            !location ||
            /\/(login|signin|accounts\/login|o\/authorize)\b/i.test(location)
          ) {
            throw new McpAuthError(
              'AUTH_REQUIRED',
              'Organizer API redirected to sign-in; refresh BEVY_SESSION_ID or OAuth credentials.',
              { statusCode: 401 },
            );
          }
          let nextParsed: URL;
          try {
            nextParsed = new URL(location, currentUrl);
          } catch {
            throw new BevyManagerError(
              'ORGANIZER_API_HTTP_ERROR',
              `Organizer API ${method} ${currentUrl} returned malformed redirect.`,
              { statusCode: 502 },
            );
          }
          if (nextParsed.origin !== initialOrigin || redirectCount >= 2 || method !== 'GET') {
            throw new BevyManagerError(
              'ORGANIZER_API_HTTP_ERROR',
              `Organizer API ${method} ${currentUrl} returned disallowed redirect (HTTP ${response.status}).`,
              { statusCode: 502 },
            );
          }
          currentUrl = nextParsed.toString();
          redirectCount += 1;
          continue;
        }
        break;
      }

      rawText = await response.text();
      if (
        method === 'GET' &&
        (response.status === 406 || response.status === 429) &&
        attempt < maxAttempts - 1
      ) {
        await new Promise((resolve) =>
          setTimeout(resolve, computeRetryDelayMs(response, attempt)),
        );
        continue;
      }
      break;
    }

    if (!response.ok) {
      throw new OrganizerHttpStatusError(response.status, method, currentUrl);
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const trimmed = rawText.trim();
    if (trimmed === '') {
      if (method === 'GET') {
        throw new BevyManagerError(
          'ORGANIZER_API_PARSE_ERROR',
          `Organizer API ${method} ${currentUrl} returned empty response.`,
          { statusCode: 502 },
        );
      }
      return {};
    }
    if (
      contentType.includes('text/html') ||
      /^<!doctype\s+html|^<html\b/i.test(trimmed)
    ) {
      throw new McpAuthError(
        'AUTH_REQUIRED',
        'Organizer API returned an HTML login page instead of JSON; refresh BEVY_SESSION_ID or OAuth credentials.',
        { statusCode: 401 },
      );
    }
    try {
      return JSON.parse(rawText) as unknown;
    } catch (cause) {
      throw new BevyManagerError(
        'ORGANIZER_API_PARSE_ERROR',
        `Organizer API ${method} ${currentUrl} returned invalid JSON.`,
        { statusCode: 502, cause },
      );
    }
  }

  private async getJsonWithAuth(
    url: string,
    authHeaderName: 'Cookie' | 'Authorization',
    authHeaderValue: string,
  ): Promise<unknown> {
    return this.requestJsonWithAuth('GET', url, authHeaderName, authHeaderValue);
  }

  async listCohostCandidateChapters(
    eventId?: string | number,
    options: FetchEventAnalyticsOptions = {},
  ): Promise<CohostCandidateChapter[]> {
    const auth = this.requireAuthHeader(options);
    const query: Record<string, string | number> = {};
    if (eventId !== undefined && String(eventId).trim() !== '') {
      query.event_id = String(eventId).trim();
    }
    const { url, origin } = this.buildApiEndpoint(
      '/api/chapters_user_can_add_as_cohost/',
      query,
    );
    const items = await this.fetchAllPages(url, origin, auth.headerName, auth.headerValue);
    return items
      .map(normalizeCohostCandidate)
      .filter((ch): ch is CohostCandidateChapter => ch !== null);
  }

  async setEventAllowsCohosting(
    eventId: string | number,
    allowsCohosting: boolean,
    options: FetchEventAnalyticsOptions = {},
  ): Promise<OrganizerCohostResult> {
    const auth = this.requireAuthHeader(options);
    const cleanEventId = encodeURIComponent(String(eventId).trim());
    const { url } = this.buildApiEndpoint(`/api/event/${cleanEventId}/`);
    const raw = await this.requestJsonWithAuth(
      'PATCH',
      url,
      auth.headerName,
      auth.headerValue,
      { allows_cohosting: allowsCohosting },
    );
    return {
      eventId,
      allowsCohosting,
      raw,
    };
  }

  async addCohostChapters(
    sourceEventId: string | number,
    chapterIds: Array<string | number>,
    options: FetchEventAnalyticsOptions = {},
  ): Promise<OrganizerCohostResult> {
    const auth = this.requireAuthHeader(options);
    const { url } = this.buildApiEndpoint('/api/cohosted_event/');
    const cleanedIds = chapterIds
      .map((id) => (typeof id === 'number' ? id : id.trim()))
      .filter((id) => id !== '');
    const results: unknown[] = [];
    for (const chapterId of cleanedIds) {
      const payload = await this.requestJsonWithAuth(
        'POST',
        url,
        auth.headerName,
        auth.headerValue,
        {
          source_event: sourceEventId,
          chapter: chapterId,
        },
      );
      results.push(payload);
    }
    return {
      eventId: sourceEventId,
      addedChapters: cleanedIds,
      results,
    };
  }

  async addAllChaptersAsCohosts(
    sourceEventId: string | number,
    options: FetchEventAnalyticsOptions = {},
  ): Promise<OrganizerCohostResult> {
    const auth = this.requireAuthHeader(options);
    const { url } = this.buildApiEndpoint('/api/add_all_chapters_as_event_cohosts/');
    const raw = await this.requestJsonWithAuth(
      'POST',
      url,
      auth.headerName,
      auth.headerValue,
      { source_event: sourceEventId },
    );
    return {
      eventId: sourceEventId,
      addedAll: true,
      raw,
    };
  }

  async getEventTickets(
    eventId: string | number,
    options: FetchEventAnalyticsOptions = {},
  ): Promise<BevyTicketTier[]> {
    const auth = this.requireAuthHeader(options);
    const { url, origin } = this.buildApiEndpoint('/api/ticket/', {
      event: String(eventId).trim(),
      format: 'json',
    });
    const rawTickets = await this.fetchAllPages(url, origin, auth.headerName, auth.headerValue);
    return rawTickets
      .map((entry) => normalizeTicketTier(entry, options.currency))
      .filter((t): t is BevyTicketTier => t !== null);
  }

  async getEventDiscounts(
    eventId: string | number,
    options: FetchEventAnalyticsOptions = {},
  ): Promise<OrganizerDiscountRecord[]> {
    const auth = this.requireAuthHeader(options);
    const { url, origin } = this.buildApiEndpoint('/api/discount/', {
      event: String(eventId).trim(),
      page_size: 500,
      format: 'json',
    });
    const rawDiscounts = await this.fetchAllPages(url, origin, auth.headerName, auth.headerValue);
    return rawDiscounts
      .map(normalizeDiscountRecord)
      .filter((d): d is OrganizerDiscountRecord => d !== null);
  }

  private async fetchAllPages(
    initialUrl: string,
    baseOrigin: string,
    authHeaderName: 'Cookie' | 'Authorization',
    authHeaderValue: string,
    warnings?: string[],
  ): Promise<unknown[]> {
    const visited = new Set<string>([initialUrl]);
    const allItems: unknown[] = [];
    const maxPages = Math.min(this.config.publicMaxPages, 20);
    let currentUrl: string | null = initialUrl;
    let pageCount = 0;

    while (currentUrl !== null && pageCount < maxPages) {
      const payload = await this.getJsonWithAuth(
        currentUrl,
        authHeaderName,
        authHeaderValue,
      );
      const { items, next } = extractResultsAndNext(payload);
      allItems.push(...items);
      pageCount += 1;

      if (!next) {
        break;
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(next, currentUrl);
      } catch {
        warnings?.push(`Organizer pagination stopped on malformed next URL from ${currentUrl}.`);
        break;
      }
      if (nextUrl.origin !== baseOrigin) {
        warnings?.push(`Organizer pagination stopped on cross-origin next URL (${nextUrl.origin}).`);
        break;
      }
      if (visited.has(nextUrl.toString())) {
        warnings?.push(`Organizer pagination stopped due to repeated page URL.`);
        break;
      }
      if (pageCount >= maxPages) {
        warnings?.push(`Organizer pagination reached maxPages (${maxPages}); results may be truncated.`);
        break;
      }
      visited.add(nextUrl.toString());
      currentUrl = nextUrl.toString();
    }

    return allItems;
  }

  async fetchEventAnalyticsData(
    eventId: string | number,
    options: FetchEventAnalyticsOptions = {},
  ): Promise<OrganizerEventData | null> {
    const baseUrl = assertCommunityUrl(this.config);
    const baseParsed = new URL(baseUrl);
    const basePath = baseParsed.pathname.replace(/\/+$/, '');
    const buildUrl = (pathname: string, query: Record<string, string | number>): string => {
      const u = new URL(`${baseParsed.origin}${basePath}${pathname}`);
      for (const [k, v] of Object.entries(query)) {
        u.searchParams.set(k, String(v));
      }
      return u.toString();
    };

    const sessionId = sanitizeHeaderSecret(
      options.sessionId ?? this.config.organizerSessionId,
    );
    const oauthToken = sanitizeHeaderSecret(options.oauthAccessToken);

    let source: 'organizer-session' | 'oauth-api';
    let authHeaderName: 'Cookie' | 'Authorization';
    let authHeaderValue: string;

    if (sessionId) {
      source = 'organizer-session';
      authHeaderName = 'Cookie';
      authHeaderValue = `sessionid=${sessionId}`;
    } else if (oauthToken) {
      source = 'oauth-api';
      authHeaderName = 'Authorization';
      authHeaderValue = `Bearer ${oauthToken}`;
    } else {
      return null;
    }

    const encodedEventId = String(eventId).trim();
    const ticketsUrl = buildUrl('/api/ticket/', {
      event: encodedEventId,
      format: 'json',
    });

    const warnings: string[] = [];
    let rawTickets: unknown[];
    try {
      rawTickets = await this.fetchAllPages(
        ticketsUrl,
        baseParsed.origin,
        authHeaderName,
        authHeaderValue,
        warnings,
      );
    } catch (err) {
      if (
        err instanceof OrganizerHttpStatusError &&
        (err.statusCode === 401 || err.statusCode === 403)
      ) {
        if (source === 'oauth-api') {
          return null;
        }
        return {
          source: 'organizer-session',
          tiers: [],
          discounts: [],
          attendees: null,
          orders: null,
          warnings: [
            'Organizer session cookie was rejected (HTTP 401/403); verify or refresh BEVY_SESSION_ID.',
          ],
        };
      }
      return {
        source,
        tiers: [],
        discounts: [],
        attendees: null,
        orders: null,
        warnings: [
          `Organizer ticket lookup failed: ${err instanceof Error ? err.message : String(err)}`,
        ],
      };
    }

    const tiers = rawTickets
      .map((entry) => normalizeTicketTier(entry, options.currency))
      .filter((t): t is BevyTicketTier => t !== null);

    const discountsUrl = buildUrl('/api/discount/', {
      event: encodedEventId,
      page_size: 500,
      format: 'json',
    });
    const attendeesUrl = buildUrl('/api/attendee/', {
      event: encodedEventId,
      page_size: 500,
      format: 'json',
    });
    const ordersAllUrl = buildUrl('/api/order/', {
      event: encodedEventId,
      page_size: 500,
      format: 'json',
    });
    const ordersOpenUrl = buildUrl('/api/order/', {
      event: encodedEventId,
      status: 'authorized_for_payment',
      page_size: 500,
      format: 'json',
    });

    const [discountsRes, attendeesRes, ordersAllRes, ordersOpenRes] =
      await Promise.allSettled([
        this.fetchAllPages(
          discountsUrl,
          baseParsed.origin,
          authHeaderName,
          authHeaderValue,
          warnings,
        ),
        this.fetchAllPages(
          attendeesUrl,
          baseParsed.origin,
          authHeaderName,
          authHeaderValue,
          warnings,
        ),
        this.fetchAllPages(
          ordersAllUrl,
          baseParsed.origin,
          authHeaderName,
          authHeaderValue,
          warnings,
        ),
        this.fetchAllPages(
          ordersOpenUrl,
          baseParsed.origin,
          authHeaderName,
          authHeaderValue,
          warnings,
        ),
      ]);

    const discounts: OrganizerDiscountRecord[] =
      discountsRes.status === 'fulfilled'
        ? discountsRes.value
            .map(normalizeDiscountRecord)
            .filter((d): d is OrganizerDiscountRecord => d !== null)
        : [];
    if (discountsRes.status === 'rejected') {
      warnings.push(
        `Organizer discount lookup unavailable: ${discountsRes.reason instanceof Error ? discountsRes.reason.message : String(discountsRes.reason)}`,
      );
    }

    const attendees: OrganizerAttendeeAggregate | null =
      attendeesRes.status === 'fulfilled'
        ? reduceAttendeesAggregate(attendeesRes.value)
        : null;
    if (attendeesRes.status === 'rejected') {
      warnings.push(
        `Organizer attendee velocity unavailable: ${attendeesRes.reason instanceof Error ? attendeesRes.reason.message : String(attendeesRes.reason)}`,
      );
    }

    let orders: EventOrderSummary | null = null;
    if (ordersAllRes.status === 'fulfilled' || ordersOpenRes.status === 'fulfilled') {
      orders = reduceOrdersSummary(
        ordersAllRes.status === 'fulfilled' ? ordersAllRes.value : [],
        ordersOpenRes.status === 'fulfilled' ? ordersOpenRes.value : [],
      );
    } else {
      warnings.push(
        `Organizer order lookup unavailable: ${ordersAllRes.reason instanceof Error ? ordersAllRes.reason.message : String(ordersAllRes.reason)}`,
      );
    }

    return {
      source,
      tiers,
      discounts,
      attendees,
      orders,
      warnings,
    };
  }
}
