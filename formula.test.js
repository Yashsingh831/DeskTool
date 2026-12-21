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
console.log('formula tests passed');
