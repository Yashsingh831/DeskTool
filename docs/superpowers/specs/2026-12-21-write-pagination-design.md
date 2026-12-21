# Desk Write — real pages and page numbers

Roadmap item 2 of the "Missing Office features" list. Status: design, awaiting approval.

## Why

Desk replaces Word for its one user. Today Write shows the document as one endless sheet, guesses "About N pages",
shows the header and footer once, and has no page numbers anywhere (screen, print, PDF or .docx). The user wants
what they see while writing to be what comes out of the printer and what Word shows when it opens their .docx:
the same pages, the same page ends, the right numbers.

## Goals

1. **Separate sheets on screen.** In Print layout, each page is its own sheet of paper with a grey gap between
   sheets. Text that no longer fits flows onto the next sheet as you type; deleting pulls it back.
2. **Content splits the way Word splits it:**
   - long paragraphs split between lines, never leaving one line alone at the bottom of a page or carrying one
     line alone to the next (widow/orphan control, 2 lines);
   - lists split between items (and between lines of an item);
   - tables split between rows; a single row is never split;
   - images (and any other unbreakable thing) move whole to the next page;
   - a heading (H1–H4, not Title) is never the last thing on a page: it moves with the line that follows it;
   - a manual page break starts a new sheet.
   - Anything taller than a whole page (a huge image or table row) starts on a fresh page and is allowed to run
     past the bottom of it rather than looping.
3. **Header, footer and decorations on every sheet.** Header, footer, watermark, page border and page colour
   appear on every sheet. The user edits the header or footer on any sheet; every sheet shows the change.
4. **Page numbers** (Insert › Page number):
   - position: top or bottom of the page; left, centre or right;
   - style: `1`, `Page 1`, or `Page 1 of 5`;
   - the number goes on a line of its own in the header (top) or footer (bottom), aligned left, centre or
     right; any text already there is kept on its own line(s). Inserting again removes the earlier number
     from the header and the footer first, so a document has at most one page-number line. *(My call: keeps
     the user's text, and each line exports to .docx as its own aligned paragraph with no tab stops.)*
   - "Remove page numbers";
   - "Different first page": the first sheet shows no header and no footer at all (so a title page has no number);
   - "Start at N": the first sheet is numbered N (default 1). The "of 5" total is always the number of sheets,
     unaffected by Start at, as in Word.
   - The number is a live field inside the header/footer, so it is right on every sheet and stays right as pages shift.
5. **Status bar** shows "Page X of Y" for the sheet holding the cursor, replacing "About N pages". Word count's
   dialog shows the same real page count.
6. **Print and Save as PDF** produce the same pages as the screen, page for page, with headers, footers and the
   right number on each page.
7. **.docx** carries real page-number fields (current page, total pages), Different first page and Start at, so
   Word shows the right numbers after its own layout. (Word's own line breaking may differ slightly from Desk's;
   the numbers are fields, so they are always right in Word.)
8. **Two-column layout** paginates: each page holds two columns; text fills the page's columns and continues on
   the next page.

## Non-goals (doable later)

- Different headers for odd and even pages; separate sections with their own layout, size or numbering;
  Roman or letter numbering.
- A separate first-page header/footer with its own content (Different first page only blanks the first page).
- Page numbers in the table of contents.
- Footnotes at the bottom of each page: footnotes stay as today, at the end of the document.
- Matching Word's line breaking exactly.
- Reading page numbers out of an imported .docx/.doc (mammoth drops header fields; imported documents get no
  page numbers until the user inserts them).

## Anti-goals (failure even if it "works")

- Typing lags. Pagination must never make keystrokes feel slow, including in a 100-page document.
- The document content changes because of pagination: the gaps are layout only. They never appear in autosave,
  .docx, .doc, .html, .txt, copy/paste, word count, Find, the Claude panel's context, or anything else that reads
  the document.
- Undo stops working or undoes the wrong thing, or Backspace/Delete at a page edge does nothing visible.
- The view jumps while typing.
- Text, images or table rows drawn inside the grey gap between sheets.

## Constraints

- Plain HTML/JS in `write.html` (+ `common.js`/`common.css` only if shared), packaged by the existing Electron
  build (Electron 33 / Chromium 130). Offline; no new dependencies (the vendored `docx` 8.5.0 already has
  `PageNumber.CURRENT`, `PageNumber.TOTAL_PAGES`, `titlePage`, and section `pageNumbers.start`).
- Chromium 130 has no `@page` margin boxes, so print cannot rely on CSS page counters.
- Write's whole editing model stays: one `contenteditable` element `#page`; native browser undo/redo
  (`exec('undo')`); every ribbon command, Find, comments, navigation pane and the Claude panel keep working on
  that one element.
- Existing saved documents (localStorage autosave and files) load unchanged. New layout settings get defaults.

## Approaches considered

- **A. One editable flow with measured gaps (chosen by the user).** Keep `#page` as one editable flow; after
  each change, measure where each page ends and insert an invisible, non-editable gap element there so the
  content after it starts at the top of the next sheet. Sheets, headers, footers and numbers are drawn behind
  and around the flow. Keeps undo, selection, Find, ribbon, comments and Claude working. Costs: gaps must be
  re-measured after edits; two-column pages need their own handling.
- **B. Real per-page boxes** (each sheet holds its own slice; lines are moved between sheets). Most faithful, but
  moving content breaks native undo and selection and would mean rewriting most of Write.
- **C. Browser column layout as pages.** Free line/row splitting, but pages run left-to-right, editing across
  hundreds of columns is sluggish, and it collides with the two-column setting. Dropped.

## How it works (decided)

### Gaps

- A gap is an element with class `pg` and `contenteditable="false"`:
  - between top-level blocks: a `div.pg`;
  - inside a paragraph/heading/list item at a line boundary: a `span.pg` with `display:block`, inserted at the
    first character of the first line that belongs on the next page (the text node is split there);
  - between list items: an `li.pg`;
  - between table rows: a `tr.pg` holding one cell whose `colSpan` equals the table's real column count (never a
    large constant: that changes the table's column widths after measuring);
  - after a manual page break (`div.pb`).
- Gap height = distance from where the content would start to the top of the next sheet's text area. After
  inserting a gap, measure the content right after it once more and correct the height so that content starts
  exactly at the next sheet's top (layout can shift slightly after an insert).
- Positions are always measured relative to `#page`'s current box (never a cached top), and scroll anchoring is
  turned off on the scrolling container (`overflow-anchor: none`); otherwise inserting a gap above the visible
  part makes the browser scroll and every later measurement is off by that amount. (Both found in the test.)
- Removing gaps: remove every gap (a `.pg` the pager made: a `div`/`span`/`li`/`tr`, not editable and empty), then `normalize()` each parent they were in, so split text nodes merge back.
- Before the browser performs a delete (`beforeinput` with `inputType` starting `delete`), remove all gaps, so
  Backspace/Delete at a page edge reach real text instead of the gap; the `input` that follows repaginates.
  (Script-driven `execCommand` does not fire `beforeinput`; app code that deletes through `exec()` must strip
  gaps itself first.)
- Repaginate when: the document is loaded/replaced; any `input`; layout changes (size, orientation, margins,
  columns, fonts/theme, page break insert); an image inside `#page` fires `load`; zoom changes; before and after
  printing; switching Web ↔ Print layout. Coalesce to one run per animation frame.

### Geometry

- Text area height per sheet H = paper height − top margin − bottom margin; sheet pitch STEP = paper height + a
  fixed visual gap (24px). Sheet *k*'s text area spans `[k·STEP, k·STEP + H]` in `#page` coordinates.
- `#page` is positioned at the first sheet's top-left margin; sheet backgrounds are absolutely positioned boxes
  at `k·STEP` behind it, one per page; the stack's height = pages × STEP.
- Zoom: Write zooms with CSS `zoom` on the sheet. All measurements must be converted to unzoomed CSS px (Chromium
  130 returns zoomed rects). The plan must pin this with a check at 50%, 100% and 150%.

### Speed

- Measured in the test (64 pages, mixed paragraphs, 25-row tables, images, lists, Chromium in this app's browser
  pane): a full pagination takes ~50 ms warm and up to ~250 ms after heavy editing. That is fine for loading and
  layout changes but too slow per keystroke.
- Therefore pagination after an edit is **incremental**: keep every gap that lies wholly before the sheet
  containing the change, remove the rest, and paginate from that sheet's start. A full pass runs only on load,
  layout change, zoom and print.
- Target: a keystroke on any page of a 100-page document re-paginates in under 16 ms on this machine.
- An edit near the start of a long document can move every later page end, so "incremental" alone cannot meet
  the target. Therefore pagination is **split into two parts** *(my call; Word also paginates in the background)*:
  - immediately (same frame): from the edited sheet through the last sheet visible on screen;
  - the rest in later slices (`requestIdleCallback`, a few ms each), continuing from where the previous slice
    stopped; a new edit cancels and restarts from its own sheet.
  - Until the background part finishes, sheets further down and the "of Y" total may briefly show old values
    (well under a second in the test sizes). Print, PDF, .docx export and Word count always run a full pass
    first, so they are never stale.
- Backspace/Delete: instead of removing every gap before a delete, remove only the gaps of the sheet holding
  the selection and the sheets right before and after it (enough to cover any delete or selection that crosses
  a page edge; a larger selection removes the gaps inside its range), so a delete is not a full pass.

### Two (and three) columns

- Layout › Columns offers One, Two and Three, and saved documents may hold `cols: 3`. Everything in this section
  applies to N columns (N = 2 or 3) *(my call: same method, no reason to drop Three)*: measure at column width
  with N text-area heights per page.
- Measure first as one column at column width, with each page holding two text-area heights of flow; then switch
  the columns on and make each page's gap a column spanner (`column-span: all`), correcting each gap's height so
  the next page starts at the sheet top.
  *(As built: each sheet is measured on a per-sheet copy of its blocks laid out in real N columns, one text-area
  height tall; see pager.js colsPass/sheetEnd.)*
- Each page's two columns are balanced by the browser. Full pages look the same as Word; on the **last page**
  Desk balances the two columns where Word fills the left column first. (Accepted.)
- In two-column layout, **tables do not split across pages**: a table that doesn't fit moves whole to the next
  page (a table-row spanner is not honoured inside multi-column; found in the test). *(As built: paragraphs and
  lists move whole too, in N columns; a block taller than a sheet starts a sheet and overflows.)*
- Speed: the first version measured ~1.5 s for 64 two-column pages. The incremental rule above applies; the plan
  must bring a two-column keystroke within the same 16 ms target or report what it reaches.

### Header, footer, numbers

- The header and footer remain one stored HTML each (as today), plus layout settings. On screen each sheet shows
  a copy; the user can click into the copy on any sheet to edit it, and the edit updates the stored HTML and all
  other copies. Copies are not separate documents.
- A page number is a non-editable field element in the header/footer HTML:
  `<span class="fld" data-f="page" contenteditable="false">` and `data-f="pages"`; text around it ("Page ", " of ")
  is ordinary text. Each sheet's copy fills the fields with its own number.
- Layout settings gain `firstPage` (boolean, default false) and `startAt` (integer ≥ 1, default 1). Saved with the
  document like the other layout settings.
- With Different first page, sheet 1 shows no header and no footer; numbering still counts it (sheet 2 shows 2
  when Start at is 1), as in Word.

### Print and PDF

- Before printing, repaginate with the visual gap between sheets set to 0 and print the sheets themselves:
  `@page { size: <paper>; margin: 0 }`, every sheet exactly the paper size, so printed page *k* is sheet *k*,
  with its own header, footer and number. After printing, restore the screen gap and repaginate.
  *(As built: Chromium prints each page a whole number of px tall, rounded up (A4 1122.52 → 1123, A3 1587.40 →
  1588, A5 landscape 559.37 → 560; checked over 150 sheets), so the print pitch is the paper height rounded up.)*
- The current print rules (fixed-position header/footer, `break-after` on page breaks) are replaced by this.
- Gap elements print as empty space (they are already where the page ends).

### Saving and everything that reads the document

- One helper returns the document HTML without gaps (clone, remove the gaps, normalize). Autosave, .docx/.doc/.html
  export and copy use it; a matching text helper serves .txt, word count and the Claude panel's context.
- Copy and cut put gap-free content on the clipboard.
- Paste and open: a user's element that happens to have class `pg` is not a gap; the class is taken off and the element is kept.
- .docx: header/footer fields map to `PageNumber.CURRENT` / `PageNumber.TOTAL_PAGES`; `titlePage: true` when
  Different first page is on (with empty first-page header/footer); section `pageNumbers: { start: startAt }`.
  The block converter skips `.pg` elements. Manual page breaks export as today.

### Other views

- **Web layout**: no sheets, no gaps (strip them), as today.
- **Read mode**: keeps sheets and gaps.

## Found in the throwaway test (for the plan's Review Focus)

The test page (`.superpowers/spike/pager.html`, not product code) showed, in one editable flow of 64 pages:
0 lines drawn in a gap; native undo/redo restoring the document exactly after typing and deleting across page
edges; the cursor keeping its place through repagination; Enter and typing at a page end reflowing correctly.
It also exposed four bugs, all fixed in the test and recorded above: Backspace deleting the gap instead of text;
the table gap's colspan changing column widths; browser scroll anchoring shifting measurements; images that
finish loading after pagination. Not tested: arrow-key and mouse-click caret movement across a gap; selection
drag across a gap; zoom; print; IME input.

## Known breakage the build must fix

Once gaps exist, existing code that walks the document must ignore them: `blocksInSel()` (would pick up `div.pg`
as a block), Find & Replace (walks text nodes that gaps split), the table tools (must skip `tr.pg`), and the
navigation/comments panels. The Show/hide header & footer toggle hides the copies on every sheet.

## Left to the builder

- Exact visual style of sheets and the gap; how the header/footer copy signals that it is editable.
- Where Insert › Page number sits in the ribbon and the shape of its menu (it lives under Insert, and Header &
  Footer gets the same entries).
- Internal structure of the pagination code (keep it in `write.html` unless it grows large enough to warrant
  its own file loaded like `common.js`).
- How "Page X of Y" tracks the cursor (selectionchange is fine).
