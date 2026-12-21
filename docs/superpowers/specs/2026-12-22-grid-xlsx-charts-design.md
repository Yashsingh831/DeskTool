# Grid: charts in .xlsx — design (approved 2026-12-22)

## Why
Grid workbooks with charts must survive .xlsx: sent to others (opened in Excel or another spreadsheet program) or received back, without the charts disappearing. Today every chart is dropped on save and ignored on open, because the bundled SheetJS community edition neither writes nor reads charts (`grid.html` `save('xlsx')`, `openBook`).

## Approach
An .xlsx is a zip. Save the workbook with SheetJS as now (`XLSX.write` to an array), then open it with the already-vendored JSZip and add the chart parts in the standard DrawingML chart format; on open, read the chart parts from the zip before/alongside SheetJS. No new dependencies.

Considered and dropped: charts as pictures (dead in Excel, not editable — works against the why); a different .xlsx library with chart support (new dependency, larger rewrite of save/open).

## Behaviour
- **Save:** each Grid chart becomes a real chart: `xl/charts/chartN.xml`, `xl/drawings/drawingN.xml` (two-cell anchor from the chart's x/y/w/h converted to cell + offset using column widths and row height), the sheet → drawing and drawing → chart relationships, and `[Content_Types].xml` entries. Series reference the sheet's cells (`'Sheet'!$B$2:$B$9`) with cached values, so Excel redraws from the cells when they change. Category and series names follow `chartData()` (header row / category column detection) — the saved chart must show the same series and categories Grid shows.
- **Type mapping:** col → bar chart barDir=col clustered; stacked → barDir=col stacked (overlap 100); bar → barDir=bar clustered; line → lineChart; area → areaChart; scatter → scatterChart (markers only); pie → pieChart; doughnut → doughnutChart. Title kept.
- **Open:** for each sheet's drawing, each chart is read back into a Grid chart: type (closest Grid type for others: e.g. bar3D → col/bar by barDir, line3D → line, radar/other → col), title, data range = the bounding range covering the categories and all series values (plus the header row/column when series names / categories are cell references next to it), position and size from the anchor. A chart whose series aren't cell references on that same sheet, or whose sheet can't be found, is skipped; after opening, one message says how many charts were skipped and why.
- **Round trip:** Grid → .xlsx → Grid gives back the same charts (type, title, range, position and size within a few pixels).

## Non-goals
Chart styling beyond type and title (colours, axes, legend position, data labels, trendlines); chart sheets (charts on their own tab); charts whose data lives on another sheet (skipped with the message); .xls/.ods charts; changes to how charts look in Grid.

## Constraints
- No new dependencies; vendored JSZip and SheetJS only. No Microsoft names or logos in UI text.
- The produced file opens without a repair prompt in Excel and in LibreOffice Calc; checked structurally in tests (well-formed XML, every relationship target exists, every part has a content type).
- Saving a workbook with no charts produces the same file as today (no drawing parts).
- Existing checks (`formula.test.js`, `tests/xsheet-check.js`) keep passing.

## Left to the builder
XML details within the DrawingML chart schema; how the check script builds and inspects files (JSZip in Node over the saved bytes, as the Write .docx check does).
