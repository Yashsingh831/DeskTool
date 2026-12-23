# File fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Warn before an in-place save removes unsupported .xlsx/.docx parts, link files opened by drop or "Open with", and fix six small rough edges.

**Architecture:** Detection runs in the page right after import (Grid/Write already unzip the package). Drop and "Open with" both end in one main-process function, `openPathInApp(path)`, factored out of `files:openRecent`; the preload is the only code that sees a dropped path.

**Tech Stack:** plain HTML/JS pages, Electron 33 (sandbox, contextIsolation), electron-builder NSIS, CDP checks in tests/.

**Spec:** docs/superpowers/specs/2026-12-24-file-fixes-design.md

## Global Constraints
- Open message: "Desk can't keep these parts of this file: <list>. Saving over it will remove them." (list in plain words, comma-separated)
- Gone-drive message: "The drive this file is on isn't available."
- Tooltips: "Save (Ctrl+S). A new document is saved as .docx" / "... as .xlsx, or .xlsm when it has macros" / "... as .pptx". No Microsoft product names in new UI text.
- No path ever reaches a page; no page-callable API takes a path. DESK_TEST-only hooks stay behind DESK_TEST=1.
- File associations: docx (Write), xlsx and xlsm (Grid), pptx (Show). Desk is added to "Open with"; it does not take the default.
- Existing checks stay green: `npm test`, `node tests/file-links-check.js grid|write|show|home`, and each app's other checks touched by a task.

## Review Focus
- A plain .xlsx/.docx (only cells/paragraphs, fonts, fills, number formats) must NOT warn: a false warning on every file trains the user to click through.
- Dropping a picture on Show's slide, or text into Write, must keep its current behaviour.
- A drop or "Open with" while the target app has unsaved work asks first (the existing onIncoming prompt).
- Second instance with a file path while the app window is open: the file opens in that window, no second window.
- A non-file drop (text, a link) or a folder must do nothing and not throw.

---

### Task 1: Wider lossy warning (Grid .xlsx/.xlsm, Write .docx)

**Files:** Modify `grid.html` (xlsx open, near the existing `link.lossy()` calls ~1240-1290), `write.html` (docx open ~1110-1125). Test: `tests/file-links-check.js` (grid and write modes).

**Interfaces:** Consumes `link.lossy()` and `say(title, text)` as used today.

- [ ] Step 1: For each candidate in the spec, read the import code and decide whether it is kept. List only the ones dropped. Grid parts to look for in the zip: `xl/worksheets/*.xml` elements `dataValidations`, `conditionalFormatting`, `hyperlinks`, `sheetProtection`, `tableParts`; parts `xl/pivotTables/`, `xl/comments*`, `xl/threadedComments/`, `xl/media/` referenced from a drawing that is not a chart; `definedName` in `xl/workbook.xml`. Write: `word/comments.xml`, `word/footnotes.xml`/`endnotes.xml` with real notes (ids > 0), `w:txbxContent`, `w:object`, `dgm:` relationships, `w:sdt`, `m:oMath`.
- [ ] Step 2: Failing checks (grid and write modes of file-links-check): a generated .xlsx with a data validation (or another dropped kind) opens with the message naming it, and the first Ctrl+S shows the R8 prompt; a plain .xlsx with bold, fill and a number format opens with no message and saves in place with no prompt. Same pair for .docx (one with a comment or text box; one plain with headings and bold).
- [ ] Step 3: Run; expect FAIL.
- [ ] Step 4: Implement a small detector per app returning the list of plain-word names; on a non-empty list call `link.lossy()` and `say('Open', <Global message>)`. Merge with existing open messages so one open shows one dialog, not several, where the code already collects messages.
- [ ] Step 5: Run file-links-check grid and write, plus the other Grid/Write checks that open xlsx/docx (xlsx-charts-check, grid-macro-check, track-changes-check, write-cite-check); expect PASS.
- [ ] Step 6: Update KNOWN_ISSUES.md lossy line to say what is now warned and what still is not. Commit.

### Task 2: Drop and "Open with" open linked files

**Files:** Modify `files.js` (factor `openPathInApp`), `main.js` (argv paths on first start and second-instance), `preload.js` (drop listener), `package.json` (`build.fileAssociations`). Test: `files.test.js` (unit), `tests/file-links-check.js` (new `drop` cases in grid/write/show modes, CDP-dispatched drop is not possible with real paths, so test through a DESK_TEST-only hook `files:testOpenPath` that calls the same `openPathInApp`; plus a spawn test of a second instance with a path).

**Interfaces:**
- Produces `appForPath(p) -> 'write'|'grid'|'show'|null` (pure, in files.js, exported; uses OPEN_EXTS but `.json` only as `.grid.json`/`.show.json`).
- Produces `openPathInApp(p) -> Promise<{ok:true}|{error:string}>`, returned from `register()` so main.js can call it; `files:openRecent` uses it.
- Preload: `document.addEventListener('dragover', ...)` / `('drop', ...)` in the preload; only when `e.dataTransfer.files.length` and the page did not handle the drop (`!e.defaultPrevented`, listener on window in bubble phase); takes `webUtils.getPathForFile(files[0])`, sends `ipcRenderer.send('files:dropped', path)`, and calls `preventDefault` so the window never navigates to the file. Main validates: string, `path.isAbsolute`, `stamp()` says a file, `appForPath` non-null; otherwise ignore.

- [ ] Step 1: Failing unit tests in files.test.js for `appForPath`: `a.docx`→write, `B.XLSX`→grid, `x.grid.json`→grid, `x.show.json`→show, `x.json`→null, `x.png`→null, `.docx`→null.
- [ ] Step 2: Failing CDP checks: through `deskTest.openPath(p)` (DESK_TEST only) a .xlsx opens linked in Grid (title shows the name; Ctrl+S saves in place); with unsaved work the "Changes you have not saved..." prompt appears; a .docx path sent from the Grid window opens in Write. A spawned second instance `electron . <path.xlsx>` while Grid is open loads the file in the existing Grid window (no new window).
- [ ] Step 3: Run; expect FAIL.
- [ ] Step 4: Implement; first start: `openWindow(appFromArgs)` unless a file path is in argv, then `openPathInApp(path)`. Skip argv entries starting with `-`. Add `fileAssociations` for the four extensions with `role: "Editor"` and the matching app icon from `icons/`.
- [ ] Step 5: Manually confirm in the dev app that Show's picture drop still inserts a picture and a .pptx dropped on Show opens it (screenshot or CDP note in the report).
- [ ] Step 6: Run npm test and file-links-check (all modes); PASS. Update KNOWN_ISSUES.md (remove the drop/Open with line). Commit.

### Task 3: Small fixes

**Files:** `write.html`, `grid.html`, `show.html` (tooltips; New), `common.js` (New clears unsaved if that is where it lives), `write.html` merge preview, `index.html` (Recent), `files.js` (`liveRecent` drive check). Test: `tests/file-links-check.js` home mode and app modes; `files.test.js`.

- [ ] Step 1: Failing checks: after New the title has no "•"; Write merge preview step does not add "•"; home: clicking a Recent button twice quickly opens once (button disabled while pending); after a gone entry the message shows and focus is on the next entry; the next click clears the message; unit: `liveRecent` for a path on a missing drive root (e.g. a free letter found at test time) returns a `{error}` and keeps the entry, while a missing file on an existing drive still returns 'gone' and removes it.
- [ ] Step 2: Run; FAIL.
- [ ] Step 3: Implement; tooltips per Global Constraints.
- [ ] Step 4: Run npm test, file-links-check all modes, write-merge-check; PASS. Commit.
