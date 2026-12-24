import {
  createBadgePill,
  createCopyIdButton,
  createEl,
  createKeyValueTable,
  createKpiCard,
  createSafeLink,
  createTable,
  fmtCurrency as fmtCurrencyBase,
  formatEventDate,
} from './dom.js';
import {
  createShareSummaryButton,
  formatReportShareSummary,
} from './share-summary.js';
import {
  buildForecastChartSvgNode,
  createProgressBarSvgNode,
  createSegmentedTierSvg,
} from './svg-charts.js';

let reportInstanceSeq = 0;
let activeContext = {
  lang: () => 'en',
  t: (k) => k,
  onOpenEvent: () => {},
  onStatus: () => {},
};

export function configureReportViews(ctx) {
  activeContext = { ...activeContext, ...ctx };
}

function fmtCurrency(amount, currency) {
  return fmtCurrencyBase(amount, currency, activeContext.lang());
}

function tr(key, vars) {
  return activeContext.t(key, vars);
}

function openEventInReports(ev, autoGenerate) {
  return activeContext.onOpenEvent(ev, autoGenerate);
}

function showStatus(msg) {
  return activeContext.onStatus(msg);
}

function createNestedReportTabs(tabsSpec) {
  reportInstanceSeq += 1;
  const seq = reportInstanceSeq;
  const container = createEl('div');
  const tablist = createEl('div', {
    className: 'report-tablist',
    attrs: { role: 'tablist', 'aria-label': 'Event Report Views' },
  });
  const panels = [];
  const buttons = [];

  const activate = (nextIdx, moveFocus = false) => {
    for (let i = 0; i < buttons.length; i += 1) {
      const selected = i === nextIdx;
      buttons[i].setAttribute('aria-selected', selected ? 'true' : 'false');
      buttons[i].setAttribute('tabindex', selected ? '0' : '-1');
      panels[i].hidden = !selected;
    }
    if (typeof buttons[nextIdx].scrollIntoView === 'function') {
      buttons[nextIdx].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (moveFocus) {
      buttons[nextIdx].focus();
    }
  };

  tabsSpec.forEach((spec, idx) => {
    const btnId = `report-subtab-${seq}-${spec.id}`;
    const panelId = `report-subpanel-${seq}-${spec.id}`;
    const btn = createEl('button', {
      className: 'report-tab-btn',
      text: spec.label,
      attrs: {
        type: 'button',
        role: 'tab',
        id: btnId,
        'aria-controls': panelId,
        'aria-selected': idx === 0 ? 'true' : 'false',
        tabindex: idx === 0 ? '0' : '-1',
      },
    });
    btn.addEventListener('click', () => activate(idx, false));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        activate((idx + 1) % buttons.length, true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        activate((idx - 1 + buttons.length) % buttons.length, true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        activate(0, true);
      } else if (e.key === 'End') {
        e.preventDefault();
        activate(buttons.length - 1, true);
      }
    });

    const panel = createEl('section', {
      className: 'report-tabpanel',
      attrs: {
        role: 'tabpanel',
        id: panelId,
        'aria-labelledby': btnId,
      },
    });
    if (idx !== 0) {
      panel.hidden = true;
    }
    for (const node of spec.nodes) {
      panel.appendChild(node);
    }

    buttons.push(btn);
    panels.push(panel);
    tablist.appendChild(btn);
  });

  container.appendChild(tablist);
  for (const p of panels) {
    container.appendChild(p);
  }
  return container;
}

function buildForecastTabNodes(report) {
  const nodes = [];
  const f = report.forecast;
  const t = report.ticketing;
  const currency = t?.currency || 'USD';

  if (!f) {
    nodes.push(createEl('p', { className: 'muted', text: 'Forecast analytics are unavailable for this event.' }));
    return nodes;
  }

  nodes.push(
    createEl('p', {
      className: 'help-text',
      text: `As of ${f.asOfDate} | Event Date: ${f.eventDate || 'N/A'} | Days Remaining: ${f.daysRemaining ?? 'N/A'} | Velocity Source: ${f.velocitySource} | All-time Rate: ${f.avgDailyRateAll ?? 'N/A'}/day | 7d Rate: ${f.avgDailyRate7d ?? 'N/A'}/day`,
    }),
  );

  // Interactive Chart + What-If Simulator
  const chartWrap = createEl('div', { className: 'svg-chart-wrap' });
  const chartMount = createEl('div');
  const legend = createEl('div', { className: 'chart-legend' });
  const legendDefs = [
    ['legend-swatch-history', 'Historical'],
    ['legend-swatch-expected', 'Expected'],
    ['legend-swatch-conservative', 'Conservative'],
    ['legend-swatch-optimistic', 'Optimistic'],
    ['legend-swatch-sim', 'What-If Simulator'],
    ['legend-swatch-cap', 'Capacity'],
  ];
  for (const [swatchCls, lbl] of legendDefs) {
    const item = createEl('span', { className: 'legend-item' });
    item.appendChild(createEl('span', { className: `legend-swatch ${swatchCls}` }));
    item.appendChild(createEl('span', { text: lbl }));
    legend.appendChild(item);
  }

  const activeSold = t ? t.activeSold : (report.attendance.registeredCount ?? 0);
  const baseRevenue = t ? t.totalRevenue : 0;
  const baseCap = t?.totalCapacity ?? report.attendance.capacity;
  const expectedScenario = f.scenarios.find((s) => s.id === 'expected');
  const baseRate = expectedScenario
    ? expectedScenario.projectedDailyRate
    : (f.avgDailyRate7d ?? f.avgDailyRateAll ?? 2);
  const isFreeOnlyEvent = Boolean(
    t &&
    t.totalRevenue === 0 &&
    Array.isArray(t.tiers) &&
    t.tiers.length > 0 &&
    t.tiers.every((tier) => Number(tier.price) === 0),
  );
  const hasRealAvgPrice = Boolean(t && t.avgTicketPriceOverall > 0);
  const isAssumedUnitPrice = !hasRealAvgPrice && !isFreeOnlyEvent;
  const baseUnitPrice = hasRealAvgPrice ? t.avgTicketPriceOverall : isFreeOnlyEvent ? 0 : 15;
  const daysRem = f.daysRemaining ?? 14;
  const stepsCount = Math.max(1, f.weeklyMilestones.length || Math.ceil(Math.max(7, daysRem) / 7));

  const simPanel = createEl('div', { className: 'simulator-panel' });
  const simHeader = createEl('div', { className: 'simulator-header' });
  simHeader.appendChild(createEl('h3', { text: 'Interactive What-If Simulator' }));
  const btnSimReset = createEl('button', {
    className: 'btn btn-secondary btn-small',
    text: 'Reset to Baseline',
    attrs: { type: 'button' },
  });
  simHeader.appendChild(btnSimReset);
  simPanel.appendChild(simHeader);
  simPanel.appendChild(
    createEl('p', {
      className: 'help-text',
      text: isAssumedUnitPrice
        ? 'Adjust capacity buffer, registration pace, final-week surge, or average price. Note: no paid ticket average is available, so revenue uses an assumed 15.00 baseline unit price.'
        : 'Adjust capacity buffer, registration pace, final-week surge, or average price to simulate ticket & revenue outcomes live.',
    }),
  );

  const controlsGrid = createEl('div', { className: 'simulator-controls' });
  const defaultExtra = t && t.unallocatedBuffer && t.unallocatedBuffer > 0 ? t.unallocatedBuffer : 0;
  const capSpan = Math.max(200, Math.ceil(((baseCap || activeSold || 100) * 0.5) / 10) * 10);
  const minCapAdj = baseCap && baseCap > 0 ? -Math.min(capSpan, Math.max(0, baseCap - activeSold)) : -50;
  const capStep = capSpan >= 500 ? 10 : 5;
  const clampedDefaultExtra = Math.max(minCapAdj, Math.min(capSpan, defaultExtra));
  const defaultRate = Number(baseRate.toFixed(1));
  const defaultSurge = 1.3;
  const defaultPricePct = 0;

  const createSlider = (id, label, min, max, step, initial, formatter) => {
    const row = createEl('div', { className: 'simulator-slider-row' });
    const head = createEl('div', { className: 'simulator-slider-head' });
    head.appendChild(createEl('label', { text: label, attrs: { for: id } }));
    const valSpan = createEl('span', { text: formatter(initial) });
    head.appendChild(valSpan);
    const input = createEl('input', {
      attrs: { id, type: 'range', min: String(min), max: String(max), step: String(step), value: String(initial) },
    });
    row.appendChild(head);
    row.appendChild(input);
    controlsGrid.appendChild(row);
    return { input, valSpan, formatter };
  };

  const sCap = createSlider('sim-extra-cap', 'Capacity Adjustment (seats)', minCapAdj, capSpan, capStep, clampedDefaultExtra, (v) => `${v >= 0 ? '+' : ''}${v}`);
  const sRate = createSlider('sim-daily-rate', 'Daily Registration Pace', 0, Math.max(30, Math.ceil((baseRate || 5) * 3)), 0.5, defaultRate, (v) => `${v}/day`);
  const sSurge = createSlider('sim-surge', 'Final-Week Surge Multiplier', 1, 3, 0.1, defaultSurge, (v) => `${Number(v).toFixed(1)}x`);
  const sPrice = createSlider('sim-price-pct', 'Avg Price Adjustment', -50, 50, 5, defaultPricePct, (v) => `${v >= 0 ? '+' : ''}${v}%`);
  simPanel.appendChild(controlsGrid);

  const simKpis = createEl('div', { className: 'simulator-kpis' });
  const simLiveReadout = createEl('p', {
    className: 'visually-hidden',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  simPanel.appendChild(simKpis);
  simPanel.appendChild(simLiveReadout);

  const updateSimulator = () => {
    const extraSeats = Number(sCap.input.value);
    const rate = Number(sRate.input.value);
    const surge = Number(sSurge.input.value);
    const pricePct = Number(sPrice.input.value);

    sCap.valSpan.textContent = sCap.formatter(extraSeats);
    sRate.valSpan.textContent = sRate.formatter(rate);
    sSurge.valSpan.textContent = sSurge.formatter(surge);
    sPrice.valSpan.textContent = sPrice.formatter(pricePct);

    const effCap = baseCap !== null && baseCap > 0 ? Math.max(activeSold, baseCap + extraSeats) : null;
    const effUnitPrice = Math.max(0, baseUnitPrice * (1 + pricePct / 100));

    const simPoints = [];
    for (let w = 1; w <= stepsCount; w += 1) {
      const elapsedDays = daysRem > 0 ? Math.min(daysRem, Math.round((daysRem * w) / stepsCount)) : w * 7;
      const normalDays = Math.max(0, elapsedDays - Math.min(7, elapsedDays));
      const surgeDays = elapsedDays - normalDays;
      const rawAdded = Math.round(normalDays * rate + surgeDays * rate * surge);
      let projTickets = activeSold + rawAdded;
      if (effCap !== null) {
        projTickets = Math.min(effCap, projTickets);
      }
      simPoints.push(projTickets);
    }

    const simFinalTickets = simPoints.length > 0 ? simPoints[simPoints.length - 1] : activeSold;
    const simAdded = Math.max(0, simFinalTickets - activeSold);
    const simRevenue = Math.round((baseRevenue + simAdded * effUnitPrice) * 100) / 100;
    const baselineRev = expectedScenario ? expectedScenario.projectedRevenue : baseRevenue;
    const revDelta = Math.round((simRevenue - baselineRev) * 100) / 100;
    const capPct = effCap && effCap > 0 ? `${Math.round((simFinalTickets / effCap) * 1000) / 10}%` : 'Unlimited';
    const unitPriceSub = isFreeOnlyEvent
      ? 'Free event (0.00 unit price)'
      : isAssumedUnitPrice
        ? `Unit price: ${fmtCurrency(effUnitPrice, currency)} (assumed baseline)`
        : `Unit price: ${fmtCurrency(effUnitPrice, currency)}`;

    const deltaCard = createKpiCard(
      tr('report.sim.delta'),
      `${revDelta >= 0 ? '+' : ''}${fmtCurrency(revDelta, currency)}`,
      revDelta >= 0 ? tr('report.sim.upside') : tr('report.sim.below'),
    );
    const deltaValEl = deltaCard.querySelector('.kpi-value');
    if (deltaValEl) {
      deltaValEl.classList.add(revDelta >= 0 ? 'sim-delta-pos' : 'sim-delta-neg');
    }

    simKpis.replaceChildren(
      createKpiCard(tr('report.sim.tickets'), String(simFinalTickets), `+${simAdded}`),
      createKpiCard(tr('report.sim.revenue'), fmtCurrency(simRevenue, currency), unitPriceSub),
      deltaCard,
      createKpiCard(tr('report.sim.capFill'), capPct, effCap ? `Target cap: ${effCap}` : 'No capacity limit'),
    );
    simLiveReadout.textContent = tr('report.sim.liveSummary', {
      tickets: simFinalTickets,
      revenue: fmtCurrency(simRevenue, currency),
      delta: `${revDelta >= 0 ? '+' : ''}${fmtCurrency(revDelta, currency)}`,
      fill: capPct,
    });

    chartMount.replaceChildren(buildForecastChartSvgNode(report, { extraSeats, simPoints }));
  };

  btnSimReset.addEventListener('click', () => {
    sCap.input.value = String(clampedDefaultExtra);
    sRate.input.value = String(defaultRate);
    sSurge.input.value = String(defaultSurge);
    sPrice.input.value = String(defaultPricePct);
    updateSimulator();
  });

  for (const ctrl of [sCap, sRate, sSurge, sPrice]) {
    ctrl.input.addEventListener('input', updateSimulator);
  }
  updateSimulator();

  chartWrap.appendChild(chartMount);
  chartWrap.appendChild(legend);
  nodes.push(chartWrap);
  nodes.push(simPanel);

  if (f.bottlenecks.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: 'Capacity Bottlenecks:' }));
    const ul = createEl('ul');
    for (const b of f.bottlenecks) {
      ul.appendChild(createEl('li', { text: b }));
    }
    warnBox.appendChild(ul);
    nodes.push(warnBox);
  }

  if (f.scenarios.length > 0) {
    nodes.push(createEl('h3', { text: 'Forecast Scenarios' }));
    nodes.push(
      createTable(
        ['Scenario', 'Daily Pace', 'Projected Tickets', 'Projected Revenue', 'Capacity %', 'Cap Constraints'],
        f.scenarios.map((s) => [
          s.label,
          `${s.projectedDailyRate}/day`,
          s.projectedTickets,
          fmtCurrency(s.projectedRevenue, currency),
          s.projectedCapacityPct !== null ? `${s.projectedCapacityPct}%` : 'N/A',
          [s.cappedByTierLimits ? 'Tier Cap' : '', s.cappedByVenueCapacity ? 'Venue Cap' : ''].filter(Boolean).join(', ') || 'None',
        ]),
      ),
    );
  }

  if (f.tierProjections.length > 0) {
    nodes.push(createEl('h3', { text: 'Tier-by-Tier Projections' }));
    nodes.push(
      createTable(
        ['Tier', 'Current Sold', 'Capacity', 'Projected Sold', 'Projected Revenue', 'Sell-Out ETA', 'Bottleneck'],
        f.tierProjections.map((tp) => [
          tp.title,
          tp.currentSold,
          tp.capacity ?? 'Unlimited',
          tp.projectedSold,
          fmtCurrency(tp.projectedRevenue, currency),
          tp.daysToSellOut !== null ? (tp.daysToSellOut === 0 ? 'Sold out' : `${tp.daysToSellOut}d`) : 'N/A',
          tp.bottleneck ? createBadgePill('Bottleneck', 'warn') : createBadgePill('OK', 'ok'),
        ]),
      ),
    );
  }

  if (f.weeklyMilestones.length > 0) {
    nodes.push(createEl('h3', { text: 'Weekly Trajectory Milestones' }));
    nodes.push(
      createTable(
        ['Date', 'Days Out', 'Conservative', 'Expected', 'Optimistic', 'Expected Revenue'],
        f.weeklyMilestones.map((m) => [
          m.date,
          `${m.daysOut}d`,
          m.conservativeTickets,
          m.expectedTickets,
          m.optimisticTickets,
          fmtCurrency(m.expectedRevenue, currency),
        ]),
      ),
    );
  }

  if (f.playbook.length > 0) {
    nodes.push(createEl('h3', { text: 'Action Strategy Playbook' }));
    const pbGrid = createEl('div', { className: 'playbook-grid' });
    for (const action of f.playbook) {
      const card = createEl('div', { className: `playbook-card priority-${action.priority}` });
      const headP = createEl('p');
      const badgeVar =
        action.priority === 'critical'
          ? 'err'
          : action.priority === 'high'
            ? 'warn'
            : action.priority === 'medium'
              ? 'info'
              : 'ok';
      headP.appendChild(createBadgePill(action.priority.toUpperCase(), badgeVar));
      headP.appendChild(createEl('strong', { text: ` ${action.title}` }));
      card.appendChild(headP);
      card.appendChild(createEl('p', { className: 'help-text', text: action.detail }));
      if (action.impact) {
        card.appendChild(createEl('p', { className: 'playbook-impact', text: `Impact: ${action.impact}` }));
      }
      pbGrid.appendChild(card);
    }
    nodes.push(pbGrid);
  }

  return nodes;
}

function buildRevenueTabNodes(report) {
  const nodes = [];
  const t = report.ticketing;
  if (!t) {
    nodes.push(createEl('p', { className: 'muted', text: 'Ticketing and revenue breakdown are unavailable for this event.' }));
    return nodes;
  }

  if (t.discountBuckets.length > 0) {
    nodes.push(createEl('h3', { text: 'Revenue & Tickets by Discount Rate' }));
    nodes.push(
      createTable(
        ['Discount Rate', 'Tickets Sold', 'Ticket Share', 'Revenue', 'Revenue Share', 'Visual Bar'],
        t.discountBuckets.map((b) => [
          b.label,
          b.ticketsSold,
          `${b.shareOfTicketsPct}%`,
          fmtCurrency(b.revenue, t.currency),
          `${b.shareOfRevenuePct}%`,
          createProgressBarSvgNode(b.shareOfRevenuePct || b.shareOfTicketsPct, 'svg-fill-info', `${b.label}`),
        ]),
      ),
    );
  }

  if (t.tiers.length > 0) {
    nodes.push(createEl('h3', { text: 'Revenue & Capacity by Ticket Tier' }));
    nodes.push(
      createTable(
        ['Tier', 'Price', 'Sold / Capacity', 'Fill Rate', 'Fill Bar', 'Est. Revenue', 'Avg Effective Price'],
        t.tiers.map((tier) => {
          const fillClass =
            tier.status === 'sold-out' ? 'svg-fill-err' : tier.status === 'near-capacity' ? 'svg-fill-warn' : 'svg-fill-ok';
          return [
            tier.title,
            fmtCurrency(tier.price, t.currency),
            `${tier.sold} / ${tier.capacity ?? '∞'}`,
            tier.fillRatePct !== null ? `${tier.fillRatePct}%` : 'Unlimited',
            tier.fillRatePct !== null
              ? createProgressBarSvgNode(tier.fillRatePct, fillClass, `${tier.title} ${tier.fillRatePct}%`)
              : 'Unlimited',
            fmtCurrency(tier.estimatedRevenue, t.currency),
            fmtCurrency(tier.avgEffectivePrice, t.currency),
          ];
        }),
      ),
    );
  }

  if (t.orders) {
    nodes.push(createEl('h3', { text: 'Order & Checkout Conversion' }));
    const ordGrid = createEl('div', { className: 'kpi-grid' });
    ordGrid.appendChild(createKpiCard('Paid Orders', String(t.orders.paidOrderCount), fmtCurrency(t.orders.grossOrderRevenue, t.currency)));
    ordGrid.appendChild(createKpiCard('Open / Abandoned Checkouts', String(t.orders.openAbandonedCount), `${fmtCurrency(t.orders.openAbandonedValue, t.currency)} potential recovery`));
    nodes.push(ordGrid);
  }

  return nodes;
}

function buildTiersAndPromosTabNodes(report) {
  const nodes = [];
  const t = report.ticketing;
  if (!t) {
    nodes.push(createEl('p', { className: 'muted', text: 'Ticket tier and promo code metrics are unavailable.' }));
    return nodes;
  }

  if (t.tiers.length > 0) {
    nodes.push(createEl('h3', { text: 'All Ticket Tiers' }));
    nodes.push(
      createTable(
        ['Tier', 'Visibility', 'Price', 'Sold / Cap', 'Mix (Full/Disc/Comp)', 'Est. Revenue', 'Status'],
        t.tiers.map((tier) => {
          const statusVariant =
            tier.status === 'sold-out' ? 'err' : tier.status === 'near-capacity' ? 'warn' : tier.status === 'healthy' ? 'ok' : 'neutral';
          return [
            tier.title,
            tier.visible ? createBadgePill('Public', 'ok') : createBadgePill('Hidden', 'warn'),
            fmtCurrency(tier.price, t.currency),
            `${tier.sold} / ${tier.capacity ?? '∞'}`,
            `${tier.fullPriceSold} / ${tier.discountedSold} / ${tier.compSold}`,
            fmtCurrency(tier.estimatedRevenue, t.currency),
            createBadgePill(tier.status, statusVariant),
          ];
        }),
      ),
    );

    nodes.push(createEl('h3', { text: 'Per-Tier Composition Drilldown' }));
    const tierGrid = createEl('div', { className: 'tier-cards-grid' });
    for (const tier of t.tiers) {
      const card = createEl('div', { className: 'tier-card' });
      const head = createEl('div', { className: 'tier-card-head' });
      head.appendChild(createEl('strong', { text: tier.title }));
      head.appendChild(createBadgePill(tier.visible ? 'Public' : 'Hidden', tier.visible ? 'ok' : 'warn'));
      card.appendChild(head);
      card.appendChild(
        createEl('p', {
          className: 'help-text',
          text: `${tier.sold} / ${tier.capacity ?? 'Unlimited'} sold | Revenue: ${fmtCurrency(tier.estimatedRevenue, t.currency)}`,
        }),
      );
      card.appendChild(createSegmentedTierSvg(tier));
      card.appendChild(
        createEl('p', {
          className: 'kpi-sub',
          text: `Full: ${tier.fullPriceSold} | Discounted: ${tier.discountedSold} | Comp: ${tier.compSold}`,
        }),
      );
      tierGrid.appendChild(card);
    }
    nodes.push(tierGrid);
  }

  nodes.push(createEl('h3', { text: `Promo Codes (${t.promoCodes.length})` }));
  if (t.promoCodes.length === 0) {
    nodes.push(
      createEl('p', {
        className: 'muted',
        text: t.includesHiddenTiers
          ? 'No promo codes configured for this event.'
          : 'Promo codes require Organizer Session (BEVY_SESSION_ID) access.',
      }),
    );
  } else {
    const filterRow = createEl('div', { className: 'filter-row' });
    filterRow.appendChild(createEl('label', { text: 'Filter promo codes:', attrs: { for: 'report-promo-filter' } }));
    const filterInput = createEl('input', {
      attrs: { id: 'report-promo-filter', type: 'search', placeholder: 'Filter by code or tier...' },
    });
    const promoCountLabel = createEl('span', { className: 'promo-count-label' });
    filterRow.appendChild(filterInput);
    filterRow.appendChild(promoCountLabel);
    nodes.push(filterRow);

    const promoTableMount = createEl('div');
    const renderPromoTable = (query) => {
      const q = (query || '').trim().toLowerCase();
      const filtered = q
        ? t.promoCodes.filter(
            (p) =>
              p.code.toLowerCase().includes(q) ||
              (p.ticketTitle || '').toLowerCase().includes(q) ||
              (p.title || '').toLowerCase().includes(q),
          )
        : t.promoCodes;
      promoCountLabel.textContent = `Showing ${filtered.length} of ${t.promoCodes.length} promo codes`;
      if (filtered.length === 0) {
        promoTableMount.replaceChildren(createEl('p', { className: 'muted', text: 'No matching promo codes.' }));
        return;
      }
      promoTableMount.replaceChildren(
        createTable(
          ['Code', 'Linked Tier', 'Discount', 'Used / Limit', 'Utilization', 'Eff. Price', 'Est. Revenue'],
          filtered.map((p) => [
            createEl('code', { text: p.code }),
            p.ticketTitle || 'N/A',
            `${p.discountPct}%`,
            `${p.usedCount} / ${p.limitCount ?? '∞'}`,
            p.utilizationPct !== null ? `${p.utilizationPct}%` : 'N/A',
            fmtCurrency(p.unitEffectivePrice, t.currency),
            fmtCurrency(p.estimatedRevenue, t.currency),
          ]),
          'Promo codes table',
        ),
      );
    };
    filterInput.addEventListener('input', () => renderPromoTable(filterInput.value));
    renderPromoTable('');
    nodes.push(promoTableMount);
  }

  return nodes;
}

function buildProgramAndDetailsTabNodes(report, rawJsonText) {
  const nodes = [];

  nodes.push(createEl('h3', { text: 'Event & Chapter Metadata' }));
  nodes.push(
    createKeyValueTable([
      ['Event', `${report.event.title} (${report.event.id})`],
      ['Status / Format', `${report.event.status || 'N/A'} | ${report.event.format}`],
      ['Start Date', report.event.startDate || 'N/A'],
      ['End Date', report.event.endDate || 'N/A'],
      ['Duration', report.event.durationMinutes !== null ? `${report.event.durationMinutes} min` : 'N/A'],
      ['Timezone', report.event.timezone || 'N/A'],
      ['Venue / Location', [report.event.venueName, report.event.location].filter(Boolean).join(' — ') || 'N/A'],
      ['Chapter', report.chapter.title || report.chapter.id || 'N/A'],
      ['Event URL', createSafeLink(report.event.url)],
      ['Chapter URL', createSafeLink(report.chapter.url)],
      ['Sources Used', report.metadata.sourcesUsed.join(', ')],
      ['Attendance Source', report.attendance.source],
    ]),
  );

  if (report.summary.highlights.length > 0) {
    nodes.push(createEl('h3', { text: 'Highlights' }));
    const ul = createEl('ul');
    for (const h of report.summary.highlights) {
      ul.appendChild(createEl('li', { text: h }));
    }
    nodes.push(ul);
  }

  if (report.speakers.items.length > 0) {
    nodes.push(createEl('h3', { text: `Speakers (${report.speakers.totalCount})` }));
    nodes.push(
      createTable(
        ['Name', 'Title', 'Company', 'Role'],
        report.speakers.items.map((s) => [s.name, s.title, s.company, s.role]),
      ),
    );
  }

  if (report.agenda.items.length > 0) {
    nodes.push(createEl('h3', { text: `Agenda (${report.agenda.totalSessions} sessions)` }));
    nodes.push(
      createTable(
        ['Session', 'Start', 'End', 'Duration (min)', 'Stage', 'Speakers'],
        report.agenda.items.map((a) => [
          a.title,
          a.startTime,
          a.endTime,
          a.durationMinutes,
          a.stage,
          Array.isArray(a.speakers) ? a.speakers.join(', ') : '',
        ]),
      ),
    );
  }

  if (report.cohosting.cohostedChapters.length > 0) {
    nodes.push(createEl('h3', { text: `Co-hosting Chapters (${report.cohosting.cohostCount})` }));
    nodes.push(
      createTable(
        ['Co-host ID', 'Chapter ID', 'Chapter Title', 'Registrations'],
        report.cohosting.cohostedChapters.map((c) => [c.id, c.chapterId, c.chapterTitle || c.chapterSlug, c.registrationCount]),
      ),
    );
  }

  if (Array.isArray(report.partners) && report.partners.length > 0) {
    nodes.push(createEl('h3', { text: `Partners & Sponsors (${report.partners.length})` }));
    nodes.push(
      createTable(
        ['Name', 'Tier', 'URL'],
        report.partners.map((p) => [p.name, p.tier, p.url ? createSafeLink(p.url, p.url) : 'N/A']),
      ),
    );
  }

  if (report.engagement.transcriptSummary || report.engagement.moderationPendingCount !== null) {
    nodes.push(createEl('h3', { text: 'Engagement & Transcript' }));
    nodes.push(
      createEl('p', {
        text: `Moderation pending: ${report.engagement.moderationPendingCount ?? 'N/A'} | Transcript available: ${report.engagement.transcriptAvailable ? 'Yes' : 'No'}`,
      }),
    );
    if (report.engagement.transcriptSummary) {
      nodes.push(createEl('p', { text: report.engagement.transcriptSummary }));
    }
    if (report.engagement.keyTakeaways.length > 0) {
      const ul = createEl('ul');
      for (const kt of report.engagement.keyTakeaways) {
        ul.appendChild(createEl('li', { text: kt }));
      }
      nodes.push(ul);
    }
  }

  if (Array.isArray(report.analyticsDashboards) && report.analyticsDashboards.length > 0) {
    nodes.push(createEl('h3', { text: 'Community Assistant Analytics Dashboards' }));
    nodes.push(
      createTable(
        ['ID', 'Title', 'Summary'],
        report.analyticsDashboards.map((d) => [d.id, d.title, d.summary]),
      ),
    );
  }

  if (report.metadata.warnings.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: 'Warnings:' }));
    const ul = createEl('ul');
    for (const w of report.metadata.warnings) {
      ul.appendChild(createEl('li', { text: w }));
    }
    warnBox.appendChild(ul);
    nodes.push(warnBox);
  }

  if (rawJsonText) {
    const details = createEl('details', { className: 'raw-json-details' });
    details.appendChild(createEl('summary', { text: 'Raw JSON Payload' }));
    details.appendChild(createEl('pre', { className: 'code-block', text: rawJsonText }));
    nodes.push(details);
  }

  return nodes;
}

export function isPaidEventReport(report) {
  const t = report && report.ticketing;
  if (!t) return false;
  return Boolean(
    t.totalRevenue > 0 ||
      t.paidTicketsSold > 0 ||
      (Array.isArray(t.tiers) && t.tiers.some((tier) => tier.price > 0)) ||
      (t.orders && (t.orders.grossOrderRevenue > 0 || t.orders.openAbandonedValue > 0)),
  );
}

function buildCommunityReadinessChecks(report) {
  return [
    {
      label: 'Venue or virtual link',
      ready: Boolean(
        report.event.venueName ||
          report.event.location ||
          report.event.format === 'virtual' ||
          report.event.format === 'hybrid',
      ),
      detail:
        report.event.format === 'virtual'
          ? 'Virtual format set'
          : [report.event.venueName, report.event.location].filter(Boolean).join(' — ') || 'Add venue or mark virtual',
    },
    {
      label: 'Confirmed speakers',
      ready: report.speakers.totalCount > 0,
      detail:
        report.speakers.totalCount > 0
          ? `${report.speakers.totalCount} speaker(s) (${report.speakers.withBioCount} with bio)`
          : 'No speakers published yet',
    },
    {
      label: 'Event agenda',
      ready: report.agenda.totalSessions > 0,
      detail:
        report.agenda.totalSessions > 0
          ? `${report.agenda.totalSessions} session(s), ${report.agenda.totalScheduledMinutes ?? 0} min scheduled`
          : 'No agenda sessions published yet',
    },
    {
      label: 'Co-hosting chapters',
      ready: report.cohosting.cohostCount > 0,
      detail:
        report.cohosting.cohostCount > 0
          ? `${report.cohosting.cohostCount} co-host chapter(s)`
          : report.cohosting.allowsCohosting
            ? 'Co-hosting enabled; no partners added yet'
            : 'Single-chapter event',
    },
    {
      label: 'Actual attendance / check-in',
      ready: report.attendance.checkedInCount !== null,
      detail:
        report.attendance.checkedInCount !== null
          ? `${report.attendance.checkedInCount} checked in (${report.attendance.checkInRatePct ?? 0}%)`
          : 'Check "Include MCP metrics" after signing in for check-in data',
    },
    {
      label: 'Transcript / recap',
      ready: Boolean(report.engagement.transcriptAvailable || report.engagement.transcriptSummary),
      detail: report.engagement.transcriptSummary
        ? 'Transcript summary available'
        : report.engagement.transcriptAvailable
          ? 'Transcript listed (not summarized yet)'
          : 'No transcript captured',
    },
  ];
}

function buildFreeAttendanceTabNodes(report) {
  const nodes = [];
  const t = report.ticketing;
  const att = report.attendance;

  nodes.push(createEl('h3', { text: 'Attendance & Capacity Breakdown' }));
  const barGrid = createEl('div', { className: 'kpi-grid' });
  if (att.capacityUtilizationPct !== null) {
    const capCard = createEl('div', { className: 'kpi-card' });
    capCard.appendChild(createEl('p', { className: 'kpi-label', text: 'Capacity Fill' }));
    capCard.appendChild(createEl('p', { className: 'kpi-value', text: `${att.capacityUtilizationPct}%` }));
    capCard.appendChild(createProgressBarSvgNode(att.capacityUtilizationPct, att.capacityUtilizationPct >= 85 ? 'warn' : 'ok'));
    capCard.appendChild(createEl('p', { className: 'kpi-sub', text: `${att.registeredCount ?? 0} / ${att.capacity} seats` }));
    barGrid.appendChild(capCard);
  }
  if (att.checkInRatePct !== null) {
    const ciCard = createEl('div', { className: 'kpi-card' });
    ciCard.appendChild(createEl('p', { className: 'kpi-label', text: 'Check-In Rate' }));
    ciCard.appendChild(createEl('p', { className: 'kpi-value', text: `${att.checkInRatePct}%` }));
    ciCard.appendChild(createProgressBarSvgNode(att.checkInRatePct, att.checkInRatePct >= 60 ? 'ok' : 'info'));
    ciCard.appendChild(createEl('p', { className: 'kpi-sub', text: `${att.checkedInCount ?? 0} checked in, ${att.noShowCount ?? 0} no-show(s)` }));
    barGrid.appendChild(ciCard);
  }
  if (barGrid.childNodes.length > 0) {
    nodes.push(barGrid);
  }

  nodes.push(
    createKeyValueTable([
      ['Registered', att.registeredCount ?? 'N/A'],
      ['Capacity', att.capacity ?? 'Unlimited / Not set'],
      ['Checked In', att.checkedInCount ?? 'N/A (enable MCP for check-in data)'],
      ['No-Shows', att.noShowCount ?? 'N/A'],
      ['Attendance Source', att.source],
      ['Co-host Registrations', report.cohosting.totalCohostRegistrations ?? 'N/A'],
    ]),
  );

  if (t && Array.isArray(t.tiers) && t.tiers.length > 0) {
    nodes.push(createEl('h3', { text: `RSVP / Registration Tiers (${t.tiers.length})` }));
    nodes.push(
      createTable(
        ['Tier', 'Visibility', 'Registered', 'Capacity', 'Fill %', 'Status'],
        t.tiers.map((tier) => [
          tier.title,
          createBadgePill(tier.visible ? 'Public' : 'Hidden', tier.visible ? 'ok' : 'neutral'),
          tier.sold,
          tier.capacity ?? 'Unlimited',
          tier.fillRatePct !== null ? `${tier.fillRatePct}%` : 'N/A',
          createBadgePill(tier.status, tier.status === 'sold-out' ? 'err' : tier.status === 'near-capacity' ? 'warn' : 'info'),
        ]),
        'Free event RSVP tiers table',
      ),
    );
  }

  if (report.cohosting.cohostedChapters.length > 0) {
    nodes.push(createEl('h3', { text: `Reach by Co-hosting Chapter (${report.cohosting.cohostCount})` }));
    nodes.push(
      createTable(
        ['Chapter ID', 'Chapter Title', 'Registrations'],
        report.cohosting.cohostedChapters.map((c) => [c.chapterId, c.chapterTitle || c.chapterSlug, c.registrationCount ?? 'N/A']),
        'Co-hosting chapter reach table',
      ),
    );
  }

  return nodes;
}

function buildFreeReadinessTabNodes(report) {
  const nodes = [];
  const checks = buildCommunityReadinessChecks(report);
  const readyCount = checks.filter((c) => c.ready).length;

  nodes.push(createEl('h3', { text: `Community Readiness Checklist (${readyCount}/${checks.length} ready)` }));
  nodes.push(
    createTable(
      ['Check', 'Status', 'Details'],
      checks.map((c) => [
        c.label,
        createBadgePill(c.ready ? 'Ready' : 'Missing', c.ready ? 'ok' : 'warn'),
        c.detail,
      ]),
      'Community event readiness checklist',
    ),
  );

  if (report.summary.highlights.length > 0) {
    nodes.push(createEl('h3', { text: 'Highlights' }));
    const ul = createEl('ul');
    for (const h of report.summary.highlights) {
      ul.appendChild(createEl('li', { text: h }));
    }
    nodes.push(ul);
  }

  if (report.speakers.items.length > 0) {
    nodes.push(createEl('h3', { text: `Speakers (${report.speakers.totalCount})` }));
    nodes.push(
      createTable(
        ['Name', 'Title', 'Company', 'Role'],
        report.speakers.items.map((s) => [s.name, s.title, s.company, s.role]),
      ),
    );
  }

  if (report.agenda.items.length > 0) {
    nodes.push(createEl('h3', { text: `Agenda (${report.agenda.totalSessions} sessions)` }));
    nodes.push(
      createTable(
        ['Session', 'Start', 'End', 'Duration (min)', 'Stage', 'Speakers'],
        report.agenda.items.map((a) => [
          a.title,
          a.startTime,
          a.endTime,
          a.durationMinutes,
          a.stage,
          Array.isArray(a.speakers) ? a.speakers.join(', ') : '',
        ]),
      ),
    );
  }

  if (report.engagement.transcriptSummary || report.engagement.moderationPendingCount !== null) {
    nodes.push(createEl('h3', { text: 'Engagement & Transcript' }));
    nodes.push(
      createEl('p', {
        text: `Moderation pending: ${report.engagement.moderationPendingCount ?? 'N/A'} | Transcript available: ${report.engagement.transcriptAvailable ? 'Yes' : 'No'}`,
      }),
    );
    if (report.engagement.transcriptSummary) {
      nodes.push(createEl('p', { text: report.engagement.transcriptSummary }));
    }
    if (report.engagement.keyTakeaways.length > 0) {
      const ul = createEl('ul');
      for (const kt of report.engagement.keyTakeaways) {
        ul.appendChild(createEl('li', { text: kt }));
      }
      nodes.push(ul);
    }
  }

  return nodes;
}

export function renderJsonEventReport(report, rawJsonText) {
  const nodes = [];
  const t = report.ticketing;
  const f = report.forecast;
  const isPaid = isPaidEventReport(report);

  const headerBar = createEl('div', { className: 'report-header-bar' });
  headerBar.appendChild(createEl('h3', { text: `${report.event.title || 'Event'} (ID ${report.event.id})` }));
  const badges = createEl('div', { className: 'report-badges' });
  badges.appendChild(
    createBadgePill(tr(isPaid ? 'report.badge.paid' : 'report.badge.free'), isPaid ? 'info' : 'ok'),
  );
  if (report.event && report.event.id) {
    badges.appendChild(
      createCopyIdButton(report.event.id, {
        label: tr('ui.copyId'),
        onCopied: (id) => showStatus(tr('ui.copiedId', { id })),
        onError: () => showStatus(tr('ui.clipboardFailed')),
      }),
    );
  }
  badges.appendChild(
    createShareSummaryButton(() => formatReportShareSummary(report), {
      label: tr('ui.shareSummary'),
      onCopied: () => showStatus(tr('ui.copiedSummary')),
      onError: () => showStatus(tr('ui.clipboardFailed')),
    }),
  );
  for (const src of report.metadata.sourcesUsed) {
    badges.appendChild(
      createBadgePill(
        src,
        src === 'organizer-session-api' ? 'ok' : src === 'community-assistant-mcp' ? 'info' : 'neutral',
      ),
    );
  }
  if (isPaid && t) {
    badges.appendChild(
      createBadgePill(
        t.includesHiddenTiers ? 'All Tiers (incl. Hidden)' : 'Visible Public Tiers Only',
        t.includesHiddenTiers ? 'ok' : 'warn',
      ),
    );
  }
  headerBar.appendChild(badges);
  nodes.push(headerBar);

  // Executive KPI Strip
  const grid = createEl('div', { className: 'kpi-grid' });
  if (isPaid && t) {
    const expected = f?.scenarios?.find((s) => s.id === 'expected');
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.revenue'),
        fmtCurrency(t.totalRevenue, t.currency),
        `${t.paidTicketsSold} paid / ${t.freeOrCompTicketsSold} free/comp`,
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.forecastTickets'),
        expected ? `${expected.projectedTickets}` : String(t.activeSold),
        expected ? fmtCurrency(expected.projectedRevenue, t.currency) : (f?.eventDate || 'Schedule pending'),
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.activeSold'),
        `${t.activeSold}${t.totalCapacity !== null ? ` / ${t.totalCapacity}` : ''}`,
        t.unallocatedBuffer !== null ? `${t.unallocatedBuffer} buffer` : 'No venue cap limit',
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.avgPaidPrice'),
        fmtCurrency(t.avgPaidTicketPrice, t.currency),
        `${fmtCurrency(t.avgTicketPriceOverall, t.currency)}`,
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.promoRedemptions'),
        `${t.promoRedemptionsUsed}${t.promoRedemptionsLimit !== null ? ` / ${t.promoRedemptionsLimit}` : ''}`,
        t.promoUtilizationPct !== null ? `${t.promoUtilizationPct}%` : `${t.promoCodes.length} promo(s)`,
      ),
    );
    if (t.orders) {
      grid.appendChild(
        createKpiCard(
          tr('report.kpi.abandoned'),
          String(t.orders.openAbandonedCount),
          fmtCurrency(t.orders.openAbandonedValue, t.currency),
        ),
      );
    } else {
      grid.appendChild(
        createKpiCard(
          tr('report.kpi.completeness'),
          `${report.summary.completenessScorePct}%`,
          `${report.speakers.totalCount} speakers, ${report.agenda.totalSessions} sessions`,
        ),
      );
    }
  } else {
    const att = report.attendance;
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.regCap'),
        `${att.registeredCount ?? 'N/A'}${att.capacity !== null ? ` / ${att.capacity}` : ''}`,
        att.capacityUtilizationPct !== null ? `${att.capacityUtilizationPct}%` : 'Open',
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.checkedIn'),
        att.checkedInCount !== null ? String(att.checkedInCount) : 'N/A',
        att.checkInRatePct !== null ? `${att.checkInRatePct}%` : 'MCP',
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.noShows'),
        att.noShowCount !== null ? String(att.noShowCount) : 'N/A',
        report.event.format,
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.speakersAgenda'),
        `${report.speakers.totalCount} / ${report.agenda.totalSessions}`,
        report.agenda.totalScheduledMinutes !== null ? `${report.agenda.totalScheduledMinutes} min` : '—',
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.cohostsPartners'),
        `${report.cohosting.cohostCount} / ${Array.isArray(report.partners) ? report.partners.length : 0}`,
        report.cohosting.totalCohostRegistrations !== null ? `${report.cohosting.totalCohostRegistrations} RSVPs` : '—',
      ),
    );
    grid.appendChild(
      createKpiCard(
        tr('report.kpi.readiness'),
        `${report.summary.completenessScorePct}%`,
        report.engagement.moderationPendingCount !== null
          ? `${report.engagement.moderationPendingCount} pending`
          : `${report.summary.missingSections.length} missing`,
      ),
    );
  }
  nodes.push(grid);

  if (isPaid && (t || f)) {
    const playbookCount = f && Array.isArray(f.playbook) ? f.playbook.length : 0;
    const bucketCount = t && Array.isArray(t.discountBuckets) ? t.discountBuckets.length : 0;
    const tierCount = t && Array.isArray(t.tiers) ? t.tiers.length : 0;
    const promoCount = t && Array.isArray(t.promoCodes) ? t.promoCodes.length : 0;
    nodes.push(
      createNestedReportTabs([
        { id: 'forecast', label: playbookCount > 0 ? `${tr('report.tab.forecast')} (${playbookCount})` : tr('report.tab.forecast'), nodes: buildForecastTabNodes(report) },
        { id: 'revenue', label: bucketCount > 0 ? `${tr('report.tab.revenue')} (${bucketCount})` : tr('report.tab.revenue'), nodes: buildRevenueTabNodes(report) },
        { id: 'tiers', label: tr('report.tab.tiers', { tiers: tierCount, promos: promoCount }), nodes: buildTiersAndPromosTabNodes(report) },
        { id: 'details', label: tr('report.tab.details', { pct: report.summary.completenessScorePct }), nodes: buildProgramAndDetailsTabNodes(report, rawJsonText) },
      ]),
    );
  } else {
    const checks = buildCommunityReadinessChecks(report);
    const readyCount = checks.filter((c) => c.ready).length;
    nodes.push(
      createNestedReportTabs([
        { id: 'attendance', label: tr('report.tab.attendance'), nodes: buildFreeAttendanceTabNodes(report) },
        { id: 'readiness', label: tr('report.tab.readiness', { ready: readyCount, total: checks.length }), nodes: buildFreeReadinessTabNodes(report) },
        { id: 'details', label: tr('report.tab.freeDetails'), nodes: buildProgramAndDetailsTabNodes(report, rawJsonText) },
      ]),
    );
  }

  return nodes;
}

function extractEventYear(startDate) {
  if (typeof startDate !== 'string') return null;
  const match = /^(\d{4})-/.exec(startDate.trim());
  return match ? Number(match[1]) : null;
}

export function renderJsonChapterReport(report) {
  const nodes = [];
  const kpiMount = createEl('div');
  const tableMount = createEl('div');

  const yearsSet = new Set(
    Array.isArray(report.metadata?.availableYears)
      ? report.metadata.availableYears.filter((y) => Number.isFinite(Number(y))).map(Number)
      : [],
  );
  for (const ev of report.events) {
    const y = extractEventYear(ev.event.startDate);
    if (y !== null) yearsSet.add(y);
  }
  const availableYears = Array.from(yearsSet).sort((a, b) => b - a);
  let selectedYear = null;

  const renderFiltered = () => {
    const filteredEvents =
      selectedYear === null
        ? report.events
        : report.events.filter((ev) => extractEventYear(ev.event.startDate) === selectedYear);

    let totalReg = 0;
    let hasReg = false;
    let totalChecked = 0;
    let hasChecked = false;
    const rateValues = [];
    const speakerNames = new Set();
    let totalCohosts = 0;
    let completenessSum = 0;

    for (const ev of filteredEvents) {
      if (typeof ev.attendance.registeredCount === 'number') {
        totalReg += ev.attendance.registeredCount;
        hasReg = true;
      }
      if (typeof ev.attendance.checkedInCount === 'number') {
        totalChecked += ev.attendance.checkedInCount;
        hasChecked = true;
      }
      if (typeof ev.attendance.checkInRatePct === 'number') {
        rateValues.push(ev.attendance.checkInRatePct);
      }
      if (Array.isArray(ev.speakers?.items)) {
        for (const s of ev.speakers.items) {
          if (s.name) speakerNames.add(s.name);
        }
      }
      totalCohosts += Number(ev.cohosting?.cohostCount) || 0;
      completenessSum += Number(ev.summary?.completenessScorePct) || 0;
    }

    const avgCheckIn =
      rateValues.length > 0
        ? Math.round((rateValues.reduce((a, b) => a + b, 0) / rateValues.length) * 10) / 10
        : null;
    const avgCompleteness =
      filteredEvents.length > 0 ? Math.round(completenessSum / filteredEvents.length) : 0;

    const useBaseline = selectedYear === null;
    const grid = createEl('div', { className: 'kpi-grid' });
    const cards = [
      ['Total Events', useBaseline ? report.metrics.totalEvents : filteredEvents.length],
      ['Total Registrations', useBaseline ? (report.metrics.totalRegistrations ?? 'N/A') : (hasReg ? totalReg : 'N/A')],
      ['Total Checked In', useBaseline ? (report.metrics.totalCheckedIn ?? 'N/A') : (hasChecked ? totalChecked : 'N/A')],
      [
        'Avg Check-in Rate',
        useBaseline
          ? (report.metrics.averageCheckInRatePct !== null ? `${report.metrics.averageCheckInRatePct}%` : 'N/A')
          : (avgCheckIn !== null ? `${avgCheckIn}%` : 'N/A'),
      ],
      ['Unique Speakers', useBaseline ? report.metrics.totalUniqueSpeakers : speakerNames.size],
      ['Co-host Collabs', useBaseline ? report.metrics.totalCohostCollaborations : totalCohosts],
      ['Avg Completeness', `${useBaseline ? report.metrics.averageCompletenessScorePct : avgCompleteness}%`],
    ];
    for (const [label, val] of cards) {
      const card = createEl('div', { className: 'kpi-card' });
      card.appendChild(createEl('p', { className: 'kpi-label', text: label }));
      card.appendChild(createEl('p', { className: 'kpi-value', text: val }));
      grid.appendChild(card);
    }
    kpiMount.replaceChildren(grid);

    if (filteredEvents.length > 0) {
      tableMount.replaceChildren(
        createTable(
          ['Date', 'Event ID', 'Title', 'Format', 'Registered', 'Checked In', 'Co-hosts', 'Completeness', 'Action'],
          filteredEvents.map((ev) => {
            const inspectBtn = createEl('button', {
              className: 'btn btn-secondary btn-small',
              text: 'Inspect Report',
              attrs: { type: 'button' },
            });
            inspectBtn.addEventListener('click', () => {
              openEventInReports(
                {
                  id: ev.event.id,
                  title: ev.event.title || '',
                  startDate: ev.event.startDate || '',
                },
                true,
              );
            });
            return [
              formatEventDate(ev.event.startDate),
              ev.event.id,
              ev.event.title,
              ev.event.format,
              ev.attendance.registeredCount,
              ev.attendance.checkedInCount,
              ev.cohosting.cohostCount,
              `${ev.summary.completenessScorePct}%`,
              inspectBtn,
            ];
          }),
          'Chapter rollup events table',
        ),
      );
    } else {
      tableMount.replaceChildren(createEl('p', { className: 'muted', text: 'No events found for the selected year.' }));
    }
  };

  nodes.push(kpiMount);
  nodes.push(
    createKeyValueTable(
      [
        ['Chapter', report.chapter.title || report.metadata.chapterRef || 'N/A'],
        ['Sources Used', report.metadata.sourcesUsed.join(', ')],
      ],
      'Chapter metadata table',
    ),
  );

  if (availableYears.length > 0) {
    const strip = createEl('div', {
      className: 'year-filter-strip',
      attrs: { role: 'group', 'aria-label': 'Filter loaded chapter events by year' },
    });
    strip.appendChild(createEl('span', { className: 'year-filter-label', text: 'Filter loaded events by year:' }));
    const yearButtons = [];
    const syncPressed = () => {
      for (const entry of yearButtons) {
        entry.btn.setAttribute('aria-pressed', entry.year === selectedYear ? 'true' : 'false');
      }
    };
    const makeYearBtn = (label, yearVal) => {
      const btn = createEl('button', {
        className: 'badge-pill',
        text: label,
        attrs: { type: 'button', 'aria-pressed': yearVal === selectedYear ? 'true' : 'false' },
      });
      btn.addEventListener('click', () => {
        selectedYear = yearVal;
        syncPressed();
        renderFiltered();
      });
      yearButtons.push({ btn, year: yearVal });
      strip.appendChild(btn);
    };
    makeYearBtn(`All Years (${report.events.length})`, null);
    for (const yr of availableYears) {
      const count = report.events.filter((ev) => extractEventYear(ev.event.startDate) === yr).length;
      makeYearBtn(`${yr} (${count})`, yr);
    }
    nodes.push(strip);
  }

  nodes.push(tableMount);
  renderFiltered();

  if (report.metadata.warnings.length > 0) {
    const warnBox = createEl('div', { className: 'warnings-box' });
    warnBox.appendChild(createEl('strong', { text: 'Warnings:' }));
    const ul = createEl('ul');
    for (const w of report.metadata.warnings) {
      ul.appendChild(createEl('li', { text: w }));
    }
    warnBox.appendChild(ul);
    nodes.push(warnBox);
  }

  return nodes;
}

