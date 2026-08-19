/* Page 1 — NPT Overview: KPI cards, trend, Pareto, top contributors, insights. */
window.PageOverview = (function () {

  function render(host) {
    const v = Store.view();
    U.clear(host);

    host.appendChild(U.el('div', { class: 'page-head' }, [
      U.el('div', {}, [
        U.el('h1', { text: 'NPT Overview' }),
        U.el('div', { class: 'sub', text: scopeText(v) })
      ]),
      Nav.crumbs()
    ]));

    if (!v.count) { host.appendChild(emptyCard()); return; }

    host.appendChild(kpis(v));

    host.appendChild(U.el('div', { class: 'grid g-23' }, [
      trendCard(v),
      splitCard(v)
    ]));

    host.appendChild(U.el('div', { class: 'grid g-32' }, [
      paretoCard(v),
      insightsCard(v)
    ]));

    host.appendChild(U.el('div', { class: 'grid g-3' }, [
      rankCard('Top NPT categories', v.cats, 'category', v.hours),
      rankCard('Top wells by NPT', v.wells, 'well', v.hours),
      rankCard('Top rigs by NPT', v.rigs, 'rig', v.hours)
    ]));

    host.appendChild(coverageCard(v));
  }

  /* Which analysis dimensions the loaded file actually supports. Makes the gaps
     explicit instead of silently rendering empty visuals. */
  const COVERAGE = [
    { id: 'field', label: 'Field / asset' },
    { id: 'rig', label: 'Rig' },
    { id: 'well', label: 'Well' },
    { id: 'category', label: 'Category' },
    { id: 'subCategory', label: 'Sub-category' },
    { id: 'rootCause', label: 'Root cause' },
    { id: 'operation', label: 'Operation / phase' },
    { id: 'holeSection', label: 'Hole section' },
    { id: 'depth', label: 'Depth' },
    { id: 'start', label: 'Start / end time' },
    { id: 'classification', label: 'Planned vs unplanned' },
    { id: 'avoidability', label: 'Avoidable vs unavoidable' },
    { id: 'contractor', label: 'Contractor' },
    { id: 'responsibleParty', label: 'Accountable party' },
    { id: 'remarks', label: 'Remarks' }
  ];

  function coverageCard(v) {
    const rows = Store.state.rows;
    const n = rows.length || 1;
    const present = [], missing = [];
    COVERAGE.forEach(function (c) {
      const hits = rows.reduce(function (a, r) {
        return a + (r[c.id] != null && r[c.id] !== '' ? 1 : 0);
      }, 0);
      (hits ? present : missing).push({ label: c.label, pct: (hits / n) * 100 });
    });

    const joined = (Store.state.enriched || []).map(function (e) {
      return e.name + ' → ' + e.attrs.join(', ');
    });

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'Data coverage' }),
        U.el('span', { class: 'spacer' }),
        U.el('span', { class: 'card-sub', text: present.length + ' of ' + COVERAGE.length + ' analysis fields available' })
      ]),
      U.el('div', { class: 'card-body' }, [
        U.el('div', { class: 'chips' }, present.map(function (p) {
          return U.el('span', {
            class: 'tag ' + (p.pct > 99.5 ? 'tag-green' : 'tag-amber'),
            text: p.label + (p.pct > 99.5 ? '' : ' ' + U.pct(p.pct, 0)),
            title: U.pct(p.pct, 1) + ' of rows populated'
          });
        }).concat(missing.map(function (m) {
          return U.el('span', { class: 'tag tag-grey', text: m.label, title: 'not present in the source file' });
        }))),
        joined.length ? U.el('div', { class: 'hint', style: 'margin-top:9px',
          text: 'Joined from reference sheets — ' + joined.join('  ·  ') }) : null,
        missing.length ? U.el('div', { class: 'hint', style: 'margin-top:5px',
          text: 'Greyed fields are absent from the source, so the related PRD views stay hidden rather than showing empty charts. Add the columns and reload to switch them on.' }) : null
      ])
    ]);
  }

  function scopeText(v) {
    const s = Store.state;
    const bits = [];
    if (s.dateFrom && s.dateTo) bits.push(U.fmtDate(U.parseDate(s.dateFrom)) + ' – ' + U.fmtDate(U.parseDate(s.dateTo)));
    bits.push(U.num(v.count) + ' events');
    bits.push(v.wellCount + ' wells');
    if (v.rigCount) bits.push(v.rigCount + ' rigs');
    return bits.join('  ·  ');
  }

  function emptyCard() {
    return U.el('div', { class: 'card' }, U.el('div', { class: 'empty' },
      'No NPT events match the current filters. Widen the date range or reset the filters.'));
  }

  // ------------------------------------------------------------------ KPIs ---
  function kpi(label, value, foot, tone, isText) {
    return U.el('div', { class: 'kpi' + (tone ? ' k-' + tone : '') }, [
      U.el('div', { class: 'kpi-label', text: label }),
      U.el('div', { class: 'kpi-value' + (isText ? ' is-text' : ''), text: value }),
      foot ? U.el('div', { class: 'kpi-foot', html: foot }) : null
    ]);
  }

  function deltaHtml(cur, prevVal, prev) {
    if (prevVal == null || !prevVal) return '<span class="delta flat">no prior period</span>';
    const d = ((cur - prevVal) / prevVal) * 100;
    const cls = Math.abs(d) < 1 ? 'flat' : (d > 0 ? 'up' : 'down');
    const arrow = Math.abs(d) < 1 ? '±' : (d > 0 ? '▲' : '▼');
    return '<span class="delta ' + cls + '">' + arrow + ' ' + Math.abs(d).toFixed(1) + '%</span> vs ' +
      U.esc(prev && prev.label ? prev.label : 'prior period');
  }

  function kpis(v) {
    const prev = v.prev;
    const topCat = v.cats[0];
    const topCause = v.causes.filter(function (c) { return c.key; })[0];
    const worstWell = v.wells[0];
    const worstRig = v.rigs.filter(function (r) { return r.key; })[0];
    const unplanned = U.sum(v.rows.filter(function (r) { return r.classification === 'Unplanned'; }), function (r) { return r.duration; });
    const avoidable = U.sum(v.rows.filter(function (r) { return r.avoidability === 'Avoidable'; }), function (r) { return r.duration; });
    const hasClass = v.rows.some(function (r) { return r.classification; });
    const hasAvoid = v.rows.some(function (r) { return r.avoidability; });

    const cards = [
      kpi('Total NPT', U.hrs(v.hours) + ' h',
        U.num(U.days(v.hours), 1) + ' days · ' + deltaHtml(v.hours, prev && prev.hours, prev), 'bad'),
      kpi('NPT %', v.nptPct ? U.pct(v.nptPct.pct) : 'n/a',
        v.nptPct
          ? v.nptPct.label + ' (' + U.num(U.days(v.nptPct.denom), 0) + ' days)'
          : 'no time basis in source', v.nptPct && v.nptPct.pct > 15 ? 'bad' : 'warn'),
      kpi('NPT events', U.num(v.count), deltaHtml(v.count, prev && prev.count, prev), 'info'),
      kpi('Avg NPT / event', U.hrs(v.avg) + ' h',
        'median ' + U.hrs(v.median) + ' h · max ' + U.hrs(v.max) + ' h', 'info'),
      kpi('Top category', topCat ? topCat.key : '–',
        topCat ? U.hrs(topCat.hours) + ' h · ' + U.pct((topCat.hours / v.hours) * 100) + ' of NPT' : '', 'warn', true),
      kpi('Top ' + v.causeLevel.label.toLowerCase(), topCause ? U.trunc(topCause.key, 34) : '–',
        topCause ? U.hrs(topCause.hours) + ' h · ' + topCause.count + ' events' : '', 'warn', true),
      kpi('Worst well', worstWell ? worstWell.key : '–',
        worstWell ? U.hrs(worstWell.hours) + ' h · ' + worstWell.count + ' events' : '', 'bad', true),
      kpi('Worst rig', worstRig ? worstRig.key : '–',
        worstRig ? U.hrs(worstRig.hours) + ' h · ' + worstRig.count + ' events' : '', 'bad', true)
    ];

    if (hasClass) {
      cards.push(kpi('Unplanned NPT', U.pct((unplanned / v.hours) * 100),
        U.hrs(unplanned) + ' h unplanned', 'bad'));
    }
    if (hasAvoid) {
      cards.push(kpi('Avoidable NPT', U.pct((avoidable / v.hours) * 100),
        U.hrs(avoidable) + ' h recoverable', 'good'));
    }

    return U.el('div', { class: 'kpis' }, cards);
  }

  // ----------------------------------------------------------------- trend ---
  const trendMode = { stacked: true };

  function trendCard(v) {
    const grains = [['day', 'D'], ['week', 'W'], ['month', 'M'], ['quarter', 'Q'], ['year', 'Y']];
    const body = U.el('div', { class: 'card-body' });

    const topCats = v.cats.slice(0, 6).map(function (c) { return c.key; });
    const points = v.trend.map(function (b) {
      const parts = topCats.map(function (c) {
        return { key: c, value: U.sum(b.rows.filter(function (r) { return r.category === c; }), function (r) { return r.duration; }) };
      });
      const other = b.hours - U.sum(parts, function (p) { return p.value; });
      if (other > 0.01) parts.push({ key: 'Other', value: other, color: 'var(--c8)' });
      return {
        key: b.key, label: b.label, hours: b.hours, count: b.count, rows: b.rows,
        parts: trendMode.stacked ? parts : null
      };
    });

    const avg = points.length ? U.sum(points, function (p) { return p.hours; }) / points.length : 0;

    body.appendChild(Charts.column(points, {
      width: 720, height: 230, refValue: avg, refLabel: 'period avg',
      onClick: function (p) { App.zoomToBucket(p.key, v.grain); }
    }));
    if (trendMode.stacked) {
      body.appendChild(Charts.legend(
        topCats.map(function (c) { return { key: c }; }).concat([{ key: 'Other', color: 'var(--c8)' }]),
        function (d) { if (d.key !== 'Other') Store.toggleDim('category', d.key); }
      ));
    }

    const seg = U.el('div', { class: 'seg' }, grains.map(function (g) {
      return U.el('button', {
        class: Store.state.grain === g[0] ? 'is-active' : '', text: g[1],
        onclick: function () { Store.setGrain(g[0]); }
      });
    }));

    const stackBtn = U.el('button', {
      class: 'btn btn-ghost', text: trendMode.stacked ? 'Total only' : 'By category',
      onclick: function () { trendMode.stacked = !trendMode.stacked; Store.emit('grain'); }
    });

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'NPT trend' }),
        U.el('span', { class: 'card-sub', text: 'click a bar to zoom the date range' }),
        U.el('span', { class: 'spacer' }),
        stackBtn, seg
      ]),
      body
    ]);
  }

  // ----------------------------------------------------- planned / avoidable ---
  function splitCard(v) {
    const hasClass = v.rows.some(function (r) { return r.classification; });
    const hasAvoid = v.rows.some(function (r) { return r.avoidability; });
    const body = U.el('div', { class: 'card-body' });

    if (!hasClass && !hasAvoid) {
      body.appendChild(donutFor(v, 'category', 'Category split'));
    } else {
      const grid = U.el('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fit,minmax(150px,1fr))' });
      if (hasClass) grid.appendChild(donutFor(v, 'classification', 'Planned vs unplanned'));
      if (hasAvoid) grid.appendChild(donutFor(v, 'avoidability', 'Avoidable vs unavoidable'));
      body.appendChild(grid);
    }

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [U.el('h3', { text: 'NPT composition' })]),
      body
    ]);
  }

  function donutFor(v, dimId, title) {
    const groups = U.rollup(v.rows, function (r) { return r[dimId] || 'Not classified'; }).sort(U.byHoursDesc);
    const colors = { Unplanned: 'var(--bad)', Planned: 'var(--info)', Avoidable: 'var(--warn)', Unavoidable: 'var(--good)', 'Not classified': 'var(--c8)' };
    groups.forEach(function (g) { if (colors[g.key]) g.color = colors[g.key]; });

    return U.el('div', {}, [
      U.el('div', { class: 'kpi-label', style: 'margin-bottom:4px', text: title }),
      Charts.donut(groups, {
        size: 158, centerValue: U.hrs(v.hours), centerLabel: 'total hours',
        onClick: function (d) { if (d.key !== 'Not classified') Store.toggleDim(dimId, d.key); }
      }),
      Charts.legend(groups, function (d) { if (d.key !== 'Not classified') Store.toggleDim(dimId, d.key); })
    ]);
  }

  // ---------------------------------------------------------------- pareto ---
  const paretoDim = { id: 'category' };

  function paretoCard(v) {
    const dims = [
      { id: 'category', label: 'Category' },
      { id: 'subCategory', label: 'Sub-category' },
      { id: 'rootCause', label: 'Root cause' },
      { id: 'well', label: 'Well' },
      { id: 'rig', label: 'Rig' },
      { id: 'operation', label: 'Operation' }
    ].filter(function (d) { return v.rows.some(function (r) { return r[d.id]; }); });

    const groups = U.pareto(U.rollup(v.rows, function (r) { return r[paretoDim.id] || '(blank)'; })).slice(0, 12);
    const vital = groups.filter(function (g) { return g.cum <= 80; });
    const note = vital.length
      ? vital.length + ' of ' + groups.length + ' ' + paretoDim.id + ' groups drive 80% of NPT — focus corrective action there.'
      : '';

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'NPT Pareto' }),
        U.el('span', { class: 'spacer' }),
        U.el('div', { class: 'seg' }, dims.map(function (d) {
          return U.el('button', {
            class: paretoDim.id === d.id ? 'is-active' : '', text: d.label,
            onclick: function () { paretoDim.id = d.id; Store.emit('grain'); }
          });
        }))
      ]),
      U.el('div', { class: 'card-body' }, Charts.pareto(groups, {
        width: 660, height: 290,
        onClick: function (d) {
          if (paretoDim.id === 'category') { Store.setDrill('category', d.key); Nav.go('analysis'); }
          else Store.toggleDim(paretoDim.id, d.key);
        }
      })),
      note ? U.el('div', { class: 'card-note', text: note }) : null
    ]);
  }

  // -------------------------------------------------------------- insights ---
  function insightsCard(v) {
    const items = [];
    const push = function (ico, html) { items.push({ ico: ico, html: html }); };

    const top = v.cats[0];
    if (top) {
      push('🔧', '<b>' + U.esc(top.key) + '</b> is the largest contributor at <b>' + U.hrs(top.hours) +
        ' h</b> (' + U.pct((top.hours / v.hours) * 100) + ' of NPT) across ' + top.count + ' events.');
    }

    // recurring root causes = same cause on 3+ wells
    const recurring = v.causes.filter(function (c) { return c.key; }).map(function (c) {
      return { key: c.key, hours: c.hours, count: c.count, wells: U.uniq(c.rows, function (r) { return r.well; }).length };
    }).filter(function (c) { return c.wells >= 3 && c.count >= 3; }).sort(U.byHoursDesc);
    if (recurring.length) {
      const r = recurring[0];
      push('🔁', 'Recurring issue: <b>' + U.esc(r.key) + '</b> appeared on <b>' + r.wells +
        ' wells</b> (' + r.count + ' events, ' + U.hrs(r.hours) + ' h) — systemic, not one-off.');
    }

    // rig outlier vs median
    const rigs = v.rigs.filter(function (r) { return r.key; });
    if (rigs.length >= 3) {
      const med = Charts.median(rigs.map(function (r) { return r.hours; }));
      const worst = rigs[0];
      if (med > 0 && worst.hours > med * 1.5) {
        push('🛠', '<b>' + U.esc(worst.key) + '</b> carries ' + (worst.hours / med).toFixed(1) +
          '× the median rig NPT (' + U.hrs(worst.hours) + ' h vs ' + U.hrs(med) + ' h) — review rig condition and crew practice.');
      }
    }

    // avoidable recovery opportunity
    const avoidRows = v.rows.filter(function (r) { return r.avoidability === 'Avoidable'; });
    if (avoidRows.length) {
      const ah = U.sum(avoidRows, function (r) { return r.duration; });
      push('💡', '<b>' + U.hrs(ah) + ' h (' + U.num(U.days(ah), 1) + ' days)</b> is flagged avoidable — the realistic recovery target.');
    }

    // trend direction
    if (v.trend.length >= 4) {
      const n = v.trend.length;
      const h1 = U.sum(v.trend.slice(0, Math.floor(n / 2)), function (b) { return b.hours; });
      const h2 = U.sum(v.trend.slice(Math.floor(n / 2)), function (b) { return b.hours; });
      if (h1 > 0) {
        const ch = ((h2 - h1) / h1) * 100;
        push(ch > 5 ? '📈' : ch < -5 ? '📉' : '➡️',
          'NPT is <b>' + (ch > 5 ? 'rising' : ch < -5 ? 'falling' : 'flat') + '</b> — second half of the window is ' +
          (ch >= 0 ? '+' : '') + ch.toFixed(0) + '% versus the first half.');
      }
    }

    // longest single event
    const longest = v.rows.slice().sort(function (a, b) { return b.duration - a.duration; })[0];
    if (longest) {
      push('⏱', 'Longest single event: <b>' + U.hrs(longest.duration) + ' h</b> on ' +
        U.esc(longest.well) + ' — ' + U.esc(longest.rootCause || longest.subCategory || longest.category) + '.');
    }

    // operation concentration
    const ops = U.rollup(v.rows, function (r) { return r.operation; }).sort(U.byHoursDesc).filter(function (o) { return o.key; });
    if (ops.length) {
      push('⚙️', 'Most NPT occurs during <b>' + U.esc(ops[0].key) + '</b> (' +
        U.pct((ops[0].hours / v.hours) * 100) + ' of hours).');
    }

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'What the data says' }),
        U.el('span', { class: 'card-sub', text: 'auto-generated from the current selection' })
      ]),
      U.el('div', { class: 'card-body' }, U.el('div', { class: 'insights' }, items.map(function (i) {
        return U.el('div', { class: 'insight' }, [
          U.el('span', { class: 'ico', text: i.ico }),
          U.el('span', { html: i.html })
        ]);
      })))
    ]);
  }

  // ----------------------------------------------------------- rank widgets ---
  function rankCard(title, groups, dimId, total) {
    const list = groups.filter(function (g) { return g.key; }).slice(0, 8);
    const max = list.length ? list[0].hours : 1;

    return U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: title }),
        U.el('span', { class: 'spacer' }),
        U.el('span', { class: 'card-sub', text: 'click to filter' })
      ]),
      U.el('div', { class: 'card-body' }, list.length
        ? U.el('div', { class: 'rank-list' }, list.map(function (g, i) {
            return U.el('div', {
              class: 'rank-row',
              onclick: function () { Store.toggleDim(dimId, g.key); }
            }, [
              U.el('div', { class: 'rank-idx', text: String(i + 1) }),
              U.el('div', {}, [
                U.el('div', { class: 'rank-name', text: g.key, title: g.key }),
                U.el('div', { class: 'rank-meta', text: g.count + ' events · ' + U.pct((g.hours / total) * 100) + ' of NPT' }),
                U.el('div', { class: 'rank-bar' }, U.el('i', { style: 'width:' + ((g.hours / max) * 100).toFixed(1) + '%;background:' + U.colorKey(g.key) }))
              ]),
              U.el('div', { class: 'rank-val', text: U.hrs(g.hours) + ' h' })
            ]);
          }))
        : U.el('div', { class: 'empty', text: 'No data for this dimension' }))
    ]);
  }

  return { render: render };
})();
