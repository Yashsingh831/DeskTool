# File fixes: wider lossy warning, linked drops and "Open with", small fixes

Follow-up to roadmap item 10 (linked files). Approved in conversation on 2026-12-24 ("Okay fix these").

## Why
Three known limits of linked files can lose work or surprise the user:
- Ctrl+S over a .xlsx or .docx can silently remove content Desk never loaded.
- A file dropped on a window or opened with Explorer's "Open with" is not linked (dropping does nothing today).
- A handful of small rough edges listed in the file-links finish report.

## Goals
1. **Wider lossy warning.** On opening a .xlsx/.xlsm (Grid) or .docx (Write), look in the package for parts the importer does not keep. If any are found, call `link.lossy()` and say once: "Desk can't keep these parts of this file: <list>. Saving over it will remove them." The existing R8 prompt then asks before the first in-place save. Only parts the importer really drops are listed (each checked against the import code); a plain file with nothing dropped must not warn.
   - Grid candidates: data validation, conditional formatting, pivot tables, tables (ListObjects), comments/notes, pictures (not charts), hyperlinks, defined names, sheet protection.
   - Write candidates: comments, footnotes/endnotes, text boxes, embedded objects, SmartArt, content controls, equations.
2. **"Open with" and double-click.** The installer registers Desk for .docx, .xlsx, .xlsm and .pptx (it adds Desk to "Open with"; Windows keeps the user's default unless they choose Desk). A path on the command line (first start or second instance) opens in the app its extension belongs to, linked, through the same path as a Recent click (so the unsaved-work prompt applies).
3. **Drop to open.** Dropping a document file anywhere on a Write, Grid or Show window opens it the same way. The preload takes the path with `webUtils.getPathForFile` and sends it to main itself; the page never sees a path and no page-callable API takes a path. Main accepts only an absolute path to an existing file whose extension maps to an app: Write docx/html/htm/txt/doc/md/rtf, Grid xlsx/xlsm/xls/ods/csv/.grid.json, Show pptx/.show.json. Other drops (pictures onto Show, text into Write) keep working as today.
4. **Small fixes.**
   - Save tooltips say what Save does now: "Save (Ctrl+S). A new document is saved as .docx" (.xlsx/.xlsm in Grid, .pptx in Show). No Microsoft product names.
   - New gives a clean title (no unsaved dot).
   - Write mail-merge preview does not mark the document unsaved.
   - Home: a Recent button is disabled while its open runs (no double load); the message clears on the next click; after a gone entry is removed, focus moves to the next entry (or the list heading).
   - A recent file whose drive is not there (drive root missing) stays in the list with "The drive this file is on isn't available."

## Non-goals
Keeping the dropped parts on save (a separate, bigger project); content hashing; ACL-preserving saves; browser-fallback polish.

## Anti-goals
No path reaches a page. No silent overwrite. Desk never makes itself the default app without the user's choice.

## Approaches
- Lossy: (A) detect unsupported parts at open and warn — chosen, small; (B) preserve unknown parts on save — far larger, deferred.
- Drop: (A) preload listener sends the dropped file's path — chosen, the page gets no path API; (B) a page-callable `openPath(path)` — rejected, any page code could then read any file by path.
- Open with: ProgIDs (`Desk.<ext>`) and `OpenWithProgids` values written by installer.nsh, plus argv handling (ruling R2). electron-builder `fileAssociations` was dropped: it writes the extension's (default) value, which can make Desk the default app.
