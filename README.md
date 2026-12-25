# Desk

**A free, open-source office suite for Windows. No ads, no telemetry, and an optional Claude panel.**

[![Download for Windows](https://img.shields.io/badge/Download-Windows%20installer-2b579a?style=for-the-badge)](https://github.com/Yashsingh831/DeskTool/releases/latest)
[![MIT licence](https://img.shields.io/badge/Licence-MIT-2f855a?style=for-the-badge)](LICENSE)

![Typing in Desk Write, changing a number in Desk Grid so its chart updates, and paging through slides in Desk Show](docs/images/demo.gif)

> [!WARNING]
> **Try Desk on copies of your files first.** Desk saves over the file you opened, and it can't keep everything from
> Microsoft Office files. When it spots something it can't keep, it tells you and asks before saving over the file, but
> it doesn't catch everything. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for the full list.

## The three apps

### Desk Write: documents

Opens .docx, .doc, .html, .txt, .md and .rtf. Saves .docx and PDF. Has real page layout, tables, comments, track
changes, citations and mail merge.

![Desk Write with a trip plan open, showing headings, a bullet list and a table](docs/images/write.png)

### Desk Grid: spreadsheets

Opens and saves .xlsx, .xlsm and .csv, and keeps fonts, colours, borders, conditional formatting, dropdown lists, filters
and frozen panes in Excel files. Has formulas, charts, sorting and summary tables.

![Desk Grid with a small sales table and a column chart](docs/images/grid.png)

### Desk Show: presentations

Opens and saves .pptx. Has themes, charts, diagrams, video and audio, transitions and animations.

![Desk Show editing a slide with bullet points and a chart](docs/images/show.png)

Files open and save in place, like a normal desktop app. Desk adds itself to Explorer's "Open with" menu for
.docx, .xlsx, .xlsm and .pptx, but never makes itself the default app.

An optional **Claude** panel can draft, rewrite and explain your content. It works only after you connect it
([see below](#connecting-claude)). The apps work fully without it.

## Install

1. Download the installer from the [latest release](https://github.com/Yashsingh831/DeskTool/releases/latest).
2. Run it. The installer isn't code-signed, so Windows SmartScreen will warn you. Choose **More info**, then
   **Run anyway** if you're happy to continue. You can also [build it yourself](#build-the-installer).

Found a problem? [Open an issue](https://github.com/Yashsingh831/DeskTool/issues) and say which app and file type it was.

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

This writes `dist/Desk Setup 1.0.2.exe`. The installer is not code-signed, so Windows SmartScreen will warn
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
| `formula.js`, `pager.js`, `merge.js`, `citations.js`, `macros.js`, `diagram.js`, `xlsxcharts.js`, `xlsxstyles.js`, `xlsxrules.js` | Engines used by the apps |
| `*.test.js` | Unit tests |
| `tests/` | Checks that drive a running app |
| `docs/superpowers/` | Design notes and build plans for each feature |
| `installer.nsh` | Installer additions ("Open with" entries) |

## Third-party code

Desk bundles SheetJS Community Edition (Apache-2.0), mammoth (BSD-2-Clause), docx (MIT), PptxGenJS (MIT),
JSZip (MIT) and Electron (MIT). `npm run vendor` collects the licence texts
of the bundled libraries, and the installer puts them next to the app as `resources/THIRD-PARTY-LICENSES.txt`.

## Licence

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 [Yash Singh](https://github.com/Yashsingh831), who created Desk.

You can use, change, share and sell this code. Keep the copyright and licence notice in every copy.

### Using the name

This is a request about the name and icons, and doesn't limit what the licence allows you to do with the code:

- If you publish a modified version, please give it its own name and icon instead of "Desk" or "DeskTool".
- Please don't suggest that Yash Singh made or approved your version.
- A line such as "Based on Desk by Yash Singh" with a link to this repository is welcome.
