(function (window) {
  'use strict';

  // Finance extensions for chart types that the shared chart library does not expose.
  const {SignageChart} = window;
  const NS = 'http://www.w3.org/2000/svg';
  const axisFormat = new Intl.NumberFormat('ja-JP', {maximumFractionDigits: 2});
  const positive = 'var(--sv-positive)';
  const negative = 'var(--sv-negative)';
  const ink = 'var(--sv-ink)';
  const blue = 'var(--sv-saturday)';
  const muted = 'var(--sv-muted)';
  const rule = 'var(--sv-rule)';

  function svg(parent, tag, attributes, text) {
    const node = window.document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    parent.appendChild(node);
    return node;
  }

  function scale(values, height, low, count) {
    const finite = values.filter(Number.isFinite);
    const max = Math.max(0, ...finite);
    const min = Math.min(0, ...finite);
    const raw = (max - min || 1) / count;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find(value => value >= raw / power) * power;
    const start = Math.floor(min / step);
    const end = Math.max(start + 1, Math.ceil(max / step));
    const ticks = Array.from({length:end - start + 1}, (_, i) => (start + i) * step);
    return {ticks, y:value => low - ((value / step) - start) * height / (end - start)};
  }

  function columnSegments(series, size, stacked) {
    return Array.from({length:size}, (_, i) => {
      const totals = {positive:0, negative:0};
      return series.flatMap((item, index) => {
        const value = item.values[i];
        if (!Number.isFinite(value)) return [];
        const direction = value < 0 ? 'negative' : 'positive';
        const from = stacked ? totals[direction] : 0;
        const to = from + value;
        totals[direction] = to;
        return [{from,to,index,color:item.color,value,label:item.label}];
      });
    });
  }

  function waterfallSegments(steps) {
    let running;
    return steps.map(({kind, amount, step}) => {
      const total = kind === 'BalanceStart' || kind === 'BalanceEnd';
      if (!Number.isFinite(amount)) {
        running = undefined;
        return [];
      }
      const from = total ? 0 : running;
      if (from === undefined) return [];
      const to = from + amount;
      running = to;
      return [{from,to,index:0,value:amount,label:step,color:total ? blue : amount < 0 ? negative : positive}];
    });
  }

  function linePoints(parent, values, x, y, series, labels, format) {
    const points = [];
    values.forEach((value, index) => {
      if (!Number.isFinite(value)) return;
      const cx = x(index);
      const cy = y(value);
      points.push((Number.isFinite(values[index - 1]) ? 'L' : 'M') + cx + ',' + cy);
      const point = svg(parent, 'circle', {cx,cy,r:3,fill:series.color});
      svg(point, 'title', {}, labels[index] + ' / ' + series.label + ' / ' + format(value));
    });
    if (points.length) svg(parent, 'path', {d:points.join(' '),stroke:series.color,
      'stroke-width':2.7,'stroke-dasharray':series.dash || '',fill:'none'});
  }

  function plot(host, options) {
    const {
      title, labels, bars = [], lines = [], steps, stacked = false, unit = '', rightUnit,
      short = labels, compact = false, format = axisFormat.format, scaleBy = 1, allLabels = false
    } = options;
    const n = labels.length;
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height || !n) return;
    host.replaceChildren();
    const root = svg(host, 'svg', {viewBox:'0 0 ' + width + ' ' + height, class:'finance-svg sv-chart',
      role:'img','aria-label':title});
    const fontSize = Math.max(17, Math.min(24, (window.innerWidth || 1280) * 0.0126));
    const textWidth = label => Array.from(label).reduce((total, ch) =>
      total + (/^[\x20-\x7e]$/.test(ch) ? 0.62 : 1) * fontSize, 0);
    const left = Math.ceil(fontSize * (compact ? 2.35 : 2.8) + 11);
    const right = width - (rightUnit ? Math.max(45, Math.ceil(textWidth(rightUnit) + 12)) : compact ? 17 : 28);
    const top = Math.ceil(fontSize * 2.35 + 10);
    const bottom = height - Math.ceil(fontSize * 2.15 + 8);
    const band = (right - left) / n;
    if (band <= 0 || bottom <= top) return;
    const x = i => left + (i + 0.5) * band;
    const segments = steps ? waterfallSegments(steps) : columnSegments(bars, n, stacked);
    const primaryLines = lines.filter(line => !line.secondary);
    const limits = segments.flatMap(month => month.flatMap(({from,to}) => [from,to]))
      .concat(primaryLines.flatMap(line => line.values));
    const axis = scale(limits.map(value => value / scaleBy), bottom - top, bottom, compact ? 2 : 4);
    const y = value => axis.y(value / scaleBy);
    svg(root,'text',{x:left - 7,y:fontSize + 7,'text-anchor':'end'},unit);
    for (const tick of axis.ticks) {
      const at = axis.y(tick);
      svg(root,'line',{x1:left,x2:right,y1:at,y2:at,stroke:tick === 0 ? muted : rule});
      svg(root,'text',{x:left - 7,y:at + 5,'text-anchor':'end'},axisFormat.format(tick));
    }
    let secondary;
    if (rightUnit) {
      secondary = scale(lines.filter(line => line.secondary).flatMap(line => line.values),
        bottom - top, bottom, compact ? 2 : 4);
      svg(root,'text',{x:right + 7,y:fontSize + 7},rightUnit);
      for (const tick of secondary.ticks) {
        const at = secondary.y(tick);
        svg(root,'line',{x1:right,x2:right + 4,y1:at,y2:at,stroke:rule});
        svg(root,'text',{x:right + 7,y:at + 5},axisFormat.format(tick));
      }
    }
    const slot = Math.min(band * 0.8, 116);
    const barWidth = slot / Math.max(1, stacked ? 1 : bars.length);
    segments.forEach((month, i) => {
      for (const bar of month) {
        const at = x(i) - slot / 2 + (stacked ? 0 : bar.index * barWidth);
        const rect = svg(root, 'rect', {x:at + 0.5, y:y(Math.max(bar.to,bar.from)),
          width:Math.max(1, barWidth - 1), height:Math.max(1, Math.abs(y(bar.to)-y(bar.from))),fill:bar.color});
        svg(rect,'title',{},labels[i] + ' / ' + bar.label + ' / ' + format(bar.value));
        if (steps && segments[i + 1]?.length) svg(root, 'line', {
          x1:at + barWidth,x2:at + band,y1:y(bar.to),y2:y(bar.to),stroke:muted,'stroke-dasharray':'4 3'
        });
      }
    });
    for (const line of lines) {
      linePoints(root,line.values,x,line.secondary ? secondary.y : y,line,labels,line.format || format);
    }
    const stride = Math.max(1, Math.ceil((Math.max(...short.map(textWidth)) + (compact ? 9 : 14)) / band));
    short.forEach((label,i) => {
      if (allLabels || i === n - 1 || (i % stride === 0 && n - 1 - i >= stride)) {
        svg(root,'text',{x:x(i),y:height - Math.ceil(fontSize * 0.43 + 5),'text-anchor':'middle'},label);
      }
    });
  }

  SignageChart.financePlot = plot;
  SignageChart.financeColors = {positive, negative, blue, ink, muted};
  window.SignageFinanceChartMath = {columnSegments, waterfallSegments, scale};
})(window);
