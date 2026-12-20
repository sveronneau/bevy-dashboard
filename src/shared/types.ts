export interface PaginatedResult<T> {
  count: number | null;
  next: string | null;
  previous: string | null;
  results: T[];
  truncated?: boolean;
}

export interface BevyChapter {
  id: number | string;
  title: string;
  slug?: string;
  description?: string;
  city?: string;
  state?: string;
  country?: string;
  timezone?: string;
  url?: string;
  logoUrl?: string;
  memberCount?: number | null;
}

export interface BevySpeaker {
  id?: number | string;
  name: string;
  title?: string;
  company?: string;
  bio?: string;
  role?: string;
  avatarUrl?: string;
}

export interface BevyAgendaItem {
  id?: number | string;
  title: string;
  description?: string;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number | null;
  stage?: string;
  track?: string;
  speakers: string[];
}

export interface BevyCohostedEvent {
  id: number | string;
  sourceEventId: number | string;
  chapterId: number | string;
  chapterTitle?: string;
  chapterSlug?: string;
  registrationCount?: number | null;
}

export interface BevyTicketTier {
  id: number | string;
  title: string;
  description?: string;
  price: number;
  currency?: string;
  capacity: number | null;
  available: number | null;
  sold: number;
  visible: boolean;
  accessCodeRequired: boolean;
  audienceType?: string;
  saleStartDate?: string;
  saleEndDate?: string;
  waitlistEnabled?: boolean;
}

export interface BevyEventPartner {
  id?: number | string;
  name: string;
  url?: string;
  logoUrl?: string;
  tier?: string;
}

export interface BevyEvent {
  id: number | string;
  title: string;
  slug?: string;
  description?: string;
  descriptionShort?: string;
  status?: string;
  eventType?: string;
  chapterId?: number | string;
  chapterTitle?: string;
  chapterSlug?: string;
  startDate?: string;
  endDate?: string;
  timezone?: string;
  isVirtual?: boolean;
  venueName?: string;
  venueAddress?: string;
  city?: string;
  country?: string;
  url?: string;
  currency?: string;
  registrationCount?: number | null;
  capacity?: number | null;
  allowsCohosting: boolean;
  ticketTiers?: BevyTicketTier[];
  partners?: BevyEventPartner[];
  speakers: BevySpeaker[];
  agenda: BevyAgendaItem[];
  cohostedEvents: BevyCohostedEvent[];
}

export interface EventSnapshot {
  event: BevyEvent;
  chapter: BevyChapter | null;
  speakers: BevySpeaker[];
  agenda: BevyAgendaItem[];
  cohostedEvents: BevyCohostedEvent[];
  warnings: string[];
}

// --- M3 Organizer Workflow Input / Output Contracts ---

export interface DraftEventInput {
  chapterId: string | number;
  title: string;
  startDate: string;
  endDate?: string;
  description?: string;
  isVirtual?: boolean;
  eventType?: string;
}

export interface DraftEventResult {
  id: string | number;
  chapterId: string | number;
  title: string;
  status: string;
  startDate?: string;
  endDate?: string;
  isVirtual?: boolean;
  eventType?: string;
  url?: string;
}

export interface LookupEventsInput {
  chapterId: string | number;
  status?: string;
  query?: string;
  limit?: number;
}

export interface CheckInInput {
  eventId: string | number;
  attendeeId?: string | number;
  registrationId?: string | number;
  checkedIn?: boolean;
}

export interface CheckInResult {
  eventId: string | number;
  attendeeId?: string | number;
  registrationId?: string | number;
  checkedIn: boolean;
  checkedInCount?: number | null;
  registeredCount?: number | null;
  message?: string;
}

export interface AttendanceSummary {
  eventId: string | number;
  registeredCount: number | null;
  checkedInCount: number | null;
  checkInRatePct: number | null;
  registrationDates?: Array<{ date: string; count: number }>;
  ticketTypeBreakdown?: Array<{ title: string; count: number }>;
}

export interface ModerationQueueInput {
  chapterId?: string | number;
  status?: string;
  itemId?: string | number;
  decision?: 'approve' | 'reject' | 'flag';
  note?: string;
}

export interface ModerationItem {
  id: string | number;
  type?: string;
  title?: string;
  summary?: string;
  status: string;
  chapterId?: string | number;
  createdAt?: string;
}

export interface ModerationQueueResult {
  pendingCount: number;
  items: ModerationItem[];
  resolvedItem?: ModerationItem;
  counts?: ModerationCounts;
}

export interface ChapterInfoUpdateInput {
  chapterId: string | number;
  title?: string;
  description?: string;
  city?: string;
  state?: string;
  country?: string;
  timezone?: string;
  website?: string;
}

export interface CommunitySearchInput {
  query: string;
  types?: string[];
  chapterId?: string | number;
  limit?: number;
}

export interface CommunitySearchHit {
  id?: string | number;
  type: string;
  title: string;
  snippet?: string;
  url?: string;
  chapterId?: string | number;
}

export interface CommunitySearchResult {
  query: string;
  totalCount: number;
  items: CommunitySearchHit[];
}

export interface TranscriptListing {
  id: string | number;
  eventId: string | number;
  title?: string;
  durationMinutes?: number | null;
  language?: string;
  createdAt?: string;
}

export interface SummarizeTranscriptInput {
  eventId: string | number;
  transcriptId?: string | number;
}

export interface TranscriptSummary {
  eventId: string | number;
  transcriptId?: string | number;
  summary: string;
  keyTakeaways: string[];
  actionItems: string[];
  speakers: string[];
  source: 'mcp-summarizer' | 'local-fallback';
}

// --- M4 Reporting Contracts (§7.1) ---

export type ReportSource =
  | 'public-api'
  | 'community-assistant-mcp'
  | 'organizer-session-api';
export type ReportFormat = 'json' | 'markdown' | 'csv' | 'html';

export interface EventPromoCodeMetrics {
  id?: number | string;
  code: string;
  title?: string;
  ticketId?: number | string | null;
  ticketTitle?: string | null;
  discountPct: number;
  discountAmount?: number | null;
  usedCount: number;
  limitCount: number | null;
  availableCount: number | null;
  utilizationPct: number | null;
  unitEffectivePrice: number;
  estimatedRevenue: number;
}

export interface EventDiscountBucket {
  label: string;
  discountPct: number;
  ticketsSold: number;
  revenue: number;
  shareOfRevenuePct: number;
  shareOfTicketsPct: number;
}

export interface EventTierAnalytics {
  id: number | string;
  title: string;
  price: number;
  capacity: number | null;
  available: number | null;
  sold: number;
  fillRatePct: number | null;
  visible: boolean;
  accessCodeRequired: boolean;
  audienceType?: string;
  saleStartDate?: string;
  saleEndDate?: string;
  fullPriceSold: number;
  discountedSold: number;
  compSold: number;
  estimatedRevenue: number;
  avgEffectivePrice: number;
  status: 'sold-out' | 'near-capacity' | 'healthy' | 'under-utilized' | 'unlimited';
  promoCodes: EventPromoCodeMetrics[];
}

export interface EventOrderSummary {
  paidOrderCount: number;
  openAbandonedCount: number;
  grossOrderRevenue: number;
  openAbandonedValue: number;
}

export interface EventTicketingAnalytics {
  source: 'organizer-session' | 'oauth-api' | 'public-visible-only';
  currency: string;
  includesHiddenTiers: boolean;
  totalCapacity: number | null;
  allocatedTierCapacity: number | null;
  unallocatedBuffer: number | null;
  activeSold: number;
  paidTicketsSold: number;
  freeOrCompTicketsSold: number;
  totalRevenue: number;
  avgTicketPriceOverall: number;
  avgPaidTicketPrice: number;
  promoRedemptionsUsed: number;
  promoRedemptionsLimit: number | null;
  promoUtilizationPct: number | null;
  tiers: EventTierAnalytics[];
  discountBuckets: EventDiscountBucket[];
  promoCodes: EventPromoCodeMetrics[];
  orders: EventOrderSummary | null;
}

export interface EventDailyVelocityPoint {
  date: string;
  daily: number;
  cumulative: number;
}

export interface EventForecastScenario {
  id: 'conservative' | 'expected' | 'optimistic';
  label: string;
  projectedDailyRate: number;
  projectedTickets: number;
  projectedRevenue: number;
  projectedCapacityPct: number | null;
  cappedByTierLimits: boolean;
  cappedByVenueCapacity: boolean;
}

export interface EventTierProjection {
  tierId: number | string;
  title: string;
  currentSold: number;
  capacity: number | null;
  projectedSold: number;
  projectedRevenue: number;
  daysToSellOut: number | null;
  bottleneck: boolean;
}

export interface EventWeeklyMilestone {
  date: string;
  daysOut: number;
  conservativeTickets: number;
  expectedTickets: number;
  optimisticTickets: number;
  expectedRevenue: number;
}

export interface EventStrategyAction {
  priority: 'critical' | 'high' | 'medium' | 'info';
  category: 'capacity' | 'pricing' | 'promo' | 'checkout' | 'program' | 'data';
  title: string;
  detail: string;
  impact?: string;
}

export interface EventForecastAnalytics {
  asOfDate: string;
  eventDate: string | null;
  daysRemaining: number | null;
  velocitySource: 'organizer-session' | 'mcp-attendees' | 'estimated' | 'unavailable';
  avgDailyRateAll: number | null;
  avgDailyRate7d: number | null;
  olsSlopePerDay: number | null;
  dailyHistory: EventDailyVelocityPoint[];
  scenarios: EventForecastScenario[];
  tierProjections: EventTierProjection[];
  weeklyMilestones: EventWeeklyMilestone[];
  bottlenecks: string[];
  playbook: EventStrategyAction[];
}

export interface AnalyticsDashboardSummary {
  id?: number | string;
  slug?: string;
  title: string;
  summary?: string;
}

export interface MyChapterMembership {
  id: number | string;
  title: string;
  slug?: string;
  role?: string;
  city?: string;
  state?: string;
  country?: string;
  url?: string;
  isLead?: boolean;
}

export interface UpdateEventInput {
  eventId: string | number;
  title?: string;
  description?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  isVirtual?: boolean;
  allowsCohosting?: boolean;
  eventType?: string;
}

export interface EventRecording {
  id?: string | number;
  eventId?: string | number;
  title?: string;
  url?: string;
  durationMinutes?: number | null;
  status?: string;
  createdAt?: string;
}

export interface ModerationCounts {
  flagged: number;
  pending: number;
  deletionRequests: number;
  total: number;
}

export interface AnalyticsDashboardData {
  dashboard: string;
  title?: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  raw?: unknown;
}

export interface CohostCandidateChapter {
  id: number | string;
  title: string;
  slug?: string;
  city?: string;
  state?: string;
  country?: string;
  url?: string;
}

export interface OrganizerCohostResult {
  eventId: string | number;
  allowsCohosting?: boolean;
  addedChapters?: Array<string | number>;
  addedAll?: boolean;
  results?: unknown[];
  raw?: unknown;
}

export interface EventReport {
  metadata: {
    generatedAt: string;
    communityUrl: string;
    eventId: string;
    sourcesUsed: ReportSource[];
    warnings: string[];
  };
  event: {
    id: string;
    title: string;
    status: string | null;
    eventType: string | null;
    startDate: string | null;
    endDate: string | null;
    durationMinutes: number | null;
    timezone: string | null;
    format: 'virtual' | 'in-person' | 'hybrid' | 'unknown';
    venueName: string | null;
    location: string | null;
    url: string | null;
  };
  chapter: {
    id: string | null;
    title: string | null;
    slug: string | null;
    location: string | null;
    url: string | null;
  };
  speakers: {
    totalCount: number;
    withBioCount: number;
    companiesRepresented: string[];
    items: BevySpeaker[];
  };
  agenda: {
    totalSessions: number;
    totalScheduledMinutes: number | null;
    stages: string[];
    items: BevyAgendaItem[];
  };
  cohosting: {
    allowsCohosting: boolean;
    cohostCount: number;
    cohostedChapters: BevyCohostedEvent[];
    totalCohostRegistrations: number | null;
  };
  attendance: {
    registeredCount: number | null;
    capacity: number | null;
    capacityUtilizationPct: number | null;
    checkedInCount: number | null;
    checkInRatePct: number | null;
    noShowCount: number | null;
    source: 'mcp' | 'public-summary' | 'unavailable';
  };
  engagement: {
    moderationPendingCount: number | null;
    transcriptAvailable: boolean;
    transcriptSummary: string | null;
    keyTakeaways: string[];
  };
  ticketing?: EventTicketingAnalytics;
  forecast?: EventForecastAnalytics;
  partners?: BevyEventPartner[];
  analyticsDashboards?: AnalyticsDashboardSummary[];
  summary: {
    highlights: string[];
    completenessScorePct: number;
    missingSections: string[];
  };
}

export interface ChapterEventsReport {
  metadata: {
    generatedAt: string;
    communityUrl: string;
    chapterRef: string;
    year?: number | null;
    availableYears?: number[];
    sourcesUsed: ReportSource[];
    warnings: string[];
  };
  chapter: {
    id: string | null;
    title: string | null;
    slug: string | null;
    location: string | null;
    url: string | null;
  };
  metrics: {
    totalEvents: number;
    totalRegistrations: number | null;
    totalCheckedIn: number | null;
    averageCheckInRatePct: number | null;
    totalUniqueSpeakers: number;
    totalCohostCollaborations: number;
    averageCompletenessScorePct: number;
  };
  events: EventReport[];
}
