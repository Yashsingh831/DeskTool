# Show: charts, video and audio — design

Approved in conversation on 2026-12-22 ("looks right, go ahead").

## Why

Desk Show should be good enough for real presentations: the ones the user builds,
and the .pptx files other people send. Today a slide can hold only text, shapes,
tables and pictures. Opening a .pptx silently drops its charts, video and audio.

## Goals

- **Insert › Chart.** Pick a type, then enter the numbers in a small table:
  categories down the side, one column per series. Double-click a chart to edit
  its type, title and numbers again. It is moved, sized, deleted, copied and
  undone like any other object.
- **Insert › Video and Insert › Audio** take a file from the computer.
  - Video shows its first frame on the slide.
  - Audio shows a speaker icon.
- **In the slideshow:**
  - Clicking a video or audio item plays or pauses it. That click does not
    advance the slide.
  - Each item has an "Play automatically when the slide appears" setting.
  - Media stops when the slide changes or the show ends.
- **Storage.** Video and audio bytes live outside the deck, so autosave and
  undo stay small and keep working.
- **Saving:**
  - .pptx: charts are real, editable charts. Video and audio are embedded and
    play in PowerPoint.
  - PDF: shows the chart, and the video's first frame.
  - .show.json: carries the media inside the file, so it opens on another
    computer.
- **Opening .pptx:**
  - Charts are rebuilt from the numbers cached in the file.
  - Video and audio are read in.
  - Anything that can't be read gives **one** message listing what was left
    out. Nothing disappears silently.

## Non-goals

Trimming clips, fade in and out, and bookmarks. Linking a chart to a Grid
workbook. 3D, radar, stock, combo and other chart kinds beyond the list below.
Per-point colours and data labels. Online video. Recording.

## Anti-goals

- A deck with video that stops autosaving, or makes undo slow.
- A saved .pptx that PowerPoint has to repair.
- A .pptx whose charts or media vanish on open without a word.
- An ordinary deck (no charts, no media) that opens, saves or shows differently
  than before.

## Constraints

- No new dependencies. pptxgenjs (vendored) already has `addChart` and
  `addMedia`. JSZip is vendored. Electron's Chromium plays mp4/H.264, webm,
  mp3, m4a/AAC, wav and ogg.
- No Microsoft names in the UI.
- Imported files are untrusted input: parse defensively. Never run embedded
  content. Media only ever goes into `<video>` and `<audio>` elements from blob
  or data URLs.

## Approaches considered

1. **Media stored inline in the deck (as pictures are today).** Rejected.
   - The deck autosaves to localStorage (about 5 MB), which one clip overflows.
   - Every undo snapshot stringifies the whole deck.
2. **Link to the file's path on disk.** Rejected.
   - It breaks when the file moves.
   - The page has no file paths in its sandbox.
   - .pptx export would need the bytes anyway.
3. **Chosen: media bytes in IndexedDB, keyed by id; the deck holds only the id.**
   - Autosave and undo stay small.
   - Export and .show.json read the bytes back from IndexedDB.

Charts:

1. **Draw with a new library.** Rejected: it adds a dependency.
2. **Chosen: reuse Grid's chart drawing.** Move Grid's SVG chart drawing
   (`chartSVG`, `niceScale`, `PALETTE` in grid.html) to common.js as a function
   that takes the data, `{type, title, cats, series:[{name, vals}]}`, and is not
   tied to the Grid sheet. Grid then calls it with its own `chartData` result,
   unchanged in look.

## Design

### Data model (new element types in `deck.slides[].els`)

- `{type:'chart', chart:{type, title, cats:[str], series:[{name, vals:[num]}]}, x,y,w,h}`
  - `type` is one of Grid's set: `col`, `stacked`, `bar`, `line`, `area`,
    `scatter`, `pie`, `doughnut`.
- `{type:'video'|'audio', media:<id>, mime, name, poster?:<dataURL>, autoplay?:bool, x,y,w,h}`
  - `poster` is the video's first frame, captured once at insert or open time
    with a canvas. It is used for the slide view, thumbnails, PDF and the .pptx
    cover image.

### Media store

- IndexedDB database `desk.show.media`, object store `media`: id → Blob.
- Slide view and slideshow use object URLs made from those blobs.
- **Pruning:** at startup only, delete blobs whose id no deck element
  references. The undo stacks are empty at startup, so nothing undoable can
  point at a pruned blob.
- If a referenced blob is missing (storage cleared), the item shows a
  "Media missing" box, not an error.
- **Size cap:** refuse any single file over 200 MB, with a message. This keeps
  .pptx and .show.json export, which hold the bytes in memory as base64, from
  exhausting memory.

### Editing

- **Insert › Chart:** a menu of the 8 types opens the chart data dialog,
  pre-filled with a 4×3 sample table (Category 1–4, Series 1–3), which the user
  edits.
  - Rows and series can be added and removed.
  - Non-numbers count as 0. This matches Grid.
  - Double-clicking a chart reopens the dialog.
- **Insert › Video / Audio:**
  - The file picker offers `video/*` or `audio/*`.
  - A file the player can't load gives a message, and nothing is inserted.
  - Video is placed at its own aspect ratio. Audio is a small speaker icon box.
- Format › "Play automatically" toggle for a selected video or audio item.

### Slideshow

- Video renders as `<video>` with the poster. Audio renders as the icon.
- A click on a media item toggles play and pause and stops propagation, so the
  slide does not advance.
- Autoplay items start when their slide is shown.
- Leaving the slide or ending the show pauses all media.

### Save

- **.pptx:**
  - `addChart` with the matching chart type: `bar` with `barDir` col or bar,
    stacked grouping for `stacked`, then `line`, `area`, `scatter`, `pie`,
    `doughnut`. Use the chart's title and the theme palette.
  - `addMedia` with the bytes as a base64 data string and `cover` set to the
    poster (for audio, the icon).
  - Autoplay does not need to be written to the .pptx (the builder may add it
    if pptxgenjs supports it).
- **PDF:** the chart SVG, and the poster image or the audio icon.
- **.show.json:** each media element gets a `data` field holding a data URL.
  Opening a .show.json puts the bytes into IndexedDB under new ids and removes
  the `data` field. Opening still validates `src`, `data` and mime by prefix
  (`data:video/`, `data:audio/`), as it does for pictures today.

### Open .pptx

- **Charts:**
  - `p:graphicFrame` whose `a:graphicData` holds `c:chart r:id` → chart part →
    the first plot element.
  - Plot elements map as follows: `barChart` gives `col`, `bar` or `stacked`
    (from `barDir` and `grouping`), and `lineChart`, `areaChart`,
    `scatterChart`, `pieChart` and `doughnutChart` map to their own types.
  - Categories come from `c:cat` (or `c:xVal`) `strCache`/`numCache`. Values
    come from `c:val`/`c:yVal` `numCache`. Series names come from `c:tx`.
    Position comes from the graphicFrame's `p:xfrm`.
  - Any other plot type (3D, radar and so on) goes on the message list, with
    the chart's cached numbers ignored.
- **Media:**
  - `p:pic` with `a:videoFile` or `a:audioFile` in `nvPr`. The bytes come from
    the `p14:media r:embed` relationship target, or from the
    `a:videoFile r:link` target when that is inside the package.
  - An external link (outside the package) or a missing part goes on the
    message list.
  - The `a:blip` image becomes the poster.
- Pictures, text and shapes keep their current behaviour. Media `p:pic`
  elements must no longer be read as plain pictures, or each clip would appear
  twice.

## Calls made after the builder check (controller's, not the user's)

- **Posters stay in the deck and stay small.** They are JPEG, at most 480 px wide,
  quality 0.7 (about 30 KB each), so autosave keeps its headroom.
- **Show holds one deck at a time** (one autosave key), so startup pruning against
  that deck is safe.
  - Copy, paste and Duplicate slide reuse the same media id. Blobs are never
    edited, so sharing one is fine.
  - The object clipboard lives in memory only, so it can't outlive a restart.
- **The 200 MB cap is per clip, and it applies on open too.**
  - A .pptx media part larger than that, by its uncompressed size in the zip,
    is skipped and listed in the message.
  - A clip that can't be played (for example wmv) is still opened. It keeps the
    file's own picture as its poster.
  - Clicking such a clip in the slideshow shows "This format can't be played"
    on the slide.
- **Charts with nothing usable cached** open as an empty chart and are listed in
  the message.
  - For combo charts, the first plot is kept and the extra plots are listed in
    the message.
- **Slideshow controls:**
  - Video shows the player's own controls (play, seek, volume) when the pointer
    is over it.
  - Audio is the icon: clicking it toggles play and pause.
  - Neither click advances the slide.

## Left to the builder

Dialog layout. Icon drawings. Exact pptxgenjs option names. How Grid's chart
code is shared with Show: common.js is loaded by both pages, or a new
`charts.js` if that fits better.

## Checks (tests)

A CDP check script, `tests/show-media-check.js`, driving a running Show window
in the style of the existing checks. It covers:

- insert chart, edit its numbers, undo;
- insert video and audio from a small generated file;
- a deck with media autosaves, and reload keeps it;
- a slideshow click plays without advancing;
- .pptx round trip: chart type, cats and values, and media bytes;
- a .pptx with a radar chart and an external video link gives one message;
- .show.json round trip;
- an ordinary deck saves to .pptx unchanged, as a no-regression check.

Grid's `tests/xlsx-charts-check.js` must still pass after the chart code moves.
