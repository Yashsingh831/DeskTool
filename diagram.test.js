// Run: node diagram.test.js
const assert = require('assert');
const D = require('./diagram.js');

const PAL = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'];
const C = { accent: '#003366', text: '#262626', palette: PAL };
const LAYOUTS = ['list', 'process', 'cycle', 'hierarchy', 'pyramid', 'venn'];
const items = (n, lv = () => 0) => Array.from({ length: n }, (_, i) => ({ text: 'Step ' + (i + 1), level: lv(i) }));
const lay = (layout, its, W = 960, H = 540, style = 'accent', colors = C) => D.layoutDiagram({ layout, items: its, style }, W, H, colors);
const count = (pieces, kind) => pieces.filter(p => p.kind === kind).length;
const levels = t => D.parseItems(t).items.map(i => i.level);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('parse indent', () => {
  assert.deepStrictEqual(levels('A\n  B\n\tC\n      D\nE'), [0, 1, 1, 2, 0]);
  assert.deepStrictEqual(D.parseItems('A\r\n  B\r\n').items, [{ text: 'A', level: 0 }, { text: 'B', level: 1 }]);
  assert.deepStrictEqual(levels('A\n  B\n    C\n      D\n        E'), [0, 1, 2, 3, 3]);
  assert.deepStrictEqual(D.parseItems('A\n\n   \nB').items.length, 2);
});

test('parse caps', () => {
  const r = D.parseItems(Array.from({ length: 40 }, (_, i) => 'L' + i).join('\n'));
  assert.strictEqual(r.items.length, 30);
  assert.strictEqual(r.dropped, 10);
  assert.strictEqual(D.parseItems('x'.repeat(300)).items[0].text.length, 200);
  assert.strictEqual(D.parseItems('x'.repeat(300)).dropped, 0);
});

test('first line level 0', () => {
  assert.deepStrictEqual(levels('  A\n  B'), [0, 0]);
  assert.deepStrictEqual(levels('    A\n      B\nC'), [0, 1, 0]);
});

test('itemsToText round trip', () => {
  const x = [{ text: 'Root', level: 0 }, { text: 'A', level: 1 }, { text: 'A1', level: 2 }, { text: 'A2', level: 3 }, { text: 'B', level: 1 }, { text: 'Two', level: 0 }];
  assert.strictEqual(D.itemsToText(x.slice(0, 2)), 'Root\n  A');
  assert.deepStrictEqual(D.parseItems(D.itemsToText(x)).items, x);
});

test('control characters are stripped from item text', () => {
  const its = [{ text: 'A\u0001B\u001fC', level: 0 }];
  assert.strictEqual(D.normDiagram({ layout: 'list', style: 'accent', items: its }).items[0].text, 'ABC');
  const p = lay('list', its).pieces.filter(x => x.text !== undefined);
  assert.ok(p.length > 0 && p.every(x => !/[\u0000-\u001f]/.test(x.text)));
  assert.strictEqual(D.parseItems('A\u0001B\n\u0002').items.map(i => i.text).join('|'), 'AB');
});

test('normDiagram rejects', () => {
  assert.strictEqual(D.normDiagram({ layout: 'nope', items: [], style: 'accent' }), null);
  assert.strictEqual(D.normDiagram({ layout: 'list', items: [], style: 'neon' }), null);
  assert.strictEqual(D.normDiagram({ layout: 'constructor', items: [], style: 'accent' }), null);
  assert.strictEqual(D.normDiagram(null), null);
  assert.strictEqual(D.normDiagram('list'), null);
  assert.strictEqual(D.normDiagram({ layout: 'list', items: items(10000), style: 'accent' }).items.length, 30);
  const deep = D.normDiagram({ layout: 'hierarchy', style: 'outline', items: [0, 1, 2, 99].map(l => ({ text: 't', level: l })) });
  assert.deepStrictEqual(deep.items.map(i => i.level), [0, 1, 2, 3]);
  const odd = D.normDiagram({ layout: 'list', style: 'accent', items: [{ text: {}, level: 0 }, { text: 'ok', level: 'x' }, null, { text: 'x'.repeat(500), level: -4 }] });
  assert.deepStrictEqual(odd.items.map(i => i.text.length), [2, 200]);
  assert.deepStrictEqual(odd.items.map(i => i.level), [0, 0]);
  assert.deepStrictEqual(D.normDiagram({ layout: 'list', style: 'accent' }).items, []);
  const input = { layout: 'list', style: 'accent', items: [{ text: 'a', level: 2 }] };
  D.normDiagram(input); D.layoutDiagram(input, 960, 540, C);
  assert.strictEqual(input.items[0].level, 2, 'input not mutated');
});

test('piece counts', () => {
  let p = lay('list', items(4)).pieces;
  assert.strictEqual(p.length, 4); assert.strictEqual(count(p, 'box'), 4);
  p = lay('process', items(4)).pieces;
  assert.strictEqual(count(p, 'box'), 4); assert.strictEqual(count(p, 'arrow'), 3); assert.strictEqual(p.length, 7);
  assert.ok(p.filter(x => x.kind === 'arrow').every(a => a.shape === 'rightArrow'));
  p = lay('cycle', items(4)).pieces;
  assert.strictEqual(count(p, 'box'), 4); assert.strictEqual(count(p, 'arc'), 4); assert.strictEqual(p.length, 8);
  assert.ok(p.filter(x => x.kind === 'arc').every(a => a.points.length === 3));
  p = lay('hierarchy', items(4, i => (i ? 1 : 0))).pieces;
  assert.strictEqual(count(p, 'box'), 4); assert.strictEqual(count(p, 'line'), 3); assert.strictEqual(p.length, 7);
  for (const l of p.filter(x => x.kind === 'line')) {
    assert.strictEqual(l.points.length, 4);
    assert.strictEqual(l.points[0][0], l.points[1][0]); // down
    assert.strictEqual(l.points[1][1], l.points[2][1]); // across
    assert.strictEqual(l.points[2][0], l.points[3][0]); // down
  }
  p = lay('pyramid', items(4)).pieces;
  assert.strictEqual(count(p, 'band'), 4); assert.strictEqual(p.length, 4);
  const tops = p.slice().sort((a, b) => a.y - b.y);
  assert.strictEqual(tops[0].shape, 'triangle');
  assert.ok(tops.slice(1).every(b => b.shape === 'trapezoid'));
  assert.ok(tops[0].w < tops[3].w, 'narrow at the top');
  p = lay('venn', items(4)).pieces;
  assert.strictEqual(count(p, 'circle'), 4); assert.strictEqual(p.length, 4);
  assert.ok(p.every(c => c.alpha === 0.5 && c.shape === 'ellipse'));
  assert.ok(lay('list', items(4)).pieces.every(b => b.shape === 'roundRect'));
});

test('labels', () => {
  for (const l of LAYOUTS) {
    const p = lay(l, items(4)).pieces.filter(x => x.text !== undefined);
    assert.deepStrictEqual(p.map(x => x.text), ['Step 1', 'Step 2', 'Step 3', 'Step 4'], l);
  }
  assert.deepStrictEqual(lay('list', []), { pt: 28, pieces: [] });
  assert.deepStrictEqual(D.layoutDiagram({ layout: 'bad' }, 960, 540, C), { pt: 8, pieces: [] });
});

test('venn overflow', () => {
  const p = lay('venn', items(6)).pieces;
  assert.strictEqual(count(p, 'circle'), 4);
  const t = p.filter(x => x.kind === 'text');
  assert.deepStrictEqual(t.map(x => x.text), ['Step 5 · Step 6']);
  const bottom = Math.max(...p.filter(x => x.kind === 'circle').map(c => c.y + c.h));
  assert.ok(t.every(x => x.y >= bottom - 1e-9 && x.color === C.text && x.fill === null));
  // Overflow keeps the circles' size and gets its own pt.
  assert.strictEqual(lay('venn', items(12)).pt, lay('venn', items(4)).pt);
  const o = lay('venn', items(30)).pieces.find(x => x.kind === 'text');
  assert.ok(D.textRect(o).h >= 1.2 * 8, 'overflow has room for a line');
  assert.ok(o.pt >= 8 && o.pt <= 28 && Number.isInteger(o.pt), 'overflow pt ' + o.pt);
});

test('process wraps', () => {
  const b = lay('process', items(8)).pieces.filter(x => x.kind === 'box');
  assert.strictEqual(new Set(b.map(x => x.y)).size, 2);
  assert.strictEqual(new Set(lay('process', items(6)).pieces.filter(x => x.kind === 'box').map(x => x.y)).size, 1);
  // 8 boxes in 2 rows of 4: 6 in-row arrows plus one elbow from box 4 down to box 5, 7 links in reading order.
  const p = lay('process', items(8)).pieces;
  assert.strictEqual(count(p, 'arrow'), 6);
  const link = p.filter(x => x.kind === 'line');
  assert.strictEqual(link.length, 1);
  assert.strictEqual(link[0].arrow, true);
  const [b4, b5] = [b[3], b[4]], pts = link[0].points;
  assert.deepStrictEqual(pts[0], [b4.x + b4.w / 2, b4.y + b4.h]);
  assert.deepStrictEqual(pts[3], [b5.x + b5.w / 2, b5.y]);
  assert.ok(pts[0][0] === pts[1][0] && pts[1][1] === pts[2][1] && pts[2][0] === pts[3][0], 'elbow');
  assert.strictEqual(count(lay('process', items(6)).pieces, 'line'), 0);
});

test('list columns', () => {
  const b = lay('list', items(10)).pieces;
  assert.strictEqual(new Set(b.map(x => x.x)).size, 2);
  assert.strictEqual(new Set(lay('list', items(8)).pieces.map(x => x.x)).size, 1);
});

test('circles stay round', () => {
  const b = lay('cycle', items(5), 960, 300).pieces.filter(x => x.kind === 'box');
  const c = b.map(x => [x.x + x.w / 2, x.y + x.h / 2]);
  const r = c.map(([x, y]) => Math.hypot(x - 480, y - 150));
  assert.ok(r.every(v => Math.abs(v - r[0]) < 1e-6 && v <= 150), 'centres on one ring');
  for (const [W, H] of [[960, 300], [300, 960], [960, 540]]) {
    const v = lay('venn', items(4), W, H).pieces;
    assert.ok(v.every(x => x.w === x.h), `${W}x${H}`);
  }
});

test('fit', () => {
  const long = 'word '.repeat(30).trim();
  const small = lay('list', [{ text: long, level: 0 }], 200, 100);
  assert.ok(small.pt < 28 && small.pt >= 8, 'pt ' + small.pt);
  assert.strictEqual(lay('list', [{ text: 'Hi', level: 0 }]).pt, 28);
  const mixed = lay('list', [{ text: 'Hi', level: 0 }, { text: long, level: 0 }], 400, 300);
  assert.ok(mixed.pt < 28);
  // Every text fits its text rect at the chosen pt.
  for (const l of LAYOUTS) {
    const { pt, pieces } = lay(l, items(7, i => (i ? 1 : 0)).map((x, i) => ({ ...x, text: x.text + ' ' + 'detail '.repeat(i) })));
    for (const p of pieces.filter(x => x.text)) {
      const r = D.textRect(p);
      const q = p.pt ?? pt, lines = D.wrapText(p.text, q, r.w);
      assert.ok(q === 8 || lines.length * 1.2 * q <= r.h + 1e-9, l);
      assert.ok(q === 8 || lines.every(s => s.length * 0.55 * q <= r.w + 1e-9), l);
    }
  }
});

test('wrapText', () => {
  assert.deepStrictEqual(D.wrapText('aa bb cc', 10, 0.55 * 10 * 5), ['aa bb', 'cc']);
  assert.deepStrictEqual(D.wrapText('abcdefgh', 10, 0.55 * 10 * 3), ['abc', 'def', 'gh']);
  assert.deepStrictEqual(D.wrapText('abc', 10, 0), ['a', 'b', 'c']);
  assert.deepStrictEqual(D.wrapText('', 10, 100), []);
});

test('degenerate boxes', () => {
  const its = items(6, i => (i % 3 ? 1 : 0)).map(x => ({ ...x, text: 'Quarterly planning review ' + x.text }));
  const nums = [];
  const walk = v => (Array.isArray(v) ? v.forEach(walk) : v && typeof v === 'object' ? Object.values(v).forEach(walk) : typeof v === 'number' && nums.push(v));
  for (const [W, H] of [[20, 540], [960, 10], [0, 0], [-5, NaN], [Infinity, 540], [960, -Infinity]]) for (const l of LAYOUTS) {
    const r = lay(l, its, W, H);
    assert.strictEqual(r.pt, 8, `${l} ${W}x${H}`);
    for (const p of r.pieces) if (p.pt !== undefined) assert.strictEqual(p.pt, 8);
    walk(r); assert.ok(nums.every(n => Number.isFinite(n) && n >= 0), `${l} ${W}x${H}`);
    for (const p of r.pieces) if (p.rot !== undefined) assert.ok(p.rot < 360);
  }
});

test('level coercion', () => {
  const n = D.normDiagram({ layout: 'hierarchy', style: 'accent', items: [0, '1', '2', Infinity, -Infinity, '9', null, {}].map(level => ({ text: 't', level })) });
  assert.deepStrictEqual(n.items.map(i => i.level), [0, 1, 2, 3, 0, 1, 0, 0]);
});

test('pyramid top text fits the triangle', () => {
  for (const [W, H, n] of [[960, 540, 4], [300, 540, 2], [960, 200, 6]]) {
    const t = lay('pyramid', items(n), W, H).pieces[0], r = D.textRect(t);
    const cx = t.x + t.w / 2, half = (t.w / 2) * (r.y - t.y) / t.h;
    assert.ok(r.w > 0 && r.x >= cx - half - 1e-9 && r.x + r.w <= cx + half + 1e-9, `${W}x${H}`);
    assert.ok(r.y + r.h <= t.y + t.h + 1e-9);
  }
});

test('cycle arrowheads clear the boxes', () => {
  for (let n = 3; n <= 30; n++) {
    const p = lay('cycle', items(n)).pieces, boxes = p.filter(x => x.kind === 'box');
    for (const a of p.filter(x => x.kind === 'arc')) for (const [x, y] of [a.points[0], a.points[2]])
      for (const b of boxes) assert.ok(!(x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h), `n=${n}: arc end inside a box`);
  }
});

test('pyramid apex does not set a tiny pt', () => {
  assert.strictEqual(lay('pyramid', items(4)).pt, 28);
  assert.ok(lay('pyramid', items(8)).pt >= 12, 'pt ' + lay('pyramid', items(8)).pt);
});

test('venn labels on one line, inside their circles', () => {
  // The default inserted box: 70% x 62% of a 16:9 slide.
  const { pt, pieces } = lay('venn', items(4), 0.7 * 960, 0.62 * 540);
  for (const c of pieces) {
    const r = D.textRect(c), R = c.w / 2, cx = c.x + R, cy = c.y + R;
    assert.strictEqual(D.wrapText(c.text, pt, r.w).length, 1, c.text);
    for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) assert.ok(Math.hypot(x - cx, y - cy) <= R + 1e-9, c.text + ' rect outside its circle');
  }
});

test('contrast', () => {
  const t = c => lay('list', items(1), 960, 540, 'accent', { ...C, accent: c }).pieces[0].color;
  assert.strictEqual(t('#ffff00'), '#1f1f1f');
  assert.strictEqual(t('#003366'), '#ffffff');
  const o = lay('list', items(1), 960, 540, 'outline').pieces[0];
  assert.strictEqual(o.fill, null); assert.strictEqual(o.stroke, '#003366'); assert.strictEqual(o.color, '#262626');
  const bad = lay('list', items(1), 960, 540, 'accent', { accent: 'red;x', text: 7, palette: ['nope'] }).pieces[0];
  assert.ok(/^#[0-9a-f]{6}$/.test(bad.fill) && /^#[0-9a-f]{6}$/.test(bad.color));
});

test('colourful', () => {
  const b = lay('list', items(8), 960, 540, 'colourful').pieces;
  b.forEach((p, i) => assert.strictEqual(p.fill, PAL[i % PAL.length]));
  // Hierarchy: the root takes palette[0]; each child of a root and its subtree take the next colour.
  const h = lay('hierarchy', [['R', 0], ['A', 1], ['A1', 2], ['B', 1], ['B1', 2], ['B2', 2]].map(([text, level]) => ({ text, level })), 960, 540, 'colourful').pieces.filter(x => x.kind === 'box');
  assert.deepStrictEqual(h.map(x => x.fill), [PAL[0], PAL[1], PAL[1], PAL[2], PAL[2], PAL[2]]);
});

test('hierarchy tree', () => {
  const its = [['R', 0], ['A', 1], ['A1', 2], ['A2', 2], ['B', 1], ['S', 0]].map(([text, level]) => ({ text, level }));
  const p = lay('hierarchy', its).pieces;
  const box = Object.fromEntries(p.filter(x => x.kind === 'box').map(x => [x.text, x]));
  const cx = b => b.x + b.w / 2;
  assert.ok(Math.abs(cx(box.A) - (cx(box.A1) + cx(box.A2)) / 2) < 1e-9, 'parent centred');
  assert.ok(box.R.y < box.A.y && box.A.y < box.A1.y && box.S.y === box.R.y);
  assert.ok(cx(box.S) > cx(box.B), 'second root to the right');
  const leaves = [box.A1, box.A2, box.B, box.S].map(cx);
  const gaps = leaves.slice(1).map((v, i) => v - leaves[i]);
  assert.ok(gaps.every(g => Math.abs(g - gaps[0]) < 1e-9), 'leaves evenly spaced');
  assert.strictEqual(count(p, 'line'), 4);
});

test('deterministic', () => {
  for (const l of LAYOUTS) assert.deepStrictEqual(lay(l, items(9, i => i % 3)), lay(l, items(9, i => i % 3)));
});

test('speed', () => {
  const its = items(30, i => [0, 1, 2, 3, 1][i % 5]).map(x => ({ ...x, text: x.text + ' with some longer words in it' }));
  const t0 = process.hrtime.bigint();
  for (const l of LAYOUTS) lay(l, its, 960, 540, 'colourful');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 250, ms + ' ms');
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
if (failed) { console.error(`${failed}/${tests.length} diagram tests failed`); process.exit(1); }
console.log(`diagram tests passed (${tests.length})`);
