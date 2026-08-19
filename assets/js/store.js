/* Central state: dataset, filters, drill path, derived metrics + subscriptions.
   All pages read from Store.view() so cross-filtering stays consistent. */
window.Store = (function () {

  const state = {
    rows: [],
    wellRef: null,
    sourceName: '',
    loadedAt: null,
    dims: {},            // dimId -> Set(values)
    dateFrom: null,      // 'YYYY-MM-DD'
    dateTo: null,
    minDuration: null,
    search: '',
    grain: 'month',
    page: 'overview',
    drill: { category: null, subCategory: null, rootCause: null },
    availableDims: [],
    levels: [],
    enriched: [],
    skipped: 0
  };

  const subs = [];
  function subscribe(fn) { subs.push(fn); }
  function emit(reason) {
    _viewCache = null;
    subs.forEach(function (f) { f(reason); });
  }

  // ------------------------------------------------------------- dataset ---
  function setDataset(ds) {
    state.rows = ds.rows;
    state.wellRef = ds.wellRef || null;
    state.sourceName = ds.sourceName || 'Loaded dataset';
    state.loadedAt = new Date();
    state.dims = {};
    state.drill = { category: null, subCategory: null, rootCause: null };
    state.search = '';
    state.minDuration = null;

    state.availableDims = Data.FILTER_DIMS.filter(function (d) {
      return state.rows.some(function (r) { return r[d.id]; });
    });
    state.levels = Data.hierarchy(state.rows);
    state.enriched = ds.enriched || [];
    state.skipped = ds.skipped || 0;

    const ds2 = extent();
    state.dateFrom = ds2.min ? U.ymd(ds2.min) : null;
    state.dateTo = ds2.max ? U.ymd(ds2.max) : null;

    // stable colours for the top categories
    const cats = U.rollup(state.rows, function (r) { return r.category; }).sort(U.byHoursDesc);
    U.presetColors(cats.map(function (c) { return c.key; }));

    emit('dataset');
  }

  function extent() {
    let min = null, max = null;
    state.rows.forEach(function (r) {
      if (!min || r.date < min) min = r.date;
      if (!max || r.date > max) max = r.date;
    });
    return { min: min, max: max };
  }

  // ------------------------------------------------------------- filtering ---
  function dimMatch(r, dimId) {
    const sel = state.dims[dimId];
    if (!sel || !sel.size) return true;
    return sel.has(r[dimId] || '');
  }

  function dateMatch(r) {
    if (state.dateFrom && r.dateKey < state.dateFrom) return false;
    if (state.dateTo && r.dateKey > state.dateTo) return false;
    return true;
  }

  function drillMatch(r) {
    const d = state.drill;
    if (d.category && r.category !== d.category) return false;
    if (d.subCategory && r.subCategory !== d.subCategory) return false;
    if (d.rootCause && r.rootCause !== d.rootCause) return false;
    return true;
  }

  function baseMatch(r) {
    if (!dateMatch(r)) return false;
    if (state.minDuration && r.duration < state.minDuration) return false;
    for (let i = 0; i < state.availableDims.length; i++) {
      if (!dimMatch(r, state.availableDims[i].id)) return false;
    }
    return true;
  }

  /** Rows passing filters (excludes drill path — used for filter panel counts). */
  function filtered() { return state.rows.filter(baseMatch); }

  /** Rows passing filters AND the current drill path. */
  function scoped() { return state.rows.filter(function (r) { return baseMatch(r) && drillMatch(r); }); }

  /** Counts for one dimension ignoring that dimension's own selection. */
  function optionsFor(dimId) {
    const rows = state.rows.filter(function (r) {
      if (!dateMatch(r)) return false;
      if (state.minDuration && r.duration < state.minDuration) return false;
      for (let i = 0; i < state.availableDims.length; i++) {
        const id = state.availableDims[i].id;
        if (id !== dimId && !dimMatch(r, id)) return false;
      }
      return true;
    });
    const g = U.rollup(rows, function (r) { return r[dimId] || ''; });
    const sel = state.dims[dimId];
    // keep selected-but-now-empty values visible so they can be cleared
    if (sel) {
      sel.forEach(function (v) {
        if (!g.some(function (x) { return x.key === v; })) g.push({ key: v, hours: 0, count: 0, rows: [] });
      });
    }
    return g.sort(U.byHoursDesc);
  }

  // --------------------------------------------------------------- metrics ---
  /* NPT % needs a time denominator. Preferred source is per-well operating hours
     from a well reference sheet. Files that carry only NPT events (the ONGC
     export) have no such column, so we fall back to elapsed calendar rig time:
     for each rig in scope, the days it was active within the selected window x 24.
     The two bases are not interchangeable, so `basis` is reported alongside and
     the KPI card labels which one is in play. */
  function nptPercent(rows) {
    const npt = U.sum(rows, function (r) { return r.duration; });
    if (!rows.length) return null;

    if (state.wellRef) {
      const wells = U.uniq(rows, function (r) { return r.well; });
      let denom = 0, known = 0;
      wells.forEach(function (w) {
        const ref = state.wellRef.get(w);
        if (!ref) return;
        const tot = ref.totalHours != null ? ref.totalHours : ref.productiveHours;
        if (tot == null) return;
        denom += tot;
        known++;
      });
      if (known && denom > 0) {
        return {
          pct: (npt / denom) * 100, denom: denom, basis: 'operating',
          label: 'of well operating hours', coverage: known / (wells.length || 1)
        };
      }
    }

    const dimId = rows.some(function (r) { return r.rig; }) ? 'rig' : 'well';
    const groups = U.rollup(rows, function (r) { return r[dimId]; });
    if (!groups.length) return null;
    let denom = 0;
    groups.forEach(function (g) {
      let min = null, max = null;
      g.rows.forEach(function (r) {
        if (!min || r.date < min) min = r.date;
        if (!max || r.date > max) max = r.date;
      });
      denom += (Math.round((max - min) / 86400000) + 1) * 24;
    });
    if (denom <= 0) return null;
    return {
      pct: (npt / denom) * 100, denom: denom, basis: 'calendar',
      label: 'of calendar ' + dimId + ' time', units: groups.length, dimId: dimId
    };
  }

  /* Comparison window for the KPI deltas.

     When the selection covers whole calendar months, the comparison is the
     preceding calendar month(s) — so picking June compares against the whole of
     May, matching how month-on-month change is reported in drilling reviews.
     Any other selection falls back to the immediately preceding window of equal
     length. */
  function previousPeriod(rows) {
    if (!state.dateFrom || !state.dateTo) return null;
    const from = U.parseDate(state.dateFrom), to = U.parseDate(state.dateTo);
    const lastDayOfTo = new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate();
    const wholeMonths = from.getDate() === 1 && to.getDate() === lastDayOfTo;

    let pFrom, pTo, basis;
    if (wholeMonths) {
      const months = (to.getFullYear() - from.getFullYear()) * 12 +
        (to.getMonth() - from.getMonth()) + 1;
      pFrom = new Date(from.getFullYear(), from.getMonth() - months, 1);
      pTo = new Date(from.getFullYear(), from.getMonth(), 0); // day before `from`
      basis = months === 1 ? 'month' : 'months';
    } else {
      const span = Math.max(1, Math.round((to - from) / 86400000) + 1);
      pTo = new Date(from.getTime() - 86400000);
      pFrom = new Date(pTo.getTime() - (span - 1) * 86400000);
      basis = 'rolling';
    }
    const kFrom = U.ymd(pFrom), kTo = U.ymd(pTo);
    const prev = state.rows.filter(function (r) {
      if (r.dateKey < kFrom || r.dateKey > kTo) return false;
      if (state.minDuration && r.duration < state.minDuration) return false;
      for (let i = 0; i < state.availableDims.length; i++) {
        if (!dimMatch(r, state.availableDims[i].id)) return false;
      }
      return drillMatch(r);
    });
    if (!prev.length) return null;
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const label = basis === 'month'
      ? MON[pFrom.getMonth()] + ' ' + pFrom.getFullYear()
      : U.fmtDate(pFrom) + ' – ' + U.fmtDate(pTo);
    return {
      rows: prev, from: pFrom, to: pTo, basis: basis, label: label,
      hours: U.sum(prev, function (r) { return r.duration; }),
      count: prev.length
    };
  }

  /** Auto time grain from the selected span. */
  function autoGrain() {
    if (!state.dateFrom || !state.dateTo) return 'month';
    const d = (U.parseDate(state.dateTo) - U.parseDate(state.dateFrom)) / 86400000;
    if (d <= 45) return 'day';
    if (d <= 180) return 'week';
    if (d <= 900) return 'month';
    return 'quarter';
  }

  let _viewCache = null;

  /** Everything the pages need, computed once per state change. */
  function view() {
    if (_viewCache) return _viewCache;
    const all = state.rows;
    const rows = scoped();
    const hours = U.sum(rows, function (r) { return r.duration; });
    const cats = U.rollup(rows, function (r) { return r.category; }).sort(U.byHoursDesc);
    // "Cause" = the most specific level this file actually carries, so a 2-level
    // file reports its detail column rather than an empty root-cause column.
    const levels = state.levels.length ? state.levels : [{ id: 'category', label: 'Category' }];
    const causeLevel = levels[levels.length - 1];
    const causes = U.rollup(rows, function (r) { return r[causeLevel.id]; }).sort(U.byHoursDesc);
    const wells = U.rollup(rows, function (r) { return r.well; }).sort(U.byHoursDesc);
    const rigs = U.rollup(rows, function (r) { return r.rig; }).sort(U.byHoursDesc);
    const grain = state.grain === 'auto' ? autoGrain() : state.grain;

    _viewCache = {
      allRows: all,
      rows: rows,
      hours: hours,
      count: rows.length,
      avg: rows.length ? hours / rows.length : 0,
      max: rows.length ? Math.max.apply(null, rows.map(function (r) { return r.duration; })) : 0,
      median: Charts.median(rows.map(function (r) { return r.duration; })),
      cats: cats,
      causes: causes,
      levels: levels,
      causeLevel: causeLevel,
      wells: wells,
      rigs: rigs,
      fields: U.rollup(rows, function (r) { return r.field; }).sort(U.byHoursDesc),
      nptPct: nptPercent(rows),
      prev: previousPeriod(rows),
      grain: grain,
      trend: U.bucketSeries(rows, grain),
      wellCount: wells.length,
      rigCount: rigs.length
    };
    return _viewCache;
  }

  // ----------------------------------------------------------- filter setters ---
  function toggleDim(dimId, value, on) {
    let s = state.dims[dimId];
    if (!s) { s = new Set(); state.dims[dimId] = s; }
    const has = s.has(value);
    const want = on == null ? !has : on;
    if (want) s.add(value); else s.delete(value);
    if (!s.size) delete state.dims[dimId];
    emit('filter');
  }

  function setDim(dimId, values) {
    if (!values || !values.length) delete state.dims[dimId];
    else state.dims[dimId] = new Set(values);
    emit('filter');
  }

  function clearDim(dimId) { delete state.dims[dimId]; emit('filter'); }

  function setDates(from, to) {
    state.dateFrom = from || null;
    state.dateTo = to || null;
    emit('filter');
  }

  function setQuickRange(daysBack) {
    const e = extent();
    if (!e.max) return;
    if (daysBack === 'all') { state.dateFrom = U.ymd(e.min); state.dateTo = U.ymd(e.max); }
    else {
      const to = e.max;
      const from = new Date(to.getTime() - (daysBack - 1) * 86400000);
      state.dateFrom = U.ymd(from < e.min ? e.min : from);
      state.dateTo = U.ymd(to);
    }
    emit('filter');
  }

  function setMinDuration(v) { state.minDuration = v > 0 ? v : null; emit('filter'); }
  function setSearch(v) { state.search = v || ''; emit('search'); }
  function setGrain(g) { state.grain = g; emit('grain'); }

  function resetFilters() {
    state.dims = {};
    state.minDuration = null;
    state.search = '';
    state.drill = { category: null, subCategory: null, rootCause: null };
    const e = extent();
    state.dateFrom = e.min ? U.ymd(e.min) : null;
    state.dateTo = e.max ? U.ymd(e.max) : null;
    emit('reset');
  }

  function setDrill(level, value) {
    const order = ['category', 'subCategory', 'rootCause'];
    const i = order.indexOf(level);
    if (i < 0) return;
    state.drill[level] = value || null;
    for (let j = i + 1; j < order.length; j++) state.drill[order[j]] = null;
    emit('drill');
  }

  function clearDrill() {
    state.drill = { category: null, subCategory: null, rootCause: null };
    emit('drill');
  }

  function setPage(p) { state.page = p; emit('page'); }

  function activeFilterChips() {
    const out = [];
    Object.keys(state.dims).forEach(function (dimId) {
      const label = (Data.FILTER_DIMS.find(function (d) { return d.id === dimId; }) || {}).label || dimId;
      state.dims[dimId].forEach(function (v) {
        out.push({ dimId: dimId, value: v, text: label + ': ' + (v || '(blank)') });
      });
    });
    if (state.minDuration) out.push({ special: 'minDuration', text: '≥ ' + state.minDuration + ' h' });
    return out;
  }

  return {
    state: state, subscribe: subscribe, emit: emit,
    setDataset: setDataset, extent: extent,
    filtered: filtered, scoped: scoped, optionsFor: optionsFor, view: view,
    toggleDim: toggleDim, setDim: setDim, clearDim: clearDim,
    setDates: setDates, setQuickRange: setQuickRange, setMinDuration: setMinDuration,
    setSearch: setSearch, setGrain: setGrain, resetFilters: resetFilters,
    setDrill: setDrill, clearDrill: clearDrill, setPage: setPage,
    activeFilterChips: activeFilterChips, nptPercent: nptPercent
  };
})();
