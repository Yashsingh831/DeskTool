# Grid: formulas across sheets — design

Approved 2026-12-21. First item of the "missing Office features" roadmap (see end).

## Why
Desk replaces Microsoft 365 for one person (no co-editing). In Grid each sheet has its own formula engine that only understands `A1` / `B2:B9`, so workbooks that link sheets (summary sheets, lookups into a data sheet) can't be built, and such references in opened .xlsx files can't calculate.

## Goals
- References to other sheets: `=Sheet2!A1`, `=SUM(Sheet2!B2:B9)`, `='Q1 Sales'!C4` (quotes for names with spaces or symbols; `''` inside quotes is a literal quote, as in Excel).
- While typing a formula, clicking another sheet's tab and then a cell inserts `Sheet!Cell` (Excel behaviour); the edit stays on the sheet where it started.
- Renaming a sheet rewrites every formula that points to it.
- Deleting a sheet turns references to it into `#REF!`.
- Inserting/deleting rows or columns on a sheet also shifts references to that sheet from other sheets.
- Copy, fill and paste shift sheet-qualified references like plain ones (`$` still pins).
- Recalculation is correct across sheets: changing Sheet2 updates Sheet1 results.
- .xlsx open/save keeps these formulas (SheetJS already uses the `Sheet!A1` form).

## Non-goals
- Ranges spanning several sheets (`=SUM(Jan:Dec!B2)`).
- References to other workbook files.
- Named ranges.

## Anti-goals
- Sheet names must never become executable code: they pass through the same compile-and-whitelist safety check as every formula (formula.js `compile`), e.g. mapped to placeholders rather than embedded as raw strings.
- No slowdown on ordinary single-sheet workbooks.

## Approaches
1. **One engine for the whole workbook (chosen).** Cell ids become sheet-qualified internally; an unqualified ref means the formula's own sheet. One cache, so cross-sheet recalculation and circular-reference detection stay correct.
2. Per-sheet engines that call each other. Smaller first change, but caches go stale across sheets (Sheet1 shows old values after Sheet2 changes). Rejected.

## Left to the builder
- Internal id format and how `createSheet(getRaw)` evolves (e.g. a workbook-level `createBook`), keeping the existing exports working for callers (grid.html uses `createSheet` in `useSheet`, paste, and xlsx save).
- How `mapRefs` / `shiftFormula` / `insertShift` learn the optional sheet prefix.
- Tests: extend `formula.test.js` (cross-sheet values, quoting, rename, delete → `#REF!`, insert shift across sheets, injection attempts via sheet names such as `='x");alert(1)//'!A1`).

## Roadmap (agreed order, each designed separately)
1. Grid: formulas across sheets (this doc)
2. Write: page numbers, real page-by-page layout
3. Grid: charts saved into .xlsx
4. Grid: pivot tables
5. Write: track changes
6. Show: charts, video and audio
7. Show: diagrams (SmartArt-style); better .pptx import
8. Write: mail merge, citations
9. Grid: macros (with care for untrusted files)
10. Sync between your own devices: save to OneDrive by default, warn when a file changed elsewhere (co-editing dropped: single user)
