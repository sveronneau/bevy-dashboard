import { assertCommunityUrl, type AppConfig } from '../config/config.js';
import { normalizeTicketTier } from '../public-api/normalizer.js';
import type { BevyTicketTier, EventOrderSummary } from '../shared/types.js';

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
  const ticketTypeCounts: Record<string, number> = {};
  const discountCodeCounts: Record<string, number> = {};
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

class OrganizerHttpStatusError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, url: string) {
    super(`Organizer API GET ${url} returned HTTP ${statusCode}`);
    this.name = 'OrganizerHttpStatusError';
    this.statusCode = statusCode;
  }
}

export class BevyOrganizerApiClient {
  private readonly config: AppConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: AppConfig, options: BevyOrganizerApiClientOptions = {}) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private async getJsonWithAuth(
    url: string,
    authHeaderName: 'Cookie' | 'Authorization',
    authHeaderValue: string,
  ): Promise<unknown> {
    const headers = new Headers();
    headers.set('accept', 'application/json, text/plain;q=0.9, */*;q=0.1');
    headers.set(authHeaderName, authHeaderValue);

    const maxAttempts = 3;
    let response!: Response;
    let rawText = '';

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      response = await this.fetchImpl(url, {
        method: 'GET',
        credentials: 'omit',
        headers,
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
      });
      rawText = await response.text();
      if (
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
      throw new OrganizerHttpStatusError(response.status, url);
    }
    if (rawText.trim() === '') {
      throw new Error(`Organizer API GET ${url} returned empty response.`);
    }
    return JSON.parse(rawText) as unknown;
  }

  private async fetchAllPages(
    initialUrl: string,
    baseOrigin: string,
    authHeaderName: 'Cookie' | 'Authorization',
    authHeaderValue: string,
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
      const nextUrl: URL = new URL(next, currentUrl);
      if (nextUrl.origin !== baseOrigin || visited.has(nextUrl.toString())) {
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

    let rawTickets: unknown[];
    try {
      rawTickets = await this.fetchAllPages(
        ticketsUrl,
        baseParsed.origin,
        authHeaderName,
        authHeaderValue,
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
        ),
        this.fetchAllPages(
          attendeesUrl,
          baseParsed.origin,
          authHeaderName,
          authHeaderValue,
        ),
        this.fetchAllPages(
          ordersAllUrl,
          baseParsed.origin,
          authHeaderName,
          authHeaderValue,
        ),
        this.fetchAllPages(
          ordersOpenUrl,
          baseParsed.origin,
          authHeaderName,
          authHeaderValue,
        ),
      ]);

    const warnings: string[] = [];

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
