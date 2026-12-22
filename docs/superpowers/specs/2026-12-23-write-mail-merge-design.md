# Desk Write — Mail merge (letters) design

Roadmap item 8, part 1. Part 2 (citations) gets its own design later.

## Intent

The user has no Office licence and wants Desk Write to do what Word's mail merge is used for most: one letter (or certificate, invitation, notice) written once, then produced for every person in a list. Printed or saved as PDF/.docx. No internet needed.

## What the user sees

A new **Mailings** tab in Write (between References and Review) with these buttons, in order:

1. **Select recipients** — pick an `.xlsx`, `.xls`, `.ods` or `.csv` file. Desk reads the first sheet; row 1 is the column names, each later non-empty row is one recipient. A status line under the ribbon group shows "42 recipients from Customers.xlsx". Choosing again replaces the list.
2. **Insert field** — a menu of the column names (disabled until recipients are chosen). Picking one inserts a field chip «First name» at the cursor: a non-editable inline element, grey background, that behaves like one character (select, delete, cut/paste, bold/italic/size apply to it).
3. **Preview results** — a toggle. On: every chip shows the current recipient's value instead of its name, and ◀ / ▶ buttons with "3 of 42" step through recipients. Off: chips show «names» again. Typing into the document while previewing still edits the template.
4. **Finish & merge** — makes the merged document: one copy of the template per recipient, separated by page breaks, every field replaced by plain text of that recipient's value. It opens as a **new document** named "<template name> — merged", so the template is never overwritten; the user saves it (.docx) or prints it to PDF with the existing commands. Header and footer fields are merged too.

## Rules

- Values are inserted as text (escaped), never as HTML. A field with no value for a recipient becomes empty.
- Spreadsheet cells give their formatted text (e.g. a date shows as the sheet shows it, `1,250.00` stays as shown), using SheetJS's formatted value.
- Column names: trimmed; empty names become "Column A", "Column B"…; duplicates get " (2)", " (3)".
- Rows where every cell is empty are skipped. At most 10,000 recipients and 200 columns; past that the extra rows are dropped and the status line says so.
- A chip whose column is not in the current recipient list (template reopened with a different file) still shows its name, previews as empty, and merges as empty; Finish warns once: "These fields are not in the recipient list: X, Y."
- Finish with no recipients chosen: the button is disabled.
- The merged document is built in memory; for large lists the user sees a "Merging… 1200 of 5000" progress line and the page stays responsive (batching).

## Saving and opening

- **Template in .docx:** each chip is written as a real Word merge field (MERGEFIELD, via the vendored docx library's mail-merge field), whose displayed text is «Name». Word shows it as a merge field.
- **Opening a .docx** (mammoth): merge fields come through as their «Name» text; Write turns any «…» text run back into a chip on open. (So a typed «x» in a normal document would also become a chip — accepted: guillemets around a single word are rare, and the chip prints as «x» anyway until merged.)
- **Autosave** keeps chips (they are part of the page HTML). The recipient list is **not** saved — not in autosave, not in the .docx. After reopening, the user selects recipients again.
- .html/.txt saves write chips as «Name» text.

## Constraints

- No new dependencies: SheetJS (already vendored for Grid) reads the data file; docx library writes the fields.
- Recipient files are untrusted input: parsed only by SheetJS, values treated as text, sizes capped as above.
- Track changes: inserting a chip while tracking is a normal tracked insert. Finish merges the template as if all changes were accepted (tracked deletions dropped, insertions kept); the merged copy has no tracking marks.
- Existing documents without chips behave exactly as before.

## Non-goals

Emails, envelopes and label sheets, recipient filtering/sorting/editing, IF/rules fields, merging to separate files per recipient, reading Word's own data-source link from a .docx, Grid's in-app workbook as a source (it can be saved as .xlsx first).

## Anti-goals

The template must never be overwritten by a merge. No silent wrong output: missing fields are named. No freeze on a large list.

## Approaches

- **Chosen: field chips in the page + Finish builds a new document.** Fits Write's existing contenteditable page, and merged output reuses existing save/print.
- Rejected: merge straight to PDF/print without a document — the user can't check or fix one letter.
- Rejected: emails — would need a mail account connection; the user chose letters only.

## Left to the builder

Chip element markup and CSS; where the recipient status line sits; exact batching size; how preview swaps text (e.g. CSS content vs text swap) as long as saving never captures preview values.

## Checks

A new `tests/write-merge-check.js` (CDP, like the other Write checks): select a CSV and an .xlsx; insert fields; preview steps; Finish gives N pages with right values and the template unchanged; header/footer fields; missing-field warning; empty-row skip; duplicate/empty headers; markup in values stays text; .docx save contains MERGEFIELD and reopen gives chips; autosave keeps chips not data; 5,000 rows merge without freezing; existing Write checks still pass.
