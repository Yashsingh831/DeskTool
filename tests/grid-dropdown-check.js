// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP with real clicks and keys: dropdown cells and the
// filter menu.
// DESTRUCTIVE: replaces the open workbook. Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/grid-dropdown-check.js        (SHOTS=<folder> also saves pictures)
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
const menu = `[...document.querySelectorAll('.menu button')].map(b => b.textContent)`, rowsGone = `Array.from({ length: 9 }, (_, i) => i + 1).filter(r => rowEls[r].style.display === 'none')`;
const btn = async t => click(...await at(`[...document.querySelectorAll('.flt-dlg button')].find(b => b.textContent.includes(${JSON.stringify(t)}))`));
const tick = async t => click(...await at(`[...document.querySelectorAll('.flt-dlg .vals label')].find(l => l.textContent === ${JSON.stringify(t)}).querySelector('input')`));
const shown = `[...document.querySelectorAll('.flt-dlg .vals label')].filter(l => l.style.display !== 'none').slice(1).map(l => (l.querySelector('input').checked ? '+' : '-') + l.textContent)`;
const cond = (k, a = '', b = '') => ev(`(() => { const d = document.querySelector('.flt-dlg'), s = d.querySelector('select'), A = d.querySelector('[data-a]'), B = d.querySelector('[data-b]'); s.value = '${k}'; s.onchange(); A.value = '${a}'; B.value = '${b}'; A.oninput(); return [!A.hidden, !B.hidden]; })()`);

(async () => {
  const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page' && t.url.endsWith('grid.html'));
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r)); ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  const reset = () => ev(`document.querySelectorAll('dialog').forEach(d => d.close()); book = blankBook(); undoStack.length = 0; Object.assign(S(), { cells: { A1: 'Month', B1: 'Sales', C1: 'When', A2: 'Jan', A3: 'Feb', A4: 'Mar', A5: 'Apr', A6: 'jan late', B2: '4200', B3: '900', B4: '5100', B5: '5400', C2: '46000', C3: '46031', C4: '46059', C5: '46090', C6: '46120', E2: 'Paid' },
    fmt: { ...Object.fromEntries([2, 3, 4, 5, 6].flatMap(r => [['B' + r, { n: 'number', dec: 0 }], ['C' + r, { n: 'date' }]])), E2: { list: 'Paid, Due,<b>Late</b>' }, G2: { list: 'Yes,No' } }, filter: { range: 'A1:C6', hide: {} } }); useSheet(0); cur = [1, 9]; anchor = [1, 9]; changed(); wrap.focus(); 0`);
  await reset();

  /* ---- dropdown cells ---- */
  await ev(`Object.assign(S().fmt, { A1: { bg: '#2f855a', fg: '#ffffff', b: true, size: 14 }, B1: { bg: '#ffffff', fg: '#ffffff' }, C1: { bg: '#222222', fg: '#222222' }, G2: { list: 'Yes,No', bg: '#2f855a', fg: '#ffffff' } }); changed(); 0`); await shot('colors');
  eq('the arrow looks the same on any fill and text color', await ev(`new Set(['A1', 'B1', 'C1', 'E2', 'G2'].map(k => { const s = getComputedStyle(cellEl[k], '::before'); return [s.backgroundColor, s.backgroundImage, s.width].join(); })).size`), 1); await reset();
  await arrow('E2'); await shot('list'); eq('one click on the arrow opens the list', await ev(menu), ['Paid', 'Due', '<b>Late</b>']);
  await click(...await at(`document.querySelectorAll('.menu button')[1]`)); eq('a choice goes into the cell, and the menu closes', await ev(`[S().cells.E2, ${menu}.length, id(...cur), undoStack.length]`), ['Due', 0, 'E2', 1]);
  await arrow('E2'); await arrow('E2'); eq('a second click on the arrow closes the list', await ev(`${menu}.length`), 0);
  await arrow('E2'); await arrow('G2'); eq("another cell's arrow moves the list there", await ev(menu), ['Yes', 'No']);
  await key('ArrowDown'); await key('Enter'); eq('arrow keys and Enter choose', await ev(`[S().cells.G2, ${menu}.length, document.activeElement === wrap]`), ['No', 0, true]);
  await key('ArrowDown', 1); eq('Alt+Down opens the list of the selected cell', await ev(menu), ['Yes', 'No']);
  await key('Escape'); eq('Escape changes nothing', await ev(`[S().cells.G2, ${menu}.length]`), ['No', 0]);
  await click(...await at(`cellEl.E2`, -40)); eq('a click beside the arrow only selects', await ev(`[${menu}.length, id(...cur)]`), [0, 'E2']);
  await ev(`setZoom(150); 0`); await sleep(100); await arrow('E2', 1.5); eq('the arrow works when zoomed', await ev(`${menu}.length`), 3); await key('Escape'); await ev(`setZoom(100); 0`);

  /* ---- the filter menu ---- */
  await reset(); await arrow('A1'); await shot('filter');
  eq('text column: sort, and every value ticked', await ev(`[document.querySelector('.flt-dlg h3').textContent, [...document.querySelectorAll('.acts button')].map(b => b.textContent.slice(2)), ${shown}]`), ['Filter: Month', ['Sort A → Z', 'Sort Z → A', 'Clear this filter'], ['+Apr', '+Feb', '+Jan', '+jan late', '+Mar']]);
  await tick('Feb'); eq('the count follows', await ev(`document.querySelector('.flt-dlg .cnt').textContent`), '4 of 5 rows');
  await btn('OK'); eq('unticked rows are hidden', await ev(`[${rowsGone}, S().filter.hide]`), [[3], { 1: ['Feb'] }]);
  await shot('filtered'); await arrow('A1'); await tick('Select all'); await tick('Select all'); eq('nothing ticked: OK is off', await ev(`document.querySelector('.flt-dlg .primary').disabled`), true); await btn('Cancel');
  eq('Cancel changes nothing', await ev(rowsGone), [3]);
  await arrow('A1'); await btn('Clear this filter'); eq('Clear shows the rows again', await ev(`[${rowsGone}, S().filter.hide]`), [[], {}]);
  await arrow('A1'); await cdp('Input.insertText', { text: 'jan' }); await sleep(50); eq('search narrows the list', await ev(shown), ['+Jan', '+jan late']);
  await key('Enter'); eq('Enter keeps only what was found', await ev(rowsGone), [3, 4, 5]);
  for (const [name, args, gone] of [['contains', ['has', 'a'], [3]], ['begins with', ['starts', 'JA'], [3, 4, 5]], ['does not equal', ['ne', 'mar'], [4]]]) { await reset(); await arrow('A1'); await cond(...args); await btn('OK'); eq('text condition: ' + name, await ev(rowsGone), gone); }
  await reset(); await arrow('B1'); await shot('filter-number');
  eq('number column: values as shown, smallest first', await ev(`[document.querySelector('.acts button').textContent.slice(2), ${shown}]`), ['Sort smallest to largest', ['+900', '+4,200', '+5,100', '+5,400', '+(Blanks)']]);
  await btn('Cancel');
  for (const [name, args, gone] of [['greater than', ['gt', '4200'], [2, 3, 6]], ['at most', ['le', '4200'], [4, 5, 6]], ['between', ['between', '5200', '4000'], [3, 5, 6]], ['above average', ['above'], [3, 6]], ['top 10', ['top'], [6]]]) { await reset(); await arrow('B1'); await cond(...args); await btn('OK'); eq('number condition: ' + name, await ev(rowsGone), gone); }
  await reset(); await arrow('C1'); eq('date column', await ev(`[document.querySelector('.acts button').textContent.slice(2), document.querySelector('.flt-dlg [data-a]').type]`), ['Sort oldest to newest', 'date']);
  await cond('ge', await ev(`utcDate(46059).toISOString().slice(0, 10)`)); await btn('OK'); eq('date condition: on or after', await ev(rowsGone), [2, 3]);
  await reset(); await arrow('B1'); await btn('largest to smallest'); eq('sorting sorts whole rows', await ev(`[2, 3, 4, 5, 6].map(r => S().cells['A' + r])`), ['Apr', 'Mar', 'Jan', 'Feb', 'jan late']);
  await key('Escape'); await ev(`cur = [2, 1]; anchor = [2, 1]; renderSelection(); wrap.focus(); 0`); await key('ArrowDown', 1); eq('Alt+Down on a heading opens its filter', await ev(`document.querySelector('.flt-dlg h3')?.textContent`), 'Filter: Sales');
  await key('Escape'); eq('Escape closes it', await ev(`document.querySelectorAll('dialog').length`), 0);
  await reset(); await ev(`S().cells.A2 = '<img src=x onerror=alert(1)>'; changed(); 0`); await arrow('A1'); eq('values are shown as text, never as markup', await ev(`document.querySelectorAll('.flt-dlg img').length`), 0); await btn('Cancel');
  eq('a condition survives an .xlsx', await (async () => { await reset(); await arrow('B1'); await cond('gt', '5000'); await btn('OK'); return ev(`(async () => { const b = await xlsxBytes(); await openBuffer('t.xlsx', b.buffer); document.querySelectorAll('dialog').forEach(d => d.close()); return ${rowsGone}; })()`); })(), [2, 3, 6]);

  await ev(`document.querySelectorAll('dialog').forEach(d => d.close()); book = blankBook(); useSheet(0); changed(); 0`);
  console.log(fails ? `${fails} FAILED` : 'all dropdown checks OK'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
