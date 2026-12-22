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

  await ev(`setTracking(false)`);
  console.log(fails ? `\n${fails} FAILED` : '\nall track changes checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
