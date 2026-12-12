(function (window) {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const WIDTH = 800;
  const HEIGHT = 360;
  const FONT_SIZE = 14;
  const INK = 'var(--sv-ink, #192941)';
  const MUTED = 'var(--sv-muted, #4c5a6b)';
  const RULE = 'var(--sv-rule, #dee4ec)';
  const COLORS = ['#245589', '#985114', '#327052', '#764781',
    '#9b3e55', '#227179', '#656125', '#4d5771'];
  const DASHES = ['', '7 4', '2 4', '10 4 2 4', '12 5', '5 3 2 3', '3 3', '8 3 4 3'];
  const HATCHES = ['', 'M-4,4 L4,-4 M0,8 L8,0 M4,12 L12,4',
    'M-4,4 L4,12 M0,0 L8,8 M4,-4 L12,4', 'M0,4 H8', 'M4,0 V8',
    'M0,4 H8 M4,0 V8', 'M2,2 h1 M6,6 h1', 'M2,0 V8 M6,0 V8'];
  const numbers = new Intl.NumberFormat('ja-JP', {maximumSignificantDigits: 8});
  let plotSequence = 0;

  function svg(tag, parent, attributes, value) {
    const node = window.document.createElementNS(NS, tag);
    for (const name of Object.keys(attributes)) node.setAttribute(name, attributes[name]);
    if (value != null) node.textContent = String(value);
    if (parent) parent.appendChild(node);
    return node;
  }

  function text(parent, x, y, value, anchor = 'start', fill = MUTED) {
    return svg('text', parent, {x, y, fill, 'text-anchor': anchor}, value);
  }

  function chart(title, height) {
    const root = svg('svg', null, {
      class: 'sv-chart', width: '100%', height: '100%', viewBox: `0 0 ${WIDTH} ${height}`,
      role: 'img', 'aria-label': title, fill: INK, 'font-size': FONT_SIZE
    });
    svg('title', root, {}, title);
    return root;
  }

  function valueLabel(value, unit) {
    return Number.isFinite(value) ? numbers.format(value) + (unit ? ` ${unit}` : '') : '—';
  }

  function bounds(values, includeZero) {
    let min = includeZero ? 0 : Infinity;
    let max = includeZero ? 0 : -Infinity;
    for (const value of values) {
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    if (min === Infinity || (min === 0 && max === 0)) return [0, 1];
    if (min === max) {
      const padding = Math.abs(min) * 0.1;
      return [min - padding, max + padding];
    }
    return [min, max];
  }

  function scale([min, max], start, end) {
    const roughStep = (max - min) / 4;
    const magnitude = 10 ** Math.floor(Math.log10(roughStep));
    const step = [1, 2, 2.5, 5, 10].find(candidate => candidate >= roughStep / magnitude) * magnitude;
    const low = Math.floor(min / step);
    const high = Math.ceil(max / step);
    const ticks = Array.from({length: high - low + 1}, (_, index) => (index + low) * step);
    const position = value => start + (end - start) * (value / step - low) / (high - low);
    return {ticks, position};
  }

  function columnFills(root, series) {
    const defs = svg('defs', root, {});
    const prefix = `sv-column-${++plotSequence}-`;
    return series.map((_, index) => {
      if (!HATCHES[index]) return COLORS[index];
      const id = prefix + index;
      const pattern = svg('pattern', defs, {id, patternUnits: 'userSpaceOnUse', width: 8, height: 8});
      svg('rect', pattern, {width: 8, height: 8, fill: COLORS[index]});
      svg('path', pattern, {d: HATCHES[index], stroke: '#fff', 'stroke-width': 1.2, opacity: 0.7});
      return `url(#${id})`;
    });
  }

  function positionLegend(root, series, unit, fills) {
    const columns = Math.min(4, series.length);
    const width = (WIDTH - 40) / columns;
    series.forEach(({name, values}, index) => {
      const x = 20 + (index % columns) * width;
      const y = 20 + Math.floor(index / columns) * 24;
      const latest = values.slice().reverse().find(Number.isFinite);
      const reading = valueLabel(latest, unit);
      const label = `${name}  ${reading}`;
      if (fills) {
        svg('rect', root, {x, y: y - 13, width: 20, height: 12, fill: fills[index], class: 'sv-chart-key'});
      } else {
        svg('line', root, {
          x1: x, x2: x + 20, y1: y - 4, y2: y - 4, stroke: COLORS[index], 'stroke-width': 4,
          'stroke-dasharray': DASHES[index]
        });
      }
      const caption = text(root, x + 26, y, label, 'start', INK);
      if (label.length > Math.floor((width - 32) / 14)) {
        caption.textContent = `${name.slice(0, 6)}… ${reading}`;
      }
      svg('title', caption, {}, label);
    });
  }

  function labelWidth(label) {
    return Array.from(String(label)).reduce((width, glyph) =>
      width + (/^[\x20-\x7e]$/.test(glyph) ? FONT_SIZE * 0.65 : FONT_SIZE), 0);
  }

  function fitLabel(node, label, width) {
    if (labelWidth(label) > width) {
      node.setAttribute('textLength', width);
      node.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
  }

  function columnLabel(root, x, y, label, band) {
    const width = Math.max(1, band - 6);
    const glyphs = Array.from(String(label));
    if (glyphs.length < 2 || labelWidth(label) <= width) {
      fitLabel(text(root, x, y, label, 'middle'), label, width);
      return;
    }
    const middle = Math.ceil(glyphs.length / 2);
    const first = glyphs.slice(0, middle).join('');
    const second = glyphs.slice(middle).join('');
    const caption = text(root, x, y, null, 'middle');
    fitLabel(svg('tspan', caption, {x}, first), first, width);
    fitLabel(svg('tspan', caption, {x, dy: FONT_SIZE}, second), second, width);
  }

  function verticalFrame(root, labels, series, domain, unit, {fills, allLabels, endLabelWidth = 0} = {}) {
    const left = 65;
    const right = WIDTH - Math.max(42, endLabelWidth + 22);
    const top = endLabelWidth ? 32 : series.length > 4 ? 76 : 52;
    const bottom = HEIGHT - (allLabels ? 50 : 37);
    const y = scale(domain, bottom, top);
    const band = (right - left) / Math.max(1, labels.length);
    const span = (right - left) / Math.max(1, labels.length - 1);
    const x = index => fills || labels.length === 1 ? left + (index + 0.5) * band : left + index * span;
    if (!endLabelWidth) positionLegend(root, series, unit, fills);
    if (unit) text(root, left, top - 13, unit, 'end');
    for (const tick of y.ticks) {
      const at = y.position(tick);
      svg('line', root, {x1: left, x2: right, y1: at, y2: at, stroke: tick === 0 ? MUTED : RULE});
      text(root, left - 8, at + 5, valueLabel(tick, ''), 'end');
    }
    const stride = Math.ceil(labels.length / 8);
    labels.forEach((label, index) => {
      if (allLabels) {
        columnLabel(root, x(index), bottom + 22, label, band);
      } else if (index === labels.length - 1 || (index % stride === 0 && labels.length - 1 - index >= stride)) {
        text(root, x(index), bottom + 22, label, 'middle');
      }
    });
    return {x, y: y.position, band, right, top, bottom};
  }

  function validateSeries(labels, series) {
    if (!Array.isArray(labels) || !Array.isArray(series) || series.length < 1 || series.length > COLORS.length ||
        series.some(item => !item || !Array.isArray(item.values) || item.values.length !== labels.length)) {
      throw new TypeError('invalid_signage_chart_series');
    }
  }

  function labelEndpoints(root, ends, {right, top, bottom}, width) {
    const gap = 24;
    const labelX = right + 12;
    let previous = top - gap;
    ends.sort((a, b) => a.y - b.y).forEach(({x, y, name, color}, index) => {
      const labelY = Math.min(Math.max(y, previous + gap), bottom - (ends.length - index - 1) * gap);
      previous = labelY;
      svg('line', root, {x1: x, y1: y, x2: labelX - 3, y2: labelY, stroke: color, 'stroke-dasharray': '2 2'});
      fitLabel(text(root, labelX, labelY + 5, name, 'start', color), name, width);
    });
  }

  function line(target, {labels, series, unit = '', endLabels = false, title = '折れ線グラフ'}) {
    validateSeries(labels, series);
    const root = chart(title, HEIGHT);
    const domain = bounds(series.flatMap(item => item.values), false);
    const endLabelWidth = endLabels ? Math.min(180, Math.max(20, ...series.map(item => labelWidth(item.name)))) : 0;
    const frame = verticalFrame(root, labels, series, domain, unit, {endLabelWidth});
    const {x, y} = frame;
    const ends = [];
    series.forEach(({name, values}, index) => {
      const commands = [];
      const points = [];
      let latest;
      values.forEach((value, i) => {
        if (!Number.isFinite(value)) return;
        const point = [x(i), y(value)];
        latest = point;
        const continues = Number.isFinite(values[i - 1]);
        commands.push((continues ? 'L' : 'M') + point.join(','));
        if (!continues && !Number.isFinite(values[i + 1])) points.push(point);
      });
      const group = svg('g', root, {stroke: COLORS[index]});
      svg('title', group, {}, name);
      if (commands.length) svg('path', group, {
        d: commands.join(' '), fill: 'none', 'stroke-width': 2.5, 'stroke-dasharray': DASHES[index]
      });
      for (const [cx, cy] of points) svg('circle', group, {cx, cy, r: 3.5, fill: COLORS[index]});
      if (endLabels && latest) ends.push({x: latest[0], y: latest[1], name, color: COLORS[index]});
    });
    if (endLabels) labelEndpoints(root, ends, frame, endLabelWidth);
    target.replaceChildren(root);
    return root;
  }

  function columnSegments(series, size, stacked) {
    return Array.from({length: size}, (_, column) => {
      let positive = 0;
      let negative = 0;
      return series.map(({values}, index) => {
        const value = values[column];
        if (!Number.isFinite(value)) return null;
        const from = stacked ? (value < 0 ? negative : positive) : 0;
        const to = from + value;
        if (value < 0) negative = to;
        else positive = to;
        return {index, from, to, value};
      }).filter(Boolean);
    });
  }

  function columns(target, {labels, series, unit = '', stacked = false, allLabels = false, title = '縦棒グラフ'}) {
    validateSeries(labels, series);
    const segments = columnSegments(series, labels.length, stacked);
    const domain = bounds(segments.flatMap(column => column.map(segment => segment.to)), true);
    const root = chart(title, HEIGHT);
    const fills = columnFills(root, series);
    const {x, y, band} = verticalFrame(root, labels, series, domain, unit, {fills, allLabels});
    const groupWidth = Math.min(band * 0.8, 100);
    const width = stacked ? groupWidth : groupWidth / series.length;
    segments.forEach((column, i) => {
      for (const {index, from, to, value} of column) {
        const bar = svg('rect', root, {
          x: x(i) - groupWidth / 2 + (stacked ? 0 : index * width), y: y(Math.max(from, to)),
          width, height: Math.abs(y(to) - y(from)), fill: fills[index],
          stroke: 'var(--sv-background, #fff)', 'stroke-width': 0.7
        });
        svg('title', bar, {}, `${labels[i]} / ${series[index].name} / ${valueLabel(value, unit)}`);
      }
    });
    target.replaceChildren(root);
    return root;
  }

  function ranking(target, {items, unit = '', title = '横棒ランキング'}) {
    const rows = items.filter(item => Number.isFinite(item.value)).sort((a, b) => b.value - a.value);
    const height = Math.max(130, 65 + 32 * rows.length);
    const root = chart(title, height);
    const top = 28;
    const bottom = height - 32;
    const x = scale(bounds(rows.map(item => item.value), true), 183, WIDTH - 115);
    if (unit) text(root, WIDTH - 18, 16, unit, 'end');
    for (const tick of x.ticks) {
      const at = x.position(tick);
      svg('line', root, {x1: at, x2: at, y1: top, y2: bottom, stroke: tick === 0 ? MUTED : RULE});
      text(root, at, bottom + 21, valueLabel(tick, ''), 'middle');
    }
    const zero = x.position(0);
    rows.forEach(({label, value}, i) => {
      const y = top + 10 + i * 32;
      const at = x.position(value);
      const row = svg('g', root, {});
      svg('title', row, {}, `${label} / ${valueLabel(value, unit)}`);
      const shortLabel = String(label).length > 11 ? String(label).slice(0, 10) + '…' : label;
      text(row, 165, y + 11, shortLabel, 'end', INK);
      svg('rect', row, {x: Math.min(at, zero), y, width: Math.abs(at - zero), height: 16, fill: COLORS[0]});
      text(row, at + (value < 0 ? -6 : 6), y + 12, valueLabel(value, unit), value < 0 ? 'end' : 'start', INK);
    });
    target.replaceChildren(root);
    return root;
  }

  window.SignageChart = {line, columns, ranking};
})(window);
