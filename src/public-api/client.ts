import { assertCommunityUrl, validateSafeHttpUrl, type AppConfig } from '../config/config.js';
import { PublicApiError } from '../shared/errors.js';
import type {
  BevyAgendaItem,
  BevyChapter,
  BevyCohostedEvent,
  BevyEvent,
  BevySpeaker,
  EventSnapshot,
  PaginatedResult,
} from '../shared/types.js';
import {
  normalizeAgendaItem,
  normalizeChapter,
  normalizeCohostedEvent,
  normalizeEvent,
  normalizeSpeaker,
} from './normalizer.js';

export interface BevyPublicClientOptions {
  fetchImpl?: typeof fetch;
}

export interface ListChaptersOptions {
  page?: number;
  pageSize?: number;
  search?: string;
  allPages?: boolean;
}

export interface ListChapterEventsOptions {
  page?: number;
  pageSize?: number;
  status?: string;
  allPages?: boolean;
}

export interface ListEventsOptions {
  page?: number;
  pageSize?: number;
  status?: string;
  allowsCohosting?: boolean;
  search?: string;
  allPages?: boolean;
}

export interface ListCohostedEventsOptions {
  page?: number;
  pageSize?: number;
  allPages?: boolean;
}

export interface RequestGetOptions {
  method?: string;
  headers?: Record<string, string>;
}

const RESTRICTED_HEADER_NAMES = new Set([
  'authorization',
  'cookie',
  'x-api-key',
  'proxy-authorization',
  'set-cookie',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildSanitizedHeaders(extraHeaders?: Record<string, string>): Headers {
  const headers = new Headers();
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      if (!RESTRICTED_HEADER_NAMES.has(key.toLowerCase())) {
        headers.set(key, value);
      }
    }
  }
  if (!headers.has('accept')) {
    headers.set('accept', 'application/json, text/plain;q=0.9, */*;q=0.1');
  }
  return headers;
}

const DEFAULT_RETRY_DELAYS_MS = [250, 750] as const;
const MAX_RETRY_AFTER_MS = 3000;

function computeRetryDelayMs(response: Response, retryIndex: number): number {
  const retryAfterRaw = response.headers.get('retry-after');
  if (retryAfterRaw !== null && /^\d+$/.test(retryAfterRaw.trim())) {
    const seconds = Number.parseInt(retryAfterRaw.trim(), 10);
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, seconds * 1000));
  }
  return DEFAULT_RETRY_DELAYS_MS[retryIndex] ?? 750;
}

function pickRicherString(primary: string | undefined, secondary: string | undefined): string | undefined {
  const p = primary?.trim();
  const s = secondary?.trim();
  if (p && s) {
    return s.length > p.length ? s : p;
  }
  return p || s || undefined;
}

function mergeSpeakerRecords(base: BevySpeaker, incoming: BevySpeaker): BevySpeaker {
  const merged: BevySpeaker = {
    name: pickRicherString(base.name, incoming.name) ?? '',
  };
  const id = base.id ?? incoming.id;
  if (id !== undefined) {
    merged.id = id;
  }
  const title = pickRicherString(base.title, incoming.title);
  if (title !== undefined) {
    merged.title = title;
  }
  const company = pickRicherString(base.company, incoming.company);
  if (company !== undefined) {
    merged.company = company;
  }
  const bio = pickRicherString(base.bio, incoming.bio);
  if (bio !== undefined) {
    merged.bio = bio;
  }
  const role = pickRicherString(base.role, incoming.role);
  if (role !== undefined) {
    merged.role = role;
  }
  const avatarUrl = pickRicherString(base.avatarUrl, incoming.avatarUrl);
  if (avatarUrl !== undefined) {
    merged.avatarUrl = avatarUrl;
  }
  return merged;
}

function mergeSpeakers(embedded: BevySpeaker[], fetched: BevySpeaker[]): BevySpeaker[] {
  const merged: BevySpeaker[] = [];
  const byId = new Map<string, number>();
  const byName = new Map<string, number>();

  const addOrMerge = (speaker: BevySpeaker): void => {
    const idKey = speaker.id !== undefined ? String(speaker.id).trim() : '';
    const nameKey = speaker.name.trim().toLowerCase();

    let existingIdx: number | undefined;
    if (idKey !== '') {
      existingIdx = byId.get(idKey);
    }
    if (existingIdx === undefined && nameKey !== '') {
      const nameIdx = byName.get(nameKey);
      if (nameIdx !== undefined) {
        const candidate = merged[nameIdx];
        if (candidate && (idKey === '' || candidate.id === undefined || String(candidate.id) === idKey)) {
          existingIdx = nameIdx;
        }
      }
    }

    if (existingIdx !== undefined) {
      const current = merged[existingIdx]!;
      const updated = mergeSpeakerRecords(current, speaker);
      merged[existingIdx] = updated;
      if (updated.id !== undefined) {
        byId.set(String(updated.id).trim(), existingIdx);
      }
      const updatedNameKey = updated.name.trim().toLowerCase();
      if (updatedNameKey !== '') {
        byName.set(updatedNameKey, existingIdx);
      }
      return;
    }

    const nextIdx = merged.length;
    merged.push(speaker);
    if (idKey !== '') {
      byId.set(idKey, nextIdx);
    }
    if (nameKey !== '') {
      byName.set(nameKey, nextIdx);
    }
  };

  for (const s of embedded) {
    addOrMerge(s);
  }
  for (const s of fetched) {
    addOrMerge(s);
  }
  return merged;
}

function mergeStringLists(a: string[], b: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of [...a, ...b]) {
    const trimmed = item.trim();
    if (trimmed === '') {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function mergeAgendaItemRecords(base: BevyAgendaItem, incoming: BevyAgendaItem): BevyAgendaItem {
  const merged: BevyAgendaItem = {
    title: pickRicherString(base.title, incoming.title) ?? '',
    speakers: mergeStringLists(base.speakers, incoming.speakers),
  };
  const id = base.id ?? incoming.id;
  if (id !== undefined) {
    merged.id = id;
  }
  const description = pickRicherString(base.description, incoming.description);
  if (description !== undefined) {
    merged.description = description;
  }
  const startTime = base.startTime ?? incoming.startTime;
  if (startTime !== undefined) {
    merged.startTime = startTime;
  }
  const endTime = base.endTime ?? incoming.endTime;
  if (endTime !== undefined) {
    merged.endTime = endTime;
  }
  const durationMinutes =
    typeof base.durationMinutes === 'number'
      ? base.durationMinutes
      : typeof incoming.durationMinutes === 'number'
        ? incoming.durationMinutes
        : (base.durationMinutes ?? incoming.durationMinutes);
  if (durationMinutes !== undefined) {
    merged.durationMinutes = durationMinutes;
  }
  const stage = pickRicherString(base.stage, incoming.stage);
  if (stage !== undefined) {
    merged.stage = stage;
  }
  const track = pickRicherString(base.track, incoming.track);
  if (track !== undefined) {
    merged.track = track;
  }
  return merged;
}

function mergeAgendaItems(
  embedded: BevyAgendaItem[],
  fetched: BevyAgendaItem[],
): BevyAgendaItem[] {
  const merged: BevyAgendaItem[] = [];
  const byId = new Map<string, number>();
  const byTitleStart = new Map<string, number>();

  const makeTitleStartKey = (item: BevyAgendaItem): string => {
    const title = item.title.trim().toLowerCase();
    const start = (item.startTime ?? '').trim().toLowerCase();
    return title !== '' ? `${title}\0${start}` : '';
  };

  const addOrMerge = (item: BevyAgendaItem): void => {
    const idKey = item.id !== undefined ? String(item.id).trim() : '';
    const titleStartKey = makeTitleStartKey(item);

    let existingIdx: number | undefined;
    if (idKey !== '') {
      existingIdx = byId.get(idKey);
    }
    if (existingIdx === undefined && titleStartKey !== '') {
      const candidateIdx = byTitleStart.get(titleStartKey);
      if (candidateIdx !== undefined) {
        const candidate = merged[candidateIdx];
        if (candidate && (idKey === '' || candidate.id === undefined || String(candidate.id) === idKey)) {
          existingIdx = candidateIdx;
        }
      }
    }

    if (existingIdx !== undefined) {
      const current = merged[existingIdx]!;
      const updated = mergeAgendaItemRecords(current, item);
      merged[existingIdx] = updated;
      if (updated.id !== undefined) {
        byId.set(String(updated.id).trim(), existingIdx);
      }
      const updatedKey = makeTitleStartKey(updated);
      if (updatedKey !== '') {
        byTitleStart.set(updatedKey, existingIdx);
      }
      return;
    }

    const nextIdx = merged.length;
    merged.push(item);
    if (idKey !== '') {
      byId.set(idKey, nextIdx);
    }
    if (titleStartKey !== '') {
      byTitleStart.set(titleStartKey, nextIdx);
    }
  };

  for (const item of embedded) {
    addOrMerge(item);
  }
  for (const item of fetched) {
    addOrMerge(item);
  }
  return merged;
}

function mergeCohostedEvents(
  embedded: BevyCohostedEvent[],
  fetched: BevyCohostedEvent[],
): BevyCohostedEvent[] {
  const merged: BevyCohostedEvent[] = [];
  const seenKeys = new Map<string, number>();

  const getKey = (item: BevyCohostedEvent): string => {
    const id = String(item.id).trim();
    if (id !== '') {
      return `id:${id}`;
    }
    return `chapter:${String(item.chapterId).trim()}:${String(item.sourceEventId).trim()}`;
  };

  for (const item of [...embedded, ...fetched]) {
    const key = getKey(item);
    const existingIdx = seenKeys.get(key);
    if (existingIdx === undefined) {
      seenKeys.set(key, merged.length);
      merged.push(item);
    } else {
      const current = merged[existingIdx]!;
      merged[existingIdx] = {
        id: current.id !== '' ? current.id : item.id,
        sourceEventId: current.sourceEventId !== '' ? current.sourceEventId : item.sourceEventId,
        chapterId: current.chapterId !== '' ? current.chapterId : item.chapterId,
        ...(pickRicherString(current.chapterTitle, item.chapterTitle) !== undefined
          ? { chapterTitle: pickRicherString(current.chapterTitle, item.chapterTitle) }
          : {}),
        ...(pickRicherString(current.chapterSlug, item.chapterSlug) !== undefined
          ? { chapterSlug: pickRicherString(current.chapterSlug, item.chapterSlug) }
          : {}),
        ...(current.registrationCount !== undefined || item.registrationCount !== undefined
          ? {
              registrationCount:
                typeof current.registrationCount === 'number'
                  ? current.registrationCount
                  : (item.registrationCount ?? current.registrationCount),
            }
          : {}),
      };
    }
  }
  return merged;
}

function formatWarning(label: string, reason: unknown): string {
  if (reason instanceof Error) {
    return `${label}: ${reason.message}`;
  }
  return `${label}: ${String(reason)}`;
}

export class BevyPublicClient {
  private readonly config: AppConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: AppConfig, options: BevyPublicClientOptions = {}) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async requestGet<T = unknown>(
    url: string,
    options: RequestGetOptions = {},
  ): Promise<T> {
    if (options.method !== undefined && options.method.toUpperCase() !== 'GET') {
      throw new PublicApiError(
        'PUBLIC_API_METHOD_FORBIDDEN',
        `Public API client only permits GET requests (attempted ${options.method.toUpperCase()}).`,
        { details: { method: options.method.toUpperCase(), url } },
      );
    }

    const headers = buildSanitizedHeaders(options.headers);
    const maxAttempts = 3;
    const initialOrigin = new URL(url).origin;
    let currentUrl = url;
    let response!: Response;
    let rawText = '';

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let redirectCount = 0;
      try {
        while (true) {
          response = await this.fetchImpl(currentUrl, {
            method: 'GET',
            credentials: 'omit',
            redirect: 'manual',
            headers,
            signal: AbortSignal.timeout(this.config.requestTimeoutMs),
          });
          if (response.status >= 300 && response.status < 400) {
            const loc = response.headers.get('location');
            if (!loc || redirectCount >= 2) {
              throw new PublicApiError(
                'PUBLIC_API_HTTP_ERROR',
                `Public API GET ${currentUrl} returned unexpected redirect HTTP ${response.status}`,
                { statusCode: response.status, details: { url: currentUrl } },
              );
            }
            const nextParsed = validateSafeHttpUrl(new URL(loc, currentUrl).toString(), {
              allowInsecureHttp: this.config.allowInsecureHttp,
              fieldName: 'redirect Location',
              errorKind: 'config',
            });
            if (nextParsed.origin !== initialOrigin) {
              throw new PublicApiError(
                'PUBLIC_API_CROSS_ORIGIN_NEXT',
                `Public API GET ${currentUrl} redirected cross-origin to ${nextParsed.origin}`,
                { statusCode: response.status, details: { url: currentUrl } },
              );
            }
            currentUrl = nextParsed.toString();
            redirectCount += 1;
            continue;
          }
          break;
        }
      } catch (cause) {
        if (cause instanceof PublicApiError) {
          throw cause;
        }
        throw new PublicApiError(
          'PUBLIC_API_HTTP_ERROR',
          `Public API GET request failed for ${currentUrl}: ${cause instanceof Error ? cause.message : String(cause)}`,
          { retryable: true, cause, details: { url: currentUrl } },
        );
      }

      try {
        rawText = await response.text();
      } catch (cause) {
        throw new PublicApiError(
          'PUBLIC_API_HTTP_ERROR',
          `Failed reading response body from ${url}`,
          { statusCode: response.status, retryable: true, cause, details: { url } },
        );
      }

      if (
        (response.status === 406 || response.status === 429) &&
        attempt < maxAttempts - 1
      ) {
        const delayMs = computeRetryDelayMs(response, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      break;
    }

    if (!response.ok) {
      throw new PublicApiError(
        'PUBLIC_API_HTTP_ERROR',
        `Public API GET ${url} returned HTTP ${response.status}`,
        {
          statusCode: response.status,
          retryable:
            response.status >= 500 || response.status === 429 || response.status === 406,
          details: { url, statusCode: response.status },
        },
      );
    }

    if (rawText.trim() === '') {
      throw new PublicApiError(
        'PUBLIC_API_PARSE_ERROR',
        `Public API GET ${url} returned an empty response body.`,
        { statusCode: response.status, details: { url } },
      );
    }

    try {
      return JSON.parse(rawText) as T;
    } catch (cause) {
      throw new PublicApiError(
        'PUBLIC_API_PARSE_ERROR',
        `Public API GET ${url} returned invalid JSON.`,
        { statusCode: response.status, cause, details: { url } },
      );
    }
  }

  private buildUrl(
    pathname: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): { baseOrigin: string; url: string } {
    const baseUrl = assertCommunityUrl(this.config);
    const baseParsed = new URL(baseUrl);
    const basePath = baseParsed.pathname.replace(/\/+$/, '');
    const target = new URL(`${baseParsed.origin}${basePath}${pathname}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
          target.searchParams.set(key, String(value));
        }
      }
    }
    return { baseOrigin: baseParsed.origin, url: target.toString() };
  }

  private parsePaginatedPage<T>(
    payload: unknown,
    normalizer: (raw: unknown) => T,
    url: string,
  ): PaginatedResult<T> {
    if (Array.isArray(payload)) {
      return {
        count: payload.length,
        next: null,
        previous: null,
        results: payload.map((item) => normalizer(item)),
      };
    }

    if (isRecord(payload) && Array.isArray(payload.results)) {
      const links = isRecord(payload.links) ? payload.links : undefined;
      const count =
        typeof payload.count === 'number' && Number.isFinite(payload.count)
          ? payload.count
          : null;
      const rawNext = payload.next ?? links?.next;
      const next =
        typeof rawNext === 'string' && rawNext.trim() !== ''
          ? rawNext.trim()
          : null;
      const rawPrev = payload.previous ?? links?.previous;
      const previous =
        typeof rawPrev === 'string' && rawPrev.trim() !== ''
          ? rawPrev.trim()
          : null;
      return {
        count,
        next,
        previous,
        results: payload.results.map((item) => normalizer(item)),
      };
    }

    throw new PublicApiError(
      'PUBLIC_API_PARSE_ERROR',
      `Unexpected JSON shape from ${url}: expected array or paginated results object.`,
      { details: { url } },
    );
  }

  private async fetchPaginated<T>(
    initialUrl: string,
    baseOrigin: string,
    normalizer: (raw: unknown) => T,
    allPages: boolean,
  ): Promise<PaginatedResult<T>> {
    const visitedUrls = new Set<string>([initialUrl]);
    let currentUrl = initialUrl;

    const firstPayload = await this.requestGet<unknown>(currentUrl);
    const firstPage = this.parsePaginatedPage(firstPayload, normalizer, currentUrl);

    if (!allPages || firstPage.next === null) {
      return firstPage;
    }

    const aggregatedResults: T[] = [...firstPage.results];
    let latestCount = firstPage.count;
    const firstPrevious = firstPage.previous;
    let nextRaw: string | null = firstPage.next;
    let pagesFetched = 1;
    let truncated = false;

    while (nextRaw !== null) {
      let resolvedNext: URL;
      try {
        resolvedNext = new URL(nextRaw, currentUrl);
      } catch (cause) {
        throw new PublicApiError(
          'PUBLIC_API_CROSS_ORIGIN_NEXT',
          `Invalid pagination next URL "${nextRaw}"`,
          { cause, details: { next: nextRaw } },
        );
      }

      if (resolvedNext.origin !== baseOrigin) {
        throw new PublicApiError(
          'PUBLIC_API_CROSS_ORIGIN_NEXT',
          `Refusing cross-origin pagination next URL "${resolvedNext.toString()}" (expected origin ${baseOrigin}).`,
          {
            details: {
              expectedOrigin: baseOrigin,
              actualOrigin: resolvedNext.origin,
              next: resolvedNext.toString(),
            },
          },
        );
      }

      const nextUrl = resolvedNext.toString();
      if (visitedUrls.has(nextUrl)) {
        throw new PublicApiError(
          'PUBLIC_API_PAGINATION_LOOP',
          `Pagination loop detected at ${nextUrl}.`,
          { details: { url: nextUrl } },
        );
      }

      if (pagesFetched >= this.config.publicMaxPages) {
        truncated = true;
        break;
      }

      visitedUrls.add(nextUrl);
      currentUrl = nextUrl;
      const pagePayload = await this.requestGet<unknown>(currentUrl);
      const page = this.parsePaginatedPage(pagePayload, normalizer, currentUrl);
      aggregatedResults.push(...page.results);
      if (page.count !== null) {
        latestCount = page.count;
      }
      nextRaw = page.next;
      pagesFetched += 1;
    }

    const result: PaginatedResult<T> = {
      count: latestCount ?? aggregatedResults.length,
      next: truncated ? nextRaw : null,
      previous: firstPrevious,
      results: aggregatedResults,
    };
    if (truncated) {
      result.truncated = true;
    }
    return result;
  }

  private extractCollectionItems<T>(
    payload: unknown,
    normalizer: (raw: unknown) => T,
    url: string,
    extraKeys: string[] = [],
  ): T[] {
    if (Array.isArray(payload)) {
      return payload.map((item) => normalizer(item));
    }
    if (isRecord(payload)) {
      for (const key of ['results', ...extraKeys]) {
        const candidate = payload[key];
        if (Array.isArray(candidate)) {
          return candidate.map((item) => normalizer(item));
        }
      }
    }
    throw new PublicApiError(
      'PUBLIC_API_PARSE_ERROR',
      `Unexpected JSON shape from ${url}: expected array or collection object.`,
      { details: { url } },
    );
  }

  private async searchPublicChapters(
    options: ListChaptersOptions = {},
  ): Promise<PaginatedResult<BevyChapter>> {
    const { baseOrigin, url } = this.buildUrl('/api/search/chapter/', {
      q: options.search,
      page: options.page,
      page_size: options.pageSize,
    });
    return this.fetchPaginated(url, baseOrigin, normalizeChapter, Boolean(options.allPages));
  }

  async listChapters(
    options: ListChaptersOptions = {},
  ): Promise<PaginatedResult<BevyChapter>> {
    const { baseOrigin, url } = this.buildUrl('/api/chapter/', {
      page: options.page,
      page_size: options.pageSize,
      search: options.search,
    });
    try {
      return await this.fetchPaginated(
        url,
        baseOrigin,
        normalizeChapter,
        Boolean(options.allPages),
      );
    } catch (err) {
      if (
        err instanceof PublicApiError &&
        (err.statusCode === 403 || err.statusCode === 404)
      ) {
        return this.searchPublicChapters(options);
      }
      throw err;
    }
  }

  async getChapter(chapterIdOrSlug: string | number): Promise<BevyChapter> {
    const rawRef = String(chapterIdOrSlug).trim();
    const encoded = encodeURIComponent(rawRef);
    const { url } = this.buildUrl(`/api/chapter/${encoded}/`);
    try {
      const payload = await this.requestGet<unknown>(url);
      if (!isRecord(payload)) {
        throw new PublicApiError(
          'PUBLIC_API_PARSE_ERROR',
          `Expected chapter JSON object from ${url}.`,
          { details: { url } },
        );
      }
      return normalizeChapter(payload);
    } catch (err) {
      if (
        err instanceof PublicApiError &&
        (err.statusCode === 403 || err.statusCode === 404)
      ) {
        const target = rawRef.toLowerCase();
        const findMatch = (chapters: BevyChapter[]): BevyChapter | undefined =>
          chapters.find(
            (ch) =>
              String(ch.id).toLowerCase() === target ||
              (ch.slug ?? '').toLowerCase() === target ||
              ch.title.toLowerCase() === target,
          );

        try {
          const primary = await this.searchPublicChapters({
            search: rawRef,
            pageSize: 25,
          });
          const matchedPrimary = findMatch(primary.results);
          if (matchedPrimary) {
            return matchedPrimary;
          }

          if (rawRef.includes('-')) {
            const spacedQuery = rawRef.replace(/-/g, ' ').trim();
            if (spacedQuery !== '') {
              const secondary = await this.searchPublicChapters({
                search: spacedQuery,
                pageSize: 25,
              });
              const matchedSecondary = findMatch(secondary.results);
              if (matchedSecondary) {
                return matchedSecondary;
              }
            }
          }
        } catch {
          // Rethrow original PublicApiError below
        }
      }
      throw err;
    }
  }

  private async searchPublicChapterEvents(
    chapterId: string | number,
    options: ListChapterEventsOptions = {},
  ): Promise<PaginatedResult<BevyEvent>> {
    const { baseOrigin, url } = this.buildUrl('/api/search/event/', {
      chapter_id: chapterId,
      page: options.page,
      page_size: options.pageSize,
      status: options.status,
    });
    return this.fetchPaginated(url, baseOrigin, normalizeEvent, Boolean(options.allPages));
  }

  async listChapterEvents(
    chapterIdOrSlug: string | number,
    options: ListChapterEventsOptions = {},
  ): Promise<PaginatedResult<BevyEvent>> {
    const rawRef = String(chapterIdOrSlug).trim();
    const encoded = encodeURIComponent(rawRef);
    const { baseOrigin, url } = this.buildUrl(`/api/chapter/${encoded}/event/`, {
      page: options.page,
      page_size: options.pageSize,
      status: options.status,
    });
    try {
      return await this.fetchPaginated(
        url,
        baseOrigin,
        normalizeEvent,
        Boolean(options.allPages),
      );
    } catch (err) {
      if (
        err instanceof PublicApiError &&
        (err.statusCode === 403 || err.statusCode === 404 || err.statusCode === 400)
      ) {
        let resolvedId = /^\d+$/.test(rawRef) ? rawRef : '';
        if (resolvedId === '') {
          try {
            const resolved = await this.getChapter(rawRef);
            const candidateId = String(resolved.id).trim();
            if (candidateId !== '') {
              resolvedId = candidateId;
            }
          } catch {
            throw err;
          }
        }
        if (resolvedId !== '' && resolvedId !== rawRef) {
          const retryTarget = this.buildUrl(
            `/api/chapter/${encodeURIComponent(resolvedId)}/event/`,
            {
              page: options.page,
              page_size: options.pageSize,
              status: options.status,
            },
          );
          try {
            return await this.fetchPaginated(
              retryTarget.url,
              retryTarget.baseOrigin,
              normalizeEvent,
              Boolean(options.allPages),
            );
          } catch (retryErr) {
            if (
              retryErr instanceof PublicApiError &&
              (retryErr.statusCode === 403 || retryErr.statusCode === 404)
            ) {
              return this.searchPublicChapterEvents(resolvedId, options);
            }
            throw retryErr;
          }
        }
        if (resolvedId !== '' && (err.statusCode === 403 || err.statusCode === 404)) {
          return this.searchPublicChapterEvents(resolvedId, options);
        }
      }
      throw err;
    }
  }

  async listEvents(options: ListEventsOptions = {}): Promise<PaginatedResult<BevyEvent>> {
    const { baseOrigin, url } = this.buildUrl('/api/event/', {
      page: options.page,
      page_size: options.pageSize,
      status: options.status,
      allows_cohosting: options.allowsCohosting,
      search: options.search,
    });
    return this.fetchPaginated(url, baseOrigin, normalizeEvent, Boolean(options.allPages));
  }

  private async fetchEventWithEmbeddedChapter(eventId: string | number): Promise<{
    event: BevyEvent;
    embeddedChapter: BevyChapter | null;
  }> {
    const encoded = encodeURIComponent(String(eventId));
    const { url } = this.buildUrl(`/api/event/${encoded}/`);
    const payload = await this.requestGet<unknown>(url);
    if (!isRecord(payload)) {
      throw new PublicApiError(
        'PUBLIC_API_PARSE_ERROR',
        `Expected event JSON object from ${url}.`,
        { details: { url } },
      );
    }
    return {
      event: normalizeEvent(payload),
      embeddedChapter: isRecord(payload.chapter) ? normalizeChapter(payload.chapter) : null,
    };
  }

  async getEvent(eventId: string | number): Promise<BevyEvent> {
    const { event } = await this.fetchEventWithEmbeddedChapter(eventId);
    return event;
  }

  async getEventSpeakers(
    eventId: string | number,
    embeddedEvent?: BevyEvent,
  ): Promise<BevySpeaker[]> {
    const encoded = encodeURIComponent(String(eventId));
    const { baseOrigin, url: speakerUrl } = this.buildUrl(`/api/event/${encoded}/speaker/`);

    const fetchCollectionPages = async (
      targetUrl: string,
      fallbackKeys: string[],
    ): Promise<BevySpeaker[]> => {
      const payload = await this.requestGet<unknown>(targetUrl);
      if (isRecord(payload) && Array.isArray(payload.results)) {
        const firstPage = this.parsePaginatedPage(payload, normalizeSpeaker, targetUrl);
        if (firstPage.next === null) {
          return firstPage.results;
        }
        const paged = await this.fetchPaginated(targetUrl, baseOrigin, normalizeSpeaker, true);
        return paged.results;
      }
      return this.extractCollectionItems(payload, normalizeSpeaker, targetUrl, fallbackKeys);
    };

    let fetchedSpeakers: BevySpeaker[] = [];
    try {
      fetchedSpeakers = await fetchCollectionPages(speakerUrl, ['speakers', 'items']);
    } catch (err) {
      if (err instanceof PublicApiError && err.statusCode === 404) {
        const { url: peopleUrl } = this.buildUrl(`/api/event/${encoded}/people/`);
        try {
          fetchedSpeakers = await fetchCollectionPages(peopleUrl, ['people', 'speakers', 'items']);
        } catch (peopleErr) {
          if (peopleErr instanceof PublicApiError && peopleErr.statusCode === 404) {
            fetchedSpeakers = [];
          } else {
            throw peopleErr;
          }
        }
      } else {
        throw err;
      }
    }

    return mergeSpeakers(embeddedEvent?.speakers ?? [], fetchedSpeakers);
  }

  async getEventAgenda(
    eventId: string | number,
    embeddedEvent?: BevyEvent,
  ): Promise<BevyAgendaItem[]> {
    const encoded = encodeURIComponent(String(eventId));
    const { baseOrigin, url } = this.buildUrl(`/api/event/${encoded}/agenda/`);

    let fetchedAgenda: BevyAgendaItem[] = [];
    try {
      const payload = await this.requestGet<unknown>(url);
      if (isRecord(payload) && Array.isArray(payload.results)) {
        const firstPage = this.parsePaginatedPage(payload, normalizeAgendaItem, url);
        if (firstPage.next === null) {
          fetchedAgenda = firstPage.results;
        } else {
          const paged = await this.fetchPaginated(url, baseOrigin, normalizeAgendaItem, true);
          fetchedAgenda = paged.results;
        }
      } else {
        fetchedAgenda = this.extractCollectionItems(payload, normalizeAgendaItem, url, [
          'agenda',
          'schedule',
          'sessions',
          'items',
        ]);
      }
    } catch (err) {
      if (err instanceof PublicApiError && err.statusCode === 404) {
        fetchedAgenda = [];
      } else {
        throw err;
      }
    }

    return mergeAgendaItems(embeddedEvent?.agenda ?? [], fetchedAgenda);
  }

  async listCohostedEvents(
    sourceEventId?: string | number,
    options: ListCohostedEventsOptions = {},
  ): Promise<PaginatedResult<BevyCohostedEvent>> {
    const { baseOrigin, url } = this.buildUrl('/api/cohosted_event/', {
      source_event:
        sourceEventId !== undefined && String(sourceEventId).trim() !== ''
          ? sourceEventId
          : undefined,
      page: options.page,
      page_size: options.pageSize,
    });
    return this.fetchPaginated(
      url,
      baseOrigin,
      normalizeCohostedEvent,
      Boolean(options.allPages),
    );
  }

  async getCohostedEvent(id: string | number): Promise<BevyCohostedEvent> {
    const encoded = encodeURIComponent(String(id));
    const { url } = this.buildUrl(`/api/cohosted_event/${encoded}/`);
    const payload = await this.requestGet<unknown>(url);
    if (!isRecord(payload)) {
      throw new PublicApiError(
        'PUBLIC_API_PARSE_ERROR',
        `Expected cohosted event JSON object from ${url}.`,
        { details: { url } },
      );
    }
    return normalizeCohostedEvent(payload);
  }

  async getFullEventSnapshot(eventId: string | number): Promise<EventSnapshot> {
    assertCommunityUrl(this.config);
    const { event, embeddedChapter } = await this.fetchEventWithEmbeddedChapter(eventId);
    const warnings: string[] = [];

    const chapterRef = event.chapterId ?? event.chapterSlug;
    const hasChapterRef = chapterRef !== undefined && String(chapterRef).trim() !== '';

    const [chapterRes, speakersRes, agendaRes, cohostedRes] = await Promise.allSettled([
      hasChapterRef ? this.getChapter(chapterRef) : Promise.resolve(null),
      this.getEventSpeakers(eventId, event),
      this.getEventAgenda(eventId, event),
      this.listCohostedEvents(eventId, { allPages: true }),
    ]);

    let chapter: BevyChapter | null = null;
    if (chapterRes.status === 'fulfilled') {
      chapter = chapterRes.value ?? embeddedChapter;
    } else if (
      embeddedChapter &&
      chapterRes.reason instanceof PublicApiError &&
      (chapterRes.reason.statusCode === 403 || chapterRes.reason.statusCode === 404)
    ) {
      chapter = embeddedChapter;
    } else {
      warnings.push(formatWarning('Chapter lookup failed', chapterRes.reason));
    }

    let speakers: BevySpeaker[];
    if (speakersRes.status === 'fulfilled') {
      speakers = speakersRes.value;
    } else {
      speakers = [...event.speakers];
      warnings.push(formatWarning('Speakers lookup failed', speakersRes.reason));
    }

    let agenda: BevyAgendaItem[];
    if (agendaRes.status === 'fulfilled') {
      agenda = agendaRes.value;
    } else {
      agenda = [...event.agenda];
      warnings.push(formatWarning('Agenda lookup failed', agendaRes.reason));
    }

    let cohostedEvents: BevyCohostedEvent[];
    if (cohostedRes.status === 'fulfilled') {
      cohostedEvents = mergeCohostedEvents(
        event.cohostedEvents,
        cohostedRes.value.results,
      );
    } else {
      cohostedEvents = [...event.cohostedEvents];
      warnings.push(formatWarning('Cohosted events lookup failed', cohostedRes.reason));
    }

    return {
      event,
      chapter,
      speakers,
      agenda,
      cohostedEvents,
      warnings,
    };
  }
}
