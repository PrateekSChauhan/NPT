/* Dependency-free SVG charts: horizontal bar, column (stacked), line/area,
   Pareto combo and donut. Every chart supports click callbacks so the pages
   can cross-filter and drill down. */
window.Charts = (function () {
  const S = U.svgEl;

  function root(w, h) {
    const svg = S('svg', {
      class: 'chart', viewBox: '0 0 ' + w + ' ' + h,
      preserveAspectRatio: 'xMinYMin meet', height: h
    });
    return svg;
  }

  function yGrid(g, x0, x1, scale, max, step, fmt) {
    for (let v = 0; v <= max + 1e-9; v += step) {
      const y = scale(v);
      g.appendChild(S('line', { class: 'grid-line', x1: x0, x2: x1, y1: y, y2: y }));
      g.appendChild(S('text', { x: x0 - 6, y: y + 3.5, 'text-anchor': 'end', text: fmt ? fmt(v) : U.num(v) }));
    }
  }

  /* ------------------------------------------------------- horizontal bar --
     items: [{key,label?,hours,count,color?,dim?}]  */
  function barH(items, opt) {
    opt = opt || {};
    const labelW = opt.labelWidth || 132;
    const rowH = opt.rowHeight || 22;
    const gap = 5;
    const w = opt.width || 620;
    const valW = 62;
    const h = Math.max(items.length * rowH + 6, 30);
    const svg = root(w, h);
    if (!items.length) return svg;

    const max = Math.max.apply(null, items.map(function (d) { return d.hours; })) || 1;
    const barW = w - labelW - valW - 8;

    items.forEach(function (d, i) {
      const y = i * rowH + 2;
      const bw = Math.max(1, (d.hours / max) * barW);
      const color = d.color || opt.color || U.colorKey(d.key);

      svg.appendChild(S('text', {
        x: labelW - 8, y: y + rowH / 2 + 1, 'text-anchor': 'end',
        class: 'lbl-strong', text: U.trunc(d.label || d.key, opt.labelChars || 22)
      }));

      const g = S('g', { class: 'bar' + (d.dim ? ' is-dim' : '') });
      g.appendChild(S('rect', {
        x: labelW, y: y + 2, width: barW, height: rowH - gap, rx: 3,
        fill: 'var(--line-soft)', opacity: 0.55
      }));
      g.appendChild(S('rect', { x: labelW, y: y + 2, width: bw, height: rowH - gap, rx: 3, fill: color }));
      g.appendChild(S('rect', { x: 0, y: y, width: w, height: rowH, fill: 'transparent' }));
      U.hover(g, function () {
        return U.tipRows(d.label || d.key, [
          ['NPT hours', U.hrs(d.hours)],
          ['NPT days', U.num(U.days(d.hours), 1)],
          ['Events', U.num(d.count)],
          d.extra ? d.extra : null,
          opt.shareOf ? ['Share', U.pct((d.hours / opt.shareOf) * 100)] : null
        ].filter(Boolean));
      });
      if (opt.onClick) {
        g.style.cursor = 'pointer';
        g.addEventListener('click', function () { U.untip(); opt.onClick(d); });
      }
      svg.appendChild(g);

      svg.appendChild(S('text', {
        x: w - 4, y: y + rowH / 2 + 1, 'text-anchor': 'end', class: 'val-label',
        text: opt.valueFmt ? opt.valueFmt(d) : U.hrs(d.hours) + ' h'
      }));
    });
    return svg;
  }

  /* ------------------------------------------------------- column / stack --
     points: [{key,label,hours,count,parts?:[{key,value}]}] */
  function column(points, opt) {
    opt = opt || {};
    const w = opt.width || 620;
    const h = opt.height || 210;
    const padL = 44, padR = 8, padT = 10, padB = 26;
    const svg = root(w, h);
    if (!points.length) return svg;

    const totals = points.map(function (p) { return p.hours; });
    const ns = U.niceScale(Math.max.apply(null, totals), 4);
    const y = function (v) { return padT + (h - padT - padB) * (1 - v / ns.max); };
    yGrid(svg, padL, w - padR, y, ns.max, ns.step, opt.yFmt);

    const slot = (w - padL - padR) / points.length;
    const bw = Math.min(opt.maxBarWidth || 46, slot * 0.68);

    points.forEach(function (p, i) {
      const cx = padL + slot * (i + 0.5);
      const x = cx - bw / 2;
      const g = S('g', { class: 'bar' });

      if (p.parts && p.parts.length) {
        let acc = 0;
        p.parts.forEach(function (part) {
          if (part.value <= 0) return;
          const yTop = y(acc + part.value), yBot = y(acc);
          g.appendChild(S('rect', {
            x: x, y: yTop, width: bw, height: Math.max(0.5, yBot - yTop),
            fill: part.color || U.colorKey(part.key)
          }));
          acc += part.value;
        });
      } else {
        const yTop = y(p.hours);
        g.appendChild(S('rect', {
          x: x, y: yTop, width: bw, height: Math.max(0.5, y(0) - yTop), rx: 2,
          fill: opt.color || 'var(--accent)'
        }));
      }
      g.appendChild(S('rect', { x: cx - slot / 2, y: padT, width: slot, height: h - padT - padB, fill: 'transparent' }));
      U.hover(g, function () {
        const rows = [['NPT hours', U.hrs(p.hours)], ['Events', U.num(p.count)]];
        if (p.parts) {
          p.parts.slice().sort(function (a, b) { return b.value - a.value; }).slice(0, 6)
            .forEach(function (pp) { if (pp.value > 0) rows.push([pp.key, U.hrs(pp.value) + ' h']); });
        }
        if (p.extraRows) p.extraRows.forEach(function (r) { rows.push(r); });
        return U.tipRows(p.tipLabel || p.label, rows);
      });
      if (opt.onClick) {
        g.style.cursor = 'pointer';
        g.addEventListener('click', function () { U.untip(); opt.onClick(p); });
      }
      svg.appendChild(g);

      const everyN = Math.ceil(points.length / (opt.maxTicks || 14));
      if (i % everyN === 0) {
        svg.appendChild(S('text', {
          x: cx, y: h - padB + 14, 'text-anchor': 'middle', text: p.label
        }));
      }
    });

    // optional average reference line
    if (opt.refValue != null && opt.refValue > 0 && opt.refValue <= ns.max) {
      svg.appendChild(S('line', {
        class: 'ref-line', x1: padL, x2: w - padR, y1: y(opt.refValue), y2: y(opt.refValue)
      }));
      svg.appendChild(S('text', {
        x: w - padR, y: y(opt.refValue) - 4, 'text-anchor': 'end',
        text: (opt.refLabel || 'avg') + ' ' + U.hrs(opt.refValue)
      }));
    }

    // optional secondary line (e.g. NPT %) on right axis
    if (opt.line && opt.line.length === points.length) {
      const lmax = U.niceScale(Math.max.apply(null, opt.line.concat([0.001])), 3).max;
      const ly = function (v) { return padT + (h - padT - padB) * (1 - v / lmax); };
      const path = opt.line.map(function (v, i) {
        return (i ? 'L' : 'M') + (padL + slot * (i + 0.5)) + ' ' + ly(v);
      }).join(' ');
      svg.appendChild(S('path', { class: 'series-line', d: path, stroke: 'var(--c5)' }));
      opt.line.forEach(function (v, i) {
        const c = S('circle', { class: 'point', cx: padL + slot * (i + 0.5), cy: ly(v), r: 2.6, fill: 'var(--c5)' });
        U.hover(c, function () { return U.tipRows(points[i].label, [[opt.lineLabel || 'value', U.pct(v)]]); });
        svg.appendChild(c);
      });
    }
    return svg;
  }

  /* ----------------------------------------------------------------- line --
     series: [{name,color,points:[{label,value,meta}]}] shares one x axis */
  function line(series, opt) {
    opt = opt || {};
    const w = opt.width || 620;
    const h = opt.height || 210;
    const padL = 44, padR = 10, padT = 10, padB = 26;
    const svg = root(w, h);
    const n = series.length ? series[0].points.length : 0;
    if (!n) return svg;

    let max = 0;
    series.forEach(function (s) { s.points.forEach(function (p) { max = Math.max(max, p.value); }); });
    const ns = U.niceScale(max, 4);
    const y = function (v) { return padT + (h - padT - padB) * (1 - v / ns.max); };
    yGrid(svg, padL, w - padR, y, ns.max, ns.step, opt.yFmt);

    const step = n > 1 ? (w - padL - padR) / (n - 1) : 0;
    const x = function (i) { return n > 1 ? padL + step * i : (padL + w - padR) / 2; };

    series.forEach(function (s, si) {
      const color = s.color || U.colorFor(si);
      const d = s.points.map(function (p, i) { return (i ? 'L' : 'M') + x(i) + ' ' + y(p.value); }).join(' ');
      if (opt.area && series.length === 1) {
        svg.appendChild(S('path', {
          class: 'area', fill: color,
          d: d + ' L' + x(n - 1) + ' ' + y(0) + ' L' + x(0) + ' ' + y(0) + ' Z'
        }));
      }
      svg.appendChild(S('path', { class: 'series-line', d: d, stroke: color }));
      s.points.forEach(function (p, i) {
        const c = S('circle', { class: 'point', cx: x(i), cy: y(p.value), r: 3, fill: color });
        U.hover(c, function () {
          const rows = [[s.name, (opt.valFmt || U.hrs)(p.value)]];
          if (p.meta) p.meta.forEach(function (m) { rows.push(m); });
          return U.tipRows(p.label, rows);
        });
        if (opt.onClick) {
          c.style.cursor = 'pointer';
          c.addEventListener('click', function () { U.untip(); opt.onClick(p, i); });
        }
        svg.appendChild(c);
      });
    });

    const everyN = Math.ceil(n / (opt.maxTicks || 12));
    series[0].points.forEach(function (p, i) {
      if (i % everyN === 0) svg.appendChild(S('text', { x: x(i), y: h - padB + 14, 'text-anchor': 'middle', text: p.label }));
    });
    return svg;
  }

  /* --------------------------------------------------------------- pareto --
     bars sorted desc + cumulative % line + 80% guide */
  function paretoChart(items, opt) {
    opt = opt || {};
    const w = opt.width || 640;
    const h = opt.height || 268;
    const padL = 46, padR = 40, padT = 12, padB = opt.padB || 66;
    const svg = root(w, h);
    if (!items.length) return svg;

    const ns = U.niceScale(items[0].hours, 4);
    const y = function (v) { return padT + (h - padT - padB) * (1 - v / ns.max); };
    const y2 = function (v) { return padT + (h - padT - padB) * (1 - v / 100); };
    yGrid(svg, padL, w - padR, y, ns.max, ns.step, opt.yFmt);

    // right axis 0-100%
    [0, 25, 50, 75, 100].forEach(function (v) {
      svg.appendChild(S('text', { x: w - padR + 6, y: y2(v) + 3.5, 'text-anchor': 'start', text: v + '%' }));
    });
    svg.appendChild(S('line', { class: 'ref-line', x1: padL, x2: w - padR, y1: y2(80), y2: y2(80) }));
    svg.appendChild(S('text', { x: padL + 3, y: y2(80) - 4, text: '80% line' }));

    const slot = (w - padL - padR) / items.length;
    const bw = Math.min(38, slot * 0.7);

    items.forEach(function (d, i) {
      const cx = padL + slot * (i + 0.5);
      const g = S('g', { class: 'bar' + (d.dim ? ' is-dim' : '') });
      const yTop = y(d.hours);
      g.appendChild(S('rect', {
        x: cx - bw / 2, y: yTop, width: bw, height: Math.max(0.5, y(0) - yTop), rx: 2,
        fill: d.cum <= 80 ? (d.color || 'var(--accent)') : 'var(--c8)'
      }));
      g.appendChild(S('rect', { x: cx - slot / 2, y: padT, width: slot, height: h - padT - padB, fill: 'transparent' }));
      U.hover(g, function () {
        return U.tipRows(d.label || d.key, [
          ['NPT hours', U.hrs(d.hours)],
          ['Events', U.num(d.count)],
          ['Share', U.pct(d.share)],
          ['Cumulative', U.pct(d.cum)]
        ]);
      });
      if (opt.onClick) {
        g.style.cursor = 'pointer';
        g.addEventListener('click', function () { U.untip(); opt.onClick(d); });
      }
      svg.appendChild(g);

      const t = S('text', {
        x: cx, y: h - padB + 12, 'text-anchor': 'end',
        transform: 'rotate(-38 ' + cx + ' ' + (h - padB + 12) + ')',
        text: U.trunc(d.label || d.key, opt.labelChars || 20)
      });
      svg.appendChild(t);
    });

    const path = items.map(function (d, i) {
      return (i ? 'L' : 'M') + (padL + slot * (i + 0.5)) + ' ' + y2(d.cum);
    }).join(' ');
    svg.appendChild(S('path', { class: 'cum-line', d: path }));
    items.forEach(function (d, i) {
      const c = S('circle', { class: 'point', cx: padL + slot * (i + 0.5), cy: y2(d.cum), r: 2.6, fill: 'var(--c5)' });
      U.hover(c, function () { return U.tipRows(d.label || d.key, [['Cumulative', U.pct(d.cum)]]); });
      svg.appendChild(c);
    });
    return svg;
  }

  /* ---------------------------------------------------------------- donut -- */
  function donut(items, opt) {
    opt = opt || {};
    const size = opt.size || 170;
    const svg = root(size, size);
    const total = U.sum(items, function (d) { return d.hours; });
    const cx = size / 2, cy = size / 2, r = size / 2 - 4, ir = r * (opt.inner || 0.62);
    if (!total) return svg;

    let a0 = -Math.PI / 2;
    items.forEach(function (d, i) {
      const frac = d.hours / total;
      const a1 = a0 + frac * Math.PI * 2;
      const large = frac > 0.5 ? 1 : 0;
      const p = ['M', cx + r * Math.cos(a0), cy + r * Math.sin(a0),
        'A', r, r, 0, large, 1, cx + r * Math.cos(a1), cy + r * Math.sin(a1),
        'L', cx + ir * Math.cos(a1), cy + ir * Math.sin(a1),
        'A', ir, ir, 0, large, 0, cx + ir * Math.cos(a0), cy + ir * Math.sin(a0), 'Z'].join(' ');
      const seg = S('path', { class: 'bar', d: p, fill: d.color || U.colorKey(d.key) });
      U.hover(seg, function () {
        return U.tipRows(d.label || d.key, [
          ['NPT hours', U.hrs(d.hours)], ['Events', U.num(d.count)], ['Share', U.pct(frac * 100)]
        ]);
      });
      if (opt.onClick) {
        seg.style.cursor = 'pointer';
        seg.addEventListener('click', function () { U.untip(); opt.onClick(d); });
      }
      svg.appendChild(seg);
      a0 = a1;
    });

    svg.appendChild(S('text', {
      x: cx, y: cy - 2, 'text-anchor': 'middle', class: 'lbl-strong',
      style: 'font-size:15px;font-weight:650', text: opt.centerValue || U.hrs(total)
    }));
    svg.appendChild(S('text', { x: cx, y: cy + 13, 'text-anchor': 'middle', text: opt.centerLabel || 'hours' }));
    return svg;
  }

  function legend(items, onClick) {
    return U.el('div', { class: 'legend' }, items.map(function (d) {
      const node = U.el('div', { class: 'legend-item' }, [
        U.el('span', { class: 'legend-swatch', style: 'background:' + (d.color || U.colorKey(d.key)) }),
        U.trunc(d.label || d.key, 26)
      ]);
      if (onClick) {
        node.style.cursor = 'pointer';
        node.addEventListener('click', function () { onClick(d); });
      }
      return node;
    }));
  }

  /** Scatter for benchmarking: x = events, y = hours, r = avg. */
  function scatter(items, opt) {
    opt = opt || {};
    const w = opt.width || 620, h = opt.height || 250;
    const padL = 46, padR = 14, padT = 12, padB = 32;
    const svg = root(w, h);
    if (!items.length) return svg;

    const xs = U.niceScale(Math.max.apply(null, items.map(function (d) { return d.x; })), 4);
    const ys = U.niceScale(Math.max.apply(null, items.map(function (d) { return d.y; })), 4);
    const X = function (v) { return padL + (w - padL - padR) * (v / xs.max); };
    const Y = function (v) { return padT + (h - padT - padB) * (1 - v / ys.max); };
    yGrid(svg, padL, w - padR, Y, ys.max, ys.step, opt.yFmt);
    for (let v = 0; v <= xs.max + 1e-9; v += xs.step) {
      svg.appendChild(S('text', { x: X(v), y: h - padB + 14, 'text-anchor': 'middle', text: U.num(v) }));
    }
    svg.appendChild(S('text', {
      x: (padL + w - padR) / 2, y: h - 3, 'text-anchor': 'middle', text: opt.xLabel || ''
    }));

    // quadrant guides at medians
    const mx = median(items.map(function (d) { return d.x; }));
    const my = median(items.map(function (d) { return d.y; }));
    svg.appendChild(S('line', { class: 'grid-line', x1: X(mx), x2: X(mx), y1: padT, y2: h - padB }));
    svg.appendChild(S('line', { class: 'grid-line', x1: padL, x2: w - padR, y1: Y(my), y2: Y(my) }));

    items.forEach(function (d) {
      const worst = d.x > mx && d.y > my;
      const c = S('circle', {
        class: 'point', cx: X(d.x), cy: Y(d.y), r: d.r || 5,
        fill: worst ? 'var(--bad)' : 'var(--info)', opacity: 0.82
      });
      U.hover(c, function () { return U.tipRows(d.key, d.rows || []); });
      if (opt.onClick) {
        c.style.cursor = 'pointer';
        c.addEventListener('click', function () { U.untip(); opt.onClick(d); });
      }
      svg.appendChild(c);
    });
    return svg;
  }

  function median(a) {
    const s = a.slice().sort(function (x, y) { return x - y; });
    if (!s.length) return 0;
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  return {
    barH: barH, column: column, line: line, pareto: paretoChart,
    donut: donut, legend: legend, scatter: scatter, median: median
  };
})();
