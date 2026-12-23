# Known issues

- Grid .xlsm: VBA is kept byte for byte with its code names and its signatures (legacy, Agile and V3), but the round trip has only been checked by file structure, not in Excel.
- Linked files: the changed-elsewhere check needs the OneDrive app running to see other devices' changes.
- Linked files: files dropped onto a window, and Explorer "Open with", are not linked.
- Linked files: the changed-elsewhere warning compares size and time, not content.
- Linked files: saving replaces the file by rename, so it drops the file's Windows permissions (ACLs) and alternate data streams.
- Linked files: the "parts Desk couldn't open" warning only covers losses the importers report; opening a .docx can drop more than is reported.
