/* Schema, ingestion and normalisation.
   Accepts the source NPT Excel (.xlsx/.xls) or a CSV export. Header names are
   auto-detected from a synonym list; anything unmatched can be mapped in the UI. */
window.Data = (function () {

  /* Canonical fields. `role` drives which filters/visuals get built. */
  const FIELDS = [
    { id: 'eventId',        label: 'Event ID',        aliases: ['eventid', 'nptid', 'id', 'eventno', 'eventnumber', 'srno', 'slno', 'recordid'] },
    { id: 'well',           label: 'Well',            required: true, role: 'dim', aliases: ['well', 'wellname', 'wellno', 'wellbore', 'wellborename', 'wellid', 'wellnumber'] },
    { id: 'rig',            label: 'Rig',             role: 'dim', aliases: ['rig', 'rigname', 'rigno', 'rigid', 'drillingrig', 'unit'] },
    { id: 'field',          label: 'Field / Asset',   role: 'dim', aliases: ['field', 'asset', 'fieldname', 'assetname', 'area', 'block', 'region', 'fieldasset', 'businessunit'] },
    { id: 'date',           label: 'Date',            required: true, aliases: ['date', 'nptdate', 'eventdate', 'reportdate', 'startdate', 'day', 'reportingdate'] },
    { id: 'start',          label: 'NPT start time',  aliases: ['starttime', 'start', 'fromtime', 'nptstart', 'startdatetime', 'timefrom', 'from'] },
    { id: 'end',            label: 'NPT end time',    aliases: ['endtime', 'end', 'totime', 'nptend', 'enddatetime', 'timeto', 'to'] },
    { id: 'duration',       label: 'Duration (hours)', required: true, aliases: ['durationhours', 'duration', 'npthours', 'hours', 'nptduration', 'losttime', 'losttimehours', 'hrs', 'nptinhours', 'timelost', 'durationhrs'] },
    { id: 'category',       label: 'NPT category',    role: 'dim', level: 1, aliases: ['causecategory', 'category', 'nptcategory', 'maincategory', 'nptmaincategory', 'problemcategory', 'npttype', 'level1'] },
    { id: 'subCategory',    label: 'NPT sub-category', role: 'dim', level: 2, aliases: ['causedetail', 'subcategory', 'nptsubcategory', 'subcause', 'subcat', 'secondarycategory', 'subtype', 'level2', 'system'] },
    { id: 'rootCause',      label: 'Root cause',      role: 'dim', level: 3, aliases: ['rootcause', 'cause', 'reason', 'failuremode', 'nptcause', 'detailedcause', 'level3'] },
    { id: 'operation',      label: 'Drilling operation', role: 'dim', aliases: ['drillingphase', 'operation', 'drillingoperation', 'activity', 'phase', 'operationtype', 'jobtype', 'opcode'] },
    { id: 'holeSection',    label: 'Hole section',    role: 'dim', aliases: ['holesection', 'section', 'holesize', 'casingsize', 'wellsection', 'phasesection'] },
    { id: 'depth',          label: 'Depth (m)',       aliases: ['depth', 'depthm', 'md', 'measureddepth', 'depthmd', 'holedepth'] },
    { id: 'classification', label: 'Planned / Unplanned', role: 'dim', aliases: ['classification', 'nptclassification', 'plannedunplanned', 'plannedvsunplanned', 'planned', 'nptclass', 'plannedstatus'] },
    { id: 'avoidability',   label: 'Avoidable / Unavoidable', role: 'dim', aliases: ['avoidability', 'avoidable', 'avoidableunavoidable', 'avoidablevsunavoidable', 'preventability', 'preventable'] },
    { id: 'contractor',     label: 'Contractor',      role: 'dim', aliases: ['contractor', 'company', 'servicecompany', 'servicecontractor', 'vendor'] },
    { id: 'responsibleParty', label: 'Accountable party', role: 'dim', aliases: ['primaryresponsibleparty', 'responsibleparty', 'responsible', 'accountability', 'accountable', 'owner'] },
    { id: 'rigType',        label: 'Rig type',        role: 'dim', aliases: ['rigtype', 'rigclass'] },
    { id: 'wellType',       label: 'Well type',       role: 'dim', aliases: ['welltype', 'wellprofile', 'trajectory', 'holetype'] },
    { id: 'remarks',        label: 'Remarks',         aliases: ['remarks', 'remark', 'comments', 'comment', 'notes', 'narrative', 'details', 'observation'] }
  ];

  /* Filter panel order — only dimensions with data are rendered. */
  const FILTER_DIMS = [
    { id: 'field', label: 'Field / Asset' },
    { id: 'rig', label: 'Rig' },
    { id: 'well', label: 'Well' },
    { id: 'category', label: 'NPT Category' },
    { id: 'subCategory', label: 'Sub-category' },
    { id: 'rootCause', label: 'Root Cause' },
    { id: 'operation', label: 'Operation' },
    { id: 'holeSection', label: 'Hole Section' },
    { id: 'classification', label: 'Planned / Unplanned' },
    { id: 'avoidability', label: 'Avoidable / Unavoidable' },
    { id: 'contractor', label: 'Contractor' },
    { id: 'responsibleParty', label: 'Accountable Party' },
    { id: 'rigType', label: 'Rig Type' },
    { id: 'wellType', label: 'Well Type' }
  ];

  /* The cause hierarchy the dashboard drills through. Files vary: some carry all
     three levels, the ONGC workshop export carries two (category + detail). Only
     levels with data are surfaced, so no empty drill column is ever shown. */
  const LEVELS = [
    { id: 'category', label: 'Category' },
    { id: 'subCategory', label: 'Sub-category' },
    { id: 'rootCause', label: 'Root cause' }
  ];

  function hierarchy(rows) {
    return LEVELS.filter(function (l) {
      return rows.some(function (r) { return r[l.id]; });
    });
  }

  const WELL_REF_FIELDS = {
    well: ['well', 'wellname', 'wellno', 'wellbore', 'wellid'],
    productiveHours: ['productivehours', 'productive', 'ptime', 'producttime', 'operatinghours'],
    totalHours: ['totaloperatinghours', 'totalhours', 'totaltime', 'actualhours', 'rigtimehours', 'totalrigtime'],
    plannedDays: ['planneddays', 'plandays', 'afedays', 'plannedduration'],
    spudDate: ['spuddate', 'spud'],
    totalDepth: ['totaldepthm', 'totaldepth', 'td', 'finaldepth']
  };

  function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  /** Map raw header row -> canonical field ids. */
  function autoMap(headers) {
    const used = new Set();
    const map = {};
    const nh = headers.map(norm);
    FIELDS.forEach(function (f) {
      const cands = [norm(f.id), norm(f.label)].concat(f.aliases);
      for (let ci = 0; ci < cands.length; ci++) {
        const idx = nh.findIndex(function (h, i) { return !used.has(i) && h === cands[ci]; });
        if (idx >= 0) { map[f.id] = idx; used.add(idx); return; }
      }
      // loose contains-match fallback
      for (let ci = 0; ci < cands.length; ci++) {
        if (cands[ci].length < 5) continue;
        const idx = nh.findIndex(function (h, i) { return !used.has(i) && h.indexOf(cands[ci]) >= 0; });
        if (idx >= 0) { map[f.id] = idx; used.add(idx); return; }
      }
    });
    return map;
  }

  function cleanText(v) {
    if (v == null) return '';
    const s = String(v).trim().replace(/\s+/g, ' ');
    return s === '-' || s.toLowerCase() === 'n/a' || s.toLowerCase() === 'na' ? '' : s;
  }

  function toNum(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).replace(/,/g, '').trim();
    // "12:30" style durations -> hours
    const hm = s.match(/^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/);
    if (hm) return +hm[1] + (+hm[2]) / 60 + (+(hm[3] || 0)) / 3600;
    const n = parseFloat(s.replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : null;
  }

  /** Normalise the planned / avoidable flags to a consistent 2-value domain.
      Negative words are tested first: "unplanned" contains "plan". */
  function normFlag(v, aWords, bWords, aLabel, bLabel) {
    const s = norm(v);
    if (!s) return '';
    if (s === 'yes' || s === 'y' || s === 'true' || s === '1') return aLabel;
    if (s === 'no' || s === 'n' || s === 'false' || s === '0') return bLabel;
    for (const w of bWords) if (s.indexOf(w) >= 0) return bLabel;
    for (const w of aWords) if (s.indexOf(w) >= 0) return aLabel;
    return cleanText(v);
  }

  /** Build normalised event rows from a matrix + column mapping. */
  function buildRows(matrix, map, headers) {
    const out = [];
    const get = function (r, id) {
      const i = map[id];
      return i == null || i < 0 ? null : r[i];
    };

    for (let ri = 0; ri < matrix.length; ri++) {
      const r = matrix[ri];
      let start = U.parseDate(get(r, 'start'));
      let end = U.parseDate(get(r, 'end'));
      let date = U.parseDate(get(r, 'date')) || (start ? new Date(start) : null);
      let duration = toNum(get(r, 'duration'));

      // derive whichever of duration / date is missing
      if (duration == null && start && end) duration = (end - start) / 3600000;
      if (duration != null && duration < 0) duration = null;
      if (!date && end) date = new Date(end);
      if (duration == null || !(duration > 0) || !date) continue;

      // a start time without a date component inherits the event date
      if (start && date && Math.abs(start - date) > 3 * 86400000 && !get(r, 'date')) date = new Date(start);

      // Only ever report clock times the source actually supplies. A date-only
      // column must not become a midnight start time, so when there is no start
      // or end column and the date carries no time, both are left empty and the
      // Start/End columns simply do not appear.
      if (!start && date && /\d{1,2}:\d{2}/.test(String(get(r, 'date') || ''))) start = new Date(date);
      if (start && !end) end = new Date(start.getTime() + duration * 3600000);
      else if (!start && end) start = new Date(end.getTime() - duration * 3600000);

      const cat = cleanText(get(r, 'category')) || 'Uncategorised';
      out.push({
        idx: out.length,
        eventId: cleanText(get(r, 'eventId')) || 'ROW-' + (ri + 2),
        well: cleanText(get(r, 'well')) || 'Unassigned',
        rig: cleanText(get(r, 'rig')),
        field: cleanText(get(r, 'field')),
        wellType: cleanText(get(r, 'wellType')),
        date: date,
        dateKey: U.ymd(date),
        start: start,
        end: end,
        duration: duration,
        category: cat,
        subCategory: cleanText(get(r, 'subCategory')),
        rootCause: cleanText(get(r, 'rootCause')),
        operation: cleanText(get(r, 'operation')),
        holeSection: cleanText(get(r, 'holeSection')),
        depth: toNum(get(r, 'depth')),
        classification: normFlag(get(r, 'classification'), ['plan'], ['unplan', 'unschedul'], 'Planned', 'Unplanned'),
        avoidability: normFlag(get(r, 'avoidability'), ['avoid', 'prevent'], ['unavoid', 'nonavoid', 'unprevent'], 'Avoidable', 'Unavoidable'),
        contractor: cleanText(get(r, 'contractor')),
        remarks: cleanText(get(r, 'remarks'))
      });
    }

    return { rows: out, headers: headers, skipped: matrix.length - out.length };
  }

  /** Optional per-well reference sheet gives a denominator for NPT %. */
  function buildWellRef(matrix, headers) {
    const nh = headers.map(norm);
    const find = function (aliases) {
      for (const a of aliases) { const i = nh.indexOf(a); if (i >= 0) return i; }
      for (const a of aliases) { const i = nh.findIndex(function (h) { return h.indexOf(a) >= 0; }); if (i >= 0) return i; }
      return -1;
    };
    const ix = {};
    for (const k in WELL_REF_FIELDS) ix[k] = find(WELL_REF_FIELDS[k]);
    if (ix.well < 0) return null;

    const m = new Map();
    matrix.forEach(function (r) {
      const w = cleanText(r[ix.well]);
      if (!w) return;
      const prod = ix.productiveHours >= 0 ? toNum(r[ix.productiveHours]) : null;
      const tot = ix.totalHours >= 0 ? toNum(r[ix.totalHours]) : null;
      m.set(w, {
        well: w,
        productiveHours: prod,
        totalHours: tot,
        plannedDays: ix.plannedDays >= 0 ? toNum(r[ix.plannedDays]) : null,
        spudDate: ix.spudDate >= 0 ? U.parseDate(r[ix.spudDate]) : null,
        totalDepth: ix.totalDepth >= 0 ? toNum(r[ix.totalDepth]) : null
      });
    });
    return m.size ? m : null;
  }

  // --------------------------------------------------------------- lookups ---
  /* Reference sheets carry attributes the event rows lack. Rig_Profiles supplies
     each rig's operating location (the asset) and rig type; Cause_Reference
     supplies the accountable party per cause category. Only these attributes are
     read — everything else on those sheets is ignored. */
  const LOOKUP_KEYS = ['rig', 'well', 'category', 'subCategory'];

  const LOOKUP_ATTRS = [
    { id: 'field', aliases: ['location', 'asset', 'field', 'area', 'block', 'region', 'basin'] },
    { id: 'rigType', aliases: ['type', 'rigtype', 'rigclass'] },
    { id: 'responsibleParty', aliases: ['primaryresponsibleparty', 'responsibleparty', 'responsible', 'accountable', 'owner'] }
  ];

  /** Build { keyField, attrs, map } from a reference sheet, or null if unusable. */
  function buildLookup(headers, rows) {
    const nh = headers.map(norm);

    let keyField = null, keyIdx = -1;
    for (const k of LOOKUP_KEYS) {
      const f = FIELDS.find(function (x) { return x.id === k; });
      const cands = [norm(k)].concat(f ? f.aliases : []);
      for (const c of cands) {
        const i = nh.indexOf(c);
        if (i >= 0) { keyField = k; keyIdx = i; break; }
      }
      if (keyField) break;
    }
    if (!keyField) return null;

    const attrs = [];
    LOOKUP_ATTRS.forEach(function (a) {
      for (const c of a.aliases) {
        const i = nh.indexOf(c);
        if (i >= 0 && i !== keyIdx) { attrs.push({ id: a.id, idx: i }); return; }
      }
    });
    if (!attrs.length) return null;

    // Grouped reference sheets (Cause_Reference) name the key only on the first
    // row of each block, so carry it down and keep the first non-empty attribute.
    const map = new Map();
    let lastKey = '';
    rows.forEach(function (r) {
      const k = cleanText(r[keyIdx]) || lastKey;
      if (!k) return;
      lastKey = k;
      let rec = map.get(k);
      if (!rec) { rec = {}; map.set(k, rec); }
      attrs.forEach(function (a) {
        const v = cleanText(r[a.idx]);
        if (v && !rec[a.id]) rec[a.id] = v;
      });
    });

    return { keyField: keyField, attrs: attrs.map(function (a) { return a.id; }), map: map, size: map.size };
  }

  /** Fill blank fields on event rows from the lookups. Never overwrites source data. */
  function applyLookups(rows, lookups) {
    const applied = [];
    (lookups || []).forEach(function (lk) {
      if (!lk) return;
      let hits = 0;
      rows.forEach(function (r) {
        const rec = lk.map.get(r[lk.keyField]);
        if (!rec) return;
        let touched = false;
        lk.attrs.forEach(function (id) {
          if (rec[id] && !r[id]) { r[id] = rec[id]; touched = true; }
        });
        if (touched) hits++;
      });
      if (hits) applied.push({ keyField: lk.keyField, attrs: lk.attrs, rows: hits, name: lk.name });
    });
    return applied;
  }

  // ------------------------------------------------------------- ingestion ---
  function fromMatrix(matrix) {
    if (!matrix || matrix.length < 2) throw new Error('No tabular data found.');
    // find the header row: first row where >=3 canonical fields resolve
    let hi = 0, best = -1;
    for (let i = 0; i < Math.min(12, matrix.length); i++) {
      const score = Object.keys(autoMap(matrix[i])).length;
      if (score > best) { best = score; hi = i; }
    }
    const headers = matrix[hi].map(function (h) { return cleanText(h); });
    return { headers: headers, body: matrix.slice(hi + 1), map: autoMap(headers) };
  }

  function readCSVText(text) { return fromMatrix(U.parseCSV(text)); }

  function loadXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (window.__xlsxPromise) return window.__xlsxPromise;
    window.__xlsxPromise = new Promise(function (res, rej) {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.onload = function () { res(window.XLSX); };
      s.onerror = function () {
        rej(new Error('Excel reader could not be loaded (no internet). Save the sheet as CSV and load that instead.'));
      };
      document.head.appendChild(s);
    });
    return window.__xlsxPromise;
  }

  /** Reads a File; resolves { headers, body, map, sheets } */
  function readFile(file) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
      return file.text().then(function (t) {
        const p = readCSVText(t);
        p.sheetName = 'CSV';
        return p;
      });
    }
    return loadXLSX().then(function (XLSX) {
      return file.arrayBuffer().then(function (buf) {
        const wb = XLSX.read(buf, { cellDates: true });
        // pick the sheet with the most recognisable NPT columns
        let bestSheet = wb.SheetNames[0], bestScore = -1, bestMatrix = null;
        wb.SheetNames.forEach(function (sn) {
          const mtx = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: '' });
          if (!mtx.length) return;
          let score = -1;
          for (let i = 0; i < Math.min(12, mtx.length); i++) {
            score = Math.max(score, Object.keys(autoMap(mtx[i])).length);
          }
          score += Math.min(mtx.length / 500, 2); // prefer the bigger table on ties
          if (score > bestScore) { bestScore = score; bestSheet = sn; bestMatrix = mtx; }
        });
        if (!bestMatrix) throw new Error('Workbook has no readable sheet.');
        const p = fromMatrix(bestMatrix);
        p.sheetName = bestSheet;
        p.sheets = wb.SheetNames;

        // Remaining sheets: use them for NPT % (well operating hours) where
        // possible, otherwise as attribute lookups (rig location, rig type...).
        p.lookups = [];
        wb.SheetNames.forEach(function (sn) {
          if (sn === bestSheet) return;
          const mtx = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: '' });
          if (mtx.length < 2) return;
          const parsed = fromMatrix(mtx);
          if (!p.wellRef) {
            const ref = buildWellRef(parsed.body, parsed.headers);
            if (ref && ref.size > 1) { p.wellRef = ref; return; }
          }
          const lk = buildLookup(parsed.headers, parsed.body);
          if (lk) { lk.name = sn; p.lookups.push(lk); }
        });
        return p;
      });
    });
  }

  // ---------------------------------------------------------------- bundle ---
  /* Payload produced by tools/prepare_dataset.py: the main sheet plus its lookup
     sheets, already stripped of title rows. Served as JSON over http and inlined
     as dataset.js for file:// use. */
  function fromBundle(b) {
    if (!b || !b.main || !b.main.headers) throw new Error('Malformed dataset bundle.');
    const map = autoMap(b.main.headers);
    const built = buildRows(b.main.rows, map, b.main.headers);
    if (!built.rows.length) throw new Error('Dataset bundle produced no usable rows.');

    const lookups = (b.lookups || []).map(function (l) {
      const lk = buildLookup(l.headers, l.rows);
      if (lk) lk.name = l.name;
      return lk;
    }).filter(Boolean);

    built.enriched = applyLookups(built.rows, lookups);
    built.sourceName = (b.name || 'Dataset') + ' · ' + built.rows.length + ' events';
    built.sheet = b.sheet;
    built.generatedAt = b.generatedAt;
    return built;
  }

  /** Bundle inlined by data/dataset.js, for opening index.html straight off disk. */
  function inlineBundle() {
    return window.NPT_DATASET ? fromBundle(window.NPT_DATASET) : null;
  }

  return {
    FIELDS: FIELDS, FILTER_DIMS: FILTER_DIMS, LEVELS: LEVELS, hierarchy: hierarchy,
    autoMap: autoMap, buildRows: buildRows, buildWellRef: buildWellRef,
    buildLookup: buildLookup, applyLookups: applyLookups,
    readFile: readFile, readCSVText: readCSVText,
    fromBundle: fromBundle, inlineBundle: inlineBundle, norm: norm
  };
})();
