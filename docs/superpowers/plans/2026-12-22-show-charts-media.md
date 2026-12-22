# Show charts, video and audio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Desk Show gets editable charts, video and audio on slides. They play in the slideshow and survive .pptx, PDF and .show.json saves and .pptx opens.

**Architecture:**
- Grid's SVG chart drawing moves to common.js as `drawChart(chart, W, H)`, shared by Grid and Show.
- Media bytes live in IndexedDB (`desk.show.media`). The deck holds only an id and a small JPEG poster.
- .pptx save uses pptxgenjs `addChart`/`addMedia`.
- .pptx open reads chart caches and `p14:media` parts with the existing JSZip/DOMParser path, and collects anything it can't read into one message.

**Tech Stack:** Plain HTML/JS in Electron 33. Vendored pptxgenjs, JSZip. CDP check scripts in `tests/`.

**Spec:** D:/365/docs/superpowers/specs/2026-12-22-show-charts-media-design.md (approved)

## Global Constraints

- No new dependencies. No Microsoft names in UI text.
- Chart types: `col`, `stacked`, `bar`, `line`, `area`, `scatter`, `pie`, `doughnut`. Non-numbers count as 0.
- Chart element: `{type:'chart', chart:{type, title, cats:[str], series:[{name, vals:[num]}]}, x,y,w,h}`.
- Media element: `{type:'video'|'audio', media:<id>, mime, name, poster?:<dataURL>, autoplay?:bool, x,y,w,h}`.
- IndexedDB database `desk.show.media`, object store `media`: id → Blob. Startup-only pruning of ids no deck element references.
- Single clip cap 200 MB, on insert and on open (by uncompressed size). Message on refusal.
- Posters: JPEG, at most 480 px wide, quality 0.7.
- Slideshow:
  - A click on media never advances the slide.
  - Video shows native controls on hover.
  - Audio is an icon that toggles play/pause.
  - Unplayable clips show "This format can't be played".
  - Media pauses when the slide changes or the show ends.
- .pptx open: one message listing everything left out. A media `p:pic` must not also become a picture.
- Untrusted input: media only ever goes into `<video>`/`<audio>` from blob or data URLs. .show.json data is validated by prefix (`data:video/`, `data:audio/`, `data:image/jpeg`).
- Existing checks keep passing: `tests/xlsx-charts-check.js` (Grid), `node formula.test.js`.
- Branch `show-charts-media`; commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A deck holding a video autosaves (localStorage write succeeds, no "Too large" text) and the video still plays after reload. Pinned by check "media autosave and reload" (Task 2).
2. Undo of a deleted video, and Duplicate slide of a video, still play: the shared blob is not lost. Pinned by "undo and duplicate media" (Task 2).
3. A .pptx clip with its poster picture opens as one video, not a video plus a picture. Pinned by "no duplicate picture" (Task 3).
4. An ordinary deck (no charts, no media) saves to .pptx with the same slide XML as before. Pinned by "plain deck unchanged" (Task 3).
5. Grid charts render identically after the move to common.js. Pinned by "grid chart unchanged" (Task 1).

---

### Task 1: Charts in Show (shared chart drawing, insert, edit, show, PDF)

**Files:**
- Modify: `common.js` (add `drawChart`, `niceScale`, `CHART_PALETTE`)
- Modify: `grid.html` (remove its own `chartSVG`/`niceScale`/`PALETTE`; call `drawChart({...ch, ...chartData(ch)}, W, H)` at both call sites. Keep `chartData` in Grid. Map its `series[].vals` as-is.)
- Modify: `show.html`
- Create: `tests/show-media-check.js` (CDP, same harness as `tests/xlsx-charts-check.js`: DESK_TEST guard, `ev`, `eq`, `check`; drives `--open=show`)

**Interfaces:**
- Produces:
  - `drawChart(chart:{type,title,cats,series:[{name,vals}]}, W:number, H:number) -> string` (SVG markup) in common.js.
  - In show.html:
    - `insertChart(type:string) -> Promise<el>`: opens the data dialog pre-filled with Category 1–4 × Series 1–3, then adds the element.
    - `editChart(id:string) -> Promise<void>`: the same dialog, also triggered by double-clicking a chart.
  - `elHTML` renders charts with `drawChart` in every mode (edit, thumb, show, print).

- [ ] **Step 1: Write failing checks in `tests/show-media-check.js`:**
  - "grid chart unchanged": the SVG string Grid renders for a fixed chart is byte-equal before and after. Capture the expected string from the current `chartSVG` first and hard-code it in the check.
  - "insert chart":
    - Call `insertChart('col')` with the dialog answered programmatically, so the dialog must be drivable by the test (for example through `ask`'s form or a test hook).
    - Assert `el.chart` is `{type:'col', title:'', cats:['Category 1','Category 2','Category 3','Category 4'], series.length:3}`.
    - Assert the slide DOM contains an `<svg>`.
  - "edit chart numbers": `editChart` with `vals` `[1,'x',3,4]` stores `[1,0,3,4]`.
  - "chart undo": Ctrl+Z removes the inserted chart.
  - "chart in show and PDF markup": `slideHTML(s,'show')` and the `#printAll` content contain the chart SVG.
  - "chart in .show.json": a save then open round trip keeps the chart's data. Opening validates `chart.type` against the 8 types, and anything else falls back to `col`.
- [ ] **Step 2: Run, expect FAIL.**
  - Start the dev app: `DESK_TEST=1 ./node_modules/electron/dist/electron.exe . --open=show --remote-debugging-port=9223 --user-data-dir=<scratch>`, in the background.
  - Run `DESK_TEST=1 node tests/show-media-check.js`.
- [ ] **Step 3: Implement.**
  - Move the drawing code to common.js.
  - Add the Insert › Charts group (menu of the 8 types) and the chart data dialog. The dialog has a title, the 8-type picker, and an editable table: add or remove a row, add or remove a series.
  - Add chart rendering in `elHTML`, and double-click to edit.
  - Copy, paste, duplicate, move, resize and delete work through the existing element paths.
- [ ] **Step 4: Run Show checks, plus `DESK_TEST=1 node tests/xlsx-charts-check.js` against a `--open=grid` dev app.** Expect all OK. Stop the dev apps you started, by PID.
- [ ] **Step 5: Commit** "Show: charts on slides".

### Task 2: Video and audio (media store, insert, slideshow, .show.json)

**Files:**
- Modify: `show.html`
- Modify: `tests/show-media-check.js`

**Interfaces:**
- Consumes: Task 1's check harness.
- Produces (show.html):
  - `mediaPut(blob:Blob) -> Promise<string id>`
  - `mediaGet(id:string) -> Promise<Blob|null>`
  - `mediaPrune(keep:Set<string>) -> Promise<void>` (startup only)
  - `posterOf(blob:Blob) -> Promise<string|null>`: a JPEG data URL of at most 480 px wide, quality 0.7, or null if the video can't be decoded.
  - `insertMedia(kind:'video'|'audio', file:{name:string, blob:Blob}) -> Promise<el|null>`: refuses over 200 MB, or when a test load fails, with a message, and returns null.
  - Media URLs: an object URL cache keyed by id, created lazily by `elHTML`'s render path.

- [ ] **Step 1: Write failing checks.** Make small media in the page: a 1-second webm from canvas + MediaRecorder, and a wav built from bytes.
  - "insert video": the element has `media`, a `mime` starting with `video/`, and a `poster` starting with `data:image/jpeg`. The slide shows the poster.
  - "insert audio": the element shows the speaker icon.
  - "too large refused": a Blob reporting a size over 200 MB is refused with one message, and nothing is inserted. Use a sparse `new Blob` of that size, or stub `size`.
  - "media autosave and reload":
    - After the 500 ms persist, `localStorage['desk.show']` has no `data:video` and is under 200 KB, and `$('saved')` says "Saved on this computer".
    - After a reload of the page, `mediaGet(id)` returns a Blob of the same size.
  - "undo and duplicate media":
    - Delete the video, press Ctrl+Z, and the blob is still there and the element renders.
    - Duplicate slide gives the same `media` id.
    - After a reload, prune keeps the id.
  - "slideshow click plays":
    - `startShow(0)`, then a real CDP mouse click on the video. The video's `paused` is false, and `showIdx` is unchanged.
    - Clicking the audio icon toggles it.
    - `endShow()` leaves every media element paused.
  - "autoplay": an element with `autoplay:true` is playing after `renderShow`.
  - "unplayable": an element whose blob is junk shows "This format can't be played" when clicked in the show.
  - "media missing": an element whose id is absent from the store shows "Media missing", and nothing throws.
  - "media in .show.json":
    - Save then open gives a new id, the same bytes, and no `data` field left on the element.
    - A `data` field with a `data:text/html` prefix is dropped.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
  - The IndexedDB store, and prune at startup against the current deck's ids.
  - Insert › Media group with Video and Audio (the `pickFile` accept values are `video/*` and `audio/*`). Video is placed at its own aspect ratio.
  - Format: a "Play automatically" toggle for a selected media item.
  - Slideshow behaviour per the Global Constraints.
  - PDF uses the poster, or the audio icon.
  - .show.json save and open with `data` URLs.
- [ ] **Step 4: Run all Show checks.** Expect all OK. Stop the dev app.
- [ ] **Step 5: Commit** "Show: video and audio on slides".

### Task 3: .pptx save and open for charts and media

**Files:**
- Modify: `show.html`
- Modify: `tests/show-media-check.js`

**Interfaces:**
- Consumes:
  - Task 1's chart element and `drawChart`.
  - Task 2's `mediaGet`, `mediaPut`, `posterOf`, and the media element.
- Produces (show.html):
  - `pptxBytes() -> Promise<Uint8Array>`: builds the .pptx without downloading it. `savePptx` calls it, then downloads.
  - `openPptx(buffer, name)` returns the deck with an extra `skipped:string[]`. `openDeck` shows one message ("Some parts of this file could not be opened:" plus the list) when it is non-empty, then deletes it from the deck.

- [ ] **Step 1: Write failing checks.** Read zips with JSZip in the page.
  - "pptx chart xml": a deck with a `stacked` chart saves a `ppt/charts/chart*.xml` with `c:barChart`, `barDir col`, `grouping stacked`, and the category and value caches matching the data.
  - "pptx media":
    - The saved zip has the video bytes under `ppt/media/`, and the slide XML has `p14:media` or `a:videoFile`.
    - Audio likewise, with `a:audioFile`.
  - "pptx round trip": each of the 8 chart types survives save then `openPptx`: type, cats, series names and vals. Video and audio come back with the same byte size and a poster.
  - "no duplicate picture": an opened clip gives exactly one element (the video), not an extra `image`.
  - "skipped message": build a .pptx in the test containing:
    - a `c:radarChart`;
    - a chart with an empty cache;
    - a combo chart (bar + line);
    - a video with an external `r:link` only;
    - a media part over 200 MB uncompressed (fake the size check through JSZip's `_data.uncompressedSize`, or a test-only cap override).

    Opening it gives exactly one dialog naming each problem. The radar chart is left out. The empty chart opens empty. The combo chart keeps the bar.
  - "unplayable on open": a `.wmv` media part opens as a video element whose poster is the file's `a:blip` image.
  - "plain deck unchanged": the slide XML of an ordinary 2-slide deck (text, a shape, a picture) is identical to the XML saved by the base commit. Record the expected strings from the base commit's `pptxBytes`-equivalent output before changing `savePptx`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
  - `addChart` with the type mapping from the spec, the chart title, and the theme palette.
  - `addMedia` with base64 data and the poster as `cover`. For audio, use the icon as `cover`.
  - The open paths:
    - charts: `p:graphicFrame`, then `c:chart r:id`, then the chart part and its caches;
    - media: `p:pic` with `a:videoFile`/`a:audioFile` and `p14:media r:embed`.
  - The `skipped` list.
- [ ] **Step 4: Run all Show checks and `tests/xlsx-charts-check.js`.** Expect all OK. Stop the dev apps.
- [ ] **Step 5: Commit** "Show: charts, video and audio in .pptx".
- [ ] **Step 6 (controller, after final review):** rebuild the installer, ask before closing a running Desk, then install and confirm.
