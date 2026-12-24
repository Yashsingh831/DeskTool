// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP with real keys and right-clicks: copying cells with what
// stands on them, copying charts, and the right-click menus.
// DESTRUCTIVE: replaces the open workbook. Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/grid-clipboard-check.js        (SHOTS=<folder> also saves pictures)
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
let fails = 0, ws, nid = 0; const pend = new Map();
const cdp = (method, params = {}) => new Promise(r => { pend.set(++nid, r); ws.send(JSON.stringify({ id: nid, method, params })); });
const ev = async x => { const m = await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text); return m.result.result.value; };
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(60); };
const at = async (js, dx = null) => { const [l, t, w, h] = await ev(`(() => { const r = (${js}).getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`); return [dx == null ? l + w / 2 : l + w + dx, t + h / 2]; };
const arrow = async (k, z = 1) => click(...await at(`cellEl['${k}']`, -9 * z));
const CODES = { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27 };
const key = async (k, modifiers = 0) => { await cdp('Input.dispatchKeyEvent', { type: k === 'Enter' ? 'keyDown' : 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: CODES[k], modifiers, ...(k === 'Enter' ? { text: '\r' } : {}) }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: CODES[k], modifiers }); await sleep(60); };
const shot = async n => { if (process.env.SHOTS) require('fs').writeFileSync(`${process.env.SHOTS}/${n}.png`, Buffer.from((await cdp('Page.captureScreenshot')).result.data, 'base64')); };
const combo = async (command, key) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: 'Key' + key.toUpperCase(), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers: 2, ...(type === 'keyDown' ? { commands: [command] } : {}) }); await sleep(120); };
const copy = () => combo('copy', 'c'), cut = () => combo('cut', 'x'), paste = () => combo('paste', 'v');
const right = async js => { const [x, y] = await at(js); for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'right', clickCount: 1 }); await sleep(80); };
const menu = `[...document.querySelectorAll('.menu button')].map(b => (b.firstChild.nodeType === 3 ? b.firstChild.textContent : b.textContent))`;
const pick = async t => { await click(...await at(`[...document.querySelectorAll('.menu button')].find(b => b.textContent.includes(${JSON.stringify(t)}))`)); };
const sel = r => ev(`selChart = null; { const [a, b = a] = '${r}'.split(':'); anchor = splitId(a); cur = splitId(b); } renderSelection(); wrap.focus(); 0`);
const sheet = i => ev(`useSheet(${i}); wrap.focus(); 0`);
const charts = i => ev(`book.sheets[${i}].charts.map(c => [c.sheet || '', c.range])`), vals = i => ev(`(() => { const a = book.active; useSheet(${i}); const v = S().charts.map(c => chartData(c).series[0].vals.join()); useSheet(a); return v; })()`);

(async () => {
  const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page' && t.url.endsWith('grid.html'));
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r)); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await cdp('Page.bringToFront');
  const reset = () => ev(`document.querySelectorAll('dialog').forEach(d => d.close()); closeMenu(); clip = null; selChart = null; book = blankBook(); undoStack.length = 0; Object.assign(book.sheets[0], { name: 'Data', cells: { A1: 'M', B1: 'V', A2: 'Jan', B2: '3', A3: 'Feb', B3: '5', A5: '=SUM(B2:B3)' }, fmt: { A1: { b: true, bg: '#2f855a' } }, notes: { A2: 'hi' }, merges: ['A6:B6'], colW: { 1: 120 }, cond: [{ range: 'B2:B3', type: 'gt', v1: '4', v2: '', bg: '#ffeb9c' }], charts: [{ type: 'col', range: 'A1:B3', x: 350, y: 45, w: 300, h: 200, title: 'T' }] }); book.sheets.push(blankSheet('Two')); useSheet(0); wrap.focus(); 0`);

  /* ---- cells with what stands on them ---- */
  await reset(); await sel('A1:H12'); await copy(); await sheet(1); await paste(); await shot('pasted');
  eq('Ctrl+C, Ctrl+V to another sheet takes the chart', [await charts(1), await vals(1), await charts(0)], [[['', 'A1:B3']], ['3,5'], [['', 'A1:B3']]]);
  eq('and the note, the merge and the conditional formatting', await ev(`[S().notes, S().merges, S().cond.map(c => c.range), S().cells.A5]`), [{ A2: 'hi' }, ['A6:B6'], ['B2:B3'], '=SUM(B2:B3)']);
  await ev(`setCell('B2', '9'); changed(); 0`); eq('the pasted chart follows the pasted data', [await vals(1), await vals(0)], [['9,5'], ['3,5']]);
  await reset(); await sel('A1:H12'); await copy(); await sheet(1); await sel('C4'); await paste();
  eq('pasted lower and to the right: everything moves along', await ev(`[S().charts.map(c => c.range), S().notes, S().merges, S().cond.map(c => c.range), S().cells.C8]`), [['C4:D6'], { C5: 'hi' }, ['C9:D9'], ['D5:D6'], '=SUM(D5:D6)']);
  await reset(); await sel('A1:B3'); await copy(); await sheet(1); await paste(); eq('a chart beside the copied cells stays behind', await charts(1), []);
  await reset(); await ev(`S().charts[0].range = 'A1:B3'; S().charts[0].x = 500; 0`); await sel('E1:L12'); await copy(); await sheet(1); await paste(); eq('a chart copied without its data still shows it, from its own sheet', [await charts(1), await vals(1)], [[['Data', 'A1:B3']], ['3,5']]);
  await reset(); await sel('A1:A500'); await copy(); await sheet(1); await sel('C1'); await paste(); eq('a whole column brings its width', await ev(`S().colW`), { 3: 120 });
  await reset(); await ev(`document.querySelector('#grid thead th').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); 0`); await copy(); await sheet(1); await paste(); eq('the whole sheet, from its corner', [await charts(1), await ev(`Object.keys(S().cells).length`)], [[['', 'A1:B3']], 7]);

  /* ---- cut ---- */
  await reset(); await sel('A1:H12'); await cut(); await sheet(1); await paste();
  eq('cut to the same place on another sheet leaves nothing behind', await ev(`[0, 1].map(i => { const s = book.sheets[i]; return [Object.keys(s.cells).length, Object.keys(s.notes).length, s.merges.length, s.cond.length, s.charts.length]; })`), [[0, 0, 0, 0, 0], [7, 1, 1, 1, 1]]);
  await key('z', 2).catch(() => {}); await ev(`restore(undoStack, redoStack); 0`); eq('one undo brings it all back', await ev(`[Object.keys(book.sheets[0].cells).length, book.sheets[0].charts.length, book.sheets[1].charts.length]`), [7, 1, 0]);
  await reset(); await sel('A1:H12'); await cut(); await sel('B2'); await paste(); eq('cut and pasted over itself: one of everything, moved', await ev(`[S().charts.map(c => c.range), S().merges, S().notes, S().cond.map(c => c.range), S().cells.A1 ?? null, S().cells.B2]`), [['B2:C4'], ['B7:C7'], { B3: 'hi' }, ['C3:C4'], null, 'M']);

  /* ---- a chart by itself ---- */
  await reset(); await click(...await at(`document.querySelector('.chart')`)); await copy(); await sheet(1); await sel('B2'); await paste();
  eq('a selected chart: Ctrl+C, Ctrl+V on another sheet', [await charts(1), await vals(1), await ev(`Object.keys(S().cells).length`)], [[['Data', 'A1:B3']], ['3,5'], 0]);
  await ev(`applyRename(0, "It's new"); 0`); eq('renaming the data sheet keeps it working', [await charts(1), await vals(1)], [[["It's new", 'A1:B3']], ['3,5']]);
  await ev(`useSheet(0); anchor = [1, 1]; cur = [1, 1]; insertRC('row', 1); useSheet(1); 0`); eq('so does a row inserted there', [await charts(1), await vals(1)], [[["It's new", 'A2:B4']], ['3,5']]);
  eq('and it survives an .xlsx', await ev(`(async () => { const b = await xlsxBytes(); await openBuffer('t.xlsx', b.buffer); const m = document.querySelector('dialog[open] .msg')?.textContent || ''; document.querySelectorAll('dialog').forEach(d => d.close()); useSheet(1); return [m, S().charts.map(c => [c.sheet, c.range]), chartData(S().charts[0]).series[0].vals]; })()`), ['', [["It's new", 'A2:B4']], [3, 5]]);
  await reset(); await click(...await at(`document.querySelector('.chart')`)); await copy(); await sheet(1); await paste();
  eq('deleting the data sheet empties the chart, also in the .xlsx', await ev(`(async () => { deleteSheetAt(0); const z = await JSZip.loadAsync(await xlsxBytes()), x = await z.file('xl/charts/chart1.xml').async('string'); return [S().charts[0].sheet, [...x.matchAll(/<c:f>(.*?)<\\/c:f>/g)].every(m => m[1] === '#REF!')]; })()`), ['#REF!', true]);
  await reset(); await click(...await at(`document.querySelector('.chart')`)); await copy(); await sel('A9'); await paste(); eq('on the same sheet: a second chart of the same data', await charts(0), [['', 'A1:B3'], ['', 'A1:B3']]);
  await reset(); await click(...await at(`document.querySelector('.chart')`)); await cut(); await sheet(1); await paste(); eq('a cut chart moves', [await charts(0), await charts(1)], [[], [['Data', 'A1:B3']]]);

  /* ---- right-click ---- */
  await reset(); await right(`document.querySelector('.chart')`); await shot('menu-chart'); eq('on a chart', await ev(menu), ['✂ Cut', '⧉ Copy', '📋 Paste', '✎ Edit chart…', '🗑 Delete chart']);
  await pick('Copy'); await sheet(1); await right(`cellEl.B2`); await pick('Paste'); eq('copy a chart and paste it from the menus', await charts(1), [['Data', 'A1:B3']]);
  await reset(); await right(`cellEl.B2`); await shot('menu-cell'); eq('on a cell: selects it and opens the menu', [await ev(`id(...cur)`), await ev(menu)], ['B2', ['✂ Cut', '⧉ Copy', '📋 Paste', 'Paste special', 'Insert', 'Delete', 'Clear', 'Filter', 'Sort', 'New note…', 'Pick from list…', 'Dropdown list…', 'Format cells…']]);
  await pick('Insert'); await shot('menu-sub'); await pick('Row below'); eq('Insert › Row below', await ev(`[S().cells.A2, S().cells.A3 ?? null, S().cells.A4]`), ['Jan', null, 'Feb']);
  await reset(); await right(`cellEl.A2`); await pick('Filter'); await pick('Show only'); eq('Filter › Show only this value', await ev(`[S().filter, rowEls[2].style.display, rowEls[3].style.display]`), [{ range: 'A1:B3', hide: { 1: ['Feb'] } }, '', 'none']);
  await reset(); await right(`cellEl.A2`); await pick('Delete note'); eq('Delete note', await ev(`S().notes`), {});
  await reset(); await right(`cellEl.A4`); await pick('Pick from list'); eq('Pick from list offers the texts of the column', await ev(menu), ['Feb', 'Jan', 'M']); await pick('Jan'); eq('and fills the cell', await ev(`S().cells.A4`), 'Jan');
  for (const [how, want] of [['Values only', ['8', undefined]], ['Formatting only', [undefined, true]], ['Formulas, without', ['=SUM(D2:D3)', undefined]]]) { await reset(); await ev(`S().fmt.A5 = { b: true }; 0`); await sel('A5'); await copy(); await right(`cellEl.C5`); await pick('Paste special'); await pick(how); eq('Paste special › ' + how, await ev(`[S().cells.C5 ?? null, S().fmt.C5?.b ?? null]`), want.map(x => x ?? null)); }
  await reset(); await sel('A1:B3'); await copy(); await right(`cellEl.B9`); await pick('Paste special'); await pick('swapped'); eq('Paste special › rows and columns swapped', await ev(`['B9', 'C9', 'D9', 'B10', 'C10', 'D10'].map(k => S().cells[k])`), ['M', 'Jan', 'Feb', 'V', '3', '5']);
  await reset(); await ev(`{ const h = document.querySelectorAll('#grid thead th'); h[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); h[2].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, shiftKey: true })); } 0`); await right(`document.querySelectorAll('#grid thead th')[2]`); await shot('menu-column');
  eq('on a column letter: keeps the selected columns', [await ev(`selRef()`), (await ev(menu)).slice(4, 7)], ['A1:B500', ['Insert 2 columns left', 'Insert 2 columns right', 'Delete 2 columns']]);
  await pick('columns right'); eq('Insert 2 columns right', await ev(`[S().cells.A1, S().cells.B1, S().cells.C1 ?? null]`), ['M', 'V', null]);
  await reset(); await right(`rowEls[2].cells[0]`); eq('on a row number: selects the row', [await ev(`selRef()`), (await ev(menu)).slice(4, 7)], ['A2:AZ2', ['Insert row above', 'Insert row below', 'Delete row']]); await pick('Delete row'); eq('Delete row', await ev(`S().cells.A2`), 'Feb');
  await reset(); await ev(`setCell('A2', '<img src=x>'); changed(); 0`); await right(`cellEl.A2`); await pick('Filter'); eq('cell text in the menu is text', await ev(`document.querySelectorAll('.menu img').length`), 0);

  await ev(`closeMenu(); document.querySelectorAll('dialog').forEach(d => d.close()); book = blankBook(); clip = null; selChart = null; useSheet(0); changed(); 0`);
  console.log(fails ? `${fails} FAILED` : 'all clipboard and menu checks OK'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
