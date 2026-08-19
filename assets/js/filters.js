/* Left filter rail: date range, quick ranges, multi-select dimensions with
   live NPT-hour counts, active filter chips. */
window.Filters = (function () {
  const wrap = document.getElementById('dimensionFilters');
  const chipsBox = document.getElementById('activeFilters');
  const chipsList = document.getElementById('activeFilterChips');
  const fromEl = document.getElementById('dateFrom');
  const toEl = document.getElementById('dateTo');
  const minEl = document.getElementById('minDuration');

  const searchState = {}; // dimId -> filter text
  const openState = {};   // dimId -> expanded?

  function init() {
    fromEl.addEventListener('change', function () { Store.setDates(fromEl.value, toEl.value); });
    toEl.addEventListener('change', function () { Store.setDates(fromEl.value, toEl.value); });

    minEl.addEventListener('input', U.debounce(function () {
      Store.setMinDuration(parseFloat(minEl.value));
    }, 320));

    document.querySelectorAll('.quick-dates .chip').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = b.dataset.range;
        Store.setQuickRange(r === 'all' ? 'all' : parseInt(r, 10));
      });
    });

    document.getElementById('btnClearFilters').addEventListener('click', function () {
      Store.resetFilters();
    });

    Store.subscribe(function (reason) {
      if (reason === 'search' || reason === 'grain' || reason === 'page') return;
      render();
    });
  }

  function render() {
    const s = Store.state;
    fromEl.value = s.dateFrom || '';
    toEl.value = s.dateTo || '';
    if (minEl.value !== (s.minDuration == null ? '' : String(s.minDuration))) {
      if (document.activeElement !== minEl) minEl.value = s.minDuration == null ? '' : s.minDuration;
    }

    const e = Store.extent();
    if (e.min) { fromEl.min = U.ymd(e.min); toEl.min = U.ymd(e.min); }
    if (e.max) { fromEl.max = U.ymd(e.max); toEl.max = U.ymd(e.max); }

    U.clear(wrap);
    s.availableDims.forEach(function (dim) {
      wrap.appendChild(dimField(dim));
    });

    const chips = Store.activeFilterChips();
    chipsBox.hidden = !chips.length;
    U.clear(chipsList);
    chips.forEach(function (c) {
      chipsList.appendChild(U.el('button', {
        class: 'chip', text: U.trunc(c.text, 34), title: c.text,
        onclick: function () {
          if (c.special === 'minDuration') { minEl.value = ''; Store.setMinDuration(0); }
          else Store.toggleDim(c.dimId, c.value, false);
        }
      }));
    });
  }

  function dimField(dim) {
    const opts = Store.optionsFor(dim.id);
    const sel = Store.state.dims[dim.id];
    const selCount = sel ? sel.size : 0;
    const q = (searchState[dim.id] || '').toLowerCase();
    const shown = q ? opts.filter(function (o) { return String(o.key).toLowerCase().indexOf(q) >= 0; }) : opts;

    const head = U.el('div', { class: 'field-head' }, [
      U.el('label', { for: 'f-' + dim.id, text: dim.label }),
      selCount ? U.el('button', {
        class: 'btn-link', text: 'clear (' + selCount + ')',
        onclick: function () { Store.clearDim(dim.id); }
      }) : null
    ]);

    const list = U.el('div', { class: 'multi', id: 'f-' + dim.id });
    const limit = 400;
    shown.slice(0, limit).forEach(function (o) {
      const on = sel ? sel.has(o.key) : false;
      const cb = U.el('input', { type: 'checkbox', checked: on ? true : null });
      const row = U.el('label', { class: 'multi-row', title: (o.key || '(blank)') + ' — ' + U.hrs(o.hours) + ' h / ' + o.count + ' events' }, [
        cb,
        U.el('span', { class: 'm-name', text: o.key || '(blank)' }),
        U.el('span', { class: 'm-val', text: U.hrs(o.hours) })
      ]);
      cb.addEventListener('change', function () { Store.toggleDim(dim.id, o.key, cb.checked); });
      list.appendChild(row);
    });
    if (!shown.length) list.appendChild(U.el('div', { class: 'empty', text: 'No values' }));

    const kids = [head];
    if (opts.length > 8) {
      const search = U.el('input', {
        type: 'text', placeholder: 'Search ' + dim.label.toLowerCase(), value: searchState[dim.id] || '',
        style: 'margin-bottom:5px'
      });
      search.addEventListener('input', U.debounce(function () {
        searchState[dim.id] = search.value;
        const parent = search.closest('.field');
        const fresh = dimField(dim);
        parent.replaceWith(fresh);
        const ni = fresh.querySelector('input[type="text"]');
        if (ni) { ni.focus(); ni.setSelectionRange(ni.value.length, ni.value.length); }
      }, 200));
      kids.push(search);
    }
    kids.push(list);
    if (shown.length > limit) kids.push(U.el('div', { class: 'hint', text: shown.length - limit + ' more — use search' }));

    return U.el('div', { class: 'field' }, kids);
  }

  return { init: init, render: render };
})();
