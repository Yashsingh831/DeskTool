# Write: track changes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track insertions and deletions in Write, accept/reject them, and round-trip them through .docx.

**Architecture:** Marks live in the document as `<ins>`/`<del>` with `data-author`/`data-date`, created from `write.html`'s `beforeinput` handler; `saveDocx` maps them to the docx library's tracked runs; `openDoc` rewrites `w:ins`/`w:del` before mammoth so they survive conversion.

**Tech Stack:** Plain JS in `write.html`; vendored docx.umd.js, mammoth, JSZip. Checks drive the dev app over CDP like `tests/write-pages-check.js`.

**Spec:** `docs/superpowers/specs/2026-12-22-write-track-changes-design.md` — binding.

## Global Constraints

- No new dependencies. No Microsoft names in UI text.
- Review tab group `Tracking`: buttons `Track changes`, `Accept`, `Reject`, `Accept all`, `Reject all`.
- Author asked once (default `Me`), stored in localStorage key `desk.author`.
- Hover titles: `Inserted by <author>, <date>` / `Deleted by <author>, <date>`.
- `<ins>` green underline, `<del>` red strikethrough.
- Existing `tests/write-pages-check.js` keeps passing (prints `all write pages checks OK`).
- Branch `write-track-changes`; trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Typing a word with tracking on makes one `<ins>`, not one per character (check "one ins per word").
2. Backspace at the start of a paragraph / across a page break in Print layout does not lose text or create a stray gap (check "backspace at page edge").
3. Undo after a tracked delete restores the text with no leftover `<del>` (check "undo tracked delete").
4. Save .docx then open it → same marks, authors and dates (check "docx round trip").
5. A .docx containing a formatting-change revision opens with its text and one message (check "unsupported revision").

---

### Task 1: Track, accept and reject in the editor

**Files:** Modify `write.html` (and `pager.js` only if marks must be taught to the paginator); Create `tests/track-changes-check.js` (same harness as `tests/write-pages-check.js`).

**Interfaces — produces:** `setTracking(on: boolean)`, `tracking(): boolean`, `acceptChanges(all: boolean)`, `rejectChanges(all: boolean)` on `window`; marks are `ins`/`del` elements with `data-author`, `data-date` (ISO string), `title`.

- [ ] **Step 1: Checks** (author stubbed to `Tester`):
  - "one ins per word": tracking on, type `hello` → exactly one `ins[data-author="Tester"]` with text `hello`.
  - "backspace marks": in `abc` (untracked), Backspace ×1 → text still `abc`, one `del` containing `c`, caret before it; Backspace again → `del` contains `bc` (one element).
  - "delete own insert": type `xy` tracked, Backspace → `ins` text `x`, no `del`.
  - "type over selection": select `bc` in `abcd`, type `Z` → `del` `bc` then `ins` `Z`.
  - "cut and paste": cut a tracked selection → `del`; paste text → `ins`.
  - "across paragraphs": select from mid-paragraph 1 to mid-paragraph 2, Delete → both parts in `del`, still 2 paragraphs.
  - "accept/reject at cursor", "accept all", "reject all": correct text afterwards, no marks left; each one Ctrl+Z restores.
  - "undo tracked delete": Backspace tracked, Ctrl+Z → original text, no `del`.
  - "off keeps marks": turn off → marks stay; typing adds no new `ins`.
  - "backspace at page edge": Print layout, cursor at the start of the first paragraph on page 2, tracked Backspace → no text lost, page count unchanged.
  - "plain text skips deletions": `.txt` save content excludes `del` text.
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement** in the existing `beforeinput` handler (keep the pager's gap-stripping order), the ribbon group, CSS, and `.txt` export.
- [ ] **Step 4: Run** `DESK_TEST=1 node tests/write-pages-check.js && DESK_TEST=1 node tests/track-changes-check.js` (write launch) → all OK.
- [ ] **Step 5: Commit** `Write: track changes, accept and reject`.

### Task 2: Tracked changes in .docx

**Files:** Modify `write.html` (`saveDocx`, `openDoc`); Modify `tests/track-changes-check.js`.

**Interfaces — consumes:** the `ins`/`del` mark shape from Task 1.

- [ ] **Step 1: Checks:**
  - "docx round trip": doc with an `ins` (author A) and a `del` (author B) → save bytes → open → same text, same marks, authors, dates (to the minute).
  - "docx xml": saved `word/document.xml` has one `w:ins` and one `w:del` with `w:author`; `w:delText` holds the deleted text.
  - "opened revisions": open a .docx built in the test with `w:ins`/`w:del` inside a paragraph and inside a hyperlink → marks in the right places.
  - "unsupported revision": a .docx with `w:rPrChange` → text opens, exactly one message mentioning changes that could not be shown.
  - "no revisions": a normal .docx opens exactly as before (same HTML as without the rewrite).
- [ ] **Step 2: Run, confirm failures.**
- [ ] **Step 3: Implement.** Save: in the run builder, a node inside `ins`/`del` becomes `InsertedTextRun`/`DeletedTextRun` with `id`, `author`, `date`. Open: with JSZip, rewrite `word/document.xml` so each `w:ins`/`w:del` run carries a marker mammoth keeps (e.g. a run style mapped through `styleMap`), `w:delText` → `w:t`; after conversion, turn the markers into `ins`/`del` and assign author/date in document order.
- [ ] **Step 4: Run** the Task 1 command → all OK.
- [ ] **Step 5: Commit** `Write: tracked changes in .docx`.
- [ ] **Step 6 (controller, after final review):** rebuild the installer; ask before closing a running Desk; install; confirm.
