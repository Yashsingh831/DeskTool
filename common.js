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
   item: { t: 'btn'|'sel'|'color'|'menu'|'br', label, icon, title, big, on(value), id, options: [[value, text]], items: [[text, fn] | '-'], value }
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
    });
    host.dispatchEvent(new Event('tabchange'));
  }
  function makeItem(it) {
    let el;
    if (it.t === 'br') { el = document.createElement('div'); el.className = 'br'; return el; }
    if (it.t === 'sel') {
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
function ask(title, fields = [], { ok = 'OK', message = '', cancel = 'Cancel' } = {}) {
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
    btns.innerHTML = (cancel ? `<button value="cancel" type="button" data-c>${escapeHtml(cancel)}</button>` : '') + `<button value="ok" class="primary">${escapeHtml(ok)}</button>`;
    f.appendChild(btns);
    d.appendChild(f);
    document.body.appendChild(d);
    let result = null;
    btns.querySelector('[data-c]')?.addEventListener('click', () => d.close());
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
