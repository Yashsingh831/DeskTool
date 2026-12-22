// Run: node merge.test.js
const assert = require('assert');
const M = require('./merge.js');
const XLSX = require('./vendor/xlsx.full.min.js');

// header naming
let r = M.readRecipients([[' Name ', '', 'Name', 'City'], ['a', 'b', 'c', 'd']]);
assert.deepStrictEqual(r.fields, ['Name', 'Column B', 'Name (2)', 'City']);
assert.deepStrictEqual({ ...r.records[0] }, { Name: 'a', 'Column B': 'b', 'Name (2)': 'c', City: 'd' });

// empty rows skipped
r = M.readRecipients([['x', 'y'], ['a', 'b'], ['', ''], ['c', '']]);
assert.strictEqual(r.records.length, 2);

// caps
r = M.readRecipients([['h'], ...Array.from({ length: 10050 }, (_, i) => ['v' + i])]);
assert.strictEqual(r.records.length, 10000);
assert.strictEqual(r.dropped.rows, 50);
r = M.readRecipients([Array.from({ length: 250 }, (_, i) => 'c' + i), Array.from({ length: 250 }, () => 'x')]);
assert.strictEqual(r.fields.length, 200);
assert.strictEqual(r.dropped.cols, 50);
assert.strictEqual(Object.keys(r.records[0]).length, 200);

// values are strings
r = M.readRecipients([['n', 'm', 'k'], [1250, null, undefined]]);
assert.deepStrictEqual({ ...r.records[0] }, { n: '1250', m: '', k: '' });

// short rows
r = M.readRecipients([['a', 'b', 'c'], ['1']]);
assert.deepStrictEqual({ ...r.records[0] }, { a: '1', b: '', c: '' });

// proto-safe
r = M.readRecipients([['__proto__', 'constructor'], ['p', 'q']]);
assert.strictEqual(r.records[0]['__proto__'], 'p');
assert.strictEqual(r.records[0].constructor, 'q');
assert.strictEqual(Object.getPrototypeOf(r.records[0]), null);
assert.strictEqual({}.p, undefined);

// messy CSV: BOM, CRLF, quoted comma
const ws = XLSX.read('\uFEFFName,"City, Country"\r\nAnn,"Paris, FR"\r\n', { type: 'string' }).Sheets;
const sheet = ws[Object.keys(ws)[0]];
r = M.readRecipients(XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' }));
assert.deepStrictEqual(r.fields, ['Name', 'City, Country']);
assert.deepStrictEqual({ ...r.records[0] }, { Name: 'Ann', 'City, Country': 'Paris, FR' });

// empty input
assert.deepStrictEqual(M.readRecipients([]), { fields: [], records: [], dropped: { rows: 0, cols: 0 } });

// split
assert.deepStrictEqual(M.splitFieldText('Dear «First name», «»«a«b» x'),
  ['Dear ', { field: 'First name' }, ', «»«a', { field: 'b' }, ' x']);
assert.deepStrictEqual(M.splitFieldText('plain'), ['plain']);
assert.deepStrictEqual(M.splitFieldText('«A»«B»'), [{ field: 'A' }, { field: 'B' }]);
assert.deepStrictEqual(M.splitFieldText('«a\nb»'), ['«a\nb»']);
assert.deepStrictEqual(M.splitFieldText('«' + 'x'.repeat(101) + '»'), ['«' + 'x'.repeat(101) + '»']);

// missing
assert.deepStrictEqual(M.missingFields(['A', 'B', 'A', 'C'], ['A']), ['B', 'C']);
assert.strictEqual(M.MAX_RECORDS, 10000);
assert.strictEqual(M.MAX_FIELDS, 200);
console.log('merge.test.js: all passed');

// control characters: stripped from headers and values; \x0B becomes a newline
r = M.readRecipients([['Na\x01me'], ['A\x01B\x0Bc\uFFFF']]);
assert.deepStrictEqual(r.fields, ['Name']);
assert.strictEqual(r.records[0].Name, 'AB\nc');

// French quotes with spaces are text, not fields
assert.deepStrictEqual(M.splitFieldText('« Je lis »'), ['« Je lis »']);
assert.deepStrictEqual(M.splitFieldText('«\u00A0x\u00A0»'), ['«\u00A0x\u00A0»']);
assert.deepStrictEqual(M.splitFieldText('«First name»'), [{ field: 'First name' }]);
