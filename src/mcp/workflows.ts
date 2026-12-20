import { McpTransportError } from '../shared/errors.js';
import type {
  AnalyticsDashboardData,
  AnalyticsDashboardSummary,
  AttendanceSummary,
  BevyAgendaItem,
  BevyChapter,
  BevyCohostedEvent,
  BevyEvent,
  BevySpeaker,
  ChapterInfoUpdateInput,
  CheckInInput,
  CheckInResult,
  CommunitySearchHit,
  CommunitySearchInput,
  CommunitySearchResult,
  DraftEventInput,
  DraftEventResult,
  EventRecording,
  LookupEventsInput,
  ModerationCounts,
  ModerationItem,
  ModerationQueueInput,
  ModerationQueueResult,
  MyChapterMembership,
  SummarizeTranscriptInput,
  TranscriptListing,
  TranscriptSummary,
  UpdateEventInput,
} from '../shared/types.js';
import type { McpClient, McpToolCallResult, McpToolDefinition } from './client.js';

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function asOptionalId(value: unknown): string | number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function asOptionalNumber(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    if (Number.isFinite(num)) {
      return num;
    }
  }
  return undefined;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

function extractToolPayload(result: McpToolCallResult): {
  data: unknown;
  text: string;
} {
  const textParts: string[] = [];
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (item && typeof item === 'object' && typeof item.text === 'string') {
        textParts.push(item.text);
      }
    }
  }
  const text = textParts.join('\n').trim();

  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return { data: result.structuredContent, text };
  }

  if (text !== '') {
    try {
      const parsed: unknown = JSON.parse(text);
      return { data: parsed, text };
    } catch {
      return { data: null, text };
    }
  }

  return { data: null, text: '' };
}

function normalizeSpeakerAllowlist(raw: unknown): BevySpeaker | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const name =
    asOptionalString(rec.name) ??
    asOptionalString(rec.full_name) ??
    asOptionalString(rec.title);
  if (!name) {
    return null;
  }
  return {
    id: asOptionalId(rec.id),
    name,
    title: asOptionalString(rec.title) ?? asOptionalString(rec.job_title),
    company: asOptionalString(rec.company) ?? asOptionalString(rec.organization),
    bio: asOptionalString(rec.bio),
    role: asOptionalString(rec.role),
    avatarUrl: asOptionalString(rec.avatarUrl) ?? asOptionalString(rec.avatar_url),
  };
}

function normalizeAgendaItemAllowlist(raw: unknown): BevyAgendaItem | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const title = asOptionalString(rec.title) ?? asOptionalString(rec.name);
  if (!title) {
    return null;
  }
  const speakersRaw = Array.isArray(rec.speakers) ? rec.speakers : [];
  const speakers: string[] = [];
  for (const s of speakersRaw) {
    if (typeof s === 'string' && s.trim() !== '') {
      speakers.push(s.trim());
    } else {
      const sRec = asRecord(s);
      const sName = sRec ? asOptionalString(sRec.name) : undefined;
      if (sName) {
        speakers.push(sName);
      }
    }
  }
  return {
    id: asOptionalId(rec.id),
    title,
    description: asOptionalString(rec.description),
    startTime: asOptionalString(rec.startTime) ?? asOptionalString(rec.start_time),
    endTime: asOptionalString(rec.endTime) ?? asOptionalString(rec.end_time),
    durationMinutes:
      asOptionalNumber(rec.durationMinutes) ?? asOptionalNumber(rec.duration_minutes),
    stage: asOptionalString(rec.stage),
    track: asOptionalString(rec.track),
    speakers,
  };
}

function normalizeCohostAllowlist(raw: unknown): BevyCohostedEvent | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const id = asOptionalId(rec.id);
  const sourceEventId =
    asOptionalId(rec.sourceEventId) ?? asOptionalId(rec.source_event_id);
  const chapterId = asOptionalId(rec.chapterId) ?? asOptionalId(rec.chapter_id);
  if (id === undefined || sourceEventId === undefined || chapterId === undefined) {
    return null;
  }
  return {
    id,
    sourceEventId,
    chapterId,
    chapterTitle:
      asOptionalString(rec.chapterTitle) ?? asOptionalString(rec.chapter_title),
    chapterSlug:
      asOptionalString(rec.chapterSlug) ?? asOptionalString(rec.chapter_slug),
    registrationCount:
      asOptionalNumber(rec.registrationCount) ??
      asOptionalNumber(rec.registration_count),
  };
}

function normalizeEventAllowlist(raw: unknown): BevyEvent | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const id = asOptionalId(rec.id) ?? asOptionalId(rec.event_id);
  const title = asOptionalString(rec.title) ?? asOptionalString(rec.name);
  if (id === undefined || !title) {
    return null;
  }

  const speakersRaw = Array.isArray(rec.speakers) ? rec.speakers : [];
  const speakers = speakersRaw
    .map(normalizeSpeakerAllowlist)
    .filter((item): item is BevySpeaker => item !== null);

  const agendaRaw = Array.isArray(rec.agenda) ? rec.agenda : [];
  const agenda = agendaRaw
    .map(normalizeAgendaItemAllowlist)
    .filter((item): item is BevyAgendaItem => item !== null);

  const cohostedRaw = Array.isArray(rec.cohostedEvents)
    ? rec.cohostedEvents
    : Array.isArray(rec.cohosted_events)
      ? rec.cohosted_events
      : [];
  const cohostedEvents = cohostedRaw
    .map(normalizeCohostAllowlist)
    .filter((item): item is BevyCohostedEvent => item !== null);

  return {
    id,
    title,
    slug: asOptionalString(rec.slug),
    description: asOptionalString(rec.description),
    descriptionShort:
      asOptionalString(rec.descriptionShort) ?? asOptionalString(rec.description_short),
    status: asOptionalString(rec.status),
    eventType:
      asOptionalString(rec.eventType) ??
      asOptionalString(rec.event_type) ??
      asOptionalString(rec.event_type_title),
    chapterId: asOptionalId(rec.chapterId) ?? asOptionalId(rec.chapter_id),
    chapterTitle:
      asOptionalString(rec.chapterTitle) ?? asOptionalString(rec.chapter_title),
    chapterSlug:
      asOptionalString(rec.chapterSlug) ?? asOptionalString(rec.chapter_slug),
    startDate: asOptionalString(rec.startDate) ?? asOptionalString(rec.start_date),
    endDate: asOptionalString(rec.endDate) ?? asOptionalString(rec.end_date),
    timezone: asOptionalString(rec.timezone),
    isVirtual: asOptionalBoolean(rec.isVirtual) ?? asOptionalBoolean(rec.is_virtual),
    venueName: asOptionalString(rec.venueName) ?? asOptionalString(rec.venue_name),
    venueAddress:
      asOptionalString(rec.venueAddress) ?? asOptionalString(rec.venue_address),
    city: asOptionalString(rec.city),
    country: asOptionalString(rec.country),
    url: asOptionalString(rec.url),
    registrationCount:
      asOptionalNumber(rec.registrationCount) ??
      asOptionalNumber(rec.registration_count),
    capacity: asOptionalNumber(rec.capacity),
    allowsCohosting:
      asOptionalBoolean(rec.allowsCohosting) ??
      asOptionalBoolean(rec.allows_cohosting) ??
      false,
    speakers,
    agenda,
    cohostedEvents,
  };
}

function normalizeChapterAllowlist(raw: unknown): BevyChapter {
  const rec = asRecord(raw) ?? {};
  const id = asOptionalId(rec.id) ?? asOptionalId(rec.chapter_id) ?? 'unknown';
  const title = asOptionalString(rec.title) ?? asOptionalString(rec.name) ?? 'Untitled Chapter';
  return {
    id,
    title,
    slug: asOptionalString(rec.slug),
    description: asOptionalString(rec.description),
    city: asOptionalString(rec.city),
    state: asOptionalString(rec.state),
    country: asOptionalString(rec.country),
    timezone: asOptionalString(rec.timezone),
    url: asOptionalString(rec.url) ?? asOptionalString(rec.website),
    logoUrl: asOptionalString(rec.logoUrl) ?? asOptionalString(rec.logo_url),
    memberCount:
      asOptionalNumber(rec.memberCount) ?? asOptionalNumber(rec.member_count),
  };
}

function normalizeModerationItem(raw: unknown): ModerationItem | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const id = asOptionalId(rec.id) ?? asOptionalId(rec.item_id);
  if (id === undefined) {
    return null;
  }
  return {
    id,
    type: asOptionalString(rec.type) ?? asOptionalString(rec.item_type),
    title: asOptionalString(rec.title),
    summary: asOptionalString(rec.summary) ?? asOptionalString(rec.reason),
    status: asOptionalString(rec.status) ?? 'pending',
    chapterId: asOptionalId(rec.chapterId) ?? asOptionalId(rec.chapter_id),
    createdAt: asOptionalString(rec.createdAt) ?? asOptionalString(rec.created_at),
  };
}

function extractArrayField(data: unknown, candidateKeys: string[]): unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  const rec = asRecord(data);
  if (!rec) {
    return [];
  }
  for (const key of candidateKeys) {
    const val = rec[key];
    if (Array.isArray(val)) {
      return val;
    }
  }
  return [];
}

function buildDeterministicTranscriptSummary(params: {
  eventId: string | number;
  transcriptId?: string | number;
  rawText: string;
  segments?: Array<{ speaker?: string; text: string }>;
}): TranscriptSummary {
  const speakers: string[] = [];
  const seenSpeakers = new Set<string>();
  const addSpeaker = (rawName: string | undefined): void => {
    if (!rawName) {
      return;
    }
    const clean = rawName.trim();
    if (!clean) {
      return;
    }
    const lower = clean.toLowerCase();
    if (!seenSpeakers.has(lower)) {
      seenSpeakers.add(lower);
      speakers.push(clean);
    }
  };

  const utteranceLines: string[] = [];
  const speakerLineRegex =
    /^(?:\[\d{1,2}:\d{2}(?::\d{2})?\]\s*)?([A-Z][A-Za-z0-9 .'-]{1,40}):\s+(.+)$/;

  if (params.segments && params.segments.length > 0) {
    for (const seg of params.segments) {
      addSpeaker(seg.speaker);
      if (seg.text.trim() !== '') {
        utteranceLines.push(seg.text.trim());
      }
    }
  } else {
    const lines = params.rawText.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line === '') {
        continue;
      }
      const match = speakerLineRegex.exec(line);
      if (match) {
        const speakerName = match[1]?.trim();
        const body = match[2]?.trim();
        if (
          speakerName &&
          !/^(action item|todo|note|summary|next step)$/i.test(speakerName)
        ) {
          addSpeaker(speakerName);
        }
        if (body) {
          utteranceLines.push(body);
        }
      } else {
        const strippedTs = line.replace(/^\[\d{1,2}:\d{2}(?::\d{2})?\]\s*/, '').trim();
        if (strippedTs !== '') {
          utteranceLines.push(strippedTs);
        }
      }
    }
  }

  const sentences: string[] = [];
  for (const line of utteranceLines) {
    const split = line
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    sentences.push(...split);
  }

  const actionCueRegex =
    /\b(action item|todo|follow[- ]?up|will share|we should|need to|next step|must|remember to|please submit|schedule|send out|publish|upload|coordinate)\b/i;
  const takeawayCueRegex =
    /\b(announced|key|takeaway|important|learned|recommend|benchmark|launched|improved|result|highlight|demo|architecture|best practice|metrics?)\b/i;

  const actionItems: string[] = [];
  const seenActions = new Set<string>();
  for (const sentence of sentences) {
    if (actionCueRegex.test(sentence)) {
      const clean = sentence.replace(/^(action item|todo|next step)\s*:\s*/i, '').trim();
      const lower = clean.toLowerCase();
      if (clean.length >= 8 && !seenActions.has(lower)) {
        seenActions.add(lower);
        actionItems.push(clean);
        if (actionItems.length >= 5) {
          break;
        }
      }
    }
  }

  const scoredTakeaways: Array<{ idx: number; text: string; score: number }> = [];
  const seenTakeaways = new Set<string>();
  for (let idx = 0; idx < sentences.length; idx += 1) {
    const sentence = sentences[idx]!;
    const lower = sentence.toLowerCase();
    if (sentence.length < 20 || seenTakeaways.has(lower)) {
      continue;
    }
    if (actionCueRegex.test(sentence) && seenActions.has(lower)) {
      continue;
    }
    seenTakeaways.add(lower);
    let score = Math.min(sentence.length, 160) / 40;
    if (takeawayCueRegex.test(sentence)) {
      score += 3;
    }
    if (idx === 0) {
      score += 0.5;
    }
    scoredTakeaways.push({ idx, text: sentence, score });
  }

  scoredTakeaways.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.idx - b.idx;
  });

  const selectedTakeaways = scoredTakeaways
    .slice(0, 5)
    .sort((a, b) => a.idx - b.idx)
    .map((item) => item.text);

  if (selectedTakeaways.length === 0 && sentences.length > 0) {
    for (const s of sentences.slice(0, 5)) {
      selectedTakeaways.push(s);
    }
  }

  let summary = '';
  const speakerLead =
    speakers.length > 0 ? `Session featuring ${speakers.join(', ')}. ` : '';
  if (selectedTakeaways.length > 0) {
    summary = `${speakerLead}${selectedTakeaways.slice(0, 2).join(' ')}`.trim();
  } else if (params.rawText.trim() !== '') {
    summary = `${speakerLead}${params.rawText.trim().slice(0, 280)}`.trim();
  } else {
    summary = 'Transcript was empty; no summary content available.';
  }

  return {
    eventId: params.eventId,
    transcriptId: params.transcriptId,
    summary,
    keyTakeaways: selectedTakeaways,
    actionItems,
    speakers,
    source: 'local-fallback',
  };
}

export class OrganizerWorkflowService {
  private readonly client: McpClient;
  private cachedTools?: McpToolDefinition[];

  constructor(client: McpClient) {
    this.client = client;
  }

  async listTools(forceRefresh = false): Promise<McpToolDefinition[]> {
    if (!this.cachedTools || forceRefresh) {
      this.cachedTools = await this.client.listTools();
    }
    return this.cachedTools;
  }

  clearToolCache(): void {
    this.cachedTools = undefined;
  }

  async callToolByName(
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<McpToolCallResult> {
    const cleanName = toolName.trim();
    if (!cleanName) {
      throw new McpTransportError('MCP_TOOL_NOT_FOUND', 'Tool name must not be empty.');
    }
    const tools = await this.listTools();
    const available = new Set(tools.map((t) => t.name));
    if (!available.has(cleanName)) {
      throw new McpTransportError(
        'MCP_TOOL_NOT_FOUND',
        `MCP tool "${cleanName}" is not exposed by the connected server.`,
        { details: { toolName: cleanName, availableTools: Array.from(available) } },
      );
    }
    return this.client.callTool(cleanName, args);
  }

  async getMyChapters(): Promise<MyChapterMembership[]> {
    const toolName = await this.resolveToolName([
      'get_my_chapters',
      'list_my_chapters',
    ]);
    const res = await this.client.callTool(toolName, {});
    const { data } = extractToolPayload(res);
    const rawItems = extractArrayField(data, ['chapters', 'results', 'items']);
    const memberships: MyChapterMembership[] = [];

    for (const raw of rawItems) {
      const r = asRecord(raw);
      if (!r) continue;
      const chapterRec = asRecord(r.chapter);
      const id =
        asOptionalId(r.id ?? r.pk ?? r.chapter_id ?? r.chapterId) ??
        asOptionalId(chapterRec?.id ?? chapterRec?.pk);
      const title =
        asOptionalString(r.title ?? r.name ?? r.chapter_title) ??
        asOptionalString(chapterRec?.title ?? chapterRec?.name);
      if (id === undefined || !title) {
        continue;
      }
      const role = asOptionalString(r.role ?? r.team_role ?? r.member_role);
      const isLead =
        asOptionalBoolean(r.is_lead ?? r.isLead ?? r.is_chapter_leader) ??
        (role ? /\blead\b/i.test(role) : undefined);
      memberships.push({
        id,
        title,
        ...(asOptionalString(r.slug ?? r.chapter_slug ?? chapterRec?.slug) !== undefined
          ? { slug: asOptionalString(r.slug ?? r.chapter_slug ?? chapterRec?.slug) }
          : {}),
        ...(role !== undefined ? { role } : {}),
        ...(asOptionalString(r.city ?? chapterRec?.city) !== undefined
          ? { city: asOptionalString(r.city ?? chapterRec?.city) }
          : {}),
        ...(asOptionalString(r.state ?? chapterRec?.state) !== undefined
          ? { state: asOptionalString(r.state ?? chapterRec?.state) }
          : {}),
        ...(asOptionalString(r.country ?? chapterRec?.country) !== undefined
          ? { country: asOptionalString(r.country ?? chapterRec?.country) }
          : {}),
        ...(asOptionalString(r.url ?? chapterRec?.url) !== undefined
          ? { url: asOptionalString(r.url ?? chapterRec?.url) }
          : {}),
        ...(isLead !== undefined ? { isLead } : {}),
      });
    }

    return memberships;
  }

  async updateChapterEvent(input: UpdateEventInput): Promise<BevyEvent> {
    const toolName = await this.resolveToolName([
      'update_event',
      'edit_event',
    ]);
    const res = await this.client.callTool(toolName, {
      eventId: input.eventId,
      event_id: input.eventId,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.startDate !== undefined
        ? { startDate: input.startDate, start_date: input.startDate }
        : {}),
      ...(input.endDate !== undefined
        ? { endDate: input.endDate, end_date: input.endDate }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.isVirtual !== undefined
        ? { isVirtual: input.isVirtual, is_virtual: input.isVirtual }
        : {}),
      ...(input.allowsCohosting !== undefined
        ? {
            allowsCohosting: input.allowsCohosting,
            allows_cohosting: input.allowsCohosting,
          }
        : {}),
      ...(input.eventType !== undefined
        ? { eventType: input.eventType, event_type: input.eventType }
        : {}),
    });

    const { data } = extractToolPayload(res);
    const rec = asRecord(data);
    const eventRec = rec?.event ?? data;
    const normalized = normalizeEventAllowlist(eventRec);
    if (normalized) {
      return normalized;
    }
    return {
      id: input.eventId,
      title: input.title ?? `Event ${input.eventId}`,
      status: input.status,
      startDate: input.startDate,
      endDate: input.endDate,
      isVirtual: input.isVirtual,
      allowsCohosting: input.allowsCohosting ?? false,
      eventType: input.eventType,
      speakers: [],
      agenda: [],
      cohostedEvents: [],
    };
  }

  async getEventRecordings(eventId: string | number): Promise<EventRecording[]> {
    const toolName = await this.resolveToolName([
      'get_event_recordings',
      'list_event_recordings',
    ]);
    const res = await this.client.callTool(toolName, {
      eventId,
      event_id: eventId,
    });
    const { data } = extractToolPayload(res);
    const rawItems = extractArrayField(data, ['recordings', 'items', 'results']);
    const out: EventRecording[] = [];
    for (const raw of rawItems) {
      const r = asRecord(raw);
      if (!r) continue;
      out.push({
        ...(asOptionalId(r.id ?? r.recording_id) !== undefined
          ? { id: asOptionalId(r.id ?? r.recording_id) }
          : {}),
        eventId: asOptionalId(r.eventId ?? r.event_id) ?? eventId,
        ...(asOptionalString(r.title ?? r.name) !== undefined
          ? { title: asOptionalString(r.title ?? r.name) }
          : {}),
        ...(asOptionalString(r.url ?? r.download_url ?? r.playback_url) !== undefined
          ? { url: asOptionalString(r.url ?? r.download_url ?? r.playback_url) }
          : {}),
        durationMinutes:
          asOptionalNumber(r.durationMinutes ?? r.duration_minutes) ?? null,
        ...(asOptionalString(r.status) !== undefined
          ? { status: asOptionalString(r.status) }
          : {}),
        ...(asOptionalString(r.createdAt ?? r.created_at) !== undefined
          ? { createdAt: asOptionalString(r.createdAt ?? r.created_at) }
          : {}),
      });
    }
    return out;
  }

  async getAnalyticsDashboard(
    slugOrId: string | number,
  ): Promise<AnalyticsDashboardData> {
    const toolName = await this.resolveToolName([
      'get_analytics_dashboard',
      'read_analytics_dashboard',
    ]);
    const res = await this.client.callTool(toolName, {
      slug: slugOrId,
      dashboard: slugOrId,
      dashboard_id: slugOrId,
      id: slugOrId,
    });
    const { data } = extractToolPayload(res);
    const rec = asRecord(data);
    const rawRows = extractArrayField(data, ['rows', 'data', 'results', 'items']);
    const rows = rawRows
      .map((row) => asRecord(row))
      .filter((row): row is Record<string, unknown> => row !== null);

    let columns: string[] = [];
    if (rec && Array.isArray(rec.columns)) {
      columns = rec.columns.filter((c): c is string => typeof c === 'string');
    } else if (rows.length > 0) {
      columns = Object.keys(rows[0]!);
    }

    return {
      dashboard: String(slugOrId),
      ...(asOptionalString(rec?.title ?? rec?.name) !== undefined
        ? { title: asOptionalString(rec?.title ?? rec?.name) }
        : {}),
      columns,
      rows,
      raw: data ?? undefined,
    };
  }

  async getModerationCounts(): Promise<ModerationCounts> {
    const toolName = await this.resolveToolName([
      'get_forum_moderation_counts',
      'get_moderation_counts',
    ]);
    const res = await this.client.callTool(toolName, {});
    const { data } = extractToolPayload(res);
    const rec = asRecord(data) ?? {};
    const flagged = asOptionalNumber(rec.flagged ?? rec.flagged_count) ?? 0;
    const pending = asOptionalNumber(rec.pending ?? rec.pending_count) ?? 0;
    const deletionRequests =
      asOptionalNumber(rec.deletion_requests ?? rec.deletionRequests) ?? 0;
    const explicitTotal = asOptionalNumber(rec.total);
    return {
      flagged,
      pending,
      deletionRequests,
      total: explicitTotal ?? flagged + pending + deletionRequests,
    };
  }

  private async resolveToolName(candidates: string[]): Promise<string> {
    const tools = await this.listTools();
    const available = new Set(tools.map((t) => t.name));
    for (const candidate of candidates) {
      if (available.has(candidate)) {
        return candidate;
      }
    }
    throw new McpTransportError(
      'MCP_TOOL_NOT_FOUND',
      `None of the expected MCP tools are exposed by the server: ${candidates.join(', ')}.`,
      { details: { candidates, availableTools: Array.from(available) } },
    );
  }

  private async hasTool(candidates: string[]): Promise<string | null> {
    const tools = await this.listTools();
    const available = new Set(tools.map((t) => t.name));
    for (const candidate of candidates) {
      if (available.has(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  async draftChapterEvent(input: DraftEventInput): Promise<DraftEventResult> {
    const toolName = await this.resolveToolName([
      'draft_chapter_event',
      'create_event_draft',
      'draft_event',
      'create_event',
    ]);
    const res = await this.client.callTool(toolName, {
      chapterId: input.chapterId,
      chapter_id: input.chapterId,
      title: input.title,
      startDate: input.startDate,
      start_date: input.startDate,
      ...(input.endDate !== undefined
        ? { endDate: input.endDate, end_date: input.endDate }
        : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.isVirtual !== undefined
        ? { isVirtual: input.isVirtual, is_virtual: input.isVirtual }
        : {}),
      ...(input.eventType !== undefined
        ? { eventType: input.eventType, event_type: input.eventType }
        : {}),
    });

    const { data } = extractToolPayload(res);
    const rec = asRecord(data) ?? {};
    const eventRec = asRecord(rec.event) ?? rec;

    return {
      id: asOptionalId(eventRec.id) ?? asOptionalId(eventRec.event_id) ?? 'draft-pending',
      chapterId:
        asOptionalId(eventRec.chapterId) ??
        asOptionalId(eventRec.chapter_id) ??
        input.chapterId,
      title: asOptionalString(eventRec.title) ?? input.title,
      status: asOptionalString(eventRec.status) ?? 'Draft',
      startDate:
        asOptionalString(eventRec.startDate) ??
        asOptionalString(eventRec.start_date) ??
        input.startDate,
      endDate:
        asOptionalString(eventRec.endDate) ??
        asOptionalString(eventRec.end_date) ??
        input.endDate,
      isVirtual:
        asOptionalBoolean(eventRec.isVirtual) ??
        asOptionalBoolean(eventRec.is_virtual) ??
        input.isVirtual,
      eventType:
        asOptionalString(eventRec.eventType) ??
        asOptionalString(eventRec.event_type) ??
        input.eventType,
      url: asOptionalString(eventRec.url),
    };
  }

  async lookupChapterEvents(input: LookupEventsInput): Promise<BevyEvent[]> {
    const toolName = await this.resolveToolName([
      'lookup_chapter_events',
      'list_chapter_events',
      'search_chapter_events',
      'get_events',
      'search_events',
    ]);
    const res = await this.client.callTool(toolName, {
      chapterId: input.chapterId,
      chapter_id: input.chapterId,
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.query !== undefined ? { query: input.query } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    const { data } = extractToolPayload(res);
    const rawItems = extractArrayField(data, ['events', 'results', 'items']);
    return rawItems
      .map(normalizeEventAllowlist)
      .filter((item): item is BevyEvent => item !== null);
  }

  async checkInAttendee(input: CheckInInput): Promise<CheckInResult> {
    const toolName = await this.resolveToolName([
      'check_in_attendee',
      'checkin_attendee',
    ]);
    const checkedIn = input.checkedIn ?? true;
    const res = await this.client.callTool(toolName, {
      eventId: input.eventId,
      event_id: input.eventId,
      ...(input.attendeeId !== undefined
        ? { attendeeId: input.attendeeId, attendee_id: input.attendeeId }
        : {}),
      ...(input.registrationId !== undefined
        ? { registrationId: input.registrationId, registration_id: input.registrationId }
        : {}),
      checkedIn,
      checked_in: checkedIn,
    });

    const { data, text } = extractToolPayload(res);
    const rec = asRecord(data) ?? {};
    return {
      eventId: asOptionalId(rec.eventId) ?? asOptionalId(rec.event_id) ?? input.eventId,
      attendeeId:
        asOptionalId(rec.attendeeId) ??
        asOptionalId(rec.attendee_id) ??
        input.attendeeId,
      registrationId:
        asOptionalId(rec.registrationId) ??
        asOptionalId(rec.registration_id) ??
        input.registrationId,
      checkedIn:
        asOptionalBoolean(rec.checkedIn) ??
        asOptionalBoolean(rec.checked_in) ??
        checkedIn,
      checkedInCount:
        asOptionalNumber(rec.checkedInCount) ??
        asOptionalNumber(rec.checked_in_count),
      registeredCount:
        asOptionalNumber(rec.registeredCount) ??
        asOptionalNumber(rec.registered_count),
      message: asOptionalString(rec.message) ?? (text || undefined),
    };
  }

  async getEventAttendanceSummary(
    eventId: string | number,
  ): Promise<AttendanceSummary> {
    const toolName = await this.resolveToolName([
      'get_event_attendance',
      'list_event_attendees',
      'get_attendance_summary',
      'get_event_attendees',
    ]);
    const res = await this.client.callTool(toolName, {
      eventId,
      event_id: eventId,
    });

    const { data } = extractToolPayload(res);
    const rec = asRecord(data);

    let registeredCount: number | null =
      asOptionalNumber(rec?.registeredCount) ??
      asOptionalNumber(rec?.registered_count) ??
      asOptionalNumber(rec?.totalRegistered) ??
      null;
    let checkedInCount: number | null =
      asOptionalNumber(rec?.checkedInCount) ??
      asOptionalNumber(rec?.checked_in_count) ??
      asOptionalNumber(rec?.totalCheckedIn) ??
      null;

    // If raw attendee records were returned instead of summary counts, aggregate counts/velocity and strip all PII
    const attendeeRows = extractArrayField(data, ['attendees', 'registrations', 'items', 'results']);
    const dateCounts = new Map<string, number>();
    const ticketCounts = new Map<string, number>();
    if (attendeeRows.length > 0) {
      if (registeredCount === null) {
        registeredCount = attendeeRows.length;
      }
      if (checkedInCount === null) {
        checkedInCount = attendeeRows.filter((row) => {
          const r = asRecord(row);
          return Boolean(r?.checkedIn ?? r?.checked_in ?? r?.is_checked_in);
        }).length;
      }
      for (const row of attendeeRows) {
        const r = asRecord(row);
        if (!r) continue;
        const rawDate =
          asOptionalString(r.created_at) ??
          asOptionalString(r.createdAt) ??
          asOptionalString(r.registered_at) ??
          asOptionalString(r.registeredAt) ??
          asOptionalString(r.registration_date) ??
          asOptionalString(r.created);
        if (rawDate) {
          const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
          if (dateMatch && dateMatch[1]) {
            dateCounts.set(dateMatch[1], (dateCounts.get(dateMatch[1]) ?? 0) + 1);
          }
        }
        const ticketRec = asRecord(r.ticket);
        const ticketTitle =
          asOptionalString(r.ticket_title) ??
          asOptionalString(r.ticketTitle) ??
          asOptionalString(r.ticket_type) ??
          asOptionalString(ticketRec?.title) ??
          asOptionalString(ticketRec?.name);
        if (ticketTitle) {
          ticketCounts.set(ticketTitle, (ticketCounts.get(ticketTitle) ?? 0) + 1);
        }
      }
    }

    const explicitRate =
      asOptionalNumber(rec?.checkInRatePct) ??
      asOptionalNumber(rec?.check_in_rate_pct);
    const checkInRatePct =
      explicitRate !== undefined
        ? explicitRate
        : registeredCount !== null && registeredCount > 0 && checkedInCount !== null
          ? Math.round((checkedInCount / registeredCount) * 1000) / 10
          : null;

    const registrationDates =
      dateCounts.size > 0
        ? Array.from(dateCounts.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([date, count]) => ({ date, count }))
        : undefined;
    const ticketTypeBreakdown =
      ticketCounts.size > 0
        ? Array.from(ticketCounts.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([title, count]) => ({ title, count }))
        : undefined;

    return {
      eventId,
      registeredCount,
      checkedInCount,
      checkInRatePct,
      ...(registrationDates ? { registrationDates } : {}),
      ...(ticketTypeBreakdown ? { ticketTypeBreakdown } : {}),
    };
  }

  async listAnalyticsDashboards(
    chapterId?: string | number,
  ): Promise<AnalyticsDashboardSummary[]> {
    const toolName = await this.hasTool([
      'list_analytics_dashboards',
      'get_analytics_dashboards',
    ]);
    if (!toolName) {
      return [];
    }
    const res = await this.client.callTool(toolName, {
      ...(chapterId !== undefined ? { chapterId, chapter_id: chapterId } : {}),
    });
    const { data } = extractToolPayload(res);
    const rawItems = extractArrayField(data, ['dashboards', 'results', 'items']);
    const out: AnalyticsDashboardSummary[] = [];
    for (const raw of rawItems.slice(0, 10)) {
      const r = asRecord(raw);
      if (!r) continue;
      const title = asOptionalString(r.title) ?? asOptionalString(r.name);
      if (!title) continue;
      out.push({
        ...(asOptionalId(r.id ?? r.dashboard_id) !== undefined
          ? { id: asOptionalId(r.id ?? r.dashboard_id) }
          : {}),
        ...(asOptionalString(r.slug) !== undefined
          ? { slug: asOptionalString(r.slug) }
          : {}),
        title,
        ...(asOptionalString(r.summary ?? r.description) !== undefined
          ? { summary: asOptionalString(r.summary ?? r.description) }
          : {}),
      });
    }
    return out;
  }

  async reviewModerationQueue(
    input: ModerationQueueInput = {},
  ): Promise<ModerationQueueResult> {
    const hasDecision = input.itemId !== undefined && input.decision !== undefined;
    const toolName = hasDecision
      ? await this.resolveToolName([
          'resolve_moderation_item',
          'review_moderation_queue',
          'moderate_item',
          'resolve_flag',
        ])
      : await this.resolveToolName([
          'list_moderation_queue',
          'review_moderation_queue',
          'get_moderation_queue',
          'get_flagged_content',
        ]);

    const res = await this.client.callTool(toolName, {
      ...(input.chapterId !== undefined
        ? { chapterId: input.chapterId, chapter_id: input.chapterId }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.itemId !== undefined
        ? { itemId: input.itemId, item_id: input.itemId }
        : {}),
      ...(input.decision !== undefined ? { decision: input.decision } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
    });

    const { data } = extractToolPayload(res);
    const rec = asRecord(data);
    const rawItems = extractArrayField(data, ['items', 'queue', 'results']);
    const items = rawItems
      .map(normalizeModerationItem)
      .filter((item): item is ModerationItem => item !== null);

    const resolvedItemRaw = rec ? rec.resolvedItem ?? rec.resolved_item ?? rec.item : undefined;
    const resolvedItem = normalizeModerationItem(resolvedItemRaw) ?? undefined;

    let pendingCount =
      asOptionalNumber(rec?.pendingCount) ??
      asOptionalNumber(rec?.pending_count) ??
      items.filter((i) => i.status.toLowerCase() === 'pending').length;

    let counts: ModerationCounts | undefined;
    if (!hasDecision) {
      const countsTool = await this.hasTool([
        'get_forum_moderation_counts',
        'get_moderation_counts',
      ]);
      if (countsTool) {
        try {
          counts = await this.getModerationCounts();
          if (
            asOptionalNumber(rec?.pendingCount) === undefined &&
            asOptionalNumber(rec?.pending_count) === undefined
          ) {
            pendingCount = counts.total;
          }
        } catch {
          counts = undefined;
        }
      }
    }

    return {
      pendingCount: pendingCount ?? items.length,
      items,
      ...(resolvedItem ? { resolvedItem } : {}),
      ...(counts ? { counts } : {}),
    };
  }

  async getChapterInfo(chapterId: string | number): Promise<BevyChapter> {
    const toolName = await this.resolveToolName([
      'get_chapter_info',
      'get_chapter',
      'get_chapters',
    ]);
    const res = await this.client.callTool(toolName, {
      chapterId,
      chapter_id: chapterId,
    });
    const { data } = extractToolPayload(res);
    const rec = asRecord(data);
    let chapterData = rec?.chapter ?? data;
    const list = extractArrayField(data, ['chapters', 'results', 'items']);
    if (list.length > 0 && !rec?.chapter) {
      const target = String(chapterId).trim().toLowerCase();
      chapterData =
        list.find((entry) => {
          const item = asRecord(entry);
          if (!item) {
            return false;
          }
          const idVal = asOptionalId(item.id ?? item.pk ?? item.chapter_id);
          const slugVal = asOptionalString(item.slug ?? item.chapter_slug);
          return (
            (idVal !== undefined && String(idVal).toLowerCase() === target) ||
            (slugVal !== undefined && slugVal.toLowerCase() === target)
          );
        }) ?? list[0];
    }
    return normalizeChapterAllowlist(chapterData);
  }

  async updateChapterInfo(input: ChapterInfoUpdateInput): Promise<BevyChapter> {
    const toolName = await this.resolveToolName([
      'update_chapter_info',
      'edit_chapter_info',
    ]);
    const res = await this.client.callTool(toolName, {
      chapterId: input.chapterId,
      chapter_id: input.chapterId,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.city !== undefined ? { city: input.city } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.country !== undefined ? { country: input.country } : {}),
      ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      ...(input.website !== undefined
        ? { website: input.website, url: input.website }
        : {}),
    });
    const { data } = extractToolPayload(res);
    const rec = asRecord(data);
    const chapterData = rec?.chapter ?? data;
    return normalizeChapterAllowlist(chapterData);
  }

  async searchCommunityContent(
    input: CommunitySearchInput,
  ): Promise<CommunitySearchResult> {
    const toolName = await this.resolveToolName([
      'search_community_content',
      'search_community',
      'search',
      'semantic_search',
    ]);
    const res = await this.client.callTool(toolName, {
      query: input.query,
      ...(input.types !== undefined ? { types: input.types } : {}),
      ...(input.chapterId !== undefined
        ? { chapterId: input.chapterId, chapter_id: input.chapterId }
        : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    const { data } = extractToolPayload(res);
    const rec = asRecord(data);
    const rawItems = extractArrayField(data, ['items', 'results', 'hits']);
    const items: CommunitySearchHit[] = [];

    for (const raw of rawItems) {
      const r = asRecord(raw);
      if (!r) {
        continue;
      }
      const title = asOptionalString(r.title) ?? asOptionalString(r.name);
      if (!title) {
        continue;
      }
      items.push({
        id: asOptionalId(r.id),
        type: asOptionalString(r.type) ?? asOptionalString(r.content_type) ?? 'post',
        title,
        snippet: asOptionalString(r.snippet) ?? asOptionalString(r.summary),
        url: asOptionalString(r.url),
        chapterId: asOptionalId(r.chapterId) ?? asOptionalId(r.chapter_id),
      });
    }

    const totalCount =
      asOptionalNumber(rec?.totalCount) ??
      asOptionalNumber(rec?.total_count) ??
      items.length;

    return {
      query: asOptionalString(rec?.query) ?? input.query,
      totalCount: totalCount ?? items.length,
      items,
    };
  }

  async listEventTranscripts(
    eventId: string | number,
  ): Promise<TranscriptListing[]> {
    const toolName = await this.resolveToolName([
      'list_event_transcripts',
      'get_event_transcripts',
    ]);
    const res = await this.client.callTool(toolName, {
      eventId,
      event_id: eventId,
    });

    const { data } = extractToolPayload(res);
    const rawItems = extractArrayField(data, ['transcripts', 'items', 'results']);
    const listings: TranscriptListing[] = [];

    for (const raw of rawItems) {
      const r = asRecord(raw);
      if (!r) {
        continue;
      }
      const id = asOptionalId(r.id) ?? asOptionalId(r.transcript_id);
      if (id === undefined) {
        continue;
      }
      listings.push({
        id,
        eventId: asOptionalId(r.eventId) ?? asOptionalId(r.event_id) ?? eventId,
        title: asOptionalString(r.title),
        durationMinutes:
          asOptionalNumber(r.durationMinutes) ?? asOptionalNumber(r.duration_minutes),
        language: asOptionalString(r.language),
        createdAt: asOptionalString(r.createdAt) ?? asOptionalString(r.created_at),
      });
    }

    return listings;
  }

  async summarizeEventTranscript(
    input: SummarizeTranscriptInput,
  ): Promise<TranscriptSummary> {
    const summarizerTool = await this.hasTool([
      'summarize_event_transcript',
      'summarize_transcript',
    ]);

    if (summarizerTool) {
      const res = await this.client.callTool(summarizerTool, {
        eventId: input.eventId,
        event_id: input.eventId,
        ...(input.transcriptId !== undefined
          ? { transcriptId: input.transcriptId, transcript_id: input.transcriptId }
          : {}),
      });

      const { data, text } = extractToolPayload(res);
      const rec = asRecord(data) ?? {};
      const keyTakeaways = Array.isArray(rec.keyTakeaways)
        ? rec.keyTakeaways.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
        : Array.isArray(rec.key_takeaways)
          ? rec.key_takeaways.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
          : [];
      const actionItems = Array.isArray(rec.actionItems)
        ? rec.actionItems.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
        : Array.isArray(rec.action_items)
          ? rec.action_items.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
          : [];
      const speakers = Array.isArray(rec.speakers)
        ? rec.speakers.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
        : [];

      return {
        eventId: asOptionalId(rec.eventId) ?? asOptionalId(rec.event_id) ?? input.eventId,
        transcriptId:
          asOptionalId(rec.transcriptId) ??
          asOptionalId(rec.transcript_id) ??
          input.transcriptId,
        summary: asOptionalString(rec.summary) ?? text,
        keyTakeaways,
        actionItems,
        speakers,
        source: 'mcp-summarizer',
      };
    }

    const rawTool = await this.resolveToolName([
      'get_event_transcript',
      'fetch_event_transcript',
      'read_event_transcript',
    ]);
    const rawRes = await this.client.callTool(rawTool, {
      eventId: input.eventId,
      event_id: input.eventId,
      ...(input.transcriptId !== undefined
        ? { transcriptId: input.transcriptId, transcript_id: input.transcriptId }
        : {}),
    });

    const { data, text } = extractToolPayload(rawRes);
    const rec = asRecord(data);
    const rawText =
      asOptionalString(rec?.transcript) ??
      asOptionalString(rec?.text) ??
      asOptionalString(rec?.content) ??
      (typeof data === 'string' ? data : text);

    let segments: Array<{ speaker?: string; text: string }> | undefined;
    if (rec && Array.isArray(rec.segments)) {
      segments = [];
      for (const seg of rec.segments) {
        const sRec = asRecord(seg);
        if (!sRec) {
          continue;
        }
        const segText = asOptionalString(sRec.text);
        if (segText) {
          segments.push({
            speaker: asOptionalString(sRec.speaker),
            text: segText,
          });
        }
      }
    }

    return buildDeterministicTranscriptSummary({
      eventId: input.eventId,
      transcriptId:
        asOptionalId(rec?.transcriptId) ??
        asOptionalId(rec?.transcript_id) ??
        asOptionalId(rec?.id) ??
        input.transcriptId,
      rawText,
      segments,
    });
  }
}
