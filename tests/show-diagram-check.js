// Drives a running dev Desk window (Show) over CDP: Insert › Diagram checks. DESTRUCTIVE (replaces the open deck): scratch profile only.
//   electron . --open=show --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/show-diagram-check.js
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
let fails = 0, ws, nid = 0; const pend = new Map();
const cdp = (method, params = {}) => { const id = ++nid; ws.send(JSON.stringify({ id, method, params })); return new Promise(r => pend.set(id, r)); };
const ev = async expr => {
  const m = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.error) throw new Error(m.error.message);
  if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text);
  return m.result.result.value;
};
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const check = async (name, fn) => { try { await fn(); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reset = () => ev(`deck = blankDeck(); current = 0; selId = editingId = null; undoStack.length = 0; redoStack.length = 0; changed(); 0`);

// In-page helpers. dlg() is the open diagram editor; typeItems sets its text the way typing does.
const HELPERS = `
  window.dlg = () => [...document.querySelectorAll('dialog.diagram-dlg[open]')].pop();
  window.typeItems = t => { const a = dlg().querySelector('textarea'); a.value = t; a.dispatchEvent(new Event('input', { bubbles: true })); };
  window.pickLayout = l => { const s = dlg().querySelector('.dd-layout'); s.value = l; s.dispatchEvent(new Event('change', { bubbles: true })); };
  window.okDlg = () => dlg().querySelector('.primary').click();
  window.cancelDlg = () => dlg().querySelector('[data-c]').click();
  window.dgEl = () => S().els.find(e => e.type === 'diagram');
  window.svgOf = (root = '#editor') => document.querySelector(root + ' .el-diagram svg');
  window.boxes = svg => [...svg.querySelectorAll('g.dp[data-kind="box"] rect')].map(r => ({ x: +r.getAttribute('x'), y: +r.getAttribute('y'), w: +r.getAttribute('width'), h: +r.getAttribute('height') }));
  // Inserts a diagram (sample items) and presses OK.
  window.insertOk = async l => { const p = insertDiagram(l); okDlg(); await p; return dgEl(); };
  0`;

const COUNTS = { list: 4, process: 7, cycle: 8, hierarchy: 5, pyramid: 4, venn: 4 };

const checks = async () => {
  await ev(HELPERS);
  await check('insert each layout', async () => {
    for (const [l, n] of Object.entries(COUNTS)) {
      await reset();
      const r = await ev(`(async () => {
        const e = await insertOk(${JSON.stringify(l)});
        return { n: S().els.filter(x => x.type === 'diagram').length, layout: e.diagram.layout, pieces: svgOf().querySelectorAll('g.dp').length, thumb: !!document.querySelector('#thumbs .el-diagram svg'), undo: undoStack.length };
      })()`);
      eq(`insert each layout: ${l}`, r, { n: 1, layout: l, pieces: n, thumb: true, undo: 1 });
    }
  });
  await check('editor changes items and layout', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'), before = JSON.stringify(e.diagram), u = undoStack.length;
      const p = editDiagram(e.id); typeItems('A\\nB\\nC\\nD\\nE'); pickLayout('process'); okDlg(); const ok = await p;
      const after = { ok, n: dgEl().diagram.items.length, layout: dgEl().diagram.layout, steps: undoStack.length - u };
      restore(undoStack, redoStack);
      return { after, restored: JSON.stringify(dgEl().diagram) === before };
    })()`);
    eq('editor changes items and layout', r, { after: { ok: true, n: 5, layout: 'process', steps: 1 }, restored: true });
  });
  await check('cancel fresh insert', async () => {
    await reset();
    const r = await ev(`(async () => { const u = undoStack.length, n = S().els.length; const p = insertDiagram('cycle'); cancelDlg(); await p; return [S().els.length - n, undoStack.length - u, !!document.querySelector('#editor .el-diagram')]; })()`);
    eq('cancel fresh insert: no diagram, no undo step', r, [0, 0, false]);
    const r2 = await ev(`(async () => { const e = await insertOk('list'), u = undoStack.length, before = JSON.stringify(e.diagram); const p = editDiagram(e.id); typeItems('Z'); cancelDlg(); return [await p, undoStack.length - u, JSON.stringify(dgEl().diagram) === before]; })()`);
    eq('cancel edit: unchanged', r2, [false, 0, true]);
  });
  await check('levels survive layout switch', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('hierarchy');
      let p = editDiagram(e.id); typeItems('Root\\n  A\\n  B\\n    C'); okDlg(); await p;
      const a = dgEl().diagram.items.map(i => i.level);
      p = editDiagram(e.id); pickLayout('list'); okDlg(); await p;
      const b = dgEl().diagram.items.map(i => i.level);
      p = editDiagram(e.id); pickLayout('hierarchy'); okDlg(); await p;
      return [a, b, dgEl().diagram.items.map(i => i.level), dgEl().diagram.layout];
    })()`);
    eq('levels survive layout switch', r, [[0, 1, 1, 2], [0, 1, 1, 2], [0, 1, 1, 2], 'hierarchy']);
  });
  await check('huge paste capped', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'), p = editDiagram(e.id);
      const t0 = performance.now(); typeItems(Array.from({ length: 500 }, (_, i) => 'Line ' + (i + 1)).join('\\n'));
      const ms = performance.now() - t0, msg = dlg().querySelector('.dd-msg').textContent, prev = dlg().querySelectorAll('.dd-prev g.dp').length;
      okDlg(); await p;
      return { fast: ms < 200, says470: /\\b470\\b/.test(msg), prev, stored: dgEl().diagram.items.length };
    })()`);
    eq('huge paste capped', r, { fast: true, says470: true, prev: 30, stored: 30 });
  });
  await check('OK disabled when empty', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'), p = editDiagram(e.id);
      typeItems('  \\n\\n'); const off = dlg().querySelector('.primary').disabled;
      typeItems('x'); const on = !dlg().querySelector('.primary').disabled;
      cancelDlg(); await p; return [off, on];
    })()`);
    eq('OK disabled when empty', r, [true, true]);
  });
  await check('markup in item text', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'), p = editDiagram(e.id), t = '<b>x</b> & "y" </svg>';
      typeItems(t); okDlg(); await p;
      const svg = svgOf(), tags = [...svg.querySelectorAll('*')].map(n => n.localName);
      return { text: svg.querySelector('g.dp text').textContent.replace(/\\s+/g, ' ').trim(), bad: tags.filter(n => !['g', 'rect', 'svg', 'text', 'tspan'].includes(n)), pieces: svg.querySelectorAll('g.dp').length, els: document.querySelectorAll('#editor .el').length };
    })()`);
    eq('markup in item text: literal, nothing extra', r, { text: '<b>x</b> & "y" </svg>', bad: [], pieces: 1, els: 3 });
  });
  await check('4:3 drawing', async () => {
    await reset();
    const r = await ev(`(async () => {
      deck.size = '4:3'; changed(); await insertOk('cycle');
      const svg = svgOf(), vb = svg.viewBox.baseVal, b = svg.closest('.el').getBoundingClientRect();
      return [vb.width / vb.height, b.width / b.height];
    })()`);
    eq('4:3 drawing: viewBox aspect = box aspect', Math.abs(r[0] / r[1] - 1) < 0.01, true);
  });
  await check('text size in points', async () => {
    // 1 reference unit = 1 pt: a 28-unit tspan is as tall as 28 pt slide text.
    await reset();
    const r = await ev(`(async () => {
      await insertOk('list'); const ts = svgOf().querySelector('tspan'), fs = +ts.closest('text').getAttribute('font-size');
      const t = addEl({ type: 'text', role: '', x: 0, y: 0, w: 50, h: 20, size: fs, html: 'Hg' });
      const tx = document.querySelector('#editor .el[data-id="' + t.id + '"] .txt'), css = parseFloat(getComputedStyle(tx).fontSize);
      const svg = svgOf(), scale = svg.getBoundingClientRect().height / svg.viewBox.baseVal.height;
      return fs * scale / css;
    })()`);
    eq('text size in points: svg pt = slide pt', Math.abs(r - 1) < 0.01, true);
  });
  await check('resize re-lays out', async () => {
    await reset();
    const pos = await ev(`(async () => { const e = await insertOk('cycle'); Object.assign(e, { x: 10, y: 10, w: 60, h: 60 }); changed(); selId = e.id; markSel(); const r = document.querySelector('#editor .el.sel .h.e').getBoundingClientRect(); return { before: boxes(svgOf()), x: r.x + r.width / 2, y: r.y + r.height / 2, slideW: document.querySelector('#editor .slide').getBoundingClientRect().width }; })()`);
    const to = pos.x - pos.slideW * 0.3;
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 5; i++) await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x + ((to - pos.x) * i) / 5, y: pos.y, button: 'left' });
    // Mid-drag: the layout already follows the new box.
    const mid = await ev(`(() => { const svg = svgOf(), vb = svg.viewBox.baseVal, b = svg.closest('.el').getBoundingClientRect(); return Math.abs(vb.width / vb.height / (b.width / b.height) - 1) < 0.02; })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to, y: pos.y, button: 'left', clickCount: 1 });
    const r = await ev(`(() => {
      const e = dgEl(), svg = svgOf(), vb = svg.viewBox.baseVal, b = boxes(svg), cx = vb.width / 2, cy = vb.height / 2;
      const d = b.map(q => Math.hypot(q.x + q.w / 2 - cx, q.y + q.h / 2 - cy));
      return { w: Math.round(e.w), moved: JSON.stringify(b) !== ${JSON.stringify(JSON.stringify(pos.before))}, round: Math.max(...d) / Math.min(...d) < 1.01, aspect: Math.abs(vb.width / vb.height / (svg.closest('.el').getBoundingClientRect().width / svg.closest('.el').getBoundingClientRect().height) - 1) < 0.01 };
    })()`);
    eq('resize re-lays out: during drag', mid, true);
    eq('resize re-lays out', r, { w: 30, moved: true, round: true, aspect: true });
  });
  await check('duplicate and paste', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'); selId = e.id; copyEl(); pasteEl(); copyEl(); pasteEl();
      const ds = S().els.filter(x => x.type === 'diagram'); if (ds.length !== 3) return 'count ' + ds.length;
      const p = editDiagram(ds[1].id); typeItems('Only'); okDlg(); await p;
      return ds.map(x => x.diagram.items.map(i => i.text).join(','));
    })()`);
    eq('duplicate and paste: independent', r, ['Step 1,Step 2,Step 3,Step 4', 'Only', 'Step 1,Step 2,Step 3,Step 4']);
  });
  await check('.show.json round trip', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('hierarchy'); e.diagram.style = 'colourful'; e.rot = 15; changed();
      const d = deckFromJson(await deckJson()), o = d.slides[0].els.find(x => x.type === 'diagram');
      return [JSON.stringify(o.diagram) === JSON.stringify(e.diagram), o.rot, [o.x, o.y, o.w, o.h].join() === [e.x, e.y, e.w, e.h].join()];
    })()`);
    eq('.show.json round trip: diagram deep-equal', r, [true, 15, true]);
  });
  await check('autosave reload', async () => {
    await reset();
    const want = await ev(`(async () => { const e = await insertOk('pyramid'); return JSON.stringify(e.diagram); })()`);
    await sleep(900); // the autosave timer is 500 ms
    await cdp('Page.reload');
    for (let i = 0; i < 100; i++) { await sleep(100); try { if (await ev(`document.readyState === 'complete' && typeof deck === 'object' && typeof Diagram === 'object'`)) break; } catch {} }
    await ev(HELPERS);
    const r = await ev(`[JSON.stringify(dgEl()?.diagram), svgOf()?.querySelectorAll('g.dp').length]`);
    eq('autosave reload: diagram kept and drawn', r, [want, 4]);
  });
  await check('hostile .show.json', async () => {
    const r = await ev(`(() => {
      const many = Array.from({ length: 10000 }, (_, i) => ({ text: 'i' + i, level: 0 }));
      const els = [
        { id: 'a', type: 'diagram', x: 5, y: 5, w: 40, h: 40, diagram: { layout: 'nope', items: [{ text: 'x', level: 0 }], style: 'accent' } },
        { id: 'b', type: 'diagram', x: 5, y: 5, w: 40, h: 40, diagram: { layout: 'list', items: many, style: 'accent' } },
        { id: 'c', type: 'diagram', x: 5, y: 5, w: 40, h: 40, diagram: { layout: 'hierarchy', items: [{ text: 'a', level: 0 }, { text: 'b', level: 1 }, { text: 'c', level: 2 }, { text: 'd', level: 99 }], style: 'outline' } },
        { id: 'd', type: 'diagram', x: 5, y: 5, w: 40, h: 40, diagram: { layout: 'venn', items: [{ text: '<img src=x onerror=alert(1)><svg onload=alert(2)>', level: 0 }], style: 'colourful', extra: '<script>' } },
        { id: 'e', type: 'diagram', x: 5, y: 5, w: 40, h: 40 },
      ];
      const o = { name: 'H', theme: 'constructor', slides: [{ id: 's', layout: 'blank', els }] };
      deck = deckFromJson(JSON.stringify(o)); current = 0; selId = editingId = null; undoStack.length = 0; redoStack.length = 0; changed();
      const ds = S().els.filter(e => e.type === 'diagram');
      return { theme: deck.theme, n: ds.length, items: ds[0].diagram.items.length, levels: ds[1].diagram.items.map(i => i.level), extra: 'extra' in ds[2].diagram, inject: !!document.querySelector('#editor img, #thumbs img, [onload], [onerror]'), text: [...document.querySelectorAll('#editor .el-diagram')[2].querySelectorAll('g.dp tspan')].map(t => t.textContent).join('').replace(/\\s/g, '') };
    })()`);
    eq('hostile .show.json: dropped, capped, clamped, escaped', r, { theme: 'office', n: 3, items: 30, levels: [0, 1, 2, 3], extra: false, inject: false, text: '<imgsrc=xonerror=alert(1)><svgonload=alert(2)>' }); // wrapped lines, joined without the spaces at the breaks
  });
  await check('hostile theme', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'), out = [];
      for (const t of ['constructor', '__proto__', 'toString']) { deck.theme = t; try { changed(); out.push(svgOf().querySelectorAll('g.dp').length); } catch (x) { out.push(x.message); } }
      deck.theme = 'office'; changed(); return out;
    })()`);
    eq('hostile theme: diagrams still draw', r, [4, 4, 4]);
    // The autosave path: a stored deck with a hostile theme opens as office.
    await ev(`(() => { clearTimeout(saveTimer); const d = blankDeck(); d.theme = 'toString'; d.slides[0].els = [{ id: 'z', type: 'diagram', x: 10, y: 10, w: 50, h: 50, diagram: { layout: 'list', items: [{ text: 'A', level: 0 }], style: 'accent' } }]; localStorage.setItem(KEY, JSON.stringify(d)); })()`);
    await cdp('Page.reload');
    for (let i = 0; i < 100; i++) { await sleep(100); try { if (await ev(`document.readyState === 'complete' && typeof deck === 'object' && typeof Diagram === 'object'`)) break; } catch {} }
    await ev(HELPERS);
    eq('hostile theme: autosave opens as office and draws', await ev(`[deck.theme, svgOf()?.querySelectorAll('g.dp').length]`), ['office', 1]);
  });
  await check('aria label', async () => {
    await reset();
    const r = await ev(`(async () => { const e = await insertOk('list'); let p = editDiagram(e.id); typeItems('A<b>\\nB\\nC\\nD'); okDlg(); await p; const s = svgOf(); return [s.getAttribute('role'), s.getAttribute('aria-label')]; })()`);
    eq('aria label: first 3 items', r, ['img', 'Diagram: A<b>, B, C']);
  });
  await check('Tab indents in the editor', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'), p = editDiagram(e.id), a = dlg().querySelector('textarea');
      a.value = 'A\\nB'; a.selectionStart = a.selectionEnd = 2;
      const k = (shiftKey = false) => { const x = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }); a.dispatchEvent(x); return x.defaultPrevented; };
      const tab = k(), val = a.value, shift = k(true), levels = dlg().querySelectorAll('.dd-prev g.dp').length;
      cancelDlg(); await p; return [tab, val, shift, levels];
    })()`);
    eq('Tab indents in the editor: 2 spaces at the cursor, Shift+Tab left alone', r, [true, 'A\n  B', false, 2]);
  });
  await check('long-line notice counts kept lines only', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'), p = editDiagram(e.id), lines = Array.from({ length: 30 }, (_, i) => 'L' + i), msg = () => dlg().querySelector('.dd-msg').textContent;
      typeItems(lines.concat('x'.repeat(300)).join('\\n')); const a = /200 characters/.test(msg());
      typeItems(['x'.repeat(300)].concat(lines).join('\\n')); const b = /200 characters/.test(msg());
      cancelDlg(); await p; return [a, b];
    })()`);
    eq('long-line notice counts kept lines only', r, [false, true]);
  });
  await check('malformed diagram opens the editor', async () => {
    await reset();
    const r = await ev(`(async () => {
      S().els.push({ id: 'bad', type: 'diagram', x: 10, y: 10, w: 50, h: 50, diagram: null }); changed();
      const p = editDiagram('bad'), d = dlg(); if (!d) return 'no dialog';
      const t = d.querySelector('textarea').value; okDlg(); await p; return [t.length > 0, findEl('bad').diagram.items.length > 0];
    })()`);
    eq('malformed diagram opens the editor with samples', r, [true, true]);
  });
  await check('slideshow and print', async () => {
    await reset();
    const r = await ev(`(async () => { await insertOk('venn'); startShow(0); const a = document.querySelectorAll('#stage .el-diagram svg g.dp').length; endShow(); fillPrint(); return [a, document.querySelectorAll('#printAll .el-diagram svg g.dp').length]; })()`);
    eq('slideshow and print: drawn in both', r, [4, 4]);
  });
  await check('diagram is not text', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'); selId = e.id; startEditing(e.id); const ed = editingId;
      exec('bold'); const d = [...document.querySelectorAll('dialog[open]')].pop(), msg = d?.textContent || ''; d?.close();
      return [ed, /Click a text box first/.test(msg)];
    })()`);
    eq('diagram is not text: no text editing, format says so', r, [null, true]);
  });
  await check('double-click opens editor', async () => {
    await reset();
    const r = await ev(`(async () => {
      const e = await insertOk('list'); document.querySelector('#editor .el-diagram').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const open = !!dlg(); if (open) cancelDlg(); await new Promise(r => setTimeout(r, 50)); return [open, editingId];
    })()`);
    eq('double-click opens editor', r, [true, null]);
  });
  // ---- .pptx saving ----
  await ev(`
    window.unzip = async b => { await loadScript(JSZIPLIB); return JSZip.loadAsync(b); };
    window.putDg = (layout, items, o = {}) => { const e = cleanEl({ type: 'diagram', diagram: { layout, style: 'accent', items: items.map(t => ({ text: t, level: 0 })) }, x: 10, y: 20, w: 60, h: 40, ...o }); S().els.push(e); return e; };
    window.slideXml = async (left, n = 1) => (await (await unzip(await pptxBytes(left))).file('ppt/slides/slide' + n + '.xml').async('string'));
    0`);
  await check('pptx piece count', async () => {
    await reset();
    const r = await ev(`(async () => {
      S().els = []; const e = putDg('process', ['A', 'B', 'C', 'D']), pt = Diagram.layoutDiagram(e.diagram, e.w * 5.4 * slideRatio(), e.h * 5.4, diagramColors()).pt;
      const x = await slideXml([]); const sp = x.match(/<p:sp>/g)?.length, texts = [...x.matchAll(/<a:rPr[^>]*sz="(\\d+)"[^>]*>(?:(?!<\\/a:r>).)*?<a:t>([A-D])<\\/a:t>/g)].map(m => [m[2], +m[1] / 100]);
      return { sp, texts, pt };
    })()`);
    eq('pptx piece count: 7 shapes', r.sp, 7);
    eq('pptx piece count: texts A-D at the layout pt', r.texts, ['A', 'B', 'C', 'D'].map(t => [t, r.pt]));
  });
  await check('smartart note once', async () => {
    await reset();
    const r = await ev(`(async () => {
      S().els = []; putDg('list', ['A', 'B']); deck.slides.push(newSlide('title')); deck.slides[1].els = []; current = 1; putDg('cycle', ['A', 'B', 'C']); current = 0;
      const left = []; await pptxBytes(left); return left.filter(l => l === 'Diagrams were saved as shapes, not as SmartArt.').length;
    })()`);
    eq('smartart note once', r, 1);
  });
  await check('rotated diagram saves rotated pieces', async () => {
    await reset();
    const r = await ev(`(async () => {
      S().els = []; putDg('list', ['A', 'B'], { x: 25, y: 25, w: 50, h: 50, rot: 90 });
      const x = await slideXml([]), W = 13.333 * 914400, H = 7.5 * 914400;
      const bx = [...x.matchAll(/<p:sp>.*?<\\/p:sp>/gs)].map(m => m[0]).filter(t => /<a:t>[AB]<\\/a:t>/.test(t)).map(t => ({ rot: /rot="(\\d+)"/.exec(t)?.[1], cx: (+/<a:off x="(\\d+)"/.exec(t)[1] + +/<a:ext cx="(\\d+)"/.exec(t)[1] / 2) / W * 100, cy: (+/<a:off x="\\d+" y="(\\d+)"/.exec(t)[1] + +/<a:ext cx="\\d+" cy="(\\d+)"/.exec(t)[1] / 2) / H * 100 }));
      return bx.map(b => [b.rot, Math.round(b.cx), Math.round(b.cy)]);
    })()`);
    // Unrotated: boxes stack above/below the centre (50,50). 90 degrees clockwise: the top box goes to the right.
    eq('rotated diagram: rot and mirrored centres', [r.map(b => b[0]), r[0][1] > 50, r[0][2], r[1][1] < 50, r[1][2]], [['5400000', '5400000'], true, 50, true, 50]);
  });
  await check('4:3 diagram pptx', async () => {
    await reset();
    const r = await ev(`(async () => {
      S().els = []; deck.size = '4:3'; const out = [];
      for (const l of ['list', 'process', 'cycle', 'hierarchy', 'pyramid', 'venn']) {
        S().els = []; putDg(l, ['A', 'B', 'C', 'D', 'E'], { x: 10, y: 10, w: 50, h: 60 });
        const x = await slideXml([]), W = 10 * 914400, H = 7.5 * 914400;
        for (const m of x.matchAll(/<a:off x="(-?\\d+)" y="(-?\\d+)"\\/><a:ext cx="(\\d+)" cy="(\\d+)"/g)) { const [X, Y, w, h] = m.slice(1).map(Number); if (!w && !h) continue; if (X < 0.1 * W - 2000 || Y < 0.1 * H - 2000 || X + w > 0.6 * W + 2000 || Y + h > 0.7 * H + 2000) out.push(l + ':' + m[0]); }
      }
      deck.size = '16:9'; return out;
    })()`);
    eq('4:3 diagram pptx: all pieces inside the box', r, []);
  });
  await check('reopen gives shapes', async () => {
    await reset();
    const r = await ev(`(async () => {
      S().els = []; putDg('process', ['A', 'B', 'C', 'D']);
      const d = await openPptx(await pptxBytes([]), 'rt'), els = d.slides[0].els;
      return { types: [...new Set(els.map(e => e.type))].sort(), diagram: els.some(e => e.type === 'diagram'), texts: ['A', 'B', 'C', 'D'].map(t => els.some(e => new RegExp('>' + t + '<').test(e.html || ''))) };
    })()`);
    eq('reopen gives shapes: no diagram, no throw', r.diagram, false);
    eq('reopen gives shapes: texts A-D', r.texts.every(Boolean), true);
  });
  await check('no repair markers', async () => {
    await reset();
    const r = await ev(`(async () => {
      const bad = [];
      for (const size of ['16:9', '4:3']) for (const l of ['list', 'process', 'cycle', 'hierarchy', 'pyramid', 'venn']) for (const st of ['accent', 'colourful', 'outline']) {
        deck.size = size; S().els = []; const e = putDg(l, ['A', 'B', 'C', 'D', 'E', 'F'], { rot: 30 }); e.diagram.style = st;
        const x = await slideXml([]);
        if (/NaN|undefined|Infinity/.test(x) || /c[xy]="-/.test(x) || [...x.matchAll(/<a:srgbClr val="([^"]*)"/g)].some(m => !/^[0-9A-Fa-f]{6}$/.test(m[1]))) bad.push(size + l + st);
      }
      deck.size = '16:9'; return bad;
    })()`);
    eq('no repair markers', r, []);
  });

};

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && /show\.html$/.test(t.url));
  if (!page) throw new Error('no show.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await checks();
  await ev(`deck = blankDeck(); current = 0; undoStack.length = 0; redoStack.length = 0; changed(); 0`);
  console.log(fails ? `\n${fails} FAILED` : '\nall checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
