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

// Builds a full package in the page: window.mkDeck({ slides: [{ tree, bg, attrs, layout, rels }], layouts: [{ tree, bg, attrs, rels }], master: { tree, bg, clrMap, rels }, theme, media, files: { path: text }, size: [cx, cy] }).
// Each rels entry is [id, type, target] (targets relative to the part) or a raw <Relationship> string.
const DECK = `
  window.PNG = color => { const c = document.createElement('canvas'); c.width = c.height = 2; const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 2, 2); return Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]), ch => ch.charCodeAt(0)); };
  window.mkDeck = async ({ slides, layouts = [{}], master = {}, theme, media = {}, files = {}, size = [12192000, 6858000] }) => {
    await loadScript(JSZIPLIB); const z = new JSZip(), R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + R + '"';
    const rel = list => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(x => typeof x === 'string' ? x : '<Relationship Id="' + x[0] + '" Type="' + R + '/' + x[1] + '" Target="' + x[2] + '"/>').join('') + '</Relationships>';
    const part = (tag, p) => '<p:' + tag + ' ' + NS + (p.attrs || '') + '><p:cSld>' + (p.bg ? '<p:bg>' + p.bg + '</p:bg>' : '') + '<p:spTree>' + (p.tree || '') + '</p:spTree></p:cSld>' + (p.tail || '') + '</p:' + tag + '>';
    z.file('ppt/presentation.xml', '<p:presentation ' + NS + '><p:sldIdLst>' + slides.map((s, i) => '<p:sldId id="' + (256 + i) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</p:sldIdLst><p:sldSz cx="' + size[0] + '" cy="' + size[1] + '"/></p:presentation>');
    z.file('ppt/_rels/presentation.xml.rels', rel(slides.map((s, i) => ['rId' + (i + 1), 'slide', 'slides/slide' + (i + 1) + '.xml'])));
    slides.forEach((s, i) => { z.file('ppt/slides/slide' + (i + 1) + '.xml', part('sld', s)); z.file('ppt/slides/_rels/slide' + (i + 1) + '.xml.rels', rel([['rL', 'slideLayout', '../slideLayouts/slideLayout' + ((s.layout || 0) + 1) + '.xml'], ...(s.rels || [])])); });
    layouts.forEach((l, i) => { z.file('ppt/slideLayouts/slideLayout' + (i + 1) + '.xml', part('sldLayout', l)); z.file('ppt/slideLayouts/_rels/slideLayout' + (i + 1) + '.xml.rels', rel([['rM', 'slideMaster', '../slideMasters/slideMaster1.xml'], ...(l.rels || [])])); });
    z.file('ppt/slideMasters/slideMaster1.xml', part('sldMaster', { ...master, tail: '<p:clrMap ' + (master.clrMap || 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"') + '/>' }));
    z.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', rel([...(theme ? [['rT', 'theme', '../theme/theme1.xml']] : []), ...(master.rels || [])]));
    if (theme) z.file('ppt/theme/theme1.xml', theme);
    for (const [n, b] of Object.entries(media)) z.file('ppt/media/' + n, b);
    for (const [n, b] of Object.entries(files)) z.file(n, b);
    return z.generateAsync({ type: 'arraybuffer' });
  };
  window.themeXml = (colors = {}, major = 'Calibri Light', minor = 'Calibri') => {
    const c = { dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72', ...colors };
    return '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="T">' + Object.entries(c).map(([k, v]) => '<a:' + k + '><a:srgbClr val=\\'' + v + '\\'/></a:' + k + '>').join('') + '</a:clrScheme><a:fontScheme name="T"><a:majorFont><a:latin typeface="' + major + '"/></a:majorFont><a:minorFont><a:latin typeface="' + minor + '"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>';
  };
  window.XF = (rot = '') => '<a:xfrm' + rot + '><a:off x="0" y="0"/><a:ext cx="3048000" cy="1714500"/></a:xfrm>';
  window.SP = (spPr, body = '', nvPr = '', style = '') => '<p:sp><p:nvSpPr><p:cNvPr id="2" name="S"/><p:cNvSpPr/><p:nvPr>' + nvPr + '</p:nvPr></p:nvSpPr><p:spPr>' + spPr + '</p:spPr>' + style + (body ? '<p:txBody><a:bodyPr/>' + body + '</p:txBody>' : '') + '</p:sp>';
  window.PIC = (rid, extra = '') => '<p:pic><p:nvPicPr><p:cNvPr id="3" name="Logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="' + rid + '"/>' + extra + '</p:blipFill><p:spPr>' + XF() + '</p:spPr></p:pic>';
  window.fontsOf = html => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('span')].map(s => s.style.fontFamily.replace(/"/g, ''));
  0`;
const hexNear = (got, want) => typeof got === 'string' && /^#[0-9a-f]{6}$/.test(got) && [1, 3, 5].every(i => Math.abs(parseInt(got.substr(i, 2), 16) - parseInt(want.substr(i, 2), 16)) <= 2);

const themeChecks = async () => {
  await ev(DECK);
  await check('scheme colours', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ theme: themeXml(), slides: [{ tree:
        SP(XF() + '<a:prstGeom prst="rect"/><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="75000"/></a:schemeClr></a:solidFill>') +
        SP(XF(), '<a:p><a:r><a:rPr><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:rPr><a:t>Ink</a:t></a:r></a:p>') }] }), 'x');
      const els = d.slides[0].els; return [els[0].type, els[0].fill, els[1].html];
    })()`);
    eq('scheme colours: accent1 lumMod 75% fill', [r[0], hexNear(r[1], '#2f5597')], ['shape', true]);
    eq('scheme colours: tx1 run is #000000', /color:\s*#000000/.test(r[2]), true);
  });
  await check('dark theme deck readable', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ theme: themeXml({ dk1: '1F1F1F' }),
        master: { bg: '<p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef>', clrMap: 'bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"' },
        slides: [{ tree: SP('', '<a:p><a:r><a:t>Readable</a:t></a:r></a:p>', '<p:ph type="title"/>') }] }), 'x');
      deck = d; current = 0; changed();
      const t = d.slides[0].els.find(e => /Readable/.test(e.html));
      return [d.slides[0].bg, t?.fg, getComputedStyle(editor.querySelector('.role-title .txt')).color];
    })()`);
    eq('dark theme deck readable: bg, fg, rendered colour', r, ['#1f1f1f', '#ffffff', 'rgb(255, 255, 255)']);
  });
  await check('fonts', async () => {
    const r = await ev(`(async () => {
      const run = (f, t) => '<a:r><a:rPr><a:latin typeface="' + f + '"/></a:rPr><a:t>' + t + '</a:t></a:r>';
      const d = await openPptx(await mkDeck({ theme: themeXml({}, 'Georgia'), slides: [{ tree: SP(XF(), '<a:p>' + run('+mj-lt', 'A') + run('Garamond', 'B') + run('Courier New', 'C') + run('Helvetica', 'D') + run('Verdana', 'E') + '</a:p>') }] }), 'x');
      return fontsOf(d.slides[0].els[0].html);
    })()`);
    eq('fonts: +mj-lt, Garamond, Courier New, Helvetica, Verdana', r, ['Georgia', 'Georgia', 'Consolas', 'Calibri', 'Verdana']);
  });
  await check('outline and rotation', async () => {
    const r = await ev(`(async () => {
      const ln = '<a:ln w="38100"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln>';
      const d = await openPptx(await mkDeck({ slides: [{ tree: SP(XF(' rot="5400000"') + '<a:prstGeom prst="ellipse"/><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill>' + ln) + SP(XF() + '<a:prstGeom prst="ellipse"/>' + ln) }] }), 'x');
      const [a, b] = d.slides[0].els; return [a.line, a.lineW, a.rot, a.fill, b.line, b.fill ?? null];
    })()`);
    eq('outline and rotation: line, width, rot, fill; outline colour not taken as fill', r, ['#ff0000', 3, 90, '#00ff00', '#ff0000', 'transparent']);
  });
  await check('backgrounds', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ media: { 'bg.png': PNG('#123456') },
        master: { bg: '<p:bgPr><a:solidFill><a:srgbClr val="000000"/></a:solidFill></p:bgPr>' },
        layouts: [{ bg: '<p:bgPr><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></p:bgPr>' }, {}],
        slides: [{ bg: '<p:bgPr><a:blipFill><a:blip r:embed="rB"/></a:blipFill></p:bgPr>', rels: [['rB', 'image', '../media/bg.png']] }, {},
          { bg: '<p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="50000"><a:srgbClr val="FFFFFF"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill></p:bgPr>' }, { layout: 1 }] }), 'x');
      const g = d.slides[2].bg; return [/^data:image\\/png;base64,/.test(d.slides[0].bgImg), d.slides[1].bg, /^linear-gradient\\(.*#ff0000.*#0000ff\\)$/.test(g), GRADIENT.test(g), deckFromJson(JSON.stringify(d)).slides[2].bg === g, d.slides[3].bg];
    })()`);
    eq('backgrounds: slide picture, layout solid, gradient (shape, passes the check, kept by .show.json), master solid', r, [true, '#00ff00', true, true, true, '#000000']);
  });
  await check('master pictures', async () => {
    const r = await ev(`(async () => {
      const logo = PNG('#ff0000'), band = PNG('#0000ff');
      const d = await openPptx(await mkDeck({ media: { 'logo.png': logo, 'band.png': band },
        master: { tree: PIC('rP'), rels: [['rP', 'image', '../media/logo.png']] },
        layouts: [{ tree: PIC('rQ'), rels: [['rQ', 'image', '../media/band.png']] }, { attrs: ' showMasterSp="0"' }],
        slides: [{ tree: TXT }, { tree: TXT, attrs: ' showMasterSp="0"' }, { tree: TXT, layout: 1 }] }), 'x');
      const kinds = s => s.els.map(e => e.type), src = (s, i) => s.els[i].src;
      const L = await (async () => { const b = new Blob([logo]); return new Promise(res => { const f = new FileReader(); f.onload = () => res(f.result.split(',')[1]); f.readAsDataURL(b); }); })();
      return [kinds(d.slides[0]), src(d.slides[0], 0).endsWith(L), kinds(d.slides[1]), kinds(d.slides[2])];
    })()`);
    eq('master pictures: master, layout, content; slide and layout showMasterSp="0"', r, [['image', 'image', 'text'], true, ['text'], ['text']]);
  });
  await check('cropping and custom shapes named once', async () => {
    const r = await ev(`(async () => {
      const cust = SP(XF() + '<a:custGeom><a:pathLst/></a:custGeom><a:solidFill><a:srgbClr val="336699"/></a:solidFill>', '<a:p><a:r><a:t>Free</a:t></a:r></a:p>');
      const crop = PIC('rP', '<a:srcRect l="10000"/>');
      const d = await openPptx(await mkDeck({ media: { 'p.png': PNG('#00ff00') }, slides: [1, 2].map(() => ({ tree: cust + crop, rels: [['rP', 'image', '../media/p.png']] })) }), 'x');
      return [d.skipped.filter(x => /crop/i.test(x)).length, d.skipped.filter(x => /custom/i.test(x)).length, d.slides[0].els.map(e => e.type + ':' + (e.shape || ''))];
    })()`);
    eq('cropping and custom shapes named once: one line each, shape as rectangle, picture kept', r, [1, 1, ['shape:rect', 'image:']]);
  });
  await check('theme injection', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ theme: themeXml({ accent1: 'red" onmouseover="x' }), slides: [{ tree:
        SP(XF() + '<a:prstGeom prst="rect"/><a:solidFill><a:schemeClr val="accent1"/></a:solidFill>', '<a:p><a:r><a:rPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:rPr><a:t>Evil</a:t></a:r></a:p>') }] }), 'x');
      deck = d; current = 0; changed();
      return [/onmouseover/.test(document.body.innerHTML), /^#[0-9a-f]{6}$/.test(d.slides[0].els[0].fill)];
    })()`);
    eq('theme injection: not in rendered HTML, fill still a hex colour', r, [false, true]);
  });
  await check('outline-only shapes', async () => {
    const r = await ev(`(async () => {
      const ln = '<a:ln><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln>';
      const d = await openPptx(await mkDeck({ slides: [{ tree: SP(XF() + '<a:prstGeom prst="rect"/><a:noFill/>' + ln) + SP(XF() + '<a:prstGeom prst="rect"/>' + ln) }] }), 'x');
      deck = d; current = 0; changed();
      return [...d.slides[0].els.map(e => [e.type, e.fill ?? null, e.line]), [...editor.querySelectorAll('.el-shape svg g')].map(g => g.getAttribute('fill'))];
    })()`);
    eq('outline-only rect: transparent fill, green line', r[0], ['shape', 'transparent', '#00ff00']);
    eq('no fill, line only: a transparent shape, rendered without the accent fill', [r[1], r[2]], [['shape', 'transparent', '#00ff00'], ['transparent', 'transparent']]);
    const t = await ev(`(async () => (await openPptx(await mkDeck({ slides: [{ tree: SP(XF() + '<a:prstGeom prst="rect"/><a:noFill/>', '<a:p><a:r><a:t>Box</a:t></a:r></a:p>') + SP(XF() + '<a:prstGeom prst="rect"/><a:noFill/><a:ln><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln>', '<a:p><a:r><a:t>Framed</a:t></a:r></a:p>') }] }), 'x')).slides[0].els.map(e => [e.type, e.line ?? null, e.fill ?? null]))()`);
    eq('text boxes with no fill stay text, outline kept, no stored fill', t, [['text', null, null], ['text', '#00ff00', null]]);
  });
  await check('p:style colours', async () => {
    const r = await ev(`(async () => {
      const style = idx => '<p:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef><a:fillRef idx="' + idx + '"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>';
      const d = await openPptx(await mkDeck({ theme: themeXml(), slides: [{ tree: SP(XF() + '<a:prstGeom prst="ellipse"/>', '<a:p><a:r><a:t>Go</a:t></a:r></a:p>', '', style(1)) + SP(XF() + '<a:prstGeom prst="ellipse"/>', '', '', style(0)) }] }), 'x');
      const [a, b] = d.slides[0].els; return [a.fill, a.line, a.fg, b.fill];
    })()`);
    eq('p:style colours: fill accent1, line accent1 shade 50%, text lt1; fillRef idx 0 is transparent', [r[0], hexNear(r[1], '#223962'), r[2], r[3]], ['#4472c4', true, '#ffffff', 'transparent']);
  });
  await check('font families by prefix', async () => {
    const r = await ev(`(async () => {
      const run = f => '<a:r><a:rPr><a:latin typeface="' + f + '"/></a:rPr><a:t>x</a:t></a:r>';
      const d = await openPptx(await mkDeck({ slides: [{ tree: SP(XF(), '<a:p>' + run('Arial Narrow') + run('Segoe UI Light') + run('Franklin Gothic Book') + run('Arial Black') + '</a:p>') }] }), 'x');
      return fontsOf(d.slides[0].els[0].html);
    })()`);
    eq('font families by prefix: Arial Narrow, Segoe UI Light, Franklin Gothic Book, Arial Black', r, ['Arial', 'Segoe UI', 'Calibri', 'Arial Black']);
  });
  await check('outline width capped', async () => {
    const r = await ev(`(async () => (await openPptx(await mkDeck({ slides: [{ tree: SP(XF() + '<a:prstGeom prst="ellipse"/><a:ln w="635000"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln>') }] }), 'x')).slides[0].els[0].lineW)()`);
    eq('outline width capped: 50 pt gives 20', r, 20);
  });
  await check('broken relationships', async () => {
    const r = await ev(`(async () => {
      const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      const d = await openPptx(await mkDeck({ slides: [{ tree: TXT, rels: ['<Relationship Id="rX"/>', '<Relationship Id="rY" Target="../media/none.png"/>', '<Relationship Id="rZ" Type="' + R + '/image"/>'] }] }), 'x');
      return d.slides[0].els.map(e => e.type);
    })()`);
    eq('broken relationships: no Target or Type is skipped, slide opens', r, ['text']);
  });
  await check('gradient and pattern shape fill', async () => {
    const r = await ev(`(async () => {
      const g = '<a:gradFill><a:gsLst><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs><a:gs pos="0"><a:schemeClr val="accent1"/></a:gs></a:gsLst></a:gradFill>';
      const pt = '<a:pattFill prst="pct50"><a:fgClr><a:srgbClr val="00FF00"/></a:fgClr><a:bgClr><a:srgbClr val="FFFFFF"/></a:bgClr></a:pattFill>';
      const d = await openPptx(await mkDeck({ theme: themeXml(), slides: [{ tree: SP(XF() + '<a:prstGeom prst="ellipse"/>' + g) + SP(XF() + '<a:prstGeom prst="ellipse"/>' + pt) }] }), 'x');
      return d.slides[0].els.map(e => e.fill);
    })()`);
    eq('gradient and pattern shape fill: first stop, pattern foreground', r, ['#4472c4', '#00ff00']);
  });
  await check('transparent saves as no fill', async () => {
    const r = await ev(`(async () => {
      deck = blankDeck(); deck.slides[0].els = [{ id: 'a', type: 'shape', shape: 'rect', x: 5, y: 5, w: 30, h: 20, fill: 'transparent', line: '#00ff00', html: '' }, { id: 'b', type: 'text', x: 5, y: 40, w: 60, h: 20, html: '<p>Clear</p>' }];
      current = 0; changed(); selId = 'b'; setProp('fill', 'transparent'); const textFill = findEl('b').fill;
      const x = await (await unzip(await pptxBytes())).file('ppt/slides/slide1.xml').async('string');
      const d = await openPptx(await pptxBytes(), 'x'), sh = d.slides[0].els.find(e => e.type === 'shape');
      return [textFill, /<a:solidFill>\\s*<a:srgbClr val="(000000|B7472A)"/i.test(x), /<a:noFill\\/>\\s*<a:ln[^>]*>\\s*<a:solidFill>\\s*<a:srgbClr val="00FF00"/i.test(x), sh?.fill];
    })()`);
    eq('transparent saves as no fill: no black/accent fill, shape spPr noFill, reopens transparent', r, ['transparent', false, true, 'transparent']);
  });
  await check('50-slide open time', async () => {
    const r = await ev(`(async () => {
      const run = '<a:p><a:r><a:rPr><a:solidFill><a:schemeClr val="accent2"><a:lumMod val="50000"/></a:schemeClr></a:solidFill></a:rPr><a:t>Point</a:t></a:r></a:p>';
      const buf = await mkDeck({ theme: themeXml(), media: { 'logo.png': PNG('#ff0000') }, master: { tree: PIC('rP'), rels: [['rP', 'image', '../media/logo.png']], bg: '<p:bgRef idx="1001"><a:schemeClr val="bg2"/></p:bgRef>' },
        slides: Array.from({ length: 50 }, () => ({ tree: SP(XF(), run + run) + SP(XF() + '<a:prstGeom prst="ellipse"/><a:solidFill><a:schemeClr val="accent1"/></a:solidFill>') })) });
      const t0 = performance.now(), d = await openPptx(buf, 'big'), ms = performance.now() - t0;
      deck = d; current = 0; undoStack.length = 0; redoStack.length = 0; changed(); await new Promise(res => setTimeout(res, 900));
      return [ms, d.slides.length, d.slides.every(s => s.els[0].type === 'image'), (localStorage.getItem(KEY) || '').length];
    })()`);
    console.log(`     50-slide open: ${Math.round(r[0])} ms, autosave desk.show length ${r[3]} chars`);
    eq('50-slide open time: under 5000 ms, 50 slides, logo first on each', [r[0] < 5000, r[1], r[2]], [true, 50, true]);
  });
};

// Groups, tables, SmartArt drawings and connectors. 1 in = 914400 EMU; the slide is 13.333 x 7.5 in.
const TREE = `
  window.IN = 914400;
  window.BOX = (x, y, cx, cy, xa = '') => '<a:xfrm' + xa + '><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>';
  window.GRP = (inner, x = 0, y = 0, cx = IN, cy = IN, chx = cx, chy = cy, xa = '') => '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm' + xa + '><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + cx + '" cy="' + cy + '"/><a:chOff x="0" y="0"/><a:chExt cx="' + chx + '" cy="' + chy + '"/></a:xfrm></p:grpSpPr>' + inner + '</p:grpSp>';
  window.TX = (t, x = 0, y = 0, xa = '') => SP(BOX(x, y, IN, IN, xa), '<a:p><a:r><a:t>' + t + '</a:t></a:r></a:p>');
  window.FRAME = (x, y, cx, cy, data) => '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="F"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + cx + '" cy="' + cy + '"/></p:xfrm><a:graphic><a:graphicData>' + data + '</a:graphicData></a:graphic></p:graphicFrame>';
  window.CHART = '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:tx><c:v>Bars</c:v></c:tx><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>5</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>';
  window.DGMF = (dm, x = IN) => FRAME(x, IN, 6 * IN, 3 * IN, '<dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="' + dm + '" r:lo="rL2" r:qs="rQ" r:cs="rC"/>');
  window.DGM = DGMF('rD');
  window.DATA = relId => '<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" relId="' + relId + '" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext></dgm:extLst></dgm:dataModel>';
  window.DSPOF = (inner, texts = []) => '<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dsp:spTree>' + texts.map(t => '<dsp:sp><dsp:spPr>' + BOX(0, 0, IN, IN) + '<a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="336699"/></a:solidFill></dsp:spPr><dsp:txBody><a:p><a:r><a:t>' + t + '</a:t></a:r></a:p></dsp:txBody></dsp:sp>').join('') + inner + '</dsp:spTree></dsp:drawing>';
  window.DREL = (id, target, ext) => '<Relationship Id="' + id + '" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="' + target + '"' + (ext ? ' TargetMode="External"' : '') + '/>';
  window.texts = d => d.slides[0].els.map(e => e.html.replace(/<[^>]+>/g, ''));
  window.DSP = '<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>' +
    ['A', 'B', 'C'].map((t, i) => '<dsp:sp modelId="{' + i + '}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>' + BOX(i * 2 * IN, IN, IN, IN) + '<a:prstGeom prst="roundRect"/><a:solidFill><a:schemeClr val="accent' + (i + 1) + '"/></a:solidFill></dsp:spPr><dsp:txBody><a:bodyPr/><a:p><a:r><a:t>' + t + '</a:t></a:r></a:p></dsp:txBody></dsp:sp>').join('') + '</dsp:spTree></dsp:drawing>';
  window.DRAWREL = '<Relationship Id="rW" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing1.xml"/>';
  window.pct = e => [e.x, e.y, e.w, e.h].map(v => Math.round(v * 100) / 100);
  window.CELL = (t, attrs = '', pr = '', rpr = '') => '<a:tc ' + attrs + '><a:txBody><a:bodyPr/><a:p>' + (t ? '<a:r>' + rpr + '<a:t>' + t + '</a:t></a:r>' : '') + '</a:p></a:txBody><a:tcPr>' + pr + '</a:tcPr></a:tc>';
  window.TBL = (c00, c11, c12 = '') => FRAME(IN, IN, 6 * IN, 2 * IN, '<a:tbl><a:tblGrid><a:gridCol w="' + 2 * IN + '"/><a:gridCol w="' + IN + '"/><a:gridCol w="' + IN + '"/></a:tblGrid>' +
    '<a:tr h="1">' + CELL('Head', c00, '', '<a:rPr b="1"/>') + CELL('', 'hMerge="1"') + CELL('X') + '</a:tr><a:tr h="1">' + CELL('a') + CELL('b', '', c11) + CELL('c', c12) + '</a:tr></a:tbl>');
  0`;

const treeChecks = async () => {
  await ev(DECK); await ev(TREE);
  await check('group placement', async () => {
    const r = await ev(`(async () => { const d = await openPptx(await mkDeck({ slides: [{ tree: GRP(TX('In', 2 * IN, 2 * IN).replace(BOX(2 * IN, 2 * IN, IN, IN), BOX(2 * IN, 2 * IN, 2 * IN, 2 * IN)), IN, IN, 4 * IN, 4 * IN, 8 * IN, 8 * IN) }] }), 'x'); return d.slides[0].els.map(pct); })()`);
    eq('group placement: child at slide (2in, 2in), size 1in, in percent', r, [[15, 26.67, 7.5, 13.33]]);
  });
  await check('nested group chart', async () => {
    const r = await ev(`(async () => {
      const frame = FRAME(0, 0, IN, IN, '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rC"/>');
      const d = await openPptx(await mkDeck({ files: { 'ppt/charts/chart1.xml': CHART }, slides: [{ tree: GRP(GRP(frame)), rels: [['rC', 'chart', '../charts/chart1.xml']] }] }), 'x');
      return [d.slides[0].els.map(e => e.type), d.skipped.filter(x => /chart/i.test(x))];
    })()`);
    eq('nested group chart: opens as a chart, not in the message', r, [['chart'], []]);
  });
  await check('group rotation and flip', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ slides: [{ tree: GRP(TX('A') + TX('B', 0, 0, ' rot="600000"') + TX('C', 0, 0, ' flipH="1"'), 0, 0, IN, IN, IN, IN, ' rot="1800000"') + TX('D', 0, 0, ' flipV="1"') }] }), 'x');
      return [d.slides[0].els.map(e => e.rot || 0), d.skipped.filter(x => /flip/i.test(x)).length];
    })()`);
    eq('group rotation and flip: +30 on children, one flip line', r, [[30, 40, 30, 0], 1]);
  });
  await check('deep groups capped', async () => {
    const r = await ev(`(async () => {
      let t = TX('Bottom'); for (let i = 0; i < 25; i++) t = GRP(t);
      const buf = await mkDeck({ slides: [{ tree: TX('Top') + t }] }), t0 = performance.now(), d = await openPptx(buf, 'x');
      return [performance.now() - t0 < 3000, d.slides[0].els.map(e => e.html.replace(/<[^>]+>/g, '')), d.skipped.filter(x => /^1 shape nested more than 20/.test(x)).length];
    })()`);
    eq('deep groups capped: fast, the shape past depth 20 counted in one line', r, [true, ['Top'], 1]);
    const n = await ev(`(async () => { let t = TX('Deep') + TX('Deeper'); for (let i = 0; i < 22; i++) t = GRP(t); const d = await openPptx(await mkDeck({ slides: [{ tree: t }, { tree: t }] }), 'x'); return d.skipped.filter(x => /deep/i.test(x)); })()`);
    eq('deep groups capped: one line for the file, with a count', [n.length, /\b4 shapes\b/.test(n[0] || '')], [1, true]);
  });
  await check('table', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ theme: themeXml(), slides: [{ tree: TBL('gridSpan="2"', '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>') }] }), 'x');
      const e = d.slides[0].els[0], t = new DOMParser().parseFromString(e.html, 'text/html'), td = [...t.querySelectorAll('tr')].map(r => [...r.cells]);
      return [e.type, t.querySelectorAll('table tr').length, td[0][0].getAttribute('colspan'), td[0].length, td[1][1].getAttribute('style'), /font-weight:\\s*bold/.test(td[0][0].innerHTML), [...t.querySelectorAll('col')].map(c => c.style.width)];
    })()`);
    eq('table: text element, 2 rows, colspan 2 (merged cell dropped), accent1 cell, bold kept, column widths', r, ['text', 2, '2', 2, 'background:#4472c4', true, ['50%', '25%', '25%']]);
  });
  await check('hostile table', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ slides: [{ tree: TBL('gridSpan="9999"', '<a:solidFill><a:srgbClr val="red;x:expression(1)"/></a:solidFill>', 'rowSpan="-3"') }] }), 'x');
      const h = d.slides[0].els[0].html, t = new DOMParser().parseFromString(h, 'text/html');
      return [t.querySelector('td').getAttribute('colspan'), t.querySelectorAll('[rowspan]').length, /expression|red;/.test(h)];
    })()`);
    eq('hostile table: colspan capped at 50, bad rowspan dropped, bad colour gone', r, ['50', 0, false]);
  });
  await check('smartart drawing', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ theme: themeXml(), files: { 'ppt/diagrams/drawing1.xml': DSP }, slides: [{ tree: DGM, rels: [DRAWREL] }] }), 'x');
      return d.slides[0].els.map(e => [e.type, e.shape, e.html.replace(/<[^>]+>/g, ''), e.fill, ...pct(e)]);
    })()`);
    const at = i => [Math.round((1 + 2 * i) / (12192000 / 914400) * 10000) / 100, Math.round(2 / 7.5 * 10000) / 100, 7.5, 13.33];
    eq('smartart drawing: 3 shapes, texts, accent fills, inside the frame', r, [['shape', 'rounded', 'A', '#4472c4', ...at(0)], ['shape', 'rounded', 'B', '#ed7d31', ...at(1)], ['shape', 'rounded', 'C', '#a5a5a5', ...at(2)]]);
  });
  await check('smartart without drawing', async () => {
    const r = await ev(`(async () => { const d = await openPptx(await mkDeck({ slides: [{ tree: DGM + TX('Rest') }] }), 'x'); return [d.slides[0].els.map(e => e.html.replace(/<[^>]+>/g, '')), d.skipped.filter(x => /diagram/i.test(x)).length]; })()`);
    eq('smartart without drawing: one diagram line, rest opens', r, [['Rest'], 1]);
  });
  await check('table style named', async () => {
    const r = await ev(`(async () => {
      const styled = TBL('', '').replace('<a:tbl>', '<a:tbl><a:tblPr firstRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>');
      const d = await openPptx(await mkDeck({ slides: [{ tree: styled }, { tree: styled }] }), 'x');
      return [d.slides.map(s => s.els[0].type), d.skipped.filter(x => /table style/i.test(x)).length];
    })()`);
    eq('table style named: tables open, one line per file', r, [['text', 'text'], 1]);
  });
  await check('group and picture fills', async () => {
    const r = await ev(`(async () => {
      const kid = (f, x) => SP(BOX(x, 0, IN, IN) + '<a:prstGeom prst="ellipse"/>' + f);
      const g = GRP(kid('<a:grpFill/>', 0) + kid('<a:blipFill><a:blip r:embed="rX"/></a:blipFill>', IN)).replace('</a:xfrm></p:grpSpPr>', '</a:xfrm><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></p:grpSpPr>');
      const d = await openPptx(await mkDeck({ slides: [{ tree: g + GRP(kid('<a:grpFill/>', 0)) }] }), 'x');
      return d.slides[0].els.map(e => e.fill);
    })()`);
    eq('group and picture fills: grpFill takes the group fill, picture fill and no group fill are transparent', r, ['#00ff00', 'transparent', 'transparent']);
  });
  await check('smartart matched by data part', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ files: { 'ppt/diagrams/data1.xml': DATA('rW2'), 'ppt/diagrams/data2.xml': DATA('rW1'), 'ppt/diagrams/drawing1.xml': DSPOF('', ['A', 'B']), 'ppt/diagrams/drawing2.xml': DSPOF('', ['X']) },
        slides: [{ tree: DGMF('rD1') + DGMF('rD2', 7 * IN), rels: [['rD1', 'diagramData', '../diagrams/data1.xml'], ['rD2', 'diagramData', '../diagrams/data2.xml'], DREL('rW1', '../diagrams/drawing1.xml'), DREL('rW2', '../diagrams/drawing2.xml')] }] }), 'x');
      return [texts(d), d.skipped];
    })()`);
    eq('smartart matched by data part: each frame gets its own drawing', r, [['X', 'A', 'B'], []]);
  });
  await check('smartart external drawing', async () => {
    const r = await ev(`(async () => { const d = await openPptx(await mkDeck({ slides: [{ tree: DGM + TX('Rest'), rels: [DREL('rW', 'http://example.invalid/d.xml', true)] }] }), 'x'); return [texts(d), d.skipped.filter(x => /diagram/i.test(x)).length]; })()`);
    eq('smartart external drawing: not followed, named once, rest opens', r, [['Rest'], 1]);
  });
  await check('connector lines', async () => {
    const r = await ev(`(async () => {
      const cxn = xa => '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="8" name="L"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>' + BOX(IN, IN, 3 * IN, 3 * IN, xa) + '<a:prstGeom prst="straightConnector1"/><a:ln w="25400"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></p:spPr></p:cxnSp>';
      const d = await openPptx(await mkDeck({ slides: [{ tree: cxn('') + cxn(' flipV="1"') }] }), 'x');
      return [d.slides[0].els.map(e => [e.type, e.shape, e.line, e.lineW, e.rot]), Math.round(d.slides[0].els[0].w * 12192000 / 100 / 914400 * 100) / 100, d.skipped];
    })()`);
    eq('connector lines: line shapes, colour, width, diagonal angle, length, no message', r, [[['shape', 'line', '#ff0000', 2, 45], ['shape', 'line', '#ff0000', 2, -45]], 4.24, []]);
  });
  await check('self-referencing diagram drawing', async () => {
    const r = await ev(`(async () => {
      const loop = DSPOF('<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="F"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></p:xfrm><a:graphic><a:graphicData><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rD"/></a:graphicData></a:graphic></p:graphicFrame>', ['A']);
      const buf = await mkDeck({ files: { 'ppt/diagrams/data1.xml': DATA('rW'), 'ppt/diagrams/drawing1.xml': loop }, slides: [{ tree: DGM + TX('Rest'), rels: [['rD', 'diagramData', '../diagrams/data1.xml'], DREL('rW', '../diagrams/drawing1.xml')] }] });
      const t0 = performance.now(), d = await openPptx(buf, 'x');
      return [performance.now() - t0 < 3000, texts(d), d.skipped.filter(x => /diagram/i.test(x)).length];
    })()`);
    eq('self-referencing diagram drawing: fast, drawing and rest open, named once', r, [true, ['A', 'Rest'], 1]);
  });
};

// Final-review fixes: gradient save, repeated inherited pictures, SmartArt rel scans, tables saved as text.
// evT: like ev, but gives up when the page stops answering (a crashed or frozen renderer).
const evT = async (expr, ms) => { const m = await Promise.race([cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }), sleep(ms).then(() => null)]); if (!m) throw new Error(`page did not answer in ${ms} ms`); if (m.error) throw new Error(m.error.message); if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text); return m.result.result.value; };
const FIX = `
  // A w x h picture as bytes: noise (so the file stays big) or a gradient; alpha < 255 when see-through.
  window.IMGB = (w, h, mime, { noise = false, alpha = 255 } = {}) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d');
    if (noise) { const id = g.createImageData(w, h); for (let i = 0; i < id.data.length; i++) id.data[i] = i % 4 === 3 ? alpha : Math.random() * 255; g.putImageData(id, 0, 0); }
    else { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, 'rgba(200,30,30,' + alpha / 255 + ')'); gr.addColorStop(1, 'rgba(30,30,200,' + alpha / 255 + ')'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }
    return Uint8Array.from(atob(c.toDataURL(mime, 0.9).split(',')[1]), ch => ch.charCodeAt(0)); };
  window.b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
  window.dims = async u => { const i = await loadImg(u); return [i.naturalWidth, i.naturalHeight]; };
  window.BLIPBG = rid => '<p:bgPr><a:blipFill><a:blip r:embed="' + rid + '"/></a:blipFill></p:bgPr>';
  window.bgXml = async () => ((await (await unzip(await pptxBytes())).file('ppt/slides/slide1.xml').async('string')).match(/<p:bg>.*?<\\/p:bg>/) || [''])[0];
  0`;
const fixChecks = async () => {
  await ev(FIX);
  await check('gradient background saves its first colour', async () => {
    const r = await ev(`(async () => {
      const d = await openPptx(await mkDeck({ slides: [{ bg: '<p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="4472C4"/></a:gs><a:gs pos="100000"><a:srgbClr val="ED7D31"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill></p:bgPr>' }] }), 'x');
      deck = d; current = 0; changed(); const a = await bgXml();
      deck = blankDeck(); S().bg = 'linear-gradient(135deg,#1e3c72,#2a5298)'; changed(); const b = await bgXml();
      deck = blankDeck(); S().els = [{ id: 'r', type: 'text', x: 5, y: 5, w: 60, h: 20, html: '<p><span style="color:#ff0000">Red</span></p>' }]; changed();
      const run = /<a:solidFill><a:srgbClr val="FF0000"/.test(await (await unzip(await pptxBytes())).file('ppt/slides/slide1.xml').async('string'));
      return [a.match(/srgbClr val="(\\w+)"/)?.[1], b.match(/srgbClr val="(\\w+)"/)?.[1], run, hex6('linear-gradient(90deg,#4472c4,#ed7d31)') ?? null, hex6('rgb(1, 2, 255)'), hex6('#abc')];
    })()`);
    eq('gradient background saves its first colour: opened gradient, menu gradient, run colour kept, hex6 refuses gradients, reads rgb() and #rgb', r, ['4472C4', '1E3C72', true, null, '0102FF', 'AABBCC']);
  });
  await check('big master background edits stay fast', async () => {
    await evT(`(async () => {
      const bg = IMGB(1600, 1200, 'image/jpeg', { noise: true }); window.bigB64 = b64(bg);
      const buf = await mkDeck({ size: [9144000, 6858000], media: { 'bg.jpeg': bg }, master: { bg: BLIPBG('rB'), rels: [['rB', 'image', '../media/bg.jpeg']] }, slides: Array.from({ length: 50 }, (_, i) => ({ tree: TX('S' + i) })) });
      deck = await openPptx(buf, 'big'); current = 0; selId = editingId = null; undoStack.length = 0; redoStack.length = 0; changed();
      window.bigBefore = JSON.stringify(deck); 0;
    })()`, 60000);
    const info = await ev(`[+(bigB64.length / 1e6).toFixed(2), deck.size, deck.slides.length, deck.slides[0].bgImg === 'data:image/jpeg;base64,' + bigB64]`);
    console.log(`     master background ${info[0]} MB of base64, deck ${info[1]}, ${info[2]} slides`);
    eq('big master background edits stay fast: 4:3, 50 slides, background under 1920 px kept as is', info.slice(1), ['4:3', 50, true]);
    const times = [];
    for (let i = 0; i < 20; i++) {
      const ms = await evT(`(async () => { const t = performance.now(); selId = S().els[0].id; setProp('x', S().els[0].x + 0.1); await new Promise(r => setTimeout(r, 0)); return performance.now() - t; })()`, 30000);
      times.push(Math.round(ms)); if (ms >= 300) break;
    }
    console.log(`     edit times (ms): ${times.join(' ')}`);
    eq('big master background edits stay fast: 20 edits, each under 300 ms', [times.length, times.every(t => t < 300)], [20, true]);
    const r = await evT(`(async () => { for (let i = 0; i < 20; i++) restore(undoStack, redoStack); const back = JSON.stringify(deck) === bigBefore; await new Promise(r => setTimeout(r, 900)); return [back, $('saved').textContent]; })()`, 60000);
    eq('big master background edits stay fast: undo of all 20 restores the deck; autosave too large says so', [r[0], /too large to autosave/i.test(r[1])], [true, true]);
    await ev(`delete window.bigBefore; delete window.bigB64; 0`); await reset();
  });
  await check('inherited background re-encoded', async () => {
    const r = await evT(`(async () => {
      const own = IMGB(2500, 500, 'image/png');
      const buf = await mkDeck({ media: { 'bg.jpeg': IMGB(3000, 2000, 'image/jpeg'), 'logo.png': IMGB(2400, 200, 'image/png', { alpha: 128 }), 'small.png': IMGB(300, 300, 'image/png', { alpha: 128 }), 'own.png': own },
        master: { bg: BLIPBG('rB'), tree: PIC('rP'), rels: [['rB', 'image', '../media/bg.jpeg'], ['rP', 'image', '../media/logo.png']] },
        layouts: [{ tree: PIC('rS'), rels: [['rS', 'image', '../media/small.png']] }],
        slides: [{ tree: TXT }, { bg: BLIPBG('rO'), tree: TXT, rels: [['rO', 'image', '../media/own.png']] }] });
      const d = await openPptx(buf, 'x'), [s1, s2] = d.slides, imgs = s1.els.filter(e => e.type === 'image');
      return [s1.bgImg.slice(0, 15), await dims(s1.bgImg), imgs.map(e => e.src.slice(0, 14)), await dims(imgs[0].src), await dims(imgs[1].src), s2.bgImg === 'data:image/png;base64,' + b64(own), s1.els.filter(e => e.type === 'image')[0].src === s2.els.filter(e => e.type === 'image')[0].src];
    })()`, 60000);
    eq('inherited background re-encoded: master bg JPEG at 1920, see-through logo PNG at 1920, small layout picture and slide own bg untouched, one copy shared', r,
      ['data:image/jpeg', [1920, 1280], ['data:image/png', 'data:image/png'], [1920, 160], [300, 300], true, true]);
  });
  await check('many rels to one drawing', async () => {
    const r = await evT(`(async () => {
      const N = 2000, rels = Array.from({ length: N }, (_, i) => DREL('d' + i, '../diagrams/drawing1.xml'));
      const buf = await mkDeck({ files: { 'ppt/diagrams/drawing1.xml': DSPOF(DGMF('none').repeat(N), ['A', 'B']) }, slides: [{ tree: DGMF('none'), rels }] });
      const t0 = performance.now(), d = await openPptx(buf, 'x');
      return [Math.round(performance.now() - t0), texts(d), d.skipped.filter(x => /diagram/i.test(x)).length];
    })()`, 120000);
    console.log(`     2000 rels to one drawing: ${r[0]} ms`);
    eq('many rels to one drawing: under 2000 ms, drawing opens once, one diagram line', [r[0] < 2000, r[1], r[2]], [true, ['A', 'B'], 1]);
  });
  await check('corrupt master picture', async () => {
    const r = await evT(`(async () => {
      const d = await openPptx(await mkDeck({ media: { 'logo.png': new TextEncoder().encode('not a picture at all') }, master: { tree: PIC('rP'), rels: [['rP', 'image', '../media/logo.png']] }, slides: [{ tree: TX('Still here') }] }), 'x');
      return texts(d).filter(Boolean);
    })()`, 30000);
    eq('corrupt master picture: deck opens with its text', r, ['Still here']);
  });
  await check('bad base64 background still renders', async () => {
    const r = await ev(`(() => {
      const o = JSON.parse(JSON.stringify(blankDeck())); o.slides[0].bgImg = 'data:image/png;base64,' + 'A'.repeat(100001);
      deck = deckFromJson(JSON.stringify(o)); current = 0; selId = editingId = null; undoStack.length = 0; redoStack.length = 0;
      try { changed(); } catch (e) { return 'threw: ' + e.message; }
      return [!!deck.slides[0].bgImg, document.querySelectorAll('#editor .slide').length, document.querySelectorAll('#thumbs .thumb').length];
    })()`);
    eq('bad base64 background still renders: kept, editor and thumbnail drawn', r, [true, 1, 1]);
    await reset();
  });
  await check('table saved as text named', async () => {
    const r = await ev(`(async () => {
      deck = blankDeck(); const t = id => ({ id, type: 'text', x: 5, y: 5, w: 60, h: 20, html: '<table><tr><td>A</td><td>B</td></tr></table>' }); S().els = [t('a'), t('b')]; current = 0; changed();
      const left = []; await pptxBytes(left); return left.filter(x => /table/i.test(x)).length;
    })()`);
    eq('table saved as text named: one line in the save message', r, 1);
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
  await themeChecks();
  await treeChecks();
  await fixChecks();
  await ev(`deck = blankDeck(); current = 0; undoStack.length = 0; redoStack.length = 0; changed(); 0`);
  console.log(fails ? `\n${fails} FAILED` : '\nall checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
