// Citations & bibliography in Desk Write (References tab): drives a running Write window (--remote-debugging-port=9223)
// over CDP with real keys.
// DESTRUCTIVE: replaces the open document and its autosave. Throwaway profile only:
//   DESK_TEST=1 electron . --open=write --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/write-cite-check.js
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

const W = (tag, last, first, year, title, type = 'Book', more = {}) => ({ tag, type, roles: { Author: { people: [{ last, first, middle: '' }] } }, fields: { Title: title, Year: year, ...more } });
const WALKER = W('Wal17', 'Walker', 'Matthew', '2017', 'Why we sleep', 'Book', { City: 'New York', Publisher: 'Scribner' });
const SMITH = W('Smi20', 'Smith', 'Anna', '2020', 'Sleep and memory', 'JournalArticle', { JournalName: 'Sleep', Volume: '4', Pages: '1-9' });
const ADAMS = W('Ada99', 'Adams', 'Zoe', '1999', 'Zebra dreams');
const HELPERS = `
window.T = {
  frames: (n = 2) => new Promise(r => { const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); }),
  sleep: ms => new Promise(r => setTimeout(r, ms)),
  async settle() { await T.frames(2); await pager.idle(); },
  // A document with these sources and style; the caret at the end of the first paragraph.
  async open(html, sources = [], style = 'apa', track = false) { setTracking(false); document.querySelectorAll('dialog').forEach(d => d.close()); load({ html, sources, citeStyle: style }); await T.settle(); page.focus(); if (track) await setTracking(true); },
  async caretAt(node, off) { page.focus(); const r = document.createRange(); r.setStart(node, off); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); },
  async caretAfter(node) { page.focus(); const r = document.createRange(); r.setStartAfter(node); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); },
  cites: () => [...page.querySelectorAll('span.cite')].map(c => c.textContent),
  bib: () => { const b = page.querySelector('div.bib'); return b ? [b.querySelector('h1')?.textContent, ...[...b.querySelectorAll(':scope > p')].map(p => p.textContent)] : null; },
  async dlg() { for (let i = 0; i < 200; i++) { const d = [...document.querySelectorAll('dialog[open]')].at(-1); if (d) return d; await T.sleep(10); } throw new Error('no dialog'); },
  set(el, v) { if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); },
  // Fills the open source form: { type, authors: [[last, first]], corp, fields: { Title… }, tag } and presses OK.
  async source(o) {
    const d = await T.dlg(), q = s => d.querySelector(s);
    if (o.type) T.set(q('select[name=type]'), o.type);
    (o.authors || []).forEach(([last, first], i) => {
      if (!q('[name="Author.' + i + '.last"]')) [...d.querySelectorAll('button')].find(b => b.textContent === 'Add author').click();
      T.set(q('[name="Author.' + i + '.last"]'), last); T.set(q('[name="Author.' + i + '.first"]'), first || '');
    });
    if (o.corp != null) T.set(q('[name="Author.corp"]'), o.corp);
    for (const [k, v] of Object.entries(o.fields || {})) T.set(q('[name="' + k + '"]'), v);
    if (o.tag != null) T.set(q('[name=tag]'), o.tag);
    q('.primary').click(); await T.sleep(20);
    return d.open ? d.querySelector('.err')?.textContent : '';
  },
  async askOk(vals) { const d = await T.dlg(); for (const [k, v] of Object.entries(vals)) T.set(d.querySelector('[name="' + k + '"]'), v); d.querySelector('.primary').click(); await T.settle(); },
  dialogs() { const m = [...document.querySelectorAll('dialog[open]')].map(d => d.querySelector('.msg')?.textContent || ''); document.querySelectorAll('dialog').forEach(d => d.close()); return m; },
  async capture(fn) { const d = window.download; let got; window.download = (n, c) => ((got = c), (T.saved = n)); try { await fn(); } finally { window.download = d; } return got; },
  async docXml(fn) { await loadScript('vendor/jszip.min.js'); return (await JSZip.loadAsync(await T.capture(fn))).file('word/document.xml').async('string'); },
  async printed() { const p = window.print, box = document.getElementById('mergePrint'); let got; window.print = () => { got = [...box.children].map(c => c.textContent); dispatchEvent(new Event('afterprint')); }; try { await printMerged(); } finally { window.print = p; } return got; },
  copy() { const dt = new DataTransfer(); page.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return [dt.getData('text/html'), dt.getData('text/plain')]; },
  async stored() { autosave(); await T.sleep(700); return localStorage.getItem(KEY); },
  // .docx files built here (fixtures modelled on Word-made files): body XML and extra parts { 'customXml/item1.xml': xml }.
  async docx(body, files = {}) {
    await loadScript('vendor/jszip.min.js');
    const z = new JSZip(), hdr = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const items = Object.keys(files).filter(n => /^customXml\\/item\\d+\\.xml$/.test(n));
    z.file('[Content_Types].xml', hdr + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + items.map(n => '<Override PartName="/' + n.replace('item', 'itemProps') + '" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>').join('') + '</Types>');
    z.file('_rels/.rels', hdr + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/officeDocument" Target="word/document.xml"/></Relationships>');
    z.file('word/_rels/document.xml.rels', hdr + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + items.map((n, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + R + '/customXml" Target="../' + n + '"/>').join('') + '</Relationships>');
    z.file('word/document.xml', hdr + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '<w:sectPr/></w:body></w:document>');
    for (const n of items) {
      z.file(n.replace('item', 'itemProps'), hdr + '<ds:datastoreItem ds:itemID="{076C3348-07A2-40F2-BEDB-0F8DAB4907AC}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"/></ds:schemaRefs></ds:datastoreItem>');
      z.file(n.replace('customXml/', 'customXml/_rels/') + '.rels', hdr + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/customXmlProps" Target="' + n.split('/')[1].replace('item', 'itemProps') + '"/></Relationships>');
    }
    for (const [n, v] of Object.entries(files)) z.file(n, v);
    return z.generateAsync({ type: 'arraybuffer' });
  },
  async openDocx(buf) { const p = window.pickFile; window.pickFile = async () => ({ name: 'f.docx', buffer: buf }); try { await openDoc(); } finally { window.pickFile = p; } await T.settle(); },
  async saveBuf() { return (await T.capture(() => saveDocx())).arrayBuffer(); },
  async zip(buf) { await loadScript('vendor/jszip.min.js'); return JSZip.loadAsync(buf); },
  xml: s => new DOMParser().parseFromString(s, 'application/xml'),
  state: () => [[...page.querySelectorAll('span.cite')].map(c => [c.dataset.tags, c.dataset.pages || '', c.dataset.hide || '', c.textContent]), JSON.stringify(citeSources), citeStyle, T.bib()],
  // Every relationship's target exists, every part has a content type, every XML part parses.
  async zipSound(z) {
    const bad = [], names = Object.keys(z.files).filter(n => !z.files[n].dir), ct = T.xml(await z.file('[Content_Types].xml').async('string'));
    const defs = [...ct.getElementsByTagName('Default')].map(d => d.getAttribute('Extension').toLowerCase()), ovs = [...ct.getElementsByTagName('Override')].map(o => o.getAttribute('PartName'));
    for (const n of names) {
      if (n !== '[Content_Types].xml' && !ovs.includes('/' + n) && !defs.includes(n.split('.').pop().toLowerCase())) bad.push('type:' + n);
      if (/\\.(xml|rels)$/.test(n) && T.xml(await z.file(n).async('string')).getElementsByTagName('parsererror').length) bad.push('parse:' + n);
      if (!n.endsWith('.rels')) continue;
      const base = n.replace(/_rels\\/[^/]*$/, '');
      for (const r of T.xml(await z.file(n).async('string')).getElementsByTagName('Relationship')) {
        if (r.getAttribute('TargetMode') === 'External') continue;
        const parts = (base + r.getAttribute('Target')).split('/'), out = [];
        for (const x of parts) x === '..' ? out.pop() : out.push(x);
        if (!z.file(out.join('/').replace(/^\\//, ''))) bad.push('rel:' + n + '>' + r.getAttribute('Target'));
      }
    }
    return bad;
  },
  paste(html, text = '') { const dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', text); page.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', dataTransfer: dt, cancelable: true, bubbles: true })); return T.settle(); },
  selectNode(n) { const r = document.createRange(); r.selectNodeContents(n); getSelection().removeAllRanges(); getSelection().addRange(r); return T.frames(1); },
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
  await ev(`localStorage.setItem('desk.author', 'Tester'); setWeb(false); setZoom(100); load({})`); // not the autosave of an earlier run
  const step = async (name, fn) => { try { await fn(); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
  const J = JSON.stringify;

  await step('ribbon group', async () => {
    await check('ribbon group', `(() => { ribbon.show('References'); const g = [...document.querySelectorAll('.ribbon .group')].find(g => g.querySelector('.gname').textContent === 'Citations & Bibliography'); if (!g) return null;
      const s = g.querySelector('select'); return [[...g.querySelectorAll('button')].map(b => b.querySelector('span:not(.ic):not(.caret)').textContent), s.options.length, s.value, s.selectedOptions[0].textContent, [...s.options].filter(o => o.disabled).length, s.title]; })()`,
      [['Insert citation', 'Manage sources', 'Bibliography'], 12, 'apa', 'APA (7th)', 0, 'Citation style']);
  });

  await step('new source and citation', async () => {
    await ev(`T.open('<p>See .</p>').then(() => T.caretAt(page.querySelector('p').firstChild, 4))`);
    await ev(`citeMenu().find(i => i[0] === 'Add new source…')[1](); T.source({ authors: [['Walker', 'Matthew']], fields: { Title: 'Why we sleep', Year: '2017' } }).then(() => T.settle())`);
    await check('new source cites (Walker, 2017)', `[T.cites(), page.querySelectorAll('span.cite').length, page.querySelector('span.cite').getAttribute('contenteditable'), page.querySelector('span.cite').dataset.tags, citeSources.map(s => s.tag), page.querySelector('p').textContent]`,
      [['(Walker, 2017)'], 1, 'false', 'Wal17', ['Wal17'], 'See (Walker, 2017).']);
    await ev(`T.caretAfter(page.querySelector('span.cite'))`);
    await press('Backspace');
    await check('Backspace removes it whole', `T.settle().then(() => [T.cites(), page.querySelector('p').textContent])`, [[], 'See .']);
    await press('z', 1, CTRL);
    await check('Ctrl+Z restores it in one step', `T.settle().then(() => [T.cites(), page.querySelector('p').textContent])`, [['(Walker, 2017)'], 'See (Walker, 2017).']);
    await check('Ctrl+Z after an insert removes it', `T.open('<p>See .</p>', ${J([WALKER])}).then(() => T.caretAt(page.querySelector('p').firstChild, 4)).then(() => { insertCitation(['Wal17']); return T.settle(); }).then(() => { exec('undo'); return T.settle(); }).then(() => [T.cites(), page.textContent])`, [[], 'See .']);
  });

  await step('source form rules', async () => {
    await ev(`T.open('<p>x</p>')`);
    await ev(`window.__f = sourceForm(null); 0`);
    await check('no title and no author is refused', `T.source({ fields: { Year: '2001' } })`, 'Add a title or an author.');
    await check('corporate author is enough', `T.source({ corp: 'World Health Organization', fields: { Year: '2001' } }).then(e => __f).then(s => [s.tag, s.roles.Author, s.fields])`, ['Wor01', { corporate: 'World Health Organization' }, { Year: '2001' }]);
    await check('type change shows its fields', `(async () => { sourceForm(null); const d = await T.dlg(); T.set(d.querySelector('select[name=type]'), 'JournalArticle'); const r = [!!d.querySelector('[name=JournalName]'), !!d.querySelector('[name=Publisher]'), d.querySelector('[name=tag]').tagName]; d.close();
      sourceForm(Cite.cleanSource(${J(WALKER)})); const e = await T.dlg(); r.push(e.querySelector('[name=tag]').readOnly, e.querySelector('[name=tag]').value); e.close(); return r; })()`, [true, false, 'SELECT', true, 'Wal17']);
    await check('tags stay unique', `(async () => { citeSources = [Cite.cleanSource(${J(WALKER)})]; const f = sourceForm(null); await T.source({ authors: [['Walker', 'M']], fields: { Title: 'Other', Year: '2017' } }); return (await f).tag; })()`, 'Wal17a');
  });

  const atP = `T.caretAt(page.querySelector('p').firstChild, 4)`;
  await step('edit citation', async () => {
    await ev(`T.open('<p>See .</p>', ${J([WALKER, SMITH])}).then(() => ${atP}).then(() => { insertCitation(['Wal17']); return T.settle(); })`);
    await ev(`editCitation(page.querySelector('span.cite')); T.askOk({ pages: '23' })`);
    await check('pages', `T.cites()`, ['(Walker, 2017, p. 23)']);
    await ev(`editCitation(page.querySelector('span.cite')); T.askOk({ pages: '', add: 'Smi20' })`);
    await check('second source', `[T.cites(), page.querySelector('span.cite').dataset.tags]`, [['(Walker, 2017; Smith, 2020)'], 'Wal17 Smi20']);
    await press('z', 1, CTRL);
    await check('Ctrl+Z undoes the edit', `T.settle().then(() => T.cites())`, ['(Walker, 2017, p. 23)']);
    await ev(`T.open('<p>See .</p>', ${J([WALKER])}).then(() => ${atP}).then(() => { insertCitation(['Wal17']); return T.settle(); }).then(() => { editCitation(page.querySelector('span.cite')); return T.askOk({ a: true }); })`);
    await check('hide author', `[T.cites(), page.querySelector('span.cite').dataset.hide]`, [['(2017)'], 'a']);
  });

  const ieeeDoc = `T.open('<p>A .</p><p>B .</p><p>end</p>', ${J([WALKER, SMITH])}).then(async () => {
    await T.caretAt(page.querySelectorAll('p')[0].firstChild, 2); insertCitation(['Wal17']); await T.settle();
    await T.caretAt(page.querySelectorAll('p')[1].firstChild, 2); insertCitation(['Smi20']); await T.settle();
    await T.caretAt(page.querySelectorAll('p')[2].firstChild, 3); insertBibliography(); await T.settle(); })`;
  await step('style change', async () => {
    await ev(ieeeDoc);
    await check('APA first', `[T.cites(), T.bib()[0], T.bib().length]`, [['(Walker, 2017)', '(Smith, 2020)'], 'References', 3]);
    await ev(`(() => { ribbon.show('References'); const s = [...document.querySelectorAll('.ribbon select')].find(s => s.title === 'Citation style'); T.set(s, 'ieee'); page.focus(); return T.settle(); })()`);
    await check('IEEE rewrites citations and bibliography', `[T.cites(), T.bib().map(t => t.slice(0, 4)), citeStyle]`, [['[1]', '[2]'], ['Bibl', '[1] ', '[2] '], 'ieee']);
    await press('z', 1, CTRL);
    await check('one Ctrl+Z returns to APA', `T.settle().then(() => [T.cites(), T.bib()[0], citeStyle, [...document.querySelectorAll('.ribbon select')].find(s => s.title === 'Citation style').value])`, [['(Walker, 2017)', '(Smith, 2020)'], 'References', 'apa', 'apa']);
  });

  await step('bibliography', async () => {
    await ev(`T.open('<p>Text</p><p>end</p>', ${J([WALKER, SMITH])}).then(() => T.caretAt(page.querySelectorAll('p')[1].firstChild, 3)).then(() => { insertBibliography(); return T.settle(); })`);
    await check('bibliography inserts heading and every source', `[T.bib(), page.querySelector('div.bib').getAttribute('contenteditable')]`,
      [['References', 'Smith, A. (2020). Sleep and memory. Sleep, 4, 1-9.', 'Walker, M. (2017). Why we sleep. Scribner.'], 'false']);
    await ev(`(() => { const s = citeSources.find(s => s.tag === 'Wal17'); const f = sourceForm(s); return T.source({ fields: { Title: 'Why we dream' } }).then(() => f).then(n => { citeSources[citeSources.indexOf(s)] = n; sourcesChanged(); return T.settle(); }); })()`);
    await check('editing a source updates it', `T.bib()[2]`, 'Walker, M. (2017). Why we dream. Scribner.');
    await ev(`T.caretAt(page.querySelector('p').firstChild, 0).then(() => { insertBibliography(); return T.settle(); })`);
    await check('inserting again moves it', `[page.querySelectorAll('div.bib').length, page.firstElementChild.className, T.bib().length]`, [1, 'bib', 3]);
    await check('in a list: after it, not inside', `T.open('<ul><li>one</li><li>two</li></ul>', ${J([WALKER])}).then(() => T.caretAt(page.querySelector('li').firstChild, 1)).then(() => { insertBibliography(); return T.settle(); }).then(() => [page.querySelector('div.bib').parentNode === page, page.querySelector('div.bib').previousElementSibling.tagName, page.querySelectorAll('li').length])`, [true, 'UL', 2]);
    await check('mid-paragraph: between its halves', `T.open('<p>abcd</p>', ${J([WALKER])}).then(() => T.caretAt(page.querySelector('p').firstChild, 2)).then(() => { insertBibliography(); return T.settle(); }).then(() => [...page.children].filter(e => !pager.isGap(e)).map(e => e.tagName + ':' + (e.className || e.textContent)))`, ['P:ab', 'DIV:bib', 'P:cd']);
    await check('no sources: a note', `T.open('<p>x</p>').then(() => T.caretAt(page.querySelector('p').firstChild, 1)).then(() => { insertBibliography(); return T.settle(); }).then(() => T.bib())`, ['References', 'There are no sources in the document.']);
  });

  await step('missing source and placeholder', async () => {
    await ev(`T.open('<p>See <span class="cite" contenteditable="false" data-tags="Gho99">old</span>.</p>')`);
    await check('a missing source shows its tag', `T.cites()`, ['(Gho99)']);
    await ev(`T.caretAt(page.querySelector('p').lastChild, 1).then(() => { citeMenu().find(i => i[0] === 'Add new source…')[1](); return T.source({ authors: [['Ghost', 'G']], fields: { Title: 'Boo', Year: '1999' }, tag: 'Gho99' }); }).then(() => T.settle())`);
    await check('Add new source with that tag reconnects it', `[T.cites(), citeSources.map(s => s.tag)]`, [['(Ghost, 1999)'], ['Gho99']]);
    await ev(`T.open('<p>See .</p>', ${J([WALKER])}).then(() => ${atP}).then(() => { citeMenu().find(i => i[0] === 'Add new placeholder…')[1](); return T.askOk({}); }).then(() => T.caretAt(page.querySelector('p').lastChild, 1)).then(() => { insertBibliography(); return T.settle(); })`);
    await check('placeholder cites as its tag, not in the bibliography', `[T.cites(), citeSources.map(s => [s.tag, !!s.placeholder]), T.bib()]`, [['(Placeholder1)'], [['Wal17', false], ['Placeholder1', true]], ['References', 'Walker, M. (2017). Why we sleep. Scribner.']]);
  });

  await step('manage sources', async () => {
    await ev(`T.open('<p>See .</p>', ${J([WALKER, SMITH, ADAMS])}).then(() => ${atP}).then(() => { insertCitation(['Smi20']); return T.settle(); }).then(() => manageSources())`);
    const list = `(async () => { const d = await T.dlg(); return [...d.querySelector('select.list').options].map(o => o.value); })()`;
    await check('sorted by author', list, ['Ada99', 'Smi20', 'Wal17']);
    await check('sorted by title', `T.dlg().then(d => { T.set(d.querySelector('[name=sort]'), 'title'); return ${list}; })`, ['Smi20', 'Wal17', 'Ada99']);
    await check('sorted by year', `T.dlg().then(d => { T.set(d.querySelector('[name=sort]'), 'year'); return ${list}; })`, ['Ada99', 'Wal17', 'Smi20']);
    const pick = tag => `T.dlg().then(d => { T.set(d.querySelector('select.list'), '${tag}'); return [d.querySelector('[data-del]').disabled, d.querySelector('.note').textContent, d.querySelector('.prev').textContent]; })`;
    await check('Delete disabled for a cited source', pick('Smi20'), [true, "Cited sources can't be deleted. Remove its citations first.", 'Smith, A. (2020). Sleep and memory. Sleep, 4, 1-9.']);
    await check('Delete enabled for an uncited one', `${pick('Ada99')}.then(r => r[0])`, false);
    await check('Delete removes it', `T.dlg().then(async d => { d.querySelector('[data-del]').click(); return [citeSources.map(s => s.tag).sort(), await ${list}]; })`, [['Smi20', 'Wal17'], ['Wal17', 'Smi20']]); // still sorted by year
    await ev(`T.dialogs(); T.caretAfter(page.querySelector('span.cite'))`);
    await press('Backspace');
    await check('Delete enabled after its citations are removed', `T.settle().then(() => { manageSources(); return ${pick('Smi20')}; }).then(r => { T.dialogs(); return r[0]; })`, false);
  });

  await step('markup in sources stays text', async () => {
    const evil = '<img src=x onerror="window.__x=1">&"]]>';
    await ev(`T.open('<p>See .</p>', [{ tag: 'Evi01', type: 'Book', roles: { Author: { people: [{ last: ${J(evil)}, first: '', middle: '' }] } }, fields: { Title: ${J(evil)}, Year: '2001' } }]).then(() => ${atP}).then(() => { insertCitation(['Evi01']); return T.settle(); }).then(() => T.caretAt(page.querySelector('p').lastChild, 1)).then(() => { insertBibliography(); return T.settle(); })`);
    await check('markup in sources stays text (page)', `T.sleep(100).then(() => [T.cites()[0], T.bib()[1], page.querySelectorAll('img').length, window.__x])`, [`(${evil}, 2001)`, `${evil}. (2001). ${evil}.`, 0, undefined]);
    await check('markup in sources stays text (menu)', `(() => { ribbon.show('References'); [...document.querySelectorAll('.ribbon button')].find(b => b.textContent.includes('Insert citation')).click(); const m = document.querySelector('.menu'); const r = [m.querySelector('button').textContent, m.querySelectorAll('img').length]; closeMenu(); return r; })()`, [`${evil}, 2001, ${evil}`, 0]);
    await check('markup in sources stays text (manage)', `(async () => { manageSources(); const d = await T.dlg(); const r = [d.querySelector('select.list').options[0].textContent, d.querySelector('.prev').textContent, d.querySelectorAll('img').length]; await T.sleep(100); T.dialogs(); return [...r, window.__x]; })()`, [`${evil}, 2001, ${evil}`, `${evil}. (2001). ${evil}.`, 0, undefined]);
  });

  await step('citation undo keeps bibliography in step', async () => {
    await ev(`${ieeeDoc}.then(() => { setCiteStyle('ieee'); return T.settle(); })`);
    const state = `T.settle().then(() => [T.cites(), T.bib().slice(1).map(t => t.slice(0, 11))])`;
    await check('IEEE: two citations', state, [['[1]', '[2]'], ['[1] M. Walk', '[2] A. Smit']]);
    await ev(`T.caretAfter(page.querySelector('span.cite'))`);
    await press('Backspace');
    await check('delete: renumbered', state, [['[1]'], ['[1] A. Smit', '[2] M. Walk']]);
    await press('z', 1, CTRL);
    await check('Ctrl+Z: back in step', state, [['[1]', '[2]'], ['[1] M. Walk', '[2] A. Smit']]);
    await press('y', 1, CTRL);
    await check('Ctrl+Y: redone', state, [['[1]'], ['[1] A. Smit', '[2] M. Walk']]);
  });

  await step('long bibliography paginates', async () => {
    const many = Array.from({ length: 60 }, (_, i) => W('S' + i, 'Author' + String(i).padStart(2, '0'), 'Ann', String(1950 + i), 'A rather long title about sleep and memory and dreams, part ' + i + ', and what the night does to the mind'.repeat(1 + (i % 5) * 4), 'Book', { City: 'Oslo', Publisher: 'Desk Press' }));
    await ev(`T.open('<p>Intro</p><p>after</p>', ${J(many)}).then(() => T.caretAt(page.querySelector('p').firstChild, 5)).then(() => { insertBibliography(); return T.settle(); })`);
    await check('long bibliography paginates', `(() => { const b = page.querySelector('div.bib'), P = pager.pitch, H = pager.textH, top = page.getBoundingClientRect().top;
      const es = [...b.querySelectorAll(':scope > p')], bad = es.filter(p => { const r = p.getBoundingClientRect(), t = r.top - top, e = r.bottom - top, s = Math.floor((t + 1) / P); return e > s * P + H + 1; });
      return [pager.pages() > 2, b.querySelectorAll(':scope > .pg').length > 1, es.length, bad.length, b.querySelectorAll('p .pg').length, new Set(es.map(p => p.textContent)).size]; })()`, [true, true, 60, 0, 0, 60]);
    await ev(`T.caretAt(page.querySelector('div.bib').nextElementSibling.firstChild, 0)`);
    await typeKeys('xyz');
    await check('typing after it still works', `T.settle().then(() => [page.querySelector('div.bib').nextElementSibling.textContent, page.querySelectorAll('div.bib > p').length])`, ['xyzafter', 60]);
  });

  await step('autosave and new', async () => {
    await ev(`T.open('<p>See .</p>', ${J([WALKER, SMITH])}, 'mla').then(() => ${atP}).then(() => { insertCitation(['Wal17']); return T.settle(); })`);
    await check('autosave holds sources and style', `T.stored().then(s => { const d = JSON.parse(s); return [d.sources.map(s => s.tag), d.citeStyle, d.html.includes('data-tags="Wal17"')]; })`, [['Wal17', 'Smi20'], 'mla', true]);
    await check('reload restores them', `T.stored().then(s => { citeSources = []; citeStyle = 'apa'; load(JSON.parse(s)); return T.settle(); }).then(() => [T.cites(), citeSources.map(s => s.tag), citeStyle])`, [['(Walker)'], ['Wal17', 'Smi20'], 'mla']);
    await check('restore cleans sources', `(() => { load({ html: '<p>x</p>', sources: [{ tag: 'bad tag' }, { tag: 'Ok1', type: 'Nope', fields: { Title: 'a\\u0001b' } }, { tag: 'Ok1' }], citeStyle: 'nope' }); return [citeSources.map(s => [s.tag, s.type, s.fields.Title]), citeStyle]; })()`, [[['Ok1', 'Misc', 'ab']], 'apa']);
    await ev(`T.open('<p>See .</p>', ${J([WALKER])}, 'ieee').then(() => { newDoc(); return T.dlg(); }).then(d => { d.querySelector('.primary').click(); return T.settle(); })`);
    await check('New clears them', `[citeSources.length, citeStyle, page.querySelectorAll('span.cite').length]`, [0, 'apa', 0]);
  });

  await step('track changes', async () => {
    await ev(`T.open('<p>See .</p>', ${J([WALKER])}, 'apa', true).then(() => ${atP}).then(() => { insertCitation(['Wal17']); return T.settle(); })`);
    await check('inserting a citation is tracked', `[!!page.querySelector('ins > span.cite'), page.querySelector('ins')?.dataset.author, T.cites()]`, [true, 'Tester', ['(Walker, 2017)']]);
    await check('a style change is not', `(() => { setCiteStyle('ieee'); return T.settle().then(() => [T.cites(), page.querySelectorAll('ins').length, page.querySelectorAll('del').length]); })()`, [['[1]'], 1, 0]);
    await ev(`setCiteStyle('apa'); T.caretAfter(page.querySelector('ins'))`);
    await ev(`setTracking(false)`);
  });

  await step('copy and paste', async () => {
    await ev(`T.open('<p>See .</p><p>x</p>', ${J([WALKER])}).then(() => ${atP}).then(() => { insertCitation(['Wal17']); return T.settle(); }).then(() => T.selectNode(page.querySelector('p')))`);
    await check('plain-text clipboard gets the text', `T.copy().map((t, i) => i ? t : [t.includes('class="cite"'), t.includes('contenteditable')])`, [[true, false], 'See (Walker, 2017).']);
    await press('c', 1, CTRL);
    await ev(`T.caretAt(page.querySelectorAll('p')[1].firstChild, 1)`);
    await press('v', 1, CTRL);
    await check('paste keeps a live citation', `T.settle().then(() => { const c = page.querySelectorAll('p')[1]?.querySelector('span.cite'); return [T.cites(), !!c && c.getAttribute('contenteditable'), c?.dataset.tags]; })`, [['(Walker, 2017)', '(Walker, 2017)'], 'false', 'Wal17']);
    await check('plain HTML save and .txt give the text', `T.capture(() => save('txt')).then(t => [templateHTML(page, true).includes('class="cite"'), templateHTML(page, true).includes('See (Walker, 2017).'), t.includes('See (Walker, 2017).')])`, [false, true, true]);
  });

  // Fix round 1.
  await step('style undo after a native edit', async () => {
    await ev(ieeeDoc); // APA, 2 citations and a bibliography
    const good = `T.settle().then(() => { const r = Cite.format(citeStyle, citeSources, [...page.querySelectorAll('span.cite')].map(citeOf));
      const j = s => s.map(x => x.t).join(''); return [citeStyle, T.cites().join('|') === r.cites.map(j).join('|'), JSON.stringify(T.bib()) === JSON.stringify([r.bib.heading, ...r.bib.entries.map(j)])]; })`;
    await ev(`setCiteStyle('ieee'); T.settle()`);
    await check('style undo: after the style change', good, ['ieee', true, true]);
    await ev(`T.caretAfter(page.querySelector('span.cite'))`);
    await press('Backspace');
    await check('style undo: after Backspace', good, ['ieee', true, true]);
    await press('z', 1, CTRL);
    await check('style undo: first Ctrl+Z', good, ['ieee', true, true]);
    await press('z', 1, CTRL);
    await check('style undo: second Ctrl+Z', good, ['apa', true, true]);
    await press('y', 1, CTRL);
    await check('style undo: Ctrl+Y', good, ['ieee', true, true]);
    await check('style undo: the autosave matches', `T.stored().then(s => { const h = JSON.parse(s).html; return [h.includes('[1]'), h.includes('(Walker'), h.includes('[2][2]')]; })`, [true, false, false]);
  });

  await step('every style from the Style menu', async () => {
    await ev(ieeeDoc);
    const ids = await ev(`Cite.STYLES.map(s => s.id)`);
    for (const id of ids) {
      await ev(`(() => { ribbon.show('References'); const s = [...document.querySelectorAll('.ribbon select')].find(s => s.title === 'Citation style'); T.set(s, ${J(id)}); page.focus(); return T.settle(); })()`);
      await check(`Style menu: ${id}`, `T.settle().then(() => { const r = Cite.format(citeStyle, citeSources, [...page.querySelectorAll('span.cite')].map(citeOf));
        const j = s => s.map(x => x.t).join(''); return [citeStyle, T.cites().join('|') === r.cites.map(j).join('|'), JSON.stringify(T.bib()) === JSON.stringify([r.bib.heading, ...r.bib.entries.map(j)]), T.bib().length, [...document.querySelectorAll('.ribbon select')].find(s => s.title === 'Citation style').value]; })`, [id, true, true, 3, id]);
    }
  });

  await step('tracked paste of a citation', async () => {
    await ev(`T.open('<p>A .</p><p>B .</p><p>end</p>', ${J([WALKER, SMITH])}, 'ieee').then(async () => {
      await T.caretAt(page.querySelectorAll('p')[0].firstChild, 2); insertCitation(['Smi20']); await T.settle();
      await T.caretAt(page.querySelectorAll('p')[1].firstChild, 2); insertCitation(['Wal17']); await T.settle();
      await T.caretAt(page.querySelectorAll('p')[2].firstChild, 3); insertBibliography(); await T.settle();
      const r = document.createRange(); r.selectNode(page.querySelectorAll('span.cite')[1]); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); })`);
    await press('c', 1, CTRL);
    await ev(`setTracking(true).then(() => T.caretAt(page.querySelector('p').firstChild, 0))`);
    await press('v', 1, CTRL);
    await check('tracked paste keeps a live citation in an insertion', `T.settle().then(() => { const c = page.querySelector('ins > span.cite'); return [!!c && c.getAttribute('contenteditable'), c?.dataset.tags, T.cites(), T.bib().slice(1).map(t => t.slice(0, 11))]; })`,
      ['false', 'Wal17', ['[1]', '[2]', '[1]'], ['[1] M. Walk', '[2] A. Smit']]);
    await press('z', 1, CTRL);
    await check('tracked paste: one Ctrl+Z', `T.settle().then(() => [page.querySelectorAll('ins').length, T.cites(), T.bib().slice(1).map(t => t.slice(0, 11))])`, [0, ['[1]', '[2]'], ['[1] A. Smit', '[2] M. Walk']]);
    await ev(`setTracking(false)`);
  });

  await step('citation pasted into the header', async () => {
    await ev(`T.open('<p>See .</p>', ${J([WALKER])}).then(() => ${atP}).then(() => { insertCitation(['Wal17']); return T.settle(); }).then(() => T.selectNode(page.querySelector('p')))`);
    await press('c', 1, CTRL);
    await ev(`(async () => { hdr.focus(); const r = document.createRange(); r.selectNodeContents(hdr); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); })()`);
    await press('v', 1, CTRL);
    await check('a citation pasted into the header is text', `T.settle().then(() => [hdr.querySelectorAll('span.cite, div.bib').length, hdr.textContent.includes('(Walker, 2017)')])`, [0, true]);
  });

  await step('tags per citation capped', async () => {
    await check('tags per citation capped at 50', `T.open('<p><span class="cite" data-tags="' + Array.from({ length: 70 }, (_, i) => 'T' + i).join(' ') + '">x</span></p>').then(() => page.querySelector('span.cite').dataset.tags.split(' ').length)`, 50);
  });

  await step('a bibliography entry taller than a page', async () => {
    const huge = { tag: 'Big1', type: 'Book', roles: { Author: { people: Array.from({ length: 20 }, (_, i) => ({ last: ('Longname' + i + ' ').repeat(40), first: 'A', middle: '' })) } }, fields: { Title: 'Big', Year: '2001' } };
    await ev(`T.open('<p>Intro</p><p>after</p>', ${J([huge])}).then(() => T.caretAt(page.querySelector('p').firstChild, 5)).then(() => { insertBibliography(); return T.settle(); })`);
    await check('a bibliography entry taller than a page splits', `(() => { const p = page.querySelector('div.bib > p'); return [p.getBoundingClientRect().height > pager.textH, p.querySelectorAll('.pg').length > 0, pager.pages() > 1]; })()`, [true, true, true]);
  });

  await step('mail merge outputs', async () => {
    await ev(`(async () => { const p = window.pickFile; window.pickFile = async () => ({ name: 'p.csv', buffer: new TextEncoder().encode('Name\\r\\nAnn\\r\\n').buffer }); try { await selectRecipients(); } finally { window.pickFile = p; } })()`);
    await ev(`T.open('<p>Dear «Name», see .</p><p>end</p>', ${J([WALKER])}).then(() => T.caretAt(page.querySelector('p').lastChild, 6)).then(() => { insertCitation(['Wal17']); return T.settle(); }).then(() => T.caretAt(page.querySelectorAll('p')[1].firstChild, 3)).then(() => { insertBibliography(); return T.settle(); })`);
    await check('merged .docx has the citation text, no field', `T.docXml(() => mergedDocx()).then(x => [x.includes('(Walker, 2017)'), x.includes('Why we sleep'), x.includes('CITATION'), x.includes('BIBLIOGRAPHY'), x.includes('Ann')])`, [true, true, false, false, true]);
    await check('print merged has the citation text', `T.printed().then(t => [t.length, t[0].includes('Dear Ann, see (Walker, 2017).'), t[0].includes('Why we sleep')])`, [1, true, true]);
  });

  // ---- Task 3: real Word citations in .docx ----
  const SRC = (inner, style = 'SelectedStyle="\\APA.XSL" StyleName="APA" Version="6"') => `<b:Sources ${style} xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography" xmlns="http://schemas.openxmlformats.org/officeDocument/2006/bibliography">${inner}</b:Sources>`;
  const BOOK = (tag, last, first, title, year) => `<b:Source><b:Tag>${tag}</b:Tag><b:SourceType>Book</b:SourceType><b:Guid>{631296E5-9735-4131-8E10-4ADCD634B588}</b:Guid><b:Author><b:Author><b:NameList><b:Person><b:Last>${last}</b:Last><b:First>${first}</b:First></b:Person></b:NameList></b:Author></b:Author><b:Title>${title}</b:Title><b:Year>${year}</b:Year><b:RefOrder>1</b:RefOrder></b:Source>`;
  const R = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, FC = t => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`, IT = t => `<w:r><w:instrText xml:space="preserve">${t}</w:instrText></w:r>`;
  // Word's shapes: a citation content control around a complex field; the bibliography content controls with the field
  // begun in the first entry's paragraph and ended in a paragraph of its own.
  const WCITE = (instr, shown) => `<w:sdt><w:sdtPr><w:id w:val="-1742860930"/><w:citation/></w:sdtPr><w:sdtEndPr/><w:sdtContent>${FC('begin')}${IT(instr)}${FC('separate')}<w:r><w:rPr><w:noProof/></w:rPr><w:t>${shown}</w:t></w:r>${FC('end')}</w:sdtContent></w:sdt>`;
  const WBIB = entries => `<w:sdt><w:sdtPr><w:id w:val="-1310472653"/><w:docPartObj><w:docPartGallery w:val="Bibliographies"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtEndPr/><w:sdtContent><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${R('Bibliography')}</w:p><w:sdt><w:sdtPr><w:id w:val="111145805"/><w:bibliography/></w:sdtPr><w:sdtContent>`
    + entries.map((e, i) => `<w:p><w:pPr><w:pStyle w:val="Bibliography"/><w:ind w:left="720" w:hanging="720"/></w:pPr>${i ? '' : FC('begin') + IT(' BIBLIOGRAPHY ') + FC('separate')}${R(e)}</w:p>`).join('') + `<w:p>${FC('end')}</w:p></w:sdtContent></w:sdt></w:sdtContent></w:sdt>`;
  const P = (...rs) => `<w:p>${rs.join('')}</w:p>`;
  const openX = (body, files) => `T.docx(${J(body)}, ${J(files || {})}).then(T.openDocx)`;

  const RT = [WALKER, SMITH, ADAMS, { tag: 'Placeholder1', type: 'Book', placeholder: true, roles: {}, fields: {} }];
  const rtDoc = `T.open('<p>A <span class="cite" data-tags="Wal17"></span> B <span class="cite" data-tags="Wal17" data-pages="23" data-hide="y"></span> C <span class="cite" data-tags="Wal17 Smi20"></span>.</p><div class="bib"></div><p>end</p>', ${J(RT)}, 'chicago')`;
  await step('.docx round trip', async () => {
    await ev(`${rtDoc}.then(() => { window.__before = T.state(); return T.saveBuf(); }).then(async b => { window.__buf = b; window.__z = await T.zip(b); })`);
    await check('.docx: field instructions', `__z.file('word/document.xml').async('string').then(x => [...T.xml(x).getElementsByTagName('w:instrText')].map(e => e.textContent.trim()))`,
      ['CITATION Wal17 \\l 1033', 'CITATION Wal17 \\p 23 \\y \\l 1033', 'CITATION Wal17 \\m Smi20 \\l 1033', 'BIBLIOGRAPHY']);
    await check('.docx: content controls as Word writes them', `__z.file('word/document.xml').async('string').then(x => { const d = T.xml(x), n = s => d.getElementsByTagName(s).length;
      const up = (e, k) => { while (e && e.nodeName !== k) e = e.parentNode; return e; }, bib = up(d.getElementsByTagName('w:docPartGallery')[0], 'w:sdt');
      return [n('w:citation'), n('w:bibliography'), n('w:docPartGallery'), [...d.getElementsByTagName('w:citation')].every(c => up(c, 'w:p')), bib?.parentNode.localName, bib?.getElementsByTagName('w:t')[0]?.textContent, x.includes('DeskCite'), x.includes('\\uE000')]; })`,
      [3, 1, 1, true, 'body', 'Bibliography', false, false]);
    await check('.docx: one sources part, sound package', `(async () => { const items = __z.file(/^customXml\\/item\\d+\\.xml$/); const root = T.xml(await items[0].async('string')).documentElement;
      return [items.length, root.localName, root.namespaceURI, root.getAttribute('SelectedStyle'), root.getAttribute('StyleName'), await T.zipSound(__z)]; })()`,
      [1, 'Sources', 'http://schemas.openxmlformats.org/officeDocument/2006/bibliography', '\\CHICAGO.XSL', 'Chicago', []]);
    await check('.docx: reopened, the same citations, sources, style and bibliography', `T.open('<p>x</p>').then(() => T.openDocx(__buf)).then(() => [JSON.stringify(T.state()) === JSON.stringify(__before), T.state()[0].length, citeSources.find(s => s.tag === 'Placeholder1')?.placeholder, page.querySelectorAll('div.bib').length, T.dialogs()])`,
      [true, 3, true, 1, []]);
  });

  await step('.docx every field and role', async () => {
    const all = { Title: 'Title Of Work', Year: '2019', Month: 'March', Day: '4', City: 'Boston', Publisher: 'Pub', JournalName: 'Journal', PeriodicalTitle: 'Periodical', BookTitle: 'Book Title', Volume: '3', Issue: '2', Pages: '10-20', Edition: '2nd', URL: 'https://example.org/x', YearAccessed: '2020', MonthAccessed: 'May', DayAccessed: '1', Medium: 'DVD', Institution: 'Inst', ConferenceName: 'Conf', ReportType: 'Tech. Rep.', InternetSiteTitle: 'Site', ProductionCompany: 'Studio', Country: 'US', PatentNumber: '1234567', CaseNumber: '347 U.S. 483', Court: 'Supreme Court', AbbreviatedCaseNumber: '347 U.S. 483', Comments: 'c' };
    await check('.docx: every type, field and role comes back', `(async () => { const srcs = Cite.SOURCE_TYPES.map((t, i) => Cite.cleanSource({ tag: 'X' + i, type: t.id, fields: Object.fromEntries(t.fields.map(f => [f, ${J(all)}[f]])),
        roles: Object.fromEntries(t.roles.map((r, k) => [r, k === 1 ? { corporate: r + ' Inc.' } : { people: [{ last: r + 'son', first: 'Pat', middle: 'Q' }, { last: 'Two', first: '', middle: '' }] }])) }));
      await T.open('<p>x</p>', srcs); const before = JSON.stringify(citeSources); await T.open('<p>x</p>').then(async () => T.openDocx(await (await T.capture(() => { load({ html: '<p>x</p>', sources: srcs }); return saveDocx(); })).arrayBuffer()));
      return [citeSources.length, JSON.stringify(citeSources) === before]; })()`, [17, true]);
  });

  await step('.docx Word-made shapes', async () => {
    const kra = `<b:Source><b:Tag>Kra06</b:Tag><b:SourceType>Book</b:SourceType><b:Author><b:Author><b:NameList><b:Person><b:Last>Kramer</b:Last><b:First>James</b:First><b:Middle>D</b:Middle></b:Person><b:Person><b:Last>Chen</b:Last><b:First>Jackey</b:First></b:Person></b:NameList></b:Author></b:Author><b:Title>How to Write Bibliographies</b:Title><b:Year>2006</b:Year><b:City>Chicago</b:City><b:Publisher>Adventure Works Press</b:Publisher></b:Source>`
      + `<b:Source><b:Tag>Joh95</b:Tag><b:SourceType>Report</b:SourceType><b:Title>Suburbs</b:Title><b:Year>1995</b:Year><b:City>Paris</b:City><b:Publisher>McNose</b:Publisher><b:Author><b:Author><b:NameList><b:Person><b:Last>John</b:Last><b:First>Billie</b:First></b:Person></b:NameList></b:Author></b:Author></b:Source>`
      + `<b:Source><b:Tag>Bin04</b:Tag><b:SourceType>InternetSite</b:SourceType><b:Title>Bingo Larda LTD</b:Title><b:Year>2004</b:Year><b:Author><b:Author><b:NameList><b:Person><b:Last>Larda</b:Last><b:First>Bingo</b:First></b:Person></b:NameList></b:Author></b:Author><b:InternetSiteTitle>A. Datum Corporation Web Site</b:InternetSiteTitle><b:Month>January</b:Month><b:Day>1</b:Day><b:URL>http://www.google.com</b:URL></b:Source>`;
    const body = P(R('Research on monkeys '), WCITE(' CITATION Kra06 \\l 1033 ', '(Kramer &amp; Chen, 2006)'), R(' that tested a lot')) + WBIB(['John, B. (1995). Suburbs. Paris: McNose.', 'Kramer, J. D., &amp; Chen, J. (2006). How to Write Bibliographies.', 'Larda, B. (2004, January 1). Bingo Larda LTD.']);
    await ev(openX(body, { 'customXml/item1.xml': SRC(kra) }));
    await check('Word fixture: live citation, sources, style, one bibliography', `[page.querySelector('p').textContent, T.cites(), page.querySelector('span.cite')?.getAttribute('contenteditable'), citeSources.map(s => s.tag), citeStyle, T.bib()?.[0], T.bib()?.length, page.querySelectorAll('div.bib').length, page.textContent.includes('Bibliography'), T.dialogs()]`,
      ['Research on monkeys (Kramer & Chen, 2006) that tested a lot', ['(Kramer & Chen, 2006)'], 'false', ['Kra06', 'Joh95', 'Bin04'], 'apa', 'References', 4, 1, false, []]);
    // LibreOffice-edited shape: the field's first paragraph holds nothing else; APA 6th's file name; and an MLA part.
    const libre = P(WCITE('CITATION Ver70 \\l 1033', '(Verne, 1870)')) + WBIB(['Christie, A. (1922).']).replace(R('Christie, A. (1922).'), '</w:p><w:p>' + R('Christie, A. (1922).'));
    await ev(openX(libre, { 'customXml/item1.xml': SRC(BOOK('Ver70', 'Verne', 'Jules', 'Twenty Thousand Leagues Under the Sea', '1870') + BOOK('Chr22', 'Christie', 'Agatha', 'The Secret Adversary', '1922'), 'SelectedStyle="\\APASixthEditionOfficeOnline.xsl" StyleName="APA" Version="6"') }));
    await check('Word fixture: APA 6th maps to APA', `[T.cites(), citeStyle, T.bib()]`, [['(Verne, 1870)'], 'apa', ['References', 'Christie, A. (1922). The Secret Adversary.', 'Verne, J. (1870). Twenty Thousand Leagues Under the Sea.']]);
    await ev(openX(P(WCITE(' CITATION Ver70 \\l 1033 ', 'x')), { 'customXml/item1.xml': SRC(BOOK('Ver70', 'Verne', 'Jules', 'Twenty Thousand Leagues', '1870'), 'SelectedStyle="\\MLASeventhEditionOfficeOnline.xsl" StyleName="MLA" Version="7"') }));
    await check('Word fixture: MLA 7th maps to MLA', `[T.cites(), citeStyle]`, [['(Verne)'], 'mla']);
    await ev(openX(P(R('Before sdt.'), WCITE(' CITATION BBC11 \\l 1033 ', '(BBC News 2011)'), R('After sdt.'))));
    await check('Word fixture: no sources part, the citation shows its tag', `[page.querySelector('p').textContent, citeSources.length, page.querySelector('span.cite')?.dataset.tags, T.dialogs()]`, ['Before sdt.(BBC11)After sdt.', 0, 'BBC11', []]);
  });

  await step('hostile and split citation fields', async () => {
    const body = P(R('A '), FC('begin'), IT(' CITA'), IT('TION Wal17 \\p "5 '), IT('- 6" \\l 1033 '), FC('separate'), R('(old)'), FC('end'), R(' B '),
      `<w:fldSimple w:instr=" CITATION Smi20 \\n \\l 1033 ">${R('(simple)')}</w:fldSimple>`, R(' C '), WCITE(' CITATION "Bad Tag" \\m Gh/o1 \\l 1033 ', '(bad)'), R(' D'))
      + P(R('E '), FC('begin'), IT(' CITATION Wal17 '), FC('separate'), R('split'))
      + P(R('across'), FC('end'), R(' F'))
      + P(R('G '), FC('begin'), IT(' CITATION \\l 1033 '), FC('separate'), R('no tag'), FC('end'))
      + P(FC('end'), R('H \uE000' + J({ t: ['Wal17'] }) + '\uE001 I'), FC('separate'))
      + P(R('J '), FC('begin'), IT(' CITATION Wal17 '), FC('separate'), R('never ended'));
    const parts = { 'customXml/item1.xml': '<b:Sources xmlns:b="nope"><b:Source>', 'customXml/item2.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017') + BOOK('Bad Tag', 'Bad', 'B', 'Badly tagged', '2001')) };
    await ev(openX(body, parts));
    await check('hostile: good fields live, the rest text', `[[...page.querySelectorAll('span.cite')].map(c => [c.dataset.tags, c.dataset.pages || '', c.dataset.hide || '']), [...page.querySelectorAll('p')].map(p => p.textContent), citeSources.map(s => s.tag), T.dialogs()]`,
      [[['Wal17', '5 - 6', ''], ['Smi20', '', 'a'], ['BadTag Gho1', '', '']], ['A (Walker, 2017, pp. 5 - 6) B (Smi20) C (Bad, 2001; Gho1) D', 'E split', 'across F', 'G no tag', 'H \uE000' + J({ t: ['Wal17'] }) + '\uE001 I', 'J never ended'], ['Wal17', 'BadTag'], []]);
    await ev(openX(P(R('A '), WCITE(' CITATION Wal17 \\l 1033 ', '(Walker)')), { 'customXml/item1.xml': '<<<not xml' }));
    await check('hostile: malformed sources part', `[T.cites(), citeSources.length, T.dialogs()]`, [['(Wal17)'], 0, []]);
    await ev(openX(P(R('x'))));
    await check('hostile: no sources part, no citations', `[page.textContent, citeSources.length, T.dialogs()]`, ['x', 0, []]);
  });

  await step('markup in sources stays text (.docx)', async () => {
    const evil = '<img src=x onerror="window.__x=1">&"]]>';
    await ev(`T.open('<p>See <span class="cite" data-tags="Evi01"></span>.</p><div class="bib"></div>', [{ tag: 'Evi01', type: 'Book', roles: { Author: { people: [{ last: ${J(evil)}, first: '', middle: '' }] } }, fields: { Title: ${J(evil)}, Year: '2001' } }]).then(T.saveBuf).then(async b => { window.__buf = b; window.__z = await T.zip(b); })`);
    await check('markup in sources stays text (.docx XML)', `Promise.all(['word/document.xml', 'customXml/item1.xml'].map(n => __z.file(n).async('string'))).then(([d, s]) => [d.includes('<img'), s.includes('<img'), s.includes(']]>'), T.xml(d).getElementsByTagName('parsererror').length, T.xml(s).getElementsByTagName('parsererror').length, T.xml(s).getElementsByTagName('b:Title')[0].textContent, [...T.xml(d).getElementsByTagName('w:t')].some(t => t.textContent.includes(${J(evil)} + ', 2001'))])`,
      [false, false, false, 0, 0, evil, true]);
    await check('markup in sources stays text (.docx reopened)', `T.open('<p>x</p>').then(() => T.openDocx(__buf)).then(() => T.sleep(100)).then(() => [T.cites()[0], T.bib()[1], page.querySelectorAll('img').length, window.__x])`, [`(${evil}, 2001)`, `${evil}. (2001). ${evil}.`, 0, undefined]);
  });

  await step('unknown Word style', async () => {
    const style = (sel, name) => `SelectedStyle="${sel}" StyleName="${name}" Version="3"`;
    const styleOf = `T.saveBuf().then(T.zip).then(z => z.file('customXml/item1.xml').async('string')).then(s => { const r = T.xml(s).documentElement; return [r.getAttribute('SelectedStyle'), r.getAttribute('StyleName'), r.getAttribute('Version')]; })`;
    for (const [sel, name] of [['\\House.xsl', 'House Style'], ['\\Vancouver.xsl', 'Vancouver']]) {
      await ev(openX(P(WCITE(' CITATION Wal17 \\l 1033 ', 'x')), { 'customXml/item1.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017'), style(sel, name)) }));
      await check(`unknown style ${name} opens as APA`, `[citeStyle, T.cites()]`, ['apa', ['(Walker, 2017)']]);
      await check(`unknown style ${name} saved unchanged`, styleOf, [sel, name, '3']);
    }
    await ev(openX(P(WCITE(' CITATION Wal17 \\l 1033 ', 'x')), { 'customXml/item1.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017'), style('\\TURABIAN.XSL', 'Turabian')) }));
    await check('a Turabian file opens as Turabian', `[citeStyle, T.cites()]`, ['turabian', ['(Walker 2017)']]);
    await check('and is saved as Turabian', styleOf, ['\\TURABIAN.XSL', 'Turabian', '6']);
    for (const [id, sel, name, cite] of [['gost-name', '\\GostName.XSL', 'GOST - Name Sort', '[1]'], ['gb7714', '\\GB.XSL', 'GB7714', '[1]'], ['iso690-num', '\\ISO690Nmerical.XSL', 'ISO 690 - Numerical Reference', '(1)']]) {
      await ev(openX(P(WCITE(' CITATION Wal17 \\l 1033 ', 'x')), { 'customXml/item1.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017'), style(sel, name)) }));
      await check(`a ${name} file opens as ${id}`, `[citeStyle, T.cites()]`, [id, [cite]]);
    }
    await ev(`setCiteStyle('mla'); T.settle()`);
    await check('a style picked is saved', styleOf, ['\\MLASeventhEditionOfficeOnline.xsl', 'MLA', '7']);
    await ev(`setCiteStyle('apa'); T.settle()`);
    await check('picking APA back saves APA', styleOf, ['\\APASixthEditionOfficeOnline.xsl', 'APA', '6']);
  });

  await step('.docx tracked citations and plain documents', async () => {
    await ev(`T.open('<p>See .</p>', ${J([WALKER])}, 'apa', true).then(() => ${atP}).then(() => { insertCitation(['Wal17']); return T.settle(); })`);
    await check('a citation in a tracked insertion saves as text', `T.saveBuf().then(T.zip).then(z => z.file('word/document.xml').async('string')).then(x => [x.includes('CITATION'), x.includes('w:citation'), /<w:ins [^>]*>(?:(?!<\\/w:ins>).)*\\(Walker, 2017\\)/.test(x)])`, [false, false, true]);
    await ev(`setTracking(false)`);
    // No citations and no sources: exactly the library's own file (apart from its timestamps).
    await check('a document without citations saves as before', `T.open('<h1>Title</h1><p>Some <b>text</b> and «Name».</p><ul><li>one</li></ul>').then(async () => {
        const a = await T.zip(await T.saveBuf()), kit = docxKit(), b = await T.zip(await (await window.docx.Packer.toBlob(docxDoc([docxSection(kit, docxChildren(page, kit), layout.startAt)]))).arrayBuffer());
        const names = z => Object.keys(z.files).sort(), diff = [];
        for (const n of names(a)) if (!/core\\.xml$/.test(n) && !a.files[n].dir && await a.file(n).async('string') !== await b.file(n)?.async('string')) diff.push(n);
        return [JSON.stringify(names(a)) === JSON.stringify(names(b)), diff, names(a).some(n => n.startsWith('customXml'))]; })`, [true, [], false]);
  });

  await step('tracked paste (fixes e, f)', async () => {
    await ev(`T.open('<p>start</p>', ${J([WALKER])}, 'apa', true).then(() => T.caretAt(page.querySelector('p').firstChild, 5))`);
    await ev(`T.paste('<p>Dear «Name» see <span class="cite" data-tags="Wal17">(Walker, 2017)</span>.</p>', 'Dear «Name» see (Walker, 2017).')`);
    await check('tracked paste with a citation still makes merge fields', `[!!page.querySelector('ins span.mf[data-field="Name"]'), !!page.querySelector('ins span.cite'), page.textContent.includes('«Name»')]`, [true, true, true]);
    await ev(`T.open('<p>start</p>', ${J([WALKER])}, 'apa', true).then(() => T.caretAt(page.querySelector('p').firstChild, 5))`);
    await ev(`T.paste('<span class="x cite" data-tags="Wal17">(Walker, 2017)</span>', '(Walker, 2017)')`);
    await check('tracked paste: class="x cite" is a citation', `[page.querySelector('ins span.cite')?.dataset.tags, T.cites()]`, ['Wal17', ['(Walker, 2017)']]);
    await ev(`setTracking(false)`);
  });

  await step('no markers leak into merged output', async () => {
    await ev(`T.open('<p>Dear «Name», see <span class="cite" data-tags="Wal17"></span>.</p><div class="bib"></div>', ${J([WALKER])})`);
    await check('merged .docx has no markers or sources part', `T.capture(() => mergedDocx()).then(T.zip).then(async z => { const x = await z.file('word/document.xml').async('string'); return [x.includes('DeskCite'), x.includes('\\uE000'), x.includes('CITATION'), Object.keys(z.files).some(n => n.startsWith('customXml')), x.includes('(Walker, 2017)')]; })`, [false, false, false, false, true]);
  });

  // Fix round 1.
  const reopen = `T.saveBuf().then(async b => { window.__buf = b; window.__z = await T.zip(b); await T.open('<p>x</p>'); await T.openDocx(b); })`;
  await step('citation in a table cell', async () => {
    await ev(`T.open('<p>x</p>', ${J([WALKER])}).then(() => T.caretAt(page.querySelector('p').firstChild, 1)).then(() => { insertTable(); return T.askOk({}); }).then(() => T.caretAt(page.querySelector('td'), 0))`);
    await typeKeys('cell ');
    await ev(`T.settle().then(() => { insertCitation(['Wal17']); return T.settle(); })`);
    await check('table cell: citation before saving', `[page.querySelector('td').textContent.replace(/\u00a0/g, ' '), !!page.querySelector('td span.cite')]`, ['cell (Walker, 2017)', true]);
    await ev(reopen);
    await check('table cell: a live citation after a round trip', `__z.file('word/document.xml').async('string').then(x => { const d = T.xml(x), tc = d.getElementsByTagName('w:tc')[0]; return [tc.getElementsByTagName('w:citation').length, tc.getElementsByTagName('w:p').length, page.querySelector('td')?.textContent.replace(/\u00a0/g, ' '), page.querySelector('td span.cite')?.dataset.tags, T.dialogs()]; })`,
      [1, 1, 'cell (Walker, 2017)', 'Wal17', []]);
  });

  await step('marker characters in field data and other parts', async () => {
    await ev(openX(P(R('A '), `<w:fldSimple w:instr=" CITATION Wal17 \\p &quot;x\uE001y\uE000z&quot; \\l 1033 ">${R('(s)')}</w:fldSimple>`, R(' B')), { 'customXml/item1.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017')) }));
    await check('marker characters in an instruction keep the citation', `[page.querySelector('span.cite')?.dataset.tags, page.querySelector('span.cite')?.dataset.pages, page.querySelector('p').textContent.includes(' B'), T.dialogs()]`, ['Wal17', 'x\uE001y\uE000z', true, []]);
    const fnRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdFn" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>';
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const fn = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes ${W}><w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p/></w:footnote><w:footnote w:id="1"><w:p>${R('note \uE000keep me\uE001 end')}</w:p></w:footnote></w:footnotes>`;
    await ev(`T.docx(${J(P(R('See'), '<w:r><w:footnoteReference w:id="1"/></w:r>', R(' and '), WCITE(' CITATION Wal17 \\l 1033 ', 'x')))}, { 'word/footnotes.xml': ${J(fn)}, 'word/_rels/document.xml.rels': ${J(fnRels)} }).then(T.openDocx)`);
    await check('private-use text outside the body is kept', `[page.textContent.includes('note \uE000keep me\uE001 end'), T.cites(), T.dialogs()]`, [true, ['(Wal17)'], []]);
  });

  await step('unknown Word style survives autosave', async () => {
    await ev(openX(P(WCITE(' CITATION Wal17 \\l 1033 ', 'x')), { 'customXml/item1.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017'), 'SelectedStyle="\\House.xsl" StyleName="House" Version="3"') }));
    await check('unknown style: autosaved, reloaded, saved unchanged', `T.stored().then(s => { load(JSON.parse(s)); return T.settle(); }).then(() => T.saveBuf()).then(T.zip).then(z => z.file('customXml/item1.xml').async('string')).then(s => { const r = T.xml(s).documentElement; return [citeStyle, r.getAttribute('SelectedStyle'), r.getAttribute('StyleName')]; })`, ['apa', '\\House.xsl', 'House']);
    const long = 'L'.repeat(500);
    await ev(openX(P(WCITE(' CITATION Wal17 \\l 1033 ', 'x')), { 'customXml/item1.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017'), `SelectedStyle="\\${long}.xsl" StyleName="${long}" Version="${long}"`) }));
    await check('unknown style: written back at most 200 characters each', `T.saveBuf().then(T.zip).then(z => z.file('customXml/item1.xml').async('string')).then(s => { const r = T.xml(s).documentElement; return ['SelectedStyle', 'StyleName', 'Version'].map(a => r.getAttribute(a).length); })`, [200, 200, 200]);
  });

  await step('minor .docx cases', async () => {
    await ev(`T.open('<p>See <a href="https://example.org">link <span class="cite" data-tags="Wal17"></span></a>.</p>', ${J([WALKER])})`);
    await check('a citation in a link saves as a field', `T.saveBuf().then(T.zip).then(z => z.file('word/document.xml').async('string')).then(x => [T.xml(x).getElementsByTagName('w:citation').length, x.includes('w:hyperlink')])`, [1, true]);
    await ev(`T.open('<p>x</p><div class="bib"></div><p>y</p>')`);
    await ev(reopen);
    await check('a bibliography with no sources round-trips', `[T.bib(), page.querySelectorAll('div.bib').length, T.dialogs()]`, [['References', 'There are no sources in the document.'], 1, []]);
    const many = Array.from({ length: 2005 }, (_, i) => BOOK('S' + i, 'A', 'B', 'T', '2001')).join('');
    await ev(openX(P(R('x')), { 'customXml/item1.xml': SRC(many) }));
    await check('at most 2,000 sources are read', `[citeSources.length, T.dialogs()]`, [2000, ['A document can have up to 2,000 sources: 5 more were left out.']]);
  });

  // Fix round 2.
  await step('a table inside an inline element in a cell', async () => {
    for (const [name, cell] of [['inline-block', 'Label <div style="display:inline-block"><table><tr><td>INNER</td></tr></table></div>'], ['inline-table', 'Label <table style="display:inline-table"><tr><td>INNER</td></tr></table>']]) {
      await ev(`T.open(${J('<table><tr><td>' + cell + '</td></tr></table><p>after</p>')})`);
      await ev(reopen);
      await check(`${name} table in a cell survives save and reopen`, `__z.file('word/document.xml').async('string').then(x => { const d = T.xml(x), tcs = [...d.getElementsByTagName('w:tc')];
        return [x.includes('INNER'), tcs.every(tc => [...tc.children].at(-1).nodeName === 'w:p'), page.textContent.includes('INNER'), page.textContent.includes('Label'), T.dialogs()]; })`, [true, true, true, true, []]);
    }
  });

  // Fix round 3.
  await step('private-use characters are kept on open', async () => {
    await ev(openX(P(R('A\uE000B\uE001C'))));
    await check('U+E000/U+E001 in text, no citations', `[page.textContent, T.dialogs()]`, ['A\uE000B\uE001C', []]);
    await ev(openX(P(R('x\uE000'), WCITE(' CITATION Wal17 \\l 1033 ', '(W)'), R('\uE001y')), { 'customXml/item1.xml': SRC(BOOK('Wal17', 'Walker', 'Matthew', 'Why we sleep', '2017')) }));
    await check('U+E000/U+E001 next to a citation', `[page.querySelector('p').textContent, T.cites(), page.querySelector('span.cite')?.dataset.tags, T.dialogs()]`, ['x\uE000(Walker, 2017)\uE001y', ['(Walker, 2017)'], 'Wal17', []]);
  });

  await step('cell alignment and blocks in inline wrappers', async () => {
    await ev(`T.open('<table><tr><td style="text-align:center"><b>A</b> and <i>B</i></td></tr></table><p>after</p>')`);
    await check('a centred cell of loose inline content saves centred', `T.saveBuf().then(T.zip).then(z => z.file('word/document.xml').async('string')).then(x => { const tc = T.xml(x).getElementsByTagName('w:tc')[0]; return [tc.getElementsByTagName('w:p').length, tc.getElementsByTagName('w:jc')[0]?.getAttribute('w:val'), tc.textContent]; })`, [1, 'center', 'A and B']);
    for (const [name, html] of [['table in span', '<span><table><tr><td>INNER1</td></tr></table></span>'], ['list in blockquote', '<blockquote><ul><li>INNER2</li></ul></blockquote>'], ['list in h2', '<h2><ol><li>INNER3</li></ol></h2>'], ['table in a', '<a href="https://example.org"><table><tr><td>INNER4</td></tr></table></a>']]) {
      await ev(`T.open(${J('<p>before</p>' + html + '<p>after</p>')})`);
      await ev(reopen);
      await check(`${name} survives save and reopen`, `__z.file('word/document.xml').async('string').then(x => [/INNER\\d/.exec(x)?.[0], /INNER\\d/.exec(page.textContent)?.[0], page.textContent.includes('after'), T.dialogs()])`, [html.match(/INNER\d/)[0], html.match(/INNER\d/)[0], true, []]);
    }
  });

  await step('an image alone in a cell or the body', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await ev(`T.open(${J('<table><tr><td><img src="' + png + '" width="10" height="10"></td></tr></table><img src="' + png + '" width="10" height="10"><p>after</p>')})`);
    await check('an image alone saves with its media part and drawing', `T.saveBuf().then(T.zip).then(async z => { const x = await z.file('word/document.xml').async('string'), d = T.xml(x), tc = d.getElementsByTagName('w:tc')[0]; return [Object.keys(z.files).some(f => /^word\\/media\\//.test(f)), tc.getElementsByTagName('w:drawing').length, d.getElementsByTagName('w:drawing').length]; })`, [true, 1, 2]);
  });

  console.log(fails ? `\n${fails} FAILED` : '\nall citation checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
