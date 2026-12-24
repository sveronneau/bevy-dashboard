import { SVG_NS, createEl, createSvgEl, isSafeHttpUrl } from './dom.js';

export const SAFE_HTML_REPORT_TAGS = new Set([
  'H1',
  'H2',
  'H3',
  'H4',
  'P',
  'UL',
  'OL',
  'LI',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'DIV',
  'SECTION',
  'ARTICLE',
  'DETAILS',
  'SUMMARY',
  'SPAN',
  'STRONG',
  'EM',
  'CODE',
  'A',
]);

export const SAFE_SVG_REPORT_TAGS = new Set([
  'SVG',
  'RECT',
  'LINE',
  'POLYLINE',
  'PATH',
  'CIRCLE',
  'TEXT',
  'G',
  'TITLE',
  'DESC',
]);

export const SAFE_SVG_ATTRS = new Set([
  'viewBox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'text-anchor',
  'font-size',
  'opacity',
  'role',
  'aria-label',
  'class',
]);

export const SAFE_SVG_CLASSES = new Set([
  'svg-track',
  'svg-gridline',
  'svg-axis-label',
  'svg-series-cap',
  'svg-series-cap-label',
  'svg-series-history',
  'svg-series-history-dot',
  'svg-series-conservative',
  'svg-series-expected',
  'svg-series-optimistic',
  'svg-series-sim',
  'svg-fill-info',
  'svg-fill-ok',
  'svg-fill-warn',
  'svg-fill-err',
  'svg-fill-muted',
]);

export const SAFE_HTML_REPORT_CLASSES = new Set([
  'meta',
  'warnings',
  'kpi-grid',
  'kpi-card',
  'kpi-label',
  'kpi-value',
  'kpi-sub',
  'chart-box',
  'playbook-grid',
  'playbook-card',
  'priority-critical',
  'priority-high',
  'priority-medium',
  'priority-info',
  'badge-pill',
]);

export function createProgressBarSvgNode(pct, fillClass, ariaLabel) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const svg = createSvgEl('svg', {
    viewBox: '0 0 180 12',
    width: 180,
    height: 12,
    role: 'img',
    'aria-label': ariaLabel,
  });
  const titleEl = createSvgEl('title');
  titleEl.textContent = ariaLabel;
  svg.appendChild(titleEl);
  svg.appendChild(
    createSvgEl('rect', {
      x: 0,
      y: 0,
      width: 180,
      height: 12,
      rx: 4,
      class: 'svg-track',
    }),
  );
  svg.appendChild(
    createSvgEl('rect', {
      x: 0,
      y: 0,
      width: Math.round((clamped / 100) * 180),
      height: 12,
      rx: 4,
      class: fillClass,
    }),
  );
  return svg;
}

export function createSegmentedTierSvg(tier) {
  const total = Math.max(1, Number(tier.sold) || 0);
  const fullW = Math.round(((tier.fullPriceSold || 0) / total) * 200);
  const discW = Math.round(((tier.discountedSold || 0) / total) * 200);
  const compW = Math.max(0, 200 - fullW - discW);
  const mixLabel = `${tier.title} ticket mix: ${tier.fullPriceSold} full, ${tier.discountedSold} discounted, ${tier.compSold} comp`;
  const svg = createSvgEl('svg', {
    viewBox: '0 0 200 12',
    width: 200,
    height: 12,
    role: 'img',
    'aria-label': mixLabel,
  });
  const mixTitle = createSvgEl('title');
  mixTitle.textContent = mixLabel;
  svg.appendChild(mixTitle);
  if ((tier.sold || 0) === 0) {
    svg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 200, height: 12, rx: 4, class: 'svg-track' }));
    return svg;
  }
  let cursor = 0;
  if (fullW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: fullW, height: 12, class: 'svg-fill-info' }));
    cursor += fullW;
  }
  if (discW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: discW, height: 12, class: 'svg-fill-ok' }));
    cursor += discW;
  }
  if (compW > 0) {
    svg.appendChild(createSvgEl('rect', { x: cursor, y: 0, width: compW, height: 12, class: 'svg-fill-muted' }));
  }
  return svg;
}

export function buildForecastChartSvgNode(report, simState) {
  const f = report.forecast;
  const t = report.ticketing;
  const width = 760;
  const height = 250;
  const padL = 52;
  const padR = 24;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const history = f?.dailyHistory || [];
  const milestones = f?.weeklyMilestones || [];
  const activeSold = t ? t.activeSold : (report.attendance.registeredCount ?? 0);
  const baseCap = t?.totalCapacity ?? report.attendance.capacity ?? 0;
  const simCap = baseCap > 0 ? Math.max(0, baseCap + (simState?.extraSeats || 0)) : 0;
  const maxScenario = (f?.scenarios || []).reduce((m, s) => Math.max(m, s.projectedTickets), 0);
  const simFinalTickets = simState?.simPoints?.length
    ? simState.simPoints[simState.simPoints.length - 1]
    : 0;
  const maxVal = Math.max(10, activeSold, baseCap, simCap, maxScenario, simFinalTickets);
  const yMax = Math.ceil(maxVal * 1.12);

  const totalSteps = Math.max(2, history.length + Math.max(milestones.length, 1));
  const xForIdx = (idx) => Math.round(padL + (idx / Math.max(1, totalSteps - 1)) * plotW);
  const yForVal = (val) => Math.round(padT + plotH - (Math.max(0, val) / yMax) * plotH);

  const svg = createSvgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': 'Interactive cumulative registrations and forecast trajectory chart',
  });
  const chartDesc = createSvgEl('desc');
  chartDesc.textContent = `Cumulative registrations (${activeSold}) vs venue capacity (${simCap || 'unlimited'}) across ${history.length} historical days and ${milestones.length} forecast milestones.`;
  svg.appendChild(chartDesc);

  for (let i = 0; i <= 4; i += 1) {
    const val = Math.round((yMax * i) / 4);
    const y = yForVal(val);
    svg.appendChild(
      createSvgEl('line', {
        x1: padL,
        y1: y,
        x2: width - padR,
        y2: y,
        class: 'svg-gridline',
      }),
    );
    const labelText = createSvgEl('text', {
      x: padL - 8,
      y: y + 4,
      'text-anchor': 'end',
      'font-size': 11,
      class: 'svg-axis-label',
    });
    labelText.textContent = String(val);
    svg.appendChild(labelText);
  }

  if (simCap > 0) {
    const capY = yForVal(simCap);
    svg.appendChild(
      createSvgEl('line', {
        x1: padL,
        y1: capY,
        x2: width - padR,
        y2: capY,
        class: 'svg-series-cap',
      }),
    );
    const capText = createSvgEl('text', {
      x: width - padR,
      y: Math.max(13, capY - 5),
      'text-anchor': 'end',
      'font-size': 11,
      class: 'svg-series-cap-label',
    });
    capText.textContent = simState && simState.extraSeats !== 0
      ? `Simulated Capacity: ${simCap}`
      : `Venue Capacity: ${simCap}`;
    svg.appendChild(capText);
  }

  const histAnchorIdx = Math.max(0, history.length - 1);
  if (history.length > 0) {
    const pts = history.map((pt, idx) => `${xForIdx(idx)},${yForVal(pt.cumulative)}`).join(' ');
    svg.appendChild(
      createSvgEl('polyline', {
        points: pts,
        class: 'svg-series-history',
      }),
    );
    const histDot = createSvgEl('circle', {
      cx: xForIdx(histAnchorIdx),
      cy: yForVal(history[history.length - 1].cumulative),
      r: 4,
      class: 'svg-series-history-dot',
    });
    const histTip = createSvgEl('title');
    histTip.textContent = `${history[history.length - 1].date}: ${history[history.length - 1].cumulative} registered`;
    histDot.appendChild(histTip);
    svg.appendChild(histDot);
  }

  const anchorYVal = history.length > 0 ? history[history.length - 1].cumulative : activeSold;
  const anchorCoord = `${xForIdx(histAnchorIdx)},${yForVal(anchorYVal)}`;

  if (milestones.length > 0) {
    const buildPts = (getter) =>
      [
        anchorCoord,
        ...milestones.map((m, i) => `${xForIdx(histAnchorIdx + 1 + i)},${yForVal(getter(m))}`),
      ].join(' ');
    svg.appendChild(
      createSvgEl('polyline', {
        points: buildPts((m) => m.conservativeTickets),
        class: 'svg-series-conservative',
      }),
    );
    svg.appendChild(
      createSvgEl('polyline', {
        points: buildPts((m) => m.expectedTickets),
        class: 'svg-series-expected',
      }),
    );
    svg.appendChild(
      createSvgEl('polyline', {
        points: buildPts((m) => m.optimisticTickets),
        class: 'svg-series-optimistic',
      }),
    );
    for (let i = 0; i < milestones.length; i += 1) {
      const m = milestones[i];
      const dot = createSvgEl('circle', {
        cx: xForIdx(histAnchorIdx + 1 + i),
        cy: yForVal(m.expectedTickets),
        r: 3.5,
        class: 'svg-series-history-dot',
      });
      const tip = createSvgEl('title');
      tip.textContent = `${m.date}: Conservative ${m.conservativeTickets} | Expected ${m.expectedTickets} | Optimistic ${m.optimisticTickets}`;
      dot.appendChild(tip);
      svg.appendChild(dot);
    }
  }

  if (simState && Array.isArray(simState.simPoints) && simState.simPoints.length > 0) {
    const simPts = [
      anchorCoord,
      ...simState.simPoints.map((val, i) => `${xForIdx(histAnchorIdx + 1 + i)},${yForVal(val)}`),
    ].join(' ');
    svg.appendChild(
      createSvgEl('polyline', {
        points: simPts,
        class: 'svg-series-sim',
      }),
    );
  }

  const startLbl = createSvgEl('text', {
    x: padL,
    y: height - 8,
    'text-anchor': 'start',
    'font-size': 11,
    class: 'svg-axis-label',
  });
  startLbl.textContent = history[0]?.date || f?.asOfDate || '';
  svg.appendChild(startLbl);

  const endLbl = createSvgEl('text', {
    x: width - padR,
    y: height - 8,
    'text-anchor': 'end',
    'font-size': 11,
    class: 'svg-axis-label',
  });
  endLbl.textContent =
    milestones.length > 0
      ? milestones[milestones.length - 1].date
      : f?.eventDate || f?.asOfDate || '';
  svg.appendChild(endLbl);

  return svg;
}

export function cloneSafeReportNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return document.createTextNode(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const tagName = node.tagName.toUpperCase();

  if (SAFE_SVG_REPORT_TAGS.has(tagName)) {
    const svgOut = document.createElementNS(SVG_NS, tagName === 'SVG' ? 'svg' : tagName.toLowerCase());
    for (const attr of node.attributes) {
      if (attr.name === 'class') {
        const safeCls = attr.value
          .split(/\s+/)
          .filter((c) => SAFE_SVG_CLASSES.has(c));
        if (safeCls.length > 0) {
          svgOut.setAttribute('class', safeCls.join(' '));
        }
      } else if (SAFE_SVG_ATTRS.has(attr.name)) {
        svgOut.setAttribute(attr.name, attr.value);
      }
    }
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (tagName === 'TEXT') {
          svgOut.appendChild(document.createTextNode(child.textContent || ''));
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const safeSvgChild = cloneSafeReportNode(child);
        if (
          safeSvgChild &&
          safeSvgChild.nodeType === Node.ELEMENT_NODE &&
          SAFE_SVG_REPORT_TAGS.has(safeSvgChild.tagName.toUpperCase())
        ) {
          svgOut.appendChild(safeSvgChild);
        }
      }
    }
    return svgOut;
  }

  if (!SAFE_HTML_REPORT_TAGS.has(tagName)) {
    return null;
  }

  const outEl = document.createElement(tagName.toLowerCase());
  if (tagName === 'TH') {
    const scope = node.getAttribute('scope');
    if (scope === 'col' || scope === 'row') {
      outEl.setAttribute('scope', scope);
    }
  }
  if (tagName === 'P' || tagName === 'DIV' || tagName === 'SPAN' || tagName === 'SECTION') {
    const cls = (node.getAttribute('class') || '')
      .split(/\s+/)
      .filter((c) => SAFE_HTML_REPORT_CLASSES.has(c));
    if (cls.length > 0) {
      outEl.className = cls.join(' ');
    }
  }
  if (tagName === 'A') {
    const safeHref = isSafeHttpUrl(node.getAttribute('href'));
    if (!safeHref) {
      const span = document.createElement('span');
      span.textContent = node.textContent || '';
      return span;
    }
    outEl.setAttribute('href', safeHref);
    outEl.setAttribute('target', '_blank');
    outEl.setAttribute('rel', 'noopener noreferrer');
  }

  for (const child of node.childNodes) {
    const safeChild = cloneSafeReportNode(child);
    if (safeChild) {
      outEl.appendChild(safeChild);
    }
  }

  if (tagName === 'TABLE') {
    const wrap = createEl('div', {
      className: 'table-wrap',
      attrs: {
        tabindex: '0',
        role: 'region',
        'aria-label': 'Scrollable report table',
      },
    });
    wrap.appendChild(outEl);
    return wrap;
  }
  return outEl;
}

export function renderSafeHtmlReport(htmlText, reportUrl) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');

  const toolbar = createEl('div', { className: 'html-report-toolbar' });
  toolbar.appendChild(
    createEl('span', { className: 'muted', text: 'Rendered HTML report preview' }),
  );
  if (typeof reportUrl === 'string' && reportUrl.startsWith('/api/reports/')) {
    toolbar.appendChild(
      createEl('a', {
        className: 'btn btn-secondary btn-small',
        text: 'Open in New Tab',
        attrs: {
          href: reportUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
    );
  }

  const preview = createEl('div', { className: 'html-report-preview' });
  for (const child of doc.body.childNodes) {
    const safeChild = cloneSafeReportNode(child);
    if (safeChild) {
      preview.appendChild(safeChild);
    }
  }

  return [toolbar, preview];
}
