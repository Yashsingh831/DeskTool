# Show .pptx import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decks from other people open in Desk Show looking right. That means 4:3 size, theme colours, fonts, outlines, rotation, backgrounds, master pictures, groups, tables and SmartArt, with one message for anything still left out.

**Architecture:**
- Extend `openPptx` in show.html in place.
- Add a deck-level slide size (`deck.size`) used by every view and by .pptx save.
- Add a colour/theme resolver shared by every colour read.
- Add a recursive shape walker that handles groups, tables and SmartArt drawing parts and feeds the existing element model.
- Every produced element still goes through `cleanEl`.

**Tech Stack:** Plain HTML/JS in Electron 33. Vendored JSZip and pptxgenjs. CDP check scripts.

**Spec:** D:/365/docs/superpowers/specs/2026-12-22-pptx-import-design.md (approved)

## Global Constraints

- No new dependencies. No Microsoft names in UI text.
- Imported files are untrusted:
  - every produced element goes through `cleanEl`;
  - colours are hex only;
  - relationship targets resolve inside the package;
  - existing size caps stay;
  - group recursion depth is capped at 20.
- `deck.size` is `'16:9'` (default, also when missing) or `'4:3'`. 4:3 is detected when the `p:sldSz` ratio is within 2% of 4/3. .pptx save uses `LAYOUT_4x3` or `LAYOUT_WIDE`.
- Imported decks keep `theme: 'office'`. Colours are written per element/run. A text element whose runs have no colour gets `fg` = resolved `tx1`. A missing theme part means Show's default scheme.
- Background order: slide `p:bg`, then layout, then master. `showMasterSp` affects pictures only.
- Picture order: master, then layout, then slide content. Only non-placeholder `p:pic` elements are copied.
  - `showMasterSp="0"` on the slide hides master and layout pictures.
  - `showMasterSp="0"` on the layout hides master pictures.
- Fonts outside `FONTS`: serif → Georgia, monospace → Consolas, otherwise Calibri.
- Group `rot` is added to each child's `rot`. Flips (`flipH`/`flipV`) are not reproduced and are named once in the message.
- Table html goes through `cleanHtml`. `colspan`/`rowspan` are allowed as positive integers capped at 50. Tables have one thin default border.
- Everything still left out goes into the existing `skipped` list (one message).
- A .pptx that opened before must still open with at least the content it showed before. All existing checks keep passing: `tests/show-media-check.js`, `tests/xlsx-charts-check.js`, `node formula.test.js`.
- Branch `pptx-import`; commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A deck whose text all uses theme colours on a dark master background opens with readable, correctly coloured text. Pinned by "dark theme deck readable" (Task 2).
2. Switching Design › Slide size and back, then undo, leaves the deck exactly as before. Pinned by "slide size undo" (Task 1).
3. A 50-slide deck with a master logo opens in under 5 s and does not repeat the logo's bytes per slide in autosave beyond what pictures already cost. Pinned by "50-slide open time" (Task 2), which also records the autosave size.
4. Nested groups 25 deep do not hang or crash; content past depth 20 is named in the message. Pinned by "deep groups capped" (Task 3).
5. A table cell with `gridSpan="9999"` or a script-bearing colour still opens safely: span capped at 50, colour neutralised. Pinned by "hostile table" (Task 3).

---

### Task 1: Slide size (4:3 and 16:9)

**Files:**
- Modify: `show.html`
- Create: `tests/pptx-import-check.js` (CDP harness copied from `tests/show-media-check.js`: DESK_TEST guard, `ev`/`eq`/`check`, drives `--open=show`, builds .pptx files in the page with JSZip)

**Interfaces:**
- Produces:
  - `deck.size: '16:9'|'4:3'`.
  - `setSlideSize(size:string) -> void`: one undo step. Re-renders all views.
  - `slideRatio() -> number`: 16/9 or 4/3.
  - The `.slide` aspect ratio follows `deck.size` through a CSS variable or class.
  - `fitEditor`, the slideshow stage, thumbnails and print/PDF all use `slideRatio()`.
  - `openPptx` sets `size` from `p:sldSz`.

- [ ] **Step 1: Write failing checks in `tests/pptx-import-check.js`:**
  - "4:3 opens as 4:3": a .pptx with `p:sldSz cx="9144000" cy="6858000"` gives `deck.size === '4:3'`, and the editor slide's `offsetWidth/offsetHeight` is within 1% of 4/3.
  - "odd size stays 16:9": a 16:10 size gives `'16:9'`.
  - "4:3 saves 4:3": `pptxBytes()` for a 4:3 deck has `ppt/presentation.xml` `p:sldSz` with ratio 4/3.
  - "slide size undo": `setSlideSize('4:3')`, then `setSlideSize('16:9')`, then Ctrl+Z twice gives `JSON.stringify(deck)` equal to the original.
  - "size in .show.json": a round trip keeps `'4:3'`. A file without `size`, or with an invalid one, opens as `'16:9'`.
  - "4:3 show and print": in the slideshow, the stage slide box and the `#printAll` slide box both have a 4/3 ratio (within 1%).
- [ ] **Step 2: Run, expect FAIL.** Start the dev app in the background (`DESK_TEST=1 ./node_modules/electron/dist/electron.exe . --open=show --remote-debugging-port=9223 --user-data-dir=<scratch>`), then run `DESK_TEST=1 node tests/pptx-import-check.js`.
- [ ] **Step 3: Implement.**
  - Add the size field, `setSlideSize`, and a Design › Slide size menu (Widescreen 16:9, Standard 4:3).
  - Make every view follow the ratio.
  - Make .pptx save follow the ratio.
  - Validate `size` in `deckFromJson`.
  - Make `openPptx` detect 4:3.
  - Font sizes stay width-relative (`cqw`). Do not rescale them.
- [ ] **Step 4: Run `tests/pptx-import-check.js` and `tests/show-media-check.js`.** Expect all OK. Stop the dev app you started, by PID.
- [ ] **Step 5: Commit** "Show: 4:3 and 16:9 slide size".

### Task 2: Theme colours, fonts, outlines, rotation, backgrounds, master pictures

**Files:**
- Modify: `show.html`
- Modify: `tests/pptx-import-check.js`

**Interfaces:**
- Consumes: Task 1's `size` handling.
- Produces, in show.html inside the `openPptx` scope:
  - `pptxTheme(zip, masterPath) -> Promise<{colors:{dk1,lt1,dk2,lt2,accent1..6,hlink,folHlink}, fonts:{major,minor}}>`: falls back to Show's default scheme.
  - `resolveColor(node:Element|null, ctx:{theme, clrMap}) -> string|undefined`:
    - reads the first `a:srgbClr`, `a:schemeClr` or `a:sysClr` child;
    - applies `lumMod`, `lumOff`, `tint` and `shade`;
    - returns `#rrggbb`.
  - `ctx.clrMap` merges the master's `p:clrMap` with any `p:clrMapOvr`.
  - `fontFor(typeface:string, theme) -> string|undefined`: resolves `+mj-lt`/`+mn-lt` and applies the FONTS fallback.
  - Later tasks reuse these for groups, tables and SmartArt.

- [ ] **Step 1: Write failing checks:**
  - "scheme colours": `accent1` = `4472C4`.
    - A shape filled with `schemeClr accent1` plus `lumMod 75000` gives fill `#2f5597` (Office's "Accent 1, darker 25%"), within ±2 per channel.
    - A run with `schemeClr tx1` mapped to `dk1` = `000000` gives `color:#000000`.
  - "dark theme deck readable": the master's `bg` is `schemeClr bg1` with `clrMap bg1="dk1"`, and `dk1` = `1F1F1F`. A placeholder run has no colour. Expect slide `bg` `#1f1f1f`, and the text element's `fg` = resolved `tx1` = `lt1` (`#ffffff`).
  - "fonts": `a:latin typeface="+mj-lt"` with major font `Georgia` gives `font-family` Georgia in the run html. `typeface="Garamond"` gives Georgia. `"Courier New"` gives Consolas. `"Helvetica"` gives Calibri.
  - "outline and rotation": `a:ln w="38100"` with `srgbClr FF0000`, and `a:xfrm rot="5400000"`, give `line:'#ff0000'`, `lineW:3`, `rot:90`.
  - "backgrounds":
    - A slide `p:bg` `blipFill` gives `bgImg` as a data URL.
    - With no slide bg, the layout's solid bg is used.
    - A gradient bg gives a `linear-gradient(` string with its first and last stop colours, which passes `cleanEl`.
  - "master pictures": the master has a logo `p:pic`.
    - Slide 1 shows it as the first element.
    - Slide 2 has `showMasterSp="0"` and doesn't show it.
    - A layout with `showMasterSp="0"` hides it on its slides.
  - "theme injection": a theme `srgbClr val='red" onmouseover="x'` doesn't appear in the rendered HTML.
  - "50-slide open time": a 50-slide deck with a master logo and theme colours opens in under 5000 ms. Record `localStorage['desk.show'].length` in the output.
  - "earlier opens unchanged": every `openPptx` check in `tests/show-media-check.js` still passes. Run that file.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
  - Load the theme through the master's relationship.
  - Build the colour-map context per slide.
  - Route every colour read in `openPptx` (runs, fills, lines, backgrounds) through `resolveColor`.
  - Read `a:latin`, `a:ln` and `rot`.
  - Apply the background lookup order.
  - Add master and layout pictures with `showMasterSp`.
  - Add an entry to `skipped` once per file when any picture has `a:srcRect` cropping, and once when any shape has `a:custGeom`.
- [ ] **Step 4: Run both Show check files.** Expect all OK. Stop the dev app.
- [ ] **Step 5: Commit** "Show: theme colours, fonts, outlines, rotation, backgrounds and master pictures from .pptx".

### Task 3: Groups, tables and SmartArt

**Files:**
- Modify: `show.html`
- Modify: `common.js` (`cleanHtml`: allow `colspan`/`rowspan`, only if it strips them today)
- Modify: `tests/pptx-import-check.js`

**Interfaces:**
- Consumes: Task 2's `resolveColor`, `fontFor` and colour context, and the existing shape, picture, chart and clip readers.
- Produces: `readTree(children:Element[], xf:{ox,oy,sx,sy,rot}, depth:number) -> void`.
  - It is a recursive walker in `openPptx` that replaces the flat `spTree` loop.
  - It handles `p:sp`, `p:pic`, `p:graphicFrame` (chart, clip, table, diagram) and `p:grpSp`.
  - The `xf` transform maps child EMU coordinates into slide percent.
  - The catch-all "inside a group or in a newer chart format" skip from the previous branch stays only for `mc:AlternateContent`/`cx:chart`. Grouped charts and clips now open.

- [ ] **Step 1: Write failing checks:**
  - "group placement": a group at slide offset (1in, 1in) with `chOff 0,0` and `chExt` = 2× ext holds a child at child (2in, 2in), size (2in, 2in). The child opens at slide (2in, 2in), size (1in, 1in), in percent of the slide.
  - "nested group chart": a chart inside a group inside a group opens as a `chart` element, and the message doesn't mention it.
  - "group rotation and flip": a group with `rot="1800000"` (30°) gives children `rot` +30. A child with `flipH="1"` gives one message line about flipped shapes.
  - "deep groups capped": 25 nested groups with text at the bottom. No hang (under 3000 ms). The text below depth 20 is named in the message.
  - "table": a 3×2 `a:tbl` gives a text element whose html has a `<table>` with 2 rows.
    - Cell (0,0) has `gridSpan="2"` → `colspan="2"`.
    - Cell (1,1) has `solidFill schemeClr accent1` → `background:#4472c4` on that cell.
    - Cell text keeps bold.
  - "hostile table": `gridSpan="9999"` → `colspan="50"`. `rowSpan="-3"` → no rowspan. A cell fill with `val='red;x:expression(1)'` → no `style` containing it.
  - "smartart drawing":
    - A graphicFrame with `dgm:relIds` and a slide rel of type `diagramDrawing` to a drawing part with 3 `dsp:sp` (rounded rects with text "A", "B", "C" and accent fills).
    - It opens as 3 shapes with those texts and resolved fills, positioned inside the frame.
  - "smartart without drawing": the same frame with no drawing rel gives one message line naming a diagram, and the other slide content opens.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** `readTree` with the group transform.
  - Tables:
    - Column widths come from `a:gridCol` as percent.
    - Cell `a:tcPr` fills go through `resolveColor`.
    - Runs use the existing text-run reader.
    - Add a one thin default border style.
  - Map SmartArt drawing shapes through the frame offset with the same shape reader.
  - Change `cleanHtml` only as needed for numeric `colspan`/`rowspan`.
- [ ] **Step 4: Run both Show check files and `tests/xlsx-charts-check.js` against `--open=grid`.** Also check that Write's `cleanHtml` users are unaffected: start `--open=write` and run `DESK_TEST=1 node tests/track-changes-check.js`. Expect all OK. Stop the dev apps.
- [ ] **Step 5: Commit** "Show: groups, tables and SmartArt from .pptx".
- [ ] **Step 6 (controller, after final review):** rebuild the installer. Ask before closing a running Desk. Install and confirm.
