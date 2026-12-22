# Grid: Summarize (pivot) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Insert › Summarize (pivot) builds a live formula summary of a table on a new sheet.

**Architecture:** One function in `grid.html` reads the source range, asks four questions with the existing `ask()` dialog, and writes label cells plus SUMIFS/COUNTIFS/AVERAGEIFS formulas into a new sheet via the existing cell-setting path.

**Tech Stack:** Plain HTML/JS in `grid.html`; formulas evaluated by the existing `formula.js`. Checks drive the dev app over CDP like `tests/xsheet-check.js`.

**Spec:** `docs/superpowers/specs/2026-12-22-grid-summarize-design.md` — binding.

## Global Constraints

- No new dependencies. No Microsoft names or logos in UI text.
- Ribbon entry: Insert tab, label `Summarize (pivot)`. Dialog title `Summarize`. Fields: Rows, Columns (`(none)` default), Values, Combine (`Sum`, `Count`, `Average`).
- New sheet name `Summary`, then `Summary 2`, … (use the existing `uniqueName`). A1 text `<Combine> of <Values header>`; `Total` labels.
- Formulas use absolute source ranges with the sheet name quoted (`'Sheet 1'!$C$2:$C$100`) and label references (`$A2`, `B$1`).
- One undo step (`snapshot()` once before writing).
- Commits on branch `grid-summarize`, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Keep line endings.

## Review Focus

1. Source sheet name with a space or apostrophe — formulas still resolve (check "quoted source sheet").
2. Values column with text or blanks mixed in — Sum ignores them, Count counts non-blank (check "mixed values").
3. Rows column with numbers and text mixed — sorted numbers first, each label matches only its own rows (check "mixed labels").
4. Editing a source value after summarizing — the summary updates (check "live").
5. Selection of one cell inside a table — uses the current region (check "cursor inside table").

---

### Task 1: Summarize (pivot)

**Files:** Modify `grid.html`; Create `tests/summarize-check.js` (same header, `DESK_TEST=1` guard and `ev`/`eq`/`check` helpers as `tests/xsheet-check.js`; dialogs answered by stubbing `ask` and restoring it in `finally`).

**Interfaces:**
- Produces: `summarize(opts?: { rows: number, cols: number|null, values: number, how: 'sum'|'count'|'average' }) => Promise<void>` in `grid.html` — with `opts` it skips the dialog (column numbers are 1-based within the source range); without, it asks.

- [ ] **Step 1: Write the checks** on a source sheet `Sales Data` with headers `Region, Month, Sales, Note` and 8 rows (regions East/West/North, months Jan/Feb, a text "n/a" in one Sales cell, a blank Region in one row):
  - "one-way sum": rows=Region, values=Sales, Sum → new active sheet `Summary`; A1 `Sum of Sales`; A2:A4 `East, North, West`; B2:B4 numbers equal to hand-computed totals; A5 `Total`, B5 grand total (blank-Region row excluded from labels but included in grand total — state it in the check).
  - "two-way": rows=Region, cols=Month → B1:C1 `Feb, Jan` (sorted), D1 `Total`, body values correct, Total row/column correct.
  - "count and average": Count counts non-blank Values cells; Average with no matches shows `#DIV/0!`.
  - "mixed labels": a numeric Region `2` and text → `2` sorts first and matches only its own rows.
  - "quoted source sheet": every body formula contains `'Sales Data'!$`.
  - "live": change a Sales cell on the source → the Summary cell updates.
  - "cursor inside table": with one cell selected inside the table, the source range is the whole table.
  - "second run name": running again creates `Summary 2`.
  - "too small": a range with only a header row → message, no new sheet.
  - "one undo": Ctrl+Z once removes the Summary sheet and returns to the source.
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement** `summarize` and the ribbon entry.
- [ ] **Step 4: Run** `node formula.test.js && DESK_TEST=1 node tests/xsheet-check.js && DESK_TEST=1 node tests/xlsx-charts-check.js && DESK_TEST=1 node tests/summarize-check.js` (grid launch) → all OK.
- [ ] **Step 5: Commit** — `Grid: Summarize (pivot) on a new sheet`
- [ ] **Step 6 (controller, after review):** rebuild the installer; ask before closing a running Desk; install; confirm.
