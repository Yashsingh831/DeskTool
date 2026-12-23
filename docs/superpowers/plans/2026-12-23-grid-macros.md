# Grid Macros Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Grid gets a safe macro recorder. Desk macros persist in every format, and the VBA in .xlsm files is kept untouched and never run.

**Architecture:**
- **Engine:** the pure module `macros.js` (UMD, like `citations.js`) owns the step vocabulary, validation, describing steps in words, relative-run mapping and the customXml (de)serialisation.
- **Wiring:** `grid.html` wraps its existing handlers. They report steps to a recorder, and a runner replays steps by calling the same handlers. Handlers are not rewritten.
- **Files:** the .xlsm/.xlsx code in `grid.html` (`openBuffer`, `xlsxBytes`, `save`) carries `book.vba`, the code names and the macros part.

**Tech Stack:** Plain HTML/JS, Electron 33, SheetJS and JSZip (both already vendored). Node tests run via `npm test`; CDP checks live in `tests/*.js`.

**Spec:** D:/365/docs/superpowers/specs/2026-12-23-grid-macros-design.md

## Global Constraints

- **Never run file content.** Nothing from an opened file, autosave or .grid.json reaches `eval`, `Function`, `innerHTML` without escaping, a selector, or IPC. No auto-run of any kind.
- **Caps:**
  - 200 macros per workbook;
  - 5,000 steps per macro;
  - name 1–64 characters, unique with case ignored;
  - typed value ≤ 32,767 characters;
  - colours `#rrggbb`.
  - A run stops after 5 seconds or 20,000 steps, whichever comes first, and rolls back.
- **One undo step per run.** On failure, the run is rolled back and the message is `Step N of M (<description>) failed: <reason>`.
- **`book.macros` and `book.vba`** are excluded from undo snapshots, and `restore()` keeps the current ones.
- **Every op acts on the current selection or sheet.** Only `select` names cells, and only `sheet` names a sheet.
- **Relative macros:**
  - The macro stores `origin` (the active cell when recording began).
  - At run time, delta = active cell − origin.
  - `select` refs move by delta, and typed formulas shift by delta through `Formula.shiftFormula`.
  - Off-grid → step fails.
- **Bar text, verbatim:** "This workbook contains macros from Excel. Desk keeps them when you save as .xlsm, but never runs them."
- **.xlsx-with-VBA prompt, verbatim:** "This workbook has macros from Excel. An .xlsx file can't keep them. Save as .xlsm instead?" The buttons are Save as .xlsm, Save as .xlsx without macros, and Cancel.
- **Non-recordable notice:** `<action> isn't recorded in macros`.
- **Undo notice:** "Undo isn't recorded; remove the step in Manage macros › Steps if you don't want it."
- **Open notice:** `N macro(s) in this file could not be read and were left out.`
- **UI wording:** no Microsoft names or logos in the UI ("Excel" only where it names the file format). Every new control is keyboard-reachable and labelled.
- **Files without macros or VBA** open and save exactly as before.
- **Commits:** end every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never touch or commit the untracked `CLAUDE.md`.

## Review Focus

1. **A relative macro run near the grid edge** (column AZ, row 500): it must fail cleanly and roll back, never write a partial result. Test in Task 2.
2. **A run that throws in the middle of an existing handler,** such as a merge conflict or a sort on an empty region: the workbook must equal its state before the run. Test in Task 2.
3. **Recording while the cell editor is open:** pressing Stop or switching sheet mid-edit must record the committed value once, not twice or zero times. Test in Task 2.
4. **An .xlsm whose VBA part is large** (5 MB or more): open, save and Ctrl+Z must stay quick, with undo snapshots not copying the VBA. Autosave failure must show the existing message plus the bar note. Test in Task 3.
5. **A hostile macros part in an opened .xlsx:** `__proto__` keys, a 10 MB string, unknown ops, a name full of HTML. The file still opens, bad macros are left out with the notice, and nothing renders as markup. Tests in Tasks 1 and 3.

---

### Task 1: The macros engine (`macros.js`)

**Files:**
- Create: `macros.js`, `macros.test.js`
- Modify: `package.json` (add `macros.js` to `build.files`; append `&& node macros.test.js` to the `test` script)

**Interfaces:**
- Produces (UMD: `module.exports` in node, `root.Macros` in the browser):
  - `OPS`: the frozen list of op names. Each op has its arg schema:

    | op | args |
    |---|---|
    | `select` | `ref` |
    | `sheet` | `name` |
    | `addSheet` | — |
    | `type` | `raw` |
    | `clear` | `what` (all, contents or formats) |
    | `fill` | `dir` (down, right, up or left) |
    | `autosum` | `fn` (SUM, AVERAGE, COUNT, MAX or MIN) |
    | `fmt` | `key`, `val` |
    | `numfmt` | `n`, `extra` |
    | `decimals` | `d` (1 or −1) |
    | `borders` | `kind` |
    | `merge` | `kind` |
    | `cellStyle` | `name` |
    | `table` | `color` |
    | `setFormat` | `f` (a whole fmt object: Format painter and the Format Cells result) |
    | `insert` | `axis`, `sign` (the args of `insertRC`) |
    | `colWidth` | `w` |
    | `sort` | `asc` |
    | `customSort` | `col` (offset from the region's first column), `asc`, `hdr`, `then` (an offset, or null) |
    | `filter` | — |
    | `filterClear` | — |
    | `dedupe` | — |
    | `textToColumns` | `sep` |
    | `replaceAll` | `find`, `replace`, plus the option flags Grid's dialog has |
    | `copy` | `cut` |
    | `paste` | `values` |
    | `pasteText` | `rows` (string[][]) |

    The `fmt` keys and the enums for `borders`, `merge`, `cellStyle`, `table` and `numfmt.n` are the values grid.html's own handlers accept: read them from grid.html, then list them in `macros.js`.
  - `validateMacro(m: unknown) -> { ok: true, macro } | { ok: false, error: string }`. It returns a fresh, clean object: `{ name, relative: bool, origin: 'A1'-style ref, steps: Step[] }`, every arg type- and bound-checked against the Global Constraints, and no extra keys.
  - `validateBook(list: unknown) -> { macros: Macro[], dropped: number }`. Caps the list at 200 and drops duplicate names (case ignored).
  - `describe(step) -> string`. Plain English, with values shown as text.
  - `mapStep(step, dc, dr, shift: (raw, dc, dr) => string) -> Step | { error }`. Moves `select.ref` and shifts `type` formulas. Off-grid (outside 52 columns × 500 rows) → `{ error: 'goes outside the sheet' }`.
  - `toXml(macros) -> string` and `fromXml(xml: string) -> { macros, dropped }`. The format is a single root element `<deskMacros xmlns="urn:desk:macros:1">` holding the XML-escaped JSON. `fromXml` never throws: bad XML or JSON returns `{ macros: [], dropped: 1 }`.
  - Constants: `MAX_MACROS = 200`, `MAX_STEPS = 5000`, `MAX_RUN_STEPS = 20000`, `MAX_RUN_MS = 5000`, `MAX_NAME = 64`, `MAX_RAW = 32767`.

- [ ] **Step 1: Write the failing tests in `macros.test.js`** (`assert`, run with `node`):
  - **Validation accepts** one well-formed step for every op.
  - **Validation rejects:**
    - an unknown op;
    - a missing arg;
    - a wrong type;
    - `fmt` with a key outside the list;
    - a `color` that isn't `#rrggbb`;
    - a raw value over 32,767 characters;
    - a name of length 0 or 65;
    - 5,001 steps;
    - `__proto__` / `constructor` keys (the result has no own property of either, and `Object.prototype` is unchanged).
  - **`validateBook`:** 201 macros → 200 kept and `dropped` ≥ 1; `'Tidy'` and `'tidy'` → one kept.
  - **`mapStep`:**
    - `select` B2 moved by (2, 3) → D5;
    - a range moves;
    - `type` `=A1+$B$1` shifted by (1, 1) using `Formula.shiftFormula` from `formula.js` → `=B2+$B$1`;
    - Z500 moved by (0, 1) → `{ error }`.
  - **`describe`:** `{op:'type', raw:'<b>x'}` returns text containing `<b>x` literally, as data. Each op has a non-empty description.
  - **`toXml`/`fromXml`:**
    - a round trip is deep-equal;
    - `fromXml('<junk')` → `{ macros: [], dropped: 1 }`;
    - a part holding one valid and one invalid macro → 1 kept, `dropped: 1`.
- [ ] **Step 2: Run `node macros.test.js`.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement `macros.js`** with the interfaces above, following `citations.js`'s UMD shape and style.
- [ ] **Step 4: Run `npm test`.** Expected: all suites pass, including macros.
- [ ] **Step 5: Commit** `macros.js`, `macros.test.js` and `package.json`.

---

### Task 2: Recorder, runner and the Macros UI in Grid

**Files:**
- Modify: `grid.html` (load `macros.js` before the inline script)
- Create: `tests/grid-macro-check.js` (CDP, same pattern and launch flags as `tests/xsheet-check.js`)

**Interfaces:**
- Consumes: Task 1's `Macros.*`.
- Produces, for Task 3:
  - `book.macros: Macro[]` (always an array after `useSheet`/load);
  - `snapshot()` and `restore()` leave out and keep `macros` and `vba`;
  - `runMacro(name) -> Promise<{ ok } | { ok: false, error }>`;
  - `recording` (null, or `{ name, relative, origin, steps }`).

Behaviour (spec § Recording details, § Running, § Relative references):

**Recording**
- **Starting:** Record asks for a name and "Use relative references". Duplicate or empty names are refused in the dialog.
- **What reports a step:** each recordable handler named in Task 1's op list reports it through one `rec(step)` call, in the existing handlers. Selection changes (click, drag, keys, Name box) report `select`, and consecutive `select` steps merge so only the last one stays.
- **Typed values:** a committed cell edit records `select` and then `type` once.
- **Dialog-driven actions** (custom sort, text to columns, replace all) record the answers given, and replay never opens the dialog.
- **Undo and redo while recording:** they work, record nothing, and show the undo notice. Non-recordable actions show their notice.
- **Stopping:** Stop, or the status-bar Stop, saves the macro if it has at least one step. Otherwise it says "Nothing was recorded."

**Running**
- **Before the run:** one `snapshot()`, then set the flag that makes `snapshot()` a no-op.
- **Each step:** map it with `Macros.mapStep` (relative only), then call the handler synchronously with dialogs bypassed.
- **Rolling back:** any throw, `{error}`, the 5 s cap or the 20,000-step cap → `restore()` back to the pre-run snapshot, with the redo stack unchanged, and the failure message.
- **After the run:** clear the flag in `finally`.

**UI**
- **View → Macros group:**
  - **Record macro** (or **Stop recording** while recording);
  - **Macros ▾**: each macro by name, which runs it, then **Manage macros…**;
  - status-bar text "Recording <name>" with a Stop button.
- **Manage macros…:** a list with Run, Rename, Delete and Steps.
  - Steps shows `describe()` text, with Delete step and Move up/down.
  - All text is set with `textContent`, never markup.
  - Changing macros autosaves and is not an undo step.

- [ ] **Step 1: Write the failing CDP checks in `tests/grid-macro-check.js`:**
  - **Absolute:** record bold + type "Total" in B5 → run on a new sheet: B5 is "Total" and bold.
  - **Relative:**
    - record from C3: type `=A3*2`, move down 1, type `x` → run from E10: E10 is `=C10*2` and E11 is `x`;
    - run from AZ500 → fails, the sheet is unchanged, and the message starts `Step 1 of`.
  - **One undo:** a run with 5 steps → one Ctrl+Z restores everything and the macro is still listed.
  - **A throw mid-run** (Review Focus 2): a macro whose third step merges across an existing merge → rolled back, message shown.
  - **Selection merge:** 50 arrow presses while recording give exactly one `select` step.
  - **Editing mid-recording** (Review Focus 3):
    - type in a cell without Enter, then press Stop → exactly one `type` step;
    - the same with a sheet switch instead of Stop → exactly one `type`.
  - **Undo during recording:** the notice shows and the step list is unchanged.
  - **Undo leaves macros alone:** delete a macro, then Ctrl+Z on an earlier cell edit → the macro stays deleted. Create a macro, then Ctrl+Z → the macro stays.
  - **Hostile names:** a macro named `<img src=x onerror=alert(1)>` shows as text in the menu and in the dialog. No `img` element is created.
  - **Autosave:** reload → macros are still there.
  - **Caps:** a macro with 20,001 steps of `select`, made with validation bypassed so the run cap is tested → stopped and rolled back.
  - **Existing checks still pass:** `tests/xsheet-check.js`, `tests/xlsx-charts-check.js` and `tests/summarize-check.js`.
- [ ] **Step 2: Run the check against the dev app.** Expected: FAIL. Launch `DESK_TEST=1 ./node_modules/electron/dist/electron.exe . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratchpad>\desk-test --disable-features=CalculateNativeWinOcclusion --disable-renderer-backgrounding --disable-backgrounding-occluded-windows` in the background, and stop it by PID.
- [ ] **Step 3: Implement** the recorder, runner and UI in `grid.html` as described.
- [ ] **Step 4: Run** `DESK_TEST=1 node tests/grid-macro-check.js`, the three existing Grid checks and `npm test`. Expected: all OK.
- [ ] **Step 5: Commit** `grid.html` and `tests/grid-macro-check.js`.

---

### Task 3: Files: Desk macros in .xlsx/.xlsm, and VBA kept

**Files:**
- Modify: `grid.html` (`openBuffer`, `xlsxBytes`, `save`, the ribbon's Save / Save as, the bar)
- Modify, if the zip post-processing lives there: `xlsxcharts.js`
- Create: `KNOWN_ISSUES.md` (one entry; see Step 3)
- Test: extend `tests/grid-macro-check.js`

**Interfaces:**
- Consumes: Task 1's `Macros.toXml`/`fromXml`/`validateBook`, and Task 2's `book.macros` and its snapshot exclusion.
- Produces:
  - `book.vba: string | null` (base64 of `xl/vbaProject.bin`);
  - `book.vbaSig: string | null` (base64 of `xl/vbaProjectSignature.bin`, if present);
  - `book.codeNames: { workbook: string|null, sheets: { [sheetName]: string } }`;
  - `save('xlsm')`.

Behaviour (spec § Files):

**Open**
- **.xlsm** (and any .xlsx that has `xl/vbaProject.bin`): read the raw parts with JSZip, not SheetJS, so the bytes are exact. Keep `vbaProject.bin` and the signature if present.
- **Code names:** read `workbookPr/@codeName` and each sheet's `sheetPr/@codeName`, then show the bar.
- **Desk macros:** a customXml item whose root is `deskMacros` → `Macros.fromXml` → `book.macros`. If `dropped > 0`, show the open notice.
- **.grid.json:** run `macros` through `Macros.validateBook` too, and validate `vba` as base64.

**Save**
- **File → Save** writes `.xlsm` when `book.vba` is set, and `.xlsx` otherwise. Save as gets a "Macro-enabled workbook (.xlsm)" item.
- **Saving .xlsx while `book.vba` is set** shows the three-button prompt.
- **The .xlsm output:**
  - main content type `application/vnd.ms-excel.sheet.macroEnabled.main+xml`;
  - `xl/vbaProject.bin` byte-identical, with its Default/Override content type `application/vnd.ms-office.vbaProject` and the workbook relationship of type `http://schemas.microsoft.com/office/2006/relationships/vbaProject`;
  - the signature part and its relationship from vbaProject.bin, when present;
  - `codeName` attributes written back on `workbookPr` and the matching sheets' `sheetPr`.
- **Desk macros** (if any) go into `customXml/itemN.xml` with `itemPropsN.xml`, its rels, content types and the root relationship. Follow how `write.html`'s citeZip adds the b:Sources part. No part without a content type, and no dangling relationship.
- **Files without macros or VBA** are byte-for-byte the same output as before, apart from timestamps.

**Autosave**
- When autosave fails and `book.vba` is set, the bar adds "too large to keep in autosave; save to a file."

**Large VBA**
- Undo snapshots never stringify `vba` (Task 2's exclusion).

- [ ] **Step 1: Write the failing checks** (fixtures built in memory with JSZip, starting from a Grid-saved .xlsx):
  - **VBA round trip:** an .xlsm with a 3 KB random `vbaProject.bin`, a signature part, `codeName="ThisWorkbook"` and the sheet code name `Sheet1` → open → the bar text matches verbatim → Save → the output has:
    - identical vba and signature bytes;
    - the macro-enabled main content type;
    - the vbaProject rel;
    - both code names;
    - every rel target existing and every part having a content type.
  - **Saving as .xlsx** with VBA → the prompt shows. Choosing ".xlsx without macros" gives no `vbaProject.bin`, and Cancel downloads nothing.
  - **Desk macros round trip:** a book with 2 Desk macros saved as .xlsx → reopened → both macros present and runnable. The same for .grid.json.
  - **Hostile macros part** (Review Focus 5): `__proto__`, a 10 MB string, an unknown op, an HTML name → the file opens, the notice says `3 macro(s)…`, and valid macros are kept.
  - **Large VBA** (Review Focus 4): an 8 MB `vbaProject.bin` → open; 20 edits + 20 undos take under 3 s; the autosave failure shows the bar note.
  - **Nothing runs:** opening never calls `runMacro`. Spy on it.
  - **No regressions:** a plain .xlsx without macros saves with the same part list and content types as on `main`.
- [ ] **Step 2: Run the checks.** Expected: FAIL.
- [ ] **Step 3: Implement** the file handling as above. Then create `KNOWN_ISSUES.md` with one entry: "Grid .xlsm: VBA is kept byte for byte with its code names, but the round trip has only been checked by file structure, not in Excel. Macro signatures may be invalid after saving."
- [ ] **Step 4: Run** `tests/grid-macro-check.js`, `tests/xlsx-charts-check.js`, `tests/xsheet-check.js`, `tests/summarize-check.js` and `npm test`. Expected: all OK.
- [ ] **Step 5: Commit** `grid.html`, `xlsxcharts.js` (if changed), `KNOWN_ISSUES.md` and the tests.

---

### Task 4: Rebuild and install (controller)

- [ ] Run `npm test`, then `node vendor.js && npx electron-builder --win nsis`.
- [ ] Check that Desk isn't running (`tasklist //FI "IMAGENAME eq Desk.exe" //NH`). If it is, ask the user before closing it.
- [ ] Install with `"./dist/Desk Setup 1.0.0.exe" //S`.
- [ ] Verify that `macros.js` is in `app.asar`.
