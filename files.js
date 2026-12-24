// Linked files: every path, dialog and disk write for the Desk windows lives here, in the main process.
// Pages only ever see opaque link ids (per window) and recent-list keys, never a path.
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const LINKABLE = { write: ['docx'], grid: ['grid.json', 'xlsx', 'xlsm'], show: ['show.json', 'pptx'] };
const OPEN_EXTS = { write: ['docx', 'html', 'htm', 'txt', 'doc', 'md', 'rtf'], grid: ['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'json'], show: ['pptx', 'json'] };
const MAX_READ = 512 * 1024 * 1024;
const RECENT_MAX = 20;

function linkable(app, fileName) {
  const lower = String(fileName).toLowerCase();
  const ext = (LINKABLE[app] || []).find(x => lower.endsWith('.' + x) && lower.length > x.length + 1);
  return ext ? { ext } : null;
}

// "b.grid.json" splits as ["b", "grid.json"], other names at the last dot.
function splitName(file) {
  const name = path.basename(file);
  const m = /^(.+?)\.((?:grid|show)\.json)$/i.exec(name) || /^(.+)\.([^.]+)$/.exec(name);
  return m ? [m[1], m[2]] : [name, ''];
}

// The app a dropped or "Open with" file opens in; .json only as .grid.json/.show.json.
function appForPath(p) {
  const ext = splitName(String(p))[1].toLowerCase();
  return Object.keys(OPEN_EXTS).find(a => LINKABLE[a].includes(ext) || (ext !== 'json' && OPEN_EXTS[a].includes(ext))) || null;
}

async function stamp(p) {
  try { const s = await fsp.stat(p); return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null; }
  catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
}

// Windows antivirus or the indexer can hold a new file for a moment; retry for about 100 ms.
async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return await fsp.rename(from, to); } catch (e) {
      if (i >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await new Promise(r => setTimeout(r, 25));
    }
  }
}

// Writes a temp file in the same folder, then renames it over the target, so a crash never leaves half a file.
async function writeAtomic(p, bytes) {
  const tmp = path.join(path.dirname(p), '.' + path.basename(p) + '.desk-tmp-' + crypto.randomBytes(6).toString('hex'));
  try {
    // Rename would replace a read-only file on some systems; honour the read-only flag everywhere.
    if (await stamp(p)) await fsp.access(p, fs.constants.W_OK);
    await fsp.writeFile(tmp, bytes, { flag: 'wx' });
    await renameRetry(tmp, p);
  } catch (e) {
    await fsp.unlink(tmp).catch(() => {});
    throw e;
  }
}

async function copyName(p) {
  const [base, ext] = splitName(p);
  for (let n = 1; ; n++) {
    const candidate = path.join(path.dirname(p), `${base} (my copy${n > 1 ? ' ' + n : ''})${ext ? '.' + ext : ''}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The name OneDrive gives the losing side of a sync conflict: <base>-<PC name>[-<n>].<ext>
async function findConflictCopy(p, host) {
  const [base, ext] = splitName(p);
  const re = new RegExp(`^${escapeRe(base)}-${escapeRe(String(host))}(-\\d+)?${ext ? '\\.' + escapeRe(ext) : ''}$`, 'i');
  try { return (await fsp.readdir(path.dirname(p))).find(n => re.test(n)) || null; } catch { return null; }
}

// Writes only if the file is still the one recorded in link.stamp; returns the new stamp or the conflict.
async function saveLinked(link, bytes) {
  const now = await stamp(link.path);
  if (!now) return { conflict: 'gone' };
  if (now.size !== link.stamp.size || now.mtimeMs !== link.stamp.mtimeMs) return { conflict: 'changed' };
  await writeAtomic(link.path, bytes);
  link.stamp = await stamp(link.path);
  return link.stamp;
}

// The dialog only asked about replacing the path the user chose; an extension added here must not hit an existing file.
async function saveAsPath(app, p, ext) {
  if (linkable(app, path.basename(p))?.ext === ext) return p;
  p += '.' + ext;
  if (await stamp(p) || fs.existsSync(p)) throw new Error('A file with that name already exists.');
  return p;
}

const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

class Recent {
  constructor(file) {
    this.file = file;
    try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); this.items = Array.isArray(v) ? v.filter(e => e && typeof e.key === 'string' && typeof e.path === 'string' && typeof e.app === 'string') : []; }
    catch { this.items = []; }
  }
  // Temp file then rename, so a crash mid-write never empties the list.
  save() {
    const tmp = this.file + '.desk-tmp-' + crypto.randomBytes(6).toString('hex');
    try { fs.writeFileSync(tmp, JSON.stringify(this.items)); fs.renameSync(tmp, this.file); }
    catch { try { fs.unlinkSync(tmp); } catch {} }
  }
  // Re-adding a path keeps its key, so a link saved in an autosave still finds it.
  add(p, app) {
    const old = this.items.find(e => samePath(e.path, p));
    const entry = { key: old ? old.key : crypto.randomUUID(), path: p, app, when: Date.now() };
    this.items = [entry, ...this.items.filter(e => e !== old)].slice(0, RECENT_MAX);
    this.save();
    return entry.key;
  }
  list() { return this.items.map(e => ({ key: e.key, name: path.basename(e.path), folder: path.dirname(e.path), app: e.app, when: e.when })); }
  entry(key) { return this.items.find(e => e.key === key); }
  path(key) { return this.entry(key)?.path; }
  remove(key) { this.items = this.items.filter(e => e.key !== key); this.save(); }
}

// The entry for a recent key, or null; an entry whose file is gone is dropped from the list.
async function liveRecent(recent, key) {
  const entry = typeof key === 'string' && recent.entry(key);
  if (!entry) return null;
  if (!(await fsp.access(path.parse(entry.path).root).then(() => true, () => false))) return { error: "The drive this file is on isn't available." }; // unplugged or unmapped: the file may be back later
  if (!(await stamp(entry.path))) { recent.remove(key); return 'gone'; }
  return entry;
}

/* ---- IPC ---- */
function register({ openWindow }) {
  const { ipcMain, dialog, app, BrowserWindow } = require('electron');
  const recent = new Recent(path.join(app.getPath('userData'), 'recent.json'));
  const links = new Map(); // webContents.id -> Map(link id -> {path, stamp})
  let nextDialog; // DESK_TEST only

  const linksOf = wc => {
    if (!links.has(wc.id)) { const id = wc.id; links.set(id, new Map()); wc.once('destroyed', () => links.delete(id)); }
    return links.get(wc.id);
  };
  const newLink = (wc, p, st) => { const id = crypto.randomUUID(); linksOf(wc).set(id, { path: p, stamp: st }); return id; };
  const getLink = (e, id) => {
    const l = typeof id === 'string' && links.get(e.sender.id)?.get(id);
    if (!l) throw new Error('Unknown file link.');
    return l;
  };
  const winOf = e => BrowserWindow.fromWebContents(e.sender);
  const appOf = e => { const a = winOf(e)?.deskApp; if (!LINKABLE[a]) throw new Error('This window has no files.'); return a; };
  const testDialog = () => { if (nextDialog === undefined) return undefined; const r = nextDialog; nextDialog = undefined; return r; };

  async function readStamped(p) {
    const s = await fsp.stat(p);
    if (s.size > MAX_READ) throw new Error('This file is larger than 512 MB.');
    const buf = await fsp.readFile(p);
    return { buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), stamp: { size: s.size, mtimeMs: s.mtimeMs } };
  }
  // The shape open() and file:incoming give a page; links the file when its format allows.
  async function openResult(wc, a, p) {
    const { buffer, stamp: st } = await readStamped(p);
    const lk = linkable(a, path.basename(p));
    return {
      id: lk ? newLink(wc, p, st) : null,
      name: path.basename(p),
      ext: lk ? lk.ext : splitName(p)[1].toLowerCase(),
      buffer, key: lk ? recent.add(p, a) : null, size: st.size, mtimeMs: st.mtimeMs,
      conflictCopy: await findConflictCopy(p, os.hostname()),
    };
  }
  const message = err => err.code === 'ENOENT' ? 'This file was moved or deleted.'
    : ['EPERM', 'EACCES', 'EBUSY'].includes(err.code) ? 'The file is read-only or open in another program.'
    : err.code === 'ENOSPC' ? 'The disk is full.' : err.message;
  const guard = fn => async (e, ...args) => { try { return await fn(e, ...args); } catch (err) { return { error: message(err) }; } };

  ipcMain.handle('files:open', guard(async (e, a) => {
    if (a !== appOf(e)) throw new Error('Unknown app.');
    let p = testDialog();
    if (p === undefined) {
      const r = await dialog.showOpenDialog(winOf(e), { title: 'Open', defaultPath: app.getPath('documents'), properties: ['openFile'], filters: [{ name: 'Documents', extensions: OPEN_EXTS[a] }] });
      p = r.canceled ? null : r.filePaths[0];
    }
    return p ? openResult(e.sender, a, p) : null;
  }));

  ipcMain.handle('files:save', guard(async (e, req) => {
    const a = appOf(e);
    const { id, name, ext, buffer, as, copy } = req || {};
    if (!(buffer instanceof ArrayBuffer || buffer instanceof Uint8Array)) throw new Error('Nothing to save.');
    if (typeof name !== 'string' || !name || name.length > 200 || /[\\/]/.test(name)) throw new Error('That file name cannot be used.');
    if (!LINKABLE[a].includes(ext)) throw new Error('That file type cannot be saved here.');
    if (id != null) getLink(e, id);
    const bytes = Buffer.from(buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer);
    const done = (lid, l) => ({ id: lid, name: path.basename(l.path), key: recent.add(l.path, a), size: l.stamp.size, mtimeMs: l.stamp.mtimeMs });

    if (copy && id != null) { // "Keep mine": write next to the original and link to the copy from now on
      const l = getLink(e, id);
      const target = await copyName(l.path);
      await writeAtomic(target, bytes);
      Object.assign(l, { path: target, stamp: await stamp(target) });
      return done(id, l);
    }
    if (id == null || as) {
      let p = testDialog();
      if (p === undefined) {
        const r = await dialog.showSaveDialog(winOf(e), { title: 'Save as', defaultPath: path.join(app.getPath('documents'), name + '.' + ext), filters: [{ name: ext, extensions: [ext] }] });
        p = r.canceled || !r.filePath ? null : r.filePath;
      }
      if (!p) return null;
      p = await saveAsPath(a, p, ext);
      await writeAtomic(p, bytes);
      const st = await stamp(p);
      if (id != null) { Object.assign(getLink(e, id), { path: p, stamp: st }); return done(id, getLink(e, id)); }
      const nid = newLink(e.sender, p, st);
      return done(nid, getLink(e, nid));
    }
    const l = getLink(e, id);
    const r = await saveLinked(l, bytes);
    return r.conflict ? r : done(id, l);
  }));

  ipcMain.handle('files:check', guard(async (e, id) => {
    const l = getLink(e, id);
    const now = await stamp(l.path);
    return !now ? 'gone' : now.size === l.stamp.size && now.mtimeMs === l.stamp.mtimeMs ? 'same' : 'changed';
  }));

  ipcMain.handle('files:reload', guard(async (e, id) => {
    const l = getLink(e, id);
    if (!(await stamp(l.path))) return { conflict: 'gone' };
    const { buffer, stamp: st } = await readStamped(l.path);
    l.stamp = st;
    return { name: path.basename(l.path), ext: linkable(appOf(e), path.basename(l.path)).ext, buffer, size: st.size, mtimeMs: st.mtimeMs };
  }));

  // An autosaved document links again through its recent key and the stamp it last saw.
  ipcMain.handle('files:relink', guard(async (e, key, size, mtimeMs) => {
    const a = appOf(e);
    const entry = typeof key === 'string' && recent.entry(key);
    if (!entry || entry.app !== a || !Number.isFinite(size) || !Number.isFinite(mtimeMs)) return null;
    const lk = linkable(a, path.basename(entry.path));
    if (!lk) return null;
    const now = await stamp(entry.path);
    const id = newLink(e.sender, entry.path, { size, mtimeMs });
    return { id, name: path.basename(entry.path), ext: lk.ext, state: !now ? 'gone' : now.size === size && now.mtimeMs === mtimeMs ? 'same' : 'changed' };
  }));

  ipcMain.handle('files:recent', () => recent.list());

  // Opens a file in its app's window (made if needed), as file:incoming, so the page asks before replacing unsaved work.
  // Recent, drop and "Open with" all end here; anything but an absolute path to an existing document is refused.
  async function openPathInApp(p) {
    const a = typeof p === 'string' && path.isAbsolute(p) ? appForPath(p) : null;
    let st = null;
    try { st = a && await stamp(p); } catch (err) { return { error: message(err) }; }
    if (!st) return { error: a ? 'This file was moved or deleted.' : 'This file cannot be opened here.' };
    let win = BrowserWindow.getAllWindows().find(w => w.deskApp === a);
    const fresh = !win;
    if (fresh) win = openWindow(a);
    else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    const send = async () => {
      try { win.webContents.send('file:incoming', await openResult(win.webContents, a, p)); }
      catch (err) { win.webContents.send('file:incoming', { error: message(err) }); }
    };
    if (fresh || win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
    else await send();
    return { ok: true };
  }

  ipcMain.handle('files:openRecent', guard(async (e, key) => {
    const entry = await liveRecent(recent, key);
    if (entry === 'gone' || entry?.error) return entry === 'gone' ? { error: 'gone' } : entry;
    if (!entry || !LINKABLE[entry.app]) return { error: 'This file is no longer in the recent list.' };
    const r = await openPathInApp(entry.path);
    if (r.error) return r;
    const home = winOf(e);
    if (home?.deskApp === 'home') home.close(); // the launcher steps aside, as it does for an app card
    return { ok: true };
  }));

  ipcMain.handle('files:setTitle', (e, text) => { winOf(e)?.setTitle(String(text).slice(0, 300)); });

  // A file dropped on a window: the preload sends its path; anything that is not a document is ignored.
  ipcMain.on('files:dropped', async (e, p) => {
    const from = winOf(e);
    if (!from?.deskApp || e.senderFrame !== e.sender.mainFrame) return;
    const r = await openPathInApp(p).catch(() => null);
    if (r?.ok && from.deskApp === 'home' && !from.isDestroyed()) from.close(); // the launcher steps aside, as for Recent
  });

  // Checks only (DESK_TEST=1): the path the next open or save dialog returns, and a drop without a real drag. Not there in normal runs.
  if (process.env.DESK_TEST === '1') {
    ipcMain.handle('files:testNextDialog', (_e, p) => { nextDialog = p == null ? null : String(p); return true; });
    ipcMain.handle('files:testOpenPath', (_e, p) => openPathInApp(p));
  }
  return { openPathInApp };
}

module.exports = { linkable, appForPath, stamp, writeAtomic, copyName, findConflictCopy, saveLinked, saveAsPath, Recent, liveRecent, register };
