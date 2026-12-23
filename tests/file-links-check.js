// Drives a running Desk window (--remote-debugging-port=9223) over CDP: linked files (save in place, the
// changed-elsewhere bar, Reload, Keep mine, restart, a deleted file, unlinked formats, conflict copies).
// DESTRUCTIVE: replaces the open document, reloads the page, writes files into a temp folder.
// Only run it against a dev app started with DESK_TEST=1 and a throwaway profile, never the installed Desk:
//   DESK_TEST=1 electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/file-links-check.js grid      (FL_DIR=<folder> picks where the files go)
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with DESK_TEST=1 and a scratch --user-data-dir (see header).'); process.exit(2); }
const fs = require('fs'), os = require('os'), path = require('path');
const XLSX = require('../vendor/xlsx.full.min.js');
const APP = process.argv[2] || 'grid';
if (APP !== 'grid') { console.error('Only grid is covered so far.'); process.exit(2); }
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

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && t.url.endsWith('grid.html'));
  if (!page) throw new Error('no grid.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Page.enable');
  const ready = `typeof link === 'object' && Array.isArray(book?.sheets)`;
  const reload = async () => { await cdp('Page.reload'); await sleep(300); if (!(await waitFor(ready))) throw new Error('page did not reload (FileLink missing?)'); };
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

  await sleep(800);
  await reload();
  fs.rmSync(DIR, { recursive: true, force: true });
  console.log(fails ? `\n${fails} FAILED` : '\nall file link checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
