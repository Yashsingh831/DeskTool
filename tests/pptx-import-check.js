// Drives a running dev Desk window (Show) over CDP: .pptx import checks. DESTRUCTIVE (replaces the open deck): scratch profile only.
//   electron . --open=show --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/pptx-import-check.js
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

// Builds a one-slide .pptx in the page: window.mkPptx(tree, size = [cx, cy]).
const HELPERS = `
  window.mkPptx = async (tree, [cx, cy] = [12192000, 6858000]) => {
    await loadScript(JSZIPLIB); const z = new JSZip(), R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + R + '"';
    z.file('ppt/presentation.xml', '<p:presentation ' + NS + '><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="' + cx + '" cy="' + cy + '"/></p:presentation>');
    z.file('ppt/_rels/presentation.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/slide" Target="slides/slide1.xml"/></Relationships>');
    z.file('ppt/slides/slide1.xml', '<p:sld ' + NS + '><p:cSld><p:spTree>' + tree + '</p:spTree></p:cSld></p:sld>');
    return z.generateAsync({ type: 'arraybuffer' });
  };
  window.unzip = async bytes => { await loadScript(JSZIPLIB); return JSZip.loadAsync(bytes); };
  window.TXT = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1714500"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>Hi</a:t></a:r></a:p></p:txBody></p:sp>';
  window.ratio = sel => { const r = document.querySelector(sel).getBoundingClientRect(); return r.width / r.height; };
  window.openFrom = async (cx, cy) => { const d = await openPptx(await mkPptx(TXT, [cx, cy]), 'x'); deck = d; current = 0; undoStack.length = 0; redoStack.length = 0; changed(); return d; };
  0`;
const near = (got, want) => Math.abs(got / want - 1) < 0.01;
const reset = () => ev(`deck = blankDeck(); current = 0; selId = editingId = null; undoStack.length = 0; redoStack.length = 0; changed(); 0`);
const key = (k, ctrl) => ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, ctrlKey: ${!!ctrl}, bubbles: true })); 0`);

const sizeChecks = async () => {
  await ev(HELPERS);
  await check('4:3 opens as 4:3', async () => {
    const r = await ev(`(async () => { const d = await openFrom(9144000, 6858000); return [d.size, ratio('#editor .slide')]; })()`);
    eq('4:3 opens as 4:3: deck.size', r[0], '4:3'); eq('4:3 opens as 4:3: editor ratio', near(r[1], 4 / 3), true);
  });
  await check('odd size stays 16:9', async () => {
    eq('odd size stays 16:9: 16:10 gives 16:9', await ev(`(async () => (await openFrom(10972800, 6858000)).size)()`), '16:9');
  });
  await check('4:3 saves 4:3', async () => {
    const r = await ev(`(async () => { await openFrom(9144000, 6858000); const x = await (await unzip(await pptxBytes())).file('ppt/presentation.xml').async('string'); const m = /<p:sldSz cx="(\\d+)" cy="(\\d+)"/.exec(x); return +m[1] / +m[2]; })()`);
    eq('4:3 saves 4:3: sldSz ratio', near(r, 4 / 3), true);
    const w = await ev(`(async () => { deck = blankDeck(); const x = await (await unzip(await pptxBytes())).file('ppt/presentation.xml').async('string'); const m = /<p:sldSz cx="(\\d+)" cy="(\\d+)"/.exec(x); return +m[1] / +m[2]; })()`);
    eq('4:3 saves 4:3: 16:9 deck still 16:9', near(w, 16 / 9), true);
  });
  await check('slide size undo', async () => {
    await reset();
    const r = await ev(`(async () => { const before = JSON.stringify(deck); setSlideSize('4:3'); setSlideSize('16:9'); return before; })()`);
    await key('z', true); await key('z', true);
    eq('slide size undo: deck as before', await ev(`JSON.stringify(deck)`), r);
  });
  await check('size in .show.json', async () => {
    const r = await ev(`(() => { deck = blankDeck(); deck.size = '4:3'; const a = deckFromJson(JSON.stringify(deck)).size, o = JSON.parse(JSON.stringify(blankDeck())); delete o.size; const b = deckFromJson(JSON.stringify(o)).size; o.size = '<x>'; return [a, b, deckFromJson(JSON.stringify(o)).size]; })()`);
    eq('size in .show.json: kept, missing and invalid give 16:9', r, ['4:3', '16:9', '16:9']);
  });
  await check('4:3 show and print', async () => {
    const a = await ev(`(() => { deck = blankDeck(); deck.size = '4:3'; current = 0; changed(); startShow(0); const a = ratio('#stage .slide'); endShow(); fillPrint(); return a; })()`);
    await cdp('Emulation.setEmulatedMedia', { media: 'print' }); await sleep(200); // the print rules give #printAll its width
    const b = await ev(`ratio('#printAll .slide')`);
    await cdp('Emulation.setEmulatedMedia', { media: '' });
    const r = [a, b];
    eq('4:3 show and print: stage and print ratios', r.map(x => near(x, 4 / 3)), [true, true]);
  });
  await check('4:3 font round trip', async () => {
    const r = await ev(`(async () => {
      deck = blankDeck(); deck.size = '4:3'; deck.slides[0].els = [{ id: 'a', type: 'text', x: 5, y: 5, w: 60, h: 20, html: '<p>Hello</p>', size: 18 }]; current = 0; changed();
      const z = await unzip(await pptxBytes()), x = await z.file('ppt/slides/slide1.xml').async('string');
      const d = await openPptx(await pptxBytes(), 'x'); const t = d.slides[0].els.find(e => /Hello/.test(e.html));
      return [/sz="1800"/.test(x), t && (t.html.includes('calc(18 * var(--pu))') || t.size === 18)];
    })()`);
    eq('4:3 font round trip: saves 18 pt and reopens as 18', r, [true, true]);
  });
  await check('4:3 run font round trip', async () => {
    const r = await ev(`(async () => {
      deck = blankDeck(); deck.size = '4:3'; deck.slides[0].els = [{ id: 'a', type: 'text', x: 5, y: 5, w: 60, h: 20, html: '<p>Hello</p>', size: 18 }]; current = 0; changed();
      editingId = 'a'; const d = editor.querySelector('.el .txt'); d.contentEditable = 'true'; d.focus(); getSelection().selectAllChildren(d); setFontSize(30); editingId = null;
      return /sz="3000"/.test(await (await unzip(await pptxBytes())).file('ppt/slides/slide1.xml').async('string'));
    })()`);
    eq('4:3 run font round trip: run saves sz=3000', r, true);
  });
  await check('legacy run migrates', async () => {
    // Built the way the old editor did: through the CSSOM, so Chromium folds the product (calc(2.50008cqw)).
    const LEG = await ev(`(() => { const p = document.createElement('p'), s = document.createElement('span'); s.style.fontSize = 'calc(24 * .10417cqw)'; s.textContent = 'Hi'; p.append(s); return p.innerHTML; })()`);
    eq('legacy run migrates: old editor form is folded', /2\.5\d*cqw/.test(LEG) && !/\*/.test(LEG), true);
    const mk = () => ({ name: 'L', theme: 'office', size: '16:9', slides: [{ layout: 'blank', els: [{ id: 'a', type: 'text', x: 5, y: 5, w: 60, h: 20, size: 18, html: LEG }, { id: 'b', type: 'text', x: 5, y: 40, w: 60, h: 20, html: '<p>keep .10417cqw and font-size: 3cqw</p>' }] }] });
    const frac = `(() => { const sp = [...editor.querySelectorAll('.txt span')].find(n => n.style.fontSize); return parseFloat(getComputedStyle(sp).fontSize) / editor.querySelector('.slide').getBoundingClientRect().width; })()`;
    const via = async (name, load) => {
      await ev(load);
      const a = await ev(`(() => { changed(); return ${frac}; })()`), b = await ev(`(() => { setSlideSize('4:3'); return ${frac}; })()`);
      eq(name + ': text with .10417cqw kept', await ev(`deck.slides[0].els[1].html`), '<p>keep .10417cqw and font-size: 3cqw</p>');
      eq(name + ': 16:9 unchanged, 4:3 follows width', [near(a, 24 / 960), near(b, 24 / 720)], [true, true]);
    };
    await via('legacy run (.show.json)', `deck = deckFromJson(${JSON.stringify(JSON.stringify(mk()))}); current = 0; 0`);
    await ev(`localStorage.setItem(KEY, ${JSON.stringify(JSON.stringify(mk()))}); 0`);
    await cdp('Page.reload'); await sleep(2500); await ev(HELPERS);
    await via('legacy run (autosave)', `0`);
  });
  await check('4:3 pptx font open', async () => {
    const r = await ev(`(async () => {
      const tree = TXT.replace('<a:r><a:t>', '<a:r><a:rPr sz="2400"/><a:t>');
      deck = await openPptx(await mkPptx(tree, [9144000, 6858000]), 'x'); current = 0; changed();
      const t = editor.querySelector('.txt span, .txt'); const sp = [...editor.querySelectorAll('.txt *')].find(n => n.textContent === 'Hi' && n.style.fontSize) || t;
      return parseFloat(getComputedStyle(sp).fontSize) / editor.querySelector('.slide').getBoundingClientRect().width;
    })()`);
    eq('4:3 pptx font open: 24/720 of the slide width', near(r, 24 / 720), true);
  });
  await check('4:3 print fits page', async () => {
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1123, height: 794, deviceScaleFactor: 1, mobile: false }); // A4 landscape at 96 dpi
    const a = await ev(`(() => { deck = blankDeck(); deck.size = '4:3'; current = 0; changed(); fillPrint(); return 0; })()`);
    await cdp('Emulation.setEmulatedMedia', { media: 'print' }); await sleep(200);
    const r = await ev(`(() => { const b = document.querySelector('#printAll .slide').getBoundingClientRect(); return [b.height <= innerHeight + 0.5, Math.abs(b.width / b.height / (4 / 3) - 1) < 0.01]; })()`);
    await cdp('Emulation.setEmulatedMedia', { media: '' }); await cdp('Emulation.clearDeviceMetricsOverride');
    eq('4:3 print fits page: height within the page, ratio 4/3', r, [true, true]);
  });
  await check('4:3 chart fills box', async () => {
    const r = await ev(`(() => {
      deck = blankDeck(); deck.size = '4:3'; deck.slides[0].els = [{ id: 'c', type: 'chart', x: 10, y: 10, w: 60, h: 50, chart: { type: 'col', title: '', cats: ['A', 'B'], series: [{ name: 'S', vals: [1, 2] }] } }]; current = 0; changed();
      const v = editor.querySelector('.el-chart svg').viewBox.baseVal, b = editor.querySelector('.el-chart').getBoundingClientRect();
      return [v.width / v.height, b.width / b.height];
    })()`);
    eq('4:3 chart fills box: viewBox aspect equals box aspect', near(r[0], r[1]), true);
  });
  await check('size menu', async () => {
    await reset();
    const r = await ev(`(() => { [...document.querySelectorAll('#ribbon button, #ribbon [role=tab], #ribbon .tab')].find(b => b.textContent.trim() === 'Design')?.click(); return /Slide size/.test($('ribbon').textContent); })()`);
    eq('size menu: Design shows Slide size', r, true);
  });
};

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && /show\.html$/.test(t.url));
  if (!page) throw new Error('no show.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await sizeChecks();
  await ev(`deck = blankDeck(); current = 0; undoStack.length = 0; redoStack.length = 0; changed(); 0`);
  console.log(fails ? `\n${fails} FAILED` : '\nall checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
