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
  await ev(`localStorage.setItem('desk.author', 'Tester'); setWeb(false); setZoom(100)`);
  const step = async (name, fn) => { try { await fn(); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
  const J = JSON.stringify;

  await step('ribbon group', async () => {
    await check('ribbon group', `(() => { ribbon.show('References'); const g = [...document.querySelectorAll('.ribbon .group')].find(g => g.querySelector('.gname').textContent === 'Citations & Bibliography'); if (!g) return null;
      const s = g.querySelector('select'); return [[...g.querySelectorAll('button')].map(b => b.querySelector('span:not(.ic):not(.caret)').textContent), s.options.length, s.value, s.selectedOptions[0].textContent, [...s.options].filter(o => o.disabled).length, s.title]; })()`,
      [['Insert citation', 'Manage sources', 'Bibliography'], 12, 'apa', 'APA (7th)', 8, 'Citation style']);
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

  console.log(fails ? `\n${fails} FAILED` : '\nall citation checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
