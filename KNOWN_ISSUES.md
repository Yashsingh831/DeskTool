# Known issues

- Grid .xlsm: VBA is kept byte for byte with its code names and its signatures (legacy, Agile and V3), but the round trip has only been checked by file structure, not in Excel.
- Linked files: the changed-elsewhere check needs the OneDrive app running to see other devices' changes.
- Installer: Desk adds itself to "Open with" for .docx, .xlsx, .xlsm and .pptx (its own Desk.<ext> classes and OpenWithProgids, never the type's default); the registry entries were checked on an installed build, but "Open with" has not been tried by hand from Explorer, nor an upgrade over an older install.
- Linked files: the changed-elsewhere warning compares size and time, not content.
- Linked files: saving replaces the file by rename, so it drops the file's Windows permissions (ACLs) and alternate data streams.
- Linked files: opening a .xlsx/.xlsm in Grid now names parts its import drops and asks before the first save over the file: conditional formatting, data validation, filters, links, named ranges, pictures, pivot tables, shapes, sheet protection and tables. A .docx in Write: charts, comments, diagrams, embedded objects, endnotes, equations, footnotes, headers and footers, and text boxes. Still not warned: Grid drops fonts, fills, borders and alignment (styles beyond number formats), and threaded comments become plain notes; Write drops content-control wrappers (their text is kept) and formatting mammoth does not read, and only the document body is checked for the parts above.
- Linked files: a file dropped or sent with "Open with" waits until the last session's link is restored. If that file sits on a drive that is slow to answer (an offline network drive), the new file opens only after Windows gives up on the old one, with no message meanwhile.
