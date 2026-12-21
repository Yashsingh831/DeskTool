# Write: Real Pages and Page Numbers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Desk Write shows separate sheets of paper while editing, with headers, footers and live page numbers on every sheet, and prints, PDFs and exports .docx page for page.

**Architecture:** One `contenteditable` flow (`#page`) stays the document. A new `pager.js` measures where each sheet's text area ends and inserts non-editable gap elements (`.pg`) there; sheets, headers, footers and numbers are drawn behind and around the flow. Gaps are layout only and are removed by every reader of the document.

**Tech Stack:** Plain HTML/JS (`write.html`, new `pager.js`), Electron 33 (Chromium 130), vendored `docx` 8.5.0 and `jszip` 3.10.1. Checks drive the dev app over CDP like `tests/xsheet-check.js`.

**Spec:** `docs/superpowers/specs/2026-12-21-write-pagination-design.md` — read it before any task; its "How it works (decided)" section is binding.

## Global Constraints

- Gaps never appear in anything that reads the document: autosave, .docx/.doc/.html/.txt, copy/cut, word count, Find/Replace, the Claude panel's context.
- Native undo/redo (`exec('undo')`) keeps working; Backspace/Delete at a page edge delete real text.
- Positions are measured relative to `#page`'s live box, never a cached top; `overflow-anchor: none` on the scrolling container (`#scroll`).
- Table gap rows use `colSpan` = the table's real column count, never a large constant.
- Text area height `textH = paper height − 2 × top/bottom margin`; sheet pitch `= paper height + 24px` on screen, `= paper height` when printing. All lengths in unzoomed CSS px (`CM = 96 / 2.54`).
- Widow/orphan control: at least 2 lines stay on each side of a paragraph split. Headings H1–H4 (not `.title`) keep with the next line.
- Anything taller than one text area starts on a fresh sheet and overflows; pagination always terminates.
- Page number field: `<span class="fld" data-f="page" contenteditable="false">` / `data-f="pages"`. "of Y" = number of sheets, unaffected by Start at.
- New layout keys: `firstPage: false`, `startAt: 1`. Documents saved before this change load with those defaults.
- Columns: N = 1, 2 or 3. With N > 1, tables never split across sheets; the last sheet's columns are balanced.
- Keystroke target: the synchronous part of pagination after a keystroke < 16 ms on a 100-section document (report the measured value either way).
- No new dependencies. No Microsoft names or logos in UI text.
- Commits on branch `write-pagination`, message trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Keep each file's existing line endings.

## Review Focus

1. Pasting a large rich chunk (tables, images) at a page end — no text lands in a gap and nothing pasted carries a `.pg` (Task 2 check "paste at page end").
2. A selection spanning a page edge, then Backspace — exactly the selected text goes, Ctrl+Z restores the document exactly (Task 2 check "delete selection across edge").
3. Opening a saved document that contains images — sheets are right after the images finish loading (Task 1 check "images loaded late").
4. Changing orientation/size/margins on a long document — full repagination, no text in gaps (Task 1 check "layout change").
5. An empty document and a single 5-page paragraph with no breaks — "Page 1 of 1"; the long paragraph splits by lines across 5+ sheets (Task 1 checks "empty doc", "one huge paragraph").

## Files

- Create `pager.js` — the pagination engine (no Write-specific UI). Loaded by `write.html` before its inline script, like `common.js`.
- Modify `write.html` — sheet rendering, wiring, header/footer copies, page numbers, print, export, gap-safe readers.
- Modify `package.json` — add `pager.js` to `build.files`.
- Create `tests/write-pages-check.js` — CDP check script for Write (structure copied from `tests/xsheet-check.js`: same `DESK_TEST=1` guard and header comment, `ev`/`eq`/`check` helpers, but it attaches to the page whose url ends in `write.html`). Run against `electron . --open=write --remote-debugging-port=9223 --user-data-dir=<scratch>`.

The check script defines these in-page helpers once (via `ev`) and every task's checks use them:

- `bigDoc(n)`: HTML of n sections, each `<h1>Section i</h1>` + a 6-sentence `<p>` + a 14-sentence `<p>` (sentences contain `<b>` and `<i>`), plus every 4th section a 25-row 2-column table, every 5th a `<p>` holding one 500×320 SVG data-URI `<img>`, every 7th an 8-item `<ul>`, every 9th a `<div class="pb" contenteditable="false"></div>` (same as `fill()` in `.superpowers/spike/pager.html`).
- `textInGaps(tol = 2)`: counts text-node line rects and `<img>` rects inside `#page` that fall outside every sheet's text area, i.e. for rect top `t`/bottom `b` relative to `#page`'s live top, with `k = floor((t + tol) / pitch)`: bad if `t < k·pitch − tol` or `b > k·pitch + textH + tol`. Reads `pitch`/`textH` from the pager.
- `settle()`: resolves after all `<img>` in `#page` are complete, then two animation frames, then `await pager.idle()` (from Task 3 on; before Task 3, two frames).
- `press(key, n = 1, mods = 0)`, `typeText(s)`: real input through CDP `Input.dispatchKeyEvent` (`keyDown`/`keyUp` with `key`, `code`, `windowsVirtualKeyCode`) and `Input.insertText`, so `beforeinput` fires. `caretAt(node, offset)` sets a collapsed selection and focuses `#page`.

---

### Task 1: Pager engine and sheets on screen (one column, full pass)

**Files:** Create `pager.js`, `tests/write-pages-check.js`; Modify `write.html`, `package.json`

**Interfaces:**
- Produces (in `pager.js`, global `Pager`):
  - `Pager.create(page: HTMLElement) → pager`
  - `pager.geometry({ textH: number, pitch: number, cols: number, colGap: number })` — px, unzoomed; stores and marks layout dirty.
  - `pager.paginate({ from?: number, full?: boolean } = {}) → number` — sheet count. Task 1: always a full pass (`from` ignored until Task 3).
  - `pager.pages() → number`, `pager.pitch`, `pager.textH` (read-only values)
  - `pager.strip(fromSheet = 0)` — removes gaps at or after that sheet's start, then `normalize()`s each parent a gap was removed from.
  - `pager.isGap(node) → boolean` (element with class `pg`)
  - `pager.cleanHTML(root: Element) → string` — clone, remove `.pg`, normalize, `innerHTML`.
  - `pager.cleanText(root: Element) → string` — text without the line breaks gaps add: add class `nogaps` to `#page` (CSS `#page.nogaps .pg { display: none }`), read `root.innerText`, remove the class, all synchronously (`innerText` of a detached clone is wrong because it needs layout).
  - `pager.sheetOf(node: Node, offset = 0) → number` — 0-based sheet index of that position.
- Produces (in `write.html`): `repaginate(opts = {})` — coalesces to one `pager.paginate` per animation frame, then `renderSheets(n)` (one `.sheet` box per page behind `#page`, stack height `n × pitch`) and updates the status bar.

- [ ] **Step 1: Write the checks** in `tests/write-pages-check.js` (helpers above, then):
  - "60 sections": `load({ html: bigDoc(60) })`, `await settle()` → `textInGaps() === 0`; `pager.pages() >= 40`; `#sheets .sheet` count `=== pager.pages()`.
  - "no gaps saved by cleanHTML": `pager.cleanHTML(page).includes('class="pg"') === false` and `cleanHTML` equals `page.innerHTML` from before pagination for a doc that needed no gaps.
  - "orphans/widows": for every `span.pg`, the paragraph has ≥ 2 lines before and ≥ 2 after it.
  - "heading keeps with next": for every `h1` not on the last sheet, `sheetOf(h1) === sheetOf(nextElementSibling)`.
  - "table rows whole": in every table, no `tr` rect crosses a page end; every `tr.pg` cell's `colSpan === 2`.
  - "image whole": no `<img>` rect crosses a page end.
  - "manual break": the block after each `div.pb` starts within 2px of its sheet's text top.
  - "oversize image": a `<p>` holding a 2000px-tall image → pagination returns, the image starts at a sheet top.
  - "empty doc": `load({ html: '<p><br></p>' })` → `pager.pages() === 1`, `#stPages` text `'Page 1 of 1'`.
  - "one huge paragraph": a single `<p>` of ~12000 words → `pager.pages() >= 5`, `textInGaps() === 0`, `span.pg` count `=== pages − 1`.
  - "images loaded late": load a doc whose images are set `src` after `load()` → after `settle()`, `textInGaps() === 0`.
  - "layout change": on `bigDoc(60)`, `setLayout('orient','landscape')`, settle → `textInGaps() === 0` and page count differs from portrait; then back to portrait.
  - "scroll stays put": set `#scroll.scrollTop` to the middle, `repaginate({full:true})`, settle → `scrollTop` unchanged.
  - "status bar": caret on sheet 3 → `#stPages` reads `Page 3 of <pages>` (after `selectionchange`).
- [ ] **Step 2: Run, confirm they fail** — `DESK_TEST=1 node tests/write-pages-check.js` → FAIL (`Pager is not defined`).
- [ ] **Step 3: Implement `pager.js`** — port the algorithm from `.superpowers/spike/pager.html` (`lines`, `posAt`, `insertAt`, `settle`, `breakBlock`, the main loop) with the spec's gap kinds and the Global Constraints; LI gaps are `li.pg`; oversize blocks overflow; `overflow-anchor:none` is set by `write.html`'s CSS on `#scroll`. Add `.pg{display:block;user-select:none}` and `tr.pg td{border:none!important;padding:0!important}` to `write.html`'s CSS.
- [ ] **Step 4: Wire `write.html`** — `#sheet` becomes the stack: a `#sheets` layer of absolutely positioned `.sheet` boxes (paper size, page colour, border) behind `#page`, which sits at the first sheet's margins; `applyLayout()` calls `pager.geometry(...)` then `repaginate({ full: true })`; `changed()` calls `repaginate()` instead of the "About N pages" estimate; `load()` and image `load` events (capture listener on `#page`) call `repaginate({ full: true })`; `selectionchange` updates `#stPages` to `Page X of Y`. Zoom (`setZoom`) calls `repaginate({full:true})`; pager divides rects by the current `zoom` factor (`parseFloat(getComputedStyle(sheet).zoom)`). Web layout (`body.web`) → `pager.strip()` and no sheets; Read mode keeps sheets. Add `pager.js` to `package.json` `build.files`.
- [ ] **Step 5: Add zoom checks** — at `setZoom(50)`, `setZoom(150)`, `setZoom(100)` on `bigDoc(30)`: `textInGaps() === 0` each time (helper converts by zoom the same way).
- [ ] **Step 6: Run** — `node formula.test.js && DESK_TEST=1 node tests/write-pages-check.js` → all OK.
- [ ] **Step 7: Commit** — `git add pager.js write.html package.json tests/write-pages-check.js && git commit -m "Write: real sheets with measured page gaps"`

### Task 2: Gap-safe editing and every reader of the document

**Files:** Modify `write.html`, `pager.js`, `tests/write-pages-check.js`

**Interfaces:**
- Consumes: Task 1's `pager` API.
- Produces: `pager.stripAround(range: Range)` — removes gaps on the sheets the range touches plus one sheet before and after (spec: localized strip), normalizing parents. `exec()` in `write.html` calls it with the saved range before running any command.

- [ ] **Step 1: Write the checks:**
  - "backspace at page edge": `caretAt` the text node right after a `span.pg`; `press('Backspace', 4)` → `cleanText` lost exactly the 4 characters before the gap; `textInGaps() === 0`.
  - "delete at page edge": caret at end of the text right before a `span.pg`; `press('Delete', 3)` → exactly the next 3 characters gone.
  - "backspace merges across block gap": caret at start of the `<p>` after a `div.pg` → `press('Backspace')` merges the two paragraphs (paragraph count −1), no character lost.
  - "undo restores": after each of the above, `press('z', n, CTRL)` → `pager.cleanHTML(page)` equals the value before the edit.
  - "typing and Enter at page end": `typeText(' New words typed at the very end of a page.')`, `press('Enter', 3)` → `textInGaps() === 0`, text present once.
  - "delete selection across edge": select from 10 chars before a `span.pg` to 10 chars after; `press('Backspace')` → exactly those 20 chars gone; Ctrl+Z restores exactly.
  - "arrow keys cross gaps": caret on the last line of sheet 1, `press('ArrowDown')` → `sheetOf(caret) === 1` and the caret is not inside a `.pg`; `press('ArrowUp')` back.
  - "click in gap": dispatch a real mouse click (CDP `Input.dispatchMouseEvent`) in the grey gap between sheets 1 and 2 → caret not inside a `.pg`.
  - "IME at page end": `Input.imeSetComposition` with text `'日本'` then `Input.insertText('日本語')` at a page end → text present once, `textInGaps() === 0`.
  - "paste at page end" (Review Focus 1): `exec('insertHTML', <3-page chunk with a table and image>)` at a page end → `textInGaps() === 0`; then select it, dispatch `copy` → clipboard `text/html` contains no `pg`.
  - "readers ignore gaps": autosave JSON (`localStorage[KEY]`) `.html` has no `class="pg"`; `save('html')`/`save('txt')` payloads (capture by replacing `download`) have no `pg` and no extra blank lines where gaps were; Word count dialog words equal the count from `cleanText`; the Claude panel context (`registerClaude` `context()` result) has no extra line breaks at gaps; `blocksInSel()` over a selection spanning a gap returns no `.pg`; Find & Replace "replace all" of a word that a gap splits finds and replaces it; `tableOp('rowBelow')` on the row before a `tr.pg` inserts a real row after the real row.
  - ".docx has no gap paragraphs": capture `saveDocx()`'s blob, open with JSZip (load `vendor/jszip.min.js` into the page), `word/document.xml` has the same number of `<w:p>` as before the doc was paginated (compare with a doc saved while in Web layout).
- [ ] **Step 2: Run, confirm the new checks fail.**
- [ ] **Step 3: Implement** — `beforeinput` on `#page` for `inputType` starting `delete` → `pager.stripAround(getSelection().getRangeAt(0))`; `exec()` strips around the saved range first; `copy`/`cut` handlers put `cleanHTML`/`cleanText` of the selection on the clipboard (cut then deletes via `exec('delete')`); autosave, `save()`, `saveDocx()` (skip `.pg` in `blocks()`), `wordCount()`, the Claude `context()`, `blocksInSel()`, `findReplace()` (strip all before replace-all, then `repaginate({full:true})`), `tableOp()` (skip `tr.pg` for row indexes) use the clean helpers.
- [ ] **Step 4: Run** — all checks OK.
- [ ] **Step 5: Commit** — `git commit -am "Write: editing, undo and saving ignore page gaps"`

### Task 3: Speed — incremental and background pagination

**Files:** Modify `pager.js`, `write.html`, `tests/write-pages-check.js`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: `pager.paginate({ from: sheetIndex, untilSheet: lastVisibleSheet })` — keeps gaps before `from`'s sheet start, re-paginates from there synchronously through `untilSheet`, then continues in `requestIdleCallback` slices of ≤ 8 ms; a new call cancels the pending slices. `pager.idle() → Promise<void>` resolves when no slice is pending. `pager.lastSyncMs: number` — duration of the last synchronous part. `pager.pending: boolean` — true while background slices remain. `repaginate()` (no `full`) passes `from = sheetOf(selection)` and `untilSheet` = last sheet intersecting `#scroll`'s viewport.

- [ ] **Step 1: Write the checks** on `bigDoc(100)` (each: type one character with `typeText('x')` at the caret, wait two frames, read `pager.lastSyncMs`; then `await pager.idle()`):
  - "keystroke on sheet 1 / middle / last": `lastSyncMs < 16` each (print the three values).
  - "background result equals full pass": after `idle()`, `textInGaps() === 0` and the list of gap positions (sheet index + `cleanText` offset of each gap) equals the list from a fresh `paginate({full:true})`.
  - "Enter on sheet 1 shifts all": `press('Enter')` on sheet 1 → after `idle()`, `textInGaps() === 0`, `#stPages` total equals `pager.pages()`.
  - "edit during background": two `typeText` calls 1 frame apart on different sheets → after `idle()`, equals full pass.
  - "readers wait": `wordCount()`, `save('docx')` and `beforeprint` run `paginate({full:true})` first (check `pager.pending === false` when they read).
- [ ] **Step 2: Run, confirm failures** (expect `lastSyncMs` undefined).
- [ ] **Step 3: Implement** as in the Interfaces block and the spec's Speed section; `stripAround` (Task 2) stays as is.
- [ ] **Step 4: Run** — all checks OK; record the three `lastSyncMs` values in the commit message.
- [ ] **Step 5: Commit** — `git commit -am "Write: incremental pagination (sync ms: a/b/c)"`

### Task 4: Header, footer and page numbers on every sheet

**Files:** Modify `write.html`, `tests/write-pages-check.js`

**Interfaces:**
- Consumes: Tasks 1–3 (`renderSheets(n)` hook).
- Produces:
  - `insertPageNumber(pos: 'top' | 'bottom', align: 'left' | 'center' | 'right', style: 'n' | 'page' | 'pageof')` — removes any existing `.pnum` line from header and footer, then appends `<div class="pnum" style="text-align:<align>">` with `<span class="fld" data-f="page" contenteditable="false">` (style `n`), `Page ` + field (`page`), or `Page ` + field + ` of ` + `<span class="fld" data-f="pages" contenteditable="false">` (`pageof`) to `#hdr` (top) or `#ftr` (bottom); existing text stays on its own lines.
  - `removePageNumbers()` — removes every `.pnum`.
  - `layout.firstPage: boolean`, `layout.startAt: number` (≥ 1); `defaultLayout()` includes both and `load()` fills them in for older documents.

- [ ] **Step 1: Write the checks:**
  - "copies on every sheet": footer text `'Confidential'` → every sheet's footer copy shows it; watermark text, page colour and page border show on every sheet.
  - "insert keeps text": `insertPageNumber('bottom','right','pageof')` → `#ftr` still contains `Confidential` and exactly one `.pnum`; sheet 3's footer copy text includes `Page 3 of <pages>`.
  - "one number per document": then `insertPageNumber('top','center','n')` → no `.pnum` in `#ftr`, one in `#hdr`; sheet 2 header copy shows `2`.
  - "different first page": `setLayout('firstPage', true)` → sheet 1 shows no header and no footer copy; sheet 2 shows `2`.
  - "start at": `setLayout('startAt', 5)` → sheet 1 shows `5` (with firstPage off), `pages` field shows the sheet count.
  - "edit on any sheet": click into sheet 4's header copy, `typeText('Draft ')` → `#hdr` HTML contains `Draft ` and every sheet's copy shows it; undo removes it.
  - "numbers follow reflow": delete enough text to drop one sheet → every copy's `pages` field equals the new count after `idle()`.
  - "old documents": `load({ html:'<p>x</p>', layout:{ size:'A4', orient:'portrait', margin:'Normal', cols:1 } })` → `layout.firstPage === false`, `layout.startAt === 1`.
  - "remove": `removePageNumbers()` → no `.pnum` anywhere.
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement** — `renderSheets` draws, per sheet: header copy, footer copy (clones of `#hdr`/`#ftr` with `.fld` filled: `page` = `startAt + index`, `pages` = sheet count; hidden on sheet 0 when `firstPage`; all hidden when `layout.hf` is off), watermark, border; the real editable `#hdr`/`#ftr` live in sheet 0 and move into whichever sheet's copy the user clicks (that copy hides while the real one sits there); `input` on them re-renders the copies. Ribbon: Insert › Page number menu (and the same under Header & Footer): Top left / Top centre / Top right / Bottom left / Bottom centre / Bottom right — each asks the style with the existing `ask()` dialog (`1`, `Page 1`, `Page 1 of 5`); plus Different first page (toggle), Start at… (`ask`, integer ≥ 1), Remove page numbers. Delete the old single-sheet header/footer CSS positions.
- [ ] **Step 4: Run** — all checks OK.
- [ ] **Step 5: Commit** — `git commit -am "Write: headers, footers and page numbers on every sheet"`

### Task 5: Two and three columns

**Files:** Modify `pager.js`, `write.html`, `tests/write-pages-check.js`

**Interfaces:**
- Consumes: `pager.geometry({ cols, colGap })` (Task 1), incremental API (Task 3).
- Produces: when `cols > 1`, `#page` gets class `cols` (`column-count: cols; column-gap: 1.25cm`), each gap is a `column-span: all` spanner, tables are unbreakable.

- [ ] **Step 1: Write the checks** on `bigDoc(60)` for `cols = 2` and `cols = 3`:
  - "no text in gaps": `textInGaps() === 0` (the helper accepts any x position).
  - "sheets fill": `pager.pages()` is less than the one-column count; no sheet except the last has its text area less than half used.
  - "tables whole": every table's top and bottom are on the same sheet (unless taller than a page).
  - "speed": keystroke `lastSyncMs` on the middle sheet — print it; must be < 16 or the commit message states the measured value and the task report flags it.
  - "back to one column": `setLayout('cols', 1)` → `textInGaps() === 0`, no spanners left.
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement** the spec's "Two (and three) columns" method: measure with `#page` width set to one column's width and `textH × cols` per page (no `cols` class), then restore width, add `cols`, set each gap to `column-span: all`, and correct each gap's height top-to-bottom so the next sheet's content starts at its text top; `TABLE` in `breakBlock` moves whole when `cols > 1`.
- [ ] **Step 4: Run** — all checks OK.
- [ ] **Step 5: Commit** — `git commit -am "Write: pagination for two and three columns"`

### Task 6: Print, PDF and .docx page numbers, then ship

**Files:** Modify `write.html`, `tests/write-pages-check.js`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: `beforeprint` → `pager.geometry({...g, pitch: paperH})`, `repaginate({full:true})` synchronously, `#sheets`/`#page` laid out with no gap; `afterprint` restores the screen pitch and repaginates. CSS `@page { size: <size> <orient>; margin: 0 }` (in `#pagecss`), print CSS hides ribbon/panels/status bar and shows only the sheets stack, removes sheet shadows; the old fixed header/footer print rules are deleted.

- [ ] **Step 1: Write the checks:**
  - "PDF pages match sheets": dispatch `beforeprint`, CDP `Page.printToPDF({ preferCSSPageSize: true, printBackground: true })`, dispatch `afterprint` → the PDF's page count (count `/Type /Page` not followed by `s`) `=== pager.pages()` for `bigDoc(30)` with `cols` 1 and 2.
  - "numbers in PDF": with `insertPageNumber('bottom','right','pageof')`, the PDF text stream for page 2 contains `Page 2 of` (decompress with `zlib.inflateSync` in Node over each `FlateDecode` stream; a simpler fallback is checking the on-screen sheet copies during the print layout before `afterprint`).
  - "screen restored": after `afterprint`, `pager.pitch === paperH + 24` and `textInGaps() === 0`.
  - ".docx fields": with page numbers inserted, firstPage on and startAt 5, capture `saveDocx()`'s blob, JSZip it: some `word/footer*.xml` contains `PAGE` and `NUMPAGES` field codes (`<w:fldSimple w:instr=" PAGE "` or `<w:instrText>`), `word/document.xml` `w:sectPr` contains `<w:titlePg/>` and `<w:pgNumType w:start="5"/>`, and the `Confidential` text is in a footer paragraph separate from the number's paragraph.
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement** print as in the Interfaces block; in `saveDocx()`, header/footer become one `Paragraph` per line (`.pnum` line → `alignment` from its `text-align`, children `"Page "`, `PageNumber.CURRENT`, `" of "`, `PageNumber.TOTAL_PAGES` as `TextRun({ children: [...] })`); with `firstPage`, `properties.titlePage: true` plus empty `first` header/footer; `properties.page.pageNumbers: { start: layout.startAt }`.
- [ ] **Step 4: Run** — `node formula.test.js && DESK_TEST=1 node tests/xsheet-check.js && DESK_TEST=1 node tests/write-pages-check.js` (two dev launches, `--open=grid` and `--open=write`) → all OK.
- [ ] **Step 5: Commit** — `git commit -am "Write: print, PDF and .docx page numbers"`
- [ ] **Step 6 (controller, after the final review):** `node vendor.js && npx electron-builder --win nsis`; ask the user before closing a running Desk, then install `dist/Desk Setup 1.0.0.exe /S` and confirm the installed `app.asar` contains `pager.js`.
