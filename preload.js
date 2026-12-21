// The only bridge between Desk pages and the main process: a few Claude calls, nothing else (and, for the checks only, a PDF).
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
if (process.env.DESK_TEST === '1') contextBridge.exposeInMainWorld('deskTest', { pdf: () => ipcRenderer.invoke('test:pdf') });
