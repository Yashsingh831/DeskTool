# Show: better .pptx import — design

Approved in conversation on 2026-12-22 ("looks right, no problem files, go ahead").
This is part 1 of roadmap item 7. Diagrams (Insert › Diagram) come after it and
get their own design.

## Why

Decks other people send should open in Desk Show looking right. Today `openPptx`
reads only text, simple shapes, pictures, charts and clips that sit directly on
the slide. Real decks lose groups, tables, SmartArt, theme colours, fonts,
outlines, rotation, backgrounds and master logos, and 4:3 decks come in stretched.

There are no real problem files. Tests build representative .pptx files in code.

## Goals

1. **Theme colours.**
   - Resolve `a:schemeClr` through the slide's colour map (`p:clrMap` on the master,
     `p:clrMapOvr` on the slide or layout) and the theme part's `a:clrScheme`.
   - Apply `lumMod`/`lumOff`/`tint`/`shade`. Also read `a:sysClr` (its `lastClr`).
   - This works everywhere colours are read today: text runs, shape fills,
     backgrounds.
2. **Groups.**
   - Walk `p:grpSp` recursively.
   - Map each child's position through the group's `a:chOff`/`a:chExt` into
     slide coordinates.
   - Children become ordinary top-level elements. Show has no groups.
   - Charts and clips inside groups now open. They are no longer only named in
     the message.
3. **Tables.**
   - `p:graphicFrame` holding `a:tbl` becomes a Show table: a text element whose
     html is a `<table>`, as Insert › Table makes.
   - Keep cell text with the same run formatting text boxes get, and cell fill
     colours.
   - Merged cells come in as `colspan`/`rowspan`. Column widths come in as
     percentages.
4. **SmartArt.**
   - A `p:graphicFrame` holding a diagram (`dgm:relIds`) opens from its
     pre-drawn shapes: the `dsp:` drawing part found through the slide's
     `diagramDrawing` relationship.
   - Each `dsp:sp` becomes a shape or text element with its own text and colours,
     positioned inside the frame.
   - With no drawing part, the diagram is named in the message.
5. **Fonts, outlines, rotation.**
   - Fonts:
     - `a:latin typeface` sets the run's font when it is in Show's `FONTS` list.
     - Theme font references (`+mj-lt`, `+mn-lt`) resolve through the theme's
       font scheme.
     - Any other font gets a close fallback (see Calls below).
   - Outlines: `a:ln` with a solid fill gives the line colour, and `w` gives the
     width in pt.
   - Rotation: `a:xfrm rot` sets `rot` in degrees.
6. **Backgrounds and master pictures.**
   - Background lookup:
     - A slide background `p:bg` with `a:blipFill` becomes `bgImg`. A solid
       fill or a theme colour becomes `bg`. A gradient becomes a
       `linear-gradient` from its first and last stops.
     - With no slide background, the layout's background is used, then the
       master's.
   - Pictures on the layout and master (`p:pic` outside placeholders) are added
     to each slide behind its own content, unless the slide or layout says
     `showMasterSp="0"`.
7. **Slide size.**
   - Decks get `deck.size`: `'16:9'` (default) or `'4:3'`.
     - A .pptx whose `p:sldSz` is close to 4:3 (ratio within 2%) opens as 4:3.
     - Any other size opens as 16:9 with positions scaled as today.
   - Design › Slide size switches between the two.
   - Every view uses the deck's ratio: editor, thumbnails, slideshow, print/PDF.
   - .pptx save writes the matching size (`LAYOUT_4x3` or `LAYOUT_WIDE`), and
     .show.json keeps it.
   - Switching size keeps positions in percent, so content stretches. That is
     acceptable; PowerPoint asks "scale or maximize". We don't.
8. **One message.** Whatever is still left out is added to the existing `skipped`
   list, so the user sees one message.

## Non-goals

- Gradients beyond first and last stop, pattern fills, shadows, glow, 3D.
- Picture cropping (`a:srcRect`): the whole picture is shown, and noted in the
  message once.
- Custom geometry shapes (`a:custGeom`): they come in as a rectangle with their
  text.
- Placeholder text styles inherited from the master's `p:txStyles` beyond what is
  already read.
- Animations from the file. Embedded OLE objects. Ink.
- Real groups in Show.
- Editable SmartArt (that's the diagrams project).

## Anti-goals

- A .pptx that opened before now fails to open, or loses content it used to show.
- Opening becomes noticeably slow. A 50-slide deck should still open in a few
  seconds.
- Security regressions: every produced element still goes through `cleanEl`, and
  colours are still hex only.

## Constraints

- No new dependencies. Use JSZip and DOMParser, as `openPptx` does now.
- Imported files are untrusted. Keep the existing limits:
  - relationship targets resolve inside the package;
  - the size caps stay;
  - recursion depth for nested groups is capped (20).
- No Microsoft names in UI text.

## Approaches considered

1. **Chosen: extend `openPptx` in place.** Add helpers for theme/colour
   resolution, group transforms, tables and SmartArt drawing, all feeding the
   existing element model.
   - It keeps one open path, and the current checks keep guarding it.
2. **Convert through LibreOffice headless.** Rejected:
   - it needs a large external install;
   - it is slow;
   - it still gives us a .pptx we'd have to read.
3. **Render the slide as an image with the original as fallback.** Rejected: it
   isn't editable, and it defeats the purpose.

## Calls made (controller's)

- **Fonts outside `FONTS`:** map to the nearest family Show has. Serif → Georgia,
  monospace → Consolas, otherwise Calibri. Show keeps its fixed list for safety
  (`cleanEl`).
- **Table cell borders:** use one thin default border, not per-edge styles.
- **Master pictures:** each one becomes a normal element on every slide, which the
  user can delete. There is no master editing in Show.
- **Opening as 4:3:** when a 4:3 file opens, Show switches to 4:3 and uses the
  file's own colours. It doesn't apply a Show theme.

## Calls made after the builder check (controller's)

- **Decks with no `size` are 16:9.** There is no migration or version step.
  An older Desk build would show a 4:3 deck stretched, which is acceptable
  because the app is updated with the code.
- **Text size is unchanged by slide size.** Font sizes are relative to slide
  width (`cqw`), so a 4:3 slide keeps the same text size and only box heights
  change. No text-scaling step.
- **Imported decks keep `theme: 'office'`, as today.**
  - The file's colours are written onto each element or run.
  - Each slide's `bg` comes from the file.
  - A text element whose runs have no colour gets `fg` set to `tx1`, resolved
    through the colour map, so dark-background decks stay readable.
  - A missing theme part means Show's default scheme. The open continues.
- **Background order:** the slide's own `p:bg`, otherwise the layout's, otherwise
  the master's. `showMasterSp` affects pictures only, never backgrounds.
- **Picture order:** master pictures, then layout pictures, then the slide's own
  content.
  - Only `p:pic` elements that are not placeholders are copied.
  - `showMasterSp="0"` on the slide hides both master and layout pictures.
  - `showMasterSp="0"` on the layout hides the master's pictures.
  - No de-duplication.
- **SmartArt drawing positions are relative to the diagram frame.** Read them
  with the same shape reader as slide shapes (colours through the same
  resolver), offset into the frame. The drawing part goes through the same
  part-size and relationship checks as any other part.
- **Group rotation and flips:**
  - A group's `rot` is added to each child's `rot`. Children positions map
    through `chOff`/`chExt` without rotating the layout.
  - Flips (`flipH`/`flipV`) on groups or shapes are not reproduced. They are
    named once in the message.
- **Table html is sanitised.** It goes through the same `cleanHtml` as all
  text html. If `cleanHtml` strips `colspan`/`rowspan`, extend it to allow them
  as positive integers only (capped at 50). That is the only sanitiser change,
  and it needs its own check.

## Checks

Extend `tests/show-media-check.js`, or add `tests/pptx-import-check.js` if that
reads better. Build .pptx files in the test with JSZip, covering:

- theme colours with `lumMod`/`lumOff` on text, fill and background;
- a group, and a nested group with a chart inside;
- a table with a merged cell and a filled cell;
- SmartArt with a drawing part, and SmartArt without one (named in the message);
- `a:latin` theme font references;
- outline and rotation;
- slide, layout and master background pictures, plus a master logo
  (`showMasterSp="0"` respected);
- a 4:3 deck opening as 4:3 and saving 4:3;
- a style-injection colour through `schemeClr` mapped to a crafted theme value,
  still neutralised;
- every earlier `openPptx` check still passing.
