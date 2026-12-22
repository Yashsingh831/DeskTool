// Drives a running Desk window (--remote-debugging-port=9223) over CDP: Grid (chart drawing unchanged) or Show (charts, media).
// DESTRUCTIVE: replaces the open book/deck and wipes undo history. Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=show --remote-debugging-port=9223 --user-data-dir=<scratch dir>     (or --open=grid for the Grid check)
//   DESK_TEST=1 node tests/show-media-check.js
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

// What Grid drew for the two charts below, captured from the code before drawChart moved to common.js.
const GRID_EXPECTED = ["<svg viewBox=\"0 0 460 280\" xmlns=\"http://www.w3.org/2000/svg\" font-family=\"Segoe UI, sans-serif\" font-size=\"11\"><text x=\"230\" y=\"20\" text-anchor=\"middle\" font-size=\"14\" fill=\"#404040\">T &lt;1&gt;</text><line x1=\"50\" y1=\"246\" x2=\"350\" y2=\"246\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"250\" text-anchor=\"end\" fill=\"#595959\">0</text><line x1=\"50\" y1=\"193\" x2=\"350\" y2=\"193\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"197\" text-anchor=\"end\" fill=\"#595959\">10</text><line x1=\"50\" y1=\"140\" x2=\"350\" y2=\"140\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"144\" text-anchor=\"end\" fill=\"#595959\">20</text><line x1=\"50\" y1=\"87\" x2=\"350\" y2=\"87\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"91\" text-anchor=\"end\" fill=\"#595959\">30</text><line x1=\"50\" y1=\"34\" x2=\"350\" y2=\"34\" stroke=\"#e5e5e5\"></line><text x=\"44\" y=\"38\" text-anchor=\"end\" fill=\"#595959\">40</text><text x=\"100\" y=\"260\" text-anchor=\"middle\" fill=\"#595959\">Jan</text><text x=\"200\" y=\"260\" text-anchor=\"middle\" fill=\"#595959\">Feb</text><text x=\"300\" y=\"260\" text-anchor=\"middle\" fill=\"#595959\">Mar</text><rect x=\"65\" y=\"193\" width=\"35\" height=\"53\" fill=\"#4472c4\"><title>Sales · Jan: 10</title></rect><rect x=\"165\" y=\"140\" width=\"35\" height=\"106\" fill=\"#4472c4\"><title>Sales · Feb: 20</title></rect><rect x=\"265\" y=\"60.5\" width=\"35\" height=\"185.5\" fill=\"#4472c4\"><title>Sales · Mar: 35</title></rect><rect x=\"100\" y=\"238.05\" width=\"35\" height=\"7.949999999999989\" fill=\"#ed7d31\"><title>Costs · Jan: 1.5</title></rect><rect x=\"200\" y=\"232.75\" width=\"35\" height=\"13.25\" fill=\"#ed7d31\"><title>Costs · Feb: 2.5</title></rect><rect x=\"300\" y=\"227.45\" width=\"35\" height=\"18.55000000000001\" fill=\"#ed7d31\"><title>Costs · Mar: 3.5</title></rect><line x1=\"50\" y1=\"246\" x2=\"350\" y2=\"246\" stroke=\"#bfbfbf\"></line><rect x=\"360\" y=\"40\" width=\"10\" height=\"10\" fill=\"#4472c4\"></rect><text x=\"374\" y=\"49\" fill=\"#404040\">Sales</text><rect x=\"360\" y=\"58\" width=\"10\" height=\"10\" fill=\"#ed7d31\"></rect><text x=\"374\" y=\"67\" fill=\"#404040\">Costs</text></svg>","<svg viewBox=\"0 0 300 240\" xmlns=\"http://www.w3.org/2000/svg\" font-family=\"Segoe UI, sans-serif\" font-size=\"11\"><text x=\"150\" y=\"20\" text-anchor=\"middle\" font-size=\"14\" fill=\"#404040\">P</text><path d=\"M95,130 L95,46 A84,84 0 0 1 164.13064473506714,82.28256127458292 Z\" fill=\"#4472c4\" stroke=\"#fff\"></path><text x=\"120.37388519358977\" y=\"85.65410099933473\" text-anchor=\"middle\" fill=\"#fff\" font-weight=\"600\">15%</text><path d=\"M95,130 L164.13064473506714,82.28256127458292 A84,84 0 0 1 115.10251580015483,211.55911266378837 Z\" fill=\"#ed7d31\" stroke=\"#fff\"></path><text x=\"146.05188685062365\" y=\"153.36142683252245\" text-anchor=\"middle\" fill=\"#fff\" font-weight=\"600\">31%</text><path d=\"M95,130 L115.10251580015483,211.55911266378837 A84,84 0 1 1 94.99999999999999,46 Z\" fill=\"#a5a5a5\" stroke=\"#fff\"></path><text x=\"40.79809547424625\" y=\"140.58130274194065\" text-anchor=\"middle\" fill=\"#fff\" font-weight=\"600\">54%</text><rect x=\"200\" y=\"40\" width=\"10\" height=\"10\" fill=\"#4472c4\"></rect><text x=\"214\" y=\"49\" fill=\"#404040\">Jan</text><rect x=\"200\" y=\"58\" width=\"10\" height=\"10\" fill=\"#ed7d31\"></rect><text x=\"214\" y=\"67\" fill=\"#404040\">Feb</text><rect x=\"200\" y=\"76\" width=\"10\" height=\"10\" fill=\"#a5a5a5\"></rect><text x=\"214\" y=\"85\" fill=\"#404040\">Mar</text></svg>"];

const gridChecks = () => check('grid chart unchanged', async () => {
  const got = await ev(`(async () => {
    undoStack.length = 0; redoStack.length = 0; book = blankBook();
    const cells = { A1: 'Month', B1: 'Sales', C1: 'Costs', A2: 'Jan', B2: '10', C2: '1.5', A3: 'Feb', B3: '20', C3: '2.5', A4: 'Mar', B4: '35', C4: '3.5' };
    book.sheets = [{ ...blankSheet('S'), cells, charts: [{ type: 'col', range: 'A1:C4', x: 300, y: 30, w: 460, h: 280, title: 'T <1>' }, { type: 'pie', range: 'A1:B4', x: 300, y: 330, w: 300, h: 240, title: 'P' }] }];
    useSheet(0); changed(); renderCharts();
    return [...document.querySelectorAll('#charts .chart svg')].map(s => s.outerHTML);
  })()`);
  eq('grid chart unchanged: col and pie SVG byte-equal', got, GRID_EXPECTED);
});

// Opens the chart dialog by running `start` (an expression returning a promise), lets `edit` change it, presses OK.
const viaDialog = (start, edit = '') => ev(`(async () => {
  const p = ${start}; const d = openDlg(); if (!d) throw new Error('no chart dialog');
  ${edit}; d.querySelector('.primary').click(); return await p;
})()`);
// A closed dialog stays in the DOM until its close event fires: always take the open one.
const reset = () => ev(`deck = blankDeck(); current = 0; selId = editingId = null; undoStack.length = 0; redoStack.length = 0; changed(); 0`);

const showChecks = async () => {
  await ev(`window.openDlg = () => [...document.querySelectorAll('dialog.chart-dlg[open]')].pop(); 0`);
  await check('insert chart', async () => {
    await reset();
    const r = await ev(`(async () => {
      const p = insertChart('col'); openDlg().querySelector('.primary').click(); const e = await p;
      return { c: { type: e.chart.type, title: e.chart.title, cats: e.chart.cats, n: e.chart.series.length }, svg: !!document.querySelector('#editor .el-chart svg'), thumb: !!document.querySelector('#thumbs .el-chart svg') };
    })()`);
    eq('insert chart: data', r.c, { type: 'col', title: '', cats: ['Category 1', 'Category 2', 'Category 3', 'Category 4'], n: 3 });
    eq('insert chart: svg in the slide and thumbnail', [r.svg, r.thumb], [true, true]);
  });
  await check('cancel insert', async () => {
    await reset();
    const r = await ev(`(async () => { const p = insertChart('pie'); openDlg().querySelector('[data-c]').click(); return [await p, S().els.length, undoStack.length]; })()`);
    eq('cancel insert: nothing added', r, [null, 2, 0]);
  });
  await check('edit chart numbers', async () => {
    await reset();
    await viaDialog(`insertChart('col')`);
    const r = await ev(`(async () => {
      const e = S().els.find(x => x.type === 'chart'), p = editChart(e.id), d = openDlg();
      d.querySelectorAll('.cd-val[data-s="0"]').forEach((i, k) => (i.value = [1, 'x', 3, 4][k]));
      d.querySelector('.cd-title').value = 'Sales <b>'; d.querySelector('.cd-type').value = 'line'; d.querySelector('.primary').click(); await p;
      return [e.chart.series[0].vals, e.chart.title, e.chart.type];
    })()`);
    eq('edit chart numbers: non-number stored as 0', r, [[1, 0, 3, 4], 'Sales <b>', 'line']);
  });
  await check('dialog add and remove', async () => {
    await reset();
    const r = await viaDialog(`insertChart('col')`, `for (const a of ['row+', 'row+', 'ser+', 'ser-', 'ser-', 'row-']) d.querySelector('[data-a="' + a + '"]').click()`);
    eq('dialog add and remove: 5 rows, 2 series, equal lengths', [r.chart.cats.length, r.chart.series.length, r.chart.series.map(s => s.vals.length)], [5, 2, [5, 5]]);
  });
  await check('double-click edits', async () => {
    await reset();
    await viaDialog(`insertChart('col')`);
    const r = await ev(`(async () => {
      const d = editor.querySelector('.el-chart'); d.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const dlg = openDlg(); const open = !!dlg; dlg?.querySelector('[data-c]').click(); return open;
    })()`);
    eq('double-click edits: dialog opens', r, true);
  });
  await check('chart undo', async () => {
    await reset();
    await viaDialog(`insertChart('col')`);
    const r = await ev(`(async () => { const before = S().els.some(e => e.type === 'chart'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); return [before, S().els.some(e => e.type === 'chart')]; })()`);
    eq('chart undo: Ctrl+Z removes the chart', r, [true, false]);
  });
  await check('chart copy and duplicate', async () => {
    await reset();
    await viaDialog(`insertChart('pie')`);
    const r = await ev(`(() => { copyEl(); pasteEl(); dupSlide(); return deck.slides.map(s => s.els.filter(e => e.type === 'chart').length); })()`);
    eq('chart copy and duplicate: 2 charts, then 2 on the copied slide', r, [2, 2]);
  });
  await check('chart in show and PDF markup', async () => {
    await reset();
    await viaDialog(`insertChart('doughnut')`);
    const r = await ev(`(() => { fillPrint(); return [slideHTML(S(), 'show').includes('<svg viewBox'), $('printAll').querySelector('.el-chart svg') != null]; })()`);
    eq('chart in show and PDF markup', r, [true, true]);
  });
  await check('chart in .show.json', async () => {
    await reset();
    await viaDialog(`insertChart('area')`, `d.querySelector('.cd-title').value = 'Q1'`);
    const r = await ev(`(() => {
      const back = deckFromJson(JSON.stringify(deck)), bad = JSON.parse(JSON.stringify(deck)); const was = S().els.find(e => e.type === 'chart');
      bad.slides[0].els.find(e => e.type === 'chart').chart.type = 'radar';
      return [back.slides[0].els.find(e => e.type === 'chart').chart, was.chart, deckFromJson(JSON.stringify(bad)).slides[0].els.find(e => e.type === 'chart').chart.type];
    })()`);
    eq('chart in .show.json: data kept', r[0], r[1]);
    eq('chart in .show.json: unknown type falls back to col', r[2], 'col');
  });
};

// Media made in the page: a 1-second 640x360 webm from a canvas, a 1-second wav from bytes. Re-installed after every reload.
const HELPERS = `
  window.openDlg = () => [...document.querySelectorAll('dialog.chart-dlg[open]')].pop();
  window.until = async (f, ms = 4000) => { const t = Date.now(); while (!(await f())) { if (Date.now() - t > ms) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
  window.mkWav = () => {
    const n = 8000, b = new DataView(new ArrayBuffer(44 + n)), s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); b.setUint32(4, 36 + n, true); s(8, 'WAVE'); s(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); s(36, 'data'); b.setUint32(40, n, true);
    for (let i = 0; i < n; i++) b.setUint8(44 + i, 128 + Math.round(60 * Math.sin((i / 8000) * 2 * Math.PI * 440)));
    return new Blob([b.buffer], { type: 'audio/wav' });
  };
  // The first recording in a fresh window can come out empty: paint before starting, and try again.
  window.mkWebm = async (tries = 3) => {
    const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), g = c.getContext('2d'), parts = []; let t = 0;
    const paint = () => { g.fillStyle = 'hsl(' + (t++ * 10) + ',80%,50%)'; g.fillRect(0, 0, 640, 360); };
    paint(); const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' }), iv = setInterval(paint, 33);
    rec.ondataavailable = e => parts.push(e.data);
    rec.start(); await new Promise(r => setTimeout(r, 1000)); rec.stop(); await new Promise(r => (rec.onstop = r)); clearInterval(iv);
    const b = new Blob(parts, { type: 'video/webm' });
    return b.size || tries <= 1 ? b : mkWebm(tries - 1);
  };
  window.addVideo = async () => { const blob = await mkWebm(); const e = await insertMedia('video', { name: 'clip.webm', blob }); return { id: e.media, elId: e.id, size: blob.size }; };
  0`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reload = async () => {
  await cdp('Page.reload');
  for (let i = 0; i < 100; i++) { await sleep(100); try { if (await ev(`document.readyState === 'complete' && typeof deck === 'object' && typeof mediaGet === 'function'`)) break; } catch {} }
  await ev(HELPERS);
};
// A real mouse: move onto the point (hover), press, release.
const click = async ([x, y]) => { await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(150); for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
const centerOf = sel => ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 3]; })()`);
const closeDialogs = `[...document.querySelectorAll('dialog[open]')].map(d => { const t = d.textContent; d.close(); return t; })`;

const mediaChecks = async () => {
  await ev(HELPERS);
  await check('insert video', async () => {
    await reset();
    const r = await ev(`(async () => {
      const v = await addVideo(), e = S().els.find(x => x.id === v.elId), img = new Image(); img.src = e.poster || ''; await img.decode().catch(() => {});
      return { media: e.media === v.id && typeof v.id === 'string', mime: /^video\\//.test(e.mime), poster: /^data:image\\/jpeg/.test(e.poster), posterW: img.naturalWidth, aspect: Math.abs(e.w - e.h) < 0.5, shown: !!editor.querySelector('.el-video img[src^="data:image/jpeg"]'), pdf: (fillPrint(), !!$('printAll').querySelector('.el-video img[src^="data:image/jpeg"]')), stored: (await mediaGet(v.id))?.size === v.size };
    })()`);
    eq('insert video', r, { media: true, mime: true, poster: true, posterW: 480, aspect: true, shown: true, pdf: true, stored: true });
  });
  await check('insert audio', async () => {
    await reset();
    const r = await ev(`(async () => { const e = await insertMedia('audio', { name: 'beep.wav', blob: mkWav() }); return [e.type, /^audio\\//.test(e.mime), !!editor.querySelector('.el-audio svg'), !!document.querySelector('#thumbs .el-audio svg'), (fillPrint(), !!$('printAll').querySelector('.el-audio svg'))]; })()`);
    eq('insert audio: speaker icon in slide, thumbnail and PDF', r, ['audio', true, true, true, true]);
  });
  await check('too large refused', async () => {
    await reset();
    const r = await ev(`(async () => { const e = await insertMedia('video', { name: 'big.webm', blob: { size: 201 * 2 ** 20, type: 'video/webm' } }); const msgs = ${closeDialogs}; return [e, S().els.length, undoStack.length, msgs.length, /200 MB/.test(msgs[0])]; })()`);
    eq('too large refused: one message, nothing inserted', r, [null, 2, 0, 1, true]);
  });
  await check('unloadable refused', async () => {
    await reset();
    const r = await ev(`(async () => { const e = await insertMedia('video', { name: 'bad.mp4', blob: new Blob(['junk'], { type: 'video/mp4' }) }); const msgs = ${closeDialogs}; return [e, S().els.length, msgs.length]; })()`);
    eq('unloadable refused: one message, nothing inserted', r, [null, 2, 1]);
  });
  await check('media autosave and reload', async () => {
    await reset();
    const v = await ev(`(async () => { const v = await addVideo(); window.orphan = await mediaPut(new Blob(['orphan'])); $('saved').textContent = ''; persist(); return { ...v, orphan }; })()`);
    await sleep(800);
    const r = await ev(`[localStorage['desk.show'].includes('data:video'), localStorage['desk.show'].length < 200000, $('saved').textContent]`);
    eq('media autosave: no bytes in the deck, saved', r, [false, true, 'Saved on this computer']);
    await reload();
    const r2 = await ev(`(async () => [(await mediaGet(${JSON.stringify(v.id)}))?.size, await mediaGet(${JSON.stringify(v.orphan)}), await until(() => editor.querySelector('.el-video img'))])()`);
    eq('media reload: blob kept, orphan pruned, poster shown', r2, [v.size, null, true]);
  });
  await check('undo and duplicate media', async () => {
    await reset();
    const v = await ev(`addVideo()`);
    const r = await ev(`(async () => {
      selId = ${JSON.stringify(v.elId)}; delSel(); const gone = !S().els.some(e => e.type === 'video');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      const back = S().els.find(e => e.type === 'video')?.media === ${JSON.stringify(v.id)};
      dupSlide(); return [gone, back, !!(await mediaGet(${JSON.stringify(v.id)})), !!editor.querySelector('.el-video img'), deck.slides[1].els.find(e => e.type === 'video')?.media === ${JSON.stringify(v.id)}];
    })()`);
    eq('undo and duplicate media: undo restores, duplicate shares the id', r, [true, true, true, true, true]);
    await sleep(800); await reload();
    eq('undo and duplicate media: prune keeps the id', await ev(`mediaGet(${JSON.stringify(v.id)}).then(b => b?.size)`), v.size);
  });
  await check('slideshow click plays', async () => {
    await reset();
    await ev(`(async () => { await addVideo(); const a = await insertMedia('audio', { name: 'beep.wav', blob: mkWav() }); a.x = 2; a.y = 2; changed(); startShow(0); return until(() => $('stage').querySelector('video')?.src && $('stage').querySelector('audio')?.src); })()`);
    await click(await centerOf('#stage .el-video'));
    const r = await ev(`(async () => [await until(() => !$('stage').querySelector('video').paused, 2000), showIdx])()`);
    eq('slideshow click plays: video plays, slide stays', r, [true, 0]);
    const ac = await centerOf('#stage .el-audio');
    await click(ac);
    const a1 = await ev(`until(() => !$('stage').querySelector('audio').paused, 2000)`);
    await click(ac);
    const a2 = await ev(`(async () => [await until(() => $('stage').querySelector('audio').paused, 2000), showIdx])()`);
    eq('slideshow click plays: audio icon toggles', [a1, ...a2], [true, true, 0]);
    const r3 = await ev(`(() => { endShow(); const m = [...$('stage').querySelectorAll('video,audio')]; return [m.length, m.every(x => x.paused)]; })()`);
    eq('slideshow click plays: endShow pauses all', r3, [2, true]);
  });
  await check('autoplay', async () => {
    await reset();
    const r = await ev(`(async () => { const v = await addVideo(); selId = v.elId; toggleAutoplay(); const on = findEl(v.elId).autoplay; startShow(0); const playing = await until(() => { const x = $('stage').querySelector('video'); return x && !x.paused; }); endShow(); return [on, playing]; })()`);
    eq('autoplay: plays when the slide shows', r, [true, true]);
  });
  await check('unplayable', async () => {
    await reset();
    await ev(`(async () => { const id = await mediaPut(new Blob(['junk'], { type: 'video/mp4' })); addEl({ type: 'video', media: id, mime: 'video/mp4', name: 'bad.mp4', x: 20, y: 20, w: 40, h: 40 }); startShow(0); return until(() => $('stage').querySelector('video')?.error); })()`);
    await click(await centerOf('#stage .el-video'));
    const r = await ev(`(async () => { await until(() => $('stage').querySelector('.el-video').textContent.includes("can't")); const t = $('stage').querySelector('.el-video').textContent; endShow(); return [t.includes("This format can't be played"), showIdx]; })()`);
    eq('unplayable: message on click', r, [true, -1]);
  });
  await check('media missing', async () => {
    await reset();
    const r = await ev(`(async () => {
      addEl({ type: 'video', media: 'gone' + uid(), mime: 'video/mp4', name: 'gone.mp4', x: 20, y: 20, w: 40, h: 40 });
      const ed = await until(() => editor.querySelector('.el-video').textContent.includes('Media missing'));
      startShow(0); const sh = await until(() => $('stage').querySelector('.el-video').textContent.includes('Media missing')); endShow(); return [ed, sh];
    })()`);
    eq('media missing: box in the editor and the show', r, [true, true]);
  });
  await check('media in .show.json', async () => {
    await reset();
    const v = await ev(`addVideo()`);
    const r = await ev(`(async () => {
      const text = await deckJson(), d = deckFromJson(text); await mediaIn(d);
      const e = d.slides[0].els.find(x => x.type === 'video'), b = await mediaGet(e.media), a = await mediaGet(${JSON.stringify(v.id)});
      const same = b && new Uint8Array(await b.arrayBuffer()).join() === new Uint8Array(await a.arrayBuffer()).join();
      return [text.includes('data:video/webm'), e.media !== ${JSON.stringify(v.id)}, same, 'data' in e, 'data' in S().els.find(x => x.type === 'video'), /^data:image\\/jpeg/.test(e.poster)];
    })()`);
    eq('media in .show.json: round trip', r, [true, true, true, false, false, true]);
    const r2 = await ev(`(async () => {
      const j = JSON.parse(await deckJson()); j.slides[0].els.find(x => x.type === 'video').data = 'data:text/html;base64,PHNjcmlwdD4=';
      const d = deckFromJson(JSON.stringify(j)); await mediaIn(d); const e = d.slides[0].els.find(x => x.type === 'video');
      return [e.data, await mediaGet(e.media)];
    })()`);
    eq('media in .show.json: data:text/html dropped', r2, [undefined, null]);
  });
  await check('.show.json style injection', async () => {
    await reset();
    const r = await ev(`(() => {
      const evil = 'red" onmouseover="x';
      const j = { slides: [{ layout: 'x" onclick="y', bg: 'red;" onclick="y', transition: 'a b', els: [
        { type: 'shape', shape: 'rect', x: '1%;" onmouseover="x', y: 5, w: 10, h: 10, rot: '9deg" onclick="y', fill: evil, line: evil, font: 'Arial;" onclick="y', fg: '#fff', size: '1;" onclick="y' },
        { type: 'text', role: 'x" onclick="y', va: 'x" onclick="y', anim: 'a b', align: 'left;" onclick="y', fill: 'transparent', x: 1, y: 1, w: 5, h: 5, html: 'hi' },
        { type: 'image', src: 'data:image/png;base64,AAAA" onerror="x', x: 1, y: 1, w: 5, h: 5 },
        { type: 'video', data: 'data:video/webm;base64,AAAA', poster: 'data:image/jpeg;base64,AA" onerror="x', x: 1, y: 1, w: 5, h: 5 } ] }] };
      const d = deckFromJson(JSON.stringify(j)), html = d.slides.map(s => slideHTML(s, 'show') + slideHTML(s, 'edit')).join(''), s = d.slides[0];
      return [/onmouseover|onclick|onerror/.test(html), s.els.map(e => e.type), s.els[0].fg, s.els[1].fill, s.els[0].fill, s.els[0].font];
    })()`);
    eq('.show.json style injection: nothing reaches the HTML', r, [false, ['shape', 'text', 'video'], '#fff', 'transparent', undefined, undefined]);
  });
};

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && /(grid|show)\.html$/.test(t.url));
  if (!page) throw new Error('no grid.html or show.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  if (page.url.endsWith('grid.html')) await gridChecks(); else { await showChecks(); await mediaChecks(); }
  if (page.url.endsWith('show.html')) await ev(`deck = blankDeck(); current = 0; undoStack.length = 0; redoStack.length = 0; changed(); 0`);
  console.log(fails ? `\n${fails} FAILED` : '\nall checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
