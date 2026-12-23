// The only bridge between Desk pages and the main process: a few Claude calls and linked files (and, for the checks only, a PDF and a dialog result).
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('deskAI', {
  ask: req => ipcRenderer.invoke('ai:ask', req),
  cancel: id => ipcRenderer.invoke('ai:cancel', id),
  onDelta: fn => ipcRenderer.on('ai:delta', (_e, id, text) => fn(id, text)),
  hasKey: () => ipcRenderer.invoke('ai:hasKey'),
  getConfig: () => ipcRenderer.invoke('ai:getConfig'),
  account: () => ipcRenderer.invoke('ai:account'),
  signIn: () => ipcRenderer.invoke('ai:signIn'),
  signOut: () => ipcRenderer.invoke('ai:signOut'),
  setMode: mode => ipcRenderer.invoke('ai:setMode', mode),
  setKey: key => ipcRenderer.invoke('ai:setKey', key),
  clearKey: () => ipcRenderer.invoke('ai:clearKey'),
});
contextBridge.exposeInMainWorld('deskFiles', {
  open: app => ipcRenderer.invoke('files:open', app),
  save: req => ipcRenderer.invoke('files:save', req),
  check: id => ipcRenderer.invoke('files:check', id),
  reload: id => ipcRenderer.invoke('files:reload', id),
  relink: (key, size, mtimeMs) => ipcRenderer.invoke('files:relink', key, size, mtimeMs),
  recent: () => ipcRenderer.invoke('files:recent'),
  openRecent: key => ipcRenderer.invoke('files:openRecent', key),
  onIncoming: fn => ipcRenderer.on('file:incoming', (_e, f) => fn(f)),
  setTitle: text => ipcRenderer.invoke('files:setTitle', text),
});
// A file dropped where the page did not take it (Show's slide takes pictures) opens in its app. The path goes
// straight to main, which ignores anything that is not a document; the page never sees it.
addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', e => {
  const f = e.dataTransfer?.files[0];
  if (!e.isTrusted || e.defaultPrevented || !f) return; // only a real drop by the user
  let p = '';
  try { p = webUtils.getPathForFile(f); } catch {}
  if (!p) return; // a file with no place on disk (an image dragged inside the page)
  e.preventDefault();
  ipcRenderer.send('files:dropped', p);
});
if (process.env.DESK_TEST === '1') contextBridge.exposeInMainWorld('deskTest', { pdf: () => ipcRenderer.invoke('test:pdf'), nextDialog: p => ipcRenderer.invoke('files:testNextDialog', p), openPath: p => ipcRenderer.invoke('files:testOpenPath', p) });
