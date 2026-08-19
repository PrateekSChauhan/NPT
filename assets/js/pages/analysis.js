/* Page 2 — NPT Analysis: category → sub-category → root cause drill-down,
   well / rig / asset comparison, heat matrix, benchmarking. */
window.PageAnalysis = (function () {

  const cmp = { dim: 'well', metric: 'hours' };
  const matrix = { rowDim: 'rig', colDim: 'category' };

  function render(host) {
    const v = Store.view();
    U.clear(host);

    host.appendChild(U.el('div', { class: 'page-head' }, [
      U.el('div', {}, [
        U.el('h1', { text: 'NPT Analysis' }),
        U.el('div', { class: 'sub', text: 'Drill from category to sub-category to root cause, then compare wells and rigs.' })
      ]),
      Nav.crumbs()
    ]));

    if (!v.count) {
      host.appendChild(U.el('div', { class: 'card' }, U.el('div', { class: 'empty', text: 'No NPT events in the current selection.' })));
      return;
    }

    host.appendChild(drillGrid(v));
    host.appendChild(U.el('div', { class: 'grid g-32' }, [comparisonCard(v), benchmarkCard(v)]));
    host.appendChild(matrixCard(v));
    host.appendChild(U.el('div', { class: 'grid g-2' }, [dimTrendCard(v), opSectionCard(v)]));
  }

  // --------------------------------------------------- cause drill columns ---
  /* One column per cause level present in the source. Each column is scoped by
     the levels above it, so clicking left to right narrows the population. */
  function drillGrid(v) {
    const d = Store.state.drill;
    const levels = v.levels;

    let rows = v.rows;
    const cols = levels.map(function (lvl, i) {
      const groups = U.rollup(rows, function (r) { return r[lvl.id] || '(not specified)'; }).sort(U.byHoursDesc);
      const total = U.sum(groups, function (g) { return g.hours; });
      const active = d[lvl.id];
      const parent = i > 0 ? d[levels[i - 1].id] : null;
      const node = col(
        (i + 1) + ' · ' + lvl.label,
        parent ? 'within ' + U.trunc(parent, 20) : (i ? 'all ' + levels[i - 1].label.toLowerCase() + 's' : 'click to drill'),
        groups, lvl.id, active, total, i === 0, levels.length
      );
      if (active) rows = rows.filter(function (r) { return (r[lvl.id] || '(not specified)') === active; });
      return node;
    });

    return U.el('div', { class: 'grid g-' + Math.min(3, Math.max(2, cols.length)) }, cols);
  }

  function col(title, sub, groups, levelId, activeKey, shareOf, isTop, levelCount) {
    const shown = groups.slice(0, 14);
    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: title }),
        U.el('span', { class: 'spacer' }),
        U.el('span', { class: 'card-sub', text: sub })
      ]),
      U.el('div', { class: 'card-body' }, Charts.barH(shown.map(function (g) {
        return {
          key: g.key, label: g.key, hours: g.hours, count: g.count,
          dim: activeKey ? g.key !== activeKey : false,
          color: isTop ? U.colorKey(g.key) : null
        };
      }), {
        width: levelCount > 2 ? 430 : 660, labelWidth: levelCount > 2 ? 150 : 200,
        rowHeight: 21, labelChars: levelCount > 2 ? 24 : 34, shareOf: shareOf,
        onClick: function (item) { Store.setDrill(levelId, activeKey === item.key ? null : item.key); }
      })),
      U.el('div', { class: 'card-note', text: groups.length > 14 ? 'Showing top 14 of ' + groups.length : groups.length + ' values' })
    ]);
  }

  // --------------------------------------------------------- comparison bar ---
  function comparisonCard(v) {
    const dims = [
      { id: 'well', label: 'Well' },
      { id: 'rig', label: 'Rig' },
      { id: 'field', label: 'Field' },
      { id: 'holeSection', label: 'Section' },
      { id: 'contractor', label: 'Party' }
    ].filter(function (d) { return v.rows.some(function (r) { return r[d.id]; }); });
    if (!dims.some(function (d) { return d.id === cmp.dim; })) cmp.dim = dims[0].id;

    const metrics = [
      { id: 'hours', label: 'NPT hours' },
      { id: 'count', label: 'Events' },
      { id: 'avg', label: 'Avg / event' },
      { id: 'pct', label: 'NPT %' }
    ];

    let groups = U.rollup(v.rows, function (r) { return r[cmp.dim]; });
    groups.forEach(function (g) {
      g.avg = g.hours / g.count;
      g.pct = null;
      if (cmp.dim === 'well' && Store.state.wellRef) {
        const ref = Store.state.wellRef.get(g.key);
        const tot = ref && (ref.totalHours != null ? ref.totalHours : ref.productiveHours);
        if (tot) g.pct = (g.hours / tot) * 100;
      }
    });

    const metricAvailable = cmp.metric !== 'pct' || groups.some(function (g) { return g.pct != null; });
    const metric = metricAvailable ? cmp.metric : 'hours';

    const items = groups.map(function (g) {
      const val = metric === 'hours' ? g.hours : metric === 'count' ? g.count : metric === 'avg' ? g.avg : (g.pct || 0);
      return {
        key: g.key, label: g.key, hours: val, count: g.count, _real: g.hours,
        extra: metric === 'pct' ? null : ['Avg / event', U.hrs(g.avg) + ' h']
      };
    }).sort(U.byHoursDesc).slice(0, 15);

    const fmt = metric === 'count'
      ? function (d) { return U.num(d.hours); }
      : metric === 'pct'
        ? function (d) { return U.pct(d.hours); }
        : function (d) { return U.hrs(d.hours) + ' h'; };

    const avgLine = items.length ? U.sum(items, function (i) { return i.hours; }) / items.length : 0;

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'Comparison' }),
        U.el('span', { class: 'spacer' }),
        U.el('div', { class: 'seg' }, dims.map(function (d) {
          return U.el('button', {
            class: cmp.dim === d.id ? 'is-active' : '', text: d.label,
            onclick: function () { cmp.dim = d.id; Store.emit('grain'); }
          });
        })),
        U.el('div', { class: 'seg' }, metrics.map(function (m) {
          return U.el('button', {
            class: metric === m.id ? 'is-active' : '', text: m.label,
            onclick: function () { cmp.metric = m.id; Store.emit('grain'); }
          });
        }))
      ]),
      U.el('div', { class: 'card-body' }, Charts.barH(items, {
        width: 560, labelWidth: 140, rowHeight: 21, valueFmt: fmt,
        color: 'var(--c2)',
        onClick: function (item) { Store.toggleDim(cmp.dim, item.key); }
      })),
      U.el('div', { class: 'card-note', text: (metricAvailable ? '' : 'NPT % needs well operating hours — showing NPT hours instead. ') + 'Average across shown: ' + (metric === 'count' ? U.num(avgLine, 1) : metric === 'pct' ? U.pct(avgLine) : U.hrs(avgLine) + ' h') })
    ]);
  }

  // ---------------------------------------------------------- benchmarking ---
  function benchmarkCard(v) {
    const dim = v.rows.some(function (r) { return r.rig; }) ? 'rig' : 'well';
    const groups = U.rollup(v.rows, function (r) { return r[dim]; });
    const items = groups.map(function (g) {
      return {
        key: g.key, x: g.count, y: g.hours, r: 4 + Math.min(7, (g.hours / g.count) / 6),
        rows: [
          ['NPT hours', U.hrs(g.hours)],
          ['Events', U.num(g.count)],
          ['Avg / event', U.hrs(g.hours / g.count) + ' h'],
          ['Top cause', (U.rollup(g.rows, function (r) { return r.rootCause || r.category; }).sort(U.byHoursDesc)[0] || {}).key || '–']
        ]
      };
    });

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'Benchmarking — ' + (dim === 'rig' ? 'rigs' : 'wells') }),
        U.el('span', { class: 'spacer' }),
        U.el('span', { class: 'card-sub', text: 'red = above median on both axes' })
      ]),
      U.el('div', { class: 'card-body' }, Charts.scatter(items, {
        width: 480, height: 258, xLabel: 'number of NPT events',
        onClick: function (d) { Store.toggleDim(dim, d.key); }
      })),
      U.el('div', { class: 'card-note', text: 'Bubble size = average duration per event. Upper-right quadrant is where corrective action pays back most.' })
    ]);
  }

  // ------------------------------------------------------------ heat matrix ---
  function matrixCard(v) {
    const dimOpts = [
      { id: 'rig', label: 'Rig' }, { id: 'well', label: 'Well' }, { id: 'field', label: 'Field' },
      { id: 'operation', label: 'Operation' }, { id: 'holeSection', label: 'Section' },
      { id: 'category', label: 'Category' }, { id: 'subCategory', label: 'Sub-category' },
      { id: 'contractor', label: 'Party' }
    ].filter(function (d) { return v.rows.some(function (r) { return r[d.id]; }); });

    if (!dimOpts.some(function (d) { return d.id === matrix.rowDim; })) matrix.rowDim = dimOpts[0].id;
    if (!dimOpts.some(function (d) { return d.id === matrix.colDim; })) matrix.colDim = dimOpts[Math.min(1, dimOpts.length - 1)].id;

    const rowKeys = U.rollup(v.rows, function (r) { return r[matrix.rowDim]; }).sort(U.byHoursDesc).slice(0, 16);
    const colKeys = U.rollup(v.rows, function (r) { return r[matrix.colDim]; }).sort(U.byHoursDesc).slice(0, 12);

    const cellMap = new Map();
    v.rows.forEach(function (r) {
      const k = r[matrix.rowDim] + '\u0001' + r[matrix.colDim];
      const c = cellMap.get(k) || { hours: 0, count: 0 };
      c.hours += r.duration; c.count += 1;
      cellMap.set(k, c);
    });

    let maxCell = 0;
    rowKeys.forEach(function (rk) {
      colKeys.forEach(function (ck) {
        const c = cellMap.get(rk.key + '\u0001' + ck.key);
        if (c) maxCell = Math.max(maxCell, c.hours);
      });
    });

    const table = U.el('table');
    const thead = U.el('thead', {}, U.el('tr', {}, [U.el('th', { class: 'rowhead', text: '' })].concat(
      colKeys.map(function (ck) { return U.el('th', { class: 'rowhead', text: U.trunc(ck.key, 16), title: ck.key }); })
    ).concat([U.el('th', { class: 'rowhead num', text: 'Total' })])));
    table.appendChild(thead);

    const tbody = U.el('tbody');
    rowKeys.forEach(function (rk) {
      const tr = U.el('tr', {}, [U.el('th', { class: 'rowhead', text: U.trunc(rk.key, 20), title: rk.key })]);
      colKeys.forEach(function (ck) {
        const c = cellMap.get(rk.key + '\u0001' + ck.key);
        const h = c ? c.hours : 0;
        const t = maxCell ? h / maxCell : 0;
        const td = U.el('td', {
          class: 'cell',
          style: 'background:' + heatColor(t) + ';color:' + (t > 0.55 ? '#fff' : 'var(--text-dim)'),
          text: h ? U.hrs(h) : ''
        });
        if (c) {
          U.hover(td, function () {
            return U.tipRows(rk.key + '  ·  ' + ck.key, [
              ['NPT hours', U.hrs(h)], ['Events', U.num(c.count)],
              ['Share of total', U.pct((h / v.hours) * 100)]
            ]);
          });
          td.style.cursor = 'pointer';
          td.addEventListener('click', function () {
            U.untip();
            Store.setDim(matrix.rowDim, [rk.key]);
            Store.setDim(matrix.colDim, [ck.key]);
          });
        }
        tr.appendChild(td);
      });
      tr.appendChild(U.el('td', { class: 'cell num', style: 'font-weight:600', text: U.hrs(rk.hours) }));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    const sel = function (which) {
      const s = U.el('select', { style: 'width:auto' });
      dimOpts.forEach(function (d) {
        s.appendChild(U.el('option', { value: d.id, text: d.label, selected: matrix[which] === d.id ? true : null }));
      });
      s.addEventListener('change', function () { matrix[which] = s.value; Store.emit('grain'); });
      return s;
    };

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'NPT heat matrix (hours)' }),
        U.el('span', { class: 'spacer' }),
        U.el('span', { class: 'card-sub', text: 'rows' }), sel('rowDim'),
        U.el('span', { class: 'card-sub', text: 'columns' }), sel('colDim')
      ]),
      U.el('div', { class: 'card-body matrix' }, table),
      U.el('div', { class: 'card-note', text: 'Click a cell to filter both dimensions. Darker = more NPT hours.' })
    ]);
  }

  function heatColor(t) {
    if (t <= 0) return 'var(--panel-2)';
    // pale -> accent orange -> deep red
    const stops = [[36, 42, 52], [240, 130, 30], [180, 30, 30]];
    const p = t < 0.6 ? t / 0.6 : (t - 0.6) / 0.4;
    const a = t < 0.6 ? stops[0] : stops[1];
    const b = t < 0.6 ? stops[1] : stops[2];
    const c = a.map(function (x, i) { return Math.round(x + (b[i] - x) * p); });
    return 'rgb(' + c.join(',') + ')';
  }

  // ------------------------------------------------------- trend by dimension ---
  const trendDim = { id: 'category', top: 4 };

  function dimTrendCard(v) {
    const dims = [
      { id: 'category', label: 'Category' }, { id: 'rig', label: 'Rig' },
      { id: 'field', label: 'Field' }, { id: 'operation', label: 'Operation' },
      { id: 'classification', label: 'Planned' }, { id: 'avoidability', label: 'Avoidable' }
    ].filter(function (d) { return v.rows.some(function (r) { return r[d.id]; }); });
    if (!dims.some(function (d) { return d.id === trendDim.id; })) trendDim.id = dims[0].id;

    const top = U.rollup(v.rows, function (r) { return r[trendDim.id]; }).sort(U.byHoursDesc)
      .slice(0, trendDim.top).map(function (g) { return g.key; });
    const buckets = v.trend;

    const series = top.map(function (k, i) {
      return {
        name: k, color: trendDim.id === 'category' ? U.colorKey(k) : U.colorFor(i),
        points: buckets.map(function (b) {
          const rows = b.rows.filter(function (r) { return r[trendDim.id] === k; });
          return { label: b.label, value: U.sum(rows, function (r) { return r.duration; }), meta: [['Events', U.num(rows.length)]] };
        })
      };
    });

    const body = U.el('div', { class: 'card-body' });
    if (series.length && buckets.length) {
      body.appendChild(Charts.line(series, { width: 560, height: 224, maxTicks: 10 }));
      body.appendChild(Charts.legend(series.map(function (s) { return { key: s.name, color: s.color }; }),
        function (d) { Store.toggleDim(trendDim.id, d.key); }));
    } else {
      body.appendChild(U.el('div', { class: 'empty', text: 'Not enough periods to draw a trend.' }));
    }

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'Trend by ' + trendDim.id.replace(/([A-Z])/g, ' $1').toLowerCase() }),
        U.el('span', { class: 'spacer' }),
        U.el('div', { class: 'seg' }, dims.map(function (d) {
          return U.el('button', {
            class: trendDim.id === d.id ? 'is-active' : '', text: d.label,
            onclick: function () { trendDim.id = d.id; Store.emit('grain'); }
          });
        }))
      ]),
      body
    ]);
  }

  // ------------------------------------------------- operation / section mix ---
  function opSectionCard(v) {
    const hasOp = v.rows.some(function (r) { return r.operation; });
    const hasSec = v.rows.some(function (r) { return r.holeSection; });
    const dimId = hasSec ? 'holeSection' : hasOp ? 'operation' : 'category';
    const groups = U.rollup(v.rows, function (r) { return r[dimId] || '(blank)'; }).sort(U.byHoursDesc);

    // stacked by top categories within each section
    const topCats = v.cats.slice(0, 5).map(function (c) { return c.key; });
    const points = groups.slice(0, 8).map(function (g) {
      const parts = topCats.map(function (c) {
        return { key: c, value: U.sum(g.rows.filter(function (r) { return r.category === c; }), function (r) { return r.duration; }) };
      });
      const other = g.hours - U.sum(parts, function (p) { return p.value; });
      if (other > 0.01) parts.push({ key: 'Other', value: other, color: 'var(--c8)' });
      return { key: g.key, label: U.trunc(g.key, 11), tipLabel: g.key, hours: g.hours, count: g.count, parts: parts };
    });

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: (dimId === 'holeSection' ? 'Hole section' : dimId === 'operation' ? 'Operation' : 'Category') + ' profile' }),
        U.el('span', { class: 'spacer' }),
        U.el('span', { class: 'card-sub', text: 'stacked by category' })
      ]),
      U.el('div', { class: 'card-body' }, [
        Charts.column(points, {
          width: 560, height: 224, maxBarWidth: 52,
          onClick: function (p) { Store.toggleDim(dimId, p.key); }
        }),
        Charts.legend(topCats.map(function (c) { return { key: c }; }).concat([{ key: 'Other', color: 'var(--c8)' }]))
      ])
    ]);
  }

  return { render: render };
})();
