/* Page 3 — NPT Event Details: searchable, sortable event table with
   drill-through to a single event and CSV export of the filtered set. */
window.PageEvents = (function () {

  const ui = { sortBy: 'duration', dir: -1, pageSize: 100, page: 0 };

  const COLS = [
    { id: 'eventId', label: 'Event ID', get: function (r) { return r.eventId; } },
    { id: 'date', label: 'Date', get: function (r) { return U.fmtDate(r.date); }, sort: function (r) { return r.dateKey; } },
    { id: 'well', label: 'Well', get: function (r) { return r.well; } },
    { id: 'rig', label: 'Rig', get: function (r) { return r.rig; } },
    { id: 'field', label: 'Field', get: function (r) { return r.field; } },
    { id: 'category', label: 'Category', get: function (r) { return r.category; } },
    { id: 'subCategory', label: 'Sub-category', get: function (r) { return r.subCategory; } },
    { id: 'rootCause', label: 'Root cause', get: function (r) { return r.rootCause; } },
    { id: 'operation', label: 'Operation', get: function (r) { return r.operation; } },
    { id: 'holeSection', label: 'Section', get: function (r) { return r.holeSection; } },
    { id: 'depth', label: 'Depth (m)', num: true, get: function (r) { return r.depth == null ? '' : U.num(r.depth); }, sort: function (r) { return r.depth || 0; } },
    { id: 'start', label: 'Start', get: function (r) { return U.fmtDateTime(r.start); }, sort: function (r) { return r.start ? +r.start : 0; } },
    { id: 'end', label: 'End', get: function (r) { return U.fmtDateTime(r.end); }, sort: function (r) { return r.end ? +r.end : 0; } },
    { id: 'duration', label: 'Hours', num: true, get: function (r) { return U.hrs(r.duration); }, sort: function (r) { return r.duration; } },
    { id: 'classification', label: 'Planned', get: function (r) { return r.classification; }, tag: true },
    { id: 'avoidability', label: 'Avoidable', get: function (r) { return r.avoidability; }, tag: true },
    { id: 'contractor', label: 'Party', get: function (r) { return r.contractor; } },
    { id: 'remarks', label: 'Remarks', wrap: true, get: function (r) { return r.remarks; } }
  ];

  function activeCols(rows) {
    return COLS.filter(function (c) {
      if (['eventId', 'date', 'well', 'category', 'duration'].indexOf(c.id) >= 0) return true;
      return rows.some(function (r) { const v = c.get(r); return v !== '' && v != null && v !== '–'; });
    });
  }

  function searchRows(rows) {
    const q = Store.state.search.trim().toLowerCase();
    if (!q) return rows;
    const terms = q.split(/\s+/);
    return rows.filter(function (r) {
      const hay = [r.eventId, r.well, r.rig, r.field, r.category, r.subCategory, r.rootCause,
        r.operation, r.holeSection, r.classification, r.avoidability, r.contractor, r.remarks,
        r.dateKey].join(' ').toLowerCase();
      return terms.every(function (t) { return hay.indexOf(t) >= 0; });
    });
  }

  function sortRows(rows) {
    const col = COLS.find(function (c) { return c.id === ui.sortBy; }) || COLS[0];
    const key = col.sort || function (r) { return String(col.get(r) || '').toLowerCase(); };
    return rows.slice().sort(function (a, b) {
      const x = key(a), y = key(b);
      if (x === y) return b.duration - a.duration;
      return (x > y ? 1 : -1) * ui.dir;
    });
  }

  function render(host) {
    const v = Store.view();
    U.clear(host);

    const rows = sortRows(searchRows(v.rows));
    const totalHours = U.sum(rows, function (r) { return r.duration; });

    host.appendChild(U.el('div', { class: 'page-head' }, [
      U.el('div', {}, [
        U.el('h1', { text: 'NPT Event Details' }),
        U.el('div', { class: 'sub', text: U.num(rows.length) + ' of ' + U.num(v.allRows.length) + ' events · ' + U.hrs(totalHours) + ' h (' + U.num(U.days(totalHours), 1) + ' days)' })
      ]),
      Nav.crumbs()
    ]));

    const searchInput = U.el('input', {
      type: 'text', placeholder: 'Search well, cause, remarks…', value: Store.state.search
    });
    searchInput.addEventListener('input', U.debounce(function () {
      ui.page = 0;
      Store.setSearch(searchInput.value);
    }, 220));

    const pages = Math.max(1, Math.ceil(rows.length / ui.pageSize));
    if (ui.page >= pages) ui.page = pages - 1;

    const toolbar = U.el('div', { class: 'toolbar' }, [
      searchInput,
      U.el('button', { class: 'btn btn-ghost', text: 'Export ' + U.num(rows.length) + ' rows', onclick: function () { exportRows(rows); } }),
      U.el('span', { class: 'spacer', style: 'flex:1' }),
      U.el('span', { class: 'muted', text: 'Rows' }),
      pageSizeSelect(),
      U.el('button', { class: 'btn btn-ghost', text: '‹', title: 'Previous page', onclick: function () { if (ui.page > 0) { ui.page--; Store.emit('search'); } } }),
      U.el('span', { class: 'muted', text: (ui.page + 1) + ' / ' + pages }),
      U.el('button', { class: 'btn btn-ghost', text: '›', title: 'Next page', onclick: function () { if (ui.page < pages - 1) { ui.page++; Store.emit('search'); } } })
    ]);

    const cols = activeCols(rows);
    const slice = rows.slice(ui.page * ui.pageSize, (ui.page + 1) * ui.pageSize);

    const table = U.el('table');
    table.appendChild(U.el('thead', {}, U.el('tr', {}, cols.map(function (c) {
      const cls = (c.num ? 'num' : '') + (ui.sortBy === c.id ? (ui.dir > 0 ? ' sorted-asc' : ' sorted-desc') : '');
      return U.el('th', {
        class: cls.trim() || null, text: c.label,
        onclick: function () {
          if (ui.sortBy === c.id) ui.dir = -ui.dir;
          else { ui.sortBy = c.id; ui.dir = c.num || c.sort ? -1 : 1; }
          Store.emit('search');
        }
      });
    }))));

    const tbody = U.el('tbody');
    slice.forEach(function (r) {
      tbody.appendChild(U.el('tr', {
        onclick: function () { openDrawer(r); }
      }, cols.map(function (c) {
        const val = c.get(r);
        if (c.tag && val) return U.el('td', {}, U.el('span', { class: 'tag ' + tagClass(val), text: val }));
        return U.el('td', { class: (c.num ? 'num' : '') + (c.wrap ? ' wrap' : ''), title: c.wrap ? val : null, text: val || '' });
      })));
    });
    table.appendChild(tbody);

    host.appendChild(U.el('div', { class: 'card' }, [
      U.el('div', { class: 'card-head' }, [
        U.el('h3', { text: 'Event records' }),
        U.el('span', { class: 'spacer' }),
        U.el('span', { class: 'card-sub', text: 'click any row for the full event' })
      ]),
      U.el('div', { class: 'card-body' }, toolbar),
      rows.length
        ? U.el('div', { class: 'table-wrap' }, table)
        : U.el('div', { class: 'empty', text: 'No events match the search and filters.' })
    ]));

    if (rows.length) host.appendChild(summaryCard(rows));
  }

  function pageSizeSelect() {
    const s = U.el('select', { style: 'width:auto' });
    [50, 100, 250, 500].forEach(function (n) {
      s.appendChild(U.el('option', { value: n, text: n, selected: ui.pageSize === n ? true : null }));
    });
    s.addEventListener('change', function () { ui.pageSize = +s.value; ui.page = 0; Store.emit('search'); });
    return s;
  }

  function tagClass(v) {
    const n = Data.norm(v);
    if (n === 'unplanned' || n === 'avoidable') return n === 'avoidable' ? 'tag-amber' : 'tag-red';
    if (n === 'planned') return 'tag-blue';
    if (n === 'unavoidable') return 'tag-green';
    return 'tag-grey';
  }

  /** Small distribution summary under the table. */
  function summaryCard(rows) {
    const buckets = [
      { label: '< 4 h', test: function (h) { return h < 4; } },
      { label: '4 – 12 h', test: function (h) { return h >= 4 && h < 12; } },
      { label: '12 – 24 h', test: function (h) { return h >= 12 && h < 24; } },
      { label: '1 – 3 days', test: function (h) { return h >= 24 && h < 72; } },
      { label: '> 3 days', test: function (h) { return h >= 72; } }
    ].map(function (b) {
      const sub = rows.filter(function (r) { return b.test(r.duration); });
      return { key: b.label, label: b.label, hours: U.sum(sub, function (r) { return r.duration; }), count: sub.length, color: 'var(--c2)' };
    });

    const totalH = U.sum(rows, function (r) { return r.duration; });

    return U.el('div', { class: 'grid g-2' }, [
      U.el('div', { class: 'card' }, [
        U.el('div', { class: 'card-head' }, [U.el('h3', { text: 'Event duration distribution' })]),
        U.el('div', { class: 'card-body' }, Charts.barH(buckets, {
          width: 520, labelWidth: 92, rowHeight: 22,
          valueFmt: function (d) { return U.hrs(d.hours) + ' h · ' + d.count + ' ev'; },
          shareOf: totalH
        })),
        U.el('div', { class: 'card-note', text: 'Long-tail events (> 1 day) usually justify a dedicated root-cause review.' })
      ]),
      U.el('div', { class: 'card' }, [
        U.el('div', { class: 'card-head' }, [U.el('h3', { text: 'Longest 10 events in selection' })]),
        U.el('div', { class: 'card-body' }, U.el('div', { class: 'rank-list' },
          rows.slice().sort(function (a, b) { return b.duration - a.duration; }).slice(0, 10).map(function (r, i) {
            return U.el('div', { class: 'rank-row', onclick: function () { openDrawer(r); } }, [
              U.el('div', { class: 'rank-idx', text: String(i + 1) }),
              U.el('div', {}, [
                U.el('div', { class: 'rank-name', text: r.well + ' — ' + (r.rootCause || r.subCategory || r.category) }),
                U.el('div', { class: 'rank-meta', text: U.fmtDate(r.date) + ' · ' + (r.rig || 'no rig') + ' · ' + r.category })
              ]),
              U.el('div', { class: 'rank-val', text: U.hrs(r.duration) + ' h' })
            ]);
          })))
      ])
    ]);
  }

  // ---------------------------------------------------------------- drawer ---
  function openDrawer(r) {
    const drawer = document.getElementById('drawer');
    const body = document.getElementById('drawerBody');
    document.getElementById('drawerTitle').textContent = r.eventId + ' · ' + U.hrs(r.duration) + ' h';
    U.clear(body);

    const dl = U.el('dl', { class: 'dl' });
    const add = function (k, v) {
      if (v == null || v === '' || v === '–') return;
      dl.appendChild(U.el('dt', { text: k }));
      dl.appendChild(U.el('dd', { text: v }));
    };
    add('Well', r.well);
    add('Rig', r.rig);
    add('Field / asset', r.field);
    add('Well type', r.wellType);
    add('Date', U.fmtDate(r.date));
    add('Start', U.fmtDateTime(r.start));
    add('End', U.fmtDateTime(r.end));
    add('Duration', U.hrs(r.duration) + ' h  (' + U.num(U.days(r.duration), 2) + ' days)');
    add('Category', r.category);
    add('Sub-category', r.subCategory);
    add('Root cause', r.rootCause);
    add('Operation', r.operation);
    add('Hole section', r.holeSection);
    add('Depth', r.depth == null ? '' : U.num(r.depth) + ' m');
    add('Classification', r.classification);
    add('Avoidability', r.avoidability);
    add('Responsible party', r.contractor);
    body.appendChild(dl);

    if (r.remarks) {
      body.appendChild(U.el('h3', { text: 'Remarks' }));
      body.appendChild(U.el('div', { class: 'remark', text: r.remarks }));
    }

    // context: same well and same root cause elsewhere
    const all = Store.state.rows;
    const sameWell = all.filter(function (x) { return x.well === r.well; });
    const sameCause = all.filter(function (x) { return r.rootCause && x.rootCause === r.rootCause; });
    body.appendChild(U.el('h3', { text: 'Context' }));
    const ctx = U.el('dl', { class: 'dl' });
    const addc = function (k, v) { ctx.appendChild(U.el('dt', { text: k })); ctx.appendChild(U.el('dd', { text: v })); };
    addc('NPT on this well', U.hrs(U.sum(sameWell, function (x) { return x.duration; })) + ' h across ' + sameWell.length + ' events');
    if (r.rootCause) {
      addc('This cause overall', U.hrs(U.sum(sameCause, function (x) { return x.duration; })) + ' h across ' + sameCause.length +
        ' events on ' + U.uniq(sameCause, function (x) { return x.well; }).length + ' wells');
    }
    body.appendChild(ctx);

    body.appendChild(U.el('div', { style: 'display:flex;gap:8px;margin-top:16px;flex-wrap:wrap' }, [
      U.el('button', {
        class: 'btn btn-ghost', text: 'Filter to this well',
        onclick: function () { Store.setDim('well', [r.well]); closeDrawer(); }
      }),
      r.rootCause ? U.el('button', {
        class: 'btn btn-ghost', text: 'Filter to this cause',
        onclick: function () { Store.setDim('rootCause', [r.rootCause]); closeDrawer(); }
      }) : null,
      U.el('button', {
        class: 'btn btn-ghost', text: 'Export this event',
        onclick: function () { exportRows([r], 'npt_event_' + r.eventId + '.csv'); }
      })
    ]));

    drawer.hidden = false;
  }

  function closeDrawer() { document.getElementById('drawer').hidden = true; }

  function exportRows(rows, name) {
    const cols = COLS.map(function (c) {
      return { label: c.label, get: c.id === 'duration' ? function (r) { return r.duration.toFixed(2); } : c.get };
    });
    U.download(name || ('npt_events_' + U.ymd(new Date()) + '.csv'), U.toCSV(rows, cols));
  }

  function currentRows() { return sortRows(searchRows(Store.view().rows)); }

  return { render: render, exportRows: exportRows, currentRows: currentRows, closeDrawer: closeDrawer, openDrawer: openDrawer };
})();
