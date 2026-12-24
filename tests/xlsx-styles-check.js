// Drives a running Desk Grid window (--remote-debugging-port=9223) over CDP: cell styling written to and read from .xlsx/.xlsm.
// DESTRUCTIVE: replaces the open workbook. Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=grid --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/xlsx-styles-check.js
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
  // Saves a book with these cells and formats, opens the bytes again: [what openBuffer said, the formats].
  const trip = (cells, fmt, kind = 'xlsx') => ev(`(async () => { closeDlgs(); book = blankBook(); Object.assign(book.sheets[0], { cells: ${JSON.stringify(cells)}, fmt: ${JSON.stringify(fmt)} }); useSheet(0); changed();
    const b = await xlsxBytes('${kind}'); await openBuffer('t.${kind}', b.buffer); return [closeDlgs(), S().fmt, S().cells]; })()`);
  const same = async (name, cells, fmt, want = fmt) => { try { eq(name, (await trip(cells, fmt)).slice(0, 2), ['', want]); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
  await same('no styling: nothing appears', { A1: 'x', B2: '4' }, {});
  await same('bold, italic, underline, strikethrough', { A1: 'x', A2: 'y', A3: 'z' }, { A1: { b: true }, A2: { i: true, u: true }, A3: { s: true } });
  await same('font, size, colors', { A1: 'x', A2: '5' }, { A1: { font: 'Georgia', size: 18, fg: '#c00000' }, A2: { bg: '#ffeb9c' } });
  await same('borders: thin and thick, each side', { A1: 'x' }, { A1: { bt: 1, br: 2 }, B2: { bb: 2, bl: 1 } });
  await same('border colors and line styles', { A1: 'x' }, { A1: { bt: 1, btx: { c: '#bfbfbf' }, bb: 2, bbx: { s: 'double' }, bl: 1, blx: { s: 'dashed', c: '#ff0000' } } });
  await check('a colored border shows, and nothing but colors and known styles gets into the CSS', `[XlsxStyles.lineCss(1, { c: '#bfbfbf' }), XlsxStyles.lineCss(2, { s: 'double' }), XlsxStyles.lineCss(1, { s: 'x;}', c: 'red;background:url(http://example.com)' }), XlsxStyles.lineCss(2)]`, ['1px solid #bfbfbf', '3px double #000', '1px solid #000', '2px solid #000']);
  await check('drawing a border over a colored one makes that side black, the others stay', `(() => { book = blankBook(); S().fmt.B2 = { bt: 1, btx: { c: '#ff0000' }, bb: 1, bbx: { c: '#00ff00' } }; anchor = [2, 2]; cur = [2, 2]; borders('bottom'); return S().fmt.B2; })()`, { bt: 1, btx: { c: '#ff0000' }, bb: 1 });
  await same('alignment, wrap, indent', { A1: 'x', A2: 'y', A3: 'z' }, { A1: { al: 'center', va: 'middle' }, A2: { al: 'right', va: 'top', wrap: true }, A3: { al: 'left', indent: 2 } });
  await same('styling with number formats', { A1: '1234.5', A2: '0.25' }, { A1: { n: 'currency', cur: '₹', dec: 2, b: true, bg: '#e2efda' }, A2: { n: 'pct', dec: 0, fg: '#ff0000' } });
  await same('empty styled cells, before, between and after others', { C3: 'mid' }, { A1: { bg: '#ff0000' }, B3: { bg: '#00ff00' }, D3: { bg: '#0000ff' }, C9: { bb: 1 } });
  await same("a table's rgb() colors come back as hex", { A1: 'x' }, { A1: { bg: 'rgb(218, 227, 243)' } }, { A1: { bg: '#dae3f3' } });
  await same('a font name with & in it', { A1: 'x' }, { A1: { font: 'A & B' } });
  { const [msg, fmt] = await trip({ A1: 'x' }, { A1: { b: true, bg: '#ffff00' } }, 'xlsm'); eq('.xlsm', [msg, fmt], ['', { A1: { b: true, bg: '#ffff00' } }]); }
  { const [msg, , cells] = await trip({ A1: 'a<b>&"c"', A2: '=1+2', A3: ' two  spaces ' }, { A1: { b: true }, A2: { i: true }, A3: { u: true } }); eq('values and formulas are untouched', [msg, cells], ['', { A1: 'a<b>&"c"', A2: '=1+2', A3: ' two  spaces ' }]); }
  await check('styling, a chart, a merge, a note and two sheets together', `(async () => { book = blankBook(); Object.assign(book.sheets[0], { cells: { A1: 'M', B1: 'V', A2: 'Jan', B2: '3', A3: 'Feb', B3: '5' }, fmt: { A1: { b: true, bg: '#2f855a', fg: '#ffffff' } }, notes: { A2: 'hi' }, merges: ['D1:E1'], charts: [{ type: 'col', range: 'A1:B3', x: 300, y: 60, w: 300, h: 200, title: 'T' }] });
    book.sheets.push({ ...blankSheet('Two'), cells: { A1: 'x' }, fmt: { A1: { i: true } } }); useSheet(0); changed(); const b = await xlsxBytes(); await openBuffer('t.xlsx', b.buffer); return [closeDlgs(), book.sheets.map(s => s.fmt), S().charts.length, S().merges, S().notes.A2]; })()`, ['', [{ A1: { b: true, bg: '#2f855a', fg: '#ffffff' } }, { A1: { i: true } }], 1, ['D1:E1'], 'hi']);
  await check('a second round trip changes nothing', `(async () => { const one = JSON.stringify(book.sheets.map(s => s.fmt)); const b = await xlsxBytes(); await openBuffer('t.xlsx', b.buffer); closeDlgs(); return JSON.stringify(book.sheets.map(s => s.fmt)) === one; })()`, true);

  /* ---- files from elsewhere ---- */
  const F0 = '<font><sz val="11"/><name val="Calibri"/></font>';
  const open = o => ev(`(async () => { const o = ${JSON.stringify(o)}, z = new JSZip(), R = '${R}', rel = (i, t, p) => '<Relationship Id="rId' + i + '" Type="' + R + '/' + t + '" Target="' + p + '"/>', rels = x => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + x + '</Relationships>';
    z.file('_rels/.rels', rels(rel(1, 'officeDocument', 'xl/workbook.xml'))); z.file('xl/workbook.xml', '<workbook ${NS} xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>');
    z.file('xl/_rels/workbook.xml.rels', rels(rel(1, 'worksheet', 'worksheets/sheet1.xml') + rel(2, 'styles', 'styles.xml') + (o.theme ? rel(3, 'theme', 'theme/theme1.xml') : '') + (o.strings ? rel(4, 'sharedStrings', 'sharedStrings.xml') : '')));
    if (o.theme) z.file('xl/theme/theme1.xml', o.theme); if (o.strings) z.file('xl/sharedStrings.xml', o.strings); if (o.app) z.file('docProps/app.xml', o.app);
    z.file('xl/styles.xml', '<styleSheet ${NS}><fonts>' + (o.font0 || '${F0}') + (o.font || '') + '</fonts><fills><fill><patternFill patternType="none"/></fill><fill>' + (o.fill || '<patternFill patternType="gray125"/>') + '</fill></fills><borders><border/><border>' + (o.border || '') + '</border></borders><cellXfs><xf/>' + (o.xf || '') + '</cellXfs>' + (o.colors || '') + '</styleSheet>');
    z.file('xl/worksheets/sheet1.xml', '<worksheet ${NS}>' + (o.cols || '') + '<sheetData>' + (o.rows || '<row r="1"><c r="A1" s="1"/></row>') + '</sheetData></worksheet>');
    const r = await XlsxStyles.read(await z.generateAsync({ type: 'uint8array' }), { cols: COLS, rows: ROWS, relsOf: XlsxCharts.relsOf }); return [r.bySheet[0], r.lost]; })()`);
  const file = async (name, o, fmt, lost = []) => { try { eq('file: ' + name, await open(o), [fmt, lost]); } catch (e) { fails++; console.log(`FAIL file: ${name} — ${e.message.split('\n')[0]}`); } };
  const THEME = `<a:theme xmlns:a="a"><a:themeElements><a:clrScheme name="x">${[['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '44546A'], ['lt2', 'E7E6E6'], ['accent1', '4472C4'], ['accent2', 'ED7D31']].map(([n, c]) => `<a:${n}><a:srgbClr val="${c}"/></a:${n}>`).join('')}</a:clrScheme></a:themeElements></a:theme>`;
  const solid = c => `<patternFill patternType="solid"><fgColor ${c}/></patternFill>`, FILL = { xf: '<xf fillId="1"/>', theme: THEME };
  await file('theme color', { ...FILL, fill: solid('theme="4"') }, { A1: { bg: '#4472c4' } });
  await file('theme color, 80% lighter (as Excel shows it)', { ...FILL, fill: solid('theme="4" tint="0.79998168889431442"') }, { A1: { bg: '#dae3f3' } });
  await file('theme color, 25% darker', { ...FILL, fill: solid('theme="4" tint="-0.249977111117893"') }, { A1: { bg: '#2f5597' } });
  await file('theme text color 3 is the dark one', { font: '<font><color theme="3"/><sz val="11"/><name val="Calibri"/></font>', xf: '<xf fontId="1"/>', theme: THEME }, { A1: { fg: '#44546a' } });
  await file('palette color', { ...FILL, fill: solid('indexed="13"') }, { A1: { bg: '#ffff00' } });
  await file('changed palette', { ...FILL, fill: solid('indexed="1"'), colors: '<colors><indexedColors><rgbColor rgb="00000000"/><rgbColor rgb="00123456"/></indexedColors></colors>' }, { A1: { bg: '#123456' } });
  await file("the workbook's own font shows on every used cell", { font0: '<font><sz val="10"/><name val="Arial"/></font>', rows: '<row r="1"><c r="A1"><v>1</v></c></row>' }, { A1: { font: 'Arial', size: 10 } });
  await file('Desk 1.0 file: its default font is not a style', { font0: '<font><sz val="12"/><name val="Calibri"/></font>', app: '<Properties><Application>SheetJS</Application></Properties>', rows: '<row r="1"><c r="A1"><v>1</v></c></row>' }, {});
  await file('formats no cell uses', { font: '<font><b/></font>', xf: '<xf fontId="1" fillId="1"/>', rows: '<row r="1"><c r="A1"/></row>' }, {});
  await file('cells without a reference', { font: '<font><b/><sz val="11"/><name val="Calibri"/></font>', xf: '<xf fontId="1"/>', rows: '<row><c/><c s="1"/></row><row><c s="1"/></row>' }, { B1: { b: true }, A2: { b: true } });
  await file('gradient fill', { ...FILL, fill: '<gradientFill/>' }, {}, ['patterned and gradient fills']);
  await file('red dashed border', { xf: '<xf borderId="1"/>', border: '<left style="dashed"><color rgb="FFFF0000"/></left>' }, { A1: { bl: 1, blx: { s: 'dashed', c: '#ff0000' } } });
  await file('diagonal border', { xf: '<xf borderId="1"/>', border: '<diagonal style="thin"/>' }, {}, ['diagonal borders']);
  await file('rotated text', { xf: '<xf><alignment textRotation="45"/></xf>' }, {}, ['rotated, justified or shrunk text']);
  await file('superscript', { font: '<font><vertAlign val="superscript"/><sz val="11"/><name val="Calibri"/></font>', xf: '<xf fontId="1"/>' }, {}, ['superscript and subscript']);
  await file('part of a cell in bold', { strings: `<sst ${NS}><si><r><t>a</t></r><r><rPr><b/></rPr><t>b</t></r></si></sst>`, rows: '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' }, {}, ['formatting of only part of a cell']);
  await file('column fill: kept beside the data, and named', { ...FILL, fill: solid('rgb="FFFFFF00"'), cols: '<cols><col min="2" max="2" style="1"/></cols>', rows: '<row r="1"><c r="A1"/></row><row r="2"><c r="C2"/></row>' }, { B1: { bg: '#ffff00' }, B2: { bg: '#ffff00' } }, ['formatting of whole empty rows and columns']);
  await file('a row style not marked custom does nothing', { ...FILL, fill: solid('rgb="FFFFFF00"'), rows: '<row r="1" s="1"><c r="B1"/></row>' }, {});
  // A font name reaches the page's CSS, so one that could end the string or start a url() is dropped.
  await file('hostile font name', { font: `<font><b/><sz val="11"/><name val='x";background:url(http://example.com/a)'/></font>`, xf: '<xf fontId="1"/>' }, { A1: { b: true } });
  await file('absurd size', { font: '<font><sz val="99999"/><name val="Calibri"/></font>', xf: '<xf fontId="1"/>' }, {});

  await ev(`closeDlgs(); book = blankBook(); useSheet(0); changed(); 0`);
  console.log(fails ? `${fails} FAILED` : 'all xlsx style checks OK'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
