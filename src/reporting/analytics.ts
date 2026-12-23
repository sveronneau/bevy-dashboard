import type {
  OrganizerDiscountRecord,
  OrganizerEventData,
} from '../organizer-api/client.js';
import type {
  AttendanceSummary,
  BevyTicketTier,
  EventDailyVelocityPoint,
  EventDiscountBucket,
  EventForecastAnalytics,
  EventForecastScenario,
  EventPromoCodeMetrics,
  EventSnapshot,
  EventStrategyAction,
  EventTicketingAnalytics,
  EventTierAnalytics,
  EventTierProjection,
  EventWeeklyMilestone,
} from '../shared/types.js';

export interface ComputeEventAnalyticsInput {
  snapshot: EventSnapshot;
  organizerData?: OrganizerEventData | null;
  mcpAttendance?: AttendanceSummary | null;
  generatedAt: string;
}

export function isPaidEventAnalytics(
  ticketing: EventTicketingAnalytics | null | undefined,
): boolean {
  if (!ticketing) {
    return false;
  }
  return (
    ticketing.totalRevenue > 0 ||
    ticketing.paidTicketsSold > 0 ||
    ticketing.tiers.some((tier) => tier.price > 0) ||
    Boolean(
      ticketing.orders &&
        (ticketing.orders.grossOrderRevenue > 0 || ticketing.orders.openAbandonedValue > 0),
    )
  );
}

const MS_PER_DAY = 86_400_000;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function parseIsoDayUtcMs(raw: string | undefined | null): number | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const parsedWithOffset = Date.parse(trimmed);
  if (Number.isFinite(parsedWithOffset) && /[T ]\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const d = new Date(parsedWithOffset);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  if (!match || !match[1]) {
    return null;
  }
  const ms = Date.parse(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(ms) ? ms : null;
}

function formatUtcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function computeTierStatus(
  capacity: number | null,
  available: number | null,
  sold: number,
  fillRatePct: number | null,
): EventTierAnalytics['status'] {
  if (capacity === null || capacity <= 0) {
    return 'unlimited';
  }
  if (available === 0 || sold >= capacity) {
    return 'sold-out';
  }
  if (fillRatePct !== null && fillRatePct >= 85) {
    return 'near-capacity';
  }
  if (fillRatePct !== null && fillRatePct < 25) {
    return 'under-utilized';
  }
  return 'healthy';
}

function bucketLabelForPct(pct: number): string {
  const cleanPct = round1(pct);
  if (cleanPct <= 0) {
    return 'Full Price (0% off)';
  }
  if (cleanPct >= 100) {
    return '100% Off (Comp / Free)';
  }
  return `${cleanPct}% Off`;
}

function computeOlsSlope(values: number[]): number | null {
  const n = values.length;
  if (n < 3) {
    return null;
  }
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, v) => sum + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - meanX;
    num += dx * (values[i]! - meanY);
    den += dx * dx;
  }
  if (den === 0) {
    return 0;
  }
  return round2(num / den);
}

function buildContinuousDailySeries(
  points: Array<{ date: string; count: number }>,
  asOfDay: string,
  eventDay: string | null,
): EventDailyVelocityPoint[] {
  if (points.length === 0) {
    return [];
  }
  const byDay = new Map<string, number>();
  for (const p of points) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(p.date)) {
      byDay.set(p.date, (byDay.get(p.date) ?? 0) + Math.max(0, p.count));
    }
  }
  const sortedKeys = Array.from(byDay.keys()).sort();
  if (sortedKeys.length === 0) {
    return [];
  }

  const firstMs = parseIsoDayUtcMs(sortedKeys[0]!);
  const lastPointMs = parseIsoDayUtcMs(sortedKeys[sortedKeys.length - 1]!);
  const asOfMs = parseIsoDayUtcMs(asOfDay);
  const eventMs = parseIsoDayUtcMs(eventDay);
  if (firstMs === null || lastPointMs === null) {
    return [];
  }

  let endMs = asOfMs !== null ? Math.max(lastPointMs, asOfMs) : lastPointMs;
  if (eventMs !== null && endMs > eventMs) {
    endMs = Math.max(lastPointMs, eventMs);
  }
  const maxSpanEnd = firstMs + 180 * MS_PER_DAY;
  if (endMs > maxSpanEnd) {
    endMs = Math.max(lastPointMs, maxSpanEnd);
  }

  const series: EventDailyVelocityPoint[] = [];
  let cumulative = 0;
  const totalDays = Math.min(366, Math.max(0, Math.round((endMs - firstMs) / MS_PER_DAY)));
  for (let i = 0; i <= totalDays; i += 1) {
    const dayStr = formatUtcDay(firstMs + i * MS_PER_DAY);
    const daily = byDay.get(dayStr) ?? 0;
    cumulative += daily;
    series.push({ date: dayStr, daily, cumulative });
  }
  return series;
}

function projectWithCaps(params: {
  baseTiers: EventTierAnalytics[];
  activeSold: number;
  baseRevenue: number;
  totalCapacity: number | null;
  dailyRate: number;
  daysRemaining: number;
  avgOverallPrice: number;
}): {
  projectedTickets: number;
  projectedRevenue: number;
  cappedByTierLimits: boolean;
  cappedByVenueCapacity: boolean;
  perTierAdded: Map<string, number>;
} {
  const {
    baseTiers,
    activeSold,
    baseRevenue,
    totalCapacity,
    dailyRate,
    daysRemaining,
    avgOverallPrice,
  } = params;

  const perTierAdded = new Map<string, number>();
  let desiredAdditional = Math.max(0, Math.round(dailyRate * daysRemaining));
  let cappedByVenueCapacity = false;
  let cappedByTierLimits = false;

  if (totalCapacity !== null && totalCapacity >= 0) {
    const venueHeadroom = Math.max(0, totalCapacity - activeSold);
    if (desiredAdditional > venueHeadroom) {
      desiredAdditional = venueHeadroom;
      cappedByVenueCapacity = true;
    }
  }

  if (baseTiers.length === 0) {
    const projectedTickets = activeSold + desiredAdditional;
    const projectedRevenue = round2(baseRevenue + desiredAdditional * avgOverallPrice);
    return {
      projectedTickets,
      projectedRevenue,
      cappedByTierLimits: false,
      cappedByVenueCapacity,
      perTierAdded,
    };
  }

  const state = baseTiers.map((tier) => ({
    key: String(tier.id),
    tier,
    added: 0,
    remainingCap:
      tier.capacity !== null ? Math.max(0, tier.capacity - tier.sold) : Number.POSITIVE_INFINITY,
    weight: Math.max(1, tier.sold + (tier.capacity !== null && tier.sold === 0 ? 1 : 2)),
    unitPrice: tier.sold > 0 ? tier.avgEffectivePrice : tier.price,
  }));

  let remainingDemand = desiredAdditional;
  while (remainingDemand > 0) {
    const open = state.filter((s) => s.remainingCap > 0);
    if (open.length === 0) {
      cappedByTierLimits = true;
      break;
    }
    const totalWeight = open.reduce((sum, s) => sum + s.weight, 0);
    let allocatedInRound = 0;

    for (let i = 0; i < open.length; i += 1) {
      const s = open[i]!;
      const share =
        i === open.length - 1
          ? remainingDemand - allocatedInRound
          : Math.round((remainingDemand * s.weight) / totalWeight);
      const bounded = Math.max(0, Math.min(share, s.remainingCap, remainingDemand - allocatedInRound));
      if (bounded > 0) {
        s.added += bounded;
        if (Number.isFinite(s.remainingCap)) {
          s.remainingCap -= bounded;
        }
        allocatedInRound += bounded;
      }
    }

    if (allocatedInRound === 0) {
      // Allocate one-by-one for fractional remainder
      for (const s of open) {
        if (remainingDemand <= 0) break;
        if (s.remainingCap > 0) {
          s.added += 1;
          if (Number.isFinite(s.remainingCap)) {
            s.remainingCap -= 1;
          }
          allocatedInRound += 1;
          remainingDemand -= 1;
        }
      }
      if (allocatedInRound === 0) {
        cappedByTierLimits = true;
        break;
      }
    } else {
      remainingDemand -= allocatedInRound;
    }
  }

  let addedTotal = 0;
  let addedRevenue = 0;
  for (const s of state) {
    perTierAdded.set(s.key, s.added);
    addedTotal += s.added;
    addedRevenue += s.added * s.unitPrice;
  }

  return {
    projectedTickets: activeSold + addedTotal,
    projectedRevenue: round2(baseRevenue + addedRevenue),
    cappedByTierLimits,
    cappedByVenueCapacity,
    perTierAdded,
  };
}

export function computeEventTicketingAndForecast(
  input: ComputeEventAnalyticsInput,
): {
  ticketing?: EventTicketingAnalytics;
  forecast?: EventForecastAnalytics;
} {
  const { snapshot, organizerData, mcpAttendance, generatedAt } = input;
  const ev = snapshot.event;

  const hasOrganizerTiers = Boolean(organizerData && organizerData.tiers.length > 0);
  const rawTiers: BevyTicketTier[] = hasOrganizerTiers
    ? organizerData!.tiers
    : (ev.ticketTiers ?? []);

  const publicRegCount =
    typeof ev.registrationCount === 'number' && Number.isFinite(ev.registrationCount)
      ? ev.registrationCount
      : null;
  const mcpRegCount =
    mcpAttendance && typeof mcpAttendance.registeredCount === 'number'
      ? mcpAttendance.registeredCount
      : null;
  const effectiveRegCount = mcpRegCount ?? publicRegCount;

  if (rawTiers.length === 0 && effectiveRegCount === null) {
    return {};
  }

  const currency =
    rawTiers.find((t) => t.currency)?.currency ?? ev.currency ?? 'USD';
  const totalCapacity =
    typeof ev.capacity === 'number' && Number.isFinite(ev.capacity)
      ? ev.capacity
      : null;

  const source: EventTicketingAnalytics['source'] = hasOrganizerTiers
    ? organizerData!.source
    : 'public-visible-only';
  const includesHiddenTiers = hasOrganizerTiers && rawTiers.some((t) => !t.visible);

  const discounts: OrganizerDiscountRecord[] = organizerData?.discounts ?? [];
  const observedPromoCounts = organizerData?.attendees?.discountCodeCounts ?? {};

  const tierTitleById = new Map<string, string>();
  for (const tier of rawTiers) {
    tierTitleById.set(String(tier.id), tier.title);
  }

  const allPromoMetrics: EventPromoCodeMetrics[] = [];
  const promosByTierId = new Map<string, EventPromoCodeMetrics[]>();

  // Precompute weighted average paid tier price for event-wide (global) promo codes
  let paidTierWeightedSum = 0;
  let paidTierWeightTotal = 0;
  let paidTierPriceSum = 0;
  let paidTierCount = 0;
  for (const tier of rawTiers) {
    if (tier.price > 0) {
      paidTierPriceSum += tier.price;
      paidTierCount += 1;
      if (tier.sold > 0) {
        paidTierWeightedSum += tier.price * tier.sold;
        paidTierWeightTotal += tier.sold;
      }
    }
  }
  const fallbackPaidTierPrice =
    paidTierWeightTotal > 0
      ? round2(paidTierWeightedSum / paidTierWeightTotal)
      : paidTierCount > 0
        ? round2(paidTierPriceSum / paidTierCount)
        : 0;

  for (const d of discounts) {
    const ticketIdKey =
      d.ticketId !== undefined && d.ticketId !== null ? String(d.ticketId) : null;
    const parentTier = ticketIdKey
      ? rawTiers.find((t) => String(t.id) === ticketIdKey)
      : undefined;
    const observedCount = observedPromoCounts[d.code] ?? 0;
    const usedCount = Math.max(d.usedCount, observedCount);

    let effectiveDiscountPct = d.discountPct;
    let unitEffectivePrice = 0;
    const referencePrice =
      parentTier && parentTier.price > 0
        ? parentTier.price
        : !ticketIdKey && fallbackPaidTierPrice > 0
          ? fallbackPaidTierPrice
          : 0;
    if (referencePrice > 0) {
      if (d.discountAmount !== undefined && d.discountAmount !== null && d.discountAmount > 0) {
        unitEffectivePrice = Math.max(0, round2(referencePrice - d.discountAmount));
        effectiveDiscountPct = round1(
          ((referencePrice - unitEffectivePrice) / referencePrice) * 100,
        );
      } else {
        unitEffectivePrice = round2(referencePrice * (1 - d.discountPct / 100));
      }
    }

    const utilizationPct =
      d.totalCount !== null && d.totalCount > 0
        ? round1((usedCount / d.totalCount) * 100)
        : null;

    const metric: EventPromoCodeMetrics = {
      id: d.id,
      code: d.code,
      ...(d.title !== undefined ? { title: d.title } : {}),
      ticketId: d.ticketId ?? null,
      ticketTitle: parentTier?.title ?? (ticketIdKey ? tierTitleById.get(ticketIdKey) ?? null : null),
      discountPct: effectiveDiscountPct,
      ...(d.discountAmount !== undefined ? { discountAmount: d.discountAmount } : {}),
      usedCount,
      limitCount: d.totalCount,
      availableCount: d.availableCount,
      utilizationPct,
      unitEffectivePrice,
      estimatedRevenue: round2(usedCount * unitEffectivePrice),
    };
    allPromoMetrics.push(metric);
    if (ticketIdKey) {
      const list = promosByTierId.get(ticketIdKey) ?? [];
      list.push(metric);
      promosByTierId.set(ticketIdKey, list);
    }
  }

  // Track discount buckets dynamically
  const bucketMap = new Map<
    string,
    { label: string; discountPct: number; ticketsSold: number; revenue: number }
  >();
  const addToBucket = (discountPct: number, tickets: number, revenue: number): void => {
    if (tickets <= 0) return;
    const cleanPct = round1(Math.max(0, Math.min(100, discountPct)));
    const label = bucketLabelForPct(cleanPct);
    const existing = bucketMap.get(label);
    if (existing) {
      existing.ticketsSold += tickets;
      existing.revenue = round2(existing.revenue + revenue);
    } else {
      bucketMap.set(label, {
        label,
        discountPct: cleanPct,
        ticketsSold: tickets,
        revenue: round2(revenue),
      });
    }
  };

  const tierAnalytics: EventTierAnalytics[] = rawTiers.map((tier) => {
    const tierPromos = promosByTierId.get(String(tier.id)) ?? [];
    let fullPriceSold = 0;
    let discountedSold = 0;
    let compSold = 0;
    let estimatedRevenue = 0;

    if (tier.price <= 0) {
      compSold = tier.sold;
      addToBucket(100, tier.sold, 0);
    } else {
      let remainingSold = tier.sold;
      const orderedPromos = [...tierPromos].sort((a, b) => b.usedCount - a.usedCount);
      for (const promo of orderedPromos) {
        if (remainingSold <= 0) break;
        const applied = Math.min(remainingSold, promo.usedCount);
        if (applied <= 0) continue;
        remainingSold -= applied;
        if (promo.discountPct >= 100 || promo.unitEffectivePrice <= 0) {
          compSold += applied;
          addToBucket(100, applied, 0);
        } else if (promo.discountPct > 0) {
          discountedSold += applied;
          const rev = round2(applied * promo.unitEffectivePrice);
          estimatedRevenue = round2(estimatedRevenue + rev);
          addToBucket(promo.discountPct, applied, rev);
        } else {
          fullPriceSold += applied;
          const rev = round2(applied * tier.price);
          estimatedRevenue = round2(estimatedRevenue + rev);
          addToBucket(0, applied, rev);
        }
      }
      if (remainingSold > 0) {
        fullPriceSold += remainingSold;
        const rev = round2(remainingSold * tier.price);
        estimatedRevenue = round2(estimatedRevenue + rev);
        addToBucket(0, remainingSold, rev);
      }
    }

    const fillRatePct =
      tier.capacity !== null && tier.capacity > 0
        ? round1((tier.sold / tier.capacity) * 100)
        : null;

    return {
      id: tier.id,
      title: tier.title,
      price: round2(tier.price),
      capacity: tier.capacity,
      available: tier.available,
      sold: tier.sold,
      fillRatePct,
      visible: tier.visible,
      accessCodeRequired: tier.accessCodeRequired,
      ...(tier.audienceType !== undefined ? { audienceType: tier.audienceType } : {}),
      ...(tier.saleStartDate !== undefined ? { saleStartDate: tier.saleStartDate } : {}),
      ...(tier.saleEndDate !== undefined ? { saleEndDate: tier.saleEndDate } : {}),
      fullPriceSold,
      discountedSold,
      compSold,
      estimatedRevenue: round2(estimatedRevenue),
      avgEffectivePrice: tier.sold > 0 ? round2(estimatedRevenue / tier.sold) : round2(tier.price),
      status: computeTierStatus(tier.capacity, tier.available, tier.sold, fillRatePct),
      promoCodes: tierPromos,
    };
  });

  // Fallback synthetic free summary if event had registrations but zero tier objects
  const tierSoldSum = tierAnalytics.reduce((sum, t) => sum + t.sold, 0);
  const activeSold =
    tierAnalytics.length > 0
      ? Math.max(tierSoldSum, tierSoldSum === 0 && effectiveRegCount ? effectiveRegCount : 0)
      : (effectiveRegCount ?? 0);

  if (tierAnalytics.length === 0 && activeSold > 0) {
    addToBucket(100, activeSold, 0);
  }

  const paidTicketsSold =
    tierAnalytics.length > 0
      ? tierAnalytics.reduce((sum, t) => sum + t.fullPriceSold + t.discountedSold, 0)
      : 0;
  const freeOrCompTicketsSold = Math.max(0, activeSold - paidTicketsSold);

  const tierRevenueTotal = round2(
    tierAnalytics.reduce((sum, t) => sum + t.estimatedRevenue, 0),
  );
  const totalRevenue =
    tierRevenueTotal > 0
      ? tierRevenueTotal
      : (organizerData?.orders?.grossOrderRevenue ?? 0);

  const avgTicketPriceOverall =
    activeSold > 0 ? round2(totalRevenue / activeSold) : 0;
  const avgPaidTicketPrice =
    paidTicketsSold > 0 ? round2(totalRevenue / paidTicketsSold) : 0;

  const finiteCapacities = tierAnalytics
    .map((t) => t.capacity)
    .filter((c): c is number => c !== null && c >= 0);
  const allocatedTierCapacity =
    finiteCapacities.length > 0
      ? finiteCapacities.reduce((sum, c) => sum + c, 0)
      : null;
  const unallocatedBuffer =
    totalCapacity !== null && allocatedTierCapacity !== null
      ? totalCapacity - allocatedTierCapacity
      : null;

  const promoRedemptionsUsed = allPromoMetrics.reduce((sum, p) => sum + p.usedCount, 0);
  const finitePromoLimits = allPromoMetrics
    .map((p) => p.limitCount)
    .filter((l): l is number => l !== null && l >= 0);
  const promoRedemptionsLimit =
    finitePromoLimits.length > 0
      ? finitePromoLimits.reduce((sum, l) => sum + l, 0)
      : null;
  const promoUtilizationPct =
    promoRedemptionsLimit !== null && promoRedemptionsLimit > 0
      ? round1((promoRedemptionsUsed / promoRedemptionsLimit) * 100)
      : null;

  const discountBuckets: EventDiscountBucket[] = Array.from(bucketMap.values())
    .sort((a, b) => a.discountPct - b.discountPct)
    .map((b) => ({
      label: b.label,
      discountPct: b.discountPct,
      ticketsSold: b.ticketsSold,
      revenue: b.revenue,
      shareOfRevenuePct: totalRevenue > 0 ? round1((b.revenue / totalRevenue) * 100) : 0,
      shareOfTicketsPct: activeSold > 0 ? round1((b.ticketsSold / activeSold) * 100) : 0,
    }));

  const ticketing: EventTicketingAnalytics = {
    source,
    currency,
    includesHiddenTiers,
    totalCapacity,
    allocatedTierCapacity,
    unallocatedBuffer,
    activeSold,
    paidTicketsSold,
    freeOrCompTicketsSold,
    totalRevenue,
    avgTicketPriceOverall,
    avgPaidTicketPrice,
    promoRedemptionsUsed,
    promoRedemptionsLimit,
    promoUtilizationPct,
    tiers: tierAnalytics,
    discountBuckets,
    promoCodes: allPromoMetrics,
    orders: organizerData?.orders ?? null,
  };

  // Free community events do not need revenue/ticket forecasting, What-If curves, or sales playbooks.
  if (!isPaidEventAnalytics(ticketing)) {
    return { ticketing, forecast: undefined };
  }

  // --- Velocity & Forecasting ---
  const asOfMs = parseIsoDayUtcMs(generatedAt) ?? Date.now();
  const asOfDate = formatUtcDay(asOfMs);
  const eventMs = parseIsoDayUtcMs(ev.startDate);
  const eventDate = eventMs !== null ? formatUtcDay(eventMs) : null;
  const daysRemaining =
    eventMs !== null ? Math.max(0, Math.round((eventMs - asOfMs) / MS_PER_DAY)) : null;

  const orgDates = organizerData?.attendees?.registrationDates ?? [];
  const mcpDates = mcpAttendance?.registrationDates ?? [];

  let velocitySource: EventForecastAnalytics['velocitySource'] = 'unavailable';
  let dailyHistory: EventDailyVelocityPoint[] = [];

  if (orgDates.length > 0) {
    velocitySource = 'organizer-session';
    dailyHistory = buildContinuousDailySeries(orgDates, asOfDate, eventDate);
  } else if (mcpDates.length > 0) {
    velocitySource = 'mcp-attendees';
    dailyHistory = buildContinuousDailySeries(mcpDates, asOfDate, eventDate);
  }

  let avgDailyRateAll: number | null = null;
  let avgDailyRate7d: number | null = null;
  let olsSlopePerDay: number | null = null;

  if (dailyHistory.length > 0) {
    const totalFromHistory = dailyHistory[dailyHistory.length - 1]!.cumulative;
    avgDailyRateAll = round2(totalFromHistory / dailyHistory.length);
    const tail7 = dailyHistory.slice(-7);
    const tail7Sum = tail7.reduce((sum, pt) => sum + pt.daily, 0);
    avgDailyRate7d = round2(tail7Sum / tail7.length);
    olsSlopePerDay = computeOlsSlope(dailyHistory.map((pt) => pt.daily));
  } else if (activeSold > 0) {
    // Estimate baseline pace from earliest saleStartDate if available
    const saleStartMsList = rawTiers
      .map((t) => parseIsoDayUtcMs(t.saleStartDate))
      .filter((ms): ms is number => ms !== null && ms <= asOfMs);
    if (saleStartMsList.length > 0) {
      const earliestSaleMs = Math.min(...saleStartMsList);
      const elapsedDays = Math.max(1, Math.round((asOfMs - earliestSaleMs) / MS_PER_DAY));
      avgDailyRateAll = round2(activeSold / elapsedDays);
      velocitySource = 'estimated';
    } else if (daysRemaining !== null && daysRemaining > 0) {
      avgDailyRateAll = round2(Math.max(0.5, activeSold / 30));
      velocitySource = 'estimated';
    }
  }

  const blendedRate =
    avgDailyRate7d !== null && avgDailyRateAll !== null
      ? round2(avgDailyRate7d * 0.65 + avgDailyRateAll * 0.35)
      : (avgDailyRate7d ?? avgDailyRateAll);

  const scenarios: EventForecastScenario[] = [];
  const tierProjections: EventTierProjection[] = [];
  const weeklyMilestones: EventWeeklyMilestone[] = [];
  const bottlenecks: string[] = [];

  for (const tier of tierAnalytics) {
    if (tier.status === 'sold-out') {
      bottlenecks.push(`${tier.title} is SOLD OUT (${tier.sold}/${tier.capacity ?? tier.sold}).`);
    } else if (tier.status === 'near-capacity') {
      bottlenecks.push(
        `${tier.title} is at ${tier.fillRatePct}% capacity (${tier.available ?? '?'} left).`,
      );
    }
  }

  if (daysRemaining !== null && (blendedRate !== null || daysRemaining === 0)) {
    if (daysRemaining === 0) {
      const capPct =
        totalCapacity && totalCapacity > 0
          ? round1((activeSold / totalCapacity) * 100)
          : null;
      scenarios.push(
        {
          id: 'conservative',
          label: 'Conservative',
          projectedDailyRate: 0,
          projectedTickets: activeSold,
          projectedRevenue: totalRevenue,
          projectedCapacityPct: capPct,
          cappedByTierLimits: false,
          cappedByVenueCapacity: false,
        },
        {
          id: 'expected',
          label: 'Expected',
          projectedDailyRate: 0,
          projectedTickets: activeSold,
          projectedRevenue: totalRevenue,
          projectedCapacityPct: capPct,
          cappedByTierLimits: false,
          cappedByVenueCapacity: false,
        },
        {
          id: 'optimistic',
          label: 'Optimistic',
          projectedDailyRate: 0,
          projectedTickets: activeSold,
          projectedRevenue: totalRevenue,
          projectedCapacityPct: capPct,
          cappedByTierLimits: false,
          cappedByVenueCapacity: false,
        },
      );
    } else if (blendedRate !== null) {
      const momentumBoost =
        olsSlopePerDay !== null && olsSlopePerDay > 0
          ? Math.min(0.2, olsSlopePerDay * 0.04)
          : 0;
      const scenarioDefs: Array<{
        id: EventForecastScenario['id'];
        label: string;
        rate: number;
      }> = [
        {
          id: 'conservative',
          label: 'Conservative',
          rate: round2(Math.max(0.1, blendedRate * 0.75)),
        },
        {
          id: 'expected',
          label: 'Expected',
          rate: round2(Math.max(0.1, blendedRate * (1 + momentumBoost))),
        },
        {
          id: 'optimistic',
          label: 'Optimistic',
          rate: round2(Math.max(0.15, blendedRate * (1.35 + momentumBoost))),
        },
      ];

      let expectedPerTierAdded = new Map<string, number>();
      let expectedScenarioRate = scenarioDefs[1]!.rate;

      for (const sDef of scenarioDefs) {
        const proj = projectWithCaps({
          baseTiers: tierAnalytics,
          activeSold,
          baseRevenue: totalRevenue,
          totalCapacity,
          dailyRate: sDef.rate,
          daysRemaining,
          avgOverallPrice: avgTicketPriceOverall,
        });
        if (sDef.id === 'expected') {
          expectedPerTierAdded = proj.perTierAdded;
          expectedScenarioRate = sDef.rate;
        }
        scenarios.push({
          id: sDef.id,
          label: sDef.label,
          projectedDailyRate: sDef.rate,
          projectedTickets: proj.projectedTickets,
          projectedRevenue: proj.projectedRevenue,
          projectedCapacityPct:
            totalCapacity && totalCapacity > 0
              ? round1((proj.projectedTickets / totalCapacity) * 100)
              : null,
          cappedByTierLimits: proj.cappedByTierLimits,
          cappedByVenueCapacity: proj.cappedByVenueCapacity,
        });
      }

      for (const tier of tierAnalytics) {
        const added = expectedPerTierAdded.get(String(tier.id)) ?? 0;
        const projectedSold = tier.sold + added;
        const unitPrice = tier.sold > 0 ? tier.avgEffectivePrice : tier.price;
        const projectedRevenue = round2(tier.estimatedRevenue + added * unitPrice);
        const dailyShare =
          added > 0 && daysRemaining > 0
            ? added / daysRemaining
            : expectedScenarioRate / Math.max(1, tierAnalytics.length);
        const remainingTierSeats =
          tier.capacity !== null ? Math.max(0, tier.capacity - tier.sold) : null;
        const daysToSellOut =
          remainingTierSeats !== null && dailyShare > 0
            ? remainingTierSeats === 0
              ? 0
              : Math.ceil(remainingTierSeats / dailyShare)
            : null;
        const bottleneck =
          tier.status === 'sold-out' ||
          tier.status === 'near-capacity' ||
          (daysToSellOut !== null && daysToSellOut < daysRemaining);
        tierProjections.push({
          tierId: tier.id,
          title: tier.title,
          currentSold: tier.sold,
          capacity: tier.capacity,
          projectedSold,
          projectedRevenue,
          daysToSellOut,
          bottleneck,
        });
      }

      // Weekly milestones up to 16 checkpoints
      const totalWeeks = Math.min(16, Math.max(1, Math.ceil(daysRemaining / 7)));
      for (let w = 1; w <= totalWeeks; w += 1) {
        const elapsed = w === totalWeeks ? daysRemaining : Math.min(daysRemaining, w * 7);
        const date = formatUtcDay(asOfMs + elapsed * MS_PER_DAY);
        const daysOut = Math.max(0, daysRemaining - elapsed);

        const cProj = projectWithCaps({
          baseTiers: tierAnalytics,
          activeSold,
          baseRevenue: totalRevenue,
          totalCapacity,
          dailyRate: scenarioDefs[0]!.rate,
          daysRemaining: elapsed,
          avgOverallPrice: avgTicketPriceOverall,
        });
        const eProj = projectWithCaps({
          baseTiers: tierAnalytics,
          activeSold,
          baseRevenue: totalRevenue,
          totalCapacity,
          dailyRate: scenarioDefs[1]!.rate,
          daysRemaining: elapsed,
          avgOverallPrice: avgTicketPriceOverall,
        });
        const oProj = projectWithCaps({
          baseTiers: tierAnalytics,
          activeSold,
          baseRevenue: totalRevenue,
          totalCapacity,
          dailyRate: scenarioDefs[2]!.rate,
          daysRemaining: elapsed,
          avgOverallPrice: avgTicketPriceOverall,
        });

        weeklyMilestones.push({
          date,
          daysOut,
          conservativeTickets: cProj.projectedTickets,
          expectedTickets: eProj.projectedTickets,
          optimisticTickets: oProj.projectedTickets,
          expectedRevenue: eProj.projectedRevenue,
        });
      }
    }
  }

  // Dynamic Strategy Playbook
  const playbook: EventStrategyAction[] = [];

  const paidNearCap = tierAnalytics.filter(
    (t) =>
      t.price > 0 &&
      (t.status === 'sold-out' || t.status === 'near-capacity'),
  );
  if (paidNearCap.length > 0) {
    const topTier = paidNearCap.sort((a, b) => b.price - a.price)[0]!;
    if (unallocatedBuffer !== null && unallocatedBuffer > 0) {
      const potentialGain = round2(unallocatedBuffer * topTier.price);
      playbook.push({
        priority: 'critical',
        category: 'capacity',
        title: `Expand capped paid tier "${topTier.title}" using ${unallocatedBuffer} unallocated venue seats`,
        detail: `${topTier.title} is ${topTier.status === 'sold-out' ? 'sold out' : `at ${topTier.fillRatePct}% capacity`}, while ${unallocatedBuffer} venue seats remain unallocated (${allocatedTierCapacity}/${totalCapacity} allocated).`,
        impact: `Up to +${potentialGain.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`,
      });
    } else {
      playbook.push({
        priority: 'high',
        category: 'capacity',
        title: `Monitor capacity on "${topTier.title}"`,
        detail: `${topTier.title} is ${topTier.status === 'sold-out' ? 'sold out' : `at ${topTier.fillRatePct}% capacity`} (${topTier.sold}/${topTier.capacity ?? topTier.sold}). Consider reallocating unused seats from under-utilized tiers.`,
      });
    }
  } else if (unallocatedBuffer !== null && unallocatedBuffer > 20) {
    playbook.push({
      priority: 'medium',
      category: 'capacity',
      title: `Review ${unallocatedBuffer} unallocated venue seats`,
      detail: `Allocated tier capacities sum to ${allocatedTierCapacity}, leaving a ${unallocatedBuffer}-seat buffer relative to event capacity (${totalCapacity}).`,
    });
  }

  const unusedPromos = allPromoMetrics.filter(
    (p) => p.usedCount === 0 && (p.limitCount === null || p.limitCount >= 5),
  );
  if (unusedPromos.length > 0) {
    const sampleCodes = unusedPromos.slice(0, 5).map((p) => p.code).join(', ');
    const unusedSeats = unusedPromos.reduce((s, p) => s + (p.limitCount ?? 0), 0);
    playbook.push({
      priority: 'medium',
      category: 'promo',
      title: `Audit ${unusedPromos.length} dormant promo code${unusedPromos.length === 1 ? '' : 's'}`,
      detail: `Codes with 0 redemptions (${sampleCodes}${unusedPromos.length > 5 ? ', ...' : ''}) represent ${unusedSeats > 0 ? `${unusedSeats} reserved uses` : 'unused discounts'}. Re-send to partner communities or expire stale codes.`,
    });
  }

  if (organizerData?.orders && organizerData.orders.openAbandonedCount > 0) {
    playbook.push({
      priority: 'high',
      category: 'checkout',
      title: `Follow up on ${organizerData.orders.openAbandonedCount} abandoned checkout order${organizerData.orders.openAbandonedCount === 1 ? '' : 's'}`,
      detail: `Open orders in authorized_for_payment status represent ${organizerData.orders.openAbandonedValue.toFixed(2)} ${currency} in stalled checkout value.`,
      impact: `Up to +${organizerData.orders.openAbandonedValue.toFixed(2)} ${currency}`,
    });
  }

  if (
    daysRemaining !== null &&
    daysRemaining > 0 &&
    (snapshot.speakers.length === 0 || snapshot.agenda.length === 0)
  ) {
    const missing: string[] = [];
    if (snapshot.speakers.length === 0) missing.push('speakers');
    if (snapshot.agenda.length === 0) missing.push('agenda sessions');
    playbook.push({
      priority: 'medium',
      category: 'program',
      title: `Publish missing ${missing.join(' & ')} (${daysRemaining}d remaining)`,
      detail: `Publishing confirmed speakers and schedule details improves conversion rate for prospective attendees.`,
    });
  }

  if (source === 'public-visible-only') {
    playbook.push({
      priority: 'info',
      category: 'data',
      title: 'Enable MCP OAuth or Organizer Session for deeper analytics',
      detail:
        'Public GET API exposes visible ticket tiers only. Sign in via Community Assistant MCP for attendee registration velocity, or configure BEVY_SESSION_ID (server RAM) for hidden tiers, promo codes, and order totals.',
    });
  }

  const forecast: EventForecastAnalytics = {
    asOfDate,
    eventDate,
    daysRemaining,
    velocitySource,
    avgDailyRateAll,
    avgDailyRate7d,
    olsSlopePerDay,
    dailyHistory,
    scenarios,
    tierProjections,
    weeklyMilestones,
    bottlenecks,
    playbook,
  };

  return { ticketing, forecast };
}
