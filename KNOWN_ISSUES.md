# Known issues

- Grid .xlsm: VBA is kept byte for byte with its code names and its signatures (legacy, Agile and V3), but the round trip has only been checked by file structure, not in Excel.
- Linked files: the changed-elsewhere check needs the OneDrive app running to see other devices' changes.
- Linked files: files dropped onto a window, and Explorer "Open with", are not linked.
- Linked files: the changed-elsewhere warning compares size and time, not content.
- Linked files: saving replaces the file by rename, so it drops the file's Windows permissions (ACLs) and alternate data streams.
- Linked files: opening a .xlsx/.xlsm in Grid now names parts its import drops and asks before the first save over the file: conditional formatting, data validation, links, named ranges, pictures, pivot tables, shapes, sheet protection and tables. A .docx in Write: charts, comments, diagrams, embedded objects, endnotes, equations, footnotes and text boxes. Still not warned: Grid drops fonts, fills, borders and alignment (styles beyond number formats), and threaded comments become plain notes; Write drops the file's headers and footers, content-control wrappers (their text is kept) and formatting mammoth does not read, and only the document body is checked for the parts above.
