# Drilling NPT Dashboard

> NPT Dashboard — IIMK

Consolidated view of drilling Non-Performance Time for drilling engineers, asset
managers and corporate drilling teams. Answers, in a few clicks: how much NPT
occurred, where, what caused it, which wells and rigs are worst affected, whether
the problem recurs, and where corrective action should be prioritised.

Runs on the ONGC NPT workshop dataset (545 events, 8,984.9 NPT hours, Jan–Jun
2024, 6 rigs, 18 wells). No framework, no build step, no npm install — plain
HTML, CSS and JavaScript with charts rendered as hand-built SVG.

---

## Run it

```bash
./start.sh              # http://localhost:8000
./start.sh 8080         # pick another port
```

`start.sh` rebuilds the dataset if the workbook changed, starts the server, and
opens your browser. `Ctrl+C` stops it.

Server only:

```bash
python3 tools/serve.py 8000
```

Bound to `127.0.0.1`, so it is not reachable from your network. **There is no
authentication** — it is a local analysis tool. Do not put it on a shared host
without an authenticating proxy in front of it.

Opening `index.html` directly off disk also works (it falls back to an inlined
copy of the data), but use localhost: `file://` blocks the data fetch, so live
refresh and CSV loading are unavailable.

---

## Swapping in new data

The workbook at `data/ONGC_NPT_Workshop_Dataset.xlsx` is the source of truth.

```bash
python3 tools/prepare_dataset.py                       # rebuild from that workbook
python3 tools/prepare_dataset.py ~/Downloads/new.xlsx  # adopt a new workbook
```

This reads the `NPT_Data` sheet plus the `Rig_Profiles` and `Cause_Reference`
lookup sheets, strips the title rows, drops the derived `Month` / `Month #`
columns, and writes `data/dataset.json` (served over http), `data/dataset.js`
(for `file://`) and flat CSVs. It reconciles the imported total against the
workbook's own `Summary_Stats` sheet and warns loudly if they disagree.

Then hit **Refresh** in the dashboard. Requires `openpyxl` (`pip3 install openpyxl`).

You can also drag a `.xlsx` or `.csv` straight onto the page — **Load data**
opens a drop zone with a column mapper. That path applies the same parsing and
join logic, so results are identical either way. Parsing happens in the browser;
nothing is uploaded.

### Column detection

Headers are matched against a synonym list, so `Well Name`, `well_name`,
`WellNo` and `Wellbore` all resolve to the same field. Anything unmatched gets a
dropdown in the mapper. The parser handles Excel serial dates, `DD/MM/YYYY` and
`YYYY-MM-DD`, `HH:MM` durations, and derives duration from start/end times when
no duration column exists.

Only **Well**, **Date** and **Duration** are required (duration can be derived
from start + end instead).

### Reference sheet joins

`NPT_Data` has no field/asset column, which would leave a whole analysis
dimension empty. The lookup join fills it from the reference sheets:

| Sheet | Key | Supplies |
|---|---|---|
| `Rig_Profiles` | Rig Name | Field/asset (rig Location), Rig type |
| `Cause_Reference` | Cause Category | Accountable party |

Joins only ever fill blank fields and never overwrite source values. Grouped
sheets that name their key on just the first row of each block are handled by
carrying the key downward.

---

## Pages

**1 · NPT Overview** — KPI cards with prior-period deltas, NPT trend
(day/week/month/quarter/year, stackable by category, click a bar to zoom the date
range), Pareto with 80% line across six dimensions, composition donuts, top
categories/wells/rigs, an auto-generated findings panel, and a data coverage
card.

**2 · NPT Analysis** — Cause drill-down with breadcrumb, comparison across
well/rig/field/section/party by hours, events, average or NPT %, benchmarking
scatter with median quadrants, a configurable heat matrix (any dimension × any
dimension), trend by dimension, and a phase profile.

**3 · Event Details** — Sortable, paginated, searchable event table;
click-through drawer with per-event context (total NPT on that well, how often
that cause recurs and across how many wells); duration distribution and
longest-10 lists.

Everything cross-filters. The left rail shows live NPT hours per filter value,
chart clicks apply filters, chips clear them, and **Export CSV** always reflects
the current filtered set.

### Behaviour that adapts to the file

- **Cause hierarchy** — this file has two levels (Category → Cause Detail), so
  two drill columns are shown. A file with a root-cause column gets three. No
  empty column is ever rendered.
- **Columns** — the event table and filter rail only show fields with data.
- **Clock times** — this file has dates without times, so Start/End stay empty
  rather than being invented as midnight, and those columns disappear.
- **Month-on-month** — selecting a whole calendar month compares against the
  whole previous calendar month (reproducing the workbook's +122.6% for June).
  Any other range compares against a rolling window of equal length.

---

## Known gaps with this dataset

**NPT %** has no denominator in the source. It falls back to elapsed calendar rig
time (each rig's active span × 24) and the card is labelled `of calendar rig
time` so it is not mistaken for a share of AFE time. Supply per-well or per-rig
operating hours in a well summary sheet and it switches to that basis
automatically.

**Absent columns** — Root cause, Hole section, Depth, Start/end time, Planned vs
unplanned, Avoidable vs unavoidable, and Remarks are not in the file. The related
views stay hidden rather than showing empty charts; the Data coverage card on
page 1 lists them. Adding the columns switches the views on.

Of these, **planned/unplanned and avoidable/unavoidable are the most valuable to
add** — avoidable NPT is what turns this from a report into a recovery target.

**Role-based access** and **scheduled refresh** need a backend. Today: Refresh
re-reads from the server, and `?data=<url>&refresh=<seconds>` enables polling.

---

## Layout

```
index.html                    app shell
start.sh                      rebuild + serve + open
assets/css/styles.css         styling, dark + light themes
assets/js/
  util.js                     formatting, aggregation, CSV, tooltips
  charts.js                   SVG charts: bar, column, line, Pareto, donut, scatter
  data.js                     schema, column detection, parsing, lookup joins
  store.js                    state, filters, drill path, derived metrics
  filters.js                  left filter rail
  pages/overview.js           page 1
  pages/analysis.js           page 2
  pages/events.js             page 3
  app.js                      navigation, loading, export, theme
data/
  ONGC_NPT_Workshop_Dataset.xlsx   source of truth
  dataset.json / dataset.js        generated, served to the app
  npt_events.csv, rig_profiles.csv, cause_reference.csv
tools/
  prepare_dataset.py          workbook -> served artefacts
  serve.py                    localhost server
  smoke_test.mjs              end-to-end test suite
```

---

## Tests

```bash
node tools/smoke_test.mjs
```

67 checks. Starts its own server on port 8765, drives headless Chrome over the
DevTools protocol, and reconciles the dashboard against the KPI tables the
workbook publishes in `Summary_Stats`: the 8,984.9 h / 545 event / 16.5 h
average totals, all seven category rows, all six rig rows, all six monthly rows,
and the Pareto ordering. It also verifies the reference joins, drill-down,
filtering, search, export quoting, column detection on other file shapes, overlay
visibility, layout overflow on all three pages, and that the console stays clean.

The NPT % and search assertions derive their expected values independently in
Node from the served JSON, so the app's aggregation code never validates itself.

Requires Node 18+ and Google Chrome.

---

## Notes

- The dataset is synthetic, generated for the ONGC workshop. Figures are not
  operational data.
- Charts are hand-written SVG with no charting dependency. `xlsx` is loaded from
  a CDN only when you drop an Excel file into the browser; CSV parsing is built
  in and works offline.
