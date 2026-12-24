// Drives a running Desk window (--remote-debugging-port=9223) over CDP: linked files (save in place, the
// changed-elsewhere bar, Reload, Keep mine, restart, a deleted file, unlinked formats, conflict copies, drop and "Open with").
// DESTRUCTIVE: replaces the open document, reloads the page, writes files into a temp folder.
// Only run it against a dev app started with DESK_TEST=1 and a throwaway profile, never the installed Desk:
//   DESK_TEST=1 electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/file-links-check.js grid|write|show|home      (FL_DIR=<folder> picks where the files go)
// `home` starts from a Grid window and opens the home page itself: set DESK_EXE (electron.exe) and DESK_PROFILE (the --user-data-dir above).
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with DESK_TEST=1 and a scratch --user-data-dir (see header).'); process.exit(2); }
const fs = require('fs'), os = require('os'), path = require('path');
const XLSX = require('../vendor/xlsx.full.min.js'), JSZip = require('../vendor/jszip.min.js');
const APP = process.argv[2] || 'grid';
if (!['grid', 'write', 'show', 'home'].includes(APP)) { console.error('Usage: file-links-check.js grid|write|show|home'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
const DIR = fs.mkdtempSync(path.join(process.env.FL_DIR || os.tmpdir(), 'desk-links-'));
const P = n => path.join(DIR, n);
let fails = 0, ws, nid = 0; const pend = new Map();
const cdp = (method, params = {}) => { const id = ++nid; const p = new Promise(r => pend.set(id, r)); ws.send(JSON.stringify({ id, method, params })); return p; };
const ev = async expr => {
  const m = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text);
  return m.result.result.value;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const check = async (name, expr, want) => { try { eq(name, await ev(expr), want); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
const press = async (key, modifiers = 0) => {
  const code = 'Key' + key.toUpperCase();
  await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers });
};
const ctrlS = async () => { await ev(`wrap.focus(); 0`); await press('s', 2); };
const waitFor = async expr => { for (let i = 0; i < 150; i++) { try { if (await ev(expr)) return true; } catch {} await sleep(40); } return false; };
const dialog = p => ev(`deskTest.nextDialog(${JSON.stringify(p)})`);
const dlgMsg = `(document.querySelector('dialog[open] .msg')?.textContent || '')`;
const closeDialogs = () => ev(`document.querySelectorAll('dialog[open]').forEach(d => d.close()); 0`);
const barText = `(() => { const b = document.querySelector('.filebar'); return b && !b.hidden ? b.querySelector('span').textContent : ''; })()`;
const barClick = label => ev(`[...document.querySelectorAll('.filebar button')].find(b => b.textContent === ${JSON.stringify(label)}).click(); 0`);
const edit = (ref, v) => ev(`snapshot(); setCell(${JSON.stringify(ref)}, ${JSON.stringify(v)}); changed(); 0`);
const focusWin = () => ev(`window.dispatchEvent(new Event('focus')); 0`);
// A workbook written behind Desk's back; `pad` makes it a different size from what Desk saw.
const writeXlsx = (p, a1, pad = 0) => {
  const ws = XLSX.utils.aoa_to_sheet([[a1], ...Array.from({ length: pad }, (_, i) => [null, null, 'row ' + i])]), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  fs.writeFileSync(p, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
};
const cellOf = (p, ref) => XLSX.read(fs.readFileSync(p)).Sheets.Sheet1[ref]?.v ?? null;
const CHANGED = 'This file was changed on another device or app.', GONE = 'This file was moved or deleted.';
const LOSSY = "This file has parts Desk couldn't open. Saving over it will remove them.";
const dlgButtons = `[...document.querySelectorAll('dialog[open] button')].map(b => b.textContent)`;
const dlgClick = label => ev(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === ${JSON.stringify(label)}).click(); 0`);
const reloader = ready => async () => { await cdp('Page.reload'); await sleep(300); if (!(await waitFor(ready))) throw new Error('page did not reload (FileLink missing?)'); };
// Text of one part of a zip (.docx/.pptx) with the tags taken out, and the same file with that text replaced.
const zipText = async (p, part) => (await (await JSZip.loadAsync(fs.readFileSync(p))).file(part).async('string')).replace(/<[^>]+>/g, '');
const zipReplace = async (p, part, from, to) => {
  const z = await JSZip.loadAsync(fs.readFileSync(p)), x = await z.file(part).async('string');
  if (!x.includes(from)) throw new Error(`${part} has no ${from}`);
  z.file(part, x.split(from).join(to));
  fs.writeFileSync(p, await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
};

// A small workbook written by hand: a number format, a merge and a column width (all of which Grid reads; the
// styles part also has a bold font and a fill, used only when `styled`), plus `sheetTail` (XML after sheetData) and `wbTail` (XML after sheets) for parts Grid drops.
const handXlsx = async (p, { sheetTail = '', wbTail = '', extra = {}, styled = false } = {}) => {
  const z = new JSZip(), S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  z.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${S}" xmlns:r="${R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>${wbTail}</workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`);
  z.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${S}"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="2" applyFont="1" applyFill="1" applyNumberFormat="1"/></cellXfs></styleSheet>`);
  z.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${S}" xmlns:r="${R}"><cols><col min="1" max="1" width="20" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" s="${styled ? 2 : 1}"><v>1.5</v></c><c r="B1" t="inlineStr"><is><t>plain</t></is></c></row></sheetData><mergeCells count="1"><mergeCell ref="B2:C2"/></mergeCells>${sheetTail}</worksheet>`);
  for (const [k, v] of Object.entries(extra)) z.file(k, v);
  fs.writeFileSync(p, await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
};
const KEEP_START = "Desk can't keep these parts of this file: ";
// Drop and "Open with" both end in openPathInApp; checks reach it through the DESK_TEST hook (a real drop's path is out of reach of CDP).
const openPath = p => ev(`deskTest.openPath(${JSON.stringify(p)})`);
const pages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(t => t.type === 'page');
const handDocx = async (p, text, extra = {}) => {
  const z = new JSZip(), W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  for (const [k, v] of Object.entries(extra)) z.file(k, v);
  fs.writeFileSync(p, await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
};
// A real drag of a file onto the middle of element #id (Chromium hands the preload the file's path).
const drag = async (id, file) => {
  const [x, y] = await ev(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: [file], dragOperationsMask: 1 } });
};
// An open dialog (unsaved work) is answered with its primary button.
const answerOpen = async () => { if (await ev(`!!document.querySelector('dialog[open] .primary')`)) await ev(`document.querySelector('dialog[open] .primary').click(); 0`); };

async function connect(app) {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && t.url.endsWith(app + '.html'));
  if (!page) throw new Error(`no ${app}.html window found`);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Page.enable');
}

(async () => {
  await connect(APP === 'home' ? 'grid' : APP);
  await ({ grid, write, show, home })[APP]();
  fs.rmSync(DIR, { recursive: true, force: true });
  console.log(fails ? `\n${fails} FAILED` : '\nall file link checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });

async function grid() {
  const ready = `typeof link === 'object' && Array.isArray(book?.sheets)`;
  const reload = reloader(ready);
  await ev(`localStorage.removeItem('desk.grid.link'); localStorage.removeItem('desk.grid'); 0`);
  await reload();
  await check('FileLink is defined', `typeof FileLink`, 'function');
  await check('fresh page: unlinked, docname title', `[link.linked(), document.title]`, [false, 'Book1 — Desk Grid']);

  // ---- Save as, then save in place ----
  await edit('A1', 'one');
  await dialog(P('t.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 't.xlsx — Desk Grid'`);
  eq('save: t.xlsx written through the dialog', fs.existsSync(P('t.xlsx')) && cellOf(P('t.xlsx'), 'A1'), 'one');
  await check('save: linked, title is the file name', `[link.linked(), document.title, $('saved').textContent]`, [true, 't.xlsx — Desk Grid', 'Saved to t.xlsx']);
  await edit('A2', 'two');
  await check('edit: title marks unsaved', `document.title`, 't.xlsx • — Desk Grid');
  await dialog(P('sentinel.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 't.xlsx — Desk Grid'`);
  eq('Ctrl+S: written in place, no dialog', [cellOf(P('t.xlsx'), 'A2'), fs.existsSync(P('sentinel.xlsx'))], ['two', false]);
  await sleep(700); // the autosave debounce must not hide the save status
  await check('Ctrl+S: status names the file', `$('saved').textContent`, 'Saved to t.xlsx');

  // ---- changed on disk while dirty: nothing written, bar, still dirty ----
  writeXlsx(P('t.xlsx'), 'from node', 20);
  const nodeBytes = fs.readFileSync(P('t.xlsx'));
  await edit('A3', 'three');
  await ctrlS();
  await waitFor(`${barText} !== ''`);
  eq('changed: the file keeps the other bytes', Buffer.compare(fs.readFileSync(P('t.xlsx')), nodeBytes), 0);
  await check('changed: bar text and buttons', `[${barText}, [...document.querySelectorAll('.filebar button')].map(b => b.textContent), document.querySelector('.filebar').getAttribute('role')]`, [CHANGED, ['Reload', 'Keep mine'], 'status']);
  await check('changed: still unsaved', `document.title`, 't.xlsx • — Desk Grid');
  await barClick('Keep mine');
  await check('Keep mine: bar gone', barText, '');
  await ctrlS();
  await waitFor(`document.title === 't (my copy).xlsx — Desk Grid'`);
  eq('Keep mine + Ctrl+S: copy written, original untouched', [fs.existsSync(P('t (my copy).xlsx')) && cellOf(P('t (my copy).xlsx'), 'A3'), Buffer.compare(fs.readFileSync(P('t.xlsx')), nodeBytes)], ['three', 0]);
  await check('Keep mine + Ctrl+S: linked to the copy', `[document.title, $('saved').textContent]`, ['t (my copy).xlsx — Desk Grid', 'Saved to t (my copy).xlsx']);

  // ---- Reload brings in the disk version ----
  writeXlsx(P('t (my copy).xlsx'), 'reloaded', 5);
  await focusWin();
  await waitFor(`${barText} !== ''`);
  await check('focus: changed bar', barText, CHANGED);
  await barClick('Reload');
  await waitFor(`S().cells.A1 === 'reloaded'`);
  await check('Reload: disk version, clean, bar gone', `[S().cells.A1, S().cells.A3 ?? null, document.title, ${barText}]`, ['reloaded', null, 't (my copy).xlsx — Desk Grid', '']);

  // ---- restart with unsaved work and a file changed meanwhile ----
  await edit('B1', 'unsaved work');
  await sleep(800); // autosave
  writeXlsx(P('t (my copy).xlsx'), 'changed while closed', 30);
  await reload();
  await waitFor(`${barText} !== ''`);
  await check('restart: bar on startup, still unsaved', `[${barText}, document.title, S().cells.B1]`, [CHANGED, 't (my copy).xlsx • — Desk Grid', 'unsaved work']);
  await barClick('Reload');
  await waitFor(`S().cells.A1 === 'changed while closed'`);
  const kept = P('t (my copy) (my copy).xlsx');
  eq('restart Reload: unsaved work kept in a (my copy) first', fs.existsSync(kept) && cellOf(kept, 'B1'), 'unsaved work');
  await sleep(800); // the link record comes back with the autosave of the reloaded book
  await check('restart Reload: disk version, linked to the original', `[S().cells.B1 ?? null, document.title, ${barText}, JSON.parse(localStorage.getItem('desk.grid.link')).dirty]`, [null, 't (my copy).xlsx — Desk Grid', '', false]);

  // ---- deleted file: bar on focus, Save goes to the dialog ----
  fs.unlinkSync(P('t (my copy).xlsx'));
  await focusWin();
  await waitFor(`${barText} !== ''`);
  await check('deleted: gone bar', `[${barText}, [...document.querySelectorAll('.filebar button')].map(b => b.textContent)]`, [GONE, ['Save as']]);
  await dialog(P('moved.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 'moved.xlsx — Desk Grid'`);
  eq('deleted: Save went through the dialog', fs.existsSync(P('moved.xlsx')) && cellOf(P('moved.xlsx'), 'A1'), 'changed while closed');
  await check('deleted: linked to the new file, bar gone', `[document.title, ${barText}]`, ['moved.xlsx — Desk Grid', '']);

  // ---- an unlinked format: .csv ----
  fs.writeFileSync(P('c.csv'), 'x,y\n1,2\n');
  await dialog(P('c.csv'));
  await check('csv: opens unlinked', `openBook().then(r => [r.linked, link.linked(), S().cells.B2, document.title])`, [false, false, '2', 'c — Desk Grid']);
  await check('csv: no link kept', `localStorage.getItem('desk.grid.link')`, null);
  await dialog(P('c-saved.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 'c-saved.xlsx — Desk Grid'`);
  eq('csv: Save went through the dialog', fs.existsSync(P('c-saved.xlsx')), true);

  // ---- a linked .grid.json ----
  await dialog(P('g.grid.json'));
  await check('Save as Grid file: linked', `save('json').then(ok => [ok, document.title])`, [true, 'g.grid.json — Desk Grid']);
  await edit('C1', 'json');
  await ctrlS();
  await waitFor(`document.title === 'g.grid.json — Desk Grid'`);
  eq('grid.json: saved in place', JSON.parse(fs.readFileSync(P('g.grid.json'), 'utf8')).sheets[0].cells.C1, 'json');

  // ---- concurrent saves: Ctrl+S key repeat runs one save at a time; no false bar after our own save ----
  await edit('C2', 'twice');
  await check('two saves at once: one runs', `(async () => { const p = Promise.all([save(), save()]); window.dispatchEvent(new Event('focus')); const r = await p; await new Promise(q => setTimeout(q, 300)); return [r.filter(Boolean).length, ${barText}, document.title]; })()`, [1, '', 'g.grid.json — Desk Grid']);

  // ---- a clean Reload whose load fails keeps the stale book from overwriting the other version ----
  fs.writeFileSync(P('g.grid.json'), '{"sheets":5}');
  await focusWin();
  await waitFor(`${barText} !== ''`);
  await barClick('Reload');
  await waitFor(`${dlgMsg} !== ''`);
  await check('bad reload: the error is shown', dlgMsg, 'Could not open the file: This is not a Grid file.');
  await closeDialogs();
  await check('bad reload: bar still up', barText, CHANGED);
  await ctrlS();
  await sleep(500);
  eq('bad reload + Ctrl+S: the other version is intact', fs.readFileSync(P('g.grid.json'), 'utf8'), '{"sheets":5}');
  await check('bad reload + Ctrl+S: bar, still unsaved state kept', barText, CHANGED);

  // ---- an unlinked open forgets the last link's format ----
  await dialog(P('c.csv'));
  await check('csv after a Grid file: unlinked', `openBook().then(r => r.linked)`, false);
  await dialog(P('c2'));
  await ctrlS();
  await waitFor(`document.title === 'c2.xlsx — Desk Grid'`);
  eq('csv after a Grid file: Save asks for .xlsx', [fs.existsSync(P('c2.xlsx')), fs.existsSync(P('c2.grid.json'))], [true, false]);

  // ---- a linked .xlsx whose book has macros from Excel: Ctrl+S asks first ----
  const ASK = "This workbook has macros from Excel. An .xlsx file can't keep them. Save as .xlsm instead?";
  await ev(`book.vba = 'AAAA'; 0`);
  await edit('D2', 'vba');
  await ev(`wrap.focus(); 0`); await press('s', 2);
  await waitFor(`${dlgMsg} !== ''`);
  await check('vba in a linked .xlsx: the .xlsm prompt', dlgMsg, ASK);
  const c2Before = fs.readFileSync(P('c2.xlsx'));
  await dialog(P('sentinel2.xlsx'));
  await ev(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === 'Save as .xlsx without macros').click(); 0`);
  await waitFor(`document.title === 'c2.xlsx — Desk Grid'`);
  eq('…without macros: saved in place, no dialog', [Buffer.compare(fs.readFileSync(P('c2.xlsx')), c2Before) !== 0, fs.existsSync(P('sentinel2.xlsx'))], [true, false]);
  await ev(`wrap.focus(); 0`); await press('s', 2);
  await waitFor(`${dlgMsg} !== ''`);
  await dialog(P('c2m'));
  await ev(`document.querySelector('dialog[open] .primary').click(); 0`);
  await waitFor(`document.title === 'c2m.xlsm — Desk Grid'`);
  eq('…Save as .xlsm: asked where, wrote an .xlsm', fs.existsSync(P('c2m.xlsm')), true);
  // the gone bar's Save as asks the same question, never writing an .xlsx without the macros silently
  await dialog(P('v.xlsx'));
  await ev(`window.__p = save('xlsx'); 0`);
  await waitFor(`${dlgMsg} !== ''`);
  await ev(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === 'Save as .xlsx without macros').click(); 0`);
  await waitFor(`document.title === 'v.xlsx — Desk Grid'`);
  fs.unlinkSync(P('v.xlsx'));
  await focusWin();
  await waitFor(`${barText} === ${JSON.stringify(GONE)}`);
  await barClick('Save as');
  await waitFor(`${dlgMsg} !== ''`);
  await check('gone + VBA: the bar\'s Save as shows the .xlsm prompt', dlgMsg, ASK);
  await dialog(P('v2'));
  await ev(`document.querySelector('dialog[open] .primary').click(); 0`);
  await waitFor(`document.title === 'v2.xlsm — Desk Grid'`);
  eq('gone + VBA: saved as .xlsm', [fs.existsSync(P('v2.xlsm')), fs.existsSync(P('v2.xlsx'))], [true, false]);
  await ev(`delete book.vba; 0`);

  // ---- New forgets the last link's format ----
  await dialog(P('g2.grid.json'));
  await ev(`save('json')`);
  await ev(`window.__new = newBook(); 0`);
  await waitFor(`!!document.querySelector('dialog[open] .primary')`);
  await ev(`document.querySelector('dialog[open] .primary').click(); 0`);
  await ev(`__new`);
  await dialog(P('nb'));
  await check('New after a Grid file: Save asks for .xlsx', `save().then(ok => [ok, document.title])`, [true, 'nb.xlsx — Desk Grid']);

  // ---- conflict copy notice ----
  writeXlsx(P('r.xlsx'), 'r');
  writeXlsx(P(`r-${os.hostname()}.xlsx`), 'other');
  await dialog(P('r.xlsx'));
  await ev(`window.__open = openBook(); 0`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('conflict copy: notice', dlgMsg, `Another version of this file was kept next to it: r-${os.hostname()}.xlsx.`);
  await closeDialogs();
  await check('conflict copy: still opened and linked', `__open.then(r => [r.linked, S().cells.A1, document.title])`, [true, 'r', 'r.xlsx — Desk Grid']);

  // ---- undo past an Open or a Reload unlinks: Save must not write the older book over the file ----
  const rBytes = fs.readFileSync(P('r.xlsx'));
  await ev(`wrap.focus(); 0`); await press('z', 2);
  await dialog(P('undo-open.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 'undo-open.xlsx — Desk Grid'`);
  eq('undo Open + Ctrl+S: dialog, r.xlsx untouched', [fs.existsSync(P('undo-open.xlsx')), Buffer.compare(fs.readFileSync(P('r.xlsx')), rBytes)], [true, 0]);
  await dialog(P('r.xlsx'));
  await ev(`openBook()`);
  await closeDialogs(); // the conflict-copy notice again
  writeXlsx(P('r.xlsx'), 'r reloaded', 8);
  const r2Bytes = fs.readFileSync(P('r.xlsx'));
  await focusWin();
  await waitFor(`${barText} !== ''`);
  await barClick('Reload');
  await waitFor(`S().cells.A1 === 'r reloaded'`);
  await ev(`wrap.focus(); 0`); await press('z', 2);
  await check('undo Reload: older book back, unlinked', `[S().cells.A1, link.linked()]`, ['r', false]);
  await dialog(P('undo-reload.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 'undo-reload.xlsx — Desk Grid'`);
  eq('undo Reload + Ctrl+S: dialog, r.xlsx keeps the disk version', [fs.existsSync(P('undo-reload.xlsx')), Buffer.compare(fs.readFileSync(P('r.xlsx')), r2Bytes)], [true, 0]);

  // ---- a macro run marks the document unsaved ----
  await ev(`book.macros = [{ name: 'M', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'D1' }, { op: 'type', raw: 'm' }] }]; 0`);
  await check('macro run: unsaved', `Promise.resolve(runMacro('M')).then(r => [r.ok, link.isDirty(), document.title])`, [true, true, 'undo-reload.xlsx • — Desk Grid']);

  // ---- New workbook clears the link ----
  await ev(`window.__new = newBook(); 0`);
  await waitFor(`!!document.querySelector('dialog[open] .primary')`);
  await ev(`document.querySelector('dialog[open] .primary').click(); 0`);
  await ev(`__new`);
  await check('New: unlinked', `[link.linked(), localStorage.getItem('desk.grid.link')]`, [false, null]);

  // ---- R9: the link record is written only with a successful autosave of the same document ----
  await edit('A1', 'X');
  await sleep(800);
  writeXlsx(P('b.xlsx'), 'B');
  await ev(`window.__si = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'desk.grid') throw new Error('full'); return __si.call(this, k, v); }; 0`);
  await dialog(P('b.xlsx'));
  await ev(`openBook().then(() => 0)`);
  await sleep(800); // the autosave of b fails
  await ev(`Storage.prototype.setItem = __si; 0`);
  await reload();
  await check('failed autosave + restart: X shown, not linked to b.xlsx', `[S().cells.A1, link.linked(), localStorage.getItem('desk.grid.link')]`, ['X', false, null]);
  await dialog(P('s.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 's.xlsx — Desk Grid'`);
  await sleep(800);
  await edit('A9', 'late');
  const [rec, hasLate] = await ev(`save().then(() => [JSON.parse(localStorage.getItem('desk.grid.link')), JSON.parse(localStorage.getItem('desk.grid')).sheets[0].cells.A9 === 'late'])`);
  eq('save before the autosave: the record never gets ahead of the autosaved book', !rec || hasLate || rec.mtimeMs !== fs.statSync(P('s.xlsx')).mtimeMs, true);
  await sleep(800);
  await check('…and the autosave then writes it', `!!JSON.parse(localStorage.getItem('desk.grid.link'))`, true);

  // ---- a save in progress when New runs: no dialog, the new book is not linked ----
  await edit('A2', 'more');
  const sBytes = fs.readFileSync(P('s.xlsx'));
  await ev(`window.__fb = fileBytes; window.fileBytes = async e => { await new Promise(r => setTimeout(r, 700)); return __fb(e); }; 0`);
  await dialog(P('sentinel3.xlsx'));
  await ev(`window.__s = save(); 0`);
  await confirmNew('newBook');
  await check('save during New: dropped', `__s`, false);
  await ev(`window.fileBytes = __fb; 0`);
  await sleep(300);
  eq('save during New: no dialog, s.xlsx untouched', [fs.existsSync(P('sentinel3.xlsx')), Buffer.compare(fs.readFileSync(P('s.xlsx')), sBytes)], [false, 0]);
  await check('Save tooltip', `(ribbon.show('File'), [...document.querySelectorAll('[title]')].some(b => b.title.startsWith('Save (Ctrl+S). A new document is saved as .xlsx, or .xlsm')))`, true);
  await check('save during New: the new book is unlinked', `[link.linked(), document.title]`, [false, 'Book1 — Desk Grid']);

  // ---- a Recent click asks before replacing unsaved work ----
  await edit('A1', 'dirty');
  const recentKey = `deskFiles.recent().then(l => l.find(e => e.name === 's.xlsx').key)`;
  await ev(`${recentKey}.then(k => deskFiles.openRecent(k)).then(() => 0)`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('recent over unsaved work: asks', dlgMsg, 'Changes you have not saved to a file will be replaced.');
  await ev(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === 'Cancel').click(); 0`);
  await sleep(300);
  await check('…Cancel keeps the work', `[S().cells.A1, link.linked()]`, ['dirty', false]);
  await ev(`${recentKey}.then(k => deskFiles.openRecent(k)).then(() => 0)`);
  await waitFor(`${dlgMsg} !== ''`);
  await ev(`document.querySelector('dialog[open] .primary').click(); 0`);
  await waitFor(`document.title === 's.xlsx — Desk Grid'`);
  await check('…Open opens it linked', `[S().cells.A1, link.linked()]`, ['X', true]);

  // ---- parts Grid's import drops: named on open, and the first save over the file asks ----
  const askOnSave = async () => { await ctrlS(); await waitFor(`${dlgMsg} !== ''`); return ev(`[${dlgMsg}, ${dlgButtons}]`); };
  await handXlsx(P('plain.xlsx'), { wbTail: '<definedNames><definedName name="_xlfn.XLOOKUP" hidden="1">#NAME?</definedName></definedNames>' }); // a newer function's name: Excel's own
  await dialog(P('plain.xlsx'));
  await ev(`openBook()`); await sleep(300);
  await check('plain .xlsx (number format, merge, width; a bold font and a fill nothing uses): opens with no message', `[link.linked(), ${dlgMsg}, S().cells.A1]`, [true, '', '1.5']);
  await edit('A3', 'p');
  await ctrlS();
  await waitFor(`document.title === 'plain.xlsx — Desk Grid'`);
  eq('plain .xlsx + Ctrl+S: saved in place, no prompt', [await ev(dlgMsg), cellOf(P('plain.xlsx'), 'A3')], ['', 'p']);
  // Styling Grid can't keep: named on open, and the first save over the file asks.
  await handXlsx(P('styled.xlsx'), { styled: true });
  const styledBytes = fs.readFileSync(P('styled.xlsx'));
  await dialog(P('styled.xlsx'));
  await ev(`openBook()`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('styled .xlsx: styling named on open', dlgMsg, KEEP_START + 'fonts and text colors, cell fill colors. Saving over it will remove them.');
  await closeDialogs();
  await edit('A3', 's');
  await sleep(300);
  eq('styled .xlsx + Ctrl+S: asks first', await askOnSave(), [LOSSY, ['Cancel', 'Save as a new file', 'Save over it']]);
  await dlgClick('Cancel'); await sleep(300);
  eq('styled .xlsx + Cancel: the file is untouched', Buffer.compare(fs.readFileSync(P('styled.xlsx')), styledBytes), 0);
  // Which styling counts: only what a cell, row or column uses, and only what looks different.
  { const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', F = '<font><sz val="11"/><name val="Calibri"/></font>';
    const lost = ({ font = F, fill = '<fill><patternFill patternType="solid"/></fill>', border = '<border><left/></border>', xf = '<xf/>', cell = '<row r="1"><c r="A1" s="1"/></row>', cols = '', strings = '' }) => ev(`stylesLost(${JSON.stringify(`<styleSheet ${S}><fonts>${F}${font}</fonts><fills><fill><patternFill patternType="none"/></fill>${fill}</fills><borders><border/>${border}</borders><cellXfs><xf/>${xf}</cellXfs></styleSheet>`)}, ${JSON.stringify(`<worksheet ${S}>${cols}<sheetData>${cell}</sheetData></worksheet>`)}, ${JSON.stringify(strings)}).filter(([f]) => f).map(([, n]) => n)`);
    const [FONT, FILL, BORDER, ALIGN] = ['fonts and text colors', 'cell fill colors', 'borders', 'alignment and text wrapping'];
    const red = '<font><color rgb="FFFF0000"/><sz val="11"/><name val="Calibri"/></font>', line = '<border><left style="thin"/></border>';
    for (const [name, o, want] of [
      ['nothing', {}, []], ['a font', { font: red, xf: '<xf fontId="1"/>' }, [FONT]], ['a fill', { xf: '<xf fillId="1"/>' }, [FILL]],
      ['a border', { border: line, xf: '<xf borderId="1"/>' }, [BORDER]], ['an empty border', { xf: '<xf borderId="1"/>' }, []],
      ['centered', { xf: '<xf><alignment horizontal="center"/></xf>' }, [ALIGN]], ['wrapped', { xf: '<xf><alignment wrapText="1"/></xf>' }, [ALIGN]],
      ['default alignment', { xf: '<xf><alignment horizontal="general" vertical="bottom" wrapText="0"/></xf>' }, []],
      ['formats no cell uses', { font: red, border: line, xf: '<xf fontId="1" fillId="1" borderId="1"><alignment horizontal="center"/></xf>', cell: '<row r="1"><c r="A1"/></row>' }, []],
      ['the same font listed twice', { font: '<font><name val="Calibri"/><family val="2"/><b val="0"/><sz val="11"/></font>', xf: '<xf fontId="1"/>' }, []],
      ['a whole row', { xf: '<xf fillId="1"/>', cell: '<row r="1" s="1" customFormat="1"/>' }, [FILL]], ['a whole column', { xf: '<xf fillId="1"/>', cell: '', cols: '<cols><col min="1" max="1" style="1"/></cols>' }, [FILL]],
      ['bold inside a cell', { strings: `<sst ${S}><si><r><rPr><b/></rPr><t>x</t></r></si></sst>` }, [FONT]],
    ]) eq('styling: ' + name, await lost(o), want);
  }
  await handXlsx(P('dv.xlsx'), {
    sheetTail: '<autoFilter ref="A1:A2"/><conditionalFormatting sqref="A1"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>1</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="list" sqref="A2"><formula1>"a,b"</formula1></dataValidation></dataValidations>',
    wbTail: '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Sheet1!$A$1:$A$2</definedName><definedName name="Rate">Sheet1!$A$1</definedName></definedNames>',
    extra: { 'xl/pivotTables/pivotTable1.xml': '<pivotTableDefinition/>' },
  });
  const dvBytes = fs.readFileSync(P('dv.xlsx'));
  await dialog(P('dv.xlsx'));
  await ev(`openBook()`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('dropped parts: named on open', dlgMsg, KEEP_START + 'conditional formatting, data validation, filters, named ranges, pivot tables. Saving over it will remove them.');
  await closeDialogs();
  await edit('A3', 'd');
  eq('dropped parts + Ctrl+S: asks first', await askOnSave(), [LOSSY, ['Cancel', 'Save as a new file', 'Save over it']]);
  // A drop while that save prompt is open: the open cannot run now, and says so instead of doing nothing.
  const msgs = `[...document.querySelectorAll('dialog[open] .msg')].map(m => m.textContent)`, lastDlg = `[...document.querySelectorAll('dialog[open]')].at(-1)`;
  await openPath(P('plain.xlsx'));
  await waitFor(`${msgs}.length === 2`);
  await ev(`${lastDlg}.querySelector('.primary').click(); 0`);
  await waitFor(`${msgs}.includes('Desk is busy with a save. Open the file again when it is done.')`);
  await check('drop during a save prompt: says it is busy, file not opened', `[${msgs}.at(-1), document.title.startsWith('dv.xlsx')]`, ['Desk is busy with a save. Open the file again when it is done.', true]);
  await ev(`${lastDlg}.close(); 0`);
  await dlgClick('Cancel');
  await sleep(400);
  eq('dropped parts + Cancel: the file is untouched', Buffer.compare(fs.readFileSync(P('dv.xlsx')), dvBytes), 0);

  // ---- drop / "Open with": bad paths do nothing; a file opens like a Recent click ----
  const n0 = (await pages()).length;
  writeXlsx(P('dropped.xlsx'), 'dropped');
  fs.writeFileSync(P('pic.png'), 'x');
  eq('openPath: a relative path, a folder, a picture, a missing file, a non-string are refused', (await Promise.all(['dropped.xlsx', DIR, P('pic.png'), P('none.xlsx'), 42].map(openPath))).map(r => !!r?.error), [true, true, true, true, true]);
  await sleep(500);
  eq('…and open no window', (await pages()).length, n0);
  await edit('A1', 'unsaved');
  await openPath(P('dropped.xlsx'));
  await waitFor(`${dlgMsg} !== ''`);
  await check('drop over unsaved work: asks', dlgMsg, 'Changes you have not saved to a file will be replaced.');
  await ev(`document.querySelector('dialog[open] .primary').click(); 0`);
  await waitFor(`document.title === 'dropped.xlsx — Desk Grid'`);
  await check('drop: opens linked', `[S().cells.A1, link.linked()]`, ['dropped', true]);
  await edit('A2', 'in place');
  await dialog(P('sentinel4.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 'dropped.xlsx — Desk Grid'`);
  eq('drop + Ctrl+S: saved in place, no dialog', [cellOf(P('dropped.xlsx'), 'A2'), fs.existsSync(P('sentinel4.xlsx'))], ['in place', false]);
  // Two files sent at once: each is opened in turn (no "busy" message); which ends up open depends on which was read first.
  writeXlsx(P('q1.xlsx'), 'q1'); writeXlsx(P('q2.xlsx'), 'q2');
  await ev(`window.__seen = []; new MutationObserver(() => __seen.push(document.title)).observe(document.querySelector('title'), { childList: true }); 0`);
  await Promise.all([openPath(P('q1.xlsx')), openPath(P('q2.xlsx'))]);
  await waitFor(`['q1', 'q2'].every(q => __seen.includes(q + '.xlsx — Desk Grid'))`);
  await sleep(300);
  await check('two files sent at once: both open in turn, no message', `[['q1', 'q2'].every(q => __seen.includes(q + '.xlsx — Desk Grid')), document.title === S().cells.A1 + '.xlsx — Desk Grid', ${dlgMsg}]`, [true, true, '']);
  // A file with two problems: one message that names both.
  await handXlsx(P('two.xlsx'), { sheetTail: '<autoFilter ref="A1:A2"/>', extra: { 'xl/worksheets/sheet1.xml': '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="XFD1"><v>2</v></c></row></sheetData><autoFilter ref="A1:A2"/></worksheet>' } });
  await openPath(P('two.xlsx'));
  await waitFor(`${dlgMsg} !== ''`);
  await sleep(300);
  await check('two problems: one message naming both', `[document.querySelectorAll('dialog[open]').length, /outside Grid/.test(${dlgMsg}), ${dlgMsg}.includes(${JSON.stringify(KEEP_START + 'filters.')})]`, [1, true, true]);
  await closeDialogs();
  // Parts under another XML prefix (x:) are still found.
  { const z = new JSZip(), S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    z.file('xl/workbook.xml', `<x:workbook xmlns:x="${S}"><x:definedNames><x:definedName name="Rate">Sheet1!$A$1</x:definedName></x:definedNames></x:workbook>`);
    z.file('xl/worksheets/sheet1.xml', `<x:worksheet xmlns:x="${S}"><x:sheetData/><x:sheetProtection sheet="1"/><x:autoFilter ref="A1"/><x:hyperlinks/><x:tableParts count="1"/></x:worksheet>`);
    z.file('xl/drawings/drawing1.xml', '<d:wsDr xmlns:d="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"><d:twoCellAnchor><d:pic/></d:twoCellAnchor></d:wsDr>');
    const b64 = (await z.generateAsync({ type: 'nodebuffer' })).toString('base64');
    await check('x: prefix: parts still named', `loadScript(JSZIPLIB).then(() => xlsxLost(Uint8Array.from(atob('${b64}'), c => c.charCodeAt(0))))`, ['filters', 'links', 'named ranges', 'pictures', 'sheet protection', 'tables']); }
  // A .docx sent from the Grid window opens in Write.
  await handDocx(P('fromgrid.docx'), 'hello from grid');
  const gridWs = ws;
  eq('drop .docx on Grid: accepted', await openPath(P('fromgrid.docx')), { ok: true });
  let wOk = false;
  for (let i = 0; i < 100 && !wOk; i++) { try { await connect('write'); wOk = true; } catch { await sleep(100); } }
  if (wOk) {
    await waitFor(`typeof link === 'object' && link !== null && (document.title === 'fromgrid.docx — Desk Write' || !!document.querySelector('dialog[open] .primary'))`);
    await answerOpen();
    await waitFor(`document.title === 'fromgrid.docx — Desk Write'`);
    await check('drop .docx on Grid: Write has it linked', `[document.title, link.linked(), pager.cleanText(page).includes('hello from grid')]`, ['fromgrid.docx — Desk Write', true, true]);
    await cdp('Page.close');
  } else eq('drop .docx on Grid: a Write window opens', false, true);
  ws = gridWs;
  await sleep(500);

  await confirmNew('newBook');
  await sleep(800);
  await reload();
}

// Both document apps: New asks first; this answers it.
const confirmNew = async fn => {
  await ev(`window.__new = ${fn}(); 0`);
  await waitFor(`!!document.querySelector('dialog[open] .primary')`);
  await ev(`document.querySelector('dialog[open] .primary').click(); 0`);
  await ev(`__new`);
};

async function write() {
  const reload = reloader(`typeof link === 'object' && link !== null && !!layout`);
  const W = 'Desk Write', DOC = 'word/document.xml';
  const text = `pager.cleanText(page)`;
  // Types at the end of the last paragraph, as a person would: the browser's own undo sees it.
  const edit = async v => {
    await ev(`page.focus(); { const p = [...page.querySelectorAll('p')].at(-1), r = document.createRange(); r.selectNodeContents(p); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); } 0`);
    await cdp('Input.insertText', { text: ' ' + v });
  };
  const ctrlS = async () => { await ev(`page.focus(); 0`); await press('s', 2); };
  await ev(`localStorage.removeItem('desk.write.link'); localStorage.removeItem('desk.write'); 0`);
  await reload();
  await check('fresh page: unlinked, docname title', `[link.linked(), document.title]`, [false, `Document1 — ${W}`]);

  // ---- Save as, then save in place ----
  await edit('one');
  await check('edit: title marks unsaved', `document.title`, `Document1 • — ${W}`);
  await dialog(P('w.docx'));
  await ctrlS();
  await waitFor(`document.title === 'w.docx — ${W}'`);
  eq('save: w.docx written through the dialog', fs.existsSync(P('w.docx')) && (await zipText(P('w.docx'), DOC)).includes('one'), true);
  await check('save: linked, title is the file name', `[link.linked(), document.title, document.getElementById('saved').textContent]`, [true, `w.docx — ${W}`, 'Saved to w.docx']);
  await edit('two');
  await check('edit: title marks unsaved', `document.title`, `w.docx • — ${W}`);
  await dialog(P('sentinel.docx'));
  await ctrlS();
  await waitFor(`document.title === 'w.docx — ${W}'`);
  eq('Ctrl+S: written in place, no dialog', [(await zipText(P('w.docx'), DOC)).includes('two'), fs.existsSync(P('sentinel.docx'))], [true, false]);
  await sleep(900); // the autosave debounce must not hide the save status
  await check('Ctrl+S: status names the file', `document.getElementById('saved').textContent`, 'Saved to w.docx');

  // ---- changed on disk while dirty: nothing written, bar, still dirty ----
  await zipReplace(P('w.docx'), DOC, 'one', 'from node with more text');
  const nodeBytes = fs.readFileSync(P('w.docx'));
  await edit('three');
  await ctrlS();
  await waitFor(`${barText} !== ''`);
  eq('changed: the file keeps the other bytes', Buffer.compare(fs.readFileSync(P('w.docx')), nodeBytes), 0);
  await check('changed: bar text and buttons', `[${barText}, [...document.querySelectorAll('.filebar button')].map(b => b.textContent)]`, [CHANGED, ['Reload', 'Keep mine']]);
  await check('changed: still unsaved', `document.title`, `w.docx • — ${W}`);

  // ---- Reload while dirty: the work goes to (my copy), then the disk version comes in ----
  await barClick('Reload');
  await waitFor(`${text}.includes('from node')`);
  const copy = P('w (my copy).docx');
  eq('Reload: unsaved work kept in a (my copy) first', fs.existsSync(copy) && (await zipText(copy, DOC)).includes('three'), true);
  await check('Reload: disk version, clean, linked to the original, bar gone', `[${text}.includes('three'), document.title, ${barText}]`, [false, `w.docx — ${W}`, '']);

  // ---- undo after a Reload never brings the older text back while linked ----
  await ev(`page.focus(); 0`); await press('z', 2); await press('z', 2);
  await check('undo after Reload: the reloaded text stays, still linked', `[${text}.includes('from node'), ${text}.includes('three'), link.linked()]`, [true, false, true]);

  // ---- Open a .docx: linked ----
  await dialog(P('w.docx'));
  await check('open .docx: linked', `openDoc().then(r => [r.linked, link.linked(), document.title])`, [true, true, `w.docx — ${W}`]);

  // ---- a .docx whose part scan fails: opens, says it could not check, asks before saving over ----
  // (A real damaged zip entry also stops mammoth, so the scan failure is simulated.)
  await handDocx(P('damaged.docx'), 'still opens');
  await ev(`window.__dl = docxLost; docxLost = async () => { throw new Error('damaged part'); }; 0`);
  await dialog(P('damaged.docx'));
  try { await ev(`openDoc(); 0`); await waitFor(`${dlgMsg} !== ''`); } finally { await ev(`docxLost = __dl; 0`); }
  await check('damaged part: opens, says it could not check', `[${dlgMsg}, ${text}.includes('still opens'), link.linked()]`, ["Desk couldn't check this file for parts it can't keep, so it will ask before saving over it.", true, true]);
  await closeDialogs();
  await edit('d');
  await ctrlS();
  await waitFor(`${dlgMsg} !== ''`);
  await check('damaged part + Ctrl+S: asks first', dlgMsg, LOSSY);
  await dlgClick('Cancel');
  await sleep(300);

  // ---- a .docx dropped (or opened with Desk): linked ----
  fs.copyFileSync(P('w.docx'), P('d.docx'));
  eq('drop .docx: accepted', await openPath(P('d.docx')), { ok: true });
  await waitFor(`document.title === 'd.docx — ${W}' || !!document.querySelector('dialog[open] .primary')`);
  await answerOpen();
  await waitFor(`document.title === 'd.docx — ${W}'`);
  await check('drop .docx: linked', `[link.linked(), document.title]`, [true, `d.docx — ${W}`]);
  await dialog(P('w.docx'));
  await check('…back to w.docx', `openDoc().then(r => [r.linked, document.title])`, [true, `w.docx — ${W}`]);
  // A real drag onto the page of a clean linked document: opens it without a false "not saved" prompt.
  await drag('page', P('d.docx'));
  await waitFor(`document.title === 'd.docx — ${W}' || ${dlgMsg} !== ''`);
  await check('drag .docx onto a clean page: opens, no prompt, text unchanged by the drop', `[${dlgMsg}, document.title, link.linked(), link.isDirty()]`, ['', `d.docx — ${W}`, true, false]);
  await closeDialogs();
  await dialog(P('w.docx'));
  await check('…back to w.docx', `openDoc().then(r => [r.linked, document.title])`, [true, `w.docx — ${W}`]);

  // ---- restart with unsaved work: still linked and unsaved ----
  await edit('four');
  await sleep(900); // autosave
  await reload();
  await waitFor(`link.linked()`);
  await check('restart: linked, still unsaved, no bar', `[document.title, ${barText}, ${text}.includes('four')]`, [`w.docx • — ${W}`, '', true]);

  // ---- a clean Reload whose load fails keeps the bar and never saves over the other version ----
  await ctrlS();
  await waitFor(`document.title === 'w.docx — ${W}'`);
  fs.writeFileSync(P('w.docx'), 'not a zip file');
  await focusWin();
  await waitFor(`${barText} !== ''`);
  await barClick('Reload');
  await waitFor(`${dlgMsg} !== ''`);
  await check('bad reload: the error is shown', `${dlgMsg}.startsWith('Could not open the file')`, true);
  await closeDialogs();
  await check('bad reload: bar still up', barText, CHANGED);
  await ctrlS();
  await sleep(500);
  eq('bad reload + Ctrl+S: the other version is intact', fs.readFileSync(P('w.docx'), 'utf8'), 'not a zip file');
  await check('bad reload + Ctrl+S: bar still up', barText, CHANGED);

  // ---- an unlinked format: .txt ----
  fs.writeFileSync(P('c.txt'), 'hello');
  await dialog(P('c.txt'));
  await check('txt: opens unlinked', `openDoc().then(r => [r.linked, link.linked(), ${text}.trim(), document.title])`, [false, false, 'hello', `c — ${W}`]);
  await check('txt: no link kept', `localStorage.getItem('desk.write.link')`, null);
  await dialog(P('c-saved.docx'));
  await ctrlS();
  await waitFor(`document.title === 'c-saved.docx — ${W}'`);
  eq('txt: Save went through the dialog', fs.existsSync(P('c-saved.docx')), true);

  // ---- Save as .docx from the menu always asks ----
  await dialog(P('as.docx'));
  await check('Save as .docx: asks, links to the new file', `save('docx').then(ok => [ok, document.title])`, [true, `as.docx — ${W}`]);

  // ---- a file with parts Write can't show: the first save over it asks ----
  await ctrlS();
  await waitFor(`document.title === 'as.docx — ${W}'`);
  await sleep(800); // one operation at a time: an Open during that save would be refused
  const lossyDocx = async () => { fs.copyFileSync(P('as.docx'), P('lossy.docx')); await zipReplace(P('lossy.docx'), DOC, '<w:sectPr', '<w:p><w:r><w:rPr><w:b/><w:rPrChange w:id="1" w:author="Ann" w:date="2026-03-04T05:06:00Z"><w:rPr/></w:rPrChange></w:rPr><w:t>bold text</w:t></w:r></w:p><w:sectPr'); };
  await lossyDocx();
  await dialog(P('lossy.docx'));
  await check('lossy: opens linked, with the notice', `openDoc().then(r => [r.linked, /cannot show as changes/.test(${dlgMsg})])`, [true, true]);
  await closeDialogs();
  let lossyBytes = fs.readFileSync(P('lossy.docx'));
  const askOnSave = async () => { await ctrlS(); await waitFor(`${dlgMsg} !== ''`); return ev(`[${dlgMsg}, ${dlgButtons}]`); };
  await edit('five');
  eq('lossy + Ctrl+S: asks first', await askOnSave(), [LOSSY, ['Cancel', 'Save as a new file', 'Save over it']]);
  await dlgClick('Cancel');
  await sleep(400);
  eq('lossy + Cancel: the file is untouched', Buffer.compare(fs.readFileSync(P('lossy.docx')), lossyBytes), 0);
  await check('lossy + Cancel: still unsaved', `document.title`, `lossy.docx • — ${W}`);
  await sleep(900); // autosave
  await reload();
  await waitFor(`link.linked()`);
  eq('lossy after a restart: still asks', (await askOnSave())[0], LOSSY);
  await dialog(P('lossy-new.docx'));
  await dlgClick('Save as a new file');
  await waitFor(`document.title === 'lossy-new.docx — ${W}'`);
  eq('Save as a new file: asked where, the lossy file is untouched', [fs.existsSync(P('lossy-new.docx')), Buffer.compare(fs.readFileSync(P('lossy.docx')), lossyBytes)], [true, 0]);
  await edit('six');
  await ctrlS();
  await waitFor(`document.title === 'lossy-new.docx — ${W}'`);
  await check('the new file: saved in place without asking', `[${dlgMsg}, document.title]`, ['', `lossy-new.docx — ${W}`]);
  await dialog(P('lossy.docx'));
  await ev(`openDoc()`); await closeDialogs();
  await edit('seven');
  await askOnSave();
  await dlgClick('Save over it');
  await waitFor(`document.title === 'lossy.docx — ${W}'`);
  eq('Save over it: written in place', (await zipText(P('lossy.docx'), DOC)).includes('seven'), true);
  await edit('eight');
  await ctrlS();
  await waitFor(`document.title === 'lossy.docx — ${W}'`);
  await check('Save over it: not asked again', dlgMsg, '');
  await lossyDocx(); lossyBytes = fs.readFileSync(P('lossy.docx'));
  await focusWin();
  await waitFor(`${barText} !== ''`);
  await barClick('Reload');
  await waitFor(`${dlgMsg} !== ''`);
  await closeDialogs();
  await waitFor(`link.linked() && ${barText} === ''`);
  await edit('nine');
  eq('Reload of a lossy file: asks again', (await askOnSave())[0], LOSSY);
  await dlgClick('Cancel');
  await sleep(400);
  eq('Reload of a lossy file + Cancel: untouched', Buffer.compare(fs.readFileSync(P('lossy.docx')), lossyBytes), 0);

  // ---- New document clears the link ----
  await confirmNew('newDoc');
  await check('New: unlinked', `[link.linked(), localStorage.getItem('desk.write.link')]`, [false, null]);
  await check('New: no unsaved dot', `[link.isDirty(), document.title]`, [false, `Document1 — ${W}`]);
  await check('Save tooltip', `(ribbon.show('File'), [...document.querySelectorAll('[title]')].some(b => b.title.startsWith('Save (Ctrl+S). A new document is saved as .docx')))`, true);

  // ---- parts Write's import drops: named on open; a plain file with headings and bold opens quietly ----
  fs.copyFileSync(P('as.docx'), P('plain.docx'));
  await zipReplace(P('plain.docx'), DOC, '<w:sectPr', '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Head</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>strong</w:t></w:r></w:p><w:sectPr');
  await dialog(P('plain.docx'));
  await ev(`openDoc()`); await sleep(300);
  await check('plain .docx (heading, bold): opens with no message', `[link.linked(), ${dlgMsg}, /strong/.test(${text})]`, [true, '', true]);
  await edit('ten');
  await ctrlS();
  await waitFor(`document.title === 'plain.docx — ${W}'`);
  eq('plain .docx + Ctrl+S: saved in place, no prompt', [await ev(dlgMsg), (await zipText(P('plain.docx'), DOC)).includes('ten')], ['', true]);
  await sleep(800);
  fs.copyFileSync(P('as.docx'), P('box.docx'));
  await zipReplace(P('box.docx'), DOC, '<w:sectPr', '<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent><w:p><w:r><w:t>boxed</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p><w:sectPr');
  const boxBytes = fs.readFileSync(P('box.docx'));
  await dialog(P('box.docx'));
  await ev(`openDoc()`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('text box: named on open', dlgMsg, KEEP_START + 'text boxes. Saving over it will remove them.');
  await closeDialogs();
  await edit('eleven');
  eq('text box + Ctrl+S: asks first', await askOnSave(), [LOSSY, ['Cancel', 'Save as a new file', 'Save over it']]);
  await dlgClick('Cancel');
  await sleep(400);
  eq('text box + Cancel: the file is untouched', Buffer.compare(fs.readFileSync(P('box.docx')), boxBytes), 0);
  await confirmNew('newDoc');
  await sleep(800);
  fs.copyFileSync(P('as.docx'), P('hdr.docx'));
  { const z = await JSZip.loadAsync(fs.readFileSync(P('hdr.docx'))), rels = 'word/_rels/document.xml.rels';
    z.file('word/header1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Their header</w:t></w:r></w:p></w:hdr>');
    z.file(rels, (await z.file(rels).async('string')).replace('</Relationships>', '<Relationship Id="rIdHdr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>'));
    fs.writeFileSync(P('hdr.docx'), await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })); }
  await dialog(P('hdr.docx'));
  await ev(`openDoc()`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('header: named on open', dlgMsg, KEEP_START + 'headers and footers. Saving over it will remove them.');
  await closeDialogs();
  await confirmNew('newDoc');
  await sleep(800);
  fs.copyFileSync(P('as.docx'), P('logo.docx'));
  { const z = await JSZip.loadAsync(fs.readFileSync(P('logo.docx'))), rels = 'word/_rels/document.xml.rels';
    z.file('word/header1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:drawing/></w:r></w:p></w:hdr>');
    z.file(rels, (await z.file(rels).async('string')).replace('</Relationships>', '<Relationship Id="rIdHdr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>'));
    fs.writeFileSync(P('logo.docx'), await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })); }
  await dialog(P('logo.docx'));
  await ev(`openDoc()`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('picture-only header: named on open', dlgMsg, KEEP_START + 'headers and footers. Saving over it will remove them.');
  await closeDialogs();
  await confirmNew('newDoc');

  // A never-saved draft with only a picture: a dropped file asks before replacing it.
  await ev(`page.innerHTML = '<p><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></p>'; 0`);
  await openPath(P('d.docx'));
  await waitFor(`${dlgMsg} !== ''`);
  await check('picture-only draft + drop: asks', dlgMsg, 'Changes you have not saved to a file will be replaced.');
  await dlgClick('Cancel');
  await sleep(300);
  await check('…Cancel keeps the picture', `[!!page.querySelector('img'), link.linked()]`, [true, false]);
  await ev(`page.innerHTML = '<p><br></p>'; 0`);
  await openPath(P('d.docx'));
  await waitFor(`document.title === 'd.docx — ${W}' || ${dlgMsg} !== ''`);
  await check('blank unlinked page + drop: opens, no prompt', `[${dlgMsg}, document.title]`, ['', `d.docx — ${W}`]);
  await closeDialogs();
  await confirmNew('newDoc');
  await sleep(800);

  // ---- a draft restored after a restart (never saved, so not "unsaved"): a Recent click still asks ----
  await edit('draft');
  await sleep(900);
  await reload();
  await check('draft restored: unlinked, clean, has the text', `[link.linked(), link.isDirty(), page.innerText.includes('draft')]`, [false, false, true]);
  await ev(`deskFiles.recent().then(l => deskFiles.openRecent(l.find(e => e.name === 'as.docx').key)).then(() => 0)`);
  await waitFor(`${dlgMsg} !== ''`);
  await check('draft + Recent: asks', dlgMsg, 'Changes you have not saved to a file will be replaced.');
  await ev(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === 'Cancel').click(); 0`);
  await sleep(400);
  await check('…Cancel keeps the draft', `[page.innerText.includes('draft'), link.linked()]`, [true, false]);

  await confirmNew('newDoc');
  await sleep(900);
  await reload();
}

async function show() {
  const reload = reloader(`typeof link === 'object' && link !== null && Array.isArray(deck?.slides)`);
  const SH = 'Desk Show', SLIDE = 'ppt/slides/slide1.xml';
  const edit = v => ev(`snapshot(); S().els[0].html = ${JSON.stringify(v)}; changed(); 0`);
  const ctrlS = async () => { await ev(`document.activeElement?.blur(); 0`); await press('s', 2); };
  const title0 = `S().els[0].html`;
  await ev(`localStorage.removeItem('desk.show.link'); localStorage.removeItem('desk.show'); 0`);
  await reload();
  await check('fresh page: unlinked, docname title', `[link.linked(), document.title]`, [false, `Presentation1 — ${SH}`]);

  // ---- Save as, then save in place ----
  await edit('one');
  await check('edit: title marks unsaved', `document.title`, `Presentation1 • — ${SH}`);
  await dialog(P('s.pptx'));
  await ctrlS();
  await waitFor(`document.title === 's.pptx — ${SH}'`);
  eq('save: s.pptx written through the dialog', fs.existsSync(P('s.pptx')) && (await zipText(P('s.pptx'), SLIDE)).includes('one'), true);
  await check('save: linked, title is the file name', `[link.linked(), document.title, $('saved').textContent]`, [true, `s.pptx — ${SH}`, 'Saved to s.pptx']);
  await edit('two');
  await check('edit: title marks unsaved', `document.title`, `s.pptx • — ${SH}`);
  await dialog(P('sentinel.pptx'));
  await ctrlS();
  await waitFor(`document.title === 's.pptx — ${SH}'`);
  eq('Ctrl+S: written in place, no dialog', [(await zipText(P('s.pptx'), SLIDE)).includes('two'), fs.existsSync(P('sentinel.pptx'))], [true, false]);
  await sleep(800);
  await check('Ctrl+S: status names the file', `$('saved').textContent`, 'Saved to s.pptx');

  // ---- changed on disk while dirty: nothing written, bar, still dirty ----
  await zipReplace(P('s.pptx'), SLIDE, '>two<', '>from node with more text<');
  const nodeBytes = fs.readFileSync(P('s.pptx'));
  await edit('three');
  await ctrlS();
  await waitFor(`${barText} !== ''`);
  eq('changed: the file keeps the other bytes', Buffer.compare(fs.readFileSync(P('s.pptx')), nodeBytes), 0);
  await check('changed: bar text and buttons', `[${barText}, [...document.querySelectorAll('.filebar button')].map(b => b.textContent)]`, [CHANGED, ['Reload', 'Keep mine']]);
  await check('changed: still unsaved', `document.title`, `s.pptx • — ${SH}`);

  // ---- Reload while dirty: the work goes to (my copy), then the disk version comes in ----
  await barClick('Reload');
  await waitFor(`${title0}.includes('from node')`);
  const copy = P('s (my copy).pptx');
  eq('Reload: unsaved work kept in a (my copy) first', fs.existsSync(copy) && (await zipText(copy, SLIDE)).includes('three'), true);
  await check('Reload: disk version, clean, linked to the original, bar gone', `[document.title, ${barText}]`, [`s.pptx — ${SH}`, '']);

  // ---- undo past the Reload unlinks: Save must not write the older deck over the file ----
  const sBytes = fs.readFileSync(P('s.pptx'));
  await ev(`document.activeElement?.blur(); 0`); await press('z', 2);
  await check('undo Reload: older deck back, unlinked', `[${title0}, link.linked()]`, ['three', false]);
  await dialog(P('undo-reload.pptx'));
  await ctrlS();
  await waitFor(`document.title === 'undo-reload.pptx — ${SH}'`);
  eq('undo Reload + Ctrl+S: dialog, s.pptx keeps the disk version', [fs.existsSync(P('undo-reload.pptx')), Buffer.compare(fs.readFileSync(P('s.pptx')), sBytes)], [true, 0]);

  // ---- Open a .pptx: linked ----
  await dialog(P('s.pptx'));
  await check('open .pptx: linked', `openDeck().then(r => [r.linked, link.linked(), document.title, ${title0}.includes('from node')])`, [true, true, `s.pptx — ${SH}`, true]);

  // ---- a linked Show file ----
  await dialog(P('d.show.json'));
  await check('Save as Show file: linked', `save('json').then(ok => [ok, document.title])`, [true, `d.show.json — ${SH}`]);
  await edit('json');
  await ctrlS();
  await waitFor(`document.title === 'd.show.json — ${SH}'`);
  eq('show.json: saved in place', JSON.parse(fs.readFileSync(P('d.show.json'), 'utf8')).slides[0].els[0].html, 'json');

  // ---- restart with unsaved work: still linked and unsaved ----
  await edit('unsaved');
  await sleep(800); // autosave
  await reload();
  await waitFor(`link.linked()`);
  await check('restart: linked, still unsaved, no bar', `[document.title, ${barText}, ${title0}]`, [`d.show.json • — ${SH}`, '', 'unsaved']);
  // A restart with a file sent at the same moment: the file waits for the restored link, so the unsaved work is asked about.
  fs.copyFileSync(P('d.show.json'), P('race.show.json'));
  await ev(`deskTest.openPath(${JSON.stringify(P('race.show.json'))}); location.reload(); 0`);
  await sleep(300);
  await waitFor(`typeof link === 'object' && link !== null && ${dlgMsg} !== ''`);
  await check('restart + file sent at once: asks about the restored unsaved work', dlgMsg, 'Changes you have not saved to a file will be replaced.');
  await dlgClick('Cancel');
  await sleep(300);
  await check('…Cancel keeps it', `[document.title, ${title0}]`, [`d.show.json • — ${SH}`, 'unsaved']);

  // ---- a Reload whose load fails keeps the bar and never saves over the other version ----
  await edit('clean');
  await ctrlS();
  await waitFor(`document.title === 'd.show.json — ${SH}'`);
  fs.writeFileSync(P('d.show.json'), '{"slides":5}');
  await focusWin();
  await waitFor(`${barText} !== ''`);
  await barClick('Reload');
  await waitFor(`${dlgMsg} !== ''`);
  await check('bad reload: the error is shown', `${dlgMsg}.startsWith('Could not open the file')`, true);
  await closeDialogs();
  await check('bad reload: bar still up', barText, CHANGED);
  await ctrlS();
  await sleep(500);
  eq('bad reload + Ctrl+S: the other version is intact', fs.readFileSync(P('d.show.json'), 'utf8'), '{"slides":5}');

  // ---- a .pptx with parts Show could not open: the first save over it asks ----
  await dialog(P('s.pptx'));
  await ev(`window.__op = openPptx; openPptx = async (...a) => { const d = await __op(...a); d.skipped.push('a part'); return d; }; 0`);
  try { await ev(`openDeck()`); } finally { await ev(`openPptx = __op; 0`); }
  await check('lossy: the notice', `/could not be opened/.test(${dlgMsg})`, true);
  await closeDialogs();
  const sp = fs.readFileSync(P('s.pptx'));
  await edit('lossy');
  await ctrlS();
  await waitFor(`${dlgMsg} !== ''`);
  await check('lossy + Ctrl+S: asks first', `[${dlgMsg}, ${dlgButtons}]`, [LOSSY, ['Cancel', 'Save as a new file', 'Save over it']]);
  await dlgClick('Cancel');
  await sleep(400);
  eq('lossy + Cancel: the file is untouched', Buffer.compare(fs.readFileSync(P('s.pptx')), sp), 0);
  await ctrlS();
  await waitFor(`${dlgMsg} !== ''`);
  await dlgClick('Save over it');
  await waitFor(`document.title === 's.pptx — ${SH}'`);
  eq('Save over it: written in place', (await zipText(P('s.pptx'), SLIDE)).includes('lossy'), true);
  await edit('again');
  await ctrlS();
  await waitFor(`document.title === 's.pptx — ${SH}'`);
  await check('Save over it: not asked again', dlgMsg, '');

  // ---- New presentation clears the link ----
  await confirmNew('newDeck');
  await check('New: unlinked', `[link.linked(), localStorage.getItem('desk.show.link')]`, [false, null]);
  await check('New: no unsaved dot', `[link.isDirty(), document.title]`, [false, `Presentation1 — ${SH}`]);
  await check('Save tooltip', `(ribbon.show('File'), [...document.querySelectorAll('[title]')].some(b => b.title.startsWith('Save (Ctrl+S). A new document is saved as .pptx')))`, true);
  await check('New: undo past it keeps the link cleared', `(restore(undoStack, redoStack), [link.linked(), ${title0}])`, [false, 'again']);

  // ---- a .pptx dropped (or opened with Desk): asks over the unsaved deck, then linked ----
  eq('drop .pptx: accepted', await openPath(P('s.pptx')), { ok: true });
  await waitFor(`document.title === 's.pptx — ${SH}' || !!document.querySelector('dialog[open] .primary')`);
  await answerOpen();
  await waitFor(`document.title === 's.pptx — ${SH}'`);
  await check('drop .pptx: linked', `[link.linked(), document.title, ${title0}.includes('again')]`, [true, `s.pptx — ${SH}`, true]);

  // ---- real drags (Chromium hands the preload the file's path): a picture goes on the slide, a .pptx opens ----
  fs.writeFileSync(P('pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
  const pics = `S().els.filter(e => e.type === 'image').length`;
  const pics0 = await ev(pics);
  await drag('editor', P('pic.png'));
  await waitFor(`${pics} === ${pics0 + 1}`);
  await check('drag a picture onto the slide: inserted, nothing opened', `[${pics}, link.linked(), document.title]`, [pics0 + 1, true, `s.pptx • — ${SH}`]);
  await drag('editor', P('s.pptx'));
  await waitFor(`${dlgMsg} !== ''`);
  await check('drag a .pptx onto the slide over unsaved work: asks', dlgMsg, 'Changes you have not saved to a file will be replaced.');
  await answerOpen();
  await waitFor(`document.title === 's.pptx — ${SH}'`);
  await check('…Open: the file, linked, without the picture', `[link.linked(), ${pics}]`, [true, pics0]);
  await confirmNew('newDeck');

  await sleep(800);
  await reload();
}

async function home() {
  const reload = reloader(`typeof link === 'object' && Array.isArray(book?.sheets)`);
  await ev(`localStorage.removeItem('desk.grid.link'); localStorage.removeItem('desk.grid'); 0`);
  await reload();
  // Two recent files: t.xlsx saved from Grid, u.xlsx opened.
  await edit('A1', 'one');
  await dialog(P('t.xlsx'));
  await ctrlS();
  await waitFor(`document.title === 't.xlsx — Desk Grid'`);
  writeXlsx(P('u.xlsx'), 'other');
  await dialog(P('u.xlsx'));
  await ev(`deskFiles.open('grid').then(() => 0)`);
  const grid = ws;
  const exe = process.env.DESK_EXE || path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe');
  if (!process.env.DESK_PROFILE) throw new Error('set DESK_PROFILE to the dev app\'s --user-data-dir');
  require('child_process').spawn(exe, [path.join(__dirname, '..'), '--open=home', '--user-data-dir=' + process.env.DESK_PROFILE], { detached: true, stdio: 'ignore' }).unref();
  let ok = false;
  for (let i = 0; i < 100 && !ok; i++) { try { await connect('index'); ok = true; } catch { await sleep(100); } }
  if (!ok) throw new Error('no home window');
  const home = ws;
  const rows = `[...document.querySelectorAll('#recentList button')].map(b => [b.querySelector('b').textContent, b.querySelector('small').textContent, b.querySelector('.app').textContent])`;
  await waitFor(`document.querySelectorAll('#recentList button').length >= 2`);
  await check('home: Recent is shown, newest first', `[document.getElementById('recent').hidden, ${rows}.slice(0, 2)]`, [false, [['u.xlsx', DIR, 'Grid'], ['t.xlsx', DIR, 'Grid']]]);
  await check('home: entries are keyboard reachable buttons', `[...document.querySelectorAll('#recentList button')].every(b => b.tagName === 'BUTTON' && b.tabIndex === 0)`, true);
  fs.unlinkSync(P('u.xlsx'));
  await ev(`document.querySelector('#recentList button').click(); 0`);
  await waitFor(`document.getElementById('recentMsg').textContent !== ''`);
  await check('home: a deleted file says so and drops out', `[document.getElementById('recentMsg').textContent, ${rows}.some(r => r[0] === 'u.xlsx' && r[1] === ${JSON.stringify(DIR)})]`, ['This file is no longer there.', false]);
  await check('home: after a gone entry, focus is on the next entry', `document.activeElement === document.querySelector('#recentList button')`, true);
  await check('home: a click disables its button while it runs and clears the message', `(() => { const b = document.querySelector('#recentList button'); b.click(); return [b.disabled, document.getElementById('recentMsg').textContent]; })()`, [true, '']);
  // The launcher steps aside and Grid opens t.xlsx linked.
  let homeGone = false;
  for (let i = 0; i < 100 && !homeGone; i++) { homeGone = !(await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).some(t => t.url.endsWith('index.html')); if (!homeGone) await sleep(100); }
  eq('home: closed after opening a file', homeGone, true);
  ws = grid;
  await waitFor(`document.title === 't.xlsx — Desk Grid'`);
  await check('home: Grid has t.xlsx linked', `[link.linked(), document.title]`, [true, 't.xlsx — Desk Grid']);
  // A second start of the same app focuses its window instead of opening another (they would share one autosave).
  require('child_process').spawn(exe, [path.join(__dirname, '..'), '--open=grid', '--user-data-dir=' + process.env.DESK_PROFILE], { detached: true, stdio: 'ignore' }).unref();
  await sleep(3000);
  eq('second start: still one Grid window', (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(t => t.type === 'page' && t.url.endsWith('grid.html')).length, 1);
  // "Open with" while Grid is open: a second start with a path opens it in that window, not a new one.
  writeXlsx(P('openwith.xlsx'), 'opened with');
  require('child_process').spawn(exe, [path.join(__dirname, '..'), P('openwith.xlsx'), '--user-data-dir=' + process.env.DESK_PROFILE], { detached: true, stdio: 'ignore' }).unref();
  await waitFor(`document.title === 'openwith.xlsx — Desk Grid'`);
  await check('second start with a path: opens linked in the Grid window', `[document.title, link.linked(), S().cells.A1]`, ['openwith.xlsx — Desk Grid', true, 'opened with']);
  eq('…still one Grid window', (await pages()).filter(t => t.url.endsWith('grid.html')).length, 1);
  // A file dropped on the home window opens in its app, and home steps aside as it does for Recent.
  writeXlsx(P('ondrop.xlsx'), 'dropped on home');
  require('child_process').spawn(exe, [path.join(__dirname, '..'), '--open=home', '--user-data-dir=' + process.env.DESK_PROFILE], { detached: true, stdio: 'ignore' }).unref();
  let hOk = false;
  for (let i = 0; i < 100 && !hOk; i++) { try { await connect('index'); hOk = true; } catch { await sleep(100); } }
  if (!hOk) throw new Error('no home window');
  await waitFor(`document.readyState === 'complete'`);
  await drag('recentList', P('ondrop.xlsx'));
  let homeClosed = false;
  for (let i = 0; i < 100 && !homeClosed; i++) { homeClosed = !(await pages()).some(t => t.url.endsWith('index.html')); if (!homeClosed) await sleep(100); }
  eq('drop on home: home closed', homeClosed, true);
  ws = grid;
  await waitFor(`document.title === 'ondrop.xlsx — Desk Grid'`);
  await check('drop on home: Grid has it linked', `[document.title, link.linked(), S().cells.A1]`, ['ondrop.xlsx — Desk Grid', true, 'dropped on home']);
}
