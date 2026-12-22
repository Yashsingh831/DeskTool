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
  await check('no prune while another Show window runs', async () => {
    await reset();
    const id = await ev(`(async () => { const id = await mediaPut(new Blob(['other window'])); persist(); await new Promise(r => setTimeout(r, 700)); return id; })()`);
    // A second Show page (an iframe shares storage and locks with this window) starts up while this one runs.
    const kept = await ev(`(async () => {
      const f = Object.assign(document.createElement('iframe'), { src: 'show.html', style: 'display:none' }); document.body.appendChild(f);
      await new Promise(r => (f.onload = r)); await new Promise(r => setTimeout(r, 1500)); f.remove();
      return (await mediaGet(${JSON.stringify(id)}))?.size;
    })()`);
    eq('no prune while another Show window runs: blob kept', kept, 12);
    await reload();
    eq('no prune while another Show window runs: pruned once this is the only window', await ev(`mediaGet(${JSON.stringify(id)})`), null);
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
    // The last check's endShow left fullscreen: its late fullscreenchange would end this show. Let it settle first.
    await ev(`(async () => { await until(() => !document.fullscreenElement); await new Promise(r => setTimeout(r, 300)); const id = await mediaPut(new Blob(['junk'], { type: 'video/mp4' })); addEl({ type: 'video', media: id, mime: 'video/mp4', name: 'bad.mp4', x: 20, y: 20, w: 40, h: 40 }); startShow(0); await until(() => document.fullscreenElement, 2000); await new Promise(r => setTimeout(r, 300)); return until(() => $('stage').querySelector('video')?.error); })()`);
    await click(await centerOf('#stage .el-video'));
    const r = await ev(`(async () => { await until(() => $('stage').querySelector('.el-video').textContent.includes("can't")); const t = $('stage').querySelector('.el-video').textContent, i = showIdx; endShow(); return [t.includes("This format can't be played"), i]; })()`);
    eq('unplayable: message on click, slide stays', r, [true, 0]);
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

// An ordinary 2-slide deck, and the slide XML the code before charts and media went into .pptx (commit 39b6d6d) saved for it.
const PLAIN = `{ name: 'Plain', theme: 'office', slides: [
  { id: 's1', layout: 'title', notes: 'First notes', transition: '', bg: '', bgImg: '', hidden: false, els: [
    { id: 'a1', type: 'text', role: 'title', x: 8, y: 26, w: 84, h: 24, va: 'bottom', html: 'Hello <b>world</b>' },
    { id: 'a2', type: 'text', role: 'subtitle', x: 15, y: 53, w: 70, h: 14, html: 'A plain deck' } ] },
  { id: 's2', layout: 'content', notes: '', transition: 'fade', bg: '#f2f2f2', bgImg: '', hidden: false, els: [
    { id: 'b1', type: 'text', role: 'title', x: 5, y: 5, w: 90, h: 15, va: 'middle', html: 'Second' },
    { id: 'b2', type: 'text', role: 'body', x: 5, y: 23, w: 44, h: 70, html: '<ul><li>One</li><li><i>Two</i></li></ul>' },
    { id: 'b3', type: 'shape', shape: 'rounded', x: 55, y: 25, w: 30, h: 20, fill: '#4472c4', html: 'Box' },
    { id: 'b4', type: 'image', x: 55, y: 55, w: 20, h: 20, src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==' } ] } ] }`;
const PLAIN_XML = ["<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<p:sld xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"><p:cSld name=\"Slide 1\"><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"FFFFFF\"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Text 0\"></p:cNvPr><p:cNvSpPr/><p:nvPr></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"975336\" y=\"1783080\"/><a:ext cx=\"10241024\" cy=\"1645920\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst></a:avLst></a:prstGeom><a:noFill/><a:ln></a:ln></p:spPr><p:txBody><a:bodyPr wrap=\"square\" lIns=\"50800\" tIns=\"50800\" rIns=\"50800\" bIns=\"50800\" rtlCol=\"0\" anchor=\"b\"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn=\"ctr\" indent=\"0\" marL=\"0\"><a:buNone/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"5400\" b=\"1\" dirty=\"0\"><a:solidFill><a:srgbClr val=\"B7472A\"/></a:solidFill><a:latin typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"0\"/><a:ea typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"-122\"/><a:cs typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"-120\"/></a:rPr><a:t>Hello </a:t></a:r><a:pPr indent=\"0\" marL=\"0\"><a:buNone/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"5400\" b=\"1\" dirty=\"0\"><a:solidFill><a:srgbClr val=\"B7472A\"/></a:solidFill><a:latin typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"0\"/><a:ea typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"-122\"/><a:cs typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"-120\"/></a:rPr><a:t>world</a:t></a:r><a:endParaRPr lang=\"en-US\" sz=\"5400\" dirty=\"0\"/></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Text 1\"></p:cNvPr><p:cNvSpPr/><p:nvPr></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"1828754\" y=\"3634740\"/><a:ext cx=\"8534187\" cy=\"960120\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst></a:avLst></a:prstGeom><a:noFill/><a:ln></a:ln></p:spPr><p:txBody><a:bodyPr wrap=\"square\" lIns=\"50800\" tIns=\"50800\" rIns=\"50800\" bIns=\"50800\" rtlCol=\"0\" anchor=\"t\"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn=\"ctr\" indent=\"0\" marL=\"0\"><a:buNone/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"2200\" dirty=\"0\"><a:solidFill><a:srgbClr val=\"262626\"/></a:solidFill><a:latin typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"0\"/><a:ea typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-122\"/><a:cs typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-120\"/></a:rPr><a:t>A plain deck</a:t></a:r><a:endParaRPr lang=\"en-US\" sz=\"2200\" dirty=\"0\"/></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>","<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<p:sld xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"><p:cSld name=\"Slide 2\"><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"F2F2F2\"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Text 0\"></p:cNvPr><p:cNvSpPr/><p:nvPr></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"609585\" y=\"342900\"/><a:ext cx=\"10972526\" cy=\"1028700\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst></a:avLst></a:prstGeom><a:noFill/><a:ln></a:ln></p:spPr><p:txBody><a:bodyPr wrap=\"square\" lIns=\"50800\" tIns=\"50800\" rIns=\"50800\" bIns=\"50800\" rtlCol=\"0\" anchor=\"ctr\"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn=\"l\" indent=\"0\" marL=\"0\"><a:buNone/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"4000\" b=\"1\" dirty=\"0\"><a:solidFill><a:srgbClr val=\"B7472A\"/></a:solidFill><a:latin typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"0\"/><a:ea typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"-122\"/><a:cs typeface=\"Segoe UI Semibold\" pitchFamily=\"34\" charset=\"-120\"/></a:rPr><a:t>Second</a:t></a:r><a:endParaRPr lang=\"en-US\" sz=\"4000\" dirty=\"0\"/></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Text 1\"></p:cNvPr><p:cNvSpPr/><p:nvPr></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"609585\" y=\"1577340\"/><a:ext cx=\"5364346\" cy=\"4800600\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst></a:avLst></a:prstGeom><a:noFill/><a:ln></a:ln></p:spPr><p:txBody><a:bodyPr wrap=\"square\" lIns=\"50800\" tIns=\"50800\" rIns=\"50800\" bIns=\"50800\" rtlCol=\"0\" anchor=\"t\"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn=\"l\" marL=\"342900\" indent=\"-342900\"><a:buSzPct val=\"100000\"/><a:buChar char=\"&#x2022;\"/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"2200\" dirty=\"0\"><a:solidFill><a:srgbClr val=\"262626\"/></a:solidFill><a:latin typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"0\"/><a:ea typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-122\"/><a:cs typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-120\"/></a:rPr><a:t>One</a:t></a:r><a:endParaRPr lang=\"en-US\" sz=\"2200\" dirty=\"0\"/></a:p><a:p><a:pPr algn=\"l\" marL=\"342900\" indent=\"-342900\"><a:buSzPct val=\"100000\"/><a:buChar char=\"&#x2022;\"/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"2200\" i=\"1\" dirty=\"0\"><a:solidFill><a:srgbClr val=\"262626\"/></a:solidFill><a:latin typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"0\"/><a:ea typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-122\"/><a:cs typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-120\"/></a:rPr><a:t>Two</a:t></a:r><a:endParaRPr lang=\"en-US\" sz=\"2200\" dirty=\"0\"/></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id=\"4\" name=\"Text 2\"></p:cNvPr><p:cNvSpPr/><p:nvPr></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"6705432\" y=\"1714500\"/><a:ext cx=\"3657509\" cy=\"1371600\"/></a:xfrm><a:prstGeom prst=\"roundRect\"><a:avLst></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val=\"4472C4\"/></a:solidFill><a:ln></a:ln></p:spPr><p:txBody><a:bodyPr wrap=\"square\" lIns=\"50800\" tIns=\"50800\" rIns=\"50800\" bIns=\"50800\" rtlCol=\"0\" anchor=\"ctr\"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn=\"ctr\" indent=\"0\" marL=\"0\"><a:buNone/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"1800\" dirty=\"0\"><a:solidFill><a:srgbClr val=\"FFFFFF\"/></a:solidFill><a:latin typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"0\"/><a:ea typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-122\"/><a:cs typeface=\"Segoe UI\" pitchFamily=\"34\" charset=\"-120\"/></a:rPr><a:t>Box</a:t></a:r><a:endParaRPr lang=\"en-US\" sz=\"1800\" dirty=\"0\"/></a:p></p:txBody></p:sp><p:pic>  <p:nvPicPr><p:cNvPr id=\"5\" name=\"Image 0\" descr=\"preencoded.png\">    </p:cNvPr>    <p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr>    <p:nvPr></p:nvPr>  </p:nvPicPr><p:blipFill><a:blip r:embed=\"rId1\"></a:blip>  <a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr> <a:xfrm>  <a:off x=\"6705432\" y=\"3771900\"/>  <a:ext cx=\"2438339\" cy=\"1371600\"/> </a:xfrm> <a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"];

// Builds a one-slide .pptx by hand: `tree` goes into p:spTree, `rels` are [id, type, target, external?], `files` are extra parts.
const PPTX_HELPERS = `
  // tree may be a list: one slide each; rels belong to slide 1.
  window.mkPptx = async (tree, rels = [], files = {}, bg = '') => {
    const trees = [].concat(tree);
    await loadScript(JSZIPLIB); const z = new JSZip(), R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + R + '" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"';
    const relsXml = list => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(([id, type, target, ext]) => '<Relationship Id="' + id + '" Type="' + R + '/' + type + '" Target="' + target + '"' + (ext ? ' TargetMode="External"' : '') + '/>').join('') + '</Relationships>';
    z.file('ppt/presentation.xml', '<p:presentation ' + NS + '><p:sldIdLst>' + trees.map((_, i) => '<p:sldId id="' + (256 + i) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>');
    z.file('ppt/_rels/presentation.xml.rels', relsXml(trees.map((_, i) => ['rId' + (i + 1), 'slide', 'slides/slide' + (i + 1) + '.xml'])));
    trees.forEach((t, i) => z.file('ppt/slides/slide' + (i + 1) + '.xml', '<p:sld ' + NS + '><p:cSld>' + bg + '<p:spTree>' + t + '</p:spTree></p:cSld></p:sld>'));
    z.file('ppt/slides/_rels/slide1.xml.rels', relsXml(rels));
    for (const [k, v] of Object.entries(files)) z.file(k, v);
    return z.generateAsync({ type: 'arraybuffer' });
  };
  const XF = '<p:xfrm><a:off x="0" y="0"/><a:ext cx="6096000" cy="3429000"/></p:xfrm>';
  window.frame = rid => '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="C"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>' + XF + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="' + rid + '"/></a:graphicData></a:graphic></p:graphicFrame>';
  window.chartXml = plots => '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea>' + plots + '</c:plotArea></c:chart></c:chartSpace>';
  window.ser = (name, cats, vals) => '<c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>' + name + '</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache>' + cats.map((c, i) => '<c:pt idx="' + i + '"><c:v>' + c + '</c:v></c:pt>').join('') + '</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache>' + vals.map((v, i) => '<c:pt idx="' + i + '"><c:v>' + v + '</c:v></c:pt>').join('') + '</c:numCache></c:numRef></c:val></c:ser>';
  // A clip: a:videoFile r:link, optional p14:media r:embed, optional poster blip.
  window.clip = (link, embed, blip) => '<p:pic><p:nvPicPr><p:cNvPr id="3" name="V"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="' + link + '"/>' + (embed ? '<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media r:embed="' + embed + '"/></p:ext></p:extLst>' : '') + '</p:nvPr></p:nvPicPr><p:blipFill>' + (blip ? '<a:blip r:embed="' + blip + '"/>' : '') + '</p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1714500"/></a:xfrm></p:spPr></p:pic>';
  window.unzip = async bytes => { await loadScript(JSZIPLIB); return JSZip.loadAsync(bytes); };
  0`;
const CHART_TYPES = ['col', 'stacked', 'bar', 'line', 'area', 'scatter', 'pie', 'doughnut'];

const pptxChecks = async () => {
  await ev(HELPERS); await ev(PPTX_HELPERS);
  await check('pptx chart xml', async () => {
    await reset();
    const r = await ev(`(async () => {
      addEl({ type: 'chart', chart: { type: 'stacked', title: 'Sales', cats: ['Jan', 'Feb'], series: [{ name: 'A', vals: [1, 2.5] }, { name: 'B', vals: [3, 4] }] }, x: 10, y: 10, w: 50, h: 50 });
      const z = await unzip(await pptxBytes()), f = z.file(/^ppt\\/charts\\/chart\\d*\\.xml$/)[0];
      const d = new DOMParser().parseFromString(await f.async('string'), 'application/xml'), v = n => d.getElementsByTagName(n)[0]?.getAttribute('val');
      const pts = tag => [...d.getElementsByTagName('c:ser')].map(s => [...s.getElementsByTagName(tag)[0].getElementsByTagName('c:pt')].map(p => p.textContent));
      return [!!d.getElementsByTagName('c:barChart')[0], v('c:barDir'), v('c:grouping'), pts('c:cat'), pts('c:val')];
    })()`);
    eq('pptx chart xml: stacked column with its caches', r, [true, 'col', 'stacked', [['Jan', 'Feb'], ['Jan', 'Feb']], [['1', '2.5'], ['3', '4']]]);
  });
  await check('pptx media', async () => {
    await reset();
    const r = await ev(`(async () => {
      const v = await addVideo(), wav = mkWav(); await insertMedia('audio', { name: 'beep.wav', blob: wav });
      const z = await unzip(await pptxBytes()), parts = z.file(/^ppt\\/media\\//), x = await z.file('ppt/slides/slide1.xml').async('string');
      const bytes = await Promise.all(parts.map(f => f.async('uint8array'))), same = async b => { const u = new Uint8Array(await b.arrayBuffer()).join(); return bytes.some(p => p.length === b.size && p.join() === u); };
      return [await same(await mediaGet(v.id)), await same(wav), /p14:media|a:videoFile/.test(x), /a:audioFile/.test(x)];
    })()`);
    eq('pptx media: bytes under ppt/media, video and audio in the slide XML', r, [true, true, true, true]);
  });
  await check('pptx content types', async () => {
    await reset();
    const r = await ev(`(async () => {
      await addVideo(); for (const name of ['x.mp4', 'a.webm']) await insertMedia('audio', { name, blob: mkWav() });
      const z = await unzip(await pptxBytes()), ct = await z.file('[Content_Types].xml').async('string');
      const defs = [...ct.matchAll(/<Default Extension="([^"]+)" ContentType="([^"]+)"/g)], over = Object.fromEntries([...ct.matchAll(/<Override PartName="([^"]+)" ContentType="([^"]+)"/g)].map(m => [m[1], m[2]]));
      const exts = defs.map(m => m[1].toLowerCase()), rels = await z.file('ppt/slides/_rels/slide1.xml.rels').async('string');
      const audio = [...rels.matchAll(/relationships\\/audio" Target="\\.\\.\\/media\\/([^"]+)"/g)].map(m => '/ppt/media/' + m[1]);
      const typeOf = p => over[p] || defs.find(m => m[1].toLowerCase() === p.split('.').pop().toLowerCase())?.[2];
      return [exts.length === new Set(exts).size, audio.length, audio.map(typeOf).every(t => /^audio\\//.test(t || ''))];
    })()`);
    eq('pptx content types: one Default per extension, audio parts typed audio', r, [true, 2, true]);
  });
  await check('pptx round trip', async () => {
    await reset();
    const r = await ev(`(async () => {
      S().els = [];
      const made = ${JSON.stringify(CHART_TYPES)}.map((t, i) => addEl({ type: 'chart', chart: { type: t, title: 'T ' + t, cats: t === 'scatter' ? ['1', '2.5', '4'] : ['Jan', 'Feb', 'Mar'], series: [{ name: 'A', vals: [1, 2, 3] }, { name: 'B', vals: [4, 5.5, 6] }] }, x: (i % 4) * 25, y: i < 4 ? 0 : 50, w: 24, h: 40 }).chart);
      const v = await addVideo(), wav = mkWav(); await insertMedia('audio', { name: 'beep.wav', blob: wav });
      const left = [], d = await openPptx(await pptxBytes(left), 'rt'), els = d.slides[0].els, size = async e => (await mediaGet(e?.media))?.size;
      made.forEach(c => /^(pie|doughnut)$/.test(c.type) && c.series.splice(1)); // the file format holds one series for these
      const vid = els.find(e => e.type === 'video'), aud = els.find(e => e.type === 'audio');
      return { charts: els.filter(e => e.type === 'chart').map(e => e.chart), made, video: [await size(vid), v.size, /^data:image\\/jpeg/.test(vid?.poster)], audio: [await size(aud), wav.size], skipped: d.skipped, left: left.map(x => x.split(':')[0]) };
    })()`);
    eq('pptx round trip: 8 chart types', r.charts, r.made);
    eq('pptx round trip: video bytes and poster', r.video, [r.video[1], r.video[1], true]);
    eq('pptx round trip: audio bytes', r.audio, [r.audio[1], r.audio[1]]);
    eq('pptx round trip: nothing skipped', r.skipped, []);
    eq('pptx round trip: pie and doughnut extra series named on save', r.left, ['chart "T pie"', 'chart "T doughnut"']);
  });
  await check('no duplicate picture', async () => {
    await reset();
    const r = await ev(`(async () => { S().els = []; await addVideo(); const d = await openPptx(await pptxBytes(), 'v'); return d.slides[0].els.map(e => e.type); })()`);
    eq('no duplicate picture: a clip opens as one video', r, ['video']);
  });
  await check('skipped message', async () => {
    await reset();
    const r = await ev(`(async () => {
      const buf = await mkPptx(frame('rId2') + frame('rId3') + frame('rId4') + clip('rId5') + clip('rId6', 'rId6'),
        [['rId2', 'chart', '../charts/chart1.xml'], ['rId3', 'chart', '../charts/chart2.xml'], ['rId4', 'chart', '../charts/chart3.xml'], ['rId5', 'video', 'file:///C:/clips/outside.mp4', true], ['rId6', 'video', '../media/big.mp4']],
        { 'ppt/charts/chart1.xml': chartXml('<c:radarChart>' + ser('R', ['a', 'b'], [1, 2]) + '</c:radarChart>'),
          'ppt/charts/chart2.xml': chartXml('<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:tx><c:v>Empty</c:v></c:tx></c:ser></c:barChart>'),
          'ppt/charts/chart3.xml': chartXml('<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>' + ser('Bars', ['X', 'Y'], [5, 6]) + '</c:barChart><c:lineChart>' + ser('Line', ['X', 'Y'], [7, 8]) + '</c:lineChart>'),
          'ppt/media/big.mp4': new Uint8Array(1000) });
      const pf = pickFile, cap = MEDIA_MAX;
      try { pickFile = async () => ({ name: 'parts.pptx', buffer: buf }); MEDIA_MAX = 500; await openDeck(); } finally { pickFile = pf; MEDIA_MAX = cap; }
      const msgs = ${closeDialogs};
      return { msgs, charts: S().els.filter(e => e.type === 'chart').map(e => e.chart), media: S().els.filter(e => MEDIA[e.type] || e.type === 'image').length, flag: 'skipped' in deck };
    })()`);
    const m = r.msgs[0] || '';
    eq('skipped message: one dialog', r.msgs.length, 1);
    eq('skipped message: names radar, empty, combo, outside link, too large', [/could not be opened/.test(m), /radar/i.test(m), /no data/i.test(m), /line/i.test(m), /outside/i.test(m), /200 MB/.test(m)], [true, true, true, true, true, true]);
    eq('skipped message: radar left out, empty opens empty, combo keeps the bar', r.charts, [{ type: 'col', title: '', cats: [], series: [{ name: 'Empty', vals: [] }] }, { type: 'col', title: '', cats: ['X', 'Y'], series: [{ name: 'Bars', vals: [5, 6] }] }]);
    eq('skipped message: no clip or picture, list not kept on the deck', [r.media, r.flag], [0, false]);
  });
  await check('unplayable on open', async () => {
    await reset();
    const r = await ev(`(async () => {
      const png = Object.assign(document.createElement('canvas'), { width: 40, height: 20 }).toDataURL('image/png').split(',')[1];
      const buf = await mkPptx(clip('rId2', 'rId2', 'rId3'), [['rId2', 'video', '../media/clip.wmv'], ['rId3', 'image', '../media/poster.png']], { 'ppt/media/clip.wmv': 'junk', 'ppt/media/poster.png': Uint8Array.from(atob(png), c => c.charCodeAt(0)) });
      const d = await openPptx(buf, 'w'), e = d.slides[0].els[0], img = new Image(); img.src = e?.poster || ''; await img.decode().catch(() => {});
      return [d.slides[0].els.map(x => x.type), e?.mime, /^data:image\\/jpeg/.test(e?.poster), img.naturalWidth, (await mediaGet(e?.media))?.size, d.skipped];
    })()`);
    eq('unplayable on open: a .wmv opens as a video with the file picture as poster', r, [['video'], 'video/x-ms-wmv', true, 40, 4, []]);
  });
  await check('plain deck unchanged', async () => {
    const r = await ev(`(async () => { deck = ${PLAIN}; current = 0; changed(); const z = await unzip(await pptxBytes()); return [await z.file('ppt/slides/slide1.xml').async('string'), await z.file('ppt/slides/slide2.xml').async('string')]; })()`);
    eq('plain deck unchanged: slide XML as before', r, PLAIN_XML);
  });
  await check('grouped chart opens, newer chart named', async () => {
    await reset();
    const r = await ev(`(async () => {
      const text = t => '<p:sp><p:nvSpPr><p:cNvPr id="9" name="T"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1714500"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>' + t + '</a:t></a:r></a:p></p:txBody></p:sp>';
      const group = '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' + frame('rId2') + '</p:grpSp>';
      const newer = '<mc:AlternateContent><mc:Choice Requires="cx1"><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="W"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="6096000" cy="3429000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chart r:id="rId3"/></a:graphicData></a:graphic></p:graphicFrame></mc:Choice><mc:Fallback>' + text('Fallback') + '</mc:Fallback></mc:AlternateContent>';
      const bars = chartXml('<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>' + ser('Bars', ['X', 'Y'], [5, 6]) + '</c:barChart>');
      const buf = await mkPptx([text('First') + group + newer + frame('rId4'), text('Second')], [['rId2', 'chart', '../charts/chart1.xml'], ['rId3', 'chart', '../charts/chartEx1.xml'], ['rId4', 'chart', '../charts/chart2.xml']], { 'ppt/charts/chart1.xml': bars, 'ppt/charts/chart2.xml': bars, 'ppt/charts/chartEx1.xml': '<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"/>' });
      const pf = pickFile;
      try { pickFile = async () => ({ name: 'grouped.pptx', buffer: buf }); await openDeck(); } finally { pickFile = pf; }
      const msgs = ${closeDialogs};
      return { msgs, slides: deck.slides.map(s => s.els.map(e => e.type === 'chart' ? 'chart ' + e.chart.series[0]?.name : e.html.replace(/<[^>]+>/g, ''))) };
    })()`);
    eq('grouped chart opens, newer chart named: one dialog, one line', [r.msgs.length, (r.msgs[0] || '').match(/newer chart format/g)?.length, /group/.test(r.msgs[0] || '')], [1, 1, false]);
    eq('grouped chart opens, newer chart named: the rest opens', r.slides, [['First', 'chart Bars', 'chart Bars'], ['Second']]);
  });
  await check('pptx colour injection', async () => {
    const r = await ev(`(async () => {
      const bad = '<a:solidFill><a:srgbClr val=\\'red" onmouseover="x\\'/></a:solidFill>';
      const buf = await mkPptx('<p:sp><p:nvSpPr><p:cNvPr id="2" name="S"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1714500"/></a:xfrm><a:prstGeom prst="ellipse"/>' + bad + '</p:spPr><p:txBody><a:p><a:r><a:rPr>' + bad + '</a:rPr><a:t>Hi</a:t></a:r></a:p></p:txBody></p:sp>', [], {}, '<p:bg><p:bgPr>' + bad + '</p:bgPr></p:bg>');
      const d = await openPptx(buf, 'x'), s = d.slides[0]; deck = d; current = 0; changed();
      const html = slideHTML(s, 'show') + slideHTML(s, 'edit') + editor.innerHTML;
      return [/onmouseover/.test(html), s.bg, s.els.map(e => e.type), editor.querySelector('.el-shape .txt')?.textContent];
    })()`);
    eq('pptx colour injection: nothing reaches the HTML', r, [false, '', ['shape'], 'Hi']);
  });
};

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = tabs.find(t => t.type === 'page' && /(grid|show)\.html$/.test(t.url));
  if (!page) throw new Error('no grid.html or show.html window found');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  if (page.url.endsWith('grid.html')) await gridChecks(); else { await showChecks(); await mediaChecks(); await pptxChecks(); }
  if (page.url.endsWith('show.html')) await ev(`deck = blankDeck(); current = 0; undoStack.length = 0; redoStack.length = 0; changed(); 0`);
  console.log(fails ? `\n${fails} FAILED` : '\nall checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
