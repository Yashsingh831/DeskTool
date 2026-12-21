// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP.
// DESTRUCTIVE: replaces the open workbook, wipes undo history, and the app autosaves to localStorage.
// Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/xsheet-check.js
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
let fails = 0, ws, nid = 0; const pend = new Map();
const ev = async expr => {
  const id = ++nid;
  const p = new Promise(r => pend.set(id, r));
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  const m = await p;
  if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text);
  return m.result.result.value;
};
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const check = async (name, expr, want) => { try { eq(name, await ev(expr), want); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && t.url.endsWith('grid.html'));
  if (!page) throw new Error('no grid.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };

  // Fresh two-sheet book: Sheet1!A1 = Sheet2!A1*2, Sheet1!B1 = A1+1 (own ref), Sheet2!A1 = 5.
  await ev(`undoStack.length = 0; redoStack.length = 0; book = blankBook(); book.sheets.push(blankSheet('Sheet2')); useSheet(1); setCell('A1','5'); changed(); useSheet(0); setCell('A1','=Sheet2!A1*2'); setCell('B1','=A1+1'); changed(); 0`);
  await check('cross-sheet value', `engine.display('A1')`, '10');
  await ev(`useSheet(1); setCell('A1','7'); changed(); useSheet(0); 0`);
  await check('recalc after edit on other sheet', `engine.display('A1')`, '14');

  await check('rename ok', `applyRename(1, 'Q1 Sales')`, null);
  await check('rename rewrites formula', `S().cells.A1`, "='Q1 Sales'!A1*2");
  await check('value after rename', `engine.display('A1')`, '14');
  await check('rename to duplicate refused', `typeof applyRename(1, 'sheet1')`, 'string');
  await check('rename to a/b refused', `typeof applyRename(1, 'a/b')`, 'string');
  await check('rename to empty refused', `typeof applyRename(1, '  ')`, 'string');
  await check('names unchanged after refusals', `book.sheets.map(s => s.name)`, ['Sheet1', 'Q1 Sales']);
  await check('quote in name round-trips', `(applyRename(1, "Bob's Q1"), [S().cells.A1, engine.display('A1')])`, ["='Bob''s Q1'!A1*2", '14']);
  await check('rename back', `applyRename(1, 'Q1 Sales')`, null);
  await check('sheet named constructor is just a name', `(applyRename(1, 'constructor'), applyRename(1, 'Q1 Sales'), engine.display('A1'))`, '14');
  await check('unknown/proto sheet ref is #REF!', `(setCell('C1','=__proto__!A1'), changed(), engine.display('C1'))`, '#REF!');
  await ev(`setCell('C1',''); changed(); 0`);

  await ev(`useSheet(1); anchor = [1,1]; cur = [1,2]; insertRC('row', 1); useSheet(0); 0`);
  await check('insert rows on other sheet shifts qualified ref', `S().cells.A1`, "='Q1 Sales'!A3*2");
  await check('own unqualified ref untouched', `S().cells.B1`, '=A1+1');
  await check('value after insert', `engine.display('A1')`, '14');

  await ev(`deleteSheetAt(1); 0`);
  await check('delete rewrites to #REF!', `[S().cells.A1, engine.display('A1')]`, ['=#REF!*2', '#REF!']);
  await ev(`restore(undoStack, redoStack); 0`);
  await check('undo brings back sheet and value', `[book.sheets.length, book.sheets[1]?.name, engine.display('A1')]`, [2, 'Q1 Sales', '14']);

  // Rename undo restores names and formulas in one step.
  await ev(`applyRename(1, 'Renamed'); restore(undoStack, redoStack); 0`);
  await check('undo rename restores name and formula', `[book.sheets[1].name, book.sheets[0].cells.A1]`, ['Q1 Sales', "='Q1 Sales'!A3*2"]);

  // xlsx round trip keeps the sheet-qualified formula.
  const rt = await ev(`(async () => {
    await loadScript(SHEETJS); let wb; const w = XLSX.writeFile; XLSX.writeFile = b => (wb = b);
    try { await save('xlsx'); } finally { XLSX.writeFile = w; }
    const back = XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), { cellFormula: true });
    return [back.SheetNames, back.Sheets.Sheet1.A1.f, back.Sheets.Sheet1.A1.v];
  })()`);
  eq('xlsx round trip keeps Sheet!ref formula', rt, [['Sheet1', 'Q1 Sales'], "'Q1 Sales'!A3*2", 14]);

  // Paste values of a cross-sheet formula.
  await ev(`useSheet(0); anchor = [1,1]; cur = [1,1]; doCopy(false); anchor = [3,3]; cur = [3,3]; pasteInternal(true); 0`);
  await check('paste values resolves cross-sheet formula', `S().cells.C3`, '14');


  // Pick cells on another sheet while typing a formula, with real DOM events.
  await ev(`window.__ui = {
    fire: (el, type, o = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...o })),
    tab: i => document.querySelector('#tabs button[data-i="' + i + '"]'),
    td: k => document.querySelector('#grid td[data-id="' + k + '"]'),
    key: (el, key) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })),
    type: (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); },
    begin: () => { const u = __ui; useSheet(0); book.sheets[1].cells = { B1: '1', B2: '2', B3: '3' }; book.sheets[0].cells.C1 = 'orig'; changed(); cur = [3,1]; anchor = [3,1]; startEdit('=SUM('); u.fire(u.tab(1), 'mousedown'); u.fire(u.td('B1'), 'mousedown'); u.fire(u.td('B3'), 'mouseover'); u.fire(window, 'mouseup'); },
  }; book.sheets[1].name = 'Sheet2'; 0`);
  await check('formula bar takes over on other sheet', `(__ui.begin(), [book.active, document.activeElement === fx, fx.value, !!editing])`, [1, true, '=SUM(Sheet2!B1:B3', true]);
  await ev(`__ui.type(fx, fx.value + ')'); __ui.key(fx, 'Enter'); 0`);
  await check('Enter commits to home sheet', `[book.active, book.sheets[0].cells.C1, engine.display('C1'), !!editing]`, [0, '=SUM(Sheet2!B1:B3)', '6', false]);
  await ev(`__ui.begin(); if (book.active !== 1) throw new Error('not away'); __ui.key(fx, 'Escape'); 0`);
  await check('Escape cancels and returns home', `[book.active, book.sheets[0].cells.C1, !!editing, fx.value]`, [0, 'orig', false, 'orig']);
  await ev(`__ui.begin(); __ui.fire(__ui.tab(0), 'mousedown'); 0`);
  await check('home tab commits and returns', `[book.active, book.sheets[0].cells.C1, !!editing]`, [0, '=SUM(Sheet2!B1:B3', false]);
  await ev(`__ui.begin(); __ui.type(fx, fx.value + ')'); __ui.key(fx, 'Tab'); 0`);
  await check('Tab in formula bar commits and moves right', `[book.active, book.sheets[0].cells.C1, cur, !!editing]`, [0, '=SUM(Sheet2!B1:B3)', [4, 1], false]);
  // Sheet-list and undo changes while away must not move the edit to another sheet.
  await ev(`__ui.begin(); __ui.fire(__ui.tab(0), 'contextmenu', { clientX: 5, clientY: 5, button: 2 }); 0`);
  await check('right-click tab while away commits to home first', `[book.active, book.sheets[0].cells.C1, !!editing]`, [0, '=SUM(Sheet2!B1:B3', false]);
  await ev(`book.sheets[0].cells.C1 = 'orig'; changed(); __ui.begin(); restore(undoStack, redoStack); 0`);
  await check('undo while away commits first, edit not lost to wrong book', `[book.active, !!editing, S().cells.C1]`, [0, false, 'orig']);
  await ev(`book.sheets[0].cells.C1 = 'orig'; changed(); __ui.begin(); insertFn('SUM'); 0`);
  await check('insertFn while away goes to formula bar', `[fx.value, editing.input.value, document.activeElement === fx]`, ['=SUM(Sheet2!B1:B3SUM(', '=SUM(Sheet2!B1:B3SUM(', true]);
  await ev(`__ui.key(fx, 'Escape'); 0`);

  // Redo while away: must not throw and must leave a consistent state.
  await ev(`book.sheets[0].cells.C1 = 'orig'; changed(); __ui.begin(); restore(redoStack, undoStack); 0`);
  await check('redo while away commits first, no exception', `[book.active, !!editing, S().cells.C1]`, [0, false, '=SUM(Sheet2!B1:B3']);
  // The edited address shows its own content on the other sheet while away.
  await ev(`book.sheets[0].cells.C1 = 'orig'; changed(); __ui.begin(); book.sheets[1].cells.C1 = 'xyz'; paint('C1'); 0`);
  await check('other sheet cell at the edit address is not blank', `[book.active, __ui.td('C1').textContent]`, [1, 'xyz']);
  await ev(`__ui.key(fx, 'Escape'); 0`);
  // Double-click rename while away commits the pending edit first.
  await ev(`window.ask = async () => null; book.sheets[0].cells.C1 = 'orig'; changed(); __ui.begin(); __ui.fire(__ui.tab(1), 'dblclick'); 0`);
  await check('dblclick tab while away commits first', `[book.active, book.sheets[0].cells.C1, !!editing]`, [0, '=SUM(Sheet2!B1:B3', false]);

  // Sheet names stay unique (any case) and within 31 characters.
  await check('duplicate twice gives distinct names', `(book.sheets.push({ ...blankSheet(uniqueName('Sheet1', n => \` (\${n})\`, 2)) }), book.sheets.push(blankSheet(uniqueName('Sheet1', n => \` (\${n})\`, 2))), book.sheets.slice(2).map(s => s.name))`, ['Sheet1 (2)', 'Sheet1 (3)']);
  await check('long name stays within 31 chars', `uniqueName('x'.repeat(31), n => \` (\${n})\`, 2).length`, 31);
  await ev(`book.sheets.length = 2; book.sheets[1].name = 'sheet3'; renderTabs(); document.querySelector('#tabs [data-add]').click(); 0`);
  await check('add sheet avoids case-insensitive clash', `book.sheets.map(s => s.name)`, ['Sheet1', 'sheet3', 'Sheet4']);

  // New workbook while away: the pending formula is committed to the old book (undoable), nothing dangles.
  await ev(`book.sheets.length = 2; book.sheets[1].name = 'Sheet2'; useSheet(0); window.ask = async () => ({}); book.sheets[0].cells.C1 = 'orig'; changed(); __ui.begin(); window.__old = book; 0`);
  await ev(`newBook()`);
  await check('newBook while away: committed to old book, editing cleared', `[__old.sheets[0].cells.C1, book !== __old, !!editing, book.active, book.sheets.length]`, ['=SUM(Sheet2!B1:B3', true, false, 0, 1]);
  await check('app still renders and old book is in undo', `[document.querySelectorAll('#grid td').length > 0, JSON.parse(undoStack[undoStack.length - 1]).sheets[0].cells.C1]`, [true, '=SUM(Sheet2!B1:B3']);
  await check('openBook while away: finishAway runs first', `String(openBook).includes('finishAway()')`, true);
  console.log(fails ? `\n${fails} FAILED` : '\nall xsheet checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
