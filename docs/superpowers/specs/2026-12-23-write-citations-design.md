# Desk Write — Citations & Bibliography design

Roadmap item 8, part 2. Part 1 (mail merge) shipped at 30082d6.

## Intent

The user has no Office licence and wants Desk Write to do what Word's **References › Citations & Bibliography** group does: keep a document's sources, cite them in the text, and have the reference list written and formatted automatically in the style a paper needs. A cited document saved as .docx must be a real Word citation document: someone using Word can change the style, add sources and update the bibliography, and Desk reopens it with the citations still live. (User chose "real Word citations" over formatted text only, and "all 12 styles, all 17 source types, built in two stages".)

## What the user sees

The **References** tab gains a group **Citations & Bibliography**, beside Table of contents and Footnotes:

```
Citations & Bibliography
[Insert citation ▾]  [Manage sources]
Style: [APA (7th) ▾]  [Bibliography ▾]
```

1. **Insert citation ▾** — a menu: the document's sources (by author, year, title), then **Add new source…** and **Add new placeholder…**. Picking a source inserts a citation at the cursor, e.g. `(Walker, 2017)` in APA or `[2]` in IEEE. A citation is a non-editable inline element (like a mail-merge chip): selected, deleted, cut/pasted and undone as one character; bold/italic apply to it.
2. **Edit a citation** — clicking a citation opens a small dialog: page numbers (`p. 23`), hide author / hide year / hide title, and **Add another source** to this citation (`(Walker, 2017; Smith, 2020)`). Changes rewrite that citation.
3. **Manage sources** — a dialog: list of sources (sortable by author/title/year), a preview of the selected source formatted in the current style, buttons **New**, **Edit**, **Delete**. Delete is disabled for a source that is cited (Word's rule); the dialog says "Cited sources can't be deleted. Remove its citations first."
4. **Source form** (New / Edit) — **Type of source** dropdown (the 17 types below); the fields shown depend on the type; **Authors** is a list of people (Last, First, Middle) with **Add author**, or a **Corporate author** box. Fields are text; Year is text (allows "n.d.", "2021a"). A **Tag** is generated (e.g. `Wal17`, unique in the document) and shown read-only.
5. **Style ▾** — the 12 styles. Changing style rewrites every citation and the bibliography at once (one undo step).
6. **Bibliography ▾** — inserts at the cursor a bibliography block headed by the style's name for it ("References" APA/Harvard, "Works Cited" MLA, "Bibliography" others), listing every **cited** source formatted for the style. It is a locked block like the table of contents and **updates itself** whenever sources, citations or style change (call: automatic, instead of Word's Update button — nothing to forget). Only one bibliography per document; inserting again moves it.
7. **Placeholders** — Word's "Add new placeholder" creates a source with only a tag; it cites as the tag `(Placeholder1)` and is left out of the bibliography until filled in.

## Styles (12) — current editions

| Style | Kind | Bibliography order |
|---|---|---|
| APA 7th | author-date | author, year, title |
| MLA 9th | author(-page) | author, title |
| Chicago 17th (author-date) | author-date | author, year |
| Turabian 9th (author-date) | author-date | author, year |
| IEEE | numbered `[n]` | order of first citation |
| ISO 690 – First Element and Date | author-date | author, year |
| ISO 690 – Numerical Reference | numbered `(n)` | order of first citation |
| GOST – Name Sort | numbered `[n]` | author |
| GOST – Title Sort | numbered `[n]` | title |
| GB7714 2005 | numbered `[n]` | order of first citation |
| Harvard – Anglia 2008 | author-date | author, year |
| SIST02 | numbered `[n]` | order of first citation |

Each style follows its published guide. Labels ("Retrieved from", "pp.", "et al.", "n.d.") are English for all styles (call: Desk has no language setting for sources; Word does the same for English-language sources).

## Source types (17) — Word's set

Book, Book Section, Journal Article, Article in a Periodical, Conference Proceedings, Report, Web site, Document from Web site, Electronic Source, Art, Sound Recording, Performance, Film, Interview, Patent, Case, Miscellaneous.

Fields per type follow Word's source dialog and its bibliography XML (`b:Title`, `b:Year`, `b:Month`, `b:Day`, `b:City`, `b:Publisher`, `b:JournalName`, `b:PeriodicalTitle`, `b:BookTitle`, `b:Volume`, `b:Issue`, `b:Pages`, `b:Edition`, `b:URL`, `b:YearAccessed`/`MonthAccessed`/`DayAccessed`, `b:Medium`, `b:Institution`, `b:ConferenceName`, `b:ReportType`, `b:InternetSiteTitle`, `b:ProductionCompany`, `b:Country`, `b:PatentNumber`, `b:CaseNumber`, `b:Court`, `b:AbbreviatedCaseNumber`, `b:Comments`, plus role lists: Author, Editor, Translator, Performer, Director, Interviewee, Interviewer, Inventor, Artist, Composer, Conductor, Writer, Counsel).

**Rules per style:** each style has explicit patterns for the common types (Book, Book Section, Journal Article, Article in a Periodical, Conference Proceedings, Report, Web site, Document from Web site) and one generic pattern for the other nine (contributors. title. medium/publisher, date. URL), with type-specific bits where the guide demands them (patent number, case court, film director). Call: this keeps 12 × 17 finite; every type still produces a correct-looking entry.

**Common rules every style must get right:** 1, 2, 3 and many authors (the style's "et al." threshold, in-text and in the list), corporate author, no author (title moves first), no year ("n.d."), same author + same year (`2021a`, `2021b`, author-date styles), page ranges, URLs and access dates, italics for the container/title per style, sentence-ending punctuation not doubled ("Title?." never).

## Saving and opening

- **Autosave** stores the document's sources and chosen style alongside the page (the `desk.write` slot gains `sources` and `citeStyle`); citations and the bibliography are part of the page HTML.
- **.docx save** — real Word structures:
  - every source in a Custom XML part `customXml/item1.xml` (root `b:Sources` in the `http://schemas.openxmlformats.org/officeDocument/2006/bibliography` namespace, `SelectedStyle`/`StyleName` naming the chosen style the way Word does), with its `itemProps` part, relationship and content-type entries;
  - each citation as a `CITATION <tag> [\m <tag2>…] [\p <pages>] [\n] [\y] [\t] \l 1033` field inside a citation content control, its shown text the formatted citation;
  - the bibliography as a `BIBLIOGRAPHY` field inside a bibliography content control, its shown text the formatted list.
  These are added by post-processing the zip after the vendored docx library writes it (the library has no citation support), the way mail merge's shared headers are. The written file must open in Word without repair; the builder verifies the exact element shapes and the `SelectedStyle` values against Word-produced samples (public OOXML references / ECMA-376 part 1 §15.2.4 and §17.16) because there is no Word on this machine.
- **.docx open** — before mammoth runs (which drops content-control fields), the CITATION and BIBLIOGRAPHY fields (simple or complex `fldChar`/`instrText` forms, with or without the content control) are swapped for markers mammoth keeps, and turned back into citation elements and the bibliography block after; the sources are read from whichever Custom XML part has a `b:Sources` root. Unknown tags (cited but no source) show as the tag text, like Word's placeholder.
- **.html / .txt / PDF / print / copy to another app** — citations and bibliography are plain formatted text.
- **Mail merge Finish** — citations and the bibliography go into merged letters as plain formatted text (no fields, no sources part).

## Constraints

- No new dependencies. The formatting engine is Desk's own pure module (`citations.js`, UMD like `merge.js`/`diagram.js`), with unit tests built from each style guide's published examples. citeproc-js was rejected (CPAL/AGPL licence, CC BY-SA styles); Word's own style files were rejected (Microsoft's).
- Opened .docx files are untrusted: XML parsed with the existing `parsererror` guard; source field values are text only (never HTML) on screen and escaped in XML; control characters stripped (as mail merge does); caps of 2,000 sources and 2,000 characters per field, extra dropped with a status message.
- Citations and the bibliography behave like mail-merge chips: one undo step each insert/edit/style change (Write's own undo, `ownEdit`); page gaps never split them (pager); tracked changes record inserting/deleting a citation; inside a tracked insertion/deletion a citation saves to .docx as plain text (as chips do).
- Copy/paste inside Desk keeps a citation live; pasting into another app gives its text.
- Documents without citations behave exactly as before; existing footnotes, table of contents and merge fields are untouched.

## Build order (one plan, two stages)

1. **Stage 1:** the engine with APA, MLA, Chicago, IEEE and all 17 source types; sources, Insert citation, edit citation, Manage sources, Style, Bibliography; autosave; .docx save and open; merge interplay.
2. **Stage 2:** the other 8 styles (Turabian, ISO 690 ×2, GOST ×2, GB7714, Harvard–Anglia, SIST02) in the engine, each with its tests; no UI change beyond the Style menu.

## Approaches considered

- **A. Desk's own formatting rules (chosen).** Pure module + tests from style guides. No licence risk, no download; most work; occasional edge-case difference from Word's output (Word re-renders with its own rules when its user clicks Update).
- **B. citeproc-js + CSL styles.** Most accurate, thousands of styles; copyleft licence and CC BY-SA styles need legal review for a commercial product; ~1 MB; no exact CSL for some Word styles.
- **C. Ship Word's XSL style files.** Not ours to ship.

## Non-goals

- A personal master source list shared across documents (Word has one; later).
- Importing BibTeX/RIS/Zotero libraries; online lookup by DOI/ISBN.
- Footnote-based citation styles (Chicago notes-bibliography); Word's built-in set is author-date/numbered.
- Real Word footnotes (Desk's footnotes stay as they are).
- Non-English labels per source language.

## Left to the builder

Exact dialog layout within the house `ask()` dialog style; tag generation details; how markers survive mammoth; the per-style pattern tables; which published examples form the tests (at least: each style × book, journal article, web site, plus 1/2/3/many authors, corporate, no author, no date, same-author-same-year).

## Calls made after the builder check

- **Bibliography lists every source in the document** (not only cited ones), as Word's BIBLIOGRAPHY field does, so Word's Update gives the same list. Placeholders stay out. Numbered styles number cited sources in order of first citation, then uncited ones after them in the style's sort order. (Replaces "listing every cited source" above.)
- **Style changes, renumbering and bibliography refreshes are not tracked**, even with Track Changes on: they are field updates, as in Word. Inserting or deleting a citation is tracked.
- **Source edits in Manage sources are not on the undo stack** (Word's aren't either). A citation whose source is missing — restored by undo after its source was deleted, or opened from a file — shows its tag like a placeholder; Insert citation › Add new source with that tag reconnects it.
- **Word style names:** on save, `SelectedStyle`/`StyleName` name the Word style of the same family (the builder takes the exact values from the Word samples); on open, any edition of a family (APA 6th or 7th, MLA 7th or 9th, Chicago 16th or 17th, Turabian 6th or 9th) maps to Desk's current edition of it. An unknown style opens in APA, and its original `SelectedStyle` is written back unchanged on save until the user picks a style.
- **One branch, merged after both stages**, so the Style menu always lists all 12.
- **Word samples (user approved):** the builder downloads 2–5 small Word-made .docx files with citations and a bibliography from LibreOffice's public GitHub repository (MPL), downloads them into the scratchpad (never the repo), reads their structure for the exact element shapes and `SelectedStyle` values, writes Desk's own small test fixtures from what it learned, and deletes the downloaded files once used (user's instruction: clean them up after use).
