// Desk desktop app: each of Write, Grid and Show opens in its own window.
// Start one directly with:  Desk.exe --open=write | grid | show   or open a document:  Desk.exe <path>
const { app, BrowserWindow, shell, session, dialog } = require('electron');
const path = require('path');

const APPS = {
  home: { page: 'index.html', title: 'Desk', icon: 'index' },
  write: { page: 'write.html', title: 'Desk Write', icon: 'write' },
  grid: { page: 'grid.html', title: 'Desk Grid', icon: 'grid' },
  show: { page: 'show.html', title: 'Desk Show', icon: 'show' },
};
const iconPath = name => path.join(app.isPackaged ? process.resourcesPath : __dirname, 'icons', APPS[name].icon + '.ico');
const appFromArgs = argv => { const a = argv.find(x => x.startsWith('--open=')); const n = a && a.slice(7); return APPS[n] ? n : 'home'; };
// A document path on the command line ("Open with", double-click): not a switch, absolute, and of a type an app opens.
const pathFromArgs = argv => argv.find(x => !x.startsWith('-') && path.isAbsolute(x) && require('./files').appForPath(x));
const appForFile = file => Object.keys(APPS).find(k => APPS[k].page === file);
const isWeb = url => /^(https?:|mailto:)/i.test(url);

function openWindow(name) {
  const win = new BrowserWindow({
    width: 1366, height: 860, minWidth: 900, minHeight: 560, show: false,
    title: APPS[name].title, icon: iconPath(name), backgroundColor: '#eef0f3',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, preload: path.join(__dirname, 'preload.js') },
  });
  win.removeMenu();
  // Its own taskbar button and icon, like separate programs.
  if (process.platform === 'win32') win.setAppDetails({ appId: 'Desk.' + name, appIconPath: iconPath(name), relaunchCommand: `"${process.execPath}" ${app.isPackaged ? '' : `"${__dirname}" `}--open=${name}`, relaunchDisplayName: APPS[name].title });
  win.loadFile(path.join(__dirname, APPS[name].page));
  win.once('ready-to-show', () => { if (name !== 'home') win.maximize(); win.show(); });
  win.on('page-title-updated', e => e.preventDefault()); // pages set the title through files:setTitle

  // Links in documents open in the normal web browser; app links open a new app window.
  win.webContents.setWindowOpenHandler(({ url }) => { if (isWeb(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    const u = new URL(url);
    if (u.protocol === 'file:') {
      const target = appForFile(path.basename(decodeURIComponent(u.pathname)));
      if (!target) return;
      const existing = BrowserWindow.getAllWindows().find(w => w.deskApp === target);
      if (existing) { existing.show(); existing.focus(); } else openWindow(target);
      if (name === 'home' && target !== 'home') win.close(); // the launcher steps aside once an app is open
    } else if (isWeb(url)) shell.openExternal(url);
  });
  win.deskApp = name;
  return win;
}

// A command-line path that could not be opened (locked, offline, gone): say so on the window that opened instead.
function openFailed(win, r) {
  if (!win || !r?.error) return;
  const tell = () => dialog.showMessageBox(win, { type: 'warning', title: 'Open', message: r.error });
  if (win.isVisible()) tell(); else win.once('ready-to-show', tell);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // A second start focuses that app's window: two windows of one app would share one autosave and link record.
  let openPathInApp; const pending = []; // set once files are registered; paths from second starts before that, in order
  app.on('second-instance', async (_e, argv) => {
    const p = pathFromArgs(argv);
    if (p && !openPathInApp) { pending.push(p); return; }
    const r = p ? await openPathInApp(p) : null;
    if (r?.ok) return;
    const name = appFromArgs(argv), existing = BrowserWindow.getAllWindows().find(w => w.deskApp === name);
    if (existing) { if (existing.isMinimized()) existing.restore(); existing.show(); existing.focus(); }
    openFailed(existing || openWindow(name), r);
  });
  app.whenReady().then(async () => {
    require('./ai').register();
    ({ openPathInApp } = require('./files').register({ openWindow }));
    // Checks only (tests/write-pages-check.js, DESK_TEST=1): the page as Save as PDF makes it. Not there in normal runs.
    if (process.env.DESK_TEST === '1') require('electron').ipcMain.handle('test:pdf', e => e.sender.printToPDF({ preferCSSPageSize: true, printBackground: true }).then(b => b.toString('base64')));
    app.setAppUserModelId('Desk');
    // "Save" in the apps shows the normal Windows Save dialog, starting in Documents.
    session.defaultSession.on('will-download', (_e, item) => {
      item.setSaveDialogOptions({ title: 'Save as', defaultPath: path.join(app.getPath('documents'), item.getFilename()) });
    });
    // Never let pages ask for camera, location and similar permissions.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'speaker-selection'].includes(permission)));
    const p = pathFromArgs(process.argv), r = p ? await openPathInApp(p) : null;
    const first = r?.ok ? null : openWindow(appFromArgs(process.argv));
    openFailed(first, r);
    for (const q of pending.splice(0)) { const r2 = await openPathInApp(q); if (r2.error) openFailed(first || BrowserWindow.getAllWindows()[0], r2); }
  });
  app.on('window-all-closed', () => app.quit());
}
