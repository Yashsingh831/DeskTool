// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP: macro recorder, runner and Manage macros.
// DESTRUCTIVE: replaces the open workbook, wipes undo history, reloads the page, and the app autosaves to localStorage.
// Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/grid-macro-check.js
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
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
// Real input: these move focus and blur the cell editor the way a person's clicks and keys do.
const click = async elExpr => {
  const [x, y] = await ev(`(() => { const r = (${elExpr}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await sleep(80);
};
const KEYS = { Enter: 13, ArrowDown: 40, ArrowRight: 39, z: 90, y: 89 };
const press = async (key, modifiers = 0) => {
  const code = key.length === 1 ? 'Key' + key.toUpperCase() : key;
  await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: KEYS[key], modifiers });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: KEYS[key], modifiers });
};
// Dialogs close and their promises settle a moment after a click: wait for the state instead of a fixed time.
const waitFor = async expr => { for (let i = 0; i < 100; i++) { if (await ev(expr)) return; await sleep(30); } throw new Error('timed out waiting for ' + expr); };
const steps = name => `book.macros.find(m => m.name === ${JSON.stringify(name)}).steps`;
const dlgMsg = `(document.querySelector('dialog[open] .msg')?.textContent || '')`;
const closeDialogs = () => ev(`document.querySelectorAll('dialog[open]').forEach(d => d.close()); 0`);
const reset = (extra = '') => ev(`document.querySelectorAll('dialog[open]').forEach(d => d.close()); if (recording) stopRecording(); undoStack.length = 0; redoStack.length = 0; book = blankBook(); ${extra} useSheet(0); changed(); wrap.focus(); 0`);

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && t.url.endsWith('grid.html'));
  if (!page) throw new Error('no grid.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Page.enable');
  const reload = async () => { await cdp('Page.reload'); for (let i = 0; i < 50; i++) { await sleep(200); try { if (await ev(`typeof runMacro === 'function' && Array.isArray(book?.macros)`)) return; } catch {} } throw new Error('page did not reload'); };
  await reload(); // other checks stub window.ask; start from a fresh page

  // ---- absolute: record bold + type "Total" in B5, run on a new sheet ----
  await reset();
  await ev(`selectRange('B5'); startRecording('Abs', false); toggleFmt('b'); startEdit('Total'); 0`);
  await press('Enter');
  await click(`document.querySelector('#recBar button')`);
  await check('absolute: recorded steps', `${steps('Abs')}.map(s => s.op)`, ['select', 'fmt', 'type', 'select']);
  await check('absolute: status bar back to normal', `[recording, document.querySelector('#recBar').hidden]`, [null, true]);
  await ev(`book.sheets.push(blankSheet('Other')); useSheet(1); selectRange('D9'); 0`);
  await check('absolute: run ok', `runMacro('Abs')`, { ok: true });
  await check('absolute: B5 is "Total" and bold on the new sheet', `[S().name, S().cells.B5, !!S().fmt.B5?.b]`, ['Other', 'Total', true]);

  // ---- relative: record from C3, run from E10 and from AZ500 ----
  await reset();
  await ev(`selectRange('C3'); startRecording('Rel', true); startEdit('=A3*2'); 0`);
  await press('Enter');
  await ev(`startEdit('x'); 0`);
  await press('Enter');
  await ev(`stopRecording(); 0`);
  await check('relative: origin and steps', `[book.macros[0].origin, book.macros[0].relative, ${steps('Rel')}]`, ['C3', true, [{ op: 'type', raw: '=A3*2' }, { op: 'select', ref: 'C4' }, { op: 'type', raw: 'x' }, { op: 'select', ref: 'C5' }]]);
  await check('relative: run from E10', `(selectRange('E10'), runMacro('Rel'))`, { ok: true });
  await check('relative: E10 shifted formula, E11 x', `[S().cells.E10, S().cells.E11]`, ['=C10*2', 'x']);
  await ev(`window.__before = JSON.stringify(book.sheets); window.__undo = undoStack.length; selectRange('AZ500'); 0`);
  const edge = await ev(`runMacro('Rel')`);
  // AZ500 itself is on the grid, so step 1 (=AX500*2 into AZ500) runs; step 2 (select one row down) leaves it.
  eq('relative edge: fails', edge.ok, false);
  eq('relative edge: message names the step', /^Step 2 of 4 \(Select C4\) failed: /.test(edge.error), true);
  await check('relative edge: message shown', `${dlgMsg} === ${JSON.stringify(edge.error)}`, true);
  await closeDialogs();
  await check('relative edge: sheet unchanged (no partial AZ500)', `[JSON.stringify(book.sheets) === __before, S().cells.AZ500 ?? null, undoStack.length === __undo, id(...cur)]`, [true, null, true, 'AZ500']);

  // ---- one undo per run ----
  await reset(`book.macros = [{ name: 'Five', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'A1' }, { op: 'type', raw: '2' }, { op: 'select', ref: 'A2' }, { op: 'type', raw: '1' }, { op: 'sort', asc: true }] }];`);
  await check('one undo: run ok', `runMacro('Five')`, { ok: true });
  await check('one undo: sorted, one undo step', `[S().cells.A1, S().cells.A2, undoStack.length]`, ['1', '2', 1]);
  await click(`document.querySelector('#qaUndo')`);
  await check('one undo: everything restored, macro kept', `[S().cells.A1 ?? null, S().cells.A2 ?? null, book.macros.map(m => m.name)]`, [null, null, ['Five']]);

  // ---- a step that fails inside an existing handler: merge across an existing merge ----
  await reset(`book.sheets[0].merges = ['A1:B2']; book.macros = [{ name: 'M', relative: false, origin: 'A1', steps: [{ op: 'type', raw: 'q' }, { op: 'select', ref: 'A1:C2' }, { op: 'merge', kind: 'across' }] }];`);
  await ev(`selectRange('D1'); snapshot(); setCell('E1', 'e'); changed(); restore(undoStack, redoStack); window.__before = JSON.stringify(book.sheets); window.__redo = redoStack.length; 0`);
  const mr = await ev(`runMacro('M')`);
  eq('merge conflict: fails at step 3', /^Step 3 of 3 \(Merge cells \(across\)\) failed: \S/.test(mr.error), true);
  await check('merge conflict: message shown', `${dlgMsg}.startsWith('Step 3 of 3')`, true);
  await closeDialogs();
  await check('merge conflict: rolled back, redo kept', `[JSON.stringify(book.sheets) === __before, redoStack.length === __redo, undoStack.length, id(...cur)]`, [true, true, 0, 'D1']);

  // ---- selection steps merge ----
  await reset();
  await ev(`startRecording('Arrows', false); wrap.focus(); 0`);
  for (let i = 0; i < 50; i++) await press(i % 2 ? 'ArrowRight' : 'ArrowDown');
  await click(`document.querySelector('#recBar button')`);
  await check('50 arrow presses: one select step', `${steps('Arrows')}`, [{ op: 'select', ref: 'Z26' }]);

  // ---- editing while recording: Stop and sheet switch commit once ----
  await reset();
  await ev(`selectRange('B2'); startRecording('Edit1', false); startEdit('hello'); 0`);
  await click(`document.querySelector('#recBar button')`);
  await check('mid-edit status-bar Stop: one type step', `[${steps('Edit1')}.filter(s => s.op === 'type'), S().cells.B2]`, [[{ op: 'type', raw: 'hello' }], 'hello']);
  await ev(`ribbon.show('View'); selectRange('C2'); startRecording('Edit2', false); startEdit('ribbon'); 0`);
  await click(`[...document.querySelectorAll('#ribbon .rb')].find(b => b.textContent.includes('Stop recording'))`);
  await check('mid-edit ribbon Stop: one type step', `[${steps('Edit2')}.filter(s => s.op === 'type'), S().cells.C2, !!editing]`, [[{ op: 'type', raw: 'ribbon' }], 'ribbon', false]);
  await reset(`book.sheets.push(blankSheet('Sheet2'));`);
  await ev(`selectRange('B2'); startRecording('Edit3', false); startEdit('abc'); 0`);
  await click(`document.querySelector('#tabs button[data-i="1"]')`);
  await ev(`stopRecording(); 0`);
  await check('mid-edit sheet switch: one type step, then the sheet', `[${steps('Edit3')}.filter(s => s.op === 'type').length, ${steps('Edit3')}.map(s => s.op), book.sheets[0].cells.B2, book.active]`, [1, ['select', 'type', 'sheet'], 'abc', 1]);

  // ---- undo while recording ----
  await reset();
  await ev(`startRecording('U', false); setFmt('b', true); window.__steps = JSON.stringify(recording.steps); wrap.focus(); 0`);
  await press('z', 2);
  await check('undo while recording: works, notice, no step', `[!!S().fmt.A1?.b, document.querySelector('#note').textContent, JSON.stringify(recording.steps) === __steps]`, [false, "Undo isn't recorded; remove the step in Manage macros › Steps if you don't want it.", true]);
  await ev(`stopRecording(); 0`);
  await ev(`startRecording('N', false); 0`);
  await ev(`addChart('col'); 0`);
  await check('non-recordable action: notice', `document.querySelector('#note').textContent`, "Chart isn't recorded in macros");
  await closeDialogs(); // addChart's own "select the data first" message
  await ev(`stopRecording(); 0`);
  await check('nothing recorded: message, no macro', `[${dlgMsg}, book.macros.some(m => m.name === 'N')]`, ['Nothing was recorded.', false]);
  await closeDialogs();

  // ---- dialog-driven actions record their answers; replay opens no dialog ----
  await reset(`['Name,Qty', 'b,2', 'a,1', 'c,3'].forEach((l, r) => l.split(',').forEach((v, c) => (book.sheets[0].cells[id(c + 2, r + 1)] = v)));`);
  await ev(`selectRange('B2'); startRecording('Dlg', false); findReplace(true); 0`);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('[name=f]').value = 'a'; d.querySelector('[name=r]').value = 'z'; d.querySelector('.primary').click(); })()`);
  await waitFor(`${dlgMsg}.startsWith('Made ')`); await closeDialogs();
  await ev(`customSort(); 0`);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('[name=col]').value = '3'; d.querySelector('[name=order]').value = '0'; d.querySelector('.primary').click(); })()`);
  await waitFor(`!document.querySelector('dialog[open]') && recording.steps.length === 3`);
  await ev(`stopRecording(); 0`);
  await check('dialog answers recorded', `${steps('Dlg')}.slice(1)`, [{ op: 'replaceAll', find: 'a', replace: 'z', mc: false, whole: false }, { op: 'customSort', col: 1, asc: false, hdr: true, then: null }]);
  await ev(`book.sheets[0].cells = {}; ['Name,Qty', 'a,5', 'b,9'].forEach((l, r) => l.split(',').forEach((v, c) => (book.sheets[0].cells[id(c + 2, r + 1)] = v))); changed(); 0`);
  await check('dialog replay: ok, no dialog left open', `runMacro('Dlg').then(r => [r, !!document.querySelector('dialog[open]')])`, [{ ok: true }, false]);
  await check('dialog replay: replaced and sorted Z to A by Qty', `[S().cells.B2, S().cells.B3, S().cells.C2]`, ['b', 'z', '9']);
  await ev(`book.macros.push({ name: 'Dedupe', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'B1' }, { op: 'dedupe' }] }); 0`);
  await check('success message of a handler does not fail a run', `runMacro('Dedupe')`, { ok: true });
  await check('…and shows no dialog', `!!document.querySelector('dialog[open]')`, false);

  // ---- pasted text reaches cells as rows, tabs and newlines kept ----
  await reset(`book.macros = [{ name: 'P', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'B2' }, { op: 'pasteText', rows: [['a\\tb', 'c\\nd'], ['e']] }] }];`);
  await check('pasteText: run ok', `runMacro('P')`, { ok: true });
  await check('pasteText: cells keep tab and newline', `[S().cells.B2, S().cells.C2, S().cells.B3]`, ['a\tb', 'c\nd', 'e']);

  // ---- undo leaves macros alone; Manage macros edits ----
  await reset(`book.macros = [{ name: 'Keep', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'A1' }, { op: 'type', raw: '1' }, { op: 'fmt', key: 'b', val: true }] }, { name: 'Gone', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'A1' }] }];`);
  await ev(`snapshot(); setCell('A1', 'v'); changed(); manageMacros(); 0`);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('select').value = 'Gone'; d.querySelector('[data-act=delete]').click(); })()`);
  await waitFor(`document.querySelectorAll('dialog[open]').length === 2`);
  await ev(`[...document.querySelectorAll('dialog[open]')].at(-1).querySelector('.primary').click()`);
  await waitFor(`book.macros.length === 1`);
  await check('Manage: delete', `book.macros.map(m => m.name)`, ['Keep']);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('select').value = 'Keep'; d.querySelector('[data-act=rename]').click(); })()`);
  await waitFor(`document.querySelectorAll('dialog[open]').length === 2`);
  await ev(`(() => { const d = [...document.querySelectorAll('dialog[open]')].at(-1); d.querySelector('[name=n]').value = 'Kept'; d.querySelector('.primary').click(); })()`);
  await waitFor(`book.macros[0].name !== 'Keep'`);
  await check('Manage: rename', `book.macros.map(m => m.name)`, ['Kept']);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('select').value = 'Kept'; d.querySelector('[data-act=steps]').click(); })()`);
  await check('Manage › Steps: described', `[...document.querySelectorAll('dialog[open] select')].at(-1).textContent`, 'Select A1Type "1"Turn on bold');
  await ev(`(() => { const s = [...document.querySelectorAll('dialog[open] select')].at(-1); s.selectedIndex = 2; document.querySelector('dialog[open] [data-act=up]').click(); s.selectedIndex = 0; document.querySelector('dialog[open] [data-act=delstep]').click(); })()`);
  await check('Manage › Steps: move up and delete step', `book.macros[0].steps`, [{ op: 'fmt', key: 'b', val: true }, { op: 'type', raw: '1' }]);
  await check('Manage changes are not undo steps', `undoStack.length`, 1);
  await closeDialogs();
  await click(`document.querySelector('#qaUndo')`);
  await check('undo cell edit: deleted macro stays deleted', `[S().cells.A1 ?? null, book.macros.map(m => m.name)]`, [null, ['Kept']]);
  await ev(`startRecording('New', false); setFmt('i', true); stopRecording(); 0`);
  await click(`document.querySelector('#qaUndo')`);
  await check('undo after recording: new macro stays', `[!!S().fmt.A1?.i, book.macros.map(m => m.name)]`, [false, ['Kept', 'New']]);

  // ---- hostile names render as text ----
  const evil = '<img src=x onerror=alert(1)>';
  await ev(`book.macros.push({ name: ${JSON.stringify(evil)}, relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'A1' }] }); window.__imgs = document.querySelectorAll('img').length; ribbon.show('View'); 0`);
  await click(`[...document.querySelectorAll('#ribbon .rb')].find(b => b.textContent.includes('Macros'))`);
  await check('hostile name: menu shows it as text', `[[...document.querySelectorAll('.menu button')].some(b => b.textContent === ${JSON.stringify(evil)}), document.querySelectorAll('img').length === __imgs]`, [true, true]);
  await ev(`closeMenu(); manageMacros(); 0`);
  await check('hostile name: Manage shows it as text', `[[...document.querySelectorAll('dialog[open] option')].some(o => o.textContent === ${JSON.stringify(evil)}), document.querySelectorAll('img').length === __imgs]`, [true, true]);
  await closeDialogs();

  // ---- R6: Format cells keeps decimals within 0–30 ----
  await ev(`selectRange('D4'); setCell('D4', '1.5'); formatCellsDialog(); 0`);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('[name=n]').value = 'number'; d.querySelector('[name=dec]').value = '-3'; d.querySelector('.primary').click(); })()`);
  await waitFor(`S().fmt.D4?.dec !== undefined`);
  await check('Format cells: negative decimals clamp to 0', `[S().fmt.D4.dec, cellEl.D4.textContent]`, [0, '2']);

  // ---- run cap ----
  await ev(`book.macros.push({ name: 'Big', relative: false, origin: 'A1', steps: Array.from({ length: 20001 }, () => ({ op: 'select', ref: 'A2' })) }); selectRange('C3'); window.__before = JSON.stringify(book.sheets); window.__undo = undoStack.length; 0`);
  const big = await ev(`runMacro('Big')`);
  eq('run cap: stopped at the step cap', /^Step 20001 of 20001 \(Select A2\) failed: .*20,000 steps/.test(big.error), true);
  await closeDialogs();
  await check('run cap: rolled back', `[JSON.stringify(book.sheets) === __before, undoStack.length === __undo, id(...cur)]`, [true, true, 'C3']);
  await ev(`book.macros = book.macros.filter(m => m.name !== 'Big'); changed(); 0`);

  // ---- R7: undoing a whole-book replacement brings its macros back; redo takes them away again ----
  const oneMacro = `book.macros = [{ name: 'Mine', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'A1' }] }];`;
  await reset(oneMacro);
  await ev(`newBook()`);
  await check('New workbook: no macros', `book.macros.length`, 0);
  await press('z', 2);
  await check('undo New workbook: macro back', `book.macros.map(m => m.name)`, ['Mine']);
  await press('y', 2);
  await check('redo New workbook: macro gone again', `book.macros.length`, 0);
  await reset(oneMacro);
  await ev(`openBuffer('Other.grid.json', new TextEncoder().encode(JSON.stringify({ sheets: [{ name: 'S', cells: { A1: '1' } }] })).buffer)`);
  await check('Open: new book, no macros', `[S().name, book.macros.length]`, ['S', 0]);
  await press('z', 2);
  await check('undo Open: macro back', `[S().name, book.macros.map(m => m.name)]`, ['Sheet1', ['Mine']]);
  await press('y', 2);
  await check('redo Open: macro gone again', `[S().name, book.macros.length]`, ['S', 0]);
  await press('z', 2);
  await ev(`snapshot(); setCell('B1', 'b'); changed(); 0`);
  await press('z', 2);
  await check('ordinary undo still keeps current macros', `[S().cells.B1 ?? null, book.macros.map(m => m.name)]`, [null, ['Mine']]);

  // ---- R8: Format cells is recorded as a patch and replays the dialog's per-cell merge ----
  const start = `{ B2: { b: true, bb: 1 }, C2: { n: 'currency', cur: '€', comma: false, i: true } }`;
  await reset(`book.sheets[0].fmt = ${start}; book.sheets.push(blankSheet('Copy'));`);
  await ev(`selectRange('B2:C2'); startRecording('FC', false); formatCellsDialog(); 0`);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('[name=n]').value = 'number'; d.querySelector('[name=dec]').value = '1'; d.querySelector('[name=font]').value = 'Arial'; d.querySelector('.primary').click(); })()`);
  await waitFor(`recording.steps.length === 2`);
  await ev(`stopRecording(); 0`);
  await check('Format cells: recorded as one patch', `${steps('FC')}.map(s => s.op)`, ['select', 'formatCells']);
  await ev(`useSheet(1); book.sheets[1].fmt = ${start}; 0`);
  await check('Format cells: replay matches the dialog cell by cell', `runMacro('FC').then(r => [r, JSON.stringify(book.sheets[1].fmt) === JSON.stringify(book.sheets[0].fmt), book.sheets[1].fmt.B2])`, [{ ok: true }, true, { b: true, bb: 1, n: 'number', dec: 1, cur: '€', comma: false, font: 'Arial' }]);

  // ---- a failed run while recording leaves the recording as it was ----
  await reset(`book.macros = [{ name: 'Bad', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'D4' }, { op: 'fmt', key: 'b', val: true }, { op: 'sheet', name: 'Nope' }] }];`);
  await ev(`startRecording('R', false); recording.steps.push({ op: 'select', ref: 'C3' }); recAt.sel = 'C3'; anchor = cur = [3, 3]; window.__rec = JSON.stringify([recording.steps, recAt]); 0`);
  await check('run while recording fails', `runMacro('Bad').then(r => r.ok)`, false);
  await closeDialogs();
  await check('…recording steps and state restored', `JSON.stringify([recording.steps, recAt]) === __rec`, true);
  await ev(`recording = recAt = null; showRec(); 0`);

  // ---- a failed run with a full undo stack keeps the oldest entry ----
  await ev(`undoStack.length = 0; for (let i = 0; i < 100; i++) undoStack.push(bookJson().replace('"Book1"', '"Undo' + i + '"')); window.__undo = [...undoStack]; 0`);
  await check('full undo stack: run fails', `runMacro('Bad').then(r => r.ok)`, false);
  await closeDialogs();
  await check('full undo stack: unchanged after rollback', `undoStack.length === 100 && undoStack.every((u, i) => u === __undo[i])`, true);

  // ---- the 5 second cap ----
  await reset(`book.macros = [{ name: 'Slow', relative: false, origin: 'A1', steps: [{ op: 'type', raw: '1' }, { op: 'select', ref: 'A2' }, { op: 'type', raw: '2' }, { op: 'select', ref: 'A3' }] }];`);
  await ev(`window.__now = performance.now; let calls = 0; performance.now = () => __now.call(performance) + (++calls > 3 ? 6000 : 0); 0`);
  const slow = await ev(`runMacro('Slow').finally(() => (performance.now = __now))`);
  eq('time cap: stopped after 5 seconds', /^Step 3 of 4 \(Type "2"\) failed: the run stopped after 5 seconds$/.test(slow.error), true);
  await closeDialogs();
  await check('time cap: rolled back', `[S().cells.A1 ?? null, undoStack.length, id(...cur)]`, [null, 0, 'A1']);

  // ---- a width the Column width dialog applies is always recordable ----
  await reset();
  await ev(`startRecording('W', false); ribbon.show('Home'); [...document.querySelectorAll('#ribbon .rb')].find(b => b.textContent.includes('Format')).click(); [...document.querySelectorAll('.menu button')].find(b => b.textContent.startsWith('Column width')).click(); 0`);
  await ev(`(() => { const d = document.querySelector('dialog[open]'); d.querySelector('[name=w]').value = '5000'; d.querySelector('.primary').click(); })()`);
  await waitFor(`recording.steps.length === 2`);
  await check('Column width 5000: applied and recorded as 2000', `[S().colW[1], recording.steps.at(-1)]`, [2000, { op: 'colWidth', w: 2000 }]);
  await ev(`stopRecording(); 0`);

  // ---- autosave keeps macros across a reload ----
  const names = await ev(`book.macros.map(m => m.name)`);
  await sleep(800);
  await reload();
  await check('autosave: macros survive a reload', `book.macros.map(m => m.name)`, names);

  console.log(fails ? `\n${fails} FAILED` : '\nall grid macro checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
