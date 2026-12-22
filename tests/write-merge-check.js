// Mail merge in Desk Write (Mailings tab: recipients, field chips, preview): drives a running Write window
// (--remote-debugging-port=9223) over CDP with real keys.
// DESTRUCTIVE: replaces the open document and its autosave. Throwaway profile only:
//   DESK_TEST=1 electron . --open=write --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/write-merge-check.js
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
let fails = 0, ws, nid = 0; const pend = new Map();
const cdp = async (method, params = {}) => {
  const id = ++nid;
  const p = new Promise(r => pend.set(id, r));
  ws.send(JSON.stringify({ id, method, params }));
  const m = await p;
  if (m.error) throw new Error(m.error.message);
  return m.result;
};
const ev = async expr => {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const check = async (name, expr, want) => { try { eq(name, await ev(expr), want); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
const KEYS = { Backspace: 8, Enter: 13, Delete: 46, ArrowLeft: 37, ArrowRight: 39, End: 35 };
const press = async (key, n = 1, mods = 0) => {
  for (let i = 0; i < n; i++) for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: KEYS[key] || key.toUpperCase().charCodeAt(0), modifiers: mods, ...(type === 'keyDown' && !mods && (key === 'Enter' || key.length === 1) ? { text: key === 'Enter' ? '\r' : key } : {}) });
};
const typeKeys = async s => { for (const c of s) await press(c); };
const CTRL = 2;
// The text of each page of a PDF (Chromium's): content streams inflated, glyph codes mapped back through the fonts' ToUnicode maps.
const pdfText = buf => {
  const s = buf.toString('latin1'), obj = {}, h = x => parseInt(x, 16);
  for (const m of s.matchAll(/(\d+) 0 obj([\s\S]*?)endobj/g)) obj[m[1]] = m[2];
  const ref = (o, k) => (o.match(new RegExp('/' + k + '\\s*(\\d+) 0 R')) || [])[1];
  const data = n => { const o = obj[n], a = o.indexOf('stream') + 6; return require('zlib').inflateSync(Buffer.from(o.slice(a, o.lastIndexOf('endstream')).replace(/^\r?\n/, ''), 'latin1')).toString('latin1'); };
  const uni = n => {
    const m = {}, c = data(n), u = x => String.fromCharCode(...x.match(/..../g).map(h));
    for (const b of c.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const [, a, d] of b[1].matchAll(/<(\w+)>\s*<(\w+)>/g)) m[h(a)] = u(d);
    for (const b of c.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const [, a, z, d] of b[1].matchAll(/<(\w+)>\s*<(\w+)>\s*<(\w+)>/g)) for (let i = h(a); i <= h(z); i++) m[i] = String.fromCharCode(h(d) + i - h(a));
    return m;
  };
  const pages = n => (/\/Kids/.test(obj[n]) ? [...obj[n].match(/\/Kids\s*\[([^\]]*)\]/)[1].matchAll(/(\d+) 0 R/g)].flatMap(k => pages(k[1])) : [n]);
  return pages(ref(obj[Object.keys(obj).find(k => /\/Type\s*\/Catalog/.test(obj[k]))], 'Pages')).map(p => {
    const fonts = {}; let font = {}, out = '';
    for (const [, f, n] of (obj[p].match(/\/Font\s*<<([^>]*)>>/)?.[1] || '').matchAll(/\/(\w+)\s*(\d+) 0 R/g)) fonts[f] = ref(obj[n], 'ToUnicode') ? uni(ref(obj[n], 'ToUnicode')) : {};
    for (const [, f, x] of data(ref(obj[p], 'Contents')).matchAll(/\/(\w+) [\d.]+ Tf|<([0-9A-Fa-f]+)>/g)) if (f) font = fonts[f] || {}; else out += (x.match(/..../g) || []).map(g => font[h(g)] || '').join('');
    return out;
  });
};

// people.csv as a spreadsheet program saves it: UTF-8 BOM, CRLF, a quoted comma, a leading zero, an empty row.
const PEOPLE = '\uFEFFFirst name,City,Zip,Amount\r\nAnn,Oslo,02134,"1,250.00"\r\nBob,Rome,,\r\n,,,\r\nJosé,Pisa,,\r\n';
const HELPERS = `
window.T = {
  frames: (n = 2) => new Promise(r => { const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); }),
  sleep: ms => new Promise(r => setTimeout(r, ms)),
  async settle() { await T.frames(2); await pager.idle(); },
  async open(html, track = false) { setPreview(false); setTracking(false); load({ html }); await T.settle(); page.focus(); if (track) await setTracking(true); },
  // The caret, then a frame so selectionchange has given the app its savedRange.
  async caretAt(node, off) { page.focus(); const r = document.createRange(); r.setStart(node, off); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); },
  async caretAfter(node) { page.focus(); const r = document.createRange(); r.setStartAfter(node); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); },
  async recips(name, data) {
    const buffer = typeof data === 'string' ? new TextEncoder().encode(data).buffer : data, p = window.pickFile;
    window.pickFile = async () => ({ name, buffer });
    // A message dialog stays open (and its promise pending) until closed: stop waiting once one shows.
    try { await Promise.race([selectRecipients(), new Promise(r => { const t = setInterval(() => document.querySelector('dialog.dlg[open]') && (clearInterval(t), r()), 20); })]); } finally { window.pickFile = p; }
  },
  async openFile(name, text) { const p = window.pickFile; window.pickFile = async () => ({ name, buffer: new TextEncoder().encode(text).buffer }); try { await openDoc(); } finally { window.pickFile = p; } await T.settle(); },
  chips: () => [...page.querySelectorAll('.mf')].map(m => [m.dataset.field, m.textContent, m.getAttribute('contenteditable')]),
  status() { ribbon.show('Mailings'); return ribbon.el('mstatus').textContent; },
  dialogs() { const m = [...document.querySelectorAll('dialog.dlg[open]')].map(d => d.querySelector('.msg')?.textContent || ''); document.querySelectorAll('dialog.dlg').forEach(d => d.close()); return m; },
  async capture(fn) { const d = window.download; let got; window.download = (n, c) => ((got = c), (T.saved = n)); try { await fn(); } finally { window.download = d; } return got; },
  async zip(fn) { await loadScript('vendor/jszip.min.js'); return JSZip.loadAsync(await T.capture(fn)); },
  async docXml(fn) { return (await T.zip(fn)).file('word/document.xml').async('string'); },
  // printMerged with window.print stubbed: what the print container held while printing.
  async printed() {
    const p = window.print, box = document.getElementById('mergePrint'); let got;
    window.print = () => { const cs = [...box.children]; got = { copies: cs.length, text: cs.map(c => c.textContent), breaks: cs.map(c => getComputedStyle(c).breakBefore), imgs: box.querySelectorAll('img').length, mprint: document.body.classList.contains('mprint'), screen: getComputedStyle(box).display, at: document.getElementById('pagecss').textContent }; dispatchEvent(new Event('afterprint')); };
    try { await printMerged(); } finally { window.print = p; }
    return got;
  },
  copy() { const dt = new DataTransfer(); page.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return [dt.getData('text/html'), dt.getData('text/plain')]; },
  async stored() { autosave(); await T.sleep(700); return localStorage.getItem(KEY); },
};
0`;

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const tab = tabs.find(t => t.type === 'page' && t.url.endsWith('write.html'));
  if (!tab) throw new Error('no write.html window found');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await ev(HELPERS);
  await ev(`localStorage.setItem('desk.author', 'Tester'); setWeb(false); setZoom(100)`);
  const step = async (name, fn) => { try { await fn(); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };

  await step('select CSV', async () => {
    await ev(`T.open('<p>a</p>').then(() => T.recips('people.csv', ${JSON.stringify(PEOPLE)}))`);
    await check('select CSV', `[mergeData.records.length, mergeData.fields, mergeData.name, { ...mergeData.records[0] }, mergeData.records[2]['First name'], T.status(), T.dialogs()]`,
      [3, ['First name', 'City', 'Zip', 'Amount'], 'people.csv', { 'First name': 'Ann', City: 'Oslo', Zip: '02134', Amount: '1,250.00' }, 'José', '3 recipients from people.csv', []]);
  });

  await step('select xlsx', async () => {
    await ev(`(async () => {
      await loadScript('vendor/xlsx.full.min.js');
      const ws = XLSX.utils.aoa_to_sheet([['Name', ' Joined ', ''], ['Ann', 0, 'x']]);
      ws.B2 = { t: 'n', v: 46024, z: 'yyyy-mm-dd' };
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'People');
      await T.recips('book.xlsx', XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
    })()`);
    await check('select xlsx', `[mergeData.fields, { ...mergeData.records[0] }, T.status()]`, [['Name', 'Joined', 'Column C'], { Name: 'Ann', Joined: '2026-01-02', 'Column C': 'x' }, '1 recipient from book.xlsx']);
  });

  await step('limits in the status line', async () => {
    await ev(`T.recips('big.csv', Array.from({ length: 201 }, (_, i) => 'c' + i).join(',') + '\\n' + Array.from({ length: 10002 }, (_, i) => 'v' + i).join('\\n'))`);
    await check('limits in the status line', `[mergeData.records.length, mergeData.fields.length, T.status()]`, [10000, 200, '10000 recipients from big.csv (2 rows and 1 column left out — the limit is 10,000 rows and 200 columns)']);
  });

  await step('no column names', async () => {
    await ev(`T.recips('people.csv', ${JSON.stringify(PEOPLE)}).then(() => T.recips('empty.csv', ''))`);
    await check('no column names', `[T.dialogs(), mergeData.name, T.status()]`, [['No column names found in row 1 of empty.csv.'], 'people.csv', '3 recipients from people.csv']);
  });

  const dear = `T.open('<p>Dear ,</p>').then(() => T.caretAt(page.querySelector('p').firstChild, 5))`;
  await step('insert field', async () => {
    await ev(`${dear}.then(() => insertField('First name'))`);
    await check('insert field', `T.settle().then(() => [T.chips(), page.querySelector('p').textContent])`, [[['First name', '«First name»', 'false']], 'Dear «First name»,']);
  });

  await step('chip is one undo step and atomic', async () => {
    await ev(`${dear}.then(() => insertField('First name'))`);
    await press('z', 1, CTRL);
    await check('Ctrl+Z removes the chip', `T.settle().then(() => [T.chips(), page.textContent])`, [[], 'Dear ,']);
    await ev(`T.open('<p>Dear </p>').then(() => T.caretAt(page.querySelector('p').firstChild, 5)).then(() => insertField('City')).then(() => T.caretAfter(page.querySelector('.mf')))`);
    await typeKeys('xy');
    await check('typing after a chip goes outside it', `T.settle().then(() => [T.chips(), page.querySelector('p').textContent])`, [[['City', '«City»', 'false']], 'Dear «City»xy']);
    await press('Backspace', 3);
    await check('Backspace after a chip deletes it whole', `T.settle().then(() => [T.chips(), page.querySelector('p').textContent.replace(/\\u00a0/g, ' ')])`, [[], 'Dear ']);
    await ev(`T.open('<p>Dear </p>').then(() => T.caretAt(page.querySelector('p').firstChild, 5)).then(() => insertField('City')).then(() => T.caretAfter(page.querySelector('.mf')))`);
    await typeKeys('xy'); await press('z', 1, CTRL); await ev('T.settle()'); await press('z', 1, CTRL);
    await check('undo in order: the typing, then the chip', `T.settle().then(() => [T.chips(), page.querySelector('p').textContent.replace(/\\u00a0/g, ' ')])`, [[], 'Dear ']);
  });

  await step('tracked chip', async () => {
    await ev(`T.open('<p>Dear ,</p>', true).then(() => T.caretAt(page.querySelector('p').firstChild, 5)).then(() => insertField('First name'))`);
    await check('inserted while tracking: inside an ins', `T.settle().then(() => [!!page.querySelector('ins > .mf'), page.querySelector('ins')?.dataset.author, T.chips().length])`, [true, 'Tester', 1]);
    await press('z', 1, CTRL);
    await check('tracked chip: Ctrl+Z removes it', `T.settle().then(() => [T.chips(), page.querySelectorAll('ins').length, page.textContent])`, [[], 0, 'Dear ,']);
    await ev(`T.open('<p>Dear «City»,</p>', true).then(() => T.caretAfter(page.querySelector('.mf')))`);
    await press('Backspace');
    await check('tracked Backspace marks the whole chip deleted', `T.settle().then(() => [!!page.querySelector('del > .mf'), !!page.querySelector('.mf del'), T.chips()])`, [true, false, [['City', '«City»', 'false']]]);
    await ev(`setTracking(false)`);
  });

  await step('disabled in header', async () => {
    await ev(`T.open('<p>a</p>').then(async () => { hdr.focus(); const r = document.createRange(); r.selectNodeContents(hdr); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); ribbon.show('Mailings'); window.__hd = ribbon.el('mfield').disabled; insertField('City'); })`);
    await check('disabled in header', `[__hd, hdr.querySelectorAll('.mf').length]`, [true, 0]);
    await check('enabled in the body', `T.caretAt(page.querySelector('p').firstChild, 1).then(() => ribbon.el('mfield').disabled)`, false);
    await check('disabled with no recipients', `(() => { const d = mergeData; mergeData = null; updateState(); const r = [ribbon.el('mfield').disabled, ribbon.el('mpreview').disabled, ribbon.el('mfinish').disabled]; mergeData = d; updateState(); return r; })()`, [true, true, true]);
    await check('Finish enabled with recipients', `ribbon.el('mfinish').disabled`, false);
  });

  await step('preview steps', async () => {
    await ev(`T.recips('people.csv', ${JSON.stringify(PEOPLE)}).then(() => T.open('<p>Dear «First name»,</p>'))`);
    await check('preview on', `(() => { setPreview(true, 0); return [T.chips(), ribbon.el('mpreview').classList.contains('on'), ribbon.el('mpos').textContent]; })()`, [[['First name', 'Ann', 'false']], true, '1 of 3']);
    await check('preview next', `(() => { ribbon.el('mnext').click(); return [page.querySelector('.mf').textContent, ribbon.el('mpos').textContent]; })()`, ['Bob', '2 of 3']);
    await check('preview previous', `(() => { ribbon.el('mprev').click(); ribbon.el('mprev').click(); return [page.querySelector('.mf').textContent, ribbon.el('mpos').textContent]; })()`, ['Ann', '1 of 3']);
    await check('preview off', `(() => { ribbon.el('mpreview').click(); return [T.chips(), ribbon.el('mpos').textContent, ribbon.el('mpreview').classList.contains('on')]; })()`, [[['First name', '«First name»', 'false']], '', false]);
    await check('a field not in the list previews empty', `T.open('<p>«Nope»</p>').then(() => { setPreview(true, 0); const t = page.querySelector('.mf').textContent; setPreview(false); return [t, page.querySelector('.mf').textContent]; })`, ['', '«Nope»']);
  });

  await step('markup in values stays text', async () => {
    const evil = '<img src=x onerror="window.__x=1">&"';
    const csv = '"<b>Bold</b>",City\r\n"' + evil.replace(/"/g, '""') + '",Oslo\r\n';
    await ev(`T.recips('evil.csv', ${JSON.stringify(csv)}).then(() => T.open('<p>Hi «&lt;b&gt;Bold&lt;/b&gt;»!</p>')).then(() => { setPreview(true, 0); return T.sleep(200); })`);
    await check('markup in values stays text', `[page.querySelector('.mf').textContent, window.__x, page.querySelectorAll('img').length, page.querySelector('.mf').dataset.field]`, [evil, undefined, 0, '<b>Bold</b>']);
    await check('markup in field names stays text in the menu', `(() => { ribbon.show('Mailings'); ribbon.el('mfield').click(); const m = document.querySelector('.menu'); const r = [m.textContent, !!m.querySelector('b')]; closeMenu(); return r; })()`, ['<b>Bold</b>City', false]);
    await ev(`setPreview(false)`);
  });

  await step('preview never saved', async () => {
    await ev(`T.recips('people.csv', ${JSON.stringify(PEOPLE)}).then(() => T.open('<p>Dear «First name»,</p><p>See you.</p>')).then(() => setPreview(true, 1))`);
    await check('preview shows Bob', `page.querySelector('.mf').textContent`, 'Bob');
    await check('autosave keeps the name', `T.stored().then(s => { const h = JSON.parse(s).html; return [h.includes('«First name»'), h.includes('Bob'), h.includes('class="mf"')]; })`, [true, false, true]);
    await check('html save keeps the name as text', `T.capture(() => save('html')).then(h => [h.includes('Dear «First name»,'), h.includes('Bob'), h.includes('class="mf"')])`, [true, false, false]);
    await check('txt save keeps the name', `T.capture(() => save('txt')).then(t => [t.includes('Dear «First name»,'), t.includes('Bob')])`, [true, false]);
    await check('copy keeps the name', `(() => { const r = document.createRange(); r.selectNodeContents(page.querySelector('p')); getSelection().removeAllRanges(); getSelection().addRange(r); const [h, t] = T.copy(); return [h.includes('«First name»'), h.includes('Bob'), t.includes('Dear «First name»,'), t.includes('Bob'), page.querySelector('.mf').textContent]; })()`, [true, false, true, false, 'Bob']);
    await check('docSig ignores preview', `(() => { const a = docSig(); setPreview(false); const b = docSig(); setPreview(true, 1); return a === b; })()`, true);
  });

  await step('recipients not stored', async () => {
    await check('recipients not stored', `T.stored().then(s => [s.includes('«First name»'), ['Oslo', 'Rome', 'Pisa', '02134', 'José', 'Bob'].filter(v => s.includes(v))])`, [true, []]);
    await ev(`setPreview(false)`);
  });

  await step('reopen makes chips', async () => {
    await ev(`T.openFile('t.html', '<html><body><p>Dear «First name», from <b>«Ci</b><b>ty»</b>.</p></body></html>')`);
    await check('reopen makes chips', `[T.chips(), page.querySelector('b .mf')?.dataset.field, pager.cleanText(page).trim()]`, [[['First name', '«First name»', 'false'], ['City', '«City»', 'false']], 'City', 'Dear «First name», from «City».']);
    await check('chips after an autosave reload', `T.stored().then(s => { load(JSON.parse(s)); return T.settle(); }).then(() => T.chips().map(c => c[0]))`, ['First name', 'City']);
    await ev(`T.openFile('t.txt', 'Dear «First name»\\nBye')`);
    await check('txt open makes chips', `T.chips()`, [['First name', '«First name»', 'false']]);
  });

  await step('no chips, no change', async () => {
    await check('no chips, no change', `T.open('<p>Hello <b>world</b> &amp; more</p><table><tr><td>x</td></tr></table>').then(() => templateHTML(page) === pager.cleanHTML(page))`, true);
  });

  await step('chips stay whole across pages', async () => {
    await ev(`T.open('<p>' + Array.from({ length: 3000 }, (_, i) => i % 7 ? 'word' + i : '«City»').join(' ') + '</p>')`);
    await check('chips stay whole across pages', `T.settle().then(() => [pager.pages() > 1, page.querySelectorAll('.mf .pg').length, [...page.querySelectorAll('.mf')].every(m => m.textContent === '«City»')])`, [true, 0, true]);
  });

  // Real Ctrl+C / Ctrl+X / Ctrl+V through the app's own copy handler and the browser's paste.
  const ps = `[...page.querySelectorAll('p')].map(p => p.textContent.replace(/\\u00a0/g, ' '))`;
  await step('copy and paste a chip with text', async () => {
    await ev(`T.open('<p>Dear «City», hi</p><p>x</p>').then(() => { const r = document.createRange(); r.selectNodeContents(page.querySelector('p')); getSelection().removeAllRanges(); getSelection().addRange(r); return T.frames(1); })`);
    await press('c', 1, CTRL);
    await ev(`T.caretAt(page.querySelectorAll('p')[1].firstChild, 1)`);
    await press('v', 1, CTRL);
    await check('copy and paste a chip with text', `T.settle().then(() => [${ps}, T.chips(), page.querySelectorAll('p')[1].querySelectorAll('.mf').length, page.querySelectorAll('p p, .mf p').length])`,
      [['Dear «City», hi', 'xDear «City», hi'], [['City', '«City»', 'false'], ['City', '«City»', 'false']], 1, 0]);
    await press('z', 1, CTRL);
    await check('one Ctrl+Z undoes the paste', `T.settle().then(() => [${ps}, T.chips().length])`, [['Dear «City», hi', 'x'], 1]);
    await press('y', 1, CTRL);
    await check('Ctrl+Y redoes the paste', `T.settle().then(() => [${ps}, T.chips().length])`, [['Dear «City», hi', 'xDear «City», hi'], 2]);
  });

  await step('cut and paste a chip with text', async () => {
    await ev(`T.open('<p>Dear «City», hi</p><p>x</p>').then(() => { const r = document.createRange(); r.selectNodeContents(page.querySelector('p')); getSelection().removeAllRanges(); getSelection().addRange(r); return T.frames(1); })`);
    await press('x', 1, CTRL);
    await ev(`T.settle().then(() => T.caretAt(page.querySelectorAll('p')[1].firstChild, 1))`);
    await press('v', 1, CTRL);
    await check('cut and paste a chip with text', `T.settle().then(() => [page.textContent.replace(/\\u00a0/g, ' '), T.chips(), page.querySelectorAll('p')[1].querySelectorAll('.mf').length])`,
      ['xDear «City», hi', [['City', '«City»', 'false']], 1]);
  });

  await step('paste a chip on its own', async () => {
    await ev(`T.open('<p>«City»</p><p>ab</p>').then(() => { const r = document.createRange(); r.selectNode(page.querySelector('.mf')); getSelection().removeAllRanges(); getSelection().addRange(r); return T.frames(1); })`);
    await press('c', 1, CTRL);
    await ev(`T.caretAt(page.querySelectorAll('p')[1].firstChild, 1)`);
    await press('v', 1, CTRL);
    await check('paste a chip on its own: inline', `T.settle().then(() => [${ps}, page.querySelectorAll('p')[1].querySelectorAll('.mf').length, T.chips().length])`, [['«City»', 'a«City»b'], 1, 2]);
  });

  await step('tracked paste of a chip', async () => {
    await ev(`T.open('<p>«City»</p><p>ab</p>').then(() => { const r = document.createRange(); r.selectNode(page.querySelector('.mf')); getSelection().removeAllRanges(); getSelection().addRange(r); return T.frames(1); })`);
    await press('c', 1, CTRL);
    await ev(`setTracking(true).then(() => T.caretAt(page.querySelectorAll('p')[1].firstChild, 1))`);
    await press('v', 1, CTRL);
    await check('tracked paste: a field inside the insertion', `T.settle().then(() => [${ps}, !!page.querySelector('ins > .mf'), T.chips().length])`, [['«City»', 'a«City»b'], true, 2]);
    await press('z', 1, CTRL);
    await check('tracked paste: one Ctrl+Z', `T.settle().then(() => [${ps}, page.querySelectorAll('ins').length, T.chips().length])`, [['«City»', 'ab'], 0, 1]);
    await ev(`setTracking(false)`);
  });

  await step('long preview value wraps', async () => {
    await ev(`T.recips('long.csv', 'City\\r\\n' + 'word '.repeat(64).trim() + '\\r\\n').then(() => T.open('<p>Dear «City»</p>')).then(() => { setPreview(true, 0); return T.settle(); })`);
    await check('long preview value wraps inside the page', `[page.querySelector('.mf').textContent.length, page.querySelector('.mf').getBoundingClientRect().right <= page.getBoundingClientRect().right + 1]`, [319, true]);
    await ev(`setPreview(false)`);
  });

  await step('windows-1252 CSV', async () => {
    await ev(`T.recips('old.csv', new Uint8Array([...'Name\\r\\nJos\\u00e9\\r\\n'].map(c => c.charCodeAt(0))).buffer)`);
    await check('windows-1252 CSV', `mergeData.records[0].Name`, 'José');
  });

  await step('fields never join across marks and links', async () => {
    await check('across a deletion: no field, nothing lost', `T.open('<p>«A<del>B</del>C»</p>').then(() => [T.chips(), page.querySelector('p').innerHTML])`, [[], '«A<del>B</del>C»']);
    await check('across a footnote reference: no field, nothing lost', `T.open('<p>«x<sup><a href="#fn1" id="fr1">1</a></sup>y»</p>').then(() => [T.chips(), page.querySelector('p').innerHTML])`, [[], '«x<sup><a href="#fn1" id="fr1">1</a></sup>y»']);
    await check('inside a deletion: a field in it', `T.open('<p>a<del>«Ci<b>ty»</b></del></p>').then(() => [T.chips().map(c => c[0]), !!page.querySelector('del .mf')])`, [['City'], true]);
  });

  await step('opened field spans are cleaned', async () => {
    await ev(`T.openFile('t.html', '<p>a <span class="mf" data-field="H"><b>secret</b> text</span></p>')`);
    await check('opened field spans are cleaned', `[T.chips(), page.textContent.includes('secret'), !!page.querySelector('.mf *')]`, [[['H', '«H»', 'false']], false, false]);
  });

  await step('UTF-8 CSV with a literal U+FFFD', async () => {
    await ev(`T.recips('u.csv', 'Name,Note\\r\\nJos\\u00e9,a\\ufffdb\\r\\n')`);
    await check('UTF-8 CSV with a literal U+FFFD keeps José', `[mergeData.records[0].Name, mergeData.records[0].Note]`, ['José', 'a\ufffdb']);
  });

  await step('an empty preview value stays empty', async () => {
    await ev(`T.recips('people.csv', ${JSON.stringify(PEOPLE)}).then(() => T.open('<p>«Zip» x</p>')).then(() => setPreview(true, 1))`);
    await check('an empty preview value stays empty', `(() => { const c = page.querySelector('.mf'); c.replaceChildren(); chipsFromText(page); const r = [c.textContent, c.childElementCount]; setPreview(false); return r; })()`, ['', 0]);
  });

  // Finish & merge, and fields in a saved .docx.
  const THREE = 'First name,City\r\nAnn,Oslo\r\nBob,Rome\r\nCy,Pisa\r\n';
  const fld = n => `(x => (x.match(/<w:fldSimple[^>]*${n}[^>]*>[\\s\\S]*?<\\/w:fldSimple>/) || [''])[0])`;
  await step('template docx has MERGEFIELD', async () => {
    await ev(`T.recips('people.csv', ${JSON.stringify(PEOPLE)}).then(() => T.open('<p>Dear «First name», <b>«City»</b> <ins data-author="X" data-date="2026-01-01T00:00:00Z">«Zip»</ins> <a href="https://example.test/">«City»</a></p>')).then(() => setPreview(true, 1))
      .then(() => T.capture(() => save('docx'))).then(b => { window.__tdocx = b; setPreview(false); })`);
    const xml = `T.docXml(() => Promise.resolve(__tdocx).then(b => (window.download('x', b))))`;
    await check('template docx has MERGEFIELD', `${xml}.then(x => [x.includes('MERGEFIELD'), x.includes('MERGEFIELD &quot;First name&quot;') || x.includes('MERGEFIELD "First name"'), x.includes('«First name»'), ${fld('First name')}(x).includes('«First name»')])`, [true, true, true, true]);
    await check('a bold field run is bold', `${xml}.then(x => ${fld('City')}(x).includes('<w:b/>'))`, true);
    await check('a field inside an insertion is plain text', `${xml}.then(x => [/<w:ins [^>]*>[\\s\\S]*?«Zip»/.test(x), /MERGEFIELD[^>]*Zip/.test(x)])`, [true, false]);
    await check('preview never saved (.docx)', `${xml}.then(x => [x.includes('Bob'), x.includes('Rome'), x.includes('02134')])`, [false, false, false]);
  });

  await step('other simple fields open as before', async () => {
    await check('other simple fields open as before', `(async () => { await loadScript('vendor/docx.umd.js'); const D = docx;
      const b = await D.Packer.toBlob(new D.Document({ sections: [{ children: [new D.Paragraph({ children: [new D.TextRun('a '), new D.SimpleField(' DATE ', 'cached date'), new D.TextRun(' '), new D.SimpleMailMergeField('City')] })] }] }));
      const p = window.pickFile; window.pickFile = async () => ({ name: 'f.docx', buffer: await b.arrayBuffer() }); try { await openDoc(); } finally { window.pickFile = p; } await T.settle();
      return [page.textContent.includes('cached date'), T.chips().map(c => c[0])]; })()`, [false, ['City']]);
  });

  await step('docx reopen gives chips', async () => {
    await ev(`(async () => { const p = window.pickFile; window.pickFile = async () => ({ name: 'letter.docx', buffer: await __tdocx.arrayBuffer() }); try { await openDoc(); } finally { window.pickFile = p; } await T.settle(); })()`);
    await check('docx reopen gives chips', `[!!page.querySelector('.mf[data-field="First name"]'), !!page.querySelector('.mf[data-field="City"]')]`, [true, true]);
  });

  const merged = `T.docXml(() => mergedDocx())`;
  await step('merged docx', async () => {
    await ev(`T.recips('three.csv', ${JSON.stringify(THREE)}).then(() => { load({ html: '<p>Dear «First name»,</p><p>See you in <b>«City»</b>.</p>', header: 'Letterhead', footer: 'Foot' }); return T.settle(); }).then(() => { setPreview(true, 2); return T.settle(); })`);
    await check('merged docx', `${merged}.then(x => { const s = x.match(/<w:sectPr[\\s\\S]*?<\\/w:sectPr>/g) || []; return [T.saved, s.length, s.filter(p => p.includes('<w:pgNumType w:start="1"/>')).length, s.filter(p => p.includes('w:headerReference') && p.includes('w:footerReference')).length,
      ['Ann', 'Bob', 'Cy', 'Oslo', 'Rome', 'Pisa'].map(v => x.split(v).length - 1), x.includes('MERGEFIELD'), x.includes('«')]; })`,
      ['Document1 — merged.docx', 3, 3, 3, [1, 1, 1, 1, 1, 1], false, false]);
    await check('merged docx: one header and footer part, letters count their own pages', `(async () => { insertPageNumber('bottom', 'right', 'pageof'); await T.settle(); const z = await T.zip(() => mergedDocx()), parts = Object.keys(z.files);
      const foot = await z.file(parts.find(f => /^word\\/footer\\d*\\.xml$/.test(f))).async('string'), x = await z.file('word/document.xml').async('string'), s = x.match(/<w:sectPr[\\s\\S]*?<\\/w:sectPr>/g) || [];
      const ids = s.map(p => (p.match(/w:footerReference [^>]*r:id="(\\w+)"/) || [])[1]);
      return [parts.filter(f => /^word\\/header\\d*\\.xml$/.test(f)).length, parts.filter(f => /^word\\/footer\\d*\\.xml$/.test(f)).length, ids.length === 3 && ids.every(i => i && i === ids[0]), /SECTIONPAGES/.test(foot), /NUMPAGES/.test(foot)]; })()`, [1, 1, true, true, false]);
    await check('merged docx: formatting kept', `${merged}.then(x => /<w:b\\/>[\\s\\S]*?<w:t[^>]*>Oslo</.test(x))`, true);
    await check('merged docx: status line restored', `T.status()`, '3 recipients from three.csv');
    await ev(`setPreview(false)`);
  });

  await step('template untouched', async () => {
    await ev(`T.open('<p>Dear «First name», <del data-author="X">old</del><ins data-author="X">new</ins></p>').then(() => T.stored()).then(s => { window.__before = [templateHTML(page), s, page.innerHTML]; })`);
    await ev(`T.capture(() => mergedDocx()).then(() => T.printed())`);
    await check('template untouched', `T.stored().then(s => [templateHTML(page) === __before[0], s === __before[1], page.innerHTML === __before[2]])`, [true, true, true]);
  });

  await step('tracked resolved', async () => {
    await check('tracked resolved', `${merged}.then(x => [x.includes('new'), x.includes('old'), x.includes('<w:ins'), x.includes('<w:del')])`, [true, false, false, false]);
    await check('tracked resolved in print', `T.printed().then(p => p.text.map(t => [t.includes('new'), t.includes('old')]))`, [[true, false], [true, false], [true, false]]);
  });

  await step('missing field warning', async () => {
    await ev(`T.dialogs(); T.open('<p>«First name» «Phone» «Phone»</p>')`);
    await check('missing field warning', `${merged}.then(x => [T.dialogs(), x.includes('Ann'), x.includes('Phone'), x.includes('«')])`, [['These fields are not in the recipient list: Phone.'], true, false, false]);
    await check('missing field warning in print', `T.printed().then(p => [T.dialogs(), p.text[0].trim()])`, [['These fields are not in the recipient list: Phone.'], 'Ann']);
  });

  await step('markup in values stays text (outputs)', async () => {
    const evil = '<img src=x onerror="window.__x=1">&"';
    await ev(`T.recips('evil.csv', ${JSON.stringify('Name\r\n"' + evil.replace(/"/g, '""') + '"\r\n')}).then(() => T.open('<p>Hi «Name»!</p>'))`);
    await check('markup in values stays text (.docx)', `${merged}.then(x => [x.includes('&lt;img src=x onerror=&quot;window.__x=1&quot;&gt;&amp;&quot;') || x.includes('&lt;img src=x onerror="window.__x=1"&gt;&amp;"'), x.includes('<img')])`, [true, false]);
    await check('markup in values stays text (print)', `T.printed().then(p => T.sleep(200).then(() => [p.text[0], p.imgs, window.__x]))`, ['Hi ' + evil + '!', 0, undefined]);
  });

  await step('print merged', async () => {
    await ev(`T.recips('three.csv', ${JSON.stringify(THREE)}).then(() => T.open('<p>Dear «First name»,</p><p>From «City».</p>'))`);
    await check('print merged', `T.printed().then(p => [p.copies, p.text.map(t => t.replace(/\\s+/g, ' ').trim()), p.breaks.map(b => b === 'page'), p.mprint, p.screen, /margin: 0\\b/.test(p.at)])`,
      [3, ['Dear Ann,From Oslo.', 'Dear Bob,From Rome.', 'Dear Cy,From Pisa.'], [false, true, true], true, 'none', false]);
    await check('print merged: emptied after printing', `[document.getElementById('mergePrint').childElementCount, document.body.classList.contains('mprint'), /margin: 0\\b/.test(document.getElementById('pagecss').textContent)]`, [0, false, true]);
    try { // The real print: Electron's printToPDF fires beforeprint/afterprint like a print does.
      await ev(`(async () => { const p = window.print; window.print = () => { window.__pdf = deskTest.pdf(); }; try { await printMerged(); } finally { window.print = p; } })()`);
      const text = pdfText(Buffer.from(await ev('__pdf'), 'base64')).map(t => t.replace(/\s/g, ''));
      eq('print merged: one PDF page per recipient', text, ['DearAnn,FromOslo.', 'DearBob,FromRome.', 'DearCy,FromPisa.']);
      await check('print merged: screen restored', `T.settle().then(() => [document.getElementById('mergePrint').childElementCount, document.body.classList.contains('mprint'), pager.pages()])`, [0, false, 1]);
    } catch (e) { fails++; console.log(`FAIL print merged PDF — ${e.message.split('\n')[0]}`); }
  });

  await step('each picture stored once', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await ev(`T.recips('three.csv', ${JSON.stringify(THREE)}).then(() => T.open('<p>Dear «First name» <img src="${png}"></p>'))`);
    await check('merged docx: each picture stored once', `T.zip(() => mergedDocx()).then(async z => { const x = await z.file('word/document.xml').async('string'), ids = [...x.matchAll(/r:embed="(\\w+)"/g)].map(m => m[1]);
      return [Object.keys(z.files).filter(f => /^word\\/media\\/./.test(f)).length, ids.length, new Set(ids).size, (x.match(/<w:sectPr/g) || []).length]; })`, [1, 3, 1, 3]);
  });

  await step('a merge locks the page', async () => {
    await ev(`T.dialogs(); T.open('<p>Dear «First name»,</p>')`);
    await check('a merge locks the page, once', `(async () => {
      const p = window.pickFile, d = window.download; let picked = 0, n = 0; window.pickFile = async () => (picked++, new Promise(() => {})); window.download = () => n++;
      try {
        const a = mergedDocx(), b = mergedDocx(), during = [page.isContentEditable, hdr.isContentEditable, ftr.isContentEditable];
        openDoc(); selectRecipients(); newDoc(); const said = T.dialogs();
        await a; await b;
        return [during, said, picked, n, page.isContentEditable, hdr.isContentEditable, ftr.isContentEditable, merging];
      } finally { window.pickFile = p; window.download = d; }
    })()`, [[false, false, false], Array(3).fill('A merge is running. Try again when it has finished.'), 0, 1, true, true, true, '']);
  });

  await step('print fallbacks', async () => {
    await check('print error is shown', `(async () => { const p = window.print; window.print = () => { throw new Error('boom'); }; try { await printMerged(); } finally { window.print = p; } return [T.dialogs(), merging, page.isContentEditable, document.body.classList.contains('mprint')]; })()`,
      [['Could not print the merged letters: boom'], '', true, false]);
    await check('no afterprint: done at the next focus', `(async () => { const p = window.print; window.print = () => {}; let done = false; const run = printMerged().then(() => (done = true));
      try { while (!document.body.classList.contains('mprint')) await T.sleep(10); await T.sleep(100); const before = [done, !!merging]; dispatchEvent(new Event('focus')); await run;
        return [before, merging, page.isContentEditable, document.getElementById('mergePrint').childElementCount]; } finally { window.print = p; } })()`, [[false, true], '', true, 0]);
  });

  await step('5,000 rows merge', async () => {
    const csv = 'First name,City\r\n' + Array.from({ length: 5000 }, (_, i) => `P${i},C${i}`).join('\r\n') + '\r\n';
    await ev(`T.recips('big.csv', ${JSON.stringify(csv)}).then(() => { load({ html: '<p>Dear «First name»,</p><p>We will see you in <b>«City»</b> soon.</p><p>Regards</p>', header: 'Letterhead' }); return T.settle(); })`);
    await check('5,000 rows merge', `(async () => {
      ribbon.show('Mailings'); const st = ribbon.el('mstatus'), seen = new Set(); let probe = null, last = performance.now(), gap = 0;
      const mo = new MutationObserver(() => { if (/^Merging… \\d+ of 5000$/.test(st.textContent)) { seen.add(st.textContent); if (!probe) { const t0 = performance.now(); probe = new Promise(r => setTimeout(() => r(performance.now() - t0), 0)); } } });
      mo.observe(st, { childList: true, characterData: true, subtree: true });
      const iv = setInterval(() => { const n = performance.now(); gap = Math.max(gap, n - last); last = n; }, 20);
      const t0 = performance.now(), x = await T.docXml(() => mergedDocx()), ms = performance.now() - t0;
      clearInterval(iv); mo.disconnect();
      const pr = await probe; console.log('5000 merge ms', Math.round(ms), 'max gap', Math.round(gap), 'probe', Math.round(pr), 'progress', seen.size);
      window.__perf = [Math.round(ms), Math.round(gap), Math.round(pr), seen.size];
      return [ms < 30000, pr < 500, seen.size >= 2, (x.match(/<w:sectPr/g) || []).length, x.includes('P4999'), T.status()];
    })()`, [true, true, true, 5000, true, '5000 recipients from big.csv']);
    console.log('     (ms, max gap ms, probe ms, progress texts):', JSON.stringify(await ev('window.__perf')));
  });

  console.log(fails ? `\n${fails} FAILED` : '\nall mail merge checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
