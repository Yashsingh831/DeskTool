# Grid macros: design

Roadmap item 9: "Grid: macros (with care for untrusted files)". Approved in conversation on 2026-12-23 ("Run with it").

## Intent

The user has no Office licence and uses Desk Grid as their spreadsheet app. They want two things:

- **Automate their own repetitive steps in Grid**, the way Excel's macro recorder does.
- **Stop losing the macros inside Excel files.** Today Grid opens an .xlsm file, but saving writes a plain .xlsx, so the macros are dropped without warning.

The "care for untrusted files" part is absolute: **Desk never runs code that came inside a file.**

## Goals

1. **Keep VBA in .xlsm files.**
   - Opening an .xlsm keeps its VBA project (`xl/vbaProject.bin`) byte for byte.
   - Saving as .xlsm writes it back unchanged. Desk never runs, parses or shows the VBA.
   - A bar under the ribbon says: "This workbook contains macros from Excel. Desk keeps them when you save as .xlsm, but never runs them."
2. **Macro recorder** (View → Macros):
   - **Record macro…** asks for a name and a "Use relative references" checkbox, off by default as in Excel. Then it records.
   - While recording, the status bar shows "Recording <name>" with a **Stop** button. The View → Macros group shows **Stop recording** in place of Record.
   - **Macros ▾** lists every macro by name, and clicking one runs it. The menu also has **Manage macros…**.
   - **Manage macros…** is a dialog listing the macros. Each one can be run, renamed or deleted. **Steps** opens a list of its steps in plain words, such as "Type “Total” in B5" or "Bold A1:C1". There a step can be deleted or moved up or down.
3. **Runs are safe and undoable.**
   - A macro can only do what Grid's own commands do: no files, network, clipboard reads, other apps or code.
   - A whole run is one undo step.
   - If a step fails, the run stops, everything it did is undone, and a message names the step that failed and why.
4. **Macros persist.**
   - They are stored in the workbook (`book.macros`), so autosave, .grid.json, .xlsx and .xlsm all keep them.
   - In .xlsx/.xlsm they go in a customXml part, the same technique Write citations used. Excel must open the file without a repair prompt.
   - Excel ignores Desk macros, and Desk ignores Excel's VBA. The two kinds live side by side.

## Non-goals

- **Running VBA, or translating it into Desk steps.** That would take months, behave differently from Excel, and is exactly the risk this feature exists to avoid.
- **A scripting language** (JavaScript, or something like Office Scripts).
- **Auto-run of any kind:** on open, on change, or on a timer.
- **Keyboard shortcuts per macro, macro buttons placed on the sheet, and macros in Write or Show.**
- **Editing what a step does.** Re-record instead; the Steps list only deletes and reorders.
- **Showing the VBA source.**

## Anti-goals

- **Never run code from a file.** Anything that lets content from an opened file reach `eval`, `Function`, script injection or any IPC path is a failure, even if it "works".
- **Never drop macros silently.** Saving a workbook that holds VBA as .xlsx, which can't hold VBA, asks first: "This workbook has macros from Excel. An .xlsx file can't keep them. Save as .xlsm instead?" The choices are Save as .xlsm, Save as .xlsx without macros, and Cancel.
- **No surprises:** a macro must never run unless the user clicked to run it.

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. Step recorder at the command level.** Each recordable action becomes a named step with its settings (`{op:'bold', on:true}`, `{op:'type', raw:'Total'}`, `{op:'sort', key, asc}`). Replay calls the same Grid functions. | Works with relative references, is readable as plain words, and is safe because it only covers Grid's own commands. Every recordable ribbon action has to go through one dispatcher. | **Chosen** |
| B. Record the before/after difference of the workbook and replay it. | Cheap to build, but it only ever writes the same cells. It can't be relative and can't sort new data, so it's useless as automation. | Rejected |
| C. A scripting language in a sandbox. | Most powerful, but it is code. Code shared inside files brings back the risk, and it's a much bigger build. | Rejected for now |
| D. Run VBA. | See Non-goals. | Rejected |

## How it works (decided)

### Recordable steps

The table lists Grid's existing behaviour, each recorded as one step. Settings chosen in a dialog are stored in the step, so replay never asks again.

| Area | Actions |
|---|---|
| Cells | type/commit a value or formula, clear (all, contents, formats), fill down, right, up and left, AutoSum |
| Formatting | bold/italic/underline/strikethrough/wrap, font, size, colours, alignment, number format and decimals, borders, merge and unmerge, cell styles, Format as table, Format painter apply, Format Cells dialog result |
| Rows and columns | insert and delete rows/columns, column width |
| Data | sort A→Z and Z→A, custom sort, filter on/off and clear, remove duplicates, text to columns, find & replace (Replace all) |
| Clipboard | copy, cut and paste inside Grid, paste values. Pasting text from outside Desk is recorded as that text. |
| Selection | select a cell or range, move and jump with the keyboard, switch sheet (by name), add sheet |

When the user does something that isn't recordable during a recording (a chart, a note, conditional formatting, a pivot summary, freeze panes, view toggles, opening a file), nothing is recorded. The status bar says "<action> isn't recorded in macros" for a few seconds.

### Recording details (my calls after the builder check)

- **Merging selection steps:** consecutive selection steps (clicks, arrow keys, jumps) merge into one, and the last selection wins. 200 arrow presses become one "Select D7".
- **Wiring:** keep the existing handlers and add the smallest wrap.
  - A flag makes `snapshot()` a no-op during a run, and each recordable handler reports its step to the recorder.
  - Handlers are not rewritten around a new command layer. This follows CLAUDE.md: preserve working behaviour and avoid rewrites.
- **Undo while recording:** undo and redo work as usual but record nothing. The status bar says "Undo isn't recorded; remove the step in Manage macros › Steps if you don't want it."
- **Macros sit outside undo:** recording, deleting, renaming and reordering macros are not undo steps. `book.macros` and `book.vba` are left out of undo snapshots, and `restore()` keeps the current ones. Ctrl+Z on a cell edit never brings back a deleted macro or drops a new one, and snapshots stay small.
- **Renamed or deleted sheets:** macros are not rewritten. A step naming a sheet that no longer exists fails with the step message.

### Relative references

- **Absolute macro (the default):** steps name exact cells ("Bold A1:C1").
- **Relative macro:** each cell or range is stored as an offset from the cell that was active when recording started. A replay starting from a different cell moves every step by the same amount, as Excel does with "Use relative references".
- **Sheets:** "switch sheet" steps always name the sheet.
- **Formulas:**
  - In a relative macro, a typed formula's relative references shift with the run, using the same reference shifting Grid already uses for fill. `$`-anchored parts stay fixed.
  - Sort, filter, fill and paste ranges are offsets, like other ranges.
  - In an absolute macro, formulas are typed exactly as recorded.

### Running

- **Starting a run:** run the macro from the active cell. Take one undo snapshot first, and while the run lasts, Grid's own commands don't take their own snapshots.
- **When a step fails:** the run is rolled back to that snapshot and the user is told "Step 4 of 9 (Sort B2:B40) failed: <reason>". Reasons:
  - the step lands outside the 52×500 grid;
  - the sheet no longer exists;
  - a merge conflicts;
  - the macro has more than the step cap.
- **Running out of time:** a run stops after 5 seconds or 20,000 steps in total, whichever comes first, and is rolled back the same way.
- **Running while recording:** one macro running another isn't possible. A run started during a recording is recorded as the steps it performed, not as a reference to the macro.

### Limits and validation

These apply to every macro coming from a file, autosave or .grid.json.

- **Caps:**
  - 200 macros per workbook;
  - 5,000 steps per macro;
  - names of 1–64 characters, unique, with case ignored.
- **Every step is checked against a fixed list of operations, each with typed, bounded settings:**
  - cell refs must be inside the grid;
  - strings are capped (a typed value up to 32,767 characters, matching Excel's cell limit);
  - colours must match `#rrggbb`;
  - enums are checked.
- **Macros that fail validation:** a macro with an unknown or invalid step is not loaded. After opening, a message says "N macro(s) in this file could not be read and were left out."
- **No code paths:** nothing in a macro is ever turned into code, HTML or a selector without escaping. Names and typed values are shown as text.
- **Desk's own files are untrusted too.** Macros in a file Desk saved get the same checks as macros in a file from someone else.

### Files

- **.xlsm open:**
  - read with SheetJS `bookVBA: true` and keep `wb.vbaraw` as `book.vba` (base64 bytes);
  - show the bar;
  - keep `xl/vbaProjectSignature.bin` too where SheetJS exposes it.
  
  If it isn't exposed, the signature is dropped and the design accepts that: Excel then treats the macros as unsigned. Note this in KNOWN_ISSUES.
- **Keeping the VBA attached:** Excel links VBA modules to the workbook and its sheets through code names (`workbookPr codeName`, `sheetPr codeName`). SheetJS drops these on write, so the code names are read on open and written back, matching sheets by name. Sheets added in Desk get none, and Excel names them itself.
- **Not checked in Excel:**
  - KNOWN_ISSUES records that the VBA round trip is checked only by structure: identical bytes, content types, rels and code names. It has not been checked in Excel itself.
  - The bar promises only "keeps them", meaning the bytes, and makes no claim about Excel behaviour.
- **.xlsm save:**
  - File → Save writes .xlsm when the book holds VBA, and .xlsx otherwise;
  - Save as gets a "Macro-enabled workbook (.xlsm)" entry;
  - the output has the right main content type and keeps `vbaProject.bin` unchanged.
- **Desk macros in .xlsx/.xlsm:** stored in one customXml part (item + itemProps + rels + content types), read back on open, and checked as above.
- **.grid.json and autosave:** `book.macros` and `book.vba` travel in the JSON.
  - When autosave runs out of browser storage, which already shows "Too large to autosave", the VBA is the likely cause. The bar then adds: "too large to keep in autosave; save to a file."
  - Undo snapshots must not copy `book.vba` on every step. Keep it outside the snapshotted JSON, or share it.
- **CSV and PDF:** macros are not part of these formats, so nothing is said.

## Constraints

- **Code layout:**
  - Plain HTML/JS, no new dependencies.
  - The pure logic (validating steps, describing them in words, mapping relative offsets, serialising to and from customXml) lives in a new UMD module, `macros.js`, with `macros.test.js` added to `npm test`.
  - Wiring lives in grid.html, and `macros.js` goes into `build.files`.
- **UI wording:**
  - No Microsoft names or logos in the UI. "Excel" may appear only where it names the file format, as Grid already does in Save as.
  - Every new button and dialog is keyboard-reachable and has an accessible label.
- **No change to how existing files behave:** a file without macros opens and saves exactly as before.

## Left to the builder

- How the dispatcher is shaped. For example, `act(op, args)` called by the ribbon items and key handlers, and the step names.
- The exact step wording in the Steps list.
- The customXml namespace and file layout.
- The status-bar and bar styling, as long as they match Grid's existing look.

## Testing

- **Node (`macros.test.js`):**
  - validation accepts every op and rejects bad ones;
  - relative mapping, including off-grid;
  - the description text;
  - customXml round trip;
  - hostile input: `__proto__`, huge strings, wrong types, 10,000 steps.
- **CDP check (`tests/grid-macro-check.js`):**
  - **Recording and running:** record, stop and run, absolute and relative; one undo reverts a run; a failing step rolls back.
  - **Editing in Manage macros:** rename, delete, reorder.
  - **Persistence:** autosave reload; .grid.json, .xlsx and .xlsm round trips.
  - **Files with VBA:**
    - VBA bytes are identical after open and save;
    - saving as .xlsx asks first;
    - a file with a bad macro part opens without that macro and shows the message;
    - opening a file never runs anything.
- **Existing Grid checks** must still pass.
