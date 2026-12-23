// Tests for macros.js. Run: node macros.test.js
const assert = require('assert');
const M = require('./macros.js');
const F = require('./formula.js');

const GOOD = {
  select: { ref: 'B2:C3' }, sheet: { name: 'Sheet2' }, addSheet: {}, type: { raw: '=A1+1' },
  clear: { what: 'contents' }, fill: { dir: 'right' }, autosum: { fn: 'SUM' },
  fmt: { key: 'bg', val: '#ffff00' }, numfmt: { n: 'accounting', extra: { cur: '€' } }, decimals: { d: -1 },
  borders: { kind: 'thick' }, merge: { kind: 'center' }, cellStyle: { name: 'Heading 1' }, table: { color: '#4472c4' },
  setFormat: { f: { b: true, bg: '#c6efce', n: 'pct', dec: 1, bb: 2 } }, insert: { axis: 'row', sign: -1 }, colWidth: { w: 120 },
  sort: { asc: true }, customSort: { col: 1, asc: false, hdr: true, then: null }, filter: {}, filterClear: {}, dedupe: {},
  textToColumns: { sep: ';' }, replaceAll: { find: 'a', replace: 'b', mc: true, whole: false },
  copy: { cut: false }, paste: { values: true }, pasteText: { rows: [['a', 'b'], ['c']] },
  formatCells: { set: { n: 'number', dec: 2, font: 'Arial' }, del: ['cur', 'comma', 'wrap'] },
};
const mac = (steps, extra) => ({ name: 'Tidy', relative: false, origin: 'A1', steps, ...extra });
const bad = (m, re) => { const r = M.validateMacro(m); assert.strictEqual(r.ok, false, JSON.stringify(m).slice(0, 80)); if (re) assert.match(r.error, re); };

// every op is covered and accepted
assert.deepStrictEqual(Object.keys(GOOD).sort(), Object.keys(M.OPS).sort());
for (const [op, args] of Object.entries(GOOD)) {
  const r = M.validateMacro(mac([{ op, ...args }]));
  assert.ok(r.ok, op + ': ' + r.error);
  assert.deepStrictEqual(r.macro.steps[0], { op, ...args }, op);
  assert.ok(M.describe(r.macro.steps[0]).length > 0, op);
}
assert.ok(Object.isFrozen(M.OPS));
// optional replaceAll flags default to absent -> accepted; output is fresh
const src = mac([{ op: 'replaceAll', find: 'x', replace: '' }]);
const out = M.validateMacro(src).macro; assert.notStrictEqual(out, src); assert.notStrictEqual(out.steps[0], src.steps[0]);

// rejections
bad(mac([{ op: 'run' }]), /unknown operation/);
bad(mac([{ op: 'select' }]), /missing "ref"/);
bad(mac([{ op: 'colWidth', w: '5' }]));
bad(mac([{ op: 'select', ref: 'BA1' }]));
bad(mac([{ op: 'select', ref: 'A501' }]));
bad(mac([{ op: 'fmt', key: 'bogus', val: true }]));
bad(mac([{ op: 'fmt', key: 'b', val: 'yes' }]));
bad(mac([{ op: 'fmt', key: 'bg', val: 'red' }]), /colour/);
bad(mac([{ op: 'table', color: '#12345' }]));
bad(mac([{ op: 'setFormat', f: { bg: 'url(x)' } }]));
bad(mac([{ op: 'setFormat', f: { evil: 1 } }]));
bad(mac([{ op: 'type', raw: 'x'.repeat(32768) }]));
assert.ok(M.validateMacro(mac([{ op: 'type', raw: 'x'.repeat(32767) }])).ok);
bad(mac([], { name: '' })); bad(mac([], { name: 'x'.repeat(65) })); bad(mac([], { name: 5 }));
assert.ok(M.validateMacro(mac([], { name: 'x'.repeat(64) })).ok);
bad(mac(Array(5001).fill({ op: 'addSheet' })), /5000/);
assert.ok(M.validateMacro(mac(Array(5000).fill({ op: 'addSheet' }))).ok);
bad(null); bad([]); bad(mac('nope')); bad(mac([], { origin: 'ZZ9' }));
bad(mac([{ op: 'pasteText', rows: [['a'.repeat(32768)]] }]));
bad(mac([{ op: 'pasteText', rows: Array(501).fill(['a']) }]));

// fix round 1: everything Grid itself stores is accepted
const okStep = s => assert.ok(M.validateMacro(mac([s])).ok, JSON.stringify(s));
okStep({ op: 'fmt', key: 'bg', val: 'rgb(222, 235,247)' });
okStep({ op: 'setFormat', f: { bg: 'rgb(222,235,247)', fg: '#ffffff', n: 'datetime', dec: 2.5, size: 10.5, indent: 250 } });
okStep({ op: 'fmt', key: 'size', val: 10.5 }); okStep({ op: 'fmt', key: 'indent', val: 200 });
okStep({ op: 'numfmt', n: 'datetime' });
okStep({ op: 'setFormat', f: { dec: 30 } }); okStep({ op: 'setFormat', f: { dec: 0 } });
bad(mac([{ op: 'setFormat', f: { dec: -3.5 } }])); bad(mac([{ op: 'setFormat', f: { dec: -1 } }])); bad(mac([{ op: 'numfmt', n: 'number', extra: { dec: -1 } }]));
bad(mac([{ op: 'fmt', key: 'bg', val: 'rgb(256,0,0)' }])); bad(mac([{ op: 'fmt', key: 'bg', val: 'rgb(1,2)' }]));
bad(mac([{ op: 'setFormat', f: { dec: 31 } }])); bad(mac([{ op: 'fmt', key: 'indent', val: 251 }]));
bad(mac([{ op: 'fill', dir: 'up' }])); bad(mac([{ op: 'fill', dir: 'left' }]));
assert.deepStrictEqual(M.fromXml("<deskMacros xmlns='urn:desk:macros:1'>[]</deskMacros>"), { macros: [], dropped: 0 });

// prototype pollution
const hostile = JSON.parse('{"name":"P","relative":false,"origin":"A1","__proto__":{"x":1},"constructor":{"y":1},"steps":[{"op":"type","raw":"a","__proto__":{"z":1},"constructor":"c"}]}');
const hr = M.validateMacro(hostile);
assert.ok(hr.ok);
for (const o of [hr.macro, hr.macro.steps[0]]) { assert.ok(!Object.prototype.hasOwnProperty.call(o, '__proto__')); assert.ok(!Object.prototype.hasOwnProperty.call(o, 'constructor')); }
assert.deepStrictEqual(Object.keys(hr.macro).sort(), ['name', 'origin', 'relative', 'steps']);
bad(mac([{ op: 'setFormat', f: JSON.parse('{"__proto__":{"b":true}}') }]));
assert.strictEqual({}.x, undefined); assert.strictEqual({}.z, undefined);
// inherited props are not own
bad(mac([{ op: 'toString' }])); bad(mac([{ op: 'constructor' }]));

// validateBook
let b = M.validateBook(Array.from({ length: 201 }, (_, i) => mac([], { name: 'm' + i })));
assert.strictEqual(b.macros.length, 200); assert.ok(b.dropped >= 1);
b = M.validateBook([mac([], { name: 'Tidy' }), mac([], { name: 'tidy' })]);
assert.strictEqual(b.macros.length, 1); assert.strictEqual(b.dropped, 1);
assert.deepStrictEqual(M.validateBook('x'), { macros: [], dropped: 1 });
assert.deepStrictEqual(M.validateBook([1, null]), { macros: [], dropped: 2 });

// mapStep
const shift = F.shiftFormula;
assert.deepStrictEqual(M.mapStep({ op: 'select', ref: 'B2' }, 2, 3, shift), { op: 'select', ref: 'D5' });
assert.deepStrictEqual(M.mapStep({ op: 'select', ref: 'B2:C4' }, 1, 1, shift), { op: 'select', ref: 'C3:D5' });
assert.deepStrictEqual(M.mapStep({ op: 'type', raw: '=A1+$B$1' }, 1, 1, shift), { op: 'type', raw: '=B2+$B$1' });
assert.deepStrictEqual(M.mapStep({ op: 'type', raw: 'A1' }, 1, 1, shift), { op: 'type', raw: 'A1' });
assert.deepStrictEqual(M.mapStep({ op: 'select', ref: 'Z500' }, 0, 1, shift), { error: 'goes outside the sheet' });
assert.deepStrictEqual(M.mapStep({ op: 'select', ref: 'AZ1' }, 1, 0, shift), { error: 'goes outside the sheet' });
assert.deepStrictEqual(M.mapStep({ op: 'select', ref: 'A1' }, -1, 0, shift), { error: 'goes outside the sheet' });
assert.deepStrictEqual(M.mapStep({ op: 'type', raw: '=A1' }, 0, -1, shift), { error: 'goes outside the sheet' });
assert.deepStrictEqual(M.mapStep({ op: 'sort', asc: true }, 5, 5, shift), { op: 'sort', asc: true });

// describe shows values as data
assert.ok(M.describe({ op: 'type', raw: '<b>x' }).includes('<b>x'));
assert.ok(M.describe({ op: 'type', raw: 'y'.repeat(500) }).length < 100);

// XML
const book = M.validateBook([mac(Object.entries(GOOD).map(([op, a]) => ({ op, ...a })), { relative: true, origin: 'C3' }),
  mac([{ op: 'type', raw: '<b>&"\'\uFFFE x</b>' }], { name: '<script>&amp;' })]).macros;
assert.strictEqual(book.length, 2);
const xml = M.toXml(book);
assert.match(xml, /<deskMacros xmlns="urn:desk:macros:1">/);
assert.ok(!xml.slice(xml.indexOf('<deskMacros')).includes('<script>'));
assert.deepStrictEqual(M.fromXml(xml), { macros: book, dropped: 0 });
assert.deepStrictEqual(M.fromXml(M.toXml([])), { macros: [], dropped: 0 });
for (const junk of ['<junk', '', '<deskMacros xmlns="other">[]</deskMacros>', '<deskMacros xmlns="urn:desk:macros:1">{</deskMacros>', '<deskMacros xmlns="urn:desk:macros:1">{"a":1}</deskMacros>', '<a><deskMacros xmlns="urn:desk:macros:1">[]</deskMacros></a>', null])
  assert.deepStrictEqual(M.fromXml(junk), { macros: [], dropped: 1 }, String(junk));
const good = M.validateMacro(mac([{ op: 'addSheet' }])).macro;
const mixed = M.fromXml('<deskMacros xmlns="urn:desk:macros:1">' + JSON.stringify([good, { name: 'bad', steps: [{ op: 'nope' }] }]).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</deskMacros>');
assert.deepStrictEqual(mixed, { macros: [good], dropped: 1 });
// hostile: huge string is dropped, file still reads
const huge = M.fromXml(M.toXml([mac([{ op: 'type', raw: 'x'.repeat(10 * 1024 * 1024) }]), good]));
assert.deepStrictEqual(huge, { macros: [good], dropped: 1 });
const proto = M.fromXml('<deskMacros xmlns="urn:desk:macros:1">[{"name":"p","__proto__":{"q":1},"steps":[]}]</deskMacros>');
assert.strictEqual(proto.macros.length, 1); assert.strictEqual({}.q, undefined);

console.log('macros.test.js: all passed');

// formatCells: a Format cells patch (set + del), both limited to the format keys
okStep({ op: 'formatCells', set: {}, del: [] });
okStep({ op: 'formatCells', set: { bg: '#ffffff', wrap: true }, del: ['n', 'dec', 'cur', 'comma', 'font', 'size', 'al', 'va', 'fg'] });
bad(mac([{ op: 'formatCells', set: { evil: 1 }, del: [] }]));
bad(mac([{ op: 'formatCells', set: {}, del: ['evil'] }]));
bad(mac([{ op: 'formatCells', set: {}, del: ['__proto__'] }]));
bad(mac([{ op: 'formatCells', set: JSON.parse('{"__proto__":{"b":true}}'), del: [] }]));
bad(mac([{ op: 'formatCells', set: {}, del: ['dec', 'dec'] }]));
bad(mac([{ op: 'formatCells', set: {}, del: 'dec' }]));
bad(mac([{ op: 'formatCells', set: {}, del: [1] }]));
bad(mac([{ op: 'formatCells', set: { dec: -1 }, del: [] }]));
bad(mac([{ op: 'formatCells', del: [] }]));
assert.strictEqual(M.describe({ op: 'formatCells', set: {}, del: [] }), 'Format cells');
// colWidth reaches what Grid's Column width dialog applies (clamped to 16–2000)
okStep({ op: 'colWidth', w: 2000 }); okStep({ op: 'colWidth', w: 16 }); bad(mac([{ op: 'colWidth', w: 2001 }]));
console.log('macros.test.js: formatCells and colWidth passed');
