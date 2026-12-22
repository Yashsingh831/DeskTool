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
