# Show: Insert › Diagram — design

Approved in conversation on 2026-12-23 ("looks right, go with the editable diagram").
This is part 2 of roadmap item 7. Part 1, better .pptx import, is merged.

## Why

Process, cycle and org-chart slides should be quick to make. You type the items
and Show lays out the boxes, instead of you drawing and aligning them by hand.
The diagram also stays editable: change the words, add a step, or switch the
layout, and it rearranges.

## What the user sees

- **Insert › Diagram** (Illustrations group, next to Shapes and Charts) opens
  a menu of six layouts:
  - **List:** stacked boxes, one per item.
  - **Process:** boxes left to right with arrows between them.
  - **Cycle:** boxes on a ring with arrows going clockwise.
  - **Hierarchy:** an org chart, top down, with connector lines from each
    parent to its children.
  - **Pyramid:** stacked bands, narrow at the top and wide at the bottom.
  - **Venn:** overlapping translucent circles, with labels.
- Picking a layout inserts a diagram with sample items ("Step 1", "Step 2",
  "Step 3"; for Hierarchy, a root with two children) and opens the editor.
- **Diagram editor** (a dialog, like the chart editor):
  - The items are a text area, one item per line. Leading spaces or tabs
    indent a line. In Hierarchy, an indented line is a child of the nearest
    less-indented line above it. Other layouts ignore indent.
  - A layout picker lets you switch between the six layouts. The items stay
    the same.
  - A colour choice: "Accent" (the deck theme's accent), "Colourful" (cycles
    the chart palette), or "Outline" (no fill, accent border).
  - A live preview updates as you type.
  - OK applies the change as one undo step. Cancel changes nothing.
- On the slide, a diagram is **one object**: you move, resize, rotate, delete,
  duplicate, copy and paste it like any other object. Double-click opens the
  editor.
- Text inside the boxes shrinks to fit. Every box in one diagram uses the same
  size, the largest that fits the longest item.
- Diagrams draw correctly in the editor, thumbnails, slideshow, sorter and
  print/PDF, on 4:3 and 16:9 slides.

## Saving

- **.show.json and autosave:** the element is stored as
  `{type:'diagram', diagram:{layout, items:[{text, level}], style}}` and keeps
  its diagram form, so reopening it brings back an editable diagram.
- **.pptx:**
  - Each box, arrow, band, circle and connector is written as an ordinary
    shape. Its text and colours are placed where Show draws them within the
    element's box.
  - The save message gets one line, once per file: "Diagrams were saved as
    shapes, not as SmartArt."
  - Reopening such a .pptx in Desk gives back loose shapes. This is accepted
    and stated.

## Rules

- At most 30 items per diagram, and item text at most 200 characters. Extra
  lines are dropped when you press OK, and the editor says so.
- At most 4 indent levels. Deeper lines are treated as level 4.
- Empty lines are ignored. A diagram with no items cannot be saved from the
  editor: OK stays disabled until there is at least one item.
- Every value from a file goes through the existing sanitiser (`cleanEl`):
  - layout and style must come from their fixed lists;
  - items are plain text (escaped when drawn) with integer levels 0–3;
  - anything invalid is dropped, never shown.
- Drawing is pure: the same diagram data and box size always give the same
  picture.

## Non-goals

- Real SmartArt in .pptx, and SmartArt-style text panes or per-shape restyling.
- Editing one box's colour or font apart from the others.
- Pictures inside diagram boxes.
- More than six layouts.
- Turning a .pptx SmartArt, or loose shapes, back into an editable diagram.

## Anti-goals

- Existing Show behaviour changes for decks without diagrams.
- A diagram file that freezes or breaks the slide (huge item counts, deep
  indents, hostile text).
- A .pptx that PowerPoint has to repair.

## Approaches considered

1. **Chosen: a diagram element, drawn as SVG, as charts are.**
   - It is one object with its own data, drawn by a pure function from that
     data and its size.
   - It reuses the chart plumbing: element type, double-click editor, undo,
     `cleanEl`, print, and .pptx save to native objects.
2. **A one-time insert of loose shapes.** Rejected by the user: it is not
   editable afterwards.
3. **Add real groups to Show and insert a group.** Rejected:
   - it is a much larger change, touching selection, resize and undo across
     every object type;
   - it still doesn't re-lay out when the items change.

## Constraints

- No new dependencies.
- Use the existing chart palette (`CHART_PALETTE`) and the theme's accent.
- The layout function returns a list of drawable pieces (box, arrow, line,
  ellipse, band) in the element's own coordinates. The screen SVG and the
  .pptx writer both draw from that one list, so screen and file match.
- No Microsoft names in UI text.

## Calls made after the builder check (controller's)

- **Text fit:**
  - Text wraps on word boundaries. Size is estimated, not measured: a fixed
    average character width of 0.55 em and a line height of 1.2.
  - The size is the largest whole point size from 28 down to 8 at which every
    box's text fits its box. Below 8 pt, text is clipped.
  - That one pt size is part of the layout result. The screen and the .pptx
    both use it explicitly, and fit:'shrink' is not used.
  - The estimate keeps the layout pure (no DOM/font measurement). Screen and
    file get the same size; the wrap points may differ slightly.
- **Resize re-runs the layout** in the new box (in reference units of
  w*5.4*slideRatio() by h*5.4, as charts use).
  - Cycle and Venn stay true circles, centred and sized to the shorter side.
  - Process puts boxes in one row and shrinks them. Past 6 items it wraps to
    a second row, with arrows following the reading order.
  - List stacks the items, and uses two columns past 8 items.
- **Rotation:** the whole diagram rotates on screen, like any element. In
  .pptx each piece is written with the element's rotation added to its own,
  and its centre is rotated about the element's centre.
- **Indent:**
  - One tab or 2 spaces is one level.
  - The first line is always level 0. A jump of more than one level is
    clamped to parent level + 1.
  - Levels deeper than 3 become 3.
  - Several level-0 lines make several side-by-side trees.
  - The editor writes indentation back as 2 spaces per level.
- **Hierarchy layout:** a top-down tidy tree. Leaves are spaced evenly across
  the width, and each parent is centred over its children. Rows are spaced
  evenly down the height. Connectors are elbow lines (down, across, down).
- **Cancel after a fresh insert** removes the new diagram, and no undo step
  is left.
- **Pieces in .pptx:**
  - Boxes are rounded rectangles with their text in them.
  - Process arrows are right-arrow shapes between boxes.
  - Cycle arrows are short arc arrows, written as curved-right-arrow shapes
    or, if pptxgenjs lacks one, as lines with an arrowhead.
  - Hierarchy connectors are lines with no arrowheads.
  - Pyramid bands are trapezoids; the top one is a triangle.
  - Venn circles are ellipses with 50% transparency.
  - "Right number of shapes" in the checks means the number of pieces.
  - The SmartArt note is deduped: one entry per file in the existing `left`
    list.
- **Colours:**
  - Accent uses the deck's accent hex. On screen the hex is resolved from
    the theme, so screen and file match.
  - Colourful uses CHART_PALETTE by item index (by top-level branch in
    Hierarchy).
  - Outline has no fill, an accent border, and text in the deck's text colour.
  - Text on a filled box is white or near-black, whichever has higher
    contrast against the fill.
- **Levels in other layouts:** List, Process, Cycle, Pyramid and Venn use one
  piece per item, whatever the level. Levels are kept in the data, so
  switching back to Hierarchy restores the tree.
  - Venn shows at most 4 circles. Further items are listed below the
    circles as plain text.
  - Pyramid has no text floor beyond the global 8 pt.
- **Integration:**
  - Add 'diagram' wherever 'chart' is special-cased: elHTML, the text-edit
    guard, double-click, the format-text guard, cleanEl/deckFromJson,
    pptxBytes and print.
  - Ids come from uid().
  - The builder greps every `'chart'` occurrence and mirrors it.

## Checks

A new `tests/show-diagram-check.js`, using the same CDP harness style:

- insert each layout; the element exists and draws its pieces;
- the editor changes items and layout; undo restores them exactly;
- Hierarchy indent builds the right parent/child connectors;
- fit-to-box text sizing;
- 4:3 drawing;
- .show.json round trip keeps the diagram;
- autosave/reload;
- .pptx save writes the right number of shapes with their texts, plus the
  single message line;
- hostile .show.json (unknown layout, 10,000 items, level 99, markup in
  text) opens safely, capped and escaped;
- 30-item diagrams of every layout render in under 100 ms;
- existing `show-media-check.js` and `pptx-import-check.js` still pass.
