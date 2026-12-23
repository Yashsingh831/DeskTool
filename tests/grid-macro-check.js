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
const KEYS = { Enter: 13, ArrowDown: 40, ArrowRight: 39, z: 90, y: 89, s: 83 };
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

  // ======== files: Desk macros in .xlsx/.xlsm/.grid.json, Excel VBA kept and never run ========
  const BAR = 'This workbook contains macros from Excel. Desk keeps them when you save as .xlsm, but never runs them.';
  const ASK = "This workbook has macros from Excel. An .xlsx file can't keep them. Save as .xlsm instead?";
  const XLSM_MIME = 'application/vnd.ms-excel.sheet.macroEnabled.12';
  // Page helpers: capture downloads, count runMacro calls, read a zip into { part: text | base64 }, and list
  // structural problems (a part without a content type, an Override without a part, a relationship to nothing).
  await ev(`(() => {
    window.__reset = () => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); if (recording) stopRecording(); undoStack.length = 0; redoStack.length = 0; book = blankBook(); useSheet(0); changed(); };
    // Saves go through the linked-file dialog now: record the bytes each one makes, then cancel its dialog.
    window.__dl = []; link.unlink(); const types = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: ${JSON.stringify(XLSM_MIME)}, 'grid.json': 'application/json' };
    const bytes = fileBytes; window.fileBytes = async ext => { const c = await bytes(ext); __dl.push({ n: docname.value + '.' + ext, c, t: types[ext] }); await deskTest.nextDialog(null); return c; };
    window.__runs = 0; const real = runMacro; window.runMacro = (...a) => (__runs++, real(...a));
    window.__buf = c => typeof c === 'string' ? new TextEncoder().encode(c).buffer : c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength);
    window.__zip = async c => { await loadScript('vendor/jszip.min.js'); const z = await JSZip.loadAsync(c), o = {}; for (const n in z.files) if (!z.files[n].dir) o[n] = await z.file(n).async(n.endsWith('.bin') ? 'base64' : 'string'); return o; };
    window.__problems = f => {
      const ct = f['[Content_Types].xml'], defs = [...ct.matchAll(/<Default Extension="([^"]+)"/g)].map(m => m[1].toLowerCase()), ovs = [...ct.matchAll(/<Override PartName="\\/([^"]+)"/g)].map(m => m[1]), out = [];
      for (const n in f) if (n !== '[Content_Types].xml' && !ovs.includes(n) && !defs.includes(n.split('.').pop().toLowerCase())) out.push('no content type: ' + n);
      for (const o of ovs) if (!(o in f)) out.push('override without part: ' + o);
      for (const n in f) if (n.endsWith('.rels')) { const dir = n.replace(/_rels\\/[^/]*$/, ''); for (const [r] of f[n].matchAll(/<Relationship [^>]*>/g)) { if (/TargetMode="External"/.test(r)) continue; const t = r.match(/Target="([^"]+)"/)[1]; if (!(new URL(t, 'http://x/' + dir).pathname.slice(1) in f)) out.push('dangling: ' + n + ' -> ' + t); } }
      return out;
    };
    window.__rand = n => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536)); return b; };
    window.__b64 = b => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
    // An .xlsm the way Excel lays it out, built from a Grid-saved .xlsx: VBA part, optional signatures
    // (legacy, Agile, V3), code names.
    window.__xlsm = async (vba, sig, agile, v3) => {
      await loadScript('vendor/jszip.min.js');
      book = blankBook(); book.sheets = [{ ...blankSheet('Data'), cells: { A1: '7' } }, blankSheet('Extra')]; useSheet(0);
      const z = await JSZip.loadAsync(await xlsxBytes()), edit = async (p, fn) => z.file(p, fn(await z.file(p).async('string')));
      let ov = '<Override PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/>';
      z.file('xl/vbaProject.bin', vba);
      const sigs = [[sig, 'vbaProjectSignature.bin', 'http://schemas.microsoft.com/office/2006/relationships/vbaProjectSignature', 'application/vnd.ms-office.vbaProjectSignature'],
        [agile, 'vbaProjectSignatureAgile.bin', 'http://schemas.microsoft.com/office/2014/relationships/vbaProjectSignatureAgile', 'application/vnd.ms-office.vbaProjectSignatureAgile'],
        [v3, 'vbaProjectSignatureV3.bin', 'http://schemas.microsoft.com/office/2020/07/relationships/vbaProjectSignatureV3', 'application/vnd.ms-office.vbaProjectSignatureV3']].filter(x => x[0]);
      sigs.forEach(([b, file, , type]) => { z.file('xl/' + file, b); ov += '<Override PartName="/xl/' + file + '" ContentType="' + type + '"/>'; });
      if (sigs.length) z.file('xl/_rels/vbaProject.bin.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sigs.map(([, file, rel], i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + rel + '" Target="' + file + '"/>').join('') + '</Relationships>');
      await edit('[Content_Types].xml', x => x.replace('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', 'application/vnd.ms-excel.sheet.macroEnabled.main+xml').replace('</Types>', ov + '</Types>'));
      await edit('xl/_rels/workbook.xml.rels', x => x.replace('</Relationships>', '<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>'));
      await edit('xl/workbook.xml', x => x.includes('codeName="ThisWorkbook"') ? x : x.replace('<workbookPr', '<workbookPr codeName="ThisWorkbook"'));
      await edit('xl/worksheets/sheet1.xml', x => x.replace('<dimension', '<sheetPr codeName="Sheet1"/><dimension'));
      return z.generateAsync({ type: 'arraybuffer' });
    };
    return 0;
  })()`);
  const dlgButtons = `[...document.querySelectorAll('dialog[open] button')].map(b => b.textContent)`;
  const clickDlg = label => ev(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);

  // ---- VBA round trip ----
  await reset();
  await ev(`(async () => { window.__vba = __rand(3072); window.__sig = __rand(700); const buf = await __xlsm(__vba, __sig); __reset(); __runs = 0; await openBuffer('Macro.xlsm', buf); return 0; })()`);
  await check('xlsm open: nothing ran, VBA and signature kept as base64', `[__runs, book.vba === __b64(__vba), book.vbaSig === __b64(__sig)]`, [0, true, true]);
  await check('xlsm open: code names', `book.codeNames`, { workbook: 'ThisWorkbook', sheets: { Data: 'Sheet1' } });
  await check('xlsm open: the bar shows, verbatim', `[document.querySelector('#vbaBar').hidden, document.querySelector('#vbaBar').textContent]`, [false, BAR]);
  await check('xlsm: undo snapshots leave the VBA out', `(snapshot(), setCell('B1', 'x'), changed(), [undoStack.at(-1).includes(book.vba.slice(0, 40)), undoStack.at(-1).includes('"vbaSig"')])`, [false, false]);
  await press('z', 2);
  await check('xlsm: undo keeps the VBA', `[S().cells.B1 ?? null, book.vba === __b64(__vba), book.vbaSig === __b64(__sig)]`, [null, true, true]);
  await ev(`applyRename(0, 'Main'); 0`);
  await check('rename sheet: code name follows, undo brings it back', `(() => { const a = JSON.stringify(book.codeNames.sheets); restore(undoStack, redoStack); return [a, JSON.stringify(book.codeNames.sheets), S().name]; })()`, ['{"Main":"Sheet1"}', '{"Data":"Sheet1"}', 'Data']);
  await ev(`__dl.length = 0; 0`);
  await click(`document.querySelector('#qaSave')`);
  await waitFor(`__dl.length === 1`);
  await check('Save with VBA: .xlsm, no prompt', `[__dl[0].n, __dl[0].t, !!document.querySelector('dialog[open]')]`, ['Macro.xlsm', XLSM_MIME, false]);
  await check('xlsm save: bytes, types, rels, code names', `__zip(__dl[0].c).then(f => ({
    vba: f['xl/vbaProject.bin'] === __b64(__vba), sig: f['xl/vbaProjectSignature.bin'] === __b64(__sig),
    main: f['[Content_Types].xml'].includes('<Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/>'),
    vbaType: f['[Content_Types].xml'].includes('<Override PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/>'),
    sigType: f['[Content_Types].xml'].includes('<Override PartName="/xl/vbaProjectSignature.bin" ContentType="application/vnd.ms-office.vbaProjectSignature"/>'),
    vbaRel: /Type="http:\\/\\/schemas.microsoft.com\\/office\\/2006\\/relationships\\/vbaProject" Target="vbaProject.bin"/.test(f['xl/_rels/workbook.xml.rels']),
    sigRel: /Type="http:\\/\\/schemas.microsoft.com\\/office\\/2006\\/relationships\\/vbaProjectSignature" Target="vbaProjectSignature.bin"/.test(f['xl/_rels/vbaProject.bin.rels'] || ''),
    codeNames: [f['xl/workbook.xml'].match(/<workbookPr[^>]*codeName="([^"]*)"/)?.[1], f['xl/worksheets/sheet1.xml'].match(/<sheetPr[^>]*codeName="([^"]*)"/)?.[1] ?? null, f['xl/worksheets/sheet2.xml'].match(/<sheetPr[^>]*codeName="([^"]*)"/)?.[1] ?? null],
    problems: __problems(f) }))`, { vba: true, sig: true, main: true, vbaType: true, sigType: true, vbaRel: true, sigRel: true, codeNames: ['ThisWorkbook', 'Sheet1', null], problems: [] });
  await check('xlsm save → reopen: same VBA, signature and code names', `(async () => { const c = __dl[0].c; __reset(); await openBuffer('Again.xlsm', __buf(c)); return [__runs, book.vba === __b64(__vba), book.vbaSig === __b64(__sig), book.codeNames]; })()`, [0, true, true, { workbook: 'ThisWorkbook', sheets: { Data: 'Sheet1' } }]);

  // ---- saving as .xlsx while the book holds VBA asks first ----
  const askXlsx = async label => { await ev(`__dl.length = 0; window.__p = save('xlsx'); 0`); await waitFor(`!!document.querySelector('dialog[open]')`); const seen = await ev(`[${dlgMsg}, ${dlgButtons}]`); await clickDlg(label); await ev(`__p`); return seen; };
  eq('Save as .xlsx with VBA: the prompt, verbatim', await askXlsx('Cancel'), [ASK, ['Cancel', 'Save as .xlsx without macros', 'Save as .xlsm']]);
  await check('…Cancel downloads nothing', `__dl.length`, 0);
  await askXlsx('Save as .xlsx without macros');
  await check('…without macros: an .xlsx with no VBA, VBA still in the book', `__zip(__dl[0].c).then(f => [__dl[0].n, 'xl/vbaProject.bin' in f, /vba/i.test(f['[Content_Types].xml'] + f['xl/_rels/workbook.xml.rels']), f['[Content_Types].xml'].includes('spreadsheetml.sheet.main+xml'), __problems(f), !!book.vba])`, ['Again.xlsx', false, false, true, [], true]);
  await askXlsx('Save as .xlsm');
  await check('…Save as .xlsm: an .xlsm', `[__dl.length, __dl[0].n, __dl[0].t]`, [1, 'Again.xlsm', XLSM_MIME]);
  await ev(`__dl.length = 0; wrap.focus(); 0`);
  await press('s', 2);
  await waitFor(`__dl.length === 1`);
  await check('Ctrl+S with VBA: .xlsm, no prompt', `[__dl[0].n, !!document.querySelector('dialog[open]')]`, ['Again.xlsm', false]);

  await check('xlsm with Desk macros too: both parts, distinct rels, reopened and runnable', `(async () => {
    book.macros = [{ name: 'Bold', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'C3' }, { op: 'fmt', key: 'b', val: true }] }];
    __dl.length = 0; await save(); const f = await __zip(__dl[0].c), rels = f['xl/_rels/workbook.xml.rels'], ids = [...rels.matchAll(/Id="([^"]+)"/g)].map(m => m[1]), ct = f['[Content_Types].xml'];
    const res = [__dl[0].n.split('.').pop(), /relationships\\/vbaProject"/.test(rels), /relationships\\/customXml"/.test(rels), new Set(ids).size === ids.length, ct.includes('PartName="/xl/vbaProject.bin"'), ct.includes('PartName="/customXml/itemProps1.xml"'), __problems(f)];
    __reset(); __runs = 0; await openBuffer('Both.xlsm', __buf(__dl[0].c));
    return [...res, __runs, book.vba === __b64(__vba), book.macros.map(m => m.name), (await runMacro('Bold')).ok, !!S().fmt.C3?.b];
  })()`, ['xlsm', true, true, true, true, true, [], 0, true, ['Bold'], true, true]);

  // ---- .grid.json carries the VBA, and checks it ----
  await check('.grid.json round trip keeps VBA and code names', `(async () => { __dl.length = 0; await save('json'); const c = __dl[0].c; __reset(); __runs = 0; await openBuffer('J.grid.json', __buf(c)); return [__runs, book.vba === __b64(__vba), book.vbaSig === __b64(__sig), book.codeNames, document.querySelector('#vbaBar').hidden]; })()`, [0, true, true, { workbook: 'ThisWorkbook', sheets: { Data: 'Sheet1' } }, false]);
  await check('.grid.json: VBA that is not base64 and bad code names are left out', `(async () => { __reset(); await openBuffer('B.grid.json', __buf(JSON.stringify({ sheets: [{ name: 'S' }], vba: 'not base64!', codeNames: { workbook: 'a"b' } }))); return [book.vba ?? null, document.querySelector('#vbaBar').hidden]; })()`, [null, true]);
  await closeDialogs();
  await check('.grid.json: bad code names are left out, good ones kept', `(async () => { __reset(); await openBuffer('C.grid.json', __buf(JSON.stringify({ sheets: [{ name: 'S' }], vba: 'AAAA', codeNames: { workbook: '<x>', sheets: { S: 'Лист1', T: 'a b', __proto__: 'X', constructor: 'Y' } } }))); return [book.vba, JSON.stringify(book.codeNames)]; })()`, ['AAAA', '{"workbook":null,"sheets":{"S":"Лист1","constructor":"Y"}}']);
  await closeDialogs();

  // ---- newer VBA signatures (Agile, V3) are kept next to the legacy one ----
  await reset();
  await check('three signatures: open, undo, .grid.json and .xlsm keep all three byte for byte', `(async () => {
    const s = [__rand(700), __rand(900), __rand(1100)], want = s.map(__b64), got = () => [book.vbaSig, book.vbaSigAgile, book.vbaSigV3];
    const buf = await __xlsm(__rand(3000), ...s); __reset(); await openBuffer('Sigs.xlsm', buf);
    const opened = JSON.stringify(got()) === JSON.stringify(want);
    snapshot(); setCell('B1', 'x'); changed(); const small = !/vbaSig/.test(undoStack.at(-1)); restore(undoStack, redoStack);
    const undone = JSON.stringify(got()) === JSON.stringify(want);
    __dl.length = 0; await save('json'); const j = __dl[0].c; __reset(); await openBuffer('Sigs.grid.json', __buf(j));
    const viaJson = JSON.stringify(got()) === JSON.stringify(want);
    __dl.length = 0; await save(); const f = await __zip(__dl[0].c), ct = f['[Content_Types].xml'], rels = f['xl/_rels/vbaProject.bin.rels'] || '';
    return [opened, small, undone, viaJson, [f['xl/vbaProjectSignature.bin'], f['xl/vbaProjectSignatureAgile.bin'], f['xl/vbaProjectSignatureV3.bin']].every((b, i) => b === want[i]),
      ct.includes('<Override PartName="/xl/vbaProjectSignatureAgile.bin" ContentType="application/vnd.ms-office.vbaProjectSignatureAgile"/>'),
      ct.includes('<Override PartName="/xl/vbaProjectSignatureV3.bin" ContentType="application/vnd.ms-office.vbaProjectSignatureV3"/>'),
      rels.includes('Type="http://schemas.microsoft.com/office/2014/relationships/vbaProjectSignatureAgile" Target="vbaProjectSignatureAgile.bin"'),
      rels.includes('Type="http://schemas.microsoft.com/office/2020/07/relationships/vbaProjectSignatureV3" Target="vbaProjectSignatureV3.bin"'), __problems(f)];
  })()`, [true, true, true, true, true, true, true, true, true, []]);
  await check('.grid.json: a signature that is not base64 is left out', `(async () => { __reset(); await openBuffer('S.grid.json', __buf(JSON.stringify({ sheets: [{ name: 'S' }], vba: 'AAAA', vbaSigAgile: 'no!', vbaSigV3: 'AAAA' }))); return [book.vbaSigAgile, book.vbaSigV3]; })()`, [null, 'AAAA']);

  // ---- code names: one sheet per code name; a deleted sheet's code name goes with it ----
  await reset();
  await check('duplicate code names: only the first sheet keeps it, the .xlsm has it once', `(async () => {
    __reset(); await openBuffer('D.grid.json', __buf(JSON.stringify({ sheets: [{ name: 'Data' }, { name: 'Two' }], vba: 'AAAA', codeNames: { workbook: 'ThisWorkbook', sheets: { Data: 'Sheet1', Two: 'Sheet1' } } })));
    __dl.length = 0; await save(); const f = await __zip(__dl[0].c);
    return [JSON.stringify(book.codeNames.sheets), Object.keys(f).filter(n => /^xl\\/worksheets\\/sheet\\d+\\.xml$/.test(n)).reduce((n, k) => n + (f[k].match(/codeName="Sheet1"/g) || []).length, 0)];
  })()`, ['{"Data":"Sheet1"}', 1]);
  await check('delete a sheet: its code name goes, undo brings it back, a new sheet of that name gets none', `(async () => {
    const buf = await __xlsm(__rand(3000)); __reset(); await openBuffer('Del.xlsm', buf);
    deleteSheetAt(0); const gone = JSON.stringify(book.codeNames.sheets);
    restore(undoStack, redoStack); const back = JSON.stringify(book.codeNames.sheets);
    deleteSheetAt(0); applyRename(0, 'Data');
    __dl.length = 0; await save(); const f = await __zip(__dl[0].c);
    return [gone, back, S().name, f['xl/worksheets/sheet1.xml'].match(/<sheetPr[^>]*codeName="([^"]*)"/)?.[1] ?? null];
  })()`, ['{}', '{"Data":"Sheet1"}', 'Data', null]);

  // ---- the bar (role=status) is only rewritten when its text changes ----
  await check('bar: autosaves that change nothing leave its text alone', `(async () => {
    const buf = await __xlsm(__rand(3000)); __reset(); await openBuffer('Bar.xlsm', buf);
    await new Promise(r => setTimeout(r, 700)); let n = 0;
    // Count writes, not DOM mutations: Chromium skips the mutation for an equal text, a screen reader may not.
    const el = document.querySelector('#vbaBar'), d = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
    Object.defineProperty(el, 'textContent', { configurable: true, get() { return d.get.call(this); }, set(v) { n++; d.set.call(this, v); } });
    changed(); await new Promise(r => setTimeout(r, 700)); changed(); await new Promise(r => setTimeout(r, 700));
    delete el.textContent; return [n, el.textContent];
  })()`, [0, BAR]);

  // ---- Desk macros round trip through .xlsx and .grid.json ----
  const two = `book.macros = [{ name: 'Bold', relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'C3' }, { op: 'fmt', key: 'b', val: true }] }, { name: 'Hi', relative: true, origin: 'A1', steps: [{ op: 'type', raw: 'hi' }] }];`;
  for (const kind of ['xlsx', 'json']) {
    await reset(two);
    await check(`Desk macros via ${kind}: saved, reopened, nothing ran, runnable`, `(async () => {
      __dl.length = 0; await save(${kind === 'json' ? "'json'" : ''});
      const { n, c } = __dl[0]; __reset(); __runs = 0; await openBuffer(n, __buf(c));
      const opened = [n.split('.').pop(), __runs, book.macros.map(m => m.name), book.vba ?? null];
      selectRange('B2'); const r2 = await runMacro('Hi'), r1 = await runMacro('Bold');
      return [...opened, r1, r2, !!S().fmt.C3?.b, S().cells.B2];
    })()`, [kind, 0, ['Bold', 'Hi'], null, { ok: true }, { ok: true }, true, 'hi']);
  }
  await reset(two);
  await check('Desk macros in .xlsx: one customXml part, typed and related', `(async () => { __dl.length = 0; await save(); const f = await __zip(__dl[0].c), items = Object.keys(f).filter(n => n.startsWith('customXml/')).sort();
    return [items, f['customXml/item1.xml'].startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><deskMacros xmlns="urn:desk:macros:1">'),
      f['[Content_Types].xml'].includes('<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>'),
      /Type="http:\\/\\/schemas.openxmlformats.org\\/officeDocument\\/2006\\/relationships\\/customXml" Target="..\\/customXml\\/item1.xml"/.test(f['xl/_rels/workbook.xml.rels']), __problems(f)]; })()`,
    [['customXml/_rels/item1.xml.rels', 'customXml/item1.xml', 'customXml/itemProps1.xml'], true, true, true, []]);

  // ---- a hostile macros part: the file opens, bad macros are left out with the notice, nothing renders as markup ----
  await reset();
  await check('hostile part: opens with 2 of 5 macros, notice, nothing ran, no markup', `(async () => {
    book.macros = JSON.parse('[{"name":"Proto","__proto__":{"polluted":true},"relative":false,"origin":"A1","steps":[{"op":"select","ref":"A1"},{"op":"type","raw":"p","__proto__":{"x":1}}]}]');
    book.macros.unshift(
      { name: 'Huge', relative: false, origin: 'A1', steps: [{ op: 'type', raw: 'x'.repeat(10 * 1024 * 1024) }] },
      { name: 'Unknown', relative: false, origin: 'A1', steps: [{ op: 'eval', code: 'alert(1)' }] },
      { name: 'N'.repeat(65), relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'A1' }] },
      { name: ${JSON.stringify(evil)}, relative: false, origin: 'A1', steps: [{ op: 'select', ref: 'B2' }] });
    __dl.length = 0; await save('xlsx'); const c = __dl[0].c; __reset();
    const imgs = document.querySelectorAll('img').length; __runs = 0;
    await openBuffer('Hostile.xlsx', __buf(c));
    const m = book.macros;
    return [${dlgMsg}, m.map(x => x.name), Object.hasOwn(m[1], '__proto__'), Object.getPrototypeOf(m[1]) === Object.prototype, Object.hasOwn(m[1].steps[1], '__proto__'), ({}).polluted === undefined, document.querySelectorAll('img').length === imgs, __runs, S().cells.A1 ?? null];
  })()`, ['3 macro(s) in this file could not be read and were left out.', [evil, 'Proto'], false, true, false, true, true, 0, null]);
  await closeDialogs();
  await check('a workbook with another customXml item opens without a notice', `(async () => {
    __reset(); __dl.length = 0; await save('xlsx'); const z = await JSZip.loadAsync(__dl[0].c);
    z.file('customXml/item1.xml', '<?xml version="1.0"?><b:Sources xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"/>');
    await openBuffer('Other.xlsx', await z.generateAsync({ type: 'arraybuffer' })); return [!!document.querySelector('dialog[open]'), book.macros.length];
  })()`, [false, 0]);

  // ---- large VBA: 8 MB; edits and undos stay quick, snapshots never copy it, autosave failure adds the bar note ----
  await reset();
  await ev(`(async () => { window.__vba = __rand(8 * 1024 * 1024); const buf = await __xlsm(__vba); __reset(); await openBuffer('Big.xlsm', buf); return 0; })()`);
  await check('8 MB VBA: opened', `[book.vba.length > 11e6, document.querySelector('#vbaBar').hidden]`, [true, false]);
  const ms = await ev(`(() => { const t = performance.now(); for (let i = 1; i <= 20; i++) { snapshot(); setCell('B' + i, String(i)); changed(); } for (let i = 0; i < 20; i++) restore(undoStack, redoStack); return performance.now() - t; })()`);
  eq(`8 MB VBA: 20 edits + 20 undos under 3 s (${Math.round(ms)} ms)`, ms < 3000, true);
  await check('8 MB VBA: undo entries are small, VBA intact', `[undoStack.concat(redoStack).every(u => u.length < 1e6), book.vba === __b64(__vba), S().cells.B1 ?? null]`, [true, true, null]);
  // Electron's storage quota may hold 8 MB, so the failure is forced: setItem throws as it does when storage is full.
  await ev(`window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; changed(); 0`);
  await waitFor(`document.querySelector('#saved').textContent.startsWith('Too large')`);
  await ev(`Storage.prototype.setItem = __setItem; 0`);
  await check('VBA book: autosave failure adds the bar note', `document.querySelector('#vbaBar').textContent`, BAR + ' They are too large to keep in autosave; save to a file.');
  await ev(`changed(); 0`);
  await waitFor(`document.querySelector('#saved').textContent === 'Saved on this computer'`);
  await check('…and the next autosave that works takes it away', `document.querySelector('#vbaBar').textContent`, BAR);

  // ---- no regressions: a plain book saves as before ----
  await reset(`book.sheets[0].cells = { A1: '1', B2: '=A1*2' };`);
  await check('plain book: Save gives an .xlsx with no macro parts', `(async () => { __dl.length = 0; await save(); const f = await __zip(__dl[0].c); return [__dl[0].n.split('.').pop(), Object.keys(f).filter(n => /customXml|vba/i.test(n)), /macroEnabled\\.main\\+xml|vbaProject|customXml/.test(f['[Content_Types].xml']), document.querySelector('#vbaBar').hidden, __problems(f)]; })()`, ['xlsx', [], false, true, []]);
  await check('plain book: no prompt', `!!document.querySelector('dialog[open]')`, false);
  await check('plain book reopened: no VBA keys added', `(async () => { const c = __dl[0].c; __reset(); await openBuffer('Plain.xlsx', __buf(c)); return ['vba', 'vbaSig', 'codeNames'].filter(k => Object.hasOwn(book, k)); })()`, []);
  await reset();
  await ev(`__dl.length = 0; ribbon.show('File'); [...document.querySelectorAll('#ribbon .rb')].find(b => b.textContent.includes('Save as')).click(); [...document.querySelectorAll('.menu button')].find(b => b.textContent.startsWith('Macro-enabled')).click(); 0`);
  await waitFor(`__dl.length === 1`);
  await check('Save as › Macro-enabled workbook on a plain book: an .xlsm without VBA', `__zip(__dl[0].c).then(f => [__dl[0].n.split('.').pop(), __dl[0].t, f['[Content_Types].xml'].includes('<Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/>'), 'xl/vbaProject.bin' in f, __problems(f)])`, ['xlsm', XLSM_MIME, true, false, []]);

  // Leave a small book that autosaves, and a page without the stubs.
  await reset();
  await sleep(800);
  await reload();

  console.log(fails ? `\n${fails} FAILED` : '\nall grid macro checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
