/* Shared helpers: formatting, DOM, aggregation, CSV. */
window.U = (function () {
  const PALETTE = ['#f0821e', '#4a9de0', '#2ea86a', '#b07de0', '#e3b341',
                   '#e5484d', '#3fbfb0', '#8b98a8', '#d9739e', '#7d8ff0'];

  const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function num(v, dp) {
    if (v === null || v === undefined || Number.isNaN(v)) return '–';
    return dp === 1 ? nf1.format(v) : nf0.format(v);
  }

  function hrs(v) {
    if (v == null || Number.isNaN(v)) return '–';
    if (Math.abs(v) >= 1000) return nf0.format(v);
    return nf1.format(v);
  }

  function pct(v, dp) {
    if (v == null || Number.isNaN(v) || !isFinite(v)) return '–';
    return v.toFixed(dp == null ? 1 : dp) + '%';
  }

  function days(h) { return h / 24; }

  /** Compact hours -> "3d 4h" for readability on cards. */
  function dur(h) {
    if (h == null || Number.isNaN(h)) return '–';
    if (h < 24) return nf1.format(h) + ' h';
    const d = Math.floor(h / 24);
    const r = Math.round(h - d * 24);
    return d + 'd ' + r + 'h';
  }

  function el(tag, attrs, kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k === 'text') n.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else if (k === 'dataset') Object.assign(n.dataset, v);
        else n.setAttribute(k, v === true ? '' : v);
      }
    }
    (Array.isArray(kids) ? kids : kids != null ? [kids] : []).forEach(function (c) {
      if (c == null || c === false) return;
      n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return n;
  }

  function svgEl(tag, attrs) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null) continue;
      if (k === 'text') n.textContent = v;
      else n.setAttribute(k, v);
    }
    return n;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** Group rows by a key function, summing hours and counting events. */
  function rollup(rows, keyFn) {
    const m = new Map();
    rows.forEach(function (r) {
      const k = keyFn(r);
      if (k == null || k === '') return;
      let a = m.get(k);
      if (!a) { a = { key: k, hours: 0, count: 0, rows: [] }; m.set(k, a); }
      a.hours += r.duration;
      a.count += 1;
      a.rows.push(r);
    });
    return Array.from(m.values());
  }

  function byHoursDesc(a, b) { return b.hours - a.hours; }

  function sum(rows, f) {
    let t = 0;
    for (let i = 0; i < rows.length; i++) t += f ? f(rows[i]) : rows[i];
    return t;
  }

  function uniq(rows, f) {
    const s = new Set();
    rows.forEach(function (r) { const v = f(r); if (v != null && v !== '') s.add(v); });
    return Array.from(s);
  }

  function topN(arr, n) { return arr.slice().sort(byHoursDesc).slice(0, n); }

  /** Pareto: sorted desc with running cumulative %. */
  function pareto(groups) {
    const s = groups.slice().sort(byHoursDesc);
    const total = sum(s, function (g) { return g.hours; }) || 1;
    let run = 0;
    return s.map(function (g) {
      run += g.hours;
      return Object.assign({}, g, { share: (g.hours / total) * 100, cum: (run / total) * 100 });
    });
  }

  function colorFor(i) { return PALETTE[i % PALETTE.length]; }

  /** Stable colour per category name so charts agree across pages. */
  const _colorCache = new Map();
  function colorKey(key) {
    if (_colorCache.has(key)) return _colorCache.get(key);
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    const c = PALETTE[h % PALETTE.length];
    _colorCache.set(key, c);
    return c;
  }
  function presetColors(keys) {
    _colorCache.clear();
    keys.forEach(function (k, i) { _colorCache.set(k, PALETTE[i % PALETTE.length]); });
  }

  // ---------------------------------------------------------------- dates ---
  function parseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : v;
    if (typeof v === 'number') {
      // Excel serial date (days since 1899-12-30)
      if (v > 20000 && v < 60000) return new Date(Math.round((v - 25569) * 86400000));
      return null;
    }
    let s = String(v).trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/);
    if (m) { // assume DD/MM/YYYY, fall back to MM/DD when day > 12
      let d = +m[1], mo = +m[2];
      if (d > 12 && mo <= 12) { /* dd/mm */ } else if (mo > 12) { const t = d; d = mo; mo = t; }
      return new Date(+m[3], mo - 1, d, +(m[4] || 0), +(m[5] || 0));
    }
    const d2 = new Date(s);
    return isNaN(d2) ? null : d2;
  }

  function ymd(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function fmtDate(d) {
    if (!d) return '–';
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function fmtDateTime(d) {
    if (!d) return '–';
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** Period bucket key + label for trend charts. */
  function bucket(d, grain) {
    const y = d.getFullYear();
    if (grain === 'day') return { key: ymd(d), label: d.getDate() + ' ' + MON[d.getMonth()] };
    if (grain === 'week') {
      const t = new Date(d);
      t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); // ISO Monday
      return { key: 'W' + ymd(t), label: t.getDate() + ' ' + MON[t.getMonth()] };
    }
    if (grain === 'quarter') {
      const q = Math.floor(d.getMonth() / 3) + 1;
      return { key: y + '-Q' + q, label: 'Q' + q + " '" + String(y).slice(2) };
    }
    if (grain === 'year') return { key: String(y), label: String(y) };
    return { key: y + '-' + String(d.getMonth() + 1).padStart(2, '0'), label: MON[d.getMonth()] + " '" + String(y).slice(2) };
  }

  function bucketSeries(rows, grain, valueFn) {
    const m = new Map();
    rows.forEach(function (r) {
      if (!r.date) return;
      const b = bucket(r.date, grain);
      let a = m.get(b.key);
      if (!a) { a = { key: b.key, label: b.label, hours: 0, count: 0, rows: [] }; m.set(b.key, a); }
      a.hours += valueFn ? valueFn(r) : r.duration;
      a.count += 1;
      a.rows.push(r);
    });
    return Array.from(m.values()).sort(function (a, b) { return a.key < b.key ? -1 : 1; });
  }

  // ------------------------------------------------------------------ csv ---
  function toCSV(rows, cols) {
    const head = cols.map(function (c) { return c.label; });
    const lines = [head.map(q).join(',')];
    rows.forEach(function (r) {
      lines.push(cols.map(function (c) { return q(c.get(r)); }).join(','));
    });
    return lines.join('\r\n');
  }

  function q(v) {
    if (v == null) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function download(name, text, mime) {
    const blob = new Blob(['\ufeff' + text], { type: (mime || 'text/csv') + ';charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }

  /** Minimal RFC4180 CSV parser (handles quotes, CRLF, embedded commas). */
  function parseCSV(text) {
    const rows = [];
    let row = [], cell = '', inQ = false;
    text = text.replace(/^\ufeff/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
        } else cell += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (c === '\r') { /* skip */ }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (v) { return String(v).trim() !== ''; }); });
  }

  // -------------------------------------------------------------- tooltip ---
  const tipNode = document.getElementById('tooltip');

  function tip(html, ev) {
    if (!tipNode) return;
    tipNode.innerHTML = html;
    tipNode.hidden = false;
    move(ev);
  }
  function move(ev) {
    if (!tipNode || tipNode.hidden) return;
    const pad = 12;
    const r = tipNode.getBoundingClientRect();
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + r.width > window.innerWidth - 6) x = ev.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 6) y = ev.clientY - r.height - pad;
    tipNode.style.left = Math.max(4, x) + 'px';
    tipNode.style.top = Math.max(4, y) + 'px';
  }
  function untip() { if (tipNode) tipNode.hidden = true; }

  /** Attach hover tooltip to an SVG/HTML node. */
  function hover(node, htmlFn) {
    node.addEventListener('mouseenter', function (e) { tip(htmlFn(), e); });
    node.addEventListener('mousemove', move);
    node.addEventListener('mouseleave', untip);
    return node;
  }

  function tipRows(title, rows) {
    return '<div class="tt-title">' + esc(title) + '</div>' + rows.map(function (r) {
      return '<div class="tt-row"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>';
    }).join('');
  }

  function debounce(fn, ms) {
    let t;
    return function () {
      const a = arguments, c = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(c, a); }, ms || 180);
    };
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

  /** Nice axis max + step for a value range starting at 0. */
  function niceScale(max, ticks) {
    if (!(max > 0)) return { max: 1, step: 0.5 };
    const raw = max / (ticks || 4);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    return { max: Math.ceil(max / step) * step, step: step };
  }

  function trunc(s, n) {
    s = String(s == null ? '' : s);
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  return {
    PALETTE: PALETTE, num: num, hrs: hrs, pct: pct, dur: dur, days: days,
    el: el, svgEl: svgEl, esc: esc, clear: clear,
    rollup: rollup, byHoursDesc: byHoursDesc, sum: sum, uniq: uniq, topN: topN, pareto: pareto,
    colorFor: colorFor, colorKey: colorKey, presetColors: presetColors,
    parseDate: parseDate, ymd: ymd, fmtDate: fmtDate, fmtDateTime: fmtDateTime,
    bucket: bucket, bucketSeries: bucketSeries,
    toCSV: toCSV, download: download, parseCSV: parseCSV,
    tip: tip, untip: untip, hover: hover, tipRows: tipRows,
    debounce: debounce, niceScale: niceScale, trunc: trunc
  };
})();
