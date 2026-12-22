// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP.
// DESTRUCTIVE: replaces the open workbook, wipes undo history, and the app autosaves to localStorage.
// Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/summarize-check.js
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

  // Source: header + 8 rows. One "n/a" in Sales, one blank Region (Sales 100).
  const setup = (mixed) => ev(`undoStack.length = 0; redoStack.length = 0; book = blankBook(); book.sheets[0].name = 'Sales Data'; useSheet(0); {
    const rows = [['Region','Month','Sales','Note'],['East','Jan','10','a'],['East','Feb','20',''],['West','Jan','5','b'],['West','Feb','n/a',''],['North','Jan','7',''],['North','Feb','8',''],['East','Jan','3',''],[${mixed ? "'2'" : "''"},'Jan','100','']];
    rows.forEach((row, r) => row.forEach((v, c) => setCell(id(c + 1, r + 1), v)));
    anchor = [1,1]; cur = [4,9]; changed(); } 0`);
  const grid = (c, r) => `(() => { const o = []; for (let y = 1; y <= ${r}; y++) { const row = []; for (let x = 1; x <= ${c}; x++) row.push(engine.display(id(x, y))); o.push(row); } return o; })()`;
  const run = (o) => ev(`(book.active && useSheet(0), summarize(${JSON.stringify(o)}))`);
  const sheetNames = `book.sheets.map(s => s.name)`;

  await setup();
  await run({ rows: 1, cols: null, values: 3, how: 'sum' });
  await check('one-way sum: new active sheet Summary', `[S().name, book.active]`, ['Summary', 1]);
  await check('one-way sum: labels, totals (blank-Region row counted in grand total only)', grid(2, 5), [['Sum of Sales', ''], ['East', '33'], ['North', '15'], ['West', '5'], ['Total', '153']]);
  await check('quoted source sheet', `['B2','B5'].every(k => S().cells[k].includes("'Sales Data'!$"))`, true);
  await check('live: edit source updates summary', `(() => { useSheet(0); setCell('C2','110'); changed(); useSheet(1); return engine.display('B2'); })()`, '133');
  await ev(`useSheet(0); setCell('C2','10'); changed(); useSheet(1); 0`);

  await run({ rows: 1, cols: 2, values: 3, how: 'sum' });
  await check('second run name', `S().name`, 'Summary 2');
  await check('two-way sum', grid(4, 5), [['Sum of Sales', 'Feb', 'Jan', 'Total'], ['East', '20', '13', '33'], ['North', '8', '7', '15'], ['West', '0', '5', '5'], ['Total', '28', '125', '153']]);

  await run({ rows: 1, cols: 2, values: 3, how: 'count' });
  await check('count counts non-blank values (text included)', grid(4, 5), [['Count of Sales', 'Feb', 'Jan', 'Total'], ['East', '1', '2', '3'], ['North', '1', '1', '2'], ['West', '1', '1', '2'], ['Total', '3', '5', '8']]);
  await run({ rows: 1, cols: 2, values: 3, how: 'average' });
  await check('average, none numeric shows #DIV/0!', `[engine.display('B4'), engine.display('C4'), engine.display('D2'), engine.display('D5')]`, ['#DIV/0!', '5', '11', '21.8571428571']);

  await setup(true);
  await run({ rows: 1, cols: null, values: 3, how: 'sum' });
  await check('mixed labels: number first, own rows only', grid(2, 6) + `.map(r => r.join('='))`, ['Sum of Sales=', '2=100', 'East=33', 'North=15', 'West=5', 'Total=153']);

  await setup();
  await ev(`anchor = [2,3]; cur = [2,3]; 0`);
  await run({ rows: 1, cols: null, values: 3, how: 'sum' });
  await check('cursor inside table uses whole table', grid(2, 5) + `.map(r => r[1])`, ['', '33', '15', '5', '153']);

  // Case-insensitive labels: East/east are one row (criteria match case-insensitively), rows add up to Total.
  await setup();
  await ev(`setCell('A9','east'); changed(); 0`);
  await run({ rows: 1, cols: null, values: 3, how: 'sum' });
  await check('case-insensitive labels: one row, rows add up', grid(2, 5), [['Sum of Sales', ''], ['East', '133'], ['North', '15'], ['West', '5'], ['Total', '153']]);

  // Dialog path: ask is stubbed (records what Summarize asks, answers like a user). Always restored.
  await ev(`window.__ask0 = window.ask; 0`);
  try {
    await setup();
    await ev(`window.ask = async (t, f, o) => { window.__asked = { t, f, o }; return { rows: '1', cols: '', val: f.find(x => x.name === 'val').value, how: f.find(x => x.name === 'how').value }; }; summarize()`);
    await check('dialog: title, fields, defaults (Values = numeric column, Combine = Sum)', `(() => { const a = __asked; return [a.t, a.f.map(x => x.label), a.f.find(x => x.name === 'cols').options[0], a.f.find(x => x.name === 'val').value, a.f.find(x => x.name === 'how').value]; })()`, ['Summarize', ['Rows', 'Columns', 'Values', 'Combine'], ['', '(none)'], '3', 'sum']);
    await check('dialog: builds summary', `[S().name, S().cells.A1, engine.display('B5')]`, ['Summary', 'Sum of Sales', '153']);
    await check('one undo removes Summary', `(() => { restore(undoStack, redoStack); return [${sheetNames}, S().name]; })()`, [['Sales Data'], 'Sales Data']);

    await ev(`anchor = [1,1]; cur = [4,1]; window.ask = async (t, f, o) => { window.__asked = { t, f, o }; return null; }; summarize({ rows: 1, cols: null, values: 3, how: 'sum' })`);
    await check('too small: message, no new sheet', `[typeof __asked.o.message, __asked.t, book.sheets.length]`, ['string', 'Summarize', 1]);
  } finally { await ev(`window.ask = window.__ask0; 0`); }

  ws.close();
  console.log(fails ? `${fails} FAILED` : 'ALL OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
