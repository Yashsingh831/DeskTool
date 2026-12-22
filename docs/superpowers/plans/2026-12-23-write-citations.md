# Write Citations & Bibliography Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Desk Write gets Word's References › Citations & Bibliography: per-document sources, live citations, a self-updating bibliography in 12 styles, saved to and opened from .docx as real Word citations.

**Architecture:** `citations.js` is a new pure UMD module (like `merge.js`): source types, cleaning, tags, and formatting of citations and bibliography entries as text segments. `write.html` gets the ribbon group, dialogs, citation and bibliography elements, refresh, autosave, and the .docx write (zip post-processing, like `sharedHeaders`) and read (pre-mammoth pass, like the MERGEFIELD unwrap in `docxRevisions`).

**Tech Stack:** Plain JS, Electron 33, vendored docx / jszip / mammoth. Tests: node `assert` (`citations.test.js`) and a CDP check (`tests/write-cite-check.js`).

**Spec:** D:/365/docs/superpowers/specs/2026-12-23-write-citations-design.md (approved, including "Calls made after the builder check")

## Global Constraints

- No new dependencies. No Microsoft names in UI text ("Word" may appear only in code comments and tests).
- `citations.js` added to package.json `build.files`; `npm test` becomes `node formula.test.js && node diagram.test.js && node merge.test.js && node citations.test.js`.
- The 12 style ids, names and kinds, exactly: `apa` "APA (7th)" author-date · `mla` "MLA (9th)" author-page · `chicago` "Chicago (17th)" author-date · `turabian` "Turabian (9th)" author-date · `ieee` "IEEE" numbered `[n]` · `iso690-date` "ISO 690 – First Element and Date" author-date · `iso690-num` "ISO 690 – Numerical Reference" numbered `(n)` · `gost-name` "GOST – Name Sort" numbered `[n]` · `gost-title` "GOST – Title Sort" numbered `[n]` · `gb7714` "GB7714 2005" numbered `[n]` · `harvard` "Harvard – Anglia 2008" author-date · `sist02` "SIST02" numbered `[n]`.
- Bibliography heading: "References" for `apa` and `harvard`, "Works Cited" for `mla`, "Bibliography" for all others.
- The 17 source type ids are Word's `b:SourceType` values: Book, BookSection, JournalArticle, ArticleInAPeriodical, ConferenceProceedings, Report, InternetSite, DocumentFromInternetSite, ElectronicSource, Art, SoundRecording, Performance, Film, Interview, Patent, Case, Misc.
- Titles and names are printed as the user typed them (no case changes). Labels are English. Year is free text ("n.d." when empty).
- Bibliography lists every non-placeholder source; numbered styles number cited sources by first citation, then uncited ones in the style's sort order.
- Citations and the bibliography render from text segments `{t, i?}` via `textContent`/TextRun — never HTML strings from source data.
- Caps: 2,000 sources, 2,000 characters per field; control characters stripped (`/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g`, `\x0B`→`\n` first, as merge.js).
- Citation markup: `<span class="cite" contenteditable="false" data-tags="Wal17 Smi20" data-pages="23" data-hide="ayt">…</span>` (`data-pages`/`data-hide` optional; hide letters a=author, y=year, t=title). Tags match `/^[A-Za-z0-9_.-]{1,40}$/`; others are renamed on open.
- Bibliography markup: one locked block `<div class="bib" contenteditable="false">` holding a heading and one `<p>` per entry. One per document.
- Style changes, renumbering and bibliography refresh are not tracked and are one undo step (style change) or no step (automatic refresh). Source edits are not on the undo stack. A cited source can't be deleted.
- Mail merge outputs and .html/.txt/print/copy-to-other-apps carry citations and the bibliography as plain formatted text.
- Documents without citations behave exactly as before; these keep passing: `tests/track-changes-check.js`, `tests/write-merge-check.js`, `tests/write-pages-check.js` (known failure "copies on every sheet" excepted), `npm test`.
- Word sample files go only in the scratchpad and are deleted after use; Desk's own fixtures are written from what was learned.
- Branch `write-citations`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit the untracked CLAUDE.md.

## Review Focus

1. A source field holding `<img src=x onerror=…>`, `&`, quotes or `]]>` shows literally in the citation, the bibliography, Manage sources and the .docx XML, and runs nothing. Test "markup in sources stays text" (Task 2 screen, Task 3 .docx).
2. Delete a citation, then Ctrl+Z: the citation is back and the bibliography (numbering included) matches again; Ctrl+Y redoes. Test "citation undo keeps bibliography in step" (Task 2).
3. A 60-source bibliography spans pages without overlapping or losing entries, and typing after it still works. Test "long bibliography paginates" (Task 2).
4. A .docx whose citation fields are complex (`fldChar`/`instrText`) and split over several runs, or whose `customXml` is malformed or missing, opens without error: good parts become citations, the rest stays as text. Test "hostile and split citation fields" (Task 3).
5. Two sources by the same author in the same year cite as `(Walker, 2017a)` / `(Walker, 2017b)` in author-date styles, and the letters follow bibliography order. Test "same author same year" (Task 1).

---

### Task 1: Citation engine — stage 1 styles (`citations.js`)

**Files:** Create `citations.js`, `citations.test.js`. Modify `package.json` (build.files, test script).

**Interfaces — Produces:**
- `STYLES: {id, name, kind:'author-date'|'author-page'|'numbered', heading, bracket?:'[]'|'()'}[]` — all 12 listed; `ready:true` on `apa`, `mla`, `chicago`, `ieee` (Task 4 sets the rest).
- `SOURCE_TYPES: {id, label, fields: string[], roles: string[]}[]` — the 17, `fields` are Word element names without `b:` (Title, Year, Month, Day, City, Publisher, JournalName, PeriodicalTitle, BookTitle, Volume, Issue, Pages, Edition, URL, YearAccessed, MonthAccessed, DayAccessed, Medium, Institution, ConferenceName, ReportType, InternetSiteTitle, ProductionCompany, Country, PatentNumber, CaseNumber, Court, AbbreviatedCaseNumber, Comments), `roles` from Author, Editor, Translator, Performer, Director, Interviewee, Interviewer, Inventor, Artist, Composer, Conductor, Writer, Counsel — per type as Word's source dialog shows them.
- Source shape: `{tag, type, placeholder?:true, roles: {[role]: {people: {last, first, middle}[]} | {corporate: string}}, fields: {[name]: string}}`.
- `cleanSource(raw: any) -> Source | null` — strings only, unknown keys dropped, caps and control-character strip, unknown type → Misc, invalid tag → null (caller retags).
- `makeTag(src: Source, taken: Set<string>) -> string` — first 3 letters of first author's last name (or title) + 2-digit year, then `a`,`b`… on clash: `Wal17`, `Wal17a`.
- `format(styleId: string, sources: Source[], cites: {tags: string[], pages?: string, hide?: string}[]) -> {cites: Seg[][], bib: {heading: string, entries: Seg[][]}}` where `Seg = {t: string, i?: true}`. `cites` are in document order; output `cites[k]` is cite k's text. Unknown tag cites as `(tag)`; placeholder sources cite as `(tag)` and are not in `bib`.
- `MAX_SOURCES = 2000`, `MAX_FIELD = 2000`.

- [ ] **Step 1: Write failing tests** in `citations.test.js` (join segments with `s.map(x => x.i ? '*'+x.t+'*' : x.t).join('')`). Book `Walker, Matthew; Why We Sleep; 2017; New York; Scribner`:
  - apa: cite `(Walker, 2017)`, with pages `(Walker, 2017, p. 23)`, entry `Walker, M. (2017). *Why We Sleep*. Scribner.`
  - mla: cite `(Walker)`, with pages `(Walker 23)`, entry `Walker, Matthew. *Why We Sleep*. Scribner, 2017.`
  - chicago: cite `(Walker 2017)`, with pages `(Walker 2017, 23)`, entry `Walker, Matthew. 2017. *Why We Sleep*. New York: Scribner.`
  - ieee: cite `[1]`, with pages `[1, p. 23]`, entry `[1] M. Walker, *Why We Sleep*. New York: Scribner, 2017.`
  - Per stage-1 style, one JournalArticle and one InternetSite example taken from that style's published guide (cite the guide page in a test comment).
  - "et al." rules: apa cite 3+ authors `First et al.`; mla cite and entry 3+ `First et al.`; chicago cite 4+; ieee entry 7+ `first author et al.`.
  - corporate author; no author (title first); empty year → `n.d.` (apa, chicago); "Title?" never gets a second full stop.
  - "same author same year" (Review Focus 5).
  - numbered order: cites `[B, A, B]` → B is [1], A is [2]; uncited C is [3]; `hide:'a'` in apa → `(2017)`; two tags in one cite → `(Walker, 2017; Smith, 2020)` in apa, `[1], [2]` in ieee.
  - every one of the 17 types formats in all 4 styles without throwing and contains its title.
  - `cleanSource` drops HTML-looking keys only as keys, keeps `<b>` text literally, strips `\x01`, caps 2,000 chars, returns null for tag `"a b"`; `makeTag` clash → `Wal17a`.
- [ ] **Step 2:** `node citations.test.js` — FAIL (module missing).
- [ ] **Step 3:** Implement `citations.js`. Per style: explicit patterns for Book, BookSection, JournalArticle, ArticleInAPeriodical, ConferenceProceedings, Report, InternetSite, DocumentFromInternetSite; one generic pattern for the other nine with their type-specific parts (patent number, court, director, medium).
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit "Write citations: engine with APA, MLA, Chicago, IEEE".

### Task 2: Citations in Write (`write.html`)

**Files:** Modify `write.html`, `pager.js` (keep page gaps out of `.cite` as of `.mf`; let the bibliography split between entries), `common.css` if dialog styles need it. Create `tests/write-cite-check.js` (CDP, same harness as `tests/write-merge-check.js`; stub `window.pickFile` and `ask` the same way).

**Interfaces — Consumes:** Task 1 API (`Cite` global in the browser).
**Produces (globals for Task 3):** `citeSources: Source[]`, `citeStyle: string` (default `'apa'`), `refreshCitations()` (re-renders every `.cite` and the `.bib` from `Cite.format`; no undo step, not tracked), `citeEl(tags, pages?, hide?)`, `bibEl()`, `setCiteData(sources, style)` (used by open/new/autosave restore).

- [ ] **Step 1: Write failing checks** in `tests/write-cite-check.js`:
  - References tab has group "Citations & Bibliography" with Insert citation, Manage sources, Style (12 entries, APA selected), Bibliography.
  - New source via form → Insert citation shows `(Walker, 2017)` as one `.cite`; Backspace removes it whole; Ctrl+Z restores it in one step.
  - Edit citation: pages 23 → `(Walker, 2017, p. 23)`; add second source → `(Walker, 2017; Smith, 2020)`; hide author → `(2017)`.
  - Style → IEEE rewrites all citations to `[n]` and the bibliography; one Ctrl+Z returns to APA.
  - Bibliography inserts "References" + entries; editing a source updates it; inserting again moves it (still one `.bib`).
  - A citation whose source is missing shows its tag; Add new source with that tag reconnects it. Manage sources sorts by author, title and year.
  - Delete is disabled for a cited source, enabled after its citations are removed; placeholder cites as its tag and is absent from the bibliography.
  - Review Focus 1 (screen), 2 and 3.
  - Autosave holds `sources` and `citeStyle`; reload restores citations, sources and style; New clears them.
  - Track changes on: inserting a citation is tracked; style change is not.
  - Copy+paste of a citation inside the page keeps a live `.cite`; plain-text clipboard gets its text; `templateHTML(page, true)` and `.txt` save give the text.
  - Mail merge "Save merged as .docx" and print merged contain the citation text and no CITATION field.
- [ ] **Step 2:** Launch the dev app (`DESK_TEST=1 ./node_modules/electron/dist/electron.exe . --open=write --remote-debugging-port=9223 --user-data-dir=<scratchpad>/desk-test --disable-features=CalculateNativeWinOcclusion --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`), run `DESK_TEST=1 node tests/write-cite-check.js` — FAIL.
- [ ] **Step 3:** Implement: ribbon group; source form (type dropdown driving fields and roles, Add author, corporate box, read-only tag) and Manage sources dialog with style preview, built on `ask()`'s dialog style; Insert citation menu (sources + "Add new source…" + "Add new placeholder…"); click-to-edit citation dialog; Style menu; Bibliography insert; `refreshCitations` called after every citation/source/style change and from `changed()` only when the ordered list of cited tags differs from the last render; inserts and style changes through `ownEdit`; autosave/restore; paste handling alongside the chip re-chip code; merge outputs write citation text.
- [ ] **Step 4:** Run `write-cite-check`, `write-merge-check`, `track-changes-check`, `write-pages-check`, `npm test` — PASS (known failure excepted). Stop the dev app by its PID.
- [ ] **Step 5:** Commit "Write citations: sources, citations and bibliography in Write".

### Task 3: Real Word citations in .docx

**Files:** Modify `write.html` (save: `docxKit` + post-processing next to `sharedHeaders`; open: the pre-mammoth pass in `docxRevisions` and a post-mammoth swap), `citations.js` (`sourcesXml(sources, styleId) -> string`, `WORD_STYLES` mapping), `citations.test.js`, `tests/write-cite-check.js`.

**Interfaces — Produces:** `Cite.sourcesXml(sources, styleId): string` (a `b:Sources` document, all values XML-escaped); `Cite.WORD_STYLES: {[styleId]: {selected: string, name: string, version?: string}}`; `Cite.styleFromWord(selectedStyle: string, styleName: string) -> styleId | null` (any edition of a family maps to Desk's id; unknown → null).

- [ ] **Step 1: Learn the shapes.** Download 2–5 Word-made .docx files containing citations and a bibliography from LibreOffice's public GitHub repository (`sw/qa/extras/ooxmlexport/data/` or `ooxmlimport/data/`; MPL) into `<scratchpad>/word-samples/` (never the repo). Unzip with a script kept outside that folder; record in the task report: the `w:sdt` shapes around CITATION and BIBLIOGRAPHY fields, the field instruction syntax, `customXml/itemN.xml` + `itemPropsN.xml` + relationships + content types, and the `SelectedStyle`/`StyleName`/`Version` values seen. Fill `WORD_STYLES` from those plus Word's published style file names for the rest. Delete `<scratchpad>/word-samples/` when done.
- [ ] **Step 2: Write failing tests:**
  - node: `sourcesXml` escapes `& < > " ]]>` and control characters; round-trips every field and role; `styleFromWord` maps APA 6th and 7th values to `apa`, MLA 7th to `mla`, unknown to null.
  - CDP, own round trip: document with 3 citations (one with pages + hide year, one with two sources) and a bibliography, saved and reopened → same `.cite` data, same sources, same style, bibliography present; the saved zip has one `customXml` item whose root is `b:Sources`, every rId resolves, every content type present, the field instructions read `CITATION Wal17 \l 1033`, `CITATION Wal17 \p 23 \y \l 1033`, `CITATION Wal17 \m Smi20 \l 1033`, and `BIBLIOGRAPHY`.
  - CDP, Desk fixtures modelled on the Word samples (written into `tests/fixtures/` as small zips built by the test itself): open → citations live, sources listed, style mapped.
  - Review Focus 1 (.docx) and 4; a cited tag with no source opens as a placeholder-style citation; body text containing the marker characters U+E000/U+E001 opens as plain text, not a citation.
  - Unknown style in the file opens as APA and re-saves its original `SelectedStyle` unchanged until the user picks a style.
  - Citations inside a tracked insertion save as plain text; documents without citations save byte-identical apart from random ids (compare to main's output as the mail-merge review did).
- [ ] **Step 3:** Implement. Save: citations and the bibliography written in the samples' shapes (library fields where it can, zip post-processing for the content controls and custom XML part). Open: strip any U+E000/U+E001 from document text first, then replace each CITATION/BIBLIOGRAPHY field (simple or complex, with or without its content control) by a marker run `U+E000 <json> U+E001` mammoth keeps; after mammoth, turn markers into `citeEl`/`bibEl`, then `setCiteData` from the `b:Sources` part and mapped style, then `refreshCitations()`. Malformed parts: ignore that part, keep going.
- [ ] **Step 4:** Run all Write checks and `npm test` — PASS. Stop the dev app by its PID.
- [ ] **Step 5:** Commit "Write citations: real Word citations in .docx".

### Task 4: Stage 2 styles

**Files:** Modify `citations.js`, `citations.test.js`.

- [ ] **Step 1: Write failing tests** for `turabian`, `iso690-date`, `iso690-num`, `gost-name`, `gost-title`, `gb7714`, `harvard`, `sist02`: per style the Walker book, one JournalArticle and one InternetSite from the style's published guide (guide cited in a comment), its cite form (author-date or `[n]`/`(n)`), its "et al." threshold, its bibliography order (GOST name vs title sort), and all 17 types format without throwing.
- [ ] **Step 2:** `node citations.test.js` — FAIL.
- [ ] **Step 3:** Implement the 8 styles; set `ready:true` on them; add their `WORD_STYLES` entries.
- [ ] **Step 4:** `npm test` and `DESK_TEST=1 node tests/write-cite-check.js` (Style menu switches to each of the 12 without error) — PASS.
- [ ] **Step 5:** Commit "Write citations: Turabian, ISO 690, GOST, GB7714, Harvard and SIST02".

### Task 5 (controller): build, install, verify

- [ ] Rebuild (`node vendor.js && npx electron-builder --win nsis`), ask before closing a running Desk, install silently, confirm `citations.js` is in the installed app.asar.
