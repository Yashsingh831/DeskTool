# Files that stay linked, with a changed-elsewhere warning (roadmap item 10)

Status: approved by the user on 2026-12-23 ("Run").

## Why

The user works on more than one device, and the files sync through the OneDrive app. Desk already saves into OneDrive. Its Documents folder is `C:\Users\<user>\OneDrive\Documents`, and the Save dialog opens there (`app.getPath('documents')`, main.js `will-download`). So "save to OneDrive" needs no Microsoft sign-in.

What's missing:

- **Desk forgets which file it opened.** Open reads a copy (`pickFile`), and Save always downloads a new file through a Save as dialog. The work in progress lives only in each app's localStorage autosave.
- **So it can't warn you about changes.** With no file to watch, Desk can't tell you that a file changed on another device, and two devices can quietly overwrite each other.

## Goals

1. **Linked files.** Opening a file, or saving one for the first time, links the document to that file on disk. After that, Ctrl+S and Save write straight back to it, with no dialog.
   - Linking applies only to each app's main formats:
     - Write: .docx
     - Grid: .xlsx, .xlsm, .grid.json
     - Show: .pptx, .show.json
   - Every other format opens unlinked, and its Save goes through Save as. This covers .txt/.html/.doc/.md, .csv/.xls/.ods and drag-dropped files.
2. **File name and unsaved changes are shown.** The window title shows the linked file name, followed by `•` while there are unsaved changes. The status text says where the file was saved.
3. **Save as** still asks. It starts in Documents (OneDrive\Documents here) and links to the file you pick. Exports (PDF, .txt, .html, .csv) stay unlinked downloads, as today.
4. **Recent files.** The Desk home page lists recently used linked files, with name, folder and app, at most 20. Clicking one opens it in its app.
5. **Changed-elsewhere check.**
   - **What Desk compares:** the file's size and last-changed time, noted when it opens or saves the file.
   - **When it checks:**
     - when the window gets focus;
     - before every save;
     - when an autosaved document is restored at startup. This is the main case: you edited on another device while Desk was closed.
   - **On a mismatch,** a bar shows: "This file was changed on another device or app." It has two buttons:
     - **Reload** loads the file from disk. If there are unsaved changes, they are first written next to it as `<name> (my copy).<ext>`, so nothing is lost.
     - **Keep mine** means the next save writes your version as `<name> (my copy).<ext>` next to the original, never over it, and the document then links to that copy.
   - **While the bar is up,** Save never overwrites the file.
   - **If the file has gone** (moved or deleted), the bar says "This file was moved or deleted." Save then goes through Save as.
6. **OneDrive conflict copies.** When a file opens, Desk looks for a sibling named `<name>-<this PC's name>.<ext>` (optionally with `-<n>`), which is how OneDrive names its conflict copies. If there is one, a notice names it.
7. **Autosave stays** as crash recovery on this computer. It also remembers the link, so a restored document is still linked, and checked as in goal 5.
8. **The browser version** (no Electron) keeps today's behaviour: pickFile and download.

## Non-goals

- Signing in to Microsoft, the OneDrive web API, or syncing Desk itself. The OneDrive app does the syncing.
- Real-time co-editing, and merging two versions.
- Telling whether the OneDrive app is running. This is noted to the user.
- Linking dropped files or "open with Desk" from Explorer.
- An Open recent list inside each app; only the home page has one.

## Anti-goals (failure even if it works)

- **Silent overwrite.** Desk must never write over a file that changed since it was read, without the user choosing Reload or Keep mine first.
- **A half-written file after a crash or full disk.** Saves write a temporary file in the same folder and then rename it over the original.
- **Page code that can read or write any path.** The renderer never sends a path. Main gives each window opaque link ids, and only for paths the user picked in a dialog or that are in main's own recent list.
- **Losing unsaved work on Reload.**

## Approaches

- **A: chosen.** Main-process file links over IPC, using Electron dialogs and fs, with the OneDrive app doing the sync. This is small and works offline. The changed-elsewhere check is a stat comparison.
- **B: Microsoft Graph and the OneDrive API, with sign-in.** It would need an Azure app registration, OAuth, a network connection and token storage. It would duplicate what the OneDrive app already does, and it breaks the no-paid-services, privacy-first goal.
- **C: keep downloads and only remember the folder.** This can't detect changes or save in place, so it fails goals 1 and 5.

## Constraints

- **Security:** contextIsolation, sandbox and no nodeIntegration stay. New preload API: `window.deskFiles`. Every file operation is checked in main, link ids are per window, and `recent.json` lives in userData. Opened files are still treated as untrusted input; the existing parsers are unchanged.
- **No new dependencies.**
- **Unchanged:** existing exports, autosave keys, and everything else for unlinked documents.
- **No Microsoft names or logos in the UI.** "OneDrive" may appear only as the folder name in a path.

## Left to the builder

- **Who builds the save bytes:** each app's existing save code stays where it is (citeZip/docx, xlsxBytes, pptx, json). Wire it in with the smallest change.
- **The title:** how main lets the page set it. Today `page-title-updated` is prevented.
- **Exact limits:** the file size cap for reading through IPC (it must cover Show's 200 MB media), and how temporary files are named.
- **Tests:** `node` unit tests for the main-side file logic (a temp dir, conflict detection, the `(my copy)` naming, the conflict-copy pattern), plus CDP checks per app for Ctrl+S in place and the bar.
