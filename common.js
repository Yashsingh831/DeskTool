// Shared helpers for the Desk apps: files, ribbon, menus, dialogs.
function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Opens a file picker; resolves to { name, text } | { name, buffer } | { name, dataUrl }.
function pickFile(accept, mode = 'text') {
  return new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = () => {
      const file = input.files[0];
      if (!file) return;
      if (mode === 'blob') return resolve({ name: file.name, blob: file }); // unread: big media is size-checked first
      const r = new FileReader();
      r.onload = () => resolve({ name: file.name, [mode]: r.result });
      if (mode === 'buffer') r.readAsArrayBuffer(file);
      else if (mode === 'dataUrl') r.readAsDataURL(file);
      else r.readAsText(file);
    };
    input.click();
  });
}

// Loads a library from a CDN only when a feature needs it (needs internet that one time).
const loadedScripts = {};
function loadScript(url) {
  return loadedScripts[url] ||= new Promise((ok, fail) => {
    const s = Object.assign(document.createElement('script'), { src: url, onload: ok });
    s.onerror = () => { delete loadedScripts[url]; fail(new Error('Could not load a helper library. Check your internet connection and try again.')); };
    document.head.appendChild(s);
  });
}

const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Strips scripts and event handlers from HTML that came from a file.
function cleanHtml(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,base,form').forEach(n => n.remove());
  doc.querySelectorAll('*').forEach(n => [...n.attributes].forEach(a => {
    if (/^on/i.test(a.name) || /^\s*(javascript|vbscript):/i.test(a.value)) n.removeAttribute(a.name);
  }));
  return doc.body.innerHTML;
}

function baseName(name) { return name.replace(/\.[^.]+(\.json)?$/, ''); }

/* ---------- Ribbon ----------
   tabs: [{ name, groups: [{ name, w, items: [item] }] }]
   item: { t: 'btn'|'sel'|'color'|'menu'|'br'|'text', label, icon, title, big, on(value), id, options: [[value, text]], items: [[text, fn] | '-'], value }
*/
function buildRibbon(host, tabs, start = 'Home') {
  host.className = 'ribbon';
  host.innerHTML = '<div class="rtabs"></div><div class="panel"></div>';
  const bar = host.firstChild, panel = host.lastChild;
  const ids = {};
  function show(name) {
    bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === name));
    panel.innerHTML = '';
    tabs.find(t => t.name === name).groups.forEach(g => {
      const grp = document.createElement('div');
      grp.className = 'group';
      if (g.w) grp.style.setProperty('--w', g.w + 'px');
      grp.innerHTML = '<div class="items"></div><div class="gname"></div>';
      grp.lastChild.textContent = g.name;
      g.items.forEach(it => grp.firstChild.appendChild(makeItem(it)));
      panel.appendChild(grp);
      // A group's width is a wish: with wider fonts, or many big buttons, it grows until nothing is cut off below.
      const box = grp.firstChild; let w = box.offsetWidth;
      while (box.scrollHeight > box.clientHeight + 1 && w < 1200) grp.style.setProperty('--w', (w += 20) + 'px');
    });
    host.dispatchEvent(new Event('tabchange'));
  }
  function makeItem(it) {
    let el;
    if (it.t === 'br') { el = document.createElement('div'); el.className = 'br'; return el; }
    if (it.t === 'text') { el = document.createElement('span'); el.className = 'rtext'; el.setAttribute('role', 'status'); } // a line of status text, set by the app
    else if (it.t === 'sel') {
      el = document.createElement('select');
      el.title = it.title || '';
      el.setAttribute('aria-label', it.title || '');
      if (it.width) el.style.width = it.width + 'px';
      el.innerHTML = it.options.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${escapeHtml(v)}">${escapeHtml(t)}</option>`; }).join('');
      if (it.value != null) el.value = it.value;
      el.onchange = () => it.on(el.value);
    } else if (it.t === 'color') {
      el = document.createElement('label');
      el.className = 'rb';
      el.title = it.title || '';
      el.innerHTML = `<span class="ic">${it.icon || ''}</span><input type="color" value="${it.value || '#c00000'}" aria-label="${escapeHtml(it.title || '')}">`;
      el.querySelector('input').oninput = e => it.on(e.target.value);
    } else {
      el = document.createElement('button');
      el.className = 'rb' + (it.big ? ' big' : '');
      el.title = it.title || it.label || '';
      el.innerHTML = (it.icon ? `<span class="ic">${it.icon}</span>` : '') + (it.label ? `<span>${escapeHtml(it.label)}</span>` : '') + (it.t === 'menu' ? '<span class="caret">▼</span>' : '');
      el.onmousedown = e => e.preventDefault(); // keep the document's selection
      el.onclick = () => (it.t === 'menu' ? openMenu(el, typeof it.items === 'function' ? it.items() : it.items) : it.on());
    }
    if (it.id) ids[it.id] = el;
    return el;
  }
  tabs.forEach(t => {
    const b = document.createElement('button');
    b.textContent = t.name;
    if (t.name === 'File') b.className = 'file';
    b.onclick = () => show(t.name);
    bar.appendChild(b);
  });
  show(start);
  return { show, el: id => ids[id] };
}

// items: [[text, fn], '-', ...] or { grid: [[text, fn]...] } for symbol/emoji pickers.
let openMenuEl = null;
function closeMenu() { openMenuEl?.remove(); openMenuEl = null; document.querySelectorAll('.rb.open').forEach(b => b.classList.remove('open')); }
function openMenu(anchor, items) {
  const wasOpen = anchor.classList.contains('open');
  closeMenu();
  if (wasOpen) return;
  const m = document.createElement('div');
  m.className = 'menu';
  const add = (parent, [text, fn]) => {
    const b = document.createElement('button');
    b.innerHTML = text;
    b.onmousedown = e => e.preventDefault();
    b.onclick = () => { closeMenu(); fn(); };
    parent.appendChild(b);
  };
  if (items.grid) { const g = document.createElement('div'); g.className = 'grid'; items.grid.forEach(i => add(g, i)); m.appendChild(g); }
  else items.forEach(i => (i === '-' ? m.appendChild(document.createElement('hr')) : add(m, i)));
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(r.bottom + 2, innerHeight - m.offsetHeight - 8) + 'px';
  anchor.classList.add('open');
  openMenuEl = m;
}
document.addEventListener('mousedown', e => { if (openMenuEl && !openMenuEl.contains(e.target) && !e.target.closest('.rb.open')) closeMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

/* ---------- Dialogs (work in any browser window, unlike prompt()) ----------
   fields: [{ name, label, type: 'text'|'number'|'select'|'checkbox'|'color'|'textarea', value, options }]
   Resolves to { name: value } or null when cancelled. */
// other: a third button's label; choosing it resolves to { other: true }.
function ask(title, fields = [], { ok = 'OK', message = '', cancel = 'Cancel', other = '' } = {}) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'dlg';
    const f = document.createElement('form');
    f.method = 'dialog';
    f.innerHTML = `<h3>${escapeHtml(title)}</h3>` + (message ? `<div class="msg">${escapeHtml(message)}</div>` : '');
    fields.forEach(fl => {
      const lab = document.createElement('label');
      if (fl.type === 'checkbox') lab.className = 'row';
      let input;
      if (fl.type === 'select') {
        input = document.createElement('select');
        input.innerHTML = fl.options.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${escapeHtml(v)}">${escapeHtml(t)}</option>`; }).join('');
      } else if (fl.type === 'textarea') { input = document.createElement('textarea'); input.rows = 4; }
      else { input = document.createElement('input'); input.type = fl.type || 'text'; if (fl.step) input.step = fl.step; }
      input.name = fl.name;
      if (fl.type === 'checkbox') input.checked = !!fl.value; else if (fl.value != null) input.value = fl.value;
      if (fl.type === 'checkbox') { lab.append(input, fl.label); } else { lab.append(fl.label || '', input); }
      f.appendChild(lab);
    });
    const btns = document.createElement('div');
    btns.className = 'btns';
    btns.innerHTML = (cancel ? `<button value="cancel" type="button" data-c>${escapeHtml(cancel)}</button>` : '') + (other ? `<button type="button" data-o>${escapeHtml(other)}</button>` : '') + `<button value="ok" class="primary">${escapeHtml(ok)}</button>`;
    f.appendChild(btns);
    d.appendChild(f);
    document.body.appendChild(d);
    let result = null;
    btns.querySelector('[data-c]')?.addEventListener('click', () => d.close());
    btns.querySelector('[data-o]')?.addEventListener('click', () => { result = { other: true }; d.close(); });
    f.onsubmit = () => {
      result = {};
      fields.forEach(fl => { const el = f.elements[fl.name]; result[fl.name] = fl.type === 'checkbox' ? el.checked : el.value; });
    };
    d.onclose = () => { d.remove(); resolve(result); };
    d.showModal();
    (f.querySelector('input,select,textarea') || f.querySelector('.primary')).focus();
  });
}
const say = (title, message) => ask(title, [], { message, cancel: '' });
const confirmBox = async (title, message, ok = 'OK') => !!(await ask(title, [], { message, ok }));

/* ---------- linked files ----------
   FileLink({ app, key, docname, load, bytes, defaultExt, accept }) keeps a document linked to the file it was
   opened from or first saved to (installed app only; the browser keeps pickFile and downloads).
   load(name, buffer) opens like Open and resolves truthy on success; bytes(ext) gives the file's bytes;
   defaultExt (a string or a function) is the format a first Save asks for; accept is the browser picker's list;
   onSave, if given, is the app's own Save (with its prompts), which the moved-or-deleted bar's Save as runs;
   hasContent(), if given, says an unlinked document has text worth asking about before a Recent file replaces it
   (an app whose open cannot be undone passes it).
   load calls lossy() when the file had parts it could not keep: the first save over that file asks first.
   The link is kept under <key>.link, never inside the document, so undo and the autosave never carry it.
   The app calls autosaved(ok) right after each autosave of KEY: the record is written only then, so it always
   describes the autosaved document; it is removed at once when the document stops being the linked file's. */
function FileLink({ app, key, docname, load, bytes, defaultExt, accept, onSave, hasContent }) {
  const files = window.deskFiles, LK = key + '.link', appTitle = 'Desk ' + app[0].toUpperCase() + app.slice(1);
  const statusEl = document.getElementById('saved');
  let id = null, name = '', ext = '', rkey = null, stamp = null;
  let unsaved = false, edits = 0, loading = false, keepMine = false, state = 'same', shown = '';
  let lossy = false, loadLossy = false; // the linked file has parts the document lacks; what the running load reported
  let busy = false, ops = 0; // one save, open or reload at a time; ops lets a focus check see it went stale
  let ident = 0; // bumped when the document stops being the one linked (open, reload, unlink): a save in flight drops its result
  let autoGen = 0, held = null; // edits at the last good autosave (-1: unknown); a record kept through a failed startup relink
  const bar = Object.assign(document.createElement('div'), { className: 'filebar', hidden: true });
  bar.setAttribute('role', 'status');
  document.getElementById('ribbon').after(bar);

  function title() {
    const t = `${id ? name : docname.value}${unsaved ? ' •' : ''} — ${appTitle}`;
    if (t === shown) return;
    shown = t; document.title = t; files?.setTitle(t);
  }
  function writeRecord() {
    try { localStorage.setItem(LK, JSON.stringify({ key: rkey, size: stamp.size, mtimeMs: stamp.mtimeMs, dirty: unsaved, lossy })); }
    catch { dropRecord(); } // a full localStorage only loses the link, never the document
  }
  function dropRecord() { autoGen = -1; held = null; try { localStorage.removeItem(LK); } catch {} }
  function autosaved(ok) {
    if (!ok) return dropRecord();
    autoGen = edits;
    if (id && rkey) writeRecord(); else if (!held) dropRecord();
  }
  function showBar(s) {
    state = s;
    if (s === 'same') { bar.hidden = true; return; }
    const btns = s === 'gone' ? [['Save as', () => (onSave ? onSave() : saveNow({}))]] : [['Reload', reloadNow], ['Keep mine', () => { keepMine = true; showBar('same'); }]];
    bar.replaceChildren(Object.assign(document.createElement('span'), { textContent: s === 'gone' ? 'This file was moved or deleted.' : 'This file was changed on another device or app.' }),
      ...btns.map(([label, fn]) => Object.assign(document.createElement('button'), { type: 'button', textContent: label, onclick: fn, disabled: busy })));
    bar.hidden = false;
  }
  function linkTo(r, e, k) { id = r.id; name = r.name; ext = e; rkey = k; stamp = { size: r.size, mtimeMs: r.mtimeMs }; }
  function settled() { ident++; unsaved = false; keepMine = false; showBar('same'); dropRecord(); title(); }
  function unlink(clean) { ident++; if (clean) unsaved = false; // clean: New, a document with nothing to save
   id = rkey = null; ext = ''; keepMine = false; lossy = false; showBar('same'); dropRecord(); title(); }
  const exclusive = fn => async (...a) => {
    if (busy) return false;
    busy = true; ops++; bar.querySelectorAll('button').forEach(b => (b.disabled = true));
    try { return await fn(...a); } finally { busy = false; ops++; bar.querySelectorAll('button').forEach(b => (b.disabled = false)); }
  };
  async function loadQuiet(n, buffer) { loading = true; loadLossy = false; try { return await load(n, buffer); } finally { loading = false; } }

  // An opened file (dialog, home page recent list or browser picker): load it, then link it when its format allows.
  async function adopt(r) {
    if (!(await loadQuiet(r.name, r.buffer))) return null;
    if (r.id) linkTo(r, r.ext, r.key); else { id = rkey = null; ext = ''; }
    lossy = !!r.id && loadLossy;
    settled();
    if (r.conflictCopy) say('Open', `Another version of this file was kept next to it: ${r.conflictCopy}.`);
    return { name: r.name, buffer: r.buffer, linked: !!r.id };
  }
  async function open() {
    if (!files) { const f = await pickFile(accept, 'buffer'); return adopt({ name: f.name, buffer: f.buffer, id: null }); }
    const r = await files.open(app);
    if (!r) return null;
    if (r.error) { say('Open', r.error); return null; }
    return adopt(r);
  }

  // Save in place; Save as, a first save or a gone file ask where; Keep mine (or copy) writes "<name> (my copy)".
  async function write({ as = false, ext: want, copy = false }) {
    const lid = id, idn = ident, stale = () => ident !== idn; // New, undo past an Open or a Reload while this waits
    let dialog = as || !lid || state === 'gone';
    if (!dialog && lossy && !copy && !keepMine) { // a save over the file would remove what Desk could not open
      const a = await ask('Save', [], { message: "This file has parts Desk couldn't open. Saving over it will remove them.", ok: 'Save over it', other: 'Save as a new file' });
      if (!a || stale()) return false;
      if (a.other) dialog = true;
    }
    const e = dialog ? want || ext || (typeof defaultExt === 'function' ? defaultExt() : defaultExt) : ext;
    const base = (docname.value || 'Untitled').replace(/[\\/:*?"<>|]/g, '-').slice(0, 200);
    const gen = edits; // an edit made while the bytes are built is not in the file
    let data;
    try { data = await bytes(e); } catch (err) { say('Save', 'Could not save the file: ' + err.message); return false; }
    if (stale()) return false;
    if (!files) { download(base + '.' + e, new Blob([data])); if (statusEl) statusEl.textContent = 'Saved to Downloads'; return true; }
    const r = await files.save({ id: lid, name: base, ext: e, buffer: data, as: dialog, copy: !dialog && (copy || keepMine) });
    if (!r || stale()) return false;
    if (r.error) { say('Save', 'Could not save the file: ' + r.error); return false; }
    if (r.conflict) { showBar(r.conflict); return false; }
    linkTo(r, e, r.key);
    unsaved = edits !== gen; keepMine = false; lossy = false; showBar('same'); title();
    if (autoGen === gen) writeRecord(); else dropRecord(); // the record may name this file only once the autosave holds what it has
    if (statusEl) statusEl.textContent = 'Saved to ' + r.name;
    return true;
  }

  // Reload: unsaved work goes to "(my copy)" first (that save links this document to the copy). The original
  // is read through a fresh link from its recent key, so the current link keeps its old stamp until the load
  // succeeds: if it fails, a Save still sees the file as changed and never writes over it.
  async function reload() {
    const origKey = rkey, copied = unsaved;
    if (copied && !(await write({ copy: true }))) return;
    const kept = copied ? ` Your changes are in ${name}.` : '';
    const rl = await files.relink(origKey, 0, 0);
    if (!rl || rl.error) return say('Reload', `Could not reload the file: ${rl?.error || 'it is no longer in the recent list.'}${kept}`);
    const r = await files.reload(rl.id);
    if (r?.conflict === 'gone' && !copied) return showBar('gone');
    if (!r || r.error || r.conflict) return say('Reload', `Could not reload the file: ${r?.error || 'This file was moved or deleted.'}${kept}`);
    if (!(await loadQuiet(r.name, r.buffer))) return; // load said why; the bar and the old stamp stay
    linkTo({ ...r, id: rl.id }, r.ext, origKey);
    lossy = loadLossy;
    settled();
  }
  // A cancelled browser picker never settles, so the browser's open stays outside the guard.
  const saveNow = exclusive(write), reloadNow = exclusive(reload), openNow = files ? exclusive(open) : open, adoptNow = exclusive(adopt);

  if (files) {
    let restored = Promise.resolve(), inbox = Promise.resolve();
    // One file at a time, each after the last session's link is restored, so "unsaved" is known before asking.
    files.onIncoming(f => (inbox = inbox.then(() => restored).then(async () => {
      if (f.error) return say('Open', f.error);
      if ((unsaved || (!id && hasContent?.())) && !(await confirmBox('Open', 'Changes you have not saved to a file will be replaced.', 'Open'))) return;
      if ((await adoptNow(f)) === false) say('Open', 'Desk is busy with a save. Open the file again when it is done.');
    }).catch(err => say('Open', 'Could not open the file: ' + err.message))));
    addEventListener('focus', async () => {
      if (!id || busy) return;
      const was = id, at = ops, s = await files.check(id);
      if (busy || id !== was || ops !== at) return; // a save, open or reload ran meanwhile: the answer is stale
      if (s === 'gone' || (s === 'changed' && !keepMine)) showBar(s);
    });
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LK)); } catch {}
    if (saved?.key) restored = files.relink(saved.key, saved.size, saved.mtimeMs).then(r => {
      if (id) return; // a file was opened meanwhile
      if (!r) return unlink(); // no longer in the recent list
      if (r.error) { held = saved; return; } // could not look now (busy, locked): keep the record for the next start
      linkTo({ ...r, size: saved.size, mtimeMs: saved.mtimeMs }, r.ext, saved.key);
      unsaved ||= !!saved.dirty; lossy = !!saved.lossy;
      title();
      if (r.state !== 'same') showBar(r.state);
    }).catch(() => {}); // a failed relink leaves the document unlinked; an incoming file still opens
  }
  title();

  return {
    open: openNow, unlink,
    save: ({ as = false, ext: e } = {}) => saveNow({ as, ext: e }),
    ext: () => ext,
    dirty() { if (loading) return; edits++; unsaved = true; title(); },
    autosaved,
    linked: () => !!id,
    lossy() { if (loading) loadLossy = true; }, // from load: this file had parts the document could not keep
    isDirty: () => unsaved,
  };
}

const SYMBOLS = '© ® ™ ° ± × ÷ ≠ ≤ ≥ ≈ ∞ √ ∑ π µ Ω α β γ δ λ σ θ € £ ¥ ¢ § ¶ † • … – — « » ‹ › “ ” ‘ ’ ← → ↑ ↓ ↔ ⇒ ✓ ✗ ★ ☆ ♥ ♦ ♣ ♠ ☐ ☑ ☎ ✉ ☀ ☁ ☂ ♪ ½ ¼ ¾ ¹ ² ³ ∂ ∫ ∆ ∇ ∈ ∉ ∩ ∪ ⊂ ⊃ ∀ ∃'.split(' ');
const EMOJI = '😀 😂 😊 😍 🤔 😎 😢 😡 👍 👎 👏 🙏 💪 🎉 🔥 ⭐ ✅ ❌ ⚠️ 💡 📌 📎 📅 📈 📉 💰 🏆 🚀 ❤️ 💬'.split(' ');

/* ---------- Claude panel ----------
   Each app calls registerClaude({ app, context, prompts, actions, tasks }):
   context() -> { label, text } of what Claude should see; prompts: quick-prompt strings;
   actions: [[label, fn(replyText)]] shown under a reply; tasks: [{ label, prompt, schema, run(obj) }] for structured jobs. */
const MAX_CONTEXT = 400000; // characters, roughly 100k tokens
function mdToHtml(md) {
  const inline = s => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const lines = md.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (/^\s*\|.*\|\s*$/.test(l)) {
      close(); const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split('|')); i++; }
      i--; out.push('<table>' + rows.map((r, ri) => '<tr>' + r.map(c => `<td>${ri === 0 ? '<b>' + inline(c.trim()) + '</b>' : inline(c.trim())}</td>`).join('') + '</tr>').join('') + '</table>');
    } else if ((m = l.match(/^(#{1,3})\s+(.*)/))) { close(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!l.trim()) close();
    else { close(); out.push(`<p>${inline(l)}</p>`); }
  }
  close();
  return out.join('');
}
const mdToText = md => md.replace(/^#{1,3}\s+/gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1$2');

function registerClaude(cfg) {
  const btn = document.createElement('button');
  btn.className = 'qa claude-btn'; btn.title = 'Ask Claude (Ctrl+Shift+A)'; btn.innerHTML = '✦ Claude';
  document.querySelector('.appbar .spacer').before(btn);
  const panel = document.createElement('aside');
  panel.id = 'claude'; panel.className = 'no-print';
  panel.innerHTML = `<header><b>✦ Claude</b><span class="spacer"></span><button data-k title="Choose how Desk connects to Claude">Connection…</button><button data-x title="Close">✕</button></header>
    <div class="acct" hidden><span data-who></span><span class="spacer"></span><button data-out>Sign out</button></div>
    <div class="signin" hidden><div class="logo">✦</div><h3>Sign in to use Claude</h3><p data-sitext>Connect Desk to your claude.ai subscription (Pro, Max, Team or Enterprise). Requests count toward your plan's usage limits.</p><button class="primary" data-in>Sign in with Claude</button><p class="small" data-siwait hidden>A sign-in page has opened in your browser. Finish signing in there; this panel updates when you're done.</p><p class="small"><a href="#" data-usekey>Use an API key instead</a></p></div>
    <div class="ctx"><label><input type="checkbox" data-use checked> <span data-ctx></span></label></div>
    <div class="chips"></div>
    <textarea placeholder="Ask Claude to write, rewrite, summarize or explain… (Ctrl+Enter to send)" rows="4"></textarea>
    <div class="row"><button class="primary" data-send>Send</button><button data-stop hidden>Stop</button><span class="spacer"></span><span class="hint" data-status></span></div>
    <div class="out" tabindex="0"></div>
    <div class="acts"></div>
    <div class="foot">Claude can make mistakes, so check its work. <span data-bill></span></div>`;
  document.body.appendChild(panel);
  const q = s => panel.querySelector(s), ta = q('textarea'), out = q('.out'), acts = q('.acts'), status = q('[data-status]');
  // Keep typing and pasting in the panel away from the app's own shortcuts.
  for (const ev of ['keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut', 'input']) panel.addEventListener(ev, e => e.stopPropagation());
  let reqId = null, reply = '';
  const ai = window.deskAI;
  window.deskAI?.onDelta((id, t) => { if (id !== reqId) return; reply += t; out.textContent = reply; out.scrollTop = out.scrollHeight; status.textContent = 'Writing…'; });

  const BILL = { subscription: 'Uses your claude.ai plan (through Claude Code) and counts toward its usage limits.', apikey: 'Each request is billed to your Anthropic API account.' };
  ai?.getConfig().then(c => (q('[data-bill]').textContent = BILL[c.mode]));
  // Show the sign-in screen until a claude.ai account is connected (subscription mode only).
  let signedIn = false;
  async function refreshAccount() {
    if (!ai) return;
    const c = await ai.getConfig();
    const box = q('.signin'), acct = q('.acct');
    if (c.mode !== 'subscription') { signedIn = true; box.hidden = true; acct.hidden = true; panel.classList.remove('locked'); return; }
    const a = await ai.account();
    signedIn = a.loggedIn;
    box.hidden = signedIn; acct.hidden = !signedIn; panel.classList.toggle('locked', !signedIn);
    if (signedIn) q('[data-who]').textContent = `Signed in${a.email ? ' as ' + a.email : ''}${a.plan ? ' · ' + a.plan[0].toUpperCase() + a.plan.slice(1) + ' plan' : ''}`;
    else {
      q('[data-sitext]').textContent = !a.installed ? 'Desk signs in to your claude.ai subscription through Claude Code, which is not installed on this PC. Click below to get it, install it, then come back and sign in.' : a.otherLogin ? 'Claude Code on this PC is signed in with a Console (API) account, not a claude.ai subscription. Sign in with your claude.ai account to use your plan.' : 'Connect Desk to your claude.ai subscription (Pro, Max, Team or Enterprise). Requests count toward your plan\'s usage limits.';
      q('[data-in]').textContent = a.installed ? 'Sign in with Claude' : 'Get Claude Code';
    }
  }
  q('[data-in]').onclick = async () => {
    q('[data-in]').disabled = true; q('[data-siwait]').hidden = false;
    await ai.signIn();
    q('[data-in]').disabled = false; q('[data-siwait]').hidden = true;
    await refreshAccount();
    if (signedIn) status.textContent = 'Connected to your Claude subscription';
  };
  q('[data-out]').onclick = async () => { if (await confirmBox('Sign out', 'Sign out of your claude.ai account? This also signs out Claude Code on this PC.', 'Sign out')) { await ai.signOut(); refreshAccount(); } };
  q('[data-usekey]').onclick = e => { e.preventDefault(); setKey(); };
  addEventListener('focus', () => { if (document.body.classList.contains('claude-open')) refreshAccount(); });
  function refreshCtx() { const c = cfg.context(); q('[data-ctx]').textContent = c.text ? `Include ${c.label}` : 'Nothing selected to include'; q('[data-use]').disabled = !c.text; }
  function toggle(show = !document.body.classList.contains('claude-open')) {
    document.body.classList.toggle('claude-open', show);
    dispatchEvent(new Event('resize'));
    if (show) { refreshCtx(); refreshAccount(); ta.focus(); }
  }
  function busy(b) { q('[data-send]').disabled = b; q('[data-stop]').hidden = !b; panel.querySelectorAll('.chips button, .acts button').forEach(x => (x.disabled = b)); }
  function showActions() {
    acts.innerHTML = '';
    if (!reply) return;
    for (const [label, fn] of [...(cfg.actions || []), ['Copy', t => navigator.clipboard.writeText(mdToText(t))]]) {
      const b = document.createElement('button'); b.textContent = label;
      b.onclick = async () => { try { await fn(reply); status.textContent = label === 'Copy' ? 'Copied' : 'Done'; } catch (err) { say('Claude', err.message); } };
      acts.appendChild(b);
    }
  }
  async function run(prompt, task) {
    if (!ai) return say('Claude', 'Claude works in the installed Desk app, not in a web browser.');
    if (!signedIn) { await refreshAccount(); if (!signedIn) return; }
    prompt = prompt.trim(); if (!prompt) return ta.focus();
    const c = cfg.context(), useCtx = q('[data-use]').checked && c.text;
    if (useCtx && c.text.length > MAX_CONTEXT) return say('Claude', `The ${c.label} is too long to send in one request (${Math.round(c.text.length / 1000)}k characters). Select a smaller part and try again.`);
    reply = ''; out.textContent = ''; acts.innerHTML = ''; busy(true);
    status.textContent = task ? 'Working… this can take a minute' : 'Thinking…';
    if (task?.note) prompt += '\n\n' + task.note();
    reqId = Math.random().toString(36).slice(2);
    const r = await ai.ask({ id: reqId, app: cfg.app, prompt, context: useCtx ? c.text : '', schema: task?.schema });
    busy(false); reqId = null;
    if (r.cancelled) { status.textContent = 'Stopped'; showActions(); return; }
    if (r.error) { status.textContent = ''; out.textContent = r.error; if (r.signIn) refreshAccount(); else if (r.needKey) setKey(); return; }
    status.textContent = r.truncated ? 'Reply was cut off (too long)' : '';
    if (task) {
      let obj; try { obj = JSON.parse(r.text); } catch { out.textContent = 'Claude\'s reply could not be read. Try again.'; return; }
      try { out.textContent = await task.run(obj) || 'Done.'; } catch (err) { out.textContent = err.message; }
      return;
    }
    reply = r.text; out.textContent = reply; showActions();
  }
  async function setKey() {
    const c = await ai?.getConfig(); if (!c) return;
    const r = await ask('Connect to Claude', [
      { name: 'mode', label: 'Connect with', type: 'select', value: c.mode, options: [['subscription', 'My claude.ai subscription (Pro, Max, Team…)'], ['apikey', 'An Anthropic API key (billed per request)']] },
      { name: 'k', label: 'API key (only for the API key option; leave empty to keep the current one)', type: 'password', value: '' },
      ...(c.hasKey ? [{ name: 'rm', label: 'Remove the saved API key', type: 'checkbox' }] : []),
    ], { ok: 'Save', message: 'Subscription: Desk sends requests through Claude Code on this PC, signed in with your claude.ai account. ' + (c.claudeCode ? 'Claude Code was found.' : 'Claude Code was NOT found: install it from claude.com/code and sign in first.') + ' Requests count toward your plan\'s usage limits.\n\nAPI key: create one at platform.claude.com (a Console account with API credits). It is stored encrypted on this PC.' });
    if (!r) return;
    try {
      if (r.rm) await ai.clearKey();
      if (r.k.trim()) await ai.setKey(r.k);
      if (r.mode === 'apikey' && !r.k.trim() && (r.rm || !c.hasKey)) throw new Error('Enter an API key to use the API key option.');
      await ai.setMode(r.mode);
      q('[data-bill]').textContent = BILL[r.mode]; refreshAccount();
      status.textContent = r.mode === 'subscription' ? 'Using your claude.ai subscription' : 'Using your API key';
    } catch (err) { say('Claude', err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
  }
  for (const p of cfg.prompts || []) { const b = document.createElement('button'); b.textContent = p; b.onclick = () => { ta.value = p; run(p); }; q('.chips').appendChild(b); }
  for (const t of cfg.tasks || []) { const b = document.createElement('button'); b.textContent = t.label; b.className = 'task'; b.title = 'Type what you want in the box first, then click'; b.onclick = () => run(ta.value || t.prompt, t); q('.chips').appendChild(b); }
  q('[data-send]').onclick = () => run(ta.value);
  q('[data-stop]').onclick = () => reqId && ai.cancel(reqId);
  q('[data-x]').onclick = () => toggle(false);
  q('[data-k]').onclick = setKey;
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(ta.value); } if (e.key === 'Escape') toggle(false); });
  btn.addEventListener('mousedown', e => e.preventDefault()); // keep the document's selection
  btn.onclick = () => toggle();
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') { e.preventDefault(); toggle(); } }, true);
  document.addEventListener('selectionchange', () => { if (document.body.classList.contains('claude-open') && !panel.contains(document.activeElement)) refreshCtx(); });
  return { toggle, refresh: refreshCtx };
}

/* ---------- Charts: SVG drawing shared by Grid and Show ----------
   drawChart({ type, title, cats: [str], series: [{ name, vals: [num] }] }, W, H) -> SVG markup */
const CHART_PALETTE = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9e480e', '#636363', '#997300'];
function niceScale(min, max) {
  if (min === max) { max = min + 1; min = Math.min(0, min); }
  const raw = (max - min) / 5, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}
function drawChart(ch, W, H) {
  const { cats, series } = ch;
  const esc = s => escapeHtml(String(s));
  let out = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI, sans-serif" font-size="11">`;
  out += `<text x="${W / 2}" y="20" text-anchor="middle" font-size="14" fill="#404040">${esc(ch.title || '')}</text>`;
  const legend = (items, x, y) => items.map((s, i) => `<rect x="${x}" y="${y + i * 18}" width="10" height="10" fill="${CHART_PALETTE[i % 10]}"/><text x="${x + 14}" y="${y + i * 18 + 9}" fill="#404040">${esc(String(s).slice(0, 14))}</text>`).join('');
  if (!series.length || !cats.length) return out + `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#888">Select numbers to chart</text></svg>`;
  if (ch.type === 'pie' || ch.type === 'doughnut') {
    const vals = series[0].vals.map(x => Math.max(0, x)), tot = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = (W - 110) / 2, cy = H / 2 + 10, R = Math.min(cx, H / 2 - 30) - 6;
    let a = -Math.PI / 2;
    vals.forEach((x, i) => {
      const da = (x / tot) * Math.PI * 2, b = a + da, large = da > Math.PI ? 1 : 0;
      const p = (ang, r) => `${cx + r * Math.cos(ang)},${cy + r * Math.sin(ang)}`;
      out += da >= Math.PI * 2 - 1e-9 ? `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${CHART_PALETTE[i % 10]}"/>` : `<path d="M${cx},${cy} L${p(a, R)} A${R},${R} 0 ${large} 1 ${p(b, R)} Z" fill="${CHART_PALETTE[i % 10]}" stroke="#fff"/>`;
      if (da > 0.25) out += `<text x="${cx + R * 0.65 * Math.cos(a + da / 2)}" y="${cy + R * 0.65 * Math.sin(a + da / 2) + 4}" text-anchor="middle" fill="#fff" font-weight="600">${Math.round((x / tot) * 100)}%</text>`;
      a = b;
    });
    if (ch.type === 'doughnut') out += `<circle cx="${cx}" cy="${cy}" r="${R * 0.5}" fill="#fff"/>`;
    return out + legend(cats, W - 100, 40) + '</svg>';
  }
  const all = series.flatMap(s => s.vals), stacked = ch.type === 'stacked';
  const sums = cats.map((_, i) => series.reduce((t, s) => t + Math.max(0, s.vals[i]), 0));
  const { lo, hi, step } = niceScale(Math.min(0, ...all), stacked ? Math.max(...sums) : Math.max(0, ...all));
  const L = 50, T = 34, Rgt = series.length > 1 ? W - 110 : W - 16, B = H - 34, horiz = ch.type === 'bar';
  const scale = v => (horiz ? L + ((v - lo) / (hi - lo)) * (Rgt - L) : B - ((v - lo) / (hi - lo)) * (B - T));
  for (let v = lo; v <= hi + step / 2; v += step) {
    const p = scale(v), label = Number(v.toPrecision(10)).toLocaleString();
    out += horiz ? `<line x1="${p}" y1="${T}" x2="${p}" y2="${B}" stroke="#e5e5e5"/><text x="${p}" y="${B + 14}" text-anchor="middle" fill="#595959">${label}</text>` : `<line x1="${L}" y1="${p}" x2="${Rgt}" y2="${p}" stroke="#e5e5e5"/><text x="${L - 6}" y="${p + 4}" text-anchor="end" fill="#595959">${label}</text>`;
  }
  const n = cats.length, band = ((horiz ? B - T : Rgt - L) / n);
  const every = Math.ceil(n / Math.max(1, Math.floor((horiz ? B - T : Rgt - L) / 50)));
  cats.forEach((c, i) => { if (i % every) return; const p = (horiz ? T : L) + band * (i + 0.5); out += horiz ? `<text x="${L - 6}" y="${p + 4}" text-anchor="end" fill="#595959">${esc(c.slice(0, 10))}</text>` : `<text x="${p}" y="${B + 14}" text-anchor="middle" fill="#595959">${esc(c.slice(0, 12))}</text>`; });
  const zero = scale(Math.max(lo, 0));
  if (ch.type === 'col' || ch.type === 'bar' || stacked) {
    const bw = stacked ? band * 0.6 : (band * 0.7) / series.length;
    const base = cats.map(() => 0);
    series.forEach((s, si) => s.vals.forEach((v, i) => {
      const off = (horiz ? T : L) + band * i + band * 0.15 + (stacked ? band * 0.05 : bw * si);
      const a = stacked ? scale(base[i]) : zero, b = stacked ? scale(base[i] + Math.max(0, v)) : scale(v);
      if (stacked) base[i] += Math.max(0, v);
      out += horiz ? `<rect x="${Math.min(a, b)}" y="${off}" width="${Math.abs(b - a)}" height="${bw}" fill="${CHART_PALETTE[si % 10]}"><title>${esc(s.name)} · ${esc(cats[i])}: ${v}</title></rect>` : `<rect x="${off}" y="${Math.min(a, b)}" width="${bw}" height="${Math.abs(b - a)}" fill="${CHART_PALETTE[si % 10]}"><title>${esc(s.name)} · ${esc(cats[i])}: ${v}</title></rect>`;
    }));
  } else {
    series.forEach((s, si) => {
      const pts = s.vals.map((v, i) => [L + band * (i + 0.5), scale(v)]);
      if (ch.type === 'area') out += `<path d="M${pts[0][0]},${zero} ${pts.map(p => 'L' + p).join(' ')} L${pts[pts.length - 1][0]},${zero} Z" fill="${CHART_PALETTE[si % 10]}" opacity=".55"/>`;
      if (ch.type !== 'scatter') out += `<polyline points="${pts.join(' ')}" fill="none" stroke="${CHART_PALETTE[si % 10]}" stroke-width="2.5"/>`;
      pts.forEach((p, i) => (out += `<circle cx="${p[0]}" cy="${p[1]}" r="${ch.type === 'scatter' ? 4 : 3}" fill="${CHART_PALETTE[si % 10]}"><title>${esc(s.name)} · ${esc(cats[i])}: ${s.vals[i]}</title></circle>`));
    });
  }
  out += horiz ? `<line x1="${zero}" y1="${T}" x2="${zero}" y2="${B}" stroke="#bfbfbf"/>` : `<line x1="${L}" y1="${zero}" x2="${Rgt}" y2="${zero}" stroke="#bfbfbf"/>`;
  if (series.length > 1) out += legend(series.map(s => s.name), W - 100, 40);
  return out + '</svg>';
}
