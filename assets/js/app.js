/* App shell: navigation, drill breadcrumbs, data loading (file + URL), export,
   theme and refresh wiring. */
window.Nav = (function () {
  const pages = {
    overview: { host: document.getElementById('page-overview'), render: function (h) { PageOverview.render(h); } },
    analysis: { host: document.getElementById('page-analysis'), render: function (h) { PageAnalysis.render(h); } },
    events: { host: document.getElementById('page-events'), render: function (h) { PageEvents.render(h); } }
  };

  function go(name) {
    if (!pages[name]) return;
    Store.state.page = name;
    document.querySelectorAll('.tab').forEach(function (t) {
      const on = t.dataset.page === name;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    Object.keys(pages).forEach(function (k) { pages[k].host.hidden = k !== name; });
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function render() {
    const p = pages[Store.state.page] || pages.overview;
    p.render(p.host);
  }

  /** Drill-path breadcrumb, shared by all pages. */
  function crumbs() {
    const d = Store.state.drill;
    const path = [{ level: null, label: 'All NPT' }].concat(
      (Store.state.levels || []).filter(function (l) { return d[l.id]; })
        .map(function (l) { return { level: l.id, label: d[l.id] }; })
    );

    const kids = [];
    path.forEach(function (c, i) {
      if (i) kids.push(U.el('span', { class: 'sep', text: '›' }));
      kids.push(U.el('button', {
        class: 'crumb' + (i === path.length - 1 && i > 0 ? ' is-current' : ''),
        text: U.trunc(c.label, 28), title: c.label,
        onclick: function () {
          if (!c.level) Store.clearDrill();
          else Store.setDrill(c.level, c.label); // trims deeper levels
        }
      }));
    });
    if (path.length > 1) {
      kids.push(U.el('button', { class: 'btn btn-link', style: 'margin-left:4px', text: 'clear drill', onclick: Store.clearDrill }));
      kids.push(U.el('button', {
        class: 'btn btn-ghost', style: 'margin-left:6px', text: 'View events →',
        onclick: function () { go('events'); }
      }));
    }
    return U.el('div', { class: 'crumbs' }, kids);
  }

  return { go: go, render: render, crumbs: crumbs };
})();

window.App = (function () {
  const modal = document.getElementById('loadModal');
  const statusEl = document.getElementById('loadStatus');
  const mapperWrap = document.getElementById('mapperWrap');
  const mapperEl = document.getElementById('mapper');
  const srcLabel = document.getElementById('dataSourceLabel');

  let pending = null;   // { headers, body, map, wellRef, sheetName, fileName }
  let sourceUrl = null; // set when ?data= is supplied, enables real refresh

  function init() {
    // theme
    const saved = localStorage.getItem('npt-theme');
    if (saved) document.documentElement.dataset.theme = saved;
    document.getElementById('btnTheme').addEventListener('click', function () {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('npt-theme', next);
      Nav.render();
    });

    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () { Nav.go(t.dataset.page); });
    });

    document.getElementById('btnLoad').addEventListener('click', openModal);
    document.getElementById('btnExport').addEventListener('click', exportCurrent);
    document.getElementById('btnRefresh').addEventListener('click', function () { refresh(true); });
    document.getElementById('btnCloseDrawer').addEventListener('click', PageEvents.closeDrawer);
    document.getElementById('drawer').addEventListener('click', function (e) {
      if (e.target.id === 'drawer') PageEvents.closeDrawer();
    });
    document.querySelectorAll('[data-close-modal]').forEach(function (b) {
      b.addEventListener('click', closeModal);
    });
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeModal(); PageEvents.closeDrawer(); U.untip(); }
    });

    setupDropzone();
    Filters.init();

    Store.subscribe(function (reason) {
      if (reason === 'dataset') {
        srcLabel.textContent = Store.state.sourceName +
          (Store.state.wellRef ? '' : '  ·  NPT % unavailable');
        srcLabel.title = 'Loaded ' + U.fmtDateTime(Store.state.loadedAt);
      }
      Nav.render();
    });

    bootstrap();
  }

  const DEFAULT_DATASET = 'data/dataset.json';

  /* Load order: ?data=<url> → data/dataset.json (localhost) → inlined bundle.
     The inlined copy exists only so index.html still works opened from disk,
     where fetch() of a local file is blocked. */
  function bootstrap() {
    const params = new URLSearchParams(location.search);
    sourceUrl = params.get('data') || (location.protocol.startsWith('http') ? DEFAULT_DATASET : null);

    if (sourceUrl) {
      loadFromUrl(sourceUrl).catch(function (err) {
        console.warn('Dataset fetch failed (' + err.message + '), using inlined bundle.');
        if (!loadInline()) toast('Could not load ' + sourceUrl + ' — ' + err.message, true);
      });
    } else if (!loadInline()) {
      srcLabel.textContent = 'No data loaded';
      openModal();
    }

    const every = parseInt(params.get('refresh') || '0', 10);
    if (every > 0 && sourceUrl) setInterval(function () { refresh(false); }, every * 1000);
  }

  function loadInline() {
    try {
      const ds = Data.inlineBundle();
      if (!ds) return false;
      Store.setDataset(ds);
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  /** Accepts either a prepared dataset bundle (.json) or a flat CSV export. */
  function loadFromUrl(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
      return res.text();
    }).then(function (text) {
      let built;
      if (/\.json($|\?)/i.test(url) || text.trim().startsWith('{')) {
        built = Data.fromBundle(JSON.parse(text));
      } else {
        const p = Data.readCSVText(text);
        built = Data.buildRows(p.body, p.map, p.headers);
        if (!built.rows.length) throw new Error('no usable rows in ' + url);
        built.sourceName = url.split('/').pop() + ' · ' + built.rows.length + ' events';
      }
      Store.setDataset(built);
    });
  }

  function refresh(announce) {
    if (sourceUrl) {
      loadFromUrl(sourceUrl).then(function () {
        if (announce) toast('Reloaded ' + sourceUrl + ' — ' + Store.state.rows.length + ' events');
      }).catch(function (e) { toast('Refresh failed: ' + e.message, true); });
      return;
    }
    loadInline();
    if (announce) {
      toast('Reloaded the inlined dataset. Serve the folder on localhost for live refresh from data/dataset.json');
    }
  }

  // ------------------------------------------------------------ file loading ---
  function setupDropzone() {
    const dz = document.getElementById('dropzone');
    const input = document.getElementById('fileInput');

    dz.addEventListener('click', function () { input.click(); });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    input.addEventListener('change', function () {
      if (input.files && input.files[0]) handleFile(input.files[0]);
    });

    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('is-over'); });
    });
    dz.addEventListener('drop', function (e) {
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });

    // dropping anywhere on the page also works
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && /\.(xlsx|xls|csv)$/i.test(f.name)) { openModal(); handleFile(f); }
    });

    document.getElementById('btnApplyMapping').addEventListener('click', applyMapping);
  }

  function handleFile(file) {
    setStatus('Reading ' + file.name + '…');
    Data.readFile(file).then(function (p) {
      pending = p;
      pending.fileName = file.name;
      const missing = Data.FIELDS.filter(function (f) { return f.required && p.map[f.id] == null; });
      buildMapper(p);
      mapperWrap.hidden = false;
      if (missing.length) {
        setStatus('Sheet "' + (p.sheetName || '-') + '" read. Map the highlighted required columns: ' +
          missing.map(function (m) { return m.label; }).join(', '), true);
      } else {
        setStatus('Sheet "' + (p.sheetName || '-') + '" read — ' + p.body.length +
          ' rows, ' + Object.keys(p.map).length + ' columns matched. Review the mapping and load.', false, true);
      }
    }).catch(function (err) {
      console.error(err);
      setStatus(err.message || 'Could not read that file.', true);
    });
  }

  function buildMapper(p) {
    U.clear(mapperEl);
    Data.FIELDS.forEach(function (f) {
      const sel = U.el('select', {});
      sel.appendChild(U.el('option', { value: '', text: '— not mapped —' }));
      p.headers.forEach(function (h, i) {
        sel.appendChild(U.el('option', {
          value: i, text: h || '(column ' + (i + 1) + ')',
          selected: p.map[f.id] === i ? true : null
        }));
      });
      sel.addEventListener('change', function () {
        if (sel.value === '') delete p.map[f.id];
        else p.map[f.id] = +sel.value;
      });
      mapperEl.appendChild(U.el('div', { class: 'm-field' }, [
        U.el('label', { html: U.esc(f.label) + (f.required ? ' <span class="req">*</span>' : '') }),
        sel
      ]));
    });
  }

  function applyMapping() {
    if (!pending) return;
    const missing = Data.FIELDS.filter(function (f) { return f.required && pending.map[f.id] == null; });
    // duration can be derived from start+end
    const canDerive = pending.map.start != null && pending.map.end != null;
    const blocking = missing.filter(function (m) { return !(m.id === 'duration' && canDerive); });
    if (blocking.length) {
      setStatus('Still missing: ' + blocking.map(function (m) { return m.label; }).join(', '), true);
      return;
    }
    try {
      const built = Data.buildRows(pending.body, pending.map, pending.headers);
      if (!built.rows.length) {
        setStatus('No usable rows — check that duration and date columns are mapped correctly.', true);
        return;
      }
      built.wellRef = pending.wellRef || null;
      built.enriched = Data.applyLookups(built.rows, pending.lookups || []);
      built.sourceName = pending.fileName + ' · ' + built.rows.length + ' events';
      Store.setDataset(built);
      sourceUrl = null;
      closeModal();
      toast(built.rows.length + ' NPT events loaded' + (built.skipped ? ' · ' + built.skipped + ' rows skipped (no duration or date)' : ''));
    } catch (err) {
      console.error(err);
      setStatus(err.message || 'Could not build the dataset.', true);
    }
  }

  function openModal() { modal.hidden = false; }
  function closeModal() {
    modal.hidden = true;
    mapperWrap.hidden = true;
    statusEl.textContent = '';
    statusEl.className = 'load-status';
    pending = null;
  }

  function setStatus(msg, isErr, isOk) {
    statusEl.textContent = msg;
    statusEl.className = 'load-status' + (isErr ? ' err' : isOk ? ' ok' : '');
  }

  // ------------------------------------------------------------------ export ---
  function exportCurrent() {
    const rows = PageEvents.currentRows();
    if (!rows.length) { toast('Nothing to export with the current filters.', true); return; }
    PageEvents.exportRows(rows);
    toast('Exported ' + rows.length + ' filtered events to CSV.');
  }

  /** Trend bar click -> narrow the date range to that bucket. */
  function zoomToBucket(key, grain) {
    const rows = Store.view().trend.find(function (b) { return b.key === key; });
    if (!rows || !rows.rows.length) return;
    let min = rows.rows[0].date, max = rows.rows[0].date;
    rows.rows.forEach(function (r) { if (r.date < min) min = r.date; if (r.date > max) max = r.date; });
    // snap to the natural period bounds
    const d0 = new Date(min), d1 = new Date(max);
    if (grain === 'month') { d0.setDate(1); d1.setMonth(d1.getMonth() + 1, 0); }
    if (grain === 'year') { d0.setMonth(0, 1); d1.setMonth(11, 31); }
    if (grain === 'quarter') {
      d0.setMonth(Math.floor(d0.getMonth() / 3) * 3, 1);
      d1.setMonth(Math.floor(d1.getMonth() / 3) * 3 + 3, 0);
    }
    Store.setDates(U.ymd(d0), U.ymd(d1));
    toast('Date range narrowed to ' + U.fmtDate(d0) + ' – ' + U.fmtDate(d1));
  }

  let toastNode = null, toastTimer = null;
  function toast(msg, isErr) {
    if (!toastNode) {
      toastNode = U.el('div', {
        style: 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:95;' +
          'background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:9px 14px;' +
          'font-size:12.5px;box-shadow:var(--shadow);max-width:76vw;text-align:center'
      });
      document.body.appendChild(toastNode);
    }
    toastNode.textContent = msg;
    toastNode.style.borderColor = isErr ? 'var(--bad)' : 'var(--line)';
    toastNode.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastNode.hidden = true; }, isErr ? 6000 : 3400);
  }

  return { init: init, zoomToBucket: zoomToBucket, toast: toast, openModal: openModal, refresh: refresh };
})();

document.addEventListener('DOMContentLoaded', App.init);
