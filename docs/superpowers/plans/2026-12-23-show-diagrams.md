# Show Diagrams Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Insert › Diagram in Desk Show adds an editable diagram. There are six layouts, edited as an indented text list. It draws everywhere Show draws, and it saves to .show.json as a diagram and to .pptx as positioned shapes.

**Architecture:**
- **A pure layout engine** in a new `diagram.js`, shaped like `formula.js`: a UMD file loaded by show.html and required by a node test. It turns `{layout, items, style}` plus a box size into a font size and a list of pieces.
- **Screen drawing** goes from pieces to SVG in show.html.
- **.pptx saving** goes from the same pieces to pptxgenjs shapes.
- **The element type `'diagram'`** follows the chart plumbing everywhere.

**Tech Stack:** Plain JS in Electron 33, vendored pptxgenjs, node `assert` tests and CDP check scripts.

**Spec:** D:/365/docs/superpowers/specs/2026-12-23-show-diagrams-design.md (approved, including "Calls made after the builder check")

## Global Constraints

- No new dependencies. No Microsoft names in UI text.
- `diagram.js` must be added to `build.files` in package.json, or the installed app breaks.
- Data: `{type:'diagram', diagram:{layout, items:[{text, level}], style}}`.
  - layout ∈ `list|process|cycle|hierarchy|pyramid|venn`; style ∈ `accent|colourful|outline`.
  - At most 30 items, text at most 200 chars, level an integer 0–3.
- Text fit: word wrap, estimated char width 0.55 em, line height 1.2. Use the largest whole pt from 28 down to 8 that fits every box; below 8 pt, clip. The same pt goes on screen and in the .pptx (no `fit:'shrink'`).
- Reference box: `w*5.4*slideRatio()` by `h*5.4`, as charts use. Resizing re-runs the layout.
- Cycle and Venn are true circles on the shorter side. Process uses one row and wraps to a second past 6 items. List uses two columns past 8 items. Venn shows at most 4 circles, with further items listed as plain text below.
- Indent: 1 tab or 2 spaces = 1 level. The first line is level 0. A jump is clamped to parent+1. Levels above 3 become 3. The editor writes 2 spaces per level.
- Hierarchy: a tidy top-down tree with elbow connectors. Several roots sit side by side.
- Colours:
  - Accent = the deck accent hex (resolved from the theme, the same on screen and in the file).
  - Colourful = CHART_PALETTE by item index (by top-level branch in Hierarchy).
  - Outline = no fill, accent border, deck text colour.
  - Text on fills is white or near-black (#1f1f1f), whichever has the higher contrast.
- The .pptx gets one `left` line per file: "Diagrams were saved as shapes, not as SmartArt."
- Cancel on a fresh insert removes the diagram and leaves no undo step. OK is one undo step.
- Every diagram from a file goes through `cleanEl`. Item text is escaped when drawn.
- Existing checks keep passing: `tests/show-media-check.js`, `tests/pptx-import-check.js`, `node formula.test.js`.
- Branch `show-diagrams`. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Item text with `<`, `&`, quotes or a `</svg>`-like string must appear literally and never break the slide. Test "markup in item text" (Task 2).
2. Resizing to a very thin box (e.g. w 5%, h 60%) or a very flat one must give no NaN, negative sizes or thrown errors, and text clips at 8 pt. Test "degenerate boxes" (Task 1).
3. Switching layout back and forth keeps the levels exactly. Test "levels survive layout switch" (Task 2).
4. A rotated diagram saved to .pptx must place each piece rotated about the diagram centre, not the slide origin. Test "rotated diagram saves rotated pieces" (Task 3).
5. Pasting 500 lines into the editor must not freeze it: the preview caps at 30 and says so. Test "huge paste capped" (Task 2).

---

### Task 1: Layout engine (`diagram.js`)

**Files:**
- Create: `diagram.js` (UMD like formula.js; `root.Diagram` in the browser, `module.exports` in node)
- Create: `diagram.test.js` (node `assert`)
- Modify: `package.json` (add `diagram.js` to `build.files`; make the `test` script run both test files)

**Interfaces — Produces:**
- `parseItems(text:string) -> {items:[{text,level}], dropped:number}`. Applies the indent rules and the caps (30 items, 200 chars). Empty lines are ignored. `dropped` counts lines cut by the cap.
- `itemsToText(items) -> string`. Uses 2 spaces per level.
- `normDiagram(d:any) -> {layout, items, style}|null`. This is the sanitiser `cleanEl` will call: invalid layout/style → null, items capped/coerced, level clamped 0–3.
- `layoutDiagram(d, W:number, H:number, colors:{accent:string, text:string, palette:string[]}) -> {pt:number, pieces:Piece[]}`.
  - `Piece = {kind:'box'|'arrow'|'arc'|'line'|'band'|'circle'|'text', x,y,w,h (reference units), rot?:number, fill?:string|null, stroke?:string|null, alpha?:number, text?:string, color?:string, shape?:'roundRect'|'rightArrow'|'trapezoid'|'triangle'|'ellipse', points?:[[x,y],...]}`.
  - All colours are `#rrggbb` or null. Pure and deterministic.

- [ ] **Step 1: Write failing tests in `diagram.test.js`:**
  - "parse indent": `"A\n  B\n\tC\n      D\nE"` gives levels `[0,1,1,2,0]`. D's jump to 3 is clamped to parent+1 = 2.
  - "parse caps": 40 lines give 30 items with `dropped` 10. A 300-char line gives 200 chars.
  - "first line level 0": `"  A\n  B"` gives levels `[0,0]`.
  - "itemsToText round trip": `parseItems(itemsToText(x)).items` deep-equals x.
  - "normDiagram rejects": `{layout:'nope'}` gives null. 10,000 items give 30. `level:99` gives 3. `text:{}` gives `''`, or the item is dropped.
  - "piece counts" at W=960, H=540 with 4 items, for each layout:
    - list: 4 box;
    - process: 4 box + 3 arrow;
    - cycle: 4 box + 4 arc;
    - hierarchy (root + 3 children): 4 box + 3 line, each line with elbow `points`;
    - pyramid: 4 band, the top one with shape triangle;
    - venn: 4 circle with alpha 0.5.
  - "venn overflow": 6 items give 4 circles plus 2 text pieces below them.
  - "process wraps": 8 items give boxes on 2 distinct y rows.
  - "list columns": 10 items give boxes in 2 distinct x columns.
  - "circles stay round": cycle at W=960, H=300. All box centres lie on one circle with radius ≤ 150, and the venn circles have w === h.
  - "fit": one item of 150 chars in a small box gives pt < 28 and ≥ 8. A short item in a big box gives 28. All boxes share one pt.
  - "degenerate boxes": W=20, H=540 and W=960, H=10 give finite non-negative numbers everywhere and pt === 8. No throw.
  - "contrast": accent `#ffff00` gives box text `#1f1f1f`. `#003366` gives `#ffffff`.
  - "colourful": item i gets `palette[i % palette.length]`. In hierarchy, it goes by top-level branch.
  - "deterministic": two calls give deep-equal results.
  - "speed": 30 items × 6 layouts take under 100 ms in total.
- [ ] **Step 2: Run `node diagram.test.js`.** Expect FAIL (module missing).
- [ ] **Step 3: Implement `diagram.js` to the interfaces above.**
  - Text fit estimate: a line fits when `chars * 0.55 * pt ≤ boxWidth - padding`. Wrap words, then check `lines * 1.2 * pt ≤ boxHeight - padding`.
  - Hierarchy: leaves get evenly spaced x positions, parents are centred over their children, and rows are evenly spaced.
- [ ] **Step 4: Run `node diagram.test.js && node formula.test.js`.** Expect both to pass.
- [ ] **Step 5: Commit** "Show diagrams: layout engine".

### Task 2: Diagram element in Show (insert, draw, edit, sanitise)

**Files:**
- Modify: `show.html`
- Create: `tests/show-diagram-check.js` (CDP harness copied from `tests/pptx-import-check.js`)

**Interfaces:**
- Consumes: `Diagram.normDiagram`, `Diagram.layoutDiagram`, `Diagram.parseItems`, `Diagram.itemsToText` (show.html loads `diagram.js` with a `<script>` tag before its own script).
- Produces:
  - `insertDiagram(layout:string) -> Promise<void>`;
  - `editDiagram(id:string, fresh?:boolean) -> Promise<boolean>`;
  - `diagramColors() -> {accent, text, palette}`, which resolves the deck theme to hex;
  - `diagramSVG(e) -> string`, used by elHTML.
  - 'diagram' is handled everywhere `'chart'` is special-cased: elHTML, the text-edit guard (~267), double-click (~338), the format guard (~487), cleanEl/deckFromJson and print.

- [ ] **Step 1: Write failing checks:**
  - "insert each layout": Insert › Diagram › each layout gives one `diagram` element whose rendered SVG has the expected piece count (as in Task 1 at 4 sample items; for Hierarchy, the samples are a root plus 2 children).
  - "editor changes items and layout": open the editor, set the text to `"A\nB\nC\nD\nE"`, switch to process, press OK. The element has 5 items and layout process, and exactly one undo step restores the previous diagram exactly.
  - "cancel fresh insert": insert, then Cancel. No diagram, and the undo stack length is unchanged.
  - "levels survive layout switch": hierarchy items with levels `[0,1,1,2]` switched to list and back to hierarchy keep levels `[0,1,1,2]`.
  - "huge paste capped": typing 500 lines shows a notice that 470 lines will be dropped. OK stores 30. The preview updates in under 200 ms.
  - "OK disabled when empty": with empty text, the OK button is disabled.
  - "markup in item text": an item `<b>x</b> & "y" </svg>` renders literally as SVG text, and no extra element appears.
  - "4:3 drawing": in a 4:3 deck, the SVG viewBox aspect equals the box's pixel aspect (±1%).
  - "resize re-lays out": setting w from 60 to 30 changes the piece positions, and the circles stay round in cycle.
  - "duplicate and paste": both give an independent diagram (editing one leaves the other unchanged).
  - ".show.json round trip": the diagram is deep-equal after save and open.
  - "autosave reload": the diagram survives a reload.
  - "hostile .show.json": unknown layout → the element is dropped. 10,000 items → 30. level 99 → 3. Markup in text is escaped. The deck still opens.
  - "slideshow and print": the diagram SVG is present in the stage and in `#printAll`.
- [ ] **Step 2: Run, expect FAIL.** Start the dev app (`--open=show`), then run `DESK_TEST=1 node tests/show-diagram-check.js`.
- [ ] **Step 3: Implement.**
  - Draw text with SVG `<text>`/`<tspan>` lines from the same wrap the engine used (expose the wrap from diagram.js if needed, as `wrapText(text, pt, width) -> string[]`).
  - The editor follows `editChart`'s dialog pattern: a textarea, a layout picker, a style picker and a live preview.
  - Add Insert › Diagram next to Charts in both places where Charts/Shapes menus appear.
- [ ] **Step 4: Run `tests/show-diagram-check.js`, `tests/show-media-check.js`, `tests/pptx-import-check.js` and `node diagram.test.js`.** Expect all OK. Stop the dev app you started, by PID.
- [ ] **Step 5: Commit** "Show diagrams: insert, draw and edit".

### Task 3: Save diagrams to .pptx

**Files:**
- Modify: `show.html` (pptxBytes)
- Modify: `tests/show-diagram-check.js`

**Interfaces:**
- Consumes: `layoutDiagram`, `diagramColors`.
- Produces: diagram pieces mapped into pptxgenjs.
  - box → addText/addShape roundRect with text, at `fontSize: pt`, no `fit`.
  - arrow → rightArrow.
  - arc → a curved arrow shape if pptxgenjs has one, else a line with `endArrowType`.
  - line → line segments, one per elbow leg.
  - band → trapezoid or triangle.
  - circle → ellipse with `transparency: 50`.
  - text → text box.
  - Positions are converted from reference units into the element's box in inches. When `e.rot` is set, each piece centre is rotated about the element centre, and `e.rot` is added to the piece's own rot.
  - One `left` entry per file.

- [ ] **Step 1: Write failing checks:**
  - "pptx piece count": a slide with a 4-item process diagram saves with 7 diagram shapes in slide1.xml (4 with texts A–D). The texts' `sz` all equal the layout's pt × 100.
  - "smartart note once": two diagrams on two slides give exactly one "Diagrams were saved as shapes, not as SmartArt." in the save message.
  - "rotated diagram saves rotated pieces": a 2-item list diagram with rot 90, centred at slide (50%, 50%). Each saved box has `rot="5400000"`, and the box centres are mirrored about the element centre (the first box is above the centre before rotation and right of it after, ±1%).
  - "4:3 diagram pptx": in a 4:3 deck, all piece positions fall inside the element's box in inches.
  - "reopen gives shapes": after save, opening the .pptx gives shape/text elements with texts A–D and no diagram element (this is accepted behaviour).
  - "no repair markers": the saved XML has no NaN, no negative `cx`/`cy`, and every `a:srgbClr val` is 6 hex digits.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the piece-to-pptxgenjs mapping in pptxBytes.** Check which shape names the vendored pptxgenjs supports (search `vendor/pptxgen.bundle.js` for `rightArrow`, `trapezoid`, `curvedRightArrow`).
- [ ] **Step 4: Run all four check files plus both node tests.** Also run `tests/xlsx-charts-check.js` with `--open=grid` (show.html is unchanged there, but common.js is shared). Expect all OK. Stop the dev app.
- [ ] **Step 5: Commit** "Show diagrams: save to .pptx".
- [ ] **Step 6 (controller, after final review):** rebuild with `node vendor.js && npx electron-builder --win nsis`. Ask before closing a running Desk. Install, and confirm `diagram.js` is inside the installed app.asar.
