# Grid: Summarize (pivot) — design (approved 2026-12-22)

## Why
Answer "how much per X" questions on a table quickly, without writing formulas.

## Approach (chosen)
Insert › Summarize (pivot) builds a summary on a new sheet out of ordinary SUMIFS / COUNTIFS / AVERAGEIFS formulas.
Dropped: an Office-style pivot table (drag-and-drop field panel, refresh, pivot cache in .xlsx) — a week of work that mostly serves Excel compatibility; frozen values — go stale when the data changes. Formulas update live, save into .xlsx and keep working in Excel with no extra format work.

## Behaviour
- Works on the selected range (or the current region around the cursor), first row = headers. Fewer than 2 data rows or no headers → a message, nothing created.
- Dialog (`ask`): Rows (a header), Columns (optional header, "(none)" default), Values (a header), Combine (Sum, Count, Average; default Sum, or Count when the Values column holds no numbers).
- New sheet named `Summary` (`Summary 2`, … if taken), made active. A1 holds `<Combine> of <Values>`; row labels below it = distinct non-blank values of the Rows column, sorted (numbers ascending, then text A–Z); with Columns, distinct non-blank values of that column across row 1 from B1, sorted the same way. Then a `Total` column and a `Total` row.
- Each body cell is a formula referencing the source with absolute ranges on the source sheet (`'Sheet 1'!$C$2:$C$100`) and the label cells (`$A2`, `B$1`); Total cells are formulas over the source with the one remaining criterion (grand total with none). Average with no matching rows shows Grid's normal `#DIV/0!`.
- Undoable as one step.

## Non-goals
Drag-and-drop field panel, refresh, Excel's pivot format, filters, nested row groups, date grouping, more than one Values field, styling beyond a bold header row and Total row/column.

## Known limits (accepted)
- New distinct values added to the data later need Summarize run again (formulas only cover the labels present when it ran).
- Data rows appended below the original range are not included (ranges are fixed at creation).
- Labels containing criteria syntax (leading `<`, `>`, `=`, or `*`/`?` wildcards) may match differently, as with any SUMIFS.

## Constraints
No new dependencies. No Microsoft names in UI text. Existing checks keep passing.
