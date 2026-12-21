// Run: node formula.test.js
const assert = require('assert');
const F = require('./formula.js');

function sheet(cells) { const s = F.createSheet(id => cells[id] ?? ''); return id => s.display(id); }

const d = sheet({
  A1: '10', A2: '20', A3: '30', A4: 'hello',
  B1: '=A1+A2*2', B2: '=SUM(A1:A3)', B3: '=AVERAGE(A1:A4)', B4: '=IF(A1>5,"big","small")',
  B5: '=A4&" world"', B6: '=C1', B7: '=1/0', B8: '=IFERROR(1/0,"oops")', B9: '=A1<>10',
  C1: '=C2', C2: '=C1', C3: '=FOO(1)', C4: '=alert(1)', C5: '=COUNTIF(A1:A3,">15")',
  C6: '=SUMIF(A1:A3,">15")', C7: '=2^10', C8: '=ROUND(0.1+0.2,2)', C9: '=max(a1:a3)-min($A$1:A3)',
  D1: '=A1=10', D2: '=COUNTA(A1:A5)', D3: '=E1+1', D4: '=UPPER("abc")&LEN(A4)',
  // lookup table in F1:G3
  F1: 'apple', G1: '1.5', F2: 'banana', G2: '0.25', F3: 'cherry', G3: '4',
  H1: '=VLOOKUP("banana",F1:G3,2,FALSE)', H2: '=INDEX(F1:G3,3,1)', H3: '=MATCH("cherry",F1:F3,0)',
  H4: '=XLOOKUP("kiwi",F1:F3,G1:G3,"none")', H5: '=VLOOKUP("kiwi",F1:G3,2,FALSE)',
  H6: '=SUMIFS(G1:G3,F1:F3,"<>apple")', H7: '=LOG10(1000)', H8: '=STDEV.P(2,4,4,4,5,5,7,9)', H9: '=ISERROR(1/0)',
  I1: '=DATE(2026,12,21)', I2: '=YEAR(I1)&"-"&MONTH(I1)&"-"&DAY(I1)', I3: '=TEXT(I1,"yyyy-mm-dd")', I4: '=I1+10-I1',
  I5: '=TEXT(1234.5,"#,##0.00")', I6: '=50%*A2', I7: '=ROUND(PMT(0.05/12,360,200000),2)', I8: '=SUBSTITUTE("a-b-c","-","+")',
  I9: '=PROPER("hello world")', J1: '=COUNTIF(F1:F3,"b*")', J2: '=TEXTJOIN(", ",TRUE,F1:F3)', J3: '="say ""hi"""',
  AA1: '7', AB2: '=AA1*2',
});

const expect = {
  B1: '50', B2: '60', B3: '20', B4: 'big', B5: 'hello world', B6: '#CIRC!', B7: '#DIV/0!', B8: 'oops', B9: 'FALSE',
  C3: '#NAME?', C4: '#NAME?', C5: '2', C6: '50', C7: '1024', C8: '0.3', C9: '20',
  D1: 'TRUE', D2: '4', D3: '1', D4: 'ABC5',
  H1: '0.25', H2: 'cherry', H3: '3', H4: 'none', H5: '#N/A', H6: '4.25', H7: '3', H8: '2', H9: 'TRUE',
  I1: '46377', I2: '2026-12-21', I3: '2026-12-21', I4: '10', I5: '1,234.50', I6: '10', I7: '-1073.64', I8: 'a+b+c',
  I9: 'Hello World', J1: '1', J2: 'apple, banana, cherry', J3: 'say "hi"', AB2: '14',
};
for (const [k, v] of Object.entries(expect)) assert.strictEqual(d(k), v, `${k}: expected ${v}, got ${d(k)}`);
assert.strictEqual(sheet({ A1: '=constructor' })('A1'), '#NAME?');
assert.strictEqual(sheet({ A1: '=A2[0]' })('A1'), '#ERROR!');
assert.strictEqual(sheet({ A1: '=this' })('A1'), '#NAME?');

// Reference shifting
assert.strictEqual(F.shiftFormula('=A1+$B$2+C$3+$D4', 1, 2), '=B3+$B$2+D$3+$D6');
assert.strictEqual(F.shiftFormula('=SUM(A1:A3)&"A1"', 0, 1), '=SUM(A2:A4)&"A1"');
assert.strictEqual(F.shiftFormula('=A1', 0, -1), '=#REF!');
assert.strictEqual(F.shiftFormula('=LOG10(A1)', 1, 0), '=LOG10(B1)');
assert.strictEqual(F.insertShift('=SUM(A1:A10)+A5+B2', 'row', 3, 2), '=SUM(A1:A12)+A7+B2');
assert.strictEqual(F.insertShift('=SUM(A1:A10)+A5', 'row', 5, -1), '=SUM(A1:A9)+#REF!');
assert.strictEqual(F.insertShift('=SUM(A1:C1)+D1', 'col', 2, 1), '=SUM(A1:D1)+E1');
assert.strictEqual(F.colName(28), 'AB');
assert.strictEqual(F.colNum('AB'), 28);
// cross-sheet
function book(sheets) {
  const find = n => Object.keys(sheets).find(k => k.toLowerCase() === n.toLowerCase());
  const b = F.createBook((s, id) => { const k = find(s); return k === undefined ? undefined : sheets[k][id] ?? ''; });
  return (s, id) => b.display(s, id);
}
const bk = book({
  Sheet1: { A1: '=Sheet2!A1*2', A2: '=SUM(Sheet2!B1:B3)', A3: "='Q1 Sales'!A1", A4: "='Bob''s'!A1", A5: '=sheet2!a1+1',
            A6: '=Nope!A1', A7: '=Sheet2!$A$1', A8: '=Loop!A1', A9: `='x");alert(1)//'!A1`, B1: '=constructor!A1', B2: '=#REF!+1', B3: '=A1+Sheet2!A1' },
  Sheet2: { A1: '5', B1: '1', B2: '2', B3: '3' },
  'Q1 Sales': { A1: 'ok' }, "Bob's": { A1: '7' },
  Loop: { A1: '=Sheet1!A8' },
});
assert.deepStrictEqual(
  ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'B1', 'B2', 'B3'].map(k => bk('Sheet1', k)),
  ['10', '6', 'ok', '7', '6', '#REF!', '5', '#CIRC!', '#REF!', '#REF!', '#REF!', '15']);
// recalculation across sheets after reset
const bookData = { S1: { A1: '=S2!A1' }, S2: { A1: '1' } };
const b2 = F.createBook((s, id) => bookData[s]?.[id] ?? (bookData[s] ? '' : undefined));
assert.strictEqual(b2.display('S1', 'A1'), '1');
bookData.S2.A1 = '9'; b2.reset();
assert.strictEqual(b2.forSheet(() => 'S1').display('A1'), '9');
// the old single-sheet API rejects qualified refs
assert.strictEqual(F.createSheet(id => ({ A1: '=Other!B1' })[id] ?? '').display('A1'), '#REF!');
// reference rewriting across sheets
assert.strictEqual(F.quoteSheet('Sheet2'), 'Sheet2');
assert.strictEqual(F.quoteSheet('Q1 Sales'), "'Q1 Sales'");
assert.strictEqual(F.quoteSheet("Bob's Q1"), "'Bob''s Q1'");
assert.strictEqual(F.quoteSheet('A1'), "'A1'");
assert.strictEqual(F.shiftFormula('=Sheet2!A1+$B$2+Sheet2!$C3', 1, 1), '=Sheet2!B2+$B$2+Sheet2!$C4');
assert.strictEqual(F.renameSheetRefs("=sheet2!A1+'Sheet2'!B2:B3+A1", 'Sheet2', "Bob's Q1"), "='Bob''s Q1'!A1+'Bob''s Q1'!B2:B3+A1");
assert.strictEqual(F.renameSheetRefs('="Sheet2!A1"&Sheet2!A1', 'Sheet2', 'Data'), '="Sheet2!A1"&Data!A1');
assert.strictEqual(F.deleteSheetRefs('=Sheet2!A1+SUM(Sheet2!B1:B3)+A1', 'Sheet2'), '=#REF!+SUM(#REF!)+A1');
assert.strictEqual(F.insertShift('=A3+Sheet2!A3', 'row', 2, 2, 'Sheet1', 'Sheet2'), '=A3+Sheet2!A5');
assert.strictEqual(F.insertShift('=A3+Sheet1!A3', 'row', 2, 2, 'Sheet2', 'Sheet2'), '=A5+Sheet1!A3');
assert.strictEqual(F.insertShift('=A3+Sheet2!A3', 'row', 2, 2), '=A5+Sheet2!A3');
assert.strictEqual(F.insertShift('=Sheet2!A2', 'row', 2, -1, 'Sheet1', 'Sheet2'), '=#REF!');
// non-ASCII sheet names are valid unquoted (as Excel writes them)
for (const n of ['Données', '销售']) {
  const u = book({ Sheet1: { A1: `=${n}!A1*2`, A2: `=SUM(${n}!B1:B2)` }, [n]: { A1: '5', B1: '1', B2: '2' } });
  assert.strictEqual(u('Sheet1', 'A1'), '10'); assert.strictEqual(u('Sheet1', 'A2'), '3');
  assert.strictEqual(F.quoteSheet(n), n);
  assert.strictEqual(F.renameSheetRefs(`=${n}!A1+SUM(${n}!B1:B2)+A1`, n, 'X'), '=X!A1+SUM(X!B1:B2)+A1');
  assert.strictEqual(F.renameSheetRefs('=X!A1', 'X', n), `=${n}!A1`);
  assert.strictEqual(F.deleteSheetRefs(`=${n}!A1+A1`, n), '=#REF!+A1');
  assert.strictEqual(F.insertShift(`=${n}!A3+A3`, 'row', 2, 1, 'Sheet1', n), `=${n}!A4+A3`);
}
assert.strictEqual(sheet({ A1: '=#ref!+1' })('A1'), '#REF!');
console.log('formula tests passed');
