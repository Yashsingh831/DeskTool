# Write: track changes — design (approved 2026-12-22)

## Why
Keep edits visible until they are accepted or rejected, both in your own drafts and in Word files exchanged with other people. Today, opening a .docx with tracked changes silently accepts them all (mammoth), so a file can go back with someone's suggestions already applied — the riskiest gap.

## Approach (chosen)
Changes are marked in the document itself: inserted text in `<ins>`, deleted text in `<del>`, each with `data-author` and `data-date`. Edits are caught in the existing `beforeinput` handler while tracking is on. Save writes them with the docx library's `InsertedTextRun` / `DeletedTextRun`; open reads `w:ins` / `w:del` from the .docx before mammoth converts it.
Dropped: a separate change log beside the document (two sources of truth to keep in sync with undo and pagination); diffing against a saved copy (can't show who/when, can't reject piecewise).

## Behaviour
- Review tab, group "Tracking": **Track changes** (toggle, shows on/off state), **Accept**, **Reject**, **Accept all**, **Reject all**.
- First time Track changes is turned on, ask once for the author name (default `Me`); kept in localStorage; the date is the time of the edit.
- While on:
  - Typing/paste/Enter inserts inside an `<ins>` by the current author (extend the adjacent one rather than nesting or fragmenting per keystroke).
  - Backspace, Delete, typing over a selection, cut, and deleting a selection wrap the removed text in `<del>` instead of removing it; the cursor moves past it as Word does. Deleting text that is inside your own `<ins>` removes it for real.
  - Deleting across paragraph boundaries marks the text; merging paragraphs is not tracked (paragraph structure stays).
- Look: `<ins>` green underline, `<del>` red strikethrough; hover title "Inserted by <author>, <date>" / "Deleted by …". Read mode and print show the same markup.
- Accept/Reject act on the change at the cursor, or all changes touching the selection. Accept: `ins` → unwrapped, `del` → removed. Reject: the reverse. Each is one undo step.
- Turning tracking off leaves existing marks in place.
- Save .docx: `<ins>` → InsertedTextRun, `<del>` → DeletedTextRun, with author and date. Saving Write's own format and .html keeps the marks as-is. Plain text leaves deleted text out.
- Open .docx: `w:ins` / `w:del` (insertions and deletions of runs, incl. inside hyperlinks) come in as `<ins>` / `<del>` with their author and date. Other revision types (formatting changes, moved text, table/paragraph-mark revisions) are accepted as today, and one message says the file had changes Write could not show.

## Non-goals
Tracking formatting changes, a changes side panel, comparing two documents, per-author colours, moves.

## Constraints
- No new dependencies (docx library and JSZip are already vendored).
- No Microsoft names in UI text.
- Pagination (pager.js) and existing Write checks keep working; marks must survive page splitting and `cleanHTML`.
- Undo works as for any other edit.
