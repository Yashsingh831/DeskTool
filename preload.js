// The only bridge between Desk pages and the main process: a few Claude calls and linked files (and, for the checks only, a PDF and a dialog result).
const { contextBridge, ipcRenderer } = require('electron');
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
if (process.env.DESK_TEST === '1') contextBridge.exposeInMainWorld('deskTest', { pdf: () => ipcRenderer.invoke('test:pdf'), nextDialog: p => ipcRenderer.invoke('files:testNextDialog', p) });
