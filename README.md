# Desk

Desk is a desktop office suite for Windows. It has three apps:

- **Desk Write** for documents (opens .docx, .doc, .html, .txt, .md and .rtf; saves .docx and PDF)
- **Desk Grid** for spreadsheets (.xlsx, .xlsm, .csv)
- **Desk Show** for presentations (.pptx)

Files open and save in place, like a normal desktop app. Desk adds itself to Explorer's "Open with" menu for
.docx, .xlsx, .xlsm and .pptx, but never makes itself the default app.

An optional **Claude** panel can draft, rewrite and explain your content. It works only after you connect it
(see below). The apps work fully without it.

What Desk can and cannot keep from Office files is listed in [KNOWN_ISSUES.md](KNOWN_ISSUES.md). When a file has parts
Desk can't keep, Desk names them when you open it and asks before saving over the file.

## Run it from source

You need Node.js 20 or later on Windows.

```powershell
npm install
npm start
```

`npm start` copies the file libraries into `vendor/` and starts Desk with Electron.

## Build the installer

```powershell
npm run dist
```

This writes `dist/Desk Setup 1.0.0.exe`. The installer is not code-signed, so Windows SmartScreen will warn
the first time it runs.

## Tests

```powershell
npm test
```

`npm test` runs the unit tests. The checks in `tests/` drive a running Desk window through the Chrome
DevTools protocol. Each one explains at the top how to start it. **Run them only against a dev copy started
with `DESK_TEST=1` and a throwaway `--user-data-dir`.** They replace the open document and write test files.

## Connecting Claude

Open the Claude panel and choose **Connection…**. There are two ways to connect:

- **Claude subscription.** Desk uses the Claude Code app already signed in on your PC. Desk never sees your
  password or tokens.
- **API key.** Desk keeps the key in its own profile folder, encrypted by Windows for your user account. The key
  stays in Desk's main process and never reaches the pages. Desk also accepts the `ANTHROPIC_API_KEY`
  environment variable.

Nothing is sent to Claude until you ask the panel for something. Only the document you are working on is sent.

## Privacy and safety

- Desk has no telemetry and no ads, and makes no network requests except to Claude when you use the panel.
- Documents are treated as untrusted input. Macros in .xlsm files are kept for saving but never run.
- Pages never see file paths. All file access goes through the main process.

## Project layout

| Path | What it is |
| --- | --- |
| `main.js`, `files.js`, `ai.js`, `preload.js` | Electron main process: windows, file access, Claude connection |
| `index.html`, `write.html`, `grid.html`, `show.html` | The home page and the three apps |
| `common.js`, `common.css` | Shared ribbon, dialogs, linked files and Claude panel |
| `formula.js`, `pager.js`, `merge.js`, `citations.js`, `macros.js`, `diagram.js`, `xlsxcharts.js` | Engines used by the apps |
| `*.test.js` | Unit tests |
| `tests/` | Checks that drive a running app |
| `docs/superpowers/` | Design notes and build plans for each feature |
| `installer.nsh` | Installer additions ("Open with" entries) |

## Third-party code

Desk bundles SheetJS Community Edition (Apache-2.0), mammoth (BSD-2-Clause), docx (MIT), PptxGenJS (MIT),
JSZip (MIT) and Electron (MIT). Each one's licence comes with its package in `node_modules`.

## Licence

MIT. See [LICENSE](LICENSE).
