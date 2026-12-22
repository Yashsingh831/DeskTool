// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP and inspects the .xlsx bytes it saves.
// DESTRUCTIVE: replaces the open workbook, wipes undo history, and the app autosaves to localStorage.
// Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/xlsx-charts-check.js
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

// Saves the open book with xlsxBytes() (no download) and returns every zip entry as text.
const saved = () => ev(`(async () => {
  await loadScript('vendor/jszip.min.js');
  const z = await JSZip.loadAsync(await xlsxBytes()), o = {};
  for (const n in z.files) if (!z.files[n].dir) o[n] = await z.file(n).async('string');
  return o;
})()`);
const all = (s, re) => [...s.matchAll(re)].map(m => m[1]);
const relsOf = (files, part) => { const dir = part.replace(/[^/]+$/, ''), x = files[dir + '_rels/' + part.split('/').pop() + '.rels'] || ''; return [...x.matchAll(/<Relationship [^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g)].map(m => ({ id: m[1], target: new URL(m[2], 'http://x/' + dir).pathname.slice(1) })); };
// Well-formed XML, every relationship target exists, every added part has a content type.
const valid = async (name, files) => {
  const xml = Object.keys(files).filter(n => /\.(xml|rels)$/.test(n));
  const bad = await ev(`(${JSON.stringify(xml.map(n => [n, files[n]]))}).filter(([n, s]) => new DOMParser().parseFromString(s, 'application/xml').getElementsByTagName('parsererror').length).map(([n]) => n)`);
  const missing = []; for (const n of Object.keys(files).filter(n => n.endsWith('.rels'))) { const part = n.replace(/_rels\/(.*)\.rels$/, '$1'); for (const r of relsOf(files, part)) if (!files[r.target] && !/^http/.test(r.target)) missing.push(n + ' -> ' + r.target); }
  const ct = files['[Content_Types].xml'], added = Object.keys(files).filter(n => /^xl\/(drawings\/drawing|charts\/chart)\d+\.xml$/.test(n));
  eq(`structurally valid (${name}): bad XML, missing targets, missing overrides`, [bad, missing, added.filter(n => !ct.includes(`PartName="/${n}"`))], [[], [], []]);
};
const setBook = sheets => ev(`undoStack.length = 0; redoStack.length = 0; book = blankBook(); book.sheets = ${JSON.stringify(sheets)}.map(s => ({ ...blankSheet(s.name), ...s })); useSheet(0); changed(); 0`);
const table = { A1: 'Month', B1: 'Sales', C1: 'Costs' };
['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'].forEach((m, i) => Object.assign(table, { ['A' + (i + 2)]: m, ['B' + (i + 2)]: String(10 * (i + 1)), ['C' + (i + 2)]: String(i + 1.5) }));
const chart = (type, i = 0) => ({ type, range: 'A1:C7', x: 300, y: 30 + i * 10, w: 460, h: 280, title: `My ${type} chart` });
const TYPES = { col: 'barChart', stacked: 'barChart', bar: 'barChart', line: 'lineChart', area: 'areaChart', scatter: 'scatterChart', pie: 'pieChart', doughnut: 'doughnutChart' };

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && t.url.endsWith('grid.html'));
  if (!page) throw new Error('no grid.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };

  await check('no charts, no drawings', async () => {
    await setBook([{ name: 'Sheet1', cells: table }]);
    eq('no charts, no drawings', Object.keys(await saved()).filter(n => /^xl\/(drawings|charts)\//.test(n)), []);
  });

  let files;
  await check('one chart per type', async () => {
    await setBook([{ name: 'Sheet1', cells: table, charts: Object.keys(TYPES).map(chart) }]);
    files = await saved(); await valid('one chart per type', files);
    const charts = Object.keys(files).filter(n => /^xl\/charts\/chart\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
    eq('one chart per type: 8 chart parts', charts.length, 8);
    eq('one chart per type: mapped elements', charts.map(n => files[n].match(/<c:(\w+Chart)>/)?.[1]), Object.values(TYPES));
    const x = files[charts[0]];
    eq('col: barDir col, clustered', [/<c:barDir val="col"\/>/.test(x), /<c:grouping val="clustered"\/>/.test(x)], [true, true]);
    eq('stacked: stacked + overlap 100', [/<c:grouping val="stacked"\/>/.test(files[charts[1]]), /<c:overlap val="100"\/>/.test(files[charts[1]])], [true, true]);
    eq('bar: barDir bar', /<c:barDir val="bar"\/>/.test(files[charts[2]]), true);
    eq('col: 2 series', (x.match(/<c:ser>/g) || []).length, 2);
    eq('col: cat formula', all(x, /<c:cat>.*?<c:f>(.*?)<\/c:f>/g)[0], "'Sheet1'!$A$2:$A$7");
    eq('col: first val formula', all(x, /<c:val>.*?<c:f>(.*?)<\/c:f>/g)[0], "'Sheet1'!$B$2:$B$7");
    eq('col: tx formula', all(x, /<c:tx><c:strRef><c:f>(.*?)<\/c:f>/g)[0], "'Sheet1'!$B$1");
    eq('col: cached values', all(x.split('<c:val>')[1].split('</c:val>')[0], /<c:v>(.*?)<\/c:v>/g), ['10', '20', '30', '40', '50', '60']);
    eq('col: cached categories', all(x.split('<c:cat>')[1].split('</c:cat>')[0], /<c:v>(.*?)<\/c:v>/g), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
    eq('col: cached series name', all(x, /<c:tx><c:strRef>.*?<c:v>(.*?)<\/c:v>/g), ['Sales', 'Costs']);
    eq('col: title text', /<a:t>My col chart<\/a:t>/.test(x), true);
    eq('scatter: markers only', /<c:scatterStyle val="lineMarker"\/>/.test(files[charts[5]]) && /<a:ln[^>]*><a:noFill\/><\/a:ln>/.test(files[charts[5]]), true);
    eq('anchor from: col 3, row 0 (x 300-44, y 30-21)', files['xl/drawings/drawing1.xml'].match(/<xdr:from><xdr:col>(\d+)<\/xdr:col><xdr:colOff>(\d+)<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row><xdr:rowOff>(\d+)<\/xdr:rowOff>/).slice(1).map(Number), [3, (300 - 44 - 3 * 72) * 9525, 0, 9 * 9525]);
  });

  await check('chart on sheet 2', async () => {
    const s2 = { ...table, B2: '7' };
    await setBook([{ name: 'Sheet1', cells: { A1: 'x' } }, { name: 'Sheet2', cells: s2, notes: { A1: 'a note' }, charts: [chart('col')] }]);
    const f = await saved(); await valid('chart on sheet 2, with a note', f);
    eq('chart on sheet 2: drawing before legacyDrawing', /<drawing r:id="[^"]+"\/><legacyDrawing /.test(f['xl/worksheets/sheet2.xml']), true);
    eq('chart on sheet 2: sheet1 has no drawing', /<drawing /.test(f['xl/worksheets/sheet1.xml']), false);
    const rid = f['xl/worksheets/sheet2.xml'].match(/<drawing r:id="([^"]+)"\/>/)?.[1];
    const dr = relsOf(f, 'xl/worksheets/sheet2.xml').find(r => r.id === rid)?.target;
    const cid = f[dr]?.match(/<c:chart [^>]*r:id="([^"]+)"/)?.[1], cp = relsOf(f, dr).find(r => r.id === cid)?.target;
    eq('chart on sheet 2: sheet2 -> drawing -> chart resolves', [!!rid, !!f[dr], !!f[cp]], [true, true, true]);
    eq('chart on sheet 2: values from sheet 2', all(f[cp].split('<c:val>')[1], /<c:v>(.*?)<\/c:v>/g)[0], '7');
  });

  await check('quoted sheet name', async () => {
    await setBook([{ name: "Bob's Q1", cells: table, charts: [chart('line')] }]);
    const f = await saved(); await valid('quoted sheet name', f);
    eq('quoted sheet name', all(f['xl/charts/chart1.xml'], /<c:f>(.*?)<\/c:f>/g).slice(0, 3), ["'Bob''s Q1'!$B$1", "'Bob''s Q1'!$A$2:$A$7", "'Bob''s Q1'!$B$2:$B$7"]);
  });

  await check('frozen and scrolled: same anchor', async () => {
    const tall = { ...table }; for (let r = 8; r < 120; r++) tall['A' + r] = String(r);
    await setBook([{ name: 'Sheet1', cells: tall, colW: { 1: 100 }, freeze: { row: true, col: true }, charts: [chart('col')] }]);
    await ev(`wrap.scrollTop = 600; wrap.scrollLeft = 400; new Promise(r => setTimeout(r, 50))`);
    const from = (await saved())['xl/drawings/drawing1.xml'].match(/<xdr:from>(.*?)<\/xdr:from>/)[1];
    eq('frozen and scrolled: same anchor', all(from, />(\d+)</g).map(Number), [3, (300 - 44 - 100 - 72 - 72) * 9525, 0, 9 * 9525]);
  });

  await ev(`wrap.scrollTop = 0; wrap.scrollLeft = 0; 0`);

  // A hidden B3 (filter or merge) used to make rowH 0 and hang the save; time out instead of waiting forever.
  const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('xlsxBytes() did not finish in 5 s (hang)')), ms))]);
  const fromOf = f => all(f['xl/drawings/drawing1.xml'].match(/<xdr:from>(.*?)<\/xdr:from>/)[1], />(\d+)</g).map(Number);
  for (const [name, extra] of [['filter hides row 3', { filter: { range: 'A1:C7', hide: { 1: ['Feb'] } } }], ['merge B2:C3', { merges: ['B2:C3'] }]]) {
    await check(name, async () => {
      await setBook([{ name: 'Sheet1', cells: table, ...extra, charts: [chart('col')] }]);
      eq(`${name}: save finishes, same anchor`, fromOf(await within(saved(), 5000)), [3, (300 - 44 - 3 * 72) * 9525, 0, 9 * 9525]);
    });
  }
  await check('control character', async () => {
    await setBook([{ name: 'Sheet1', cells: { ...table, B1: 'Sa\x01les' }, charts: [chart('col')] }]);
    const f = await saved(); await valid('control character in a header', f);
    eq('control character: dropped from the cached name', all(f['xl/charts/chart1.xml'], /<c:tx><c:strRef>.*?<c:v>(.*?)<\/c:v>/g)[0], 'Sales');
  });

  // Reading back: save with xlsxBytes(), optionally edit the zip, reopen with openBuffer.
  const reopen = (edit = '') => ev(`(async () => {
    const said = [], ask0 = window.ask; window.ask = async (t, f, o) => { said.push(o?.message); return null; }; // records say() text, no dialog
    let bytes = await xlsxBytes();
    // edit: statements run with z (the JSZip) and ed(part, from, to), a text replace in one part.
    ${edit ? `const z = await JSZip.loadAsync(bytes), ed = async (n, a, b) => z.file(n, (await z.file(n).async('string')).split(a).join(b)); ${edit}; bytes = await z.generateAsync({ type: 'uint8array' });` : ''}
    const { skipped } = await XlsxCharts.read(bytes, { colW: () => 72, rowH: 21, cols: COLS, rows: ROWS });
    try { await openBuffer('t.xlsx', bytes); } finally { window.ask = ask0; }
    const msg = said.join('|');
    return { charts: book.sheets.map(s => s.charts), cells: book.sheets.map(s => s.cells), skipped, msg };
  })()`);
  const shape = cs => cs.map(c => [c.type, c.title, c.range, c.x, c.y, c.w, c.h]);
  const like = (got, want) => got.map((c, i) => [c.type, c.title, c.range, ...['x', 'y', 'w', 'h'].map(k => Math.abs(c[k] - want[i]?.[k]) <= 2 ? want[i][k] : c[k])]);
  const roundTrip = async (name, sheet) => { await setBook([sheet]); const { charts } = await reopen(); eq(name, like(charts[0], sheet.charts), shape(sheet.charts)); };
  const eight = Object.keys(TYPES).map(chart);

  await check('round trip', () => roundTrip('round trip: 8 charts, type/title/range, x/y/w/h within 2 px', { name: 'Sheet1', cells: table, charts: eight }));
  await check('plain numbers round trip', () => roundTrip('plain numbers round trip', { name: 'Sheet1', cells: { B2: '1', C2: '2', B3: '3', C3: '4', B4: '5', C4: '6' }, charts: [{ type: 'col', range: 'B2:C4', x: 400, y: 50, w: 300, h: 200, title: '' }] }));
  await check('position with custom widths', () => roundTrip('position with custom widths', { name: 'Sheet1', cells: table, colW: { 1: 150, 2: 150, 3: 150 }, charts: [{ ...chart('col'), x: 44 + 450 + 72 + 10 }] }));
  await check('quoted sheet name', () => roundTrip("quoted sheet name: round trip on Bob's Q1", { name: "Bob's Q1", cells: table, charts: [chart('line'), chart('pie', 1)] }));

  // Opens the eight-chart book after an edit; returns [types, ranges, skipped reasons, message, B2 kept].
  const edited = async edit => {
    await setBook([{ name: 'Sheet1', cells: table, charts: eight }]);
    const r = await reopen(edit);
    return [r.charts[0].map(c => c.type), r.charts[0].map(c => c.range), r.skipped, r.msg, r.cells[0].B2];
  };
  const types8 = Object.keys(TYPES), ranges = n => Array(n).fill('A1:C7');

  await check('foreign types', async () => {
    const [types] = await edited(`await ed('xl/charts/chart3.xml', 'c:barChart>', 'c:bar3DChart>'); await ed('xl/charts/chart1.xml', 'c:barChart>', 'c:radarChart>')`);
    eq('foreign types: bar3D (barDir bar) -> bar, radar -> col', types, types8);
  });

  await check('other-sheet chart skipped', async () => {
    const [types, , skipped, msg] = await edited(`await ed('xl/charts/chart2.xml', "'Sheet1'!", "'Sheet2'!")`);
    eq('other-sheet chart skipped: others open, 1 skipped, message', [types, skipped.length, msg.includes('1 chart')], [types8.filter(t => t !== 'stacked'), 1, true]);
  });

  await check('outside area', async () => {
    eq("outside Grid's area: skipped with reason", (await edited(`await ed('xl/charts/chart1.xml', '$B$2:$B$7', '$B$2:$B$501')`)).slice(0, 4), [types8.slice(1), ranges(7), ["its data is outside Grid's area"], "1 chart was not opened: its data is outside Grid's area."]);
  });
  await check('whole columns', async () => {
    eq('whole columns: skipped with reason', (await edited(`await ed('xl/charts/chart1.xml', '$B$2:$B$7', '$B:$B')`)).slice(0, 3), [types8.slice(1), ranges(7), ['it uses whole columns']]);
  });
  await check('chartEx', async () => {
    eq("chartEx: skipped with reason", (await edited(`await ed('xl/drawings/_rels/drawing1.xml.rels', 'relationships/chart" Target="../charts/chart1.xml"', 'relationships/chartEx" Target="../charts/chart1.xml"')`)).slice(0, 3), [types8.slice(1), ranges(7), ["Grid can't show this chart type"]]);
  });
  await check('combo chart', async () => {
    const line = `<c:lineChart><c:grouping val="standard"/><c:ser><c:idx val="2"/><c:order val="2"/><c:val><c:numRef><c:f>'Sheet1'!$D$2:$D$7</c:f></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:lineChart>`;
    const [types, rs] = await edited(`await ed('xl/charts/chart1.xml', '</c:barChart>', ${JSON.stringify('</c:barChart>' + line)})`);
    eq('combo chart: type from the first, range covers all', [types[0], rs[0]], ['col', 'A1:D7']);
  });
  await check('extLst ignored', async () => {
    const ext = `<c:extLst><c:ext uri="{x}"><c15:filteredBarSeries xmlns:c15="http://schemas.microsoft.com/office/drawing/2012/chart"><c15:ser><c:idx val="9"/><c:val><c:numRef><c:f>'Sheet1'!$F$2:$F$9</c:f></c:numRef></c:val></c15:ser></c15:filteredBarSeries></c:ext></c:extLst>`;
    const [types, rs, skipped] = await edited(`await ed('xl/charts/chart1.xml', '</c:barChart>', ${JSON.stringify(ext + '</c:barChart>')})`);
    eq('extLst series ignored', [types, rs, skipped], [types8, ranges(8), []]);
  });
  await check('bad relationships', async () => {
    const add = r => `await ed('xl/worksheets/_rels/sheet1.xml.rels', '</Relationships>', '${r}</Relationships>')`;
    const want = [types8, ranges(8), [], '', '10'];
    eq('hyperlink rel with a stray % in Target: opens with cells and charts', await edited(add('<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="100%.html" TargetMode="External"/>')), want);
    eq('rel without Type: opens with cells and charts', await edited(add('<Relationship Id="rId91" Target="x.xml"/>')), want);
  });

  await check('chart reading throws', async () => {
    await setBook([{ name: 'Sheet1', cells: table, charts: eight }]);
    const r = await ev(`(async () => {
      const bytes = await xlsxBytes(), said = [], ask0 = window.ask, read0 = XlsxCharts.read;
      window.ask = async (t, f, o) => { said.push(o?.message); return null; }; XlsxCharts.read = async () => { throw new URIError('URI malformed'); };
      try { await openBuffer('t.xlsx', bytes); } finally { window.ask = ask0; XlsxCharts.read = read0; }
      return [book.sheets[0].cells.B2, book.sheets[0].charts.length, said.some(m => /could not be read/.test(m))];
    })()`);
    eq('chart reading throws: cells open without charts, message', r, ['10', 0, true]);
  });

  await check('.xlsx without charts still opens', async () => {
    await setBook([{ name: 'Sheet1', cells: { ...table, D2: '=B2+C2' } }]);
    const r = await reopen();
    eq('.xlsx without charts still opens', [r.charts, r.cells[0].B2, r.cells[0].A3, r.cells[0].D2, r.skipped, r.msg], [[[]], '10', 'Feb', '=B2+C2', [], '']);
  });

  await ev(`undoStack.length = 0; redoStack.length = 0; book = blankBook(); useSheet(0); changed(); 0`);
  console.log(fails ? `\n${fails} FAILED` : '\nall xlsx chart checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
