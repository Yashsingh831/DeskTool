// Drives a running Desk window (--remote-debugging-port=9223) over CDP: Grid (chart drawing unchanged) or Show (charts, media).
// DESTRUCTIVE: replaces the open book/deck and wipes undo history. Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=show --remote-debugging-port=9223 --user-data-dir=<scratch dir>     (or --open=grid for the Grid check)
//   DESK_TEST=1 node tests/show-media-check.js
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
const check = async (name, fn) => { try { await fn(); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };

// What Grid drew for the two charts below, captured from the code before drawChart moved to common.js.
const GRID_EXPECTED = ["<svg viewBox=\"0 0 460 280\" xmlns=\"http://www.w3.org/2000/svg\" font-family=\"Segoe UI, sans-serif\" font-size=\"11\"><text x=\"230\" y=\"20\" text-anchor=\"middle\" font-size=\"14\" fill=\"#404040\">T &lt;1&gt;</text><line x1=\"50\" y1=\"246\" x2=\"350\" y2=\"246\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"250\" text-anchor=\"end\" fill=\"#595959\">0</text><line x1=\"50\" y1=\"193\" x2=\"350\" y2=\"193\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"197\" text-anchor=\"end\" fill=\"#595959\">10</text><line x1=\"50\" y1=\"140\" x2=\"350\" y2=\"140\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"144\" text-anchor=\"end\" fill=\"#595959\">20</text><line x1=\"50\" y1=\"87\" x2=\"350\" y2=\"87\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"91\" text-anchor=\"end\" fill=\"#595959\">30</text><line x1=\"50\" y1=\"34\" x2=\"350\" y2=\"34\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"38\" text-anchor=\"end\" fill=\"#595959\">40</text><text x=\"100\" y=\"260\" text-anchor=\"middle\" fill=\"#595959\">Jan</text><text x=\"200\" y=\"260\" text-anchor=\"middle\" fill=\"#595959\">Feb</text><text x=\"300\" y=\"260\" text-anchor=\"middle\" fill=\"#595959\">Mar</text><rect x=\"65\" y=\"193\" width=\"35\" height=\"53\" fill=\"#4472c4\"><title>Sales · Jan: 10</title></rect><rect x=\"165\" y=\"140\" width=\"35\" height=\"106\" fill=\"#4472c4\"><title>Sales · Feb: 20</title></rect><rect x=\"265\" y=\"60.5\" width=\"35\" height=\"185.5\" fill=\"#4472c4\"><title>Sales · Mar: 35</title></rect><rect x=\"100\" y=\"238.05\" width=\"35\" height=\"7.949999999999989\" fill=\"#ed7d31\"><title>Costs · Jan: 1.5</title></rect><rect x=\"200\" y=\"232.75\" width=\"35\" height=\"13.25\" fill=\"#ed7d31\"><title>Costs · Feb: 2.5</title></rect><rect x=\"300\" y=\"227.45\" width=\"35\" height=\"18.55000000000001\" fill=\"#ed7d31\"><title>Costs · Mar: 3.5</title></rect><line x1=\"50\" y1=\"246\" x2=\"350\" y2=\"246\" stroke=\"#bfbfbf\"></line><rect x=\"360\" y=\"40\" width=\"10\" height=\"10\" fill=\"#4472c4\"></rect><text x=\"374\" y=\"49\" fill=\"#404040\">Sales</text><rect x=\"360\" y=\"58\" width=\"10\" height=\"10\" fill=\"#ed7d31\"></rect><text x=\"374\" y=\"67\" fill=\"#404040\">Costs</text></svg>","<svg viewBox=\"0 0 300 240\" xmlns=\"http://www.w3.org/2000/svg\" font-family=\"Segoe UI, sans-serif\" font-size=\"11\"><text x=\"150\" y=\"20\" text-anchor=\"middle\" font-size=\"14\" fill=\"#404040\">P</text><path d=\"M95,130 L95,46 A84,84 0 0 1 164.13064473506714,82.28256127458292 Z\" fill=\"#4472c4\" stroke=\"#fff\"></path><text x=\"120.37388519358977\" y=\"85.65410099933473\" text-anchor=\"middle\" fill=\"#fff\" font-weight=\"600\">15%</text><path d=\"M95,130 L164.13064473506714,82.28256127458292 A84,84 0 0 1 115.10251580015483,211.55911266378837 Z\" fill=\"#ed7d31\" stroke=\"#fff\"></path><text x=\"146.05188685062365\" y=\"153.36142683252245\" text-anchor=\"middle\" fill=\"#fff\" font-weight=\"600\">31%</text><path d=\"M95,130 L115.10251580015483,211.55911266378837 A84,84 0 1 1 94.99999999999999,46 Z\" fill=\"#a5a5a5\" stroke=\"#fff\"></path><text x=\"40.79809547424625\" y=\"140.58130274194065\" text-anchor=\"middle\" fill=\"#fff\" font-weight=\"600\">54%</text><rect x=\"200\" y=\"40\" width=\"10\" height=\"10\" fill=\"#4472c4\"></rect><text x=\"214\" y=\"49\" fill=\"#404040\">Jan</text><rect x=\"200\" y=\"58\" width=\"10\" height=\"10\" fill=\"#ed7d31\"></rect><text x=\"214\" y=\"67\" fill=\"#404040\">Feb</text><rect x=\"200\" y=\"76\" width=\"10\" height=\"10\" fill=\"#a5a5a5\"></rect><text x=\"214\" y=\"85\" fill=\"#404040\">Mar</text></svg>"];

const gridChecks = () => check('grid chart unchanged', async () => {
  const got = await ev(`(async () => {
    undoStack.length = 0; redoStack.length = 0; book = blankBook();
    const cells = { A1: 'Month', B1: 'Sales', C1: 'Costs', A2: 'Jan', B2: '10', C2: '1.5', A3: 'Feb', B3: '20', C3: '2.5', A4: 'Mar', B4: '35', C4: '3.5' };
    book.sheets = [{ ...blankSheet('S'), cells, charts: [{ type: 'col', range: 'A1:C4', x: 300, y: 30, w: 460, h: 280, title: 'T <1>' }, { type: 'pie', range: 'A1:B4', x: 300, y: 330, w: 300, h: 240, title: 'P' }] }];
    useSheet(0); changed(); renderCharts();
    return [...document.querySelectorAll('#charts .chart svg')].map(s => s.outerHTML);
  })()`);
  eq('grid chart unchanged: col and pie SVG byte-equal', got, GRID_EXPECTED);
});

// Opens the chart dialog by running `start` (an expression returning a promise), lets `edit` change it, presses OK.
const viaDialog = (start, edit = '') => ev(`(async () => {
  const p = ${start}; const d = openDlg(); if (!d) throw new Error('no chart dialog');
  ${edit}; d.querySelector('.primary').click(); return await p;
})()`);
// A closed dialog stays in the DOM until its close event fires: always take the open one.
const reset = () => ev(`deck = blankDeck(); current = 0; selId = editingId = null; undoStack.length = 0; redoStack.length = 0; changed(); 0`);

const showChecks = async () => {
  await ev(`window.openDlg = () => [...document.querySelectorAll('dialog.chart-dlg[open]')].pop(); 0`);
  await check('insert chart', async () => {
    await reset();
    const r = await ev(`(async () => {
      const p = insertChart('col'); openDlg().querySelector('.primary').click(); const e = await p;
      return { c: { type: e.chart.type, title: e.chart.title, cats: e.chart.cats, n: e.chart.series.length }, svg: !!document.querySelector('#editor .el-chart svg'), thumb: !!document.querySelector('#thumbs .el-chart svg') };
    })()`);
    eq('insert chart: data', r.c, { type: 'col', title: '', cats: ['Category 1', 'Category 2', 'Category 3', 'Category 4'], n: 3 });
    eq('insert chart: svg in the slide and thumbnail', [r.svg, r.thumb], [true, true]);
  });
  await check('cancel insert', async () => {
    await reset();
    const r = await ev(`(async () => { const p = insertChart('pie'); openDlg().querySelector('[data-c]').click(); return [await p, S().els.length, undoStack.length]; })()`);
    eq('cancel insert: nothing added', r, [null, 2, 0]);
  });
  await check('edit chart numbers', async () => {
    await reset();
    await viaDialog(`insertChart('col')`);
    const r = await ev(`(async () => {
      const e = S().els.find(x => x.type === 'chart'), p = editChart(e.id), d = openDlg();
      d.querySelectorAll('.cd-val[data-s="0"]').forEach((i, k) => (i.value = [1, 'x', 3, 4][k]));
      d.querySelector('.cd-title').value = 'Sales <b>'; d.querySelector('.cd-type').value = 'line'; d.querySelector('.primary').click(); await p;
      return [e.chart.series[0].vals, e.chart.title, e.chart.type];
    })()`);
    eq('edit chart numbers: non-number stored as 0', r, [[1, 0, 3, 4], 'Sales <b>', 'line']);
  });
  await check('dialog add and remove', async () => {
    await reset();
    const r = await viaDialog(`insertChart('col')`, `for (const a of ['row+', 'row+', 'ser+', 'ser-', 'ser-', 'row-']) d.querySelector('[data-a="' + a + '"]').click()`);
    eq('dialog add and remove: 5 rows, 2 series, equal lengths', [r.chart.cats.length, r.chart.series.length, r.chart.series.map(s => s.vals.length)], [5, 2, [5, 5]]);
  });
  await check('double-click edits', async () => {
    await reset();
    await viaDialog(`insertChart('col')`);
    const r = await ev(`(async () => {
      const d = editor.querySelector('.el-chart'); d.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const dlg = openDlg(); const open = !!dlg; dlg?.querySelector('[data-c]').click(); return open;
    })()`);
    eq('double-click edits: dialog opens', r, true);
  });
  await check('chart undo', async () => {
    await reset();
    await viaDialog(`insertChart('col')`);
    const r = await ev(`(async () => { const before = S().els.some(e => e.type === 'chart'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); return [before, S().els.some(e => e.type === 'chart')]; })()`);
    eq('chart undo: Ctrl+Z removes the chart', r, [true, false]);
  });
  await check('chart copy and duplicate', async () => {
    await reset();
    await viaDialog(`insertChart('pie')`);
    const r = await ev(`(() => { copyEl(); pasteEl(); dupSlide(); return deck.slides.map(s => s.els.filter(e => e.type === 'chart').length); })()`);
    eq('chart copy and duplicate: 2 charts, then 2 on the copied slide', r, [2, 2]);
  });
  await check('chart in show and PDF markup', async () => {
    await reset();
    await viaDialog(`insertChart('doughnut')`);
    const r = await ev(`(() => { fillPrint(); return [slideHTML(S(), 'show').includes('<svg viewBox'), $('printAll').querySelector('.el-chart svg') != null]; })()`);
    eq('chart in show and PDF markup', r, [true, true]);
  });
  await check('chart in .show.json', async () => {
    await reset();
    await viaDialog(`insertChart('area')`, `d.querySelector('.cd-title').value = 'Q1'`);
    const r = await ev(`(() => {
      const back = deckFromJson(JSON.stringify(deck)), bad = JSON.parse(JSON.stringify(deck)); const was = S().els.find(e => e.type === 'chart');
      bad.slides[0].els.find(e => e.type === 'chart').chart.type = 'radar';
      return [back.slides[0].els.find(e => e.type === 'chart').chart, was.chart, deckFromJson(JSON.stringify(bad)).slides[0].els.find(e => e.type === 'chart').chart.type];
    })()`);
    eq('chart in .show.json: data kept', r[0], r[1]);
    eq('chart in .show.json: unknown type falls back to col', r[2], 'col');
  });
};

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && /(grid|show)\.html$/.test(t.url));
  if (!page) throw new Error('no grid.html or show.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  if (page.url.endsWith('grid.html')) await gridChecks(); else await showChecks();
  if (page.url.endsWith('show.html')) await ev(`deck = blankDeck(); current = 0; undoStack.length = 0; redoStack.length = 0; changed(); 0`);
  console.log(fails ? `\n${fails} FAILED` : '\nall checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
