import type {
  BevyAgendaItem,
  BevyChapter,
  BevyCohostedEvent,
  BevyEvent,
  BevyEventPartner,
  BevySpeaker,
  BevyTicketTier,
} from '../shared/types.js';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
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

function asOptionalNumberOrNull(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

function extractUrlField(value: unknown): string | undefined {
  const direct = asNonEmptyString(value);
  if (direct !== undefined) {
    return direct;
  }
  if (isRecord(value)) {
    return (
      asNonEmptyString(value.url) ??
      asNonEmptyString(value.src) ??
      asNonEmptyString(value.href)
    );
  }
  return undefined;
}

function pickFirstId(...candidates: unknown[]): number | string | undefined {
  for (const candidate of candidates) {
    const direct = asId(candidate);
    if (direct !== undefined) {
      return direct;
    }
    if (isRecord(candidate)) {
      const nested = asId(candidate.id ?? candidate.pk);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

function pickFirstString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    const str = asNonEmptyString(candidate);
    if (str !== undefined) {
      return str;
    }
  }
  return undefined;
}

function pickFirstNumberOrNull(...candidates: unknown[]): number | null | undefined {
  let sawNull = false;
  for (const candidate of candidates) {
    const num = asOptionalNumberOrNull(candidate);
    if (typeof num === 'number') {
      return num;
    }
    if (num === null) {
      sawNull = true;
    }
  }
  return sawNull ? null : undefined;
}

function extractSpeakerNames(rawSpeakers: unknown): string[] {
  if (typeof rawSpeakers === 'string') {
    const single = asNonEmptyString(rawSpeakers);
    return single ? [single] : [];
  }
  if (!Array.isArray(rawSpeakers)) {
    return [];
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawSpeakers) {
    let name: string | undefined;
    if (typeof entry === 'string') {
      name = asNonEmptyString(entry);
    } else if (isRecord(entry)) {
      name =
        pickFirstString(entry.name, entry.full_name, entry.display_name) ??
        combinePersonName(entry.first_name, entry.last_name);
    }
    if (name !== undefined) {
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        names.push(name);
      }
    }
  }
  return names;
}

function combinePersonName(firstName: unknown, lastName: unknown): string | undefined {
  const first = asNonEmptyString(firstName);
  const last = asNonEmptyString(lastName);
  if (first && last) {
    return `${first} ${last}`;
  }
  return first ?? last;
}

function extractSlugFromUrl(rawUrl: unknown): string | undefined {
  const str = asNonEmptyString(rawUrl);
  if (!str) {
    return undefined;
  }
  let pathname: string;
  if (/^https?:\/\//i.test(str)) {
    try {
      pathname = new URL(str).pathname;
    } catch {
      return undefined;
    }
  } else if (str.startsWith('/')) {
    pathname = str.split('?')[0]!.split('#')[0]!;
  } else {
    return undefined;
  }
  const segments = pathname.split('/').filter((seg) => seg.length > 0);
  if (segments.length !== 1) {
    return undefined;
  }
  const candidate = segments[0]!;
  const lower = candidate.toLowerCase();
  if (lower === 'api' || lower === 'events') {
    return undefined;
  }
  return candidate;
}

export function normalizeChapter(raw: unknown): BevyChapter {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};

  const slug =
    pickFirstString(obj.slug, obj.chapter_slug) ??
    extractSlugFromUrl(obj.relative_url) ??
    extractSlugFromUrl(obj.url);
  const id = pickFirstId(obj.id, obj.pk, obj.chapter_id) ?? slug ?? '';
  const title = pickFirstString(obj.title, obj.name, obj.chapter_title) ?? '';

  const chapter: BevyChapter = {
    id,
    title,
  };

  if (slug !== undefined) {
    chapter.slug = slug;
  }

  const description = pickFirstString(obj.description, obj.about, obj.summary);
  if (description !== undefined) {
    chapter.description = description;
  }

  const city = pickFirstString(obj.city);
  if (city !== undefined) {
    chapter.city = city;
  }

  const state = pickFirstString(obj.state, obj.region);
  if (state !== undefined) {
    chapter.state = state;
  }

  const country = pickFirstString(obj.country, obj.country_name);
  if (country !== undefined) {
    chapter.country = country;
  }

  const timezone = pickFirstString(obj.timezone, obj.time_zone);
  if (timezone !== undefined) {
    chapter.timezone = timezone;
  }

  const url = pickFirstString(obj.url, obj.absolute_url, obj.link, obj.web_url);
  if (url !== undefined) {
    chapter.url = url;
  }

  const logoUrl =
    extractUrlField(obj.logoUrl) ??
    extractUrlField(obj.logo_url) ??
    extractUrlField(obj.logo) ??
    extractUrlField(obj.image_url) ??
    extractUrlField(obj.banner_url) ??
    extractUrlField(obj.picture);
  if (logoUrl !== undefined) {
    chapter.logoUrl = logoUrl;
  }

  const memberCount = pickFirstNumberOrNull(
    obj.memberCount,
    obj.member_count,
    obj.members_count,
  );
  if (memberCount !== undefined) {
    chapter.memberCount = memberCount;
  }

  return chapter;
}

export function normalizeSpeaker(raw: unknown): BevySpeaker {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};

  const id = pickFirstId(obj.id, obj.pk, obj.speaker_id, obj.user_id);
  const name =
    pickFirstString(obj.name, obj.full_name, obj.display_name) ??
    combinePersonName(obj.first_name, obj.last_name) ??
    '';

  const speaker: BevySpeaker = {
    name,
  };

  if (id !== undefined) {
    speaker.id = id;
  }

  const title = pickFirstString(obj.title, obj.job_title, obj.position, obj.headline);
  if (title !== undefined) {
    speaker.title = title;
  }

  const company = pickFirstString(obj.company, obj.company_name, obj.organization, obj.org);
  if (company !== undefined) {
    speaker.company = company;
  }

  const bio = pickFirstString(obj.bio, obj.biography, obj.description, obj.about);
  if (bio !== undefined) {
    speaker.bio = bio;
  }

  const role = pickFirstString(obj.role, obj.speaker_role, obj.type);
  if (role !== undefined) {
    speaker.role = role;
  }

  const avatarUrl =
    extractUrlField(obj.avatarUrl) ??
    extractUrlField(obj.avatar_url) ??
    extractUrlField(obj.avatar) ??
    extractUrlField(obj.picture) ??
    extractUrlField(obj.photo_url) ??
    extractUrlField(obj.image_url);
  if (avatarUrl !== undefined) {
    speaker.avatarUrl = avatarUrl;
  }

  return speaker;
}

export function normalizeAgendaItem(raw: unknown): BevyAgendaItem {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};

  const id = pickFirstId(obj.id, obj.pk, obj.item_id, obj.session_id);
  const title = pickFirstString(obj.title, obj.name, obj.topic, obj.activity) ?? '';
  const speakers = extractSpeakerNames(
    obj.speakers ?? obj.speaker_names ?? obj.presenters,
  );

  const item: BevyAgendaItem = {
    title,
    speakers,
  };

  if (id !== undefined) {
    item.id = id;
  }

  const description = pickFirstString(obj.description, obj.summary, obj.details);
  if (description !== undefined) {
    item.description = description;
  }

  const startTime = pickFirstString(
    obj.startTime,
    obj.start_time,
    obj.start,
    obj.start_date,
    obj.time_start,
  );
  if (startTime !== undefined) {
    item.startTime = startTime;
  }

  const endTime = pickFirstString(
    obj.endTime,
    obj.end_time,
    obj.end,
    obj.end_date,
    obj.time_end,
  );
  if (endTime !== undefined) {
    item.endTime = endTime;
  }

  const durationMinutes = pickFirstNumberOrNull(
    obj.durationMinutes,
    obj.duration_minutes,
    obj.duration,
  );
  if (durationMinutes !== undefined) {
    item.durationMinutes = durationMinutes;
  }

  const stage = pickFirstString(obj.stage, obj.room, obj.hall, obj.location);
  if (stage !== undefined) {
    item.stage = stage;
  }

  const track = pickFirstString(obj.track, obj.category, obj.topic_track);
  if (track !== undefined) {
    item.track = track;
  }

  return item;
}

export function normalizeTicketTier(
  raw: unknown,
  fallbackCurrency?: string,
): BevyTicketTier | null {
  if (!isRecord(raw)) {
    return null;
  }

  const title = pickFirstString(raw.title, raw.name);
  const priceNum = asOptionalNumberOrNull(raw.price);
  const capacityNum = pickFirstNumberOrNull(
    raw.total_count,
    raw.capacity,
    raw.quantity,
  );
  const availableNum = pickFirstNumberOrNull(
    raw.available,
    raw.available_count,
  );

  const hasPricingOrInventory =
    priceNum !== undefined ||
    capacityNum !== undefined ||
    availableNum !== undefined;
  if (!title && !hasPricingOrInventory) {
    return null;
  }

  const id = pickFirstId(raw.id, raw.pk, raw.ticket_id) ?? title ?? 'tier';
  const price = typeof priceNum === 'number' && priceNum >= 0 ? priceNum : 0;
  const capacity =
    typeof capacityNum === 'number' && capacityNum >= 0 ? capacityNum : null;
  const available =
    typeof availableNum === 'number' && availableNum >= 0 ? availableNum : null;

  const explicitSold = pickFirstNumberOrNull(
    raw.sold,
    raw.sold_count,
    raw.attendees_count,
    raw.registrations_count,
  );
  const sold =
    typeof explicitSold === 'number' && explicitSold >= 0
      ? explicitSold
      : capacity !== null && available !== null
        ? Math.max(0, capacity - available)
        : 0;

  const visible = asOptionalBoolean(raw.visible) ?? true;
  const accessCodeRequired =
    asOptionalBoolean(raw.access_code_required) ??
    asOptionalBoolean(raw.requires_access_code) ??
    !visible;

  const tier: BevyTicketTier = {
    id,
    title: title ?? `Tier ${String(id)}`,
    price,
    capacity,
    available,
    sold,
    visible,
    accessCodeRequired,
  };

  const description = pickFirstString(raw.description, raw.summary);
  if (description !== undefined) {
    tier.description = description;
  }

  const currency = pickFirstString(raw.currency, fallbackCurrency);
  if (currency !== undefined) {
    tier.currency = currency;
  }

  const audienceType = pickFirstString(raw.audience_type, raw.audienceType);
  if (audienceType !== undefined) {
    tier.audienceType = audienceType;
  }

  const saleStartDate = pickFirstString(
    raw.saleStartDate,
    raw.sale_start_date,
    raw.sale_start_date_naive,
    raw.sales_start_date,
  );
  if (saleStartDate !== undefined) {
    tier.saleStartDate = saleStartDate;
  }

  const saleEndDate = pickFirstString(
    raw.saleEndDate,
    raw.sale_end_date,
    raw.sale_end_date_naive,
    raw.sales_end_date,
  );
  if (saleEndDate !== undefined) {
    tier.saleEndDate = saleEndDate;
  }

  const waitlistEnabled =
    asOptionalBoolean(raw.waitlistEnabled) ?? asOptionalBoolean(raw.waitlist_enabled);
  if (waitlistEnabled !== undefined) {
    tier.waitlistEnabled = waitlistEnabled;
  }

  return tier;
}

export function normalizePartner(raw: unknown): BevyEventPartner | null {
  if (!isRecord(raw)) {
    return null;
  }
  const name = pickFirstString(
    raw.name,
    raw.title,
    raw.company_name,
    raw.partner_name,
  );
  if (!name) {
    return null;
  }
  const partner: BevyEventPartner = { name };
  const id = pickFirstId(raw.id, raw.pk, raw.partner_id);
  if (id !== undefined) {
    partner.id = id;
  }
  const url = pickFirstString(raw.url, raw.website, raw.link);
  if (url !== undefined) {
    partner.url = url;
  }
  const logoUrl =
    extractUrlField(raw.logoUrl) ??
    extractUrlField(raw.logo_url) ??
    extractUrlField(raw.logo) ??
    extractUrlField(raw.image_url) ??
    extractUrlField(raw.picture);
  if (logoUrl !== undefined) {
    partner.logoUrl = logoUrl;
  }
  const tier = pickFirstString(raw.tier, raw.level, raw.sponsor_type, raw.category);
  if (tier !== undefined) {
    partner.tier = tier;
  }
  return partner;
}

export function normalizeCohostedEvent(raw: unknown): BevyCohostedEvent {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};
  const nestedChapter = isRecord(obj.chapter) ? obj.chapter : undefined;

  const id = pickFirstId(obj.id, obj.pk) ?? '';
  const sourceEventId =
    pickFirstId(obj.sourceEventId, obj.source_event_id, obj.source_event) ?? '';
  const chapterId =
    pickFirstId(obj.chapterId, obj.chapter_id, obj.chapter) ?? '';

  const cohosted: BevyCohostedEvent = {
    id,
    sourceEventId,
    chapterId,
  };

  const chapterTitle = pickFirstString(
    obj.chapterTitle,
    obj.chapter_title,
    nestedChapter?.title,
    nestedChapter?.name,
  );
  if (chapterTitle !== undefined) {
    cohosted.chapterTitle = chapterTitle;
  }

  const chapterSlug = pickFirstString(
    obj.chapterSlug,
    obj.chapter_slug,
    nestedChapter?.slug,
  );
  if (chapterSlug !== undefined) {
    cohosted.chapterSlug = chapterSlug;
  }

  const registrationCount = pickFirstNumberOrNull(
    obj.registrationCount,
    obj.registration_count,
    obj.attendee_count,
    obj.total_attendees,
    obj.registrations_count,
    obj.rsvp_count,
  );
  if (registrationCount !== undefined) {
    cohosted.registrationCount = registrationCount;
  }

  return cohosted;
}

function extractRawArray(value: unknown, nestedKeys: string[]): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (isRecord(value)) {
    for (const key of nestedKeys) {
      const nested = value[key];
      if (Array.isArray(nested)) {
        return nested;
      }
    }
  }
  return [];
}

function extractRawAgenda(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (isRecord(value)) {
    if (Array.isArray(value.days)) {
      const flattened: unknown[] = [];
      for (const day of value.days) {
        if (isRecord(day)) {
          const dayItems = extractRawArray(
            day.agenda ?? day.items ?? day.sessions,
            ['results', 'items', 'sessions'],
          );
          flattened.push(...dayItems);
        }
      }
      return flattened;
    }
    return extractRawArray(value, ['results', 'items', 'sessions']);
  }
  return [];
}

export function normalizeEvent(raw: unknown): BevyEvent {
  const obj: UnknownRecord = isRecord(raw) ? raw : {};
  const nestedChapter = isRecord(obj.chapter) ? obj.chapter : undefined;
  const nestedVenue = isRecord(obj.venue) ? obj.venue : undefined;
  const nestedEventType = isRecord(obj.event_type) ? obj.event_type : undefined;

  const id = pickFirstId(obj.id, obj.pk, obj.event_id) ?? '';
  const title = pickFirstString(obj.title, obj.name) ?? '';

  const rawSpeakers = extractRawArray(obj.speakers ?? obj.people, ['results', 'items']);
  const speakers = rawSpeakers.map((entry) => normalizeSpeaker(entry));

  const rawAgenda = extractRawAgenda(obj.agenda ?? obj.schedule ?? obj.sessions);
  const agenda = rawAgenda.map((entry) => normalizeAgendaItem(entry));

  const rawCohosted = extractRawArray(
    obj.cohostedEvents ?? obj.cohosted_events,
    ['results', 'items'],
  );
  const cohostedEvents = rawCohosted.map((entry) => normalizeCohostedEvent(entry));

  const allowsCohosting =
    asOptionalBoolean(obj.allowsCohosting) ??
    asOptionalBoolean(obj.allows_cohosting) ??
    asOptionalBoolean(obj.cohosting_enabled) ??
    false;

  const event: BevyEvent = {
    id,
    title,
    allowsCohosting,
    speakers,
    agenda,
    cohostedEvents,
  };

  const slug = pickFirstString(obj.slug);
  if (slug !== undefined) {
    event.slug = slug;
  }

  const description = pickFirstString(obj.description, obj.description_html, obj.body);
  if (description !== undefined) {
    event.description = description;
  }

  const descriptionShort = pickFirstString(
    obj.descriptionShort,
    obj.description_short,
    obj.short_description,
    obj.summary,
  );
  if (descriptionShort !== undefined) {
    event.descriptionShort = descriptionShort;
  }

  const status = pickFirstString(obj.status);
  if (status !== undefined) {
    event.status = status;
  }

  const eventType = pickFirstString(
    obj.eventType,
    obj.event_type_title,
    typeof obj.event_type === 'string' ? obj.event_type : undefined,
    nestedEventType?.title,
    nestedEventType?.name,
    nestedEventType?.slug,
    obj.type,
  );
  if (eventType !== undefined) {
    event.eventType = eventType;
  }

  const chapterId = pickFirstId(obj.chapterId, obj.chapter_id, obj.chapter);
  if (chapterId !== undefined) {
    event.chapterId = chapterId;
  }

  const chapterTitle = pickFirstString(
    obj.chapterTitle,
    obj.chapter_title,
    nestedChapter?.title,
    nestedChapter?.name,
  );
  if (chapterTitle !== undefined) {
    event.chapterTitle = chapterTitle;
  }

  const chapterSlug =
    pickFirstString(
      obj.chapterSlug,
      obj.chapter_slug,
      nestedChapter?.slug,
    ) ??
    extractSlugFromUrl(nestedChapter?.relative_url) ??
    extractSlugFromUrl(nestedChapter?.url);
  if (chapterSlug !== undefined) {
    event.chapterSlug = chapterSlug;
  }

  const startDate = pickFirstString(obj.startDate, obj.start_date, obj.start, obj.starts_at);
  if (startDate !== undefined) {
    event.startDate = startDate;
  }

  const endDate = pickFirstString(obj.endDate, obj.end_date, obj.end, obj.ends_at);
  if (endDate !== undefined) {
    event.endDate = endDate;
  }

  const timezone = pickFirstString(
    obj.timezone,
    obj.event_timezone,
    obj.chapter_timezone,
    obj.time_zone,
    nestedChapter?.timezone,
  );
  if (timezone !== undefined) {
    event.timezone = timezone;
  }

  const isVirtual =
    asOptionalBoolean(obj.isVirtual) ??
    asOptionalBoolean(obj.is_virtual) ??
    asOptionalBoolean(obj.is_virtual_event) ??
    asOptionalBoolean(obj.virtual) ??
    asOptionalBoolean(obj.online);
  if (isVirtual !== undefined) {
    event.isVirtual = isVirtual;
  }

  const venueName = pickFirstString(
    obj.venueName,
    obj.venue_name,
    nestedVenue?.name,
    nestedVenue?.title,
    obj.location_name,
  );
  if (venueName !== undefined) {
    event.venueName = venueName;
  }

  const venueAddress = pickFirstString(
    obj.venueAddress,
    obj.venue_address,
    nestedVenue?.address,
  );
  if (venueAddress !== undefined) {
    event.venueAddress = venueAddress;
  }

  const city = pickFirstString(obj.city, obj.venue_city, nestedVenue?.city);
  if (city !== undefined) {
    event.city = city;
  }

  const country = pickFirstString(obj.country, obj.venue_country, nestedVenue?.country);
  if (country !== undefined) {
    event.country = country;
  }

  const url = pickFirstString(obj.url, obj.absolute_url, obj.event_url, obj.link);
  if (url !== undefined) {
    event.url = url;
  }

  const registrationCount = pickFirstNumberOrNull(
    obj.registrationCount,
    obj.registration_count,
    obj.attendee_count,
    obj.total_attendees,
    obj.registrations_count,
    obj.rsvp_count,
  );
  if (registrationCount !== undefined) {
    event.registrationCount = registrationCount;
  }

  const capacity = pickFirstNumberOrNull(
    obj.capacity,
    obj.total_capacity,
    obj.max_attendees,
    obj.ticket_capacity,
  );
  if (capacity !== undefined) {
    event.capacity = capacity;
  }

  const currency = pickFirstString(obj.currency, obj.ticket_currency);
  if (currency !== undefined) {
    event.currency = currency;
  }

  const rawTiers = extractRawArray(
    obj.ticketTiers ?? obj.ticket_types ?? obj.tickets,
    ['results', 'items'],
  );
  const ticketTiers = rawTiers
    .map((entry) => normalizeTicketTier(entry, currency))
    .filter((item): item is BevyTicketTier => item !== null);
  if (ticketTiers.length > 0) {
    event.ticketTiers = ticketTiers;
  }

  const rawPartners = extractRawArray(
    obj.partners_list ?? obj.sponsors ?? obj.partners,
    ['results', 'items'],
  );
  const partners = rawPartners
    .map((entry) => normalizePartner(entry))
    .filter((item): item is BevyEventPartner => item !== null);
  if (partners.length > 0) {
    event.partners = partners;
  }

  return event;
}
