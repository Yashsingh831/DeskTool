# Linked Files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Documents stay linked to the file they were opened from or first saved to. Ctrl+S saves in place. Desk warns before overwriting a file that changed on another device, and the home page lists recent files.

**Architecture:**
- **files.js (main process):** a new module that holds every path, dialog and fs operation. Each window gets opaque link ids, and a `recent.json` in userData keys entries by random keys.
- **preload.js:** exposes `window.deskFiles`.
- **common.js:** gets one shared renderer helper, `FileLink`, which owns the bar, the title, dirty state, the focus check and autosave relinking.
- **Each app** supplies only `load(name, buffer)` and `bytes(ext)` hooks.

**Tech Stack:** Electron 33 (ipcMain, dialog, fs/promises, os), plain JS, node tests, CDP checks.

**Spec:** docs/superpowers/specs/2026-12-23-file-links-design.md

## Global Constraints

- **Linkable formats.** Write: `.docx`. Grid: `.xlsx`, `.xlsm`, `.grid.json`. Show: `.pptx`, `.show.json`. Every other format opens unlinked, and its Save goes through Save as. A plain `.json` is not linkable.
- **Renderer never sends a path.** Main validates every argument. Link ids are per window (per webContents) and die with it. Recent keys are random (`crypto.randomUUID()`).
- **Saves are atomic.** Write `<dir>/.<name>.desk-tmp-<random>`, then rename it over the target. On error, delete the temp file and leave the original untouched.
- **Never overwrite a changed file.** A save to a linked file first compares the file's current `{size, mtimeMs}` with the stamp recorded at open or last save. On a mismatch, or if the file is gone, it writes nothing and returns the conflict.
- **Bar text, verbatim:**
  - `This file was changed on another device or app.` with buttons `Reload` and `Keep mine`;
  - `This file was moved or deleted.` with button `Save as`.
- **Copy name:** `<name> (my copy).<ext>`, then `<name> (my copy 2).<ext>` and so on, until a name is free.
- **Conflict-copy notice, verbatim:** `Another version of this file was kept next to it: <file name>.` It matches the sibling `<base>-<os.hostname()>[-<n>].<ext>`, case-insensitive.
- **Title:** `<file name>` followed by ` •` while unsaved, then ` — Desk Write|Grid|Show`. An unlinked document shows its docname instead of the file name.
- **Status text after a linked save:** `Saved to <file name>`.
- **Recent list:** at most 20 entries, newest first, one per path. The renderer sees `{key, name, folder, app, when}` only.
- **Read cap:** 512 MB. A larger file gives `This file is larger than 512 MB.`
- **Browser fallback:** without `window.deskFiles`, today's pickFile/download behaviour is unchanged.
- **Test hooks stay out of normal runs.** The dialog hook exists only when `DESK_TEST=1` (like `test:pdf`).
- **Untouched:**
  - the exports (PDF, .txt, .html, .doc, .csv, merged letters);
  - the autosave keys `desk.write`, `desk.grid` and `desk.show`;
  - the macro bar and prompts.
  
  The link goes under its own key, `<KEY>.link`, never inside the book, deck or document JSON.
- **No new dependencies.** No Microsoft names or logos in the UI. Never touch or commit CLAUDE.md. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Ctrl+S on a dirty document whose file changed on disk:** nothing is written, the bar shows, and the document stays dirty. (Task 1 unit test, Task 2 CDP check.)
2. **Restart where the autosave links to a file changed while Desk was closed:** the bar shows on startup, and Reload brings in the disk version, writing the unsaved work to `(my copy)` first. (Task 2 CDP check.)
3. **The write fails** (the file is read-only, or locked by another program): a message names the problem, the original bytes are intact, no temp file is left, and the document stays dirty. (Task 1 unit test.)
4. **The linked file was renamed or deleted:** the `moved or deleted` bar shows, Save becomes Save as, and nothing crashes. (Task 1 unit test, Task 2 CDP check.)
5. **Names with spaces, unicode and dots** (`Q1 plan v2 — ü.grid.json`): the linkable check, copy naming and the title are all correct. (Task 1 unit test.)

---

### Task 1: Main-side file links (files.js, IPC, preload)

**Files:**
- Create: `files.js`, `files.test.js`
- Modify: `main.js` (call `require('./files').register()` and replace the page-title handler), `preload.js`, `package.json` (add `files.test.js` to `test`, and `files.js` to `build.files`)

**Interfaces:**
- **Produces the pure functions, exported for tests:**
  - `linkable(app: 'write'|'grid'|'show', fileName) -> {ext} | null`, where ext is `'docx'|'xlsx'|'xlsm'|'grid.json'|'pptx'|'show.json'`;
  - `stamp(path) -> Promise<{size, mtimeMs} | null>`, with null when the file is missing;
  - `writeAtomic(path, bytes) -> Promise<void>`;
  - `copyName(path) -> Promise<string>`;
  - `findConflictCopy(path, host) -> Promise<string | null>`, which returns a file name;
  - `Recent(file)` with `add(path, app) -> key`, `list() -> [{key, name, folder, app, when}]`, `path(key)`, `remove(key)`.
- **Produces `window.deskFiles`.** Every method returns a Promise.
  - `open(app) -> {id|null, name, ext, buffer: ArrayBuffer, key, size, mtimeMs, conflictCopy} | null`
    - It shows the open dialog filtered to the app's accepted extensions: Write `.docx,.html,.htm,.txt,.doc,.md,.rtf`; Grid `.xlsx,.xlsm,.xls,.ods,.csv,.json`; Show `.pptx,.json`.
    - `id` is null when the file isn't linkable.
  - `save({id, name, ext, buffer, as, copy}) -> {id, name, key, size, mtimeMs} | {conflict: 'changed'|'gone'} | {error: string} | null`
    - Without `id`, or with `as`: a Save dialog with `defaultPath` = documents/`name.ext`. `null` means cancelled.
    - With `copy`: writes to `copyName()` next to the linked file and relinks the id to it.
  - `check(id) -> 'same'|'changed'|'gone'`
  - `reload(id) -> {name, ext, buffer, size, mtimeMs} | {conflict:'gone'}`, which re-stamps the link.
  - `relink(key, size, mtimeMs) -> {id, name, ext, state: 'same'|'changed'|'gone'} | null`
  - `recent() -> list`
  - `openRecent(key) -> {ok} | {error}`, which opens or focuses the app's window and sends it `file:incoming`.
  - `onIncoming(fn)`, where fn receives the same shape as `open()` returns.
  - `setTitle(text)`
- **Test only** (`DESK_TEST=1`): `window.deskTest.nextDialog(pathOrNull)`. It sets the result of the next open or save dialog.

- [ ] **Step 1: Write the failing tests** in `files.test.js`, using `node:assert` and a temp dir from `fs.mkdtempSync(os.tmpdir()+'/desk-files-')`.
  - **linkable:**
    - `linkable('grid','Q1 plan v2 — ü.grid.json').ext === 'grid.json'`;
    - `linkable('grid','a.json') === null`;
    - `linkable('write','A.DOCX').ext === 'docx'`;
    - `linkable('show','x.show.json').ext === 'show.json'`;
    - `linkable('write','a.txt') === null`.
  - **writeAtomic:**
    - writes the bytes, and no `.desk-tmp-` file remains in the dir;
    - on a read-only target, it rejects, the original bytes are unchanged, and no temp file remains (Review Focus 3).
  - **copyName:**
    - `a.docx` gives `a (my copy).docx`;
    - once that file exists, it gives `a (my copy 2).docx`;
    - `b.grid.json` gives `b (my copy).grid.json`.
  - **stamp:** gives `null` for a missing file, and a different `mtimeMs` or `size` after a rewrite with different bytes (set the mtime explicitly with `fs.utimesSync`).
  - **findConflictCopy:**
    - with a sibling `r-PCNAME.xlsx`: `findConflictCopy(dir+'/r.xlsx','pcname') === 'r-PCNAME.xlsx'`;
    - `r-PCNAME-2.xlsx` also matches;
    - `r-final.xlsx` does not match.
  - **Recent:**
    - 21 adds keep 20;
    - re-adding a path moves it to the front, with no duplicate;
    - `list()` entries have no `path` property;
    - `remove(key)` drops the entry;
    - the list persists across a new `Recent(file)` on the same file.
  - **A link-level save with a conflict, tested without Electron:**
    - export `saveLinked(link, bytes) -> {conflict}|stamp`, where `link = {path, stamp}`;
    - after an external rewrite, `saveLinked` returns `{conflict:'changed'}` and the file holds the external bytes (Review Focus 1);
    - after a delete, it returns `{conflict:'gone'}` (Review Focus 4).

- [ ] **Step 2: Run them to see them fail.** Run `node files.test.js`. Expected: it fails because the module is missing.

- [ ] **Step 3: Implement `files.js`.**
  - **The pure functions** above, plus `saveLinked`.
  - **`register()`** wires ipcMain handlers named `files:open`, `files:save`, `files:check`, `files:reload`, `files:relink`, `files:recent`, `files:openRecent` and `files:setTitle`.
    - Links live in a `Map` keyed by `webContents.id`, cleared on `destroyed`.
    - The app comes from `BrowserWindow.fromWebContents(e.sender).deskApp`.
    - Validate every argument: the id must be a string in this window's map; ext and app must be from the lists; `buffer` must be an ArrayBuffer or Uint8Array; name must be at most 200 characters, with no path separators.
    - Read with a size check first (Global Constraints read cap).
    - `openRecent` needs main.js's `openWindow`: `register({ openWindow })` receives it. When the window's page has loaded, it sends `file:incoming` with the open result; if the window already exists, it sends immediately after focusing.
    - Every linked open or save calls `recent.add`.
  - **The test hook:** when `process.env.DESK_TEST === '1'`, `files:testNextDialog` sets the next dialog result.
  - **main.js `page-title-updated`:** keep `preventDefault`. `files:setTitle` calls `win.setTitle(String(text).slice(0, 300))`.
  - **preload.js:** add `deskFiles` as in Interfaces. `onIncoming` uses `ipcRenderer.on('file:incoming', (_e, f) => fn(f))`. Add `nextDialog` to `deskTest` only under DESK_TEST.

- [ ] **Step 4: Run the tests.** Run `npm test`. Expected: all suites pass, including `files.test.js`.

- [ ] **Step 5: Commit** with the message `File links: main-side links, atomic saves, recent list`.

### Task 2: Shared FileLink helper, and Grid wired to it

**Files:**
- Modify: `common.js`, `grid.html`
- Create: `tests/file-links-check.js` (CDP, same style as `tests/grid-macro-check.js`)

**Interfaces:**
- **Consumes:** `window.deskFiles` and `deskTest.nextDialog` from Task 1.
- **Produces (common.js):** `FileLink(opts)`. `opts` holds:
  - `app`;
  - `key`, the autosave KEY;
  - `docname`, the input element;
  - `load(name, buffer)`, which loads the document as Open does and must not count as a user edit;
  - `bytes(ext) -> Promise<ArrayBuffer|Uint8Array>`;
  - `defaultExt`.

  It returns:
  - `open() -> Promise<{name, buffer, linked}|null>`: uses `pickFile` without deskFiles, and records the link, stamps and conflict-copy notice;
  - `save({as, ext}) -> Promise<boolean>`;
  - `dirty()`: called from the app's `changed()`;
  - `linked() -> boolean`.

  On creation it hooks focus (`check`), `onIncoming`, and the startup relink from `localStorage[KEY+'.link'] = {key, size, mtimeMs}`.
  - **The bar** is a `role="status"` strip above the grid, with the Global Constraints text, rebuilt with textContent and buttons only.
  - **Reload:** if the document is dirty, first `save({copy:true})`. That relinks the document to the copy, so reload the original by `relink`ing the original's key. Then `load()`.
  - **Keep mine:** sets a flag so the next save uses `copy:true`.
  - **Gone:** Save means Save as.
  - **Failure:** `{error}` gives `say('Save', 'Could not save the file: ' + error)` and leaves the document dirty.

- [ ] **Step 1: Write the failing CDP checks** in `tests/file-links-check.js` for Grid. They use a temp dir under the scratchpad, `deskTest.nextDialog`, and Node `fs` on the test side to change files behind Desk's back.
  - **Save as, then save in place:**
    - Save → dialog → `t.xlsx` is written;
    - the title is `t.xlsx — Desk Grid`;
    - an edit makes the title end ` • — Desk Grid`;
    - Ctrl+S writes in place, with no dialog consumed, and the status is `Saved to t.xlsx`.
  - **Changed on disk while dirty:**
    - rewrite `t.xlsx` from Node, edit, then Ctrl+S;
    - the file holds Node's bytes, the bar shows the changed text, and the title still has `•` (Review Focus 1);
    - Keep mine, then Ctrl+S: `t (my copy).xlsx` exists and the title shows it.
  - **Reload:** Reload brings in the disk version (a cell value set by Node through SheetJS, or a known fixture).
  - **Restart with a changed file:** reload the page with the autosave linked to a file changed in between. The bar shows on startup (Review Focus 2).
  - **Deleted file:** after deleting it, focusing the window shows `This file was moved or deleted.`, and Save goes to the dialog (Review Focus 4).
  - **Unlinked formats:** opening a `.csv` gives no link, and Save uses the dialog.
  - **Conflict copy:** opening `r.xlsx` with a sibling `r-<hostname>.xlsx` shows the conflict-copy notice.

- [ ] **Step 2: Run it to see it fail.** Launch the dev app (`DESK_TEST=1 … --open=grid --remote-debugging-port=9223`), then run `node tests/file-links-check.js grid`. Expected: FAIL (`FileLink` is not defined).

- [ ] **Step 3: Implement `FileLink` in common.js, and wire Grid.**
  - **Open:** `openFile` uses `link.open()`.
  - **Save buttons:** the ribbon Save, the quick-access Save and Ctrl+S call `link.save({})`.
  - **Save as items** for `.xlsx`, `.xlsm` and the Grid file call `link.save({as:true, ext})`.
  - **`bytes(ext)`:** `xlsxBytes(ext)`, or `JSON.stringify(book)` for `grid.json`.
  - **Keep in `save(kind)`:** the .xlsm prompt, and `.csv`/PDF exports as they are.
  - **`changed()`** calls `link.dirty()`, but not during load.
  - **Leave alone:** drag-drop open and the AI open path stay unlinked (`openBuffer`).
  - **New workbook** clears the link.

- [ ] **Step 4: Run the checks.** Run `node tests/file-links-check.js grid`, and also `grid-macro-check`, `xsheet-check`, `xlsx-charts-check`, `summarize-check` and `npm test`. Expected: all OK.

- [ ] **Step 5: Commit** with the message `File links: shared helper, Grid saves in place`.

### Task 3: Write and Show wired to FileLink

**Files:**
- Modify: `write.html`, `show.html`, `tests/file-links-check.js` (add `write` and `show` modes)

**Interfaces:**
- **Consumes:** `FileLink` from Task 2.
- **Write:** `bytes('docx')` is what `saveDocx()` builds today (citeZip and the rest). `load` goes through `openDoc`'s existing buffer path; factor out `openBytes(name, buffer)`.
- **Show:** `bytes('pptx')` comes from `savePptx`, and `bytes('show.json')` from `deckJson()`. `load` uses `openDeck`'s buffer path; factor out `openDeckBytes(name, buffer)`.
- **New doc and New presentation** clear the link. Merge and print exports stay downloads.

- [ ] **Step 1: Add failing checks** in `write` and `show` modes:
  - Save as, then Ctrl+S in place, with the title and `•`;
  - changed on disk, which shows the bar and writes nothing;
  - Reload while dirty, which writes `(my copy)` and then loads the disk version;
  - opening a `.txt` (Write) gives no link.
- [ ] **Step 2: Run them to see them fail.** Run `node tests/file-links-check.js write` and `… show`. Expected: FAIL.
- [ ] **Step 3: Wire both apps.**
- [ ] **Step 4: Run the checks.** Run both modes, the Grid mode again, and `write-pages-check`, `write-cite-check`, `write-merge-check`, `track-changes-check`, `pptx-import-check`, `show-media-check`, `show-diagram-check` and `npm test`. Expected: all OK.
- [ ] **Step 5: Commit** with the message `File links: Write and Show save in place`.

### Task 4: Recent files on the home page, and docs

**Files:**
- Modify: `index.html`, `KNOWN_ISSUES.md`, `tests/file-links-check.js` (add a `home` mode)

**Interfaces:**
- **Consumes:** `deskFiles.recent()` and `openRecent(key)`, and the app's `onIncoming` (already hooked by FileLink).

- [ ] **Step 1: Add a failing check in `home` mode.**
  - After Grid has saved `t.xlsx`, open `index.html`. It lists `t.xlsx` with its folder and Grid.
  - Clicking it opens Grid with the file linked.
  - A deleted entry gives `This file is no longer there.` and drops out of the list.
- [ ] **Step 2: Run it to see it fail.**
- [ ] **Step 3: Implement the Recent section.**
  - Under the app cards, put a heading `Recent` and a list of buttons. Show it only when `window.deskFiles` exists and the list isn't empty. Build it with textContent, and make it keyboard reachable.
  - Update the footer and lead text to say files save to the Documents folder.
  - **KNOWN_ISSUES.md:** add these lines:
    - the changed-elsewhere check needs the OneDrive app running to see other devices' changes;
    - dropped files and Explorer "Open with" aren't linked;
    - the warning compares size and time, not content.
- [ ] **Step 4: Run the checks.** Run all modes of `tests/file-links-check.js` and `npm test`. Expected: OK.
- [ ] **Step 5: Commit** with the message `File links: recent files on the home page`.

### Task 5 (controller): Rebuild and install

- [ ] Run `node vendor.js && npx electron-builder --win nsis`.
- [ ] Check whether Desk.exe is running, and ask before closing it.
- [ ] Install silently. Check that `files.js` is in app.asar.
