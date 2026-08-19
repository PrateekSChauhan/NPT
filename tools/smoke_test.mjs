/* End-to-end test for the Drilling NPT Dashboard.
   Starts its own localhost server, drives headless Chrome over CDP, and
   reconciles what the dashboard computes against the KPI tables the ONGC
   workbook publishes in its own Summary_Stats sheet.
   Run:  node tools/smoke_test.mjs   */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9333;
const WEB_PORT = 8765;
const BASE = `http://localhost:${WEB_PORT}/`;

/* ---- Oracles: transcribed from the workbook's Summary_Stats sheet ---------- */
const EXPECT = {
  events: 545,
  hours: 8984.9,
  avg: 16.5,
  categories: {
    'Weather/Environment': [83, 3337.4],
    'Equipment Failure': [188, 2003.5],
    'Formation/Geological': [111, 1568.9],
    'Well Control': [25, 808.3],
    'Logistics/Supply': [39, 752.7],
    'HR/Crew': [91, 460],
    'Third Party/Regulatory': [8, 54.1]
  },
  rigs: {
    'Sagar Bhushan': [121, 2276.3],
    'Sagar Prabha': [101, 1802.9],
    'Sagar Kiran': [120, 1756.7],
    'Sagar Ekta': [81, 1291.8],
    'Sagar Sampada': [55, 1046.6],
    'Sagar Vijay': [67, 810.6]
  },
  months: {
    "Jan '24": [89, 1356.2], "Feb '24": [66, 815.1], "Mar '24": [91, 1624.4],
    "Apr '24": [94, 1396.8], "May '24": [87, 1175.7], "Jun '24": [118, 2616.7]
  },
  // Rig_Profiles sheet — should reach event rows through the lookup join
  rigLocations: ['Mumbai High North', 'Mumbai High South', 'Heera Asset',
                 'KG Basin', 'Bassein Field', 'Mumbai High East']
};

const profile = mkdtempSync(join(tmpdir(), 'npt-chrome-'));
const fail = [];
const errors = [];
let ws, msgId = 0, session;
const pending = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const web = spawn('python3', ['tools/serve.py', String(WEB_PORT)], { cwd: ROOT, stdio: 'ignore' });
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--window-size=1600,1200', 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });

function send(method, params = {}, sessionId) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}

async function waitForJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return r.json(); } catch {}
    await sleep(250);
  }
  throw new Error('timed out waiting for ' + url);
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true, userGesture: true
  }, session);
  if (r.exceptionDetails) {
    throw new Error('eval threw: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  }
  return r.result.value;
}

function check(name, cond, detail) {
  if (cond) console.log('  ok   ' + name);
  else { console.log('  FAIL ' + name + (detail ? '  → ' + detail : '')); fail.push(name); }
}

/** Compare a {key:[count,hours]} table the dashboard produced against the oracle. */
function reconcile(label, actual, expected, tol = 0.06) {
  const problems = [];
  for (const [key, [ec, eh]] of Object.entries(expected)) {
    const a = actual[key];
    if (!a) { problems.push(`${key}: missing`); continue; }
    if (a[0] !== ec) problems.push(`${key}: ${a[0]} events vs ${ec}`);
    if (Math.abs(a[1] - eh) > tol) problems.push(`${key}: ${a[1]}h vs ${eh}h`);
  }
  const extra = Object.keys(actual).filter(k => !(k in expected));
  if (extra.length) problems.push('unexpected: ' + extra.join(', '));
  check(label, problems.length === 0, problems.slice(0, 4).join(' | '));
}

/* Independent oracles derived from the served dataset in Node, so the dashboard's
   own aggregation code is never used to verify itself. */
function deriveOracles(bundle) {
  const h = bundle.main.headers.map(x => x.toLowerCase());
  const ix = n => h.findIndex(x => x.includes(n));
  const c = { rig: ix('rig'), hrs: ix('hour'), date: ix('date'), detail: ix('detail') };
  const rows = bundle.main.rows;

  const span = new Map();
  for (const r of rows) {
    const d = String(r[c.date]).slice(0, 10);
    const s = span.get(r[c.rig]) || { min: d, max: d };
    if (d < s.min) s.min = d;
    if (d > s.max) s.max = d;
    span.set(r[c.rig], s);
  }
  let rigDays = 0;
  for (const s of span.values()) {
    rigDays += Math.round((new Date(s.max) - new Date(s.min)) / 86400000) + 1;
  }
  const totalHours = rows.reduce((a, r) => a + Number(r[c.hrs]), 0);
  return {
    rigDays,
    calendarPct: (totalHours / (rigDays * 24)) * 100,
    stuckPipe: rows.filter(r => /stuck pipe/i.test(String(r[c.detail]))).length
  };
}

try {
  const bundle = await waitForJson(BASE + 'data/dataset.json');
  const ORACLE = deriveOracles(bundle);
  console.log('server up on ' + BASE);
  console.log('derived oracles: ' + JSON.stringify(ORACLE));

  const version = await waitForJson(`http://127.0.0.1:${CDP_PORT}/json/version`);
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      errors.push(m.params.type + ': ' + m.params.args.map(a => a.description || a.value).join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    }
  };

  const target = await send('Target.createTarget', { url: 'about:blank' });
  session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, session);
  await send('Page.enable', {}, session);
  await send('Page.navigate', { url: BASE }, session);
  await sleep(2600);

  // ------------------------------------------------ load over localhost ---
  console.log('\nDataset load (over http)');
  const load = await evaluate(`(() => ({
    rows: Store.state.rows.length,
    source: Store.state.sourceName,
    skipped: Store.state.skipped,
    levels: Store.state.levels.map(l => l.id),
    dims: Store.state.availableDims.map(d => d.id),
    enriched: Store.state.enriched
  }))()`);
  console.log('  ' + JSON.stringify(load));
  check('all 545 events loaded from localhost', load.rows === EXPECT.events, 'rows=' + load.rows);
  check('no rows silently dropped', load.skipped === 0, 'skipped=' + load.skipped);
  check('source is the ONGC workbook', /ONGC_NPT_Workshop_Dataset/.test(load.source), load.source);
  check('cause hierarchy detected as 2 levels',
    JSON.stringify(load.levels) === '["category","subCategory"]', JSON.stringify(load.levels));

  // ------------------------------------------------------ lookup joins ---
  console.log('\nReference sheet joins');
  const join = await evaluate(`(() => {
    const r = Store.state.rows;
    const f = [...new Set(r.map(x => x.field))].filter(Boolean).sort();
    const t = [...new Set(r.map(x => x.rigType))].filter(Boolean).sort();
    const p = [...new Set(r.map(x => x.responsibleParty))].filter(Boolean).sort();
    return { fields: f, types: t, parties: p.length,
             fieldCoverage: r.filter(x => x.field).length,
             partyCoverage: r.filter(x => x.responsibleParty).length, total: r.length };
  })()`);
  console.log('  ' + JSON.stringify(join));
  check('rig location joined onto every event as asset',
    join.fieldCoverage === EXPECT.events &&
    EXPECT.rigLocations.every(l => join.fields.includes(l)), JSON.stringify(join.fields));
  check('rig type joined from Rig_Profiles',
    join.types.length === 3 && join.types.includes('Semi-Submersible'), JSON.stringify(join.types));
  check('accountable party joined from Cause_Reference',
    join.partyCoverage === EXPECT.events && join.parties === 7,
    join.partyCoverage + '/' + EXPECT.events + ' rows, ' + join.parties + ' parties');
  check('lookups reported to the UI', load.enriched.length === 2, JSON.stringify(load.enriched));

  // ------------------------------- reconcile against Summary_Stats ---
  console.log('\nReconciliation vs workbook Summary_Stats');
  const totals = await evaluate(`(() => {
    const v = Store.view();
    return { hours: +v.hours.toFixed(1), count: v.count, avg: +v.avg.toFixed(1),
             wells: v.wellCount, rigs: v.rigCount };
  })()`);
  console.log('  ' + JSON.stringify(totals));
  check(`total NPT = ${EXPECT.hours} h`, Math.abs(totals.hours - EXPECT.hours) < 0.06, totals.hours + '');
  check(`event count = ${EXPECT.events}`, totals.count === EXPECT.events, totals.count + '');
  check(`avg per event = ${EXPECT.avg} h`, Math.abs(totals.avg - EXPECT.avg) < 0.06, totals.avg + '');
  check('6 rigs, 18 wells', totals.rigs === 6 && totals.wells === 18, JSON.stringify(totals));

  const tbl = dim => `(() => Object.fromEntries(U.rollup(Store.view().rows, r => r.${dim})
      .map(g => [g.key, [g.count, +g.hours.toFixed(1)]])))()`;
  reconcile('NPT by cause category matches workbook', await evaluate(tbl('category')), EXPECT.categories);
  reconcile('NPT by rig matches workbook', await evaluate(tbl('rig')), EXPECT.rigs);

  const monthly = await evaluate(`(() => { Store.setGrain('month');
    return Object.fromEntries(Store.view().trend.map(b => [b.label, [b.count, +b.hours.toFixed(1)]])); })()`);
  reconcile('monthly trend matches workbook', monthly, EXPECT.months);

  const pareto = await evaluate(`(() => { const p = U.pareto(Store.view().cats);
    return { top: p[0].key, topShare: +p[0].share.toFixed(1), cum: +p[p.length-1].cum.toFixed(1),
             vital: p.filter(x => x.cum <= 80).map(x => x.key) }; })()`);
  console.log('  ' + JSON.stringify(pareto));
  check('Pareto: Weather/Environment leads at 37.1%',
    pareto.top === 'Weather/Environment' && Math.abs(pareto.topShare - 37.1) < 0.1, JSON.stringify(pareto));
  check('Pareto cumulative closes at 100%', Math.abs(pareto.cum - 100) < 0.15, pareto.cum + '');

  const integrity = await evaluate(`(() => { const v = Store.view();
    const s = a => a.reduce((x, g) => x + g.hours, 0);
    return { cat: Math.abs(s(v.cats) - v.hours), well: Math.abs(s(v.wells) - v.hours),
             rig: Math.abs(s(v.rigs) - v.hours), field: Math.abs(s(v.fields) - v.hours),
             trend: Math.abs(v.trend.reduce((x, b) => x + b.hours, 0) - v.hours) }; })()`);
  check('every rollup reconciles to the total',
    Object.values(integrity).every(d => d < 0.01), JSON.stringify(integrity));

  // ------------------------------------------------------------ NPT % ---
  console.log('\nNPT %');
  const pct = await evaluate(`(() => { const p = Store.view().nptPct;
    return p && { pct: +p.pct.toFixed(2), basis: p.basis, label: p.label, days: Math.round(p.denom/24) }; })()`);
  console.log('  ' + JSON.stringify(pct));
  check('NPT % falls back to calendar rig time and is labelled',
    pct && pct.basis === 'calendar' && /calendar rig time/.test(pct.label), JSON.stringify(pct));
  check('NPT % denominator = summed rig activity spans (' + ORACLE.rigDays + ' rig-days)',
    pct && pct.days === ORACLE.rigDays, pct && pct.days + ' vs ' + ORACLE.rigDays);
  check('NPT % value matches independent calculation',
    pct && Math.abs(pct.pct - ORACLE.calendarPct) < 0.02,
    pct && pct.pct + ' vs ' + ORACLE.calendarPct.toFixed(2));

  // ------------------------------------------------------- page render ---
  console.log('\nPage 1 — Overview');
  const p1 = await evaluate(`(() => ({
    kpis: document.querySelectorAll('#page-overview .kpi').length,
    svgs: document.querySelectorAll('#page-overview svg.chart').length,
    insights: document.querySelectorAll('#page-overview .insight').length,
    filterRows: document.querySelectorAll('#dimensionFilters .multi-row').length,
    nptCard: [...document.querySelectorAll('#page-overview .kpi')]
      .map(k => k.textContent).find(t => t.includes('NPT %')),
    composition: [...document.querySelectorAll('#page-overview .card')]
      .map(c => c.textContent).find(t => t.includes('NPT composition'))
  }))()`);
  console.log('  ' + JSON.stringify(p1));
  check('KPI cards render', p1.kpis >= 8, 'kpis=' + p1.kpis);
  // trend + composition donut + Pareto. Planned/Avoidable donuts are absent by
  // design: this file carries neither column, so the card falls back to category.
  check('overview charts render', p1.svgs >= 3, 'svgs=' + p1.svgs);
  check('composition card falls back to category split',
    /Category split/.test(p1.composition || ''), p1.composition);
  check('insights generated', p1.insights >= 4, 'insights=' + p1.insights);
  check('filter rail populated', p1.filterRows > 40, 'rows=' + p1.filterRows);
  check('NPT % card states its basis', /calendar rig time/.test(p1.nptCard || ''), p1.nptCard);

  const cov = await evaluate(`(() => {
    const card = [...document.querySelectorAll('#page-overview .card')]
      .find(c => /Data coverage/.test(c.textContent));
    if (!card) return null;
    const tag = cls => [...card.querySelectorAll('.tag.' + cls)].map(t => t.textContent);
    return { available: tag('tag-green').length + tag('tag-amber').length,
             missing: tag('tag-grey'), joined: /Joined from reference sheets/.test(card.textContent) };
  })()`);
  console.log('  coverage: ' + JSON.stringify(cov));
  check('data coverage card lists the absent PRD fields',
    cov && ['Hole section', 'Depth', 'Planned vs unplanned', 'Avoidable vs unavoidable', 'Remarks']
      .every(f => cov.missing.includes(f)), JSON.stringify(cov && cov.missing));
  check('data coverage card credits the reference-sheet joins', cov && cov.joined);

  console.log('\nPage 2 — Analysis');
  await evaluate(`Nav.go('analysis')`);
  await sleep(800);
  const p2 = await evaluate(`(() => ({
    cards: document.querySelectorAll('#page-analysis .card').length,
    svgs: document.querySelectorAll('#page-analysis svg.chart').length,
    drillCols: document.querySelectorAll('#page-analysis .grid > .card .card-head h3').length,
    matrix: document.querySelectorAll('#page-analysis .matrix td.cell').length,
    scatter: document.querySelectorAll('#page-analysis circle.point').length,
    firstTwo: [...document.querySelectorAll('#page-analysis .card-head h3')].slice(0,2).map(h => h.textContent)
  }))()`);
  console.log('  ' + JSON.stringify(p2));
  check('analysis page renders', p2.cards >= 6 && p2.svgs >= 5, JSON.stringify(p2));
  check('drill columns follow the 2 levels in the file',
    p2.firstTwo[0] === '1 · Category' && p2.firstTwo[1] === '2 · Sub-category', JSON.stringify(p2.firstTwo));
  check('heat matrix populated', p2.matrix > 40, 'cells=' + p2.matrix);
  check('benchmark scatter populated', p2.scatter > 5, 'pts=' + p2.scatter);

  const drill = await evaluate(`(() => {
    Store.setDrill('category', 'Equipment Failure');
    const afterCat = Store.view();
    const sub = U.rollup(afterCat.rows, r => r.subCategory).sort(U.byHoursDesc)[0].key;
    Store.setDrill('subCategory', sub);
    const v = Store.view();
    return { catHours: +afterCat.hours.toFixed(1), catCount: afterCat.count, sub,
             subCount: v.count, distinct: new Set(v.rows.map(r => r.subCategory)).size,
             crumbs: document.querySelectorAll('#page-analysis .crumb').length }; })()`);
  console.log('  ' + JSON.stringify(drill));
  check('drilling Equipment Failure gives the workbook figure',
    drill.catCount === 188 && Math.abs(drill.catHours - 2003.5) < 0.06, JSON.stringify(drill));
  check('second level narrows to one sub-category', drill.distinct === 1, 'distinct=' + drill.distinct);
  check('breadcrumb shows 3 nodes for a 2-level drill', drill.crumbs === 3, 'crumbs=' + drill.crumbs);
  await evaluate('Store.clearDrill()');
  await sleep(300);

  console.log('\nPage 3 — Event details');
  await evaluate(`Nav.go('events')`);
  await sleep(800);
  const p3 = await evaluate(`(() => ({
    cols: document.querySelectorAll('#page-events thead th').length,
    rows: document.querySelectorAll('#page-events tbody tr').length,
    heads: [...document.querySelectorAll('#page-events thead th')].map(t => t.textContent)
  }))()`);
  console.log('  ' + JSON.stringify(p3.heads));
  check('event table shows only columns with data', p3.cols >= 9 && p3.cols <= 12, 'cols=' + p3.cols);
  check('no empty Planned/Avoidable columns rendered',
    !p3.heads.includes('Planned') && !p3.heads.includes('Avoidable'), JSON.stringify(p3.heads));
  // The source has a date but no clock time, so no Start/End may be invented.
  check('no fabricated Start/End times for a date-only source',
    !p3.heads.includes('Start') && !p3.heads.includes('End'), JSON.stringify(p3.heads));
  const times = await evaluate(`(() => { const r = Store.state.rows;
    return { start: r.filter(x => x.start).length, end: r.filter(x => x.end).length }; })()`);
  check('start/end left empty rather than assumed midnight',
    times.start === 0 && times.end === 0, JSON.stringify(times));
  check('table paginates at 100', p3.rows === 100, 'rows=' + p3.rows);

  const search = await evaluate(`(() => { Store.setSearch('stuck pipe');
    return { matched: PageEvents.currentRows().length,
             allMatch: PageEvents.currentRows().every(r => /stuck pipe/i.test(r.subCategory)) }; })()`);
  check('search returns exactly the ' + ORACLE.stuckPipe + ' Stuck Pipe events',
    search.matched === ORACLE.stuckPipe && search.allMatch,
    JSON.stringify(search) + ' expected ' + ORACLE.stuckPipe);
  await evaluate(`Store.setSearch('')`);
  await sleep(300);

  await evaluate(`document.querySelector('#page-events tbody tr').click()`);
  await sleep(350);
  const drawer = await evaluate(`(() => ({
    open: !document.getElementById('drawer').hidden,
    terms: document.querySelectorAll('#drawerBody .dl dt').length,
    hasAsset: [...document.querySelectorAll('#drawerBody .dl dt')].some(d => /asset/i.test(d.textContent))
  }))()`);
  check('drill-through drawer opens with joined asset', drawer.open && drawer.hasAsset, JSON.stringify(drawer));
  await evaluate(`PageEvents.closeDrawer()`);

  // ------------------------------------------------------- filtering ---
  console.log('\nFiltering');
  const filt = await evaluate(`(() => {
    Store.setDim('field', ['Mumbai High North']);
    const v = Store.view();
    const r = { hours: +v.hours.toFixed(1), count: v.count,
                rigs: v.rigs.map(x => x.key), chips: document.querySelectorAll('#activeFilterChips .chip').length };
    Store.resetFilters();
    return r; })()`);
  console.log('  ' + JSON.stringify(filt));
  check('asset filter isolates Sagar Bhushan (2276.3 h / 121 ev)',
    filt.count === 121 && Math.abs(filt.hours - 2276.3) < 0.06 &&
    filt.rigs.length === 1 && filt.rigs[0] === 'Sagar Bhushan', JSON.stringify(filt));
  check('active filter chip shown', filt.chips === 1, 'chips=' + filt.chips);

  const dates = await evaluate(`(() => {
    Store.setDates('2024-06-01', '2024-06-30');
    const v = Store.view();
    const r = { count: v.count, hours: +v.hours.toFixed(1),
                prev: v.prev && { count: v.prev.count, hours: +v.prev.hours.toFixed(1),
                                  basis: v.prev.basis, label: v.prev.label } };
    Store.resetFilters();
    return r; })()`);
  console.log('  ' + JSON.stringify(dates));
  check('June filter matches workbook (118 ev / 2616.7 h)',
    dates.count === 118 && Math.abs(dates.hours - 2616.7) < 0.06, JSON.stringify(dates));
  // A whole-month selection must compare against the whole previous calendar
  // month, so the delta equals the workbook's month-on-month figure.
  check('prior period is all of May (87 ev / 1175.7 h)',
    dates.prev && dates.prev.count === 87 && Math.abs(dates.prev.hours - 1175.7) < 0.06,
    JSON.stringify(dates.prev));
  check('prior period is labelled "May 2024"',
    dates.prev && dates.prev.basis === 'month' && dates.prev.label === 'May 2024',
    JSON.stringify(dates.prev));

  const mom = await evaluate(`(() => {
    Store.setDates('2024-06-01', '2024-06-30');
    const v = Store.view();
    const pctChange = ((v.hours - v.prev.hours) / v.prev.hours) * 100;
    Store.resetFilters();
    return +pctChange.toFixed(1); })()`);
  check('month-on-month change reproduces workbook +122.6%',
    Math.abs(mom - 122.6) < 0.15, mom + '%');

  const rolling = await evaluate(`(() => {
    Store.setDates('2024-06-05', '2024-06-14');
    const p = Store.view().prev;
    const r = p && { basis: p.basis, from: U.ymd(p.from), to: U.ymd(p.to) };
    Store.resetFilters();
    return r; })()`);
  check('non-month selection still uses a rolling equal-length window',
    rolling && rolling.basis === 'rolling' && rolling.from === '2024-05-26' && rolling.to === '2024-06-04',
    JSON.stringify(rolling));

  // ---------------------------------------------------------- export ---
  console.log('\nExport');
  const csv = await evaluate(`(() => {
    const rows = PageEvents.currentRows().slice(0, 5);
    const cols = [{label:'Well',get:r=>r.well},{label:'Hours',get:r=>r.duration.toFixed(2)},{label:'Cat',get:r=>r.category}];
    return U.toCSV(rows, cols); })()`);
  const lines = csv.split('\r\n');
  check('CSV export builds with header', lines.length === 6 && lines[0] === 'Well,Hours,Cat', lines[0]);
  check('CSV quotes values containing commas',
    lines.slice(1).every(l => !/[^",]*,[^",]*,[^",]*,/.test(l) || /"/.test(l)));

  // ------------------------------------------------------ ingestion ---
  console.log('\nIngestion (other file shapes)');
  const ing = await evaluate(`(() => {
    const csv = 'Well Name,Rig No,NPT Date,From Time,To Time,NPT Main Category,Sub Category,Reason,Planned/Unplanned,Avoidable\\n' +
      'A-1,RIG-9,15/03/2025,15/03/2025 06:00,15/03/2025 12:30,Equipment Failure,Mud Pumps,Liner washout,Unplanned,Yes\\n' +
      'A-1,RIG-9,16/03/2025,16/03/2025 04:00,16/03/2025 08:00,Waiting On,Weather,High winds,Unplanned,No';
    const p = Data.readCSVText(csv);
    const b = Data.buildRows(p.body, p.map, p.headers);
    return { n: b.rows.length, dur: b.rows.map(r => +r.duration.toFixed(2)),
             day: b.rows[0].date.getDate(), month: b.rows[0].date.getMonth()+1,
             flags: b.rows.map(r => r.classification + '/' + r.avoidability),
             levels: Data.hierarchy(b.rows).map(l => l.id) }; })()`);
  console.log('  ' + JSON.stringify(ing));
  check('duration derived from start/end', ing.dur[0] === 6.5 && ing.dur[1] === 4, JSON.stringify(ing.dur));
  check('DD/MM/YYYY parsed correctly', ing.day === 15 && ing.month === 3, ing.day + '/' + ing.month);
  check('yes/no flags normalised', ing.flags[0] === 'Unplanned/Avoidable' && ing.flags[1] === 'Unplanned/Unavoidable', JSON.stringify(ing.flags));
  check('3-level file exposes 3 drill levels', ing.levels.length === 3, JSON.stringify(ing.levels));

  const hm = await evaluate(`(() => { const csv = 'Well,Date,Duration,Category\\nB-2,2025-01-05,12:30,Stuck Pipe';
    const p = Data.readCSVText(csv);
    return Data.buildRows(p.body, p.map, p.headers).rows[0].duration; })()`);
  check('HH:MM durations parsed', Math.abs(hm - 12.5) < 0.001, 'got ' + hm);

  const lk = await evaluate(`(() => {
    const lk = Data.buildLookup(['Cause Category','Cause Detail','Typical Duration Range','Primary Responsible Party'],
      [['Equipment Failure','BHA Failure','2 - 18 hours','Service Contractor'],
       ['','Top Drive Malfunction','',''],
       ['Formation/Geological','Stuck Pipe','3 - 24 hours','ONGC Subsurface Team']]);
    return { key: lk.keyField, attrs: lk.attrs, size: lk.size,
             a: lk.map.get('Equipment Failure').responsibleParty,
             b: lk.map.get('Formation/Geological').responsibleParty }; })()`);
  console.log('  ' + JSON.stringify(lk));
  check('grouped reference sheet forward-fills its key',
    lk.key === 'category' && lk.size === 2 && lk.a === 'Service Contractor' && lk.b === 'ONGC Subsurface Team',
    JSON.stringify(lk));

  // -------------------------------------------------------- overlays ---
  console.log('\nOverlays, theme, resilience');
  const vis = `(id => { const n = document.getElementById(id);
    return !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length); })`;
  const atRest = await evaluate(`(() => { const v = ${vis};
    return { modal: v('loadModal'), drawer: v('drawer'), tip: v('tooltip') }; })()`);
  check('no overlay visible at rest', !atRest.modal && !atRest.drawer && !atRest.tip, JSON.stringify(atRest));

  const cycle = await evaluate(`(() => { const v = ${vis};
    App.openModal(); const opened = v('loadModal');
    document.querySelector('[data-close-modal]').click();
    return { opened, closed: v('loadModal') }; })()`);
  check('modal opens and closes visibly', cycle.opened && !cycle.closed, JSON.stringify(cycle));

  await evaluate(`document.getElementById('btnTheme').click()`);
  await sleep(400);
  const theme = await evaluate(`document.documentElement.dataset.theme + ':' + document.querySelectorAll('svg.chart').length`);
  check('light theme re-renders charts', theme.startsWith('light') && +theme.split(':')[1] > 0, theme);
  await evaluate(`document.getElementById('btnTheme').click()`);
  await sleep(200);

  const empty = await evaluate(`(() => {
    Store.setDates('1990-01-01','1990-01-02'); Nav.go('overview');
    const hasEmpty = !!document.querySelector('#page-overview .empty');
    Store.resetFilters();
    return hasEmpty && Store.view().count === ${EXPECT.events}; })()`);
  check('empty selection handled, then recovers', empty === true);

  const refreshed = await evaluate(`(async () => { App.refresh(false);
    await new Promise(r => setTimeout(r, 900));
    return Store.state.rows.length; })()`);
  check('Refresh re-fetches from localhost', refreshed === EXPECT.events, 'rows=' + refreshed);

  console.log('\nLayout');
  for (const page of ['overview', 'analysis', 'events']) {
    await evaluate(`Nav.go('${page}')`);
    await sleep(650);
    const lay = await evaluate(`(() => {
      const host = document.getElementById('page-${page}'); const bad = [];
      host.querySelectorAll('svg.chart').forEach(s => { const r = s.getBoundingClientRect();
        if (r.width < 120 || r.height < 40) bad.push('small svg ' + Math.round(r.width) + 'x' + Math.round(r.height)); });
      host.querySelectorAll('.card').forEach(c => { const r = c.getBoundingClientRect();
        if (r.height < 40) bad.push('collapsed card');
        if (r.right > window.innerWidth + 2) bad.push('card overflows'); });
      return { overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
               bad: bad.slice(0, 4) }; })()`);
    check('layout clean on ' + page, lay.overflowX <= 1 && lay.bad.length === 0, JSON.stringify(lay));
  }

  await sleep(400);
  console.log('\nConsole output during run: ' + (errors.length ? '' : 'none'));
  errors.forEach(e => console.log('  ! ' + e));
  check('no console errors or exceptions', errors.length === 0);

} catch (err) {
  console.error('\nTEST HARNESS ERROR:', err.message);
  fail.push('harness: ' + err.message);
} finally {
  try { ws && ws.close(); } catch {}
  chrome.kill('SIGKILL');
  web.kill('SIGKILL');
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

console.log('\n' + (fail.length ? `FAILED (${fail.length}):\n - ` + fail.join('\n - ') : 'ALL CHECKS PASSED'));
process.exit(fail.length ? 1 : 0);
