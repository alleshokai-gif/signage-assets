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

  const barSlot = (item, index, stacked) => item?.stack ?? (stacked ? 0 : index);

  function columnSegments(series, size, stacked) {
    return Array.from({length:size}, (_, i) => {
      const stacks = new Map();
      return series.flatMap((item, index) => {
        const value = item.values[i];
        if (!Number.isFinite(value)) return [];
        const slot = barSlot(item, index, stacked);
        if (!stacks.has(slot)) stacks.set(slot, {positive:0, negative:0});
        const totals = stacks.get(slot);
        const direction = value < 0 ? 'negative' : 'positive';
        const from = totals[direction];
        const to = from + value;
        totals[direction] = to;
        return [{from,to,index,color:item.color,value,label:item.label,
          opacity:item.opacities?.[i], caption:item.captions?.[i]}];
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
      const attributes = {cx,cy,r:series.radius || 3,fill:series.color};
      if (series.hollow) {
        attributes.fill = 'var(--sv-background)';
        attributes.stroke = series.color;
        attributes['stroke-width'] = 2;
      }
      const point = svg(parent, 'circle', attributes);
      svg(point, 'title', {}, labels[index] + ' / ' + series.label + ' / ' + format(value));
    });
    if (points.length) svg(parent, 'path', {d:points.join(' '),stroke:series.color,
      'stroke-width':series.strokeWidth || 2.7,'stroke-dasharray':series.dash || '',fill:'none'});
  }

  function sparkline(name, labels, actual, prior, format) {
    const width = 264;
    const height = 27;
    const root = svg(window.document.createElement('div'),'svg',{
      class:'finance-sparkline',viewBox:'0 0 ' + width + ' ' + height,role:'img','aria-label':name + 'の月別支出'
    });
    const values = [...actual.values,...prior.values].filter(Number.isFinite);
    if (!values.length) {
      svg(root,'text',{x:width / 2,y:19,'text-anchor':'middle',fill:muted},'—');
      return root;
    }
    const min = Math.min(0,...values);
    const max = Math.max(0,...values);
    const x = i => (i + 0.5) * width / labels.length;
    const y = value => min === max ? height / 2 : height - 3 - (value - min) * (height - 6) / (max - min);
    for (let i = 0; i < labels.length; i += 3) {
      svg(root,'line',{x1:x(i),x2:x(i),y1:2,y2:height - 2,stroke:rule});
    }
    svg(root,'line',{x1:x(0),x2:x(labels.length - 1),y1:y(0),y2:y(0),stroke:rule});
    for (const line of [prior,actual]) {
      linePoints(root,line.values,x,y,{...line,radius:1.7,strokeWidth:2},labels,format);
    }
    return root;
  }

  function plot(host, options) {
    const {
      title, labels, bars = [], lines = [], steps, stacked = false, unit = '', rightUnit,
      short = labels, narrowLabels, compact = false, format = axisFormat.format, scaleBy = 1, allLabels = false,
      axisSize, tight = false, shortAxis = false, maxBarSlot = 116, overview = false, highlight, gapSlots = [],
      gapLabel, gapTitle = '欠測', monthNotes = [], stackNotes
    } = options;
    const n = labels.length;
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height || !n) return;
    host.replaceChildren();
    const fontSize = axisSize || (narrowLabels && width < 430 ? 14 :
      Math.max(17, Math.min(24, (window.innerWidth || 1280) * 0.0126)));
    const attributes = {viewBox:'0 0 ' + width + ' ' + height, class:'finance-svg sv-chart',
      role:stackNotes ? 'group' : 'img','aria-label':title};
    if (axisSize || narrowLabels) attributes.style = 'font-size:' + fontSize + 'px';
    const root = svg(host, 'svg', attributes);
    const textWidth = label => Array.from(label).reduce((total, ch) =>
      total + (/^[\x20-\x7e]$/.test(ch) ? 0.62 : 1) * fontSize, 0);
    const left = Math.ceil(fontSize * (compact ? 2.35 : 2.8) + 11);
    const top = shortAxis ? fontSize + 11 : overview ? Math.ceil(fontSize * 2.35 + 7) :
      Math.ceil(fontSize * (tight ? 2.1 : 2.35) + (tight ? 12 : 10));
    const bottom = height - (shortAxis ? fontSize + 12 : overview ? fontSize + 21 :
      Math.ceil(fontSize * (tight ? 1.55 : 2.15) + 8));
    const secondary = rightUnit ? scale(lines.filter(line => line.secondary).flatMap(line => line.values),
      bottom - top, bottom, compact ? 2 : 4) : null;
    const rightLabels = secondary ? [rightUnit,...secondary.ticks.map(axisFormat.format)] : [];
    const lastLabel = tight && allLabels && short[n - 1] ? Math.ceil(textWidth(short[n - 1]) / 2) + 4 : 0;
    const rightPadding = secondary ? Math.ceil(Math.max(...rightLabels.map(textWidth)) + 12) :
      Math.max(lastLabel, compact ? 17 : 28);
    const right = width - rightPadding;
    const band = (right - left) / n;
    if (band <= 0 || bottom <= top) return;
    const x = i => left + (i + 0.5) * band;
    const segments = steps ? waterfallSegments(steps) : columnSegments(bars, n, stacked);
    const primaryLines = lines.filter(line => !line.secondary);
    const limits = segments.flatMap(month => month.flatMap(({from,to}) => [from,to]))
      .concat(primaryLines.flatMap(line => line.values));
    const scaledValues = limits.filter(Number.isFinite).map(value => value / scaleBy);
    const axis = tight && scaledValues.length && scaledValues.every(value => value === 0)
      ? {ticks:[0], y:() => (top + bottom) / 2}
      : scale(scaledValues, bottom - top, bottom, compact ? 2 : 4);
    const y = value => axis.y(value / scaleBy);
    for (const gap of gapSlots) {
      const edge = x(gap) - band / 2;
      svg(root,'rect',{x:edge,y:top,width:band,height:bottom-top,fill:rule});
      svg(root,'line',{x1:edge,x2:edge+band,y1:bottom,y2:top,stroke:muted,
        'stroke-opacity':0.45,'stroke-dasharray':'4 3'});
      if (gapLabel) {
        const label = svg(root,'text',{x:x(gap),y:top + fontSize + 2,'text-anchor':'middle',fill:muted},
          textWidth(gapLabel) <= band ? gapLabel : '–');
        svg(label,'title',{},labels[gap] + ' / ' + gapTitle);
      }
    }
    svg(root,'text',{x:left - 7,y:fontSize + 7,'text-anchor':'end'},unit);
    let lastTickLabel = Infinity;
    for (const tick of axis.ticks) {
      const at = axis.y(tick);
      svg(root,'line',{x1:left,x2:right,y1:at,y2:at,stroke:tick === 0 ? muted : rule});
      const labelSpacing = fontSize + 2;
      if (!shortAxis || at >= fontSize * 2 + 4 && Math.abs(at - lastTickLabel) >= labelSpacing) {
        svg(root,'text',{x:left - 7,y:at + 5,'text-anchor':'end'},axisFormat.format(tick));
        lastTickLabel = at;
      }
    }
    if (secondary) {
      svg(root,'text',{x:right + 7,y:fontSize + 7},rightUnit);
      for (const tick of secondary.ticks) {
        const at = secondary.y(tick);
        svg(root,'line',{x1:right,x2:right + 4,y1:at,y2:at,stroke:rule});
        svg(root,'text',{x:right + 7,y:at + 5},axisFormat.format(tick));
      }
    }
    const slot = Math.min(band * 0.8, maxBarSlot);
    const slots = [...new Set(bars.map((item, index) => barSlot(item, index, stacked)))];
    const barWidth = slot / Math.max(1, slots.length);
    const barX = (month, slotIndex) => x(month) - slot / 2 + slotIndex * barWidth;
    segments.forEach((month, i) => {
      stackNotes?.forEach((notes, slotIndex) => {
        const label = notes[i];
        if (!label) return;
        const target = svg(root, 'rect', {x:barX(i,slotIndex),y:top,width:barWidth,height:bottom-top,
          fill:'transparent',tabindex:0,role:'img','aria-label':label});
        svg(target,'title',{},label);
      });
      for (const bar of month) {
        const item = bars[bar.index];
        const slotIndex = steps ? 0 : slots.indexOf(barSlot(item, bar.index, stacked));
        const at = barX(i,slotIndex);
        const label = (item?.labels?.[i] ?? labels[i]) + ' / ' + (bar.caption || bar.label) + ' / ' + format(bar.value);
        const note = stackNotes?.[slotIndex]?.[i];
        const description = note ? label + ' / ' + note : label;
        const rect = svg(root, 'rect', {x:at + 0.5, y:y(Math.max(bar.to,bar.from)),
          width:Math.max(1, barWidth - 1), height:Math.max(1, Math.abs(y(bar.to)-y(bar.from))),fill:bar.color,
          'fill-opacity':bar.opacity ?? 1,
          ...(stackNotes ? {tabindex:0,role:'img','aria-label':description} : {})});
        svg(rect,'title',{},description);
        if (steps && segments[i + 1]?.length) svg(root, 'line', {
          x1:at + barWidth,x2:at + band,y1:y(bar.to),y2:y(bar.to),stroke:muted,'stroke-dasharray':'4 3'
        });
      }
    });
    for (const line of lines) {
      linePoints(root,line.values,x,line.secondary ? secondary.y : y,line,line.labels || labels,line.format || format);
    }
    monthNotes.forEach((note,i) => {
      if (!note) return;
      const label = svg(root,'text',{x:x(i),y:top - 8,'text-anchor':'middle',fill:muted,'font-size':12},
        textWidth(note) * 12 / fontSize <= band ? note : '–');
      svg(label,'title',{},labels[i] + ' / ' + note);
    });
    if (highlight) {
      const {index,value,text} = highlight;
      const at = x(index);
      const labelX = Math.max(left,Math.min(right - textWidth(text),at + 9));
      svg(root,'line',{x1:at,x2:at,y1:fontSize + 10,y2:y(value),stroke:ink});
      svg(root,'circle',{cx:at,cy:y(value),r:3,fill:ink});
      svg(root,'text',{x:labelX,y:fontSize + 6,fill:ink,'font-weight':650},text);
    }
    const axisLabels = narrowLabels && Math.max(...short.map(textWidth)) > band ? narrowLabels : short;
    const stride = Math.max(1, Math.ceil((Math.max(...axisLabels.map(textWidth)) + (compact ? 9 : 14)) / band));
    axisLabels.forEach((label,i) => {
      if (label && (allLabels || i === n - 1 || (i % stride === 0 && n - 1 - i >= stride))) {
        const alignStart = tight && allLabels && i === 0 && textWidth(label) > band;
        svg(root,'text',{x:alignStart ? left : x(i),y:height - Math.ceil(fontSize * 0.43 + 5),
          'text-anchor':alignStart ? 'start' : 'middle'},label);
      }
    });
  }

  SignageChart.financePlot = plot;
  SignageChart.financeSparkline = sparkline;
  SignageChart.financeColors = {positive, negative, blue, ink, muted};
  window.SignageFinanceChartMath = {columnSegments, waterfallSegments, scale};
})(window);
