# Grid: Formulas Across Sheets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Grid formulas reference cells on other sheets (`=Sheet2!A1`, `=SUM('Q1 Sales'!B2:B9)`), with correct recalculation and with references kept correct when sheets are renamed, deleted, or have rows/columns inserted.

**Architecture:** One formula engine per workbook (`Formula.createBook`) replaces one per sheet. `compile` lifts sheet names out of the formula into numbered placeholders before the existing whitelist check, so a sheet name can never become code; refs compile to `V("A1",i)` / `R("A1","B2",i)` where `i` indexes the formula's sheet-name list (no `i` = the formula's own sheet). Reference-rewriting helpers learn the optional `Sheet!` prefix. grid.html keeps its `engine.value(k)` / `engine.display(k)` call sites by using a per-sheet view of the book engine.

**Tech Stack:** Plain JS (formula.js is UMD: Node for tests, `window.Formula` in the app), Electron app in `D:\365`, tests with Node `assert` (`node formula.test.js`), UI checks over the Chrome DevTools port with the existing scratch script pattern (`cdp.js`).

**Spec:** `docs/superpowers/specs/2026-12-21-cross-sheet-formulas-design.md`

## Global Constraints

- Syntax: `Sheet2!A1`, `Sheet2!B2:B9`, `'Q1 Sales'!C4`; inside quotes `''` is a literal `'`. `$` still pins (`Sheet2!$A$1`).
- Sheet-name matching is case-insensitive (Excel behaviour); the name is written back as the user typed it unless renamed.
- Unknown sheet → `#REF!`. Deleting a sheet rewrites refs to it as `#REF!`; a formula containing `#REF!` evaluates to `#REF!`.
- Not in scope: `Jan:Dec!B2` 3-D refs, other-file refs, named ranges.
- Sheet names never reach `new Function`: only placeholder indexes do. The whitelist in `compile` stays the gate.
- Ordinary single-sheet workbooks must not get slower: compiled formulas stay cached by source text.
- `D:\365` is not a git repository: there are no commit steps; each task ends with its tests passing.
- Existing tests in `formula.test.js` must keep passing unchanged (`createSheet`, `shiftFormula`, `insertShift`, `mapRefs` keep their current behaviour for unqualified refs).

## Review Focus

1. Lower-case or differently-cased sheet names (`=sheet2!a1`) resolve to "Sheet2" — test in Task 1.
2. Names needing quotes round-trip through rename: a sheet renamed to `Bob's Q1` is written `'Bob''s Q1'!A1` and still evaluates — test in Task 2.
3. A cycle that crosses sheets (`Sheet1!A1 = Sheet2!A1`, `Sheet2!A1 = Sheet1!A1`) gives `#CIRC!`, not a stack overflow — test in Task 1.
4. A sheet name crafted as code (`='x");alert(1)//'!A1`, `=constructor!A1`) gives `#REF!` and runs nothing — test in Task 1.
5. Inserting rows on Sheet2 leaves Sheet1's unqualified refs alone while shifting its `Sheet2!` refs — test in Task 2 (engine) and Task 3 (in the app).

---

### Task 1: Workbook engine with sheet-qualified references

**Files:**
- Modify: `formula.js` (`compile`, new `createBook`, `createSheet` becomes a wrapper, export)
- Test: `formula.test.js` (append a "cross-sheet" block)

**Interfaces:**
- Produces:
  - `Formula.createBook(getRaw: (sheetName: string, cellId: string) => string | undefined)` → `{ value(sheet, id), display(sheet, id), reset(), forSheet(getName: () => string) → { value(id), display(id), reset() } }`. `getRaw` returns `undefined` when no such sheet exists (→ `#REF!`), `''` for an empty cell. Sheet lookups are case-insensitive: the engine passes names through as written, `getRaw` does the case-insensitive match.
  - `Formula.createSheet(getRaw: (id) => string)` keeps its current signature and behaviour (wrapper over `createBook` with one unnamed sheet; any qualified ref inside it → `#REF!`).
  - Cache and cycle detection keyed by `sheet + '!' + id` using the resolved (lower-cased) sheet name.

- [ ] **Step 1: Write the failing tests** (append to `formula.test.js`)

```js
function book(sheets) {
  const find = n => Object.keys(sheets).find(k => k.toLowerCase() === n.toLowerCase());
  const b = F.createBook((s, id) => { const k = find(s); return k === undefined ? undefined : sheets[k][id] ?? ''; });
  return (s, id) => b.display(s, id);
}
const bk = book({
  Sheet1: { A1: '=Sheet2!A1*2', A2: '=SUM(Sheet2!B1:B3)', A3: "='Q1 Sales'!A1", A4: "='Bob''s'!A1", A5: '=sheet2!a1+1',
            A6: '=Nope!A1', A7: '=Sheet2!$A$1', A8: '=Loop!A1', A9: `='x");alert(1)//'!A1`, B1: '=constructor!A1', B2: '=#REF!+1', B3: '=A1+Sheet2!A1' },
  Sheet2: { A1: '5', B1: '1', B2: '2', B3: '3' },
  'Q1 Sales': { A1: 'ok' }, "Bob's": { A1: '7' },
  Loop: { A1: '=Sheet1!A8' },
});
assert.deepStrictEqual(
  ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'B1', 'B2', 'B3'].map(k => bk('Sheet1', k)),
  ['10', '6', 'ok', '7', '6', '#REF!', '5', '#CIRC!', '#REF!', '#REF!', '#REF!', '15']);
// recalculation across sheets after reset
const data = { S1: { A1: '=S2!A1' }, S2: { A1: '1' } };
const b2 = F.createBook((s, id) => data[s]?.[id] ?? (data[s] ? '' : undefined));
assert.strictEqual(b2.display('S1', 'A1'), '1');
data.S2.A1 = '9'; b2.reset();
assert.strictEqual(b2.forSheet(() => 'S1').display('A1'), '9');
// the old single-sheet API rejects qualified refs
assert.strictEqual(F.createSheet(id => ({ A1: '=Other!B1' })[id] ?? '').display('A1'), '#REF!');
```

- [ ] **Step 2: Run to verify it fails**

Run: `node formula.test.js`
Expected: FAIL with `TypeError: F.createBook is not a function`

- [ ] **Step 3: Implement in `formula.js`**

- `compile(src)` returns `{ fn, names }`. Order: lift `"strings"` (existing), then lift sheet prefixes matching `'((?:[^']|'')+)'!` or `([A-Za-z_][A-Za-z0-9_.]*)!` (only when directly followed by a cell ref) into `__N<i>__!` with `names[i]` = unquoted name (`''` → `'`), then the existing upper-casing and rewrites. The ref rewrite accepts an optional `__N(\d+)__!` prefix and emits `V("A1",i)` / `R("A1","B2",i)`; the whitelist regex accepts that trailing `,\d+`. A formula containing `#REF!` → `fail('#REF!')`. Cache stays keyed by `src`.
- `createBook(getRaw)`: same logic as today's `createSheet` body, with `value(sheet, id)`; `compute(raw, sheet)` calls `fn(FN, (id, i) => value(i === undefined ? sheet : names[i], id), (a, b, i) => range(a, b, i === undefined ? sheet : names[i]), E, X)`; unknown sheet (`getRaw` → `undefined`) → `#REF!`.
- `createSheet(getRaw)` = `createBook((s, id) => s === '' ? getRaw(id) : undefined).forSheet(() => '')`.
- Export `createBook`.

- [ ] **Step 4: Run to verify it passes**

Run: `node formula.test.js`
Expected: `formula tests passed`

---

### Task 2: Rewriting references for rename, delete and insert

**Files:**
- Modify: `formula.js` (`mapRefs`, `insertShift`; new `quoteSheet`, `renameSheetRefs`, `deleteSheetRefs`)
- Test: `formula.test.js`

**Interfaces:**
- Consumes: nothing from Task 1 beyond the syntax.
- Produces:
  - `mapRefs(raw, fn)` — `fn(col, row, absCol, absRow, part, sheet)` where `sheet` is the unquoted prefix or `null`. The prefix is kept as written in the output. A prefixed ref whose `fn` returns `null` becomes `#REF!` (prefix dropped).
  - `quoteSheet(name: string) → string` — bare if `/^[A-Za-z_][A-Za-z0-9_.]*$/` and not itself a cell ref like `A1`/`ABC12`, else `'…'` with `'` doubled.
  - `renameSheetRefs(raw, oldName, newName) → string` — case-insensitive match on `oldName`; writes `quoteSheet(newName)`.
  - `deleteSheetRefs(raw, name) → string` — every ref to `name` → `#REF!`.
  - `insertShift(raw, axis, at, n, home?, target?)` — shifts a ref only when its sheet (its prefix, else `home`) equals `target` case-insensitively. Both omitted → today's behaviour (unqualified refs shift, prefixed refs don't).
  - `shiftFormula(raw, dc, dr)` — unchanged signature; prefixed refs shift like plain ones.

- [ ] **Step 1: Write the failing tests**

```js
assert.strictEqual(F.quoteSheet('Sheet2'), 'Sheet2');
assert.strictEqual(F.quoteSheet('Q1 Sales'), "'Q1 Sales'");
assert.strictEqual(F.quoteSheet("Bob's Q1"), "'Bob''s Q1'");
assert.strictEqual(F.quoteSheet('A1'), "'A1'");
assert.strictEqual(F.shiftFormula('=Sheet2!A1+$B$2+Sheet2!$C3', 1, 1), '=Sheet2!B2+$B$2+Sheet2!$C4');
assert.strictEqual(F.renameSheetRefs("=sheet2!A1+'Sheet2'!B2:B3+A1", 'Sheet2', "Bob's Q1"), "='Bob''s Q1'!A1+'Bob''s Q1'!B2:B3+A1");
assert.strictEqual(F.renameSheetRefs('="Sheet2!A1"&Sheet2!A1', 'Sheet2', 'Data'), '="Sheet2!A1"&Data!A1');
assert.strictEqual(F.deleteSheetRefs('=Sheet2!A1+SUM(Sheet2!B1:B3)+A1', 'Sheet2'), '=#REF!+SUM(#REF!)+A1');
// inserting 2 rows at row 2 of Sheet2
assert.strictEqual(F.insertShift('=A3+Sheet2!A3', 'row', 2, 2, 'Sheet1', 'Sheet2'), '=A3+Sheet2!A5');   // formula on Sheet1
assert.strictEqual(F.insertShift('=A3+Sheet1!A3', 'row', 2, 2, 'Sheet2', 'Sheet2'), '=A5+Sheet1!A3');   // formula on Sheet2
assert.strictEqual(F.insertShift('=A3+Sheet2!A3', 'row', 2, 2), '=A5+Sheet2!A3');                       // old call shape
assert.strictEqual(F.insertShift('=Sheet2!A2', 'row', 2, -1, 'Sheet1', 'Sheet2'), '=#REF!');
```

- [ ] **Step 2: Run to verify it fails**

Run: `node formula.test.js`
Expected: FAIL with `TypeError: F.quoteSheet is not a function`

- [ ] **Step 3: Implement in `formula.js`** — extend the `mapRefs` reference regex with an optional leading `('(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!` group (still skipping `"strings"`), pass the unquoted name as `sheet`; build the four functions above on `mapRefs`; export `quoteSheet`, `renameSheetRefs`, `deleteSheetRefs`.

- [ ] **Step 4: Run to verify it passes**

Run: `node formula.test.js`
Expected: `formula tests passed`

---

### Task 3: Wire the workbook engine into Grid

**Files:**
- Modify: `grid.html` (`useSheet`, `renameSheet`, sheet tab menu "Delete", `insertRC`, paste `tmpEngine` (≈line 551), xlsx save `eng` (≈line 1025), book open/restore paths that create the engine)
- Test: CDP check script in the session scratchpad (pattern of the existing `cdp.js`)

**Interfaces:**
- Consumes: `Formula.createBook`, `forSheet`, `renameSheetRefs`, `deleteSheetRefs`, `insertShift(raw, axis, at, n, home, target)`.
- Produces (grid.html globals): `bookEngine` (created whenever `book` is replaced: load, open, new, undo/redo) with `getRaw = (name, k) => sheetByName(name)?.cells[k] ?? (sheetByName(name) ? '' : undefined)`; `sheetByName(name)` case-insensitive; `engine = bookEngine.forSheet(() => S().name)` set in `useSheet` so existing `engine.value(k)` / `engine.display(k)` call sites keep working; `render()` keeps calling `engine.reset()` (resets the whole book cache).

Behaviour to implement:
- Rename: reject an empty name, a name another sheet already has (case-insensitive), or one containing any of `[ ] : * ? / \` (Excel's rule) with a `say()` message; otherwise rewrite every formula in every sheet with `renameSheetRefs`, then rename. One `snapshot()` covers it (undo restores names and formulas).
- Delete sheet: after confirming, rewrite every other sheet's formulas with `deleteSheetRefs(raw, deletedName)`.
- `insertRC`: shift formulas in every sheet with `insertShift(raw, axis, at, n, thatSheet.name, S().name)`; merges/charts/conditional ranges on the active sheet keep their current handling.
- Paste-values engine and xlsx-save engine use `bookEngine.forSheet(() => thatSheet.name)` so cross-sheet values come out right.

- [ ] **Step 1: Write the check script** `scratchpad/xsheet-check.js` evaluating in the Grid window, asserting:
  - Sheet1 `A1 = '=Sheet2!A1*2'`, Sheet2 `A1 = '5'` → `engine.display('A1') === '10'`; set Sheet2 A1 to `7` via `setCell` + `changed()` → `'14'`.
  - Rename Sheet2 → `Q1 Sales` (call the rename logic with the name directly) → Sheet1 A1 raw `"='Q1 Sales'!A1*2"`, value still `'14'`.
  - Rename attempt to `sheet1` (duplicate) and to `a/b` → refused, names unchanged.
  - Insert 2 rows at row 1 on `Q1 Sales` → Sheet1 A1 raw `"='Q1 Sales'!A3*2"`, value `'14'`; Sheet1's own unqualified refs unchanged.
  - Delete `Q1 Sales` → Sheet1 A1 raw `'=#REF!*2'`, display `'#REF!'`; `Ctrl+Z` path (`restore(undoStack, redoStack)`) brings back the sheet and `'14'`.
  - xlsx round trip of a two-sheet book keeps `Sheet2!A1` in the formula (use `save('xlsx')` internals the way the earlier xlsx test did, then `openBook` parse).

- [ ] **Step 2: Run it against the current build to verify it fails**

Run: launch `electron.exe . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratchpad>\desk-test`, then `node xsheet-check.js`
Expected: first assertion fails (`#REF!` or `#NAME?` instead of `10`)

- [ ] **Step 3: Implement the grid.html changes listed above**

- [ ] **Step 4: Run to verify it passes**

Run: `node formula.test.js && node xsheet-check.js`
Expected: `formula tests passed` and every check reported OK

---

### Task 4: Pick cells on another sheet while typing a formula, then ship

**Files:**
- Modify: `grid.html` (tab click handler, `formulaInput`/ref-picking mousedown, `commit`, `cancelEdit`, `startEdit` onblur)
- Test: extend `scratchpad/xsheet-check.js`

**Interfaces:**
- Consumes: `Formula.quoteSheet`; `editing = { td, input, k }` gains `home: number` (sheet index where the edit started).
- Produces: none for other tasks.

Behaviour:
- While `formulaInput()` is active (cursor after `= ( , + - * / ^ & < > :`), clicking another sheet's tab switches the displayed sheet without committing; the in-cell editor is detached and typing continues in the formula bar (`fx`), which keeps focus.
- On a non-home sheet, clicking/dragging cells inserts `quoteSheet(name) + '!' + ref` (`Sheet2!B2:B5`); on the home sheet, plain refs as today.
- Enter / Tab / clicking the home tab commits to `editing.k` on sheet `editing.home` and shows the home sheet with that cell selected; Escape cancels and returns home.
- The existing blur-commit (`input.onblur`) must not fire while switching tabs (treat like `refPicking`).

- [ ] **Step 1: Add failing checks**: start an edit on Sheet1 C1 with `=SUM(`, simulate a mousedown on the Sheet2 tab, then mousedown on B1 and mouseover B3, then mouseup, type `)`, press Enter → Sheet1 C1 raw `=SUM(Sheet2!B1:B3)`, active sheet Sheet1, value correct; repeat with Escape → C1 unchanged, active sheet Sheet1.

- [ ] **Step 2: Run to verify they fail**

Run: `node xsheet-check.js`
Expected: FAIL (the tab click commits `=SUM(` and switches sheets)

- [ ] **Step 3: Implement the behaviour above in grid.html**

- [ ] **Step 4: Run all checks**

Run: `node formula.test.js && node xsheet-check.js`
Expected: all pass

- [ ] **Step 5: Rebuild and reinstall**

Run: `npx electron-builder --win nsis` (expect exit 0), confirm no `Desk.exe` is running (`tasklist`), ask the user before closing an open Desk, then install with `Start-Process -Wait "D:\365\dist\Desk Setup 1.0.0.exe" -ArgumentList '/S'` in the user's terminal tab.
Expected: `%LOCALAPPDATA%\Programs\Desk\Desk.exe` updated; `npx asar extract-file` of `formula.js` from the installed `app.asar` contains `createBook`.
