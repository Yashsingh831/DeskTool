// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP: conditional formatting, dropdown lists, frozen
// panes, filters and hidden gridlines written to and read from .xlsx.
// DESTRUCTIVE: replaces the open workbook. Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/xlsx-rules-check.js
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
let fails = 0, ws, nid = 0; const pend = new Map();
const ev = async expr => {
  const id = ++nid, p = new Promise(r => pend.set(id, r));
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  const m = await p;
  if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text);
  return m.result.result.value;
};
// Key order does not matter: a format read back has its keys in another order.
const sorted = v => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v);
const eq = (name, got, want) => { const ok = JSON.stringify(sorted(got)) === JSON.stringify(sorted(want)); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const check = async (name, expr, want) => { try { eq(name, await ev(expr), want); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

(async () => {
  const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page' && t.url.endsWith('grid.html'));
  if (!page) throw new Error('no grid.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await ev(`window.closeDlgs = () => { const t = [...document.querySelectorAll('dialog[open] .msg')].map(m => m.textContent).join(''); document.querySelectorAll('dialog[open]').forEach(d => d.close()); return t; }; loadScript(SHEETJS).then(() => loadScript(JSZIPLIB)).then(() => 0)`);

  /* ---- round trips through the real save and open ---- */
  const trip = sheet => ev(`(async () => { closeDlgs(); book = blankBook(); Object.assign(book.sheets[0], ${JSON.stringify(sheet)}); useSheet(0); changed();
    const b = await xlsxBytes(); await openBuffer('t.xlsx', b.buffer); await new Promise(r => setTimeout(r, 20)); return [closeDlgs(), S(), [...Array(12)].map((_, i) => rowEls[i + 1].style.display === 'none' ? i + 1 : 0).filter(Boolean)]; })()`);
  const same = async (name, sheet, key, want = sheet[key]) => { try { const [msg, s] = await trip(sheet); eq(name, [msg, s[key]], ['', want]); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
  const cells = Object.fromEntries([['A1', 'Item'], ['B1', 'Qty'], ...['Tea', 'Milk', 'Tea', 'Rice'].flatMap((v, i) => [['A' + (i + 2), v], ['B' + (i + 2), String((i + 1) * 1000)]])]), red = { bg: '#ffc7ce', fg: '#9c0006' };
  const C = (type, o = {}) => ({ range: 'B2:B5', type, v1: '', v2: '', ...red, ...o });
  for (const [name, c] of [['greater than', C('gt', { v1: '1500' })], ['less than', C('lt', { v1: '-2.5' })], ['between', C('between', { v1: '1', v2: '3000' })], ['equal to a number', C('eq', { v1: '2000' })], ['equal to a text with quotes', C('eq', { v1: 'say "hi" & <go>' })],
    ['text that contains', C('text', { v1: 'a"b&c' })], ['duplicates', C('dup')], ['top 10', C('top10')], ['blanks', C('blank')], ['only a fill', { range: 'B2', type: 'gt', v1: '1', v2: '', bg: '#ffeb9c' }], ['only a text color', { range: 'B2', type: 'gt', v1: '1', v2: '', fg: '#c00000' }],
    ['color scale', { range: 'B2:B5', type: 'scale', v1: '', v2: '' }], ['data bars', { range: 'B2:B5', type: 'bars', v1: '', v2: '' }]]) await same('conditional: ' + name, { cells, cond: [c] }, 'cond');
  await same('conditional: several rules keep their order', { cells, cond: [C('gt', { v1: '1' }), C('gt', { v1: '2500', bg: '#c6efce', fg: '#006100' }), C('dup', { range: 'A2:A5' })] }, 'cond');
  await same('dropdown lists', { cells, fmt: { A2: { list: 'Tea,Milk,Rice' }, A3: { list: 'Tea,Milk,Rice', b: true }, C9: { list: 'Yes,No' }, D1: { list: 'a "b",<c> & d' } } }, 'fmt');
  await same('a list written with spaces', { cells, fmt: { A2: { list: 'Yes, No' } } }, 'fmt', { A2: { list: 'Yes,No' } });
  { const list = Array.from({ length: 60 }, (_, i) => 'item' + i).join(), [msg, s] = await trip({ cells, fmt: { A2: { list, b: true } } }); eq('a list too long for Excel is left out, and said', [/longer than 255/.test(msg), s.fmt], [true, { A2: { b: true } }]); }
  for (const f of [{ row: true, col: false }, { row: false, col: true }, { row: true, col: true }]) await same('frozen: ' + JSON.stringify(f), { cells, freeze: f }, 'freeze');
  await same('a filter with nothing hidden', { cells, filter: { range: 'A1:B5', hide: {} } }, 'filter');
  { const f = { range: 'A1:B5', hide: { 1: ['Tea'] } }, [msg, s, gone] = await trip({ cells, filter: f }); eq('a filter hiding rows', [msg, s.filter, gone], ['', f, [2, 4]]); }
  { const f = { range: 'A1:B6', hide: { 2: ['1000', ''] } }, [msg, s, gone] = await trip({ cells, filter: f, fmt: { B2: { n: 'number', dec: 0 }, B3: { n: 'number', dec: 0 } } }); eq('a filter on formatted numbers and blanks', [msg, s.filter, gone], ['', f, [2, 6]]); }
  await check('gridlines off', `(async () => { book = blankBook(); setCell('A1', 'x'); book.view.grid = false; changed(); const b = await xlsxBytes(); book.view.grid = true; await openBuffer('t.xlsx', b.buffer); const g = book.view.grid; book.view.grid = true; return [closeDlgs(), g]; })()`, ['', false]);
  await check('everything on one sheet, with a chart, a note, a merge and styling; the parts stand in Excel\'s order', `(async () => { book = blankBook(); Object.assign(S(), { cells: ${JSON.stringify(cells)}, notes: { A2: 'hi' }, merges: ['D1:E1'], fmt: { A1: { b: true, bg: '#ffff00' }, A3: { list: 'a,b' } }, freeze: { row: true, col: false }, cond: [{ range: 'B2:B5', type: 'gt', v1: '1', v2: '', bg: '#ffeb9c' }], filter: { range: 'A1:B5', hide: { 1: ['Rice'] } }, charts: [{ type: 'col', range: 'A1:B5', x: 300, y: 60, w: 300, h: 200, title: 'T' }] }); changed();
    const b = await xlsxBytes(), x = await (await JSZip.loadAsync(b)).file('xl/worksheets/sheet1.xml').async('string'); return [...new DOMParser().parseFromString(x, 'application/xml').documentElement.children].map(e => e.localName); })()`, ['dimension', 'sheetViews', 'cols', 'sheetData', 'autoFilter', 'mergeCells', 'conditionalFormatting', 'dataValidations', 'ignoredErrors', 'drawing', 'legacyDrawing']);

  /* ---- files from elsewhere: what is read, and what is named as lost ---- */
  const open = o => ev(`(async () => { const o = ${JSON.stringify(o)}, z = new JSZip(), R = '${R}', rel = (i, t, p) => '<Relationship Id="rId' + i + '" Type="' + R + '/' + t + '" Target="' + p + '"/>', rels = x => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + x + '</Relationships>';
    z.file('_rels/.rels', rels(rel(1, 'officeDocument', 'xl/workbook.xml'))); z.file('xl/workbook.xml', '<workbook ${NS} xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/><sheet name="It\\'s" sheetId="2" r:id="rId3"' + (o.state || '') + '/></sheets></workbook>');
    z.file('xl/_rels/workbook.xml.rels', rels(rel(1, 'worksheet', 'worksheets/sheet1.xml') + rel(2, 'styles', 'styles.xml') + rel(3, 'worksheet', 'worksheets/sheet2.xml')));
    z.file('xl/styles.xml', '<styleSheet ${NS}><dxfs>' + (o.dxf || '<dxf><fill><patternFill><bgColor rgb="FFFFFF00"/></patternFill></fill></dxf>') + '</dxfs></styleSheet>'); z.file('xl/worksheets/sheet2.xml', '<worksheet ${NS}><sheetData/></worksheet>');
    z.file('xl/worksheets/sheet1.xml', '<worksheet ${NS}>' + (o.before || '') + '<sheetData>' + (o.rows || '') + '</sheetData>' + (o.after || '') + '</worksheet>');
    const r = await XlsxRules.read(await z.generateAsync({ type: 'uint8array' }), { cols: COLS, rows: ROWS, relsOf: XlsxCharts.relsOf, cells: (i, k) => { const v = (o.cells || {})[i + k] || ''; return [v, v]; } }); return [r.bySheet[0][o.key || 'cond'], r.lost]; })()`);
  const file = async (name, o, got, lost = []) => { try { eq('file: ' + name, await open(o), [got, lost]); } catch (e) { fails++; console.log(`FAIL file: ${name} — ${e.message.split('\n')[0]}`); } };
  const cf = (rule, sqref = 'A1') => `<conditionalFormatting sqref="${sqref}">${rule}</conditionalFormatting>`, COND = ['some conditional formatting'], LIST = ['data validation other than typed-in lists'], Y = { v2: '', bg: '#ffff00' };
  const gt = '<cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>5</formula></cfRule>';
  await file('one rule over two areas', { after: cf(gt, 'A1:A3 C1') }, [{ range: 'A1:A3', type: 'gt', v1: '5', ...Y }, { range: 'C1', type: 'gt', v1: '5', ...Y }]);
  await file('a rule for a whole column is cut to the grid', { after: cf(gt, 'A1:A1048576') }, [{ range: 'A1:A500', type: 'gt', v1: '5', ...Y }]);
  await file('a rule comparing with another cell', { after: cf(gt.replace('5', '$B$1')) }, [], COND);
  await file('a formula rule', { after: cf('<cfRule type="expression" dxfId="0" priority="1"><formula>A1&gt;1</formula></cfRule>') }, [], COND);
  await file('bold in a rule: the color stays, the bold is named', { dxf: '<dxf><font><b/><color rgb="FFFF0000"/></font></dxf>', after: cf(gt) }, [{ range: 'A1', type: 'gt', v1: '5', v2: '', fg: '#ff0000' }], COND);
  await file('icon sets in the extension list', { after: '<extLst><ext><x14:conditionalFormattings xmlns:x14="x"><x14:conditionalFormatting><x14:cfRule type="iconSet"/></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>' }, [], COND);
  const dv = (f, a = 'type="list"', sqref = 'B1:B2') => `<dataValidations><dataValidation ${a} sqref="${sqref}"><formula1>${f}</formula1></dataValidation></dataValidations>`;
  await file('a dropdown list', { key: 'lists', after: dv('"a,b"') }, { B1: 'a,b', B2: 'a,b' });
  await file('a list taken from cells: works with their values, and is named', { key: 'lists', after: dv("'It''s'!$A$1:$A$3"), cells: { '1A1': 'x', '1A2': 'y' } }, { B1: 'x,y', B2: 'x,y' }, LIST);
  await file('a number rule', { key: 'lists', after: dv('1', 'type="whole"') }, {}, LIST);
  await file('panes frozen at C4', { key: 'freeze', before: '<sheetViews><sheetView><pane xSplit="2" ySplit="3" state="frozen"/></sheetView></sheetViews>' }, { row: true, col: true }, ['frozen panes beyond the first row and column']);
  await file('split but not frozen', { key: 'freeze', before: '<sheetViews><sheetView><pane ySplit="900"/></sheetView></sheetViews>' }, { row: false, col: false });
  await file('a filter by condition', { key: 'filter', after: '<autoFilter ref="A1:A3"><filterColumn colId="0"><customFilters><customFilter val="1"/></customFilters></filterColumn></autoFilter>' }, { range: 'A1:A3', hide: {} }, ['some filter conditions']);
  await file('hidden rows, a hidden sheet, a row height', { key: 'filter', state: ' state="hidden"', rows: '<row r="2" hidden="1"/><row r="3" ht="40" customHeight="1"/>' }, null, ['hidden rows, columns or sheets', 'row heights']);
  await file('nothing special', { rows: '<row r="1" ht="15"><c r="A1"/></row>' }, []);
  await check('.ods: says what is missing', `(async () => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'S'); await openBuffer('t.ods', XLSX.write(wb, { type: 'array', bookType: 'ods' })); return [/other formatting and charts are missing/.test(closeDlgs()), S().cells.A1]; })()`, [true, 'x']);

  await ev(`closeDlgs(); book = blankBook(); useSheet(0); changed(); 0`);
  console.log(fails ? `${fails} FAILED` : 'all xlsx rules checks OK'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
