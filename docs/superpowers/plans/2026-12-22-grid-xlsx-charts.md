# Grid: Charts in .xlsx — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Grid charts are saved into .xlsx as real, live charts and read back from .xlsx files when opened.

**Architecture:** A new `xlsxcharts.js` (global `XlsxCharts`, no Grid UI) post-processes the bytes SheetJS writes: it opens them with the vendored JSZip and adds DrawingML chart parts; on open it reads those parts back into Grid chart objects. `grid.html` calls it from `save('xlsx')` and `openBook()`.

**Tech Stack:** Plain HTML/JS, Electron 33 (Chromium 130), vendored SheetJS (`vendor/xlsx.full.min.js`) and JSZip 3.10.1 (`vendor/jszip.min.js`). Checks drive the dev app over CDP like `tests/xsheet-check.js`.

**Spec:** `docs/superpowers/specs/2026-12-22-grid-xlsx-charts-design.md` — read it first; its Behaviour section is binding.

## Global Constraints

- No new dependencies; vendored JSZip and SheetJS only. No Microsoft names or logos in UI text.
- Grid chart object (unchanged shape): `{ type, range: 'A1:C9', x, y, w, h, title }`, `type` ∈ `col, stacked, bar, line, area, scatter, pie, doughnut`; x/y/w/h in px relative to the grid's cell area.
- Type mapping on save: col → `c:barChart` barDir=col grouping=clustered; stacked → barDir=col grouping=stacked + `c:overlap val="100"`; bar → barDir=bar clustered; line → `c:lineChart`; area → `c:areaChart`; scatter → `c:scatterChart` (markers only); pie → `c:pieChart`; doughnut → `c:doughnutChart`.
- Series and categories follow `chartData(ch)` exactly (header row / category column detection); formulas reference the sheet's cells (`'Sheet name'!$B$2:$B$9`, sheet name quoted, `'` doubled) with cached values.
- A workbook with no charts saves exactly as today: no drawing or chart parts added.
- Every saved file is structurally valid: well-formed XML, every relationship target exists, every new part has a `[Content_Types].xml` Override.
- Commits on branch `grid-xlsx-charts`, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Keep each file's existing line endings.

## Review Focus

1. Sheet names with spaces or apostrophes (`Q1 Sales`, `Bob's`) — formulas quoted correctly, round trip intact (Task 1 + Task 2 check "quoted sheet name").
2. A chart on the second sheet only, first sheet without charts — drawing attached to the right sheet (Task 1 check "chart on sheet 2").
3. A chart whose range has no header row and no category column — saved and reopened with the same series (Task 2 check "plain numbers round trip").
4. An .xlsx whose chart reads data from another sheet — skipped with the message, the rest opens (Task 2 check "other-sheet chart skipped").
5. Columns with custom widths left of a chart — reopened position within 2 px (Task 2 check "position with custom widths").

## Files

- Create `xlsxcharts.js` — `XlsxCharts.write` / `XlsxCharts.read`, loaded by `grid.html` before its inline script.
- Modify `grid.html` — `save('xlsx')` writes bytes via `XlsxCharts.write`; `openBook()` split into picking and `openBuffer(name, buffer)`; skipped-charts message.
- Modify `package.json` — add `xlsxcharts.js` to `build.files`.
- Create `tests/xlsx-charts-check.js` — CDP check script, same header, `DESK_TEST=1` guard and `ev`/`eq`/`check` helpers as `tests/xsheet-check.js`, attaches to the page whose url ends in `grid.html`. Run against `electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch>`.

---

### Task 1: Save charts into .xlsx

**Files:** Create `xlsxcharts.js`, `tests/xlsx-charts-check.js`; Modify `grid.html`, `package.json`

**Interfaces:**
- Produces: `XlsxCharts.write(bytes: Uint8Array, sheets: Array<{ name: string, charts: Array<{ ch, data: { cats: string[], series: Array<{ name, values: number[] }> }, refs: { cats: string|null, names: Array<string|null>, values: string[] } }> }>, geom: { colW: (sheetIndex, col) => px, rowH: px }) => Promise<Uint8Array>`. `refs` are A1 ranges on that sheet (no sheet prefix); `write` adds the sheet prefix and `$`s. Sheet i of `sheets` is SheetJS's `xl/worksheets/sheet{i+1}.xml`.
- Produces in `grid.html`: `xlsxBytes(): Promise<Uint8Array>` (the full save path, used by `save('xlsx')`, which then downloads the bytes as today's file name), and `chartRefs(ch): { cats, names, values }` derived from the same header/category detection as `chartData`.

- [ ] **Step 1: Write the checks** in `tests/xlsx-charts-check.js` (inspect the saved bytes with JSZip from `vendor/jszip.min.js` loaded in the page, or `require` it in Node over the base64 bytes):
  - "no charts, no drawings": a book with data and no charts → no zip entry matching `xl/drawings/` or `xl/charts/`.
  - "one chart per type": one sheet with `Month, Sales, Costs` header + 6 rows and eight charts (one per type) → 8 `xl/charts/chartN.xml`, each with the mapped element from Global Constraints; the col chart has 2 `c:ser`, `c:cat` formula `'Sheet1'!$A$2:$A$7`, first `c:val` formula `'Sheet1'!$B$2:$B$7`, `c:tx` formula `'Sheet1'!$B$1`, and cached values equal to the cells; title text present.
  - "chart on sheet 2": charts only on the 2nd sheet → `xl/worksheets/sheet2.xml` has `<drawing r:id=…>`, `sheet1.xml` has none, and the rels chain sheet2 → drawing → chart resolves.
  - "quoted sheet name": sheet named `Bob's Q1` → formula prefix `'Bob''s Q1'!`.
  - "structurally valid": every `.xml`/`.rels` parses with DOMParser without `parsererror`; every Relationship Target resolves to an existing entry; every added part has an Override in `[Content_Types].xml`.
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement** `XlsxCharts.write` (two-cell anchor `xdr:from`/`xdr:to` col/colOff/row/rowOff in EMU, 9525 EMU per px, from x/y/w/h using `geom`), `chartRefs`, `xlsxBytes` (`XLSX.write(wb, { type: 'array', bookType: 'xlsx' })` then `XlsxCharts.write`), load `xlsxcharts.js` and JSZip in `grid.html`, add `xlsxcharts.js` to `package.json` `build.files`.
- [ ] **Step 4: Run** `node formula.test.js && DESK_TEST=1 node tests/xsheet-check.js && DESK_TEST=1 node tests/xlsx-charts-check.js` (grid launch) → all OK.
- [ ] **Step 5: Commit** — `Grid: save charts into .xlsx`

### Task 2: Read charts from .xlsx

**Files:** Modify `xlsxcharts.js`, `grid.html`, `tests/xlsx-charts-check.js`

**Interfaces:**
- Consumes: Task 1's `xlsxBytes()`, `XlsxCharts.write`.
- Produces: `XlsxCharts.read(bytes: Uint8Array, geom: { colW: (sheetIndex, col) => px, rowH: px }) => Promise<{ bySheet: Array<Array<{ type, range, x, y, w, h, title }>>, skipped: string[] }>` indexed like SheetJS's sheet order; `skipped` holds one short reason per skipped chart. In `grid.html`: `openBuffer(name: string, buffer: ArrayBuffer): Promise<void>` (everything `openBook` did after picking the file, plus charts), and after opening, if `skipped.length`, one `say('Open', …)` stating how many charts were skipped and why.

- [ ] **Step 1: Write the checks:**
  - "round trip": the Task 1 eight-chart book → `xlsxBytes()` → `openBuffer('t.xlsx', bytes)` → same charts (type, title, range) and x/y/w/h each within 2 px.
  - "plain numbers round trip": a chart over numbers only (no header, no category column) → same range after round trip.
  - "position with custom widths": columns A–C widened to 150 px, chart at column E → reopened x within 2 px.
  - "quoted sheet name": round trip on sheet `Bob's Q1`.
  - "foreign types": take the saved bytes, replace one chart's `c:barChart` with `c:bar3DChart` and another with `c:radarChart` in the XML via JSZip → reopened as col and col.
  - "other-sheet chart skipped": rewrite one chart's formulas to point at `'Sheet2'!` → that chart is skipped, the others open, `skipped.length === 1`, and the message dialog text contains `1 chart`.
  - ".xlsx without charts still opens": the same book as before this change (no charts) opens with values and formulas intact.
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement** `XlsxCharts.read` (parse workbook rels → sheets → drawings → charts with DOMParser; range = bounding box of all series/category/name refs on the chart's own sheet; type by element name and barDir/grouping; anything else → `col`) and `openBuffer`, with `openBook` = `pickFile` + `openBuffer`.
- [ ] **Step 4: Run** the Task 1 command → all OK.
- [ ] **Step 5: Commit** — `Grid: open charts from .xlsx`
- [ ] **Step 6 (controller, after the final review):** `node vendor.js && npx electron-builder --win nsis`; ask the user before closing a running Desk; install `dist/Desk Setup 1.0.0.exe /S`; confirm the installed `app.asar` contains `xlsxcharts.js`.
