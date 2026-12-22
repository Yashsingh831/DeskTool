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
    try { await Promise.race([selectRecipients(), new Promise(r => { const t = setInterval(() => document.querySelector('dialog.dlg') && (clearInterval(t), r()), 20); })]); } finally { window.pickFile = p; }
  },
  async openFile(name, text) { const p = window.pickFile; window.pickFile = async () => ({ name, buffer: new TextEncoder().encode(text).buffer }); try { await openDoc(); } finally { window.pickFile = p; } await T.settle(); },
  chips: () => [...page.querySelectorAll('.mf')].map(m => [m.dataset.field, m.textContent, m.getAttribute('contenteditable')]),
  status() { ribbon.show('Mailings'); return ribbon.el('mstatus').textContent; },
  dialogs() { const m = [...document.querySelectorAll('dialog.dlg')].map(d => d.querySelector('.msg')?.textContent || ''); document.querySelectorAll('dialog.dlg').forEach(d => d.close()); return m; },
  async capture(fn) { const d = window.download; let got; window.download = (n, c) => (got = c); try { await fn(); } finally { window.download = d; } return got; },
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
    await check('disabled with no recipients', `(() => { const d = mergeData; mergeData = null; updateState(); const r = [ribbon.el('mfield').disabled, ribbon.el('mpreview').disabled]; mergeData = d; updateState(); return r; })()`, [true, true]);
    await check('Finish is not ready yet', `ribbon.el('mfinish').disabled`, true);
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

  console.log(fails ? `\n${fails} FAILED` : '\nall mail merge checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
