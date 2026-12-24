// Track changes in Desk Write: drives a running Write window (--remote-debugging-port=9223) over CDP with real keys,
// so beforeinput fires as for a user's typing.
// DESTRUCTIVE: replaces the open document and sets the author in localStorage. Throwaway profile only:
//   DESK_TEST=1 electron . --open=write --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/track-changes-check.js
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

const HELPERS = `
window.T = {
  frames: (n = 2) => new Promise(r => { const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); }),
  async settle() { await T.frames(2); await pager.idle(); },
  async open(html, track = true) { setTracking(false); load({ html }); await T.settle(); page.focus(); if (track) await setTracking(true); },
  caretAt(node, off) { page.focus(); const r = document.createRange(); r.setStart(node, off); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); },
  select(a, ao, b, bo) { page.focus(); const r = document.createRange(); r.setStart(a, ao); r.setEnd(b, bo); getSelection().removeAllRanges(); getSelection().addRange(r); },
  t: n => page.querySelector('p:nth-of-type(' + n + ')').firstChild,
  txt: () => page.textContent,
  marks: () => [...page.querySelectorAll('ins,del')].map(m => m.tagName.toLowerCase() + ':' + m.textContent),
  // The text from the caret to the end of the paragraph.
  after() { const r = getSelection().getRangeAt(0).cloneRange(), p = page.querySelector('p'); r.setEnd(p, p.childNodes.length); return r.toString(); },
  async capture(fn) { const d = window.download; let got; window.download = (n, c) => (got = c); try { await fn(); } finally { window.download = d; } return got; },
  // A minimal .docx around a w:body; rId9 is an external hyperlink.
  async docx(body) {
    await loadScript('vendor/jszip.min.js');
    const z = new JSZip(), x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R = 'http://schemas.openxmlformats.org/';
    z.file('[Content_Types].xml', x + '<Types xmlns="' + R + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    z.file('_rels/.rels', x + '<Relationships xmlns="' + R + 'package/2006/relationships"><Relationship Id="rId1" Type="' + R + 'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    z.file('word/_rels/document.xml.rels', x + '<Relationships xmlns="' + R + 'package/2006/relationships"><Relationship Id="rId9" Type="' + R + 'officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/></Relationships>');
    z.file('word/document.xml', x + '<w:document xmlns:w="' + R + 'wordprocessingml/2006/main" xmlns:r="' + R + 'officeDocument/2006/relationships"><w:body>' + body + '</w:body></w:document>');
    return z.generateAsync({ type: 'arraybuffer' });
  },
  async openBytes(buffer) { await openBytes('t.docx', buffer); await T.settle(); },
  // The open message dialogs' texts; closes them.
  dialogs() { const m = [...document.querySelectorAll('dialog.dlg')].map(d => d.querySelector('.msg')?.textContent || ''); document.querySelectorAll('dialog.dlg').forEach(d => d.close()); return m; },
  revs: () => [...page.querySelectorAll('ins,del')].map(m => [m.tagName.toLowerCase(), m.textContent, m.dataset.author, (m.dataset.date || '').slice(0, 16), m.parentElement.tagName, new RegExp('^' + (m.tagName === 'INS' ? 'Inserted' : 'Deleted') + ' by ' + m.dataset.author + ', .').test(m.title)]),
};
0`;
const before = () => ev(`T.settle().then(() => { window.__before = pager.cleanHTML(page); })`);
const restored = () => `T.settle().then(() => [pager.cleanHTML(page) === __before, T.marks()])`;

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

  await step('one ins per word', async () => {
    await ev(`T.open('<p>Say </p>').then(() => T.caretAt(T.t(1), 4))`);
    await typeKeys('hello');
    await check('one ins per word', `T.settle().then(() => { const i = [...page.querySelectorAll('ins[data-author="Tester"]')]; return [i.map(x => x.textContent), T.txt().replace(/\\u00a0/g, ' '), !isNaN(Date.parse(i[0]?.dataset.date)), /^Inserted by Tester, ./.test(i[0]?.title), tracking()]; })`, [['hello'], 'Say hello', true, true, true]);
  });

  await step('backspace marks', async () => {
    await ev(`T.open('<p>abc</p>').then(() => T.caretAt(T.t(1), 3))`);
    await press('Backspace');
    await check('backspace marks', `T.settle().then(() => [T.txt(), T.marks(), T.after(), /^Deleted by Tester, ./.test(page.querySelector('del')?.title)])`, ['abc', ['del:c'], 'c', true]);
    await press('Backspace');
    await check('backspace again grows the mark', `T.settle().then(() => [T.txt(), T.marks(), T.after()])`, ['abc', ['del:bc'], 'bc']);
  });

  await step('delete own insert', async () => {
    await ev(`T.open('<p>a</p>').then(() => T.caretAt(T.t(1), 1))`);
    await typeKeys('xy'); await press('Backspace');
    await check('delete own insert', `T.settle().then(() => [T.txt(), T.marks()])`, ['ax', ['ins:x']]);
  });

  // Backspacing all the text of your own insertion keeps what else it holds (a picture, a line break).
  const ownInsertKeeps = async (name, put) => {
    await ev(`T.open('<p>a</p>').then(() => T.caretAt(T.t(1), 1))`);
    await typeKeys('Fig'); await put();
    await ev(`T.settle().then(() => { const t = page.querySelector('ins').firstChild; T.caretAt(t, t.length); })`);
    await press('Backspace', 3);
    await check(name, `T.settle().then(() => [T.txt(), !!page.querySelector('ins img, p img'), !!page.querySelector('p br')])`, name.includes('picture') ? ['a', true, false] : ['a', false, true]);
  };
  // As the ribbon's Insert > Pictures or Shift+Enter can leave them, at the end of the insertion.
  await step('own insert keeps a picture', () => ownInsertKeeps('own insert keeps a picture', () => ev(`page.querySelector('ins').append(Object.assign(new Image(), { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }))`)));
  await step('own insert keeps a line break', () => ownInsertKeeps('own insert keeps a line break', () => ev(`page.querySelector('ins').append(document.createElement('br'))`)));

  await step('header redo after a tracked edit', async () => {
    await ev(`T.open('<p>abc</p>').then(() => T.caretAt(T.t(1), 3))`);
    await press('Backspace'); // a tracked edit: our own undo history is not empty
    await ev(`T.settle().then(() => { hdr.innerHTML = 'Head'; hdr.focus(); const r = document.createRange(); r.setStart(hdr.firstChild, 4); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); })`);
    await typeKeys('er');
    await press('z', 1, CTRL); await ev('T.settle()');
    const undone = await ev('hdr.textContent');
    await press('y', 1, CTRL);
    await check('header redo after a tracked edit', `T.settle().then(() => [${JSON.stringify(undone)} !== 'Header', hdr.textContent])`, [true, 'Header']);
    await ev(`hdr.innerHTML = ''`);
  });

  await step('type over selection', async () => {
    await ev(`T.open('<p>abcd</p>').then(() => T.select(T.t(1), 1, T.t(1), 3))`);
    await press('Z');
    await check('type over selection', `T.settle().then(() => [T.txt(), T.marks()])`, ['abcZd', ['del:bc', 'ins:Z']]);
  });

  await step('cut and paste', async () => {
    await ev(`T.open('<p>abcd</p>').then(() => T.select(T.t(1), 1, T.t(1), 3))`);
    await press('x', 1, CTRL);
    await check('cut marks deleted', `T.settle().then(() => [T.txt(), T.marks()])`, ['abcd', ['del:bc']]);
    await ev(`T.caretAt(page.firstChild, page.firstChild.childNodes.length)`);
    await press('v', 1, CTRL);
    await check('paste marks inserted', `T.settle().then(() => [T.txt(), T.marks()])`, ['abcdbc', ['del:bc', 'ins:bc']]);
  });

  await step('across paragraphs', async () => {
    await ev(`T.open('<p>abc</p><p>def</p>').then(() => T.select(T.t(1), 1, T.t(2), 2))`);
    await press('Delete');
    await check('across paragraphs', `T.settle().then(() => [T.txt(), T.marks(), page.querySelectorAll('p').length])`, ['abcdef', ['del:bc', 'del:de'], 2]);
  });

  // a<del>b</del><ins>X</ins>c, made by typing over b.
  const typedOver = async () => { await ev(`T.open('<p>abc</p>').then(() => T.select(T.t(1), 1, T.t(1), 2))`); await press('X'); await before(); };
  await step('accept at cursor', async () => {
    await ev(`T.open('<p>abc</p>').then(() => T.caretAt(T.t(1), 2))`); await press('Backspace'); await before();
    await ev(`(() => { const d = page.querySelector('del'); T.caretAt(d.firstChild, 1); acceptChanges(false); })()`);
    await check('accept at cursor', `T.settle().then(() => [T.txt(), T.marks()])`, ['ac', []]);
    await press('z', 1, CTRL); await check('accept at cursor: Ctrl+Z restores', restored(), [true, ['del:b']]);
  });
  await step('reject at cursor', async () => {
    await ev(`T.open('<p>ac</p>').then(() => T.caretAt(T.t(1), 1))`); await press('b'); await before();
    await ev(`(() => { const i = page.querySelector('ins'); T.caretAt(i.firstChild, 1); rejectChanges(false); })()`);
    await check('reject at cursor', `T.settle().then(() => [T.txt(), T.marks()])`, ['ac', []]);
    await press('z', 1, CTRL); await check('reject at cursor: Ctrl+Z restores', restored(), [true, ['ins:b']]);
  });
  await step('accept all', async () => {
    await typedOver(); await ev(`acceptChanges(true)`);
    await check('accept all', `T.settle().then(() => [T.txt(), T.marks()])`, ['aXc', []]);
    await press('z', 1, CTRL); await check('accept all: Ctrl+Z restores', restored(), [true, ['del:b', 'ins:X']]);
  });
  await step('reject all', async () => {
    await typedOver(); await ev(`rejectChanges(true)`);
    await check('reject all', `T.settle().then(() => [T.txt(), T.marks()])`, ['abc', []]);
    await press('z', 1, CTRL); await check('reject all: Ctrl+Z restores', restored(), [true, ['del:b', 'ins:X']]);
    await press('y', 1, CTRL); await check('reject all: Ctrl+Y redoes', `T.settle().then(() => [T.txt(), T.marks()])`, ['abc', []]);
  });

  await step('undo tracked delete', async () => {
    await ev(`T.open('<p>abc</p>').then(() => T.caretAt(T.t(1), 3))`); await before();
    await press('Backspace'); await ev('T.settle()');
    await press('z', 1, CTRL);
    await check('undo tracked delete', restored(), [true, []]);
  });

  await step('undo in order with native edits', async () => {
    await ev(`T.open('<p>abc</p>').then(() => T.caretAt(T.t(1), 3))`); await before();
    await press('Backspace'); await ev(`T.settle().then(() => { window.__mid = pager.cleanHTML(page); T.caretAt(T.t(1), 0); })`);
    await press('Enter'); // native: paragraph structure is not tracked
    await press('z', 1, CTRL); await check('first Ctrl+Z undoes the Enter', `T.settle().then(() => pager.cleanHTML(page) === __mid)`, true);
    await press('z', 1, CTRL); await check('second Ctrl+Z undoes the tracked delete', restored(), [true, []]);
  });

  await step('undo and redo a typed word', async () => {
    await ev(`T.open('<p>Say it</p>').then(() => T.caretAt(T.t(1), 4))`); await before();
    await typeKeys('hey'); await ev(`T.settle().then(() => { window.__after = pager.cleanHTML(page); })`);
    await press('z', 1, CTRL); await press('z', 1, CTRL);
    await check('undo a typed word: two steps', restored(), [true, []]);
    await press('y', 1, CTRL); await press('y', 1, CTRL);
    await check('redo a typed word', `T.settle().then(() => [pager.cleanHTML(page) === __after, T.marks()])`, [true, ['ins:hey']]);
  });

  // Typed at a person's pace with tracking off: newer engines give every letter its own browser undo step once the
  // page changes between keys; Write still undoes the word in one go, redoes it in one, and keeps two places apart.
  await step('undo a word typed at human speed', async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const pace = async s => { for (const c of s) { await press(c); await sleep(120); } await sleep(400); };
    const txt = `T.settle().then(() => pager.cleanText(page).trim())`;
    await ev(`T.open('<p>Say it</p>', false).then(() => T.caretAt(T.t(1), 4))`);
    await pace('hello');
    await press('z', 1, CTRL);
    await check('one Ctrl+Z takes back the whole word', txt, 'Say it');
    await press('y', 1, CTRL);
    await check('one Ctrl+Y puts it back', txt, 'Say helloit');
    await ev(`T.caretAt(T.t(1), 0)`); await pace('Oh ');
    await press('z', 1, CTRL);
    await check('typing in another place is its own step', txt, 'Say helloit');
    await press('z', 1, CTRL);
    await check('…and the first word comes off after it', txt, 'Say it');
  });

  await step('off keeps marks', async () => {
    await typedOver(); await ev(`setTracking(false); T.caretAt(T.t(1), 1)`);
    await press('q');
    await check('off keeps marks', `T.settle().then(() => [T.txt(), T.marks(), tracking()])`, ['aqbXc', ['del:b', 'ins:X'], false]);
  });

  await step('backspace at page edge', async () => {
    await ev(`(async () => {
      await T.open(Array.from({ length: 90 }, (_, i) => '<p>Paragraph ' + i + ' with some words in it.</p>').join(''));
      const p = [...page.querySelectorAll('p')].find(p => pager.sheetOf(p.firstChild, 0) === 1);
      window.__n = [pager.pages(), page.querySelectorAll('p').length, T.txt()];
      T.caretAt(p.firstChild, 0);
    })()`);
    await press('Backspace');
    await check('backspace at page edge', `T.settle().then(() => [pager.pages() === __n[0], page.querySelectorAll('p').length === __n[1], T.txt() === __n[2], T.marks()])`, [true, true, true, []]);
  });

  await step('delete across a page split', async () => {
    await ev(`(async () => {
      await T.open('<p>' + Array.from({ length: 4000 }, (_, i) => 'word' + i).join(' ') + '</p>');
      const g = page.querySelector('span.pg'), a = g.previousSibling, b = g.nextSibling;
      window.__cut = a.data.slice(-10) + b.data.slice(0, 10); window.__txt = T.txt(); window.__pages = pager.pages();
      T.select(a, a.length - 10, b, 10); window.__before = pager.cleanHTML(page);
    })()`);
    await press('Delete');
    await check('delete across a page split', `T.settle().then(() => [T.txt() === __txt, [...page.querySelectorAll('del')].map(d => d.textContent).join('') === __cut, pager.pages() === __pages, (pager.cleanHTML(page).match(/<del/g) || []).length])`, [true, true, true, 1]);
    await press('z', 1, CTRL); await check('delete across a page split: Ctrl+Z restores', restored(), [true, []]);
  });

  await step('ribbon toggle', async () => {
    await ev(`T.open('<p>a</p>')`);
    await check('ribbon toggle', `(() => { ribbon.show('Review'); const on = ribbon.el('track').classList.contains('on'); setTracking(false); return [on, ribbon.el('track').classList.contains('on')]; })()`, [true, false]);
  });

  await step('plain text skips deletions', async () => {
    await ev(`T.open('<p>abc</p>').then(() => T.caretAt(T.t(1), 3))`); await press('Backspace');
    await check('plain text skips deletions', `T.settle().then(() => T.capture(() => save('txt'))).then(t => t.trim())`, 'ab');
  });

  const rev = (k, a, d) => `<w:${k} w:id="${a.length}" w:author="${a}" w:date="${d}:00Z">`;
  await step('docx round trip', async () => {
    await ev(`T.open('<p>a<ins data-author="Ann" data-date="2026-01-02T03:04:05.678Z">bb</ins>c<del data-author="Bob" data-date="2026-02-03T04:05:06.000Z">d<b>d</b></del>e</p>', false)`);
    await check('docx round trip', `docxBlob().then(async b => { window.__docx = await b.arrayBuffer(); await T.openBytes(__docx); return [T.txt(), T.revs(), T.dialogs()]; })`,
      ['abbcdde', [['ins', 'bb', 'Ann', '2026-01-02T03:04', 'P', true], ['del', 'dd', 'Bob', '2026-02-03T04:05', 'P', true]], []]);
    // The <b> splits the deletion into two runs: two w:del, one revision each.
    await check('docx xml', `JSZip.loadAsync(__docx).then(z => z.file('word/document.xml').async('string')).then(x => [(x.match(/<w:ins /g) || []).length, (x.match(/<w:del /g) || []).length, (x.match(/<w:ins [^>]*w:author="Ann"/g) || []).length, (x.match(/<w:del [^>]*w:author="Bob"/g) || []).length, [...x.matchAll(/<w:delText[^>]*>([^<]*)/g)].map(m => m[1]).join(''), /1a7f37|cf222e|<w:u |<w:strike\\/>|<w:strike w:val="true"/.test(x)])`,
      [1, 2, 1, 2, 'dd', false]);
  });

  await step('opened revisions', async () => {
    await ev(`T.docx('<w:p><w:r><w:t xml:space="preserve">one </w:t></w:r>${rev('ins', 'Ann', '2026-03-04T05:06')}<w:r><w:t>two</w:t></w:r></w:ins>${rev('del', 'Bob', '2026-03-05T06:07')}<w:r><w:rPr><w:b/></w:rPr><w:delText xml:space="preserve"> three</w:delText></w:r></w:del></w:p><w:p><w:hyperlink r:id="rId9"><w:r><w:t xml:space="preserve">link </w:t></w:r>${rev('ins', 'Cy', '2026-03-06T07:08')}<w:r><w:t>new</w:t></w:r></w:ins>${rev('del', 'Dee', '2026-03-07T08:09')}<w:r><w:delText>old</w:delText></w:r></w:del></w:hyperlink></w:p>').then(T.openBytes)`);
    await check('opened revisions', `[T.txt(), T.revs(), page.querySelector('del strong')?.textContent, page.querySelector('a')?.textContent, T.dialogs()]`,
      ['one two threelink newold', [['ins', 'two', 'Ann', '2026-03-04T05:06', 'P', true], ['del', ' three', 'Bob', '2026-03-05T06:07', 'P', true], ['ins', 'new', 'Cy', '2026-03-06T07:08', 'A', true], ['del', 'old', 'Dee', '2026-03-07T08:09', 'A', true]], ' three', 'link newold', []]);
  });

  await step('unsupported revision', async () => {
    await ev(`T.docx('<w:p><w:r><w:rPr><w:b/><w:rPrChange w:id="1" w:author="Ann" w:date="2026-03-04T05:06:00Z"><w:rPr/></w:rPrChange></w:rPr><w:t>bold text</w:t></w:r></w:p>').then(T.openBytes)`);
    await check('unsupported revision', `(() => { const m = T.dialogs(); return [T.txt(), T.revs(), m.length, /cannot show as changes/.test(m[0])]; })()`, ['bold text', [], 1, true]);
  });

  await step('moved text once', async () => {
    await ev(`T.docx('<w:p><w:moveFrom w:id="1" w:author="Ann" w:date="2026-03-04T05:06:00Z"><w:r><w:delText>moved</w:delText></w:r></w:moveFrom><w:r><w:t xml:space="preserve"> stay </w:t></w:r><w:moveTo w:id="2" w:author="Ann" w:date="2026-03-04T05:06:00Z"><w:r><w:t>moved</w:t></w:r></w:moveTo>${rev('ins', 'Bob', '2026-03-05T06:07')}<w:r><w:t>new</w:t></w:r></w:ins></w:p>').then(T.openBytes)`);
    await check('moved text once', `(() => { const m = T.dialogs(); return [(T.txt().match(/moved/g) || []).length, T.marks(), m.length, /cannot show as changes/.test(m[0])]; })()`, [1, ['ins:new'], 1, true]);
    await ev(`T.docx('<w:p><w:moveFrom w:id="1" w:author="Ann" w:date="2026-03-04T05:06:00Z"><w:r><w:delText>moved</w:delText></w:r></w:moveFrom><w:r><w:t xml:space="preserve"> stay </w:t></w:r><w:moveTo w:id="2" w:author="Ann" w:date="2026-03-04T05:06:00Z"><w:r><w:t>moved</w:t></w:r></w:moveTo></w:p>').then(T.openBytes)`);
    await check('moved text once, no other revisions', `(() => { const m = T.dialogs(); return [T.txt(), T.marks(), m.length]; })()`, [' stay moved', [], 1]);
  });

  await step('malformed docx', async () => {
    await ev(`T.open('<p>before</p>', false).then(() => T.docx('<w:p>${rev('ins', 'Ann', '2026-03-04T05:06')}<w:r><w:t>kept</w:t></w:r></w:ins></w:p><w:p><w:r><w:t>after &nope;</w:t></w:r></w:p>')).then(T.openBytes)`);
    await check('malformed docx', `(() => { const m = T.dialogs(); return [T.txt(), m.length, /^Could not open the file/.test(m[0])]; })()`, ['before', 1, true]);
  });

  await step('no revisions', async () => {
    await ev(`(async () => {
      await loadScript(MAMMOTH); const b = await T.docx('<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">plain </w:t></w:r><w:hyperlink r:id="rId9"><w:r><w:t>link</w:t></w:r></w:hyperlink></w:p><w:p><w:r><w:t>two</w:t></w:r></w:p>');
      load({ html: cleanHtml((await mammoth.convertToHtml({ arrayBuffer: b })).value) }); await T.settle(); window.__plain = pager.cleanHTML(page);
      await T.openBytes(b);
    })()`);
    await check('no revisions', `[pager.cleanHTML(page) === __plain, /<strong>plain/.test(__plain), T.dialogs()]`, [true, true, []]);
  });

  await ev(`setTracking(false)`);
  console.log(fails ? `\n${fails} FAILED` : '\nall track changes checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
