# Write Mail Merge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Desk Write gets a Mailings tab:
- pick a recipient file;
- put «field» chips in a letter;
- preview each person's letter;
- save every person's letter into one .docx, or print them (which also covers PDF).

**Architecture:**
- **`merge.js`** is a new pure module in the same UMD style as `diagram.js` and `formula.js`. It turns sheet rows into fields and records, and finds «Name» text runs.
- **`write.html`** gets the Mailings tab and field chips. It also gets:
  - a template-HTML cleaner that every save path uses;
  - preview;
  - the "Finish & merge" outputs: a .docx built with one section per recipient, and a print-only container.

**Tech Stack:** Plain JS in Electron 33. Vendored SheetJS (`vendor/xlsx.full.min.js`) and docx (`vendor/docx.umd.js`, which has `SimpleMailMergeField`). Tests use node `assert` and CDP check scripts.

**Spec:** D:/365/docs/superpowers/specs/2026-12-23-write-mail-merge-design.md (approved, including "Calls made after the builder check")

## Global Constraints

- No new dependencies. No Microsoft names in UI text.
- `merge.js` must be added to `build.files` in package.json, and `npm test` must run its test file.
- Recipient files are `.xlsx`, `.xls`, `.ods` or `.csv`.
  - Read the first sheet only. Row 1 holds the column names.
  - Use SheetJS formatted text for values (`raw:false`).
  - Skip rows where every cell is empty.
  - Allow at most 10,000 recipients and 200 columns. Drop the extra, and the status line says so.
- Column names are trimmed.
  - An empty name becomes "Column A", "Column B", and so on, by its column letter.
  - Duplicates get " (2)", " (3)" and so on.
- Values are inserted as text, never as HTML. A missing value is empty.
- Chip markup: `<span class="mf" contenteditable="false" data-field="NAME">«NAME»</span>`.
- Insert field is disabled when the cursor is in the header or footer, or when no recipients are chosen.
- Preview is display only. Saving, autosave, docSig, copy and Finish all use «NAME» and never previewed values.
- The recipient list is never stored: not in autosave and not in the .docx.
- Finish never changes the page, the template or its autosave.
  - **Save merged as .docx:** one section per recipient. Each section starts a new page, restarts page numbers at 1, and keeps the template's header, footer and page setup.
  - **Print merged…:** a print-only container, with a forced page break before each copy and no live pagination.
- Finish merges as if all tracked changes were accepted: `del` content is dropped, `ins` content is kept, and the output has no marks.
- A field missing from the recipient list merges as empty. Finish warns once: "These fields are not in the recipient list: X, Y."
- Saving the template to .docx writes each chip as a MERGEFIELD whose display text is «NAME»:
  - The field carries the chip's bold, italic, underline, size and colour where the library allows.
  - Inside `ins`/`del`, it is written as plain «NAME» text.
- Opening any document turns «NAME» text into chips, including text split across adjacent text nodes of one paragraph. In .html/.txt saves, chips become «NAME» text.
- Documents without chips behave exactly as before. These checks must keep passing: `tests/track-changes-check.js`, `tests/write-pages-check.js` (its known environmental failure "copies on every sheet" excepted), `tests/summarize-check.js` and `node formula.test.js`.
- Branch: `write-mail-merge`. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A recipient value containing `<img src=x onerror=…>`, `&` or quotes appears literally in preview, in the merged .docx and in print, and runs nothing. Test "markup in values stays text" (Task 2 for preview, Task 3 for the outputs).
2. Undo after inserting a chip removes it in one step. Typing next to a chip does not put text inside the chip. Test "chip is one undo step and atomic" (Task 2).
3. Saving while preview is on writes «NAME» and not the value. This applies to autosave, .docx, .html and copy. Test "preview never saved" (Task 2 for autosave/html/copy, Task 3 for .docx).
4. A CSV with a UTF-8 BOM, CRLF line endings, quoted commas, and a header row with only some names filled in gives the right fields. Test "messy CSV" (Task 1, run on the row arrays SheetJS produces; Task 2 reads a real file).
5. Merging 5,000 recipients finishes without freezing the window: the page stays responsive and progress updates. Test "5,000 rows merge" (Task 3).

---

### Task 1: Merge engine (`merge.js`)

**Files:**
- Create: `merge.js`, UMD (`root.Merge` in the browser, `module.exports` in node)
- Create: `merge.test.js` (node `assert`)
- Modify: `package.json`. Add `merge.js` to `build.files`. The `test` script becomes `node formula.test.js && node diagram.test.js && node merge.test.js`.

**Interfaces — Produces:**
- `readRecipients(aoa: any[][]) -> {fields: string[], records: Record<string,string>[], dropped: {rows:number, cols:number}}`
  - `aoa` is SheetJS `sheet_to_json(ws, {header:1, raw:false, defval:''})`.
  - Applies the trim, naming, dedupe, empty-row and cap rules.
  - Values are strings. Records are null-prototype objects, so a field named "__proto__" or "constructor" is safe.
- `splitFieldText(text: string) -> Array<string | {field: string}>`
  - Splits text on `«NAME»` (NAME is 1–100 chars and contains neither « nor » nor a newline).
  - Example: `"Dear «First name»,"` gives `["Dear ", {field:"First name"}, ","]`.
- `missingFields(used: string[], fields: string[]) -> string[]`. Unique, in first-use order.
- `MAX_RECORDS = 10000`, `MAX_FIELDS = 200`.

- [ ] **Step 1: Write the failing tests:**
  - "header naming": `[[' Name ','','Name','City']]` with one data row gives fields `["Name","Column B","Name (2)","City"]`.
  - "empty rows skipped": rows `['a','b']`, `['','']` and `['c','']` give 2 records.
  - "caps": 10,050 data rows give 10,000 records with `dropped.rows` = 50. 250 columns give 200 fields with `dropped.cols` = 50.
  - "values are strings": a number cell `1250` gives `"1250"`, and `null`/`undefined` give `""`.
  - "short rows": a row shorter than the header gives `""` for the missing cells.
  - "proto-safe": a header `__proto__` gives a record whose `["__proto__"]` is its value, and `Object.prototype` is unchanged.
  - "messy CSV", on the array SheetJS gives for the CSV text `"\uFEFFName,\"City, Country\"\r\nAnn,\"Paris, FR\"\r\n"`:
    - fields are `["Name","City, Country"]`;
    - the record is `{Name:"Ann","City, Country":"Paris, FR"}`.
    - Load SheetJS in the node test with `require('./vendor/xlsx.full.min.js')`.
  - "split": `"Dear «First name», «»«a«b» x"` gives `["Dear ", {field:"First name"}, ", «»«a", {field:"b"}, " x"]`.
  - "missing": `missingFields(["A","B","A","C"],["A"])` gives `["B","C"]`.
- [ ] **Step 2: Run `node merge.test.js`.** It should FAIL (module missing).
- [ ] **Step 3: Implement `merge.js` to the interface.**
- [ ] **Step 4: Run `npm test`.** All three test files should pass.
- [ ] **Step 5: Commit** "Write mail merge: engine".

### Task 2: Mailings tab: recipients, field chips and preview

**Files:**
- Modify: `write.html`
- Create: `tests/write-merge-check.js` (a CDP harness copied from `tests/track-changes-check.js`, with `--open=write`)

**Interfaces:**
- Consumes: `Merge.readRecipients`, `Merge.splitFieldText`.
- Produces (globals in write.html, used by Task 3):
  - `mergeData`: `null` or `{fields, records, name}`, held in memory only.
  - `templateHTML(root: Element) -> string`. It equals `pager.cleanHTML(root)`, with every chip reset to `«NAME»` and no preview attributes. From now on, every reader that used `pager.cleanHTML(page)` uses it instead: autosave, docSig, `save()`, and copy at ~1040.
  - `chipsFromText(root: Element) -> void`. It turns «NAME» text into chips through `splitFieldText`, and runs after every open (mammoth, .html, .txt) and after autosave restore.
  - `insertField(name: string) -> void`.
  - `setPreview(on: boolean, index?: number) -> void`.

- [ ] **Step 1: Write failing checks in `tests/write-merge-check.js`.** Feed recipient files through the existing `pickFile` test hook. Read `common.js` `pickFile`; if it has no hook, add a DESK_TEST-only stub in the test and not in the app.
  - "select CSV": a 3-row CSV gives `mergeData.records.length === 3`. The status text includes "3 recipients from people.csv".
  - "select xlsx": an .xlsx made with `XLSX.write` in the test gives the right fields, and a date cell shows as formatted text.
  - "insert field": Insert field › "First name" puts exactly one `.mf[data-field="First name"]` at the cursor, and its text is «First name».
  - "chip is one undo step and atomic": Ctrl+Z removes the chip. Typing right after a chip puts the text outside it. Backspace after a chip deletes the whole chip.
  - "disabled in header": with the cursor in the header, the Insert field button is disabled, and so is the menu when no recipients are chosen.
  - "preview steps": with preview on, the chip shows "Ann". ▶ shows "Bob", and "2 of 3" is visible. Preview off shows «First name».
  - "markup in values stays text": a value `<img src=x onerror="window.__x=1">&"` shows literally in preview, `window.__x` stays undefined, and no `img` appears in the page.
  - "preview never saved": with preview on at record 2:
    - the autosave JSON html contains «First name» and not "Bob";
    - `save('html')` output contains «First name»;
    - copying a chip puts «First name» on the clipboard (text/html and text/plain).
  - "recipients not stored": the autosave JSON has no recipient values at all.
  - "reopen makes chips": opening an .html whose body has `Dear «First name»,` and `<b>«Ci</b><b>ty»</b>` inside one paragraph gives 2 chips. After an autosave reload, the chips are still there.
  - "no chips, no change": a document without « has identical `templateHTML` and `pager.cleanHTML`.
- [ ] **Step 2: Run the checks and expect FAIL.** Start the dev app with `--open=write`, then run `DESK_TEST=1 node tests/write-merge-check.js`.
- [ ] **Step 3: Implement.**
  - Add a Mailings ribbon tab between References and Review, with these groups:
    - Start: "Select recipients" (accept `.xlsx,.xls,.ods,.csv`), loading SheetJS with `loadScript`;
    - Write: "Insert field" (a menu of the fields);
    - Preview: a "Preview results" toggle with ◀ ▶ and an "N of M" label;
    - Finish: a "Finish & merge" menu. Task 3 fills it; for now it is disabled.
  - Read the CSV through SheetJS too.
  - Show the recipient status line in the ribbon group.
  - Style chips with a grey background and no caret inside.
- [ ] **Step 4: Run all four Write checks (merge, track-changes, write-pages, summarize) and `npm test`.** All should be OK, except write-pages' known "copies on every sheet". Stop the dev app by PID.
- [ ] **Step 5: Commit** "Write mail merge: recipients, fields and preview".

### Task 3: Finish & merge, and saving fields to .docx

**Files:**
- Modify: `write.html` (`saveDocx` around line 744 and the Finish menu)
- Modify: `tests/write-merge-check.js`

**Interfaces:**
- Consumes: `mergeData`, `templateHTML`, `chipsFromText`, `Merge.missingFields`.
- Produces:
  - `mergedDocx() -> Promise<void>`, which downloads "<docname> — merged.docx";
  - `printMerged() -> Promise<void>`.
  - Both share `mergedCopies(onProgress) -> Promise<string[]>`. It returns one HTML string per record, built from `templateHTML(page)` with:
    - tracked changes resolved (del dropped, ins unwrapped);
    - each chip replaced by an escaped text node holding the value.
  - It yields to the event loop every 200 records and calls `onProgress(done, total)`, which shows "Merging… 1200 of 5000" in the status line.
  - `saveDocx` is refactored so its body-to-paragraphs conversion is callable on any root element: `docxChildren(root: Element) -> Paragraph[]`. Template save and merged save share it.

- [ ] **Step 1: Write failing checks:**
  - "template docx has MERGEFIELD": `save('docx')` of a page holding chip `First name` gives a `word/document.xml` (unzip with JSZip in the test) that contains `MERGEFIELD` and `First name` and shows `«First name»`. A bold chip's field run has `<w:b/>`. A chip inside `ins` is saved as plain «First name» text.
  - "docx reopen gives chips": opening that .docx through the app's open path gives a `.mf[data-field="First name"]`.
  - "merged docx": with 3 records:
    - the merged document.xml has 3 `w:sectPr` (one per section);
    - every section's `pgNumType` has `start="1"`;
    - the values Ann, Bob and Cy each appear once;
    - there is no `MERGEFIELD`, and no `«` in the merged text;
    - each section references the header and footer.
  - "template untouched": after Finish, `templateHTML(page)` and the autosave JSON are byte-equal to what they were before.
  - "tracked resolved": the template has `<del>old</del><ins>new</ins>`. The merged text contains "new", does not contain "old", and has no `w:ins`/`w:del`.
  - "missing field warning": a chip `Phone` that is not among the fields shows the warning "These fields are not in the recipient list: Phone" once, and merges as empty.
  - "markup in values stays text" (outputs): the hostile value appears literally in the merged XML (escaped), and in the print container's `textContent` with no `img`.
  - "print merged": `printMerged()`, with `window.print` stubbed in the test, fills a print-only container with 3 copies. Every copy after the first has a forced page break before it. The container is emptied after printing. In non-print media, the page shows no copies.
  - "5,000 rows merge": with a 5,000-row CSV, `mergedDocx()` finishes in under 30 s. A `setTimeout(0)` probe started during the merge fires within 500 ms, and progress text appears at least twice.
  - "Finish disabled with no recipients".
- [ ] **Step 2: Run the checks and expect FAIL.**
- [ ] **Step 3: Implement.**
  - Use the docx library's `SimpleMailMergeField`. Check its constructor in `vendor/docx.umd.js`.
  - Build merged sections by passing `docxChildren` of each copy, parsed into a detached element, into its own `sections[]` entry. Each entry uses the template's properties, `pageNumbers: { start: 1 }`, and the same headers and footers.
  - The print container is a `#mergePrint` element. It is hidden on screen, shown under `@media print` while `#page` and the sheets are hidden, and each copy gets `break-before: page`.
- [ ] **Step 4: Run all Write checks and `npm test`.** All should be OK (with the known write-pages exception). Stop the dev app.
- [ ] **Step 5: Commit** "Write mail merge: finish to .docx and print".
- [ ] **Step 6 (controller, after the final review):** rebuild with `node vendor.js && npx electron-builder --win nsis`. Ask before closing a running Desk. Install, then confirm that `merge.js` is in the installed app.asar.
