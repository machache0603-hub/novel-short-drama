'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('canvasHelper', Object.freeze({
  state: () => ipcRenderer.invoke('canvas-helper:state'),
  pair: value => ipcRenderer.invoke('canvas-helper:pair', value),
  setEnabled: enabled => ipcRenderer.invoke('canvas-helper:enabled', enabled === true),
  openDoubao: () => ipcRenderer.invoke('canvas-helper:open'),
  openOriginalSession: () => ipcRenderer.invoke('canvas-helper:open-original'),
  setProfileCapacity: value => ipcRenderer.invoke('canvas-helper:profile-capacity', value),
  setReferenceCacheEnabled: enabled => ipcRenderer.invoke('canvas-helper:reference-cache-enabled', enabled === true),
  setReferenceReuse: enabled => ipcRenderer.invoke('canvas-helper:reference-cache-reuse', enabled === true),
  setReferenceCacheLimit: gigabytes => ipcRenderer.invoke('canvas-helper:reference-cache-limit', gigabytes),
  chooseReferenceCacheDirectory: () => ipcRenderer.invoke('canvas-helper:reference-cache-choose'),
  resetReferenceCacheDirectory: () => ipcRenderer.invoke('canvas-helper:reference-cache-default'),
  clearReferenceCache: () => ipcRenderer.invoke('canvas-helper:reference-cache-clear'),
  checkForUpdates: () => ipcRenderer.invoke('canvas-helper:update-check'),
  downloadUpdate: () => ipcRenderer.invoke('canvas-helper:update-download'),
  installUpdate: () => ipcRenderer.invoke('canvas-helper:update-install'),
  stopAndInstallUpdate: () => ipcRenderer.invoke('canvas-helper:update-stop-install'),
  disconnectConnection: () => ipcRenderer.invoke('canvas-helper:disconnect', true),
  recheckUpdateTasks: () => ipcRenderer.invoke('canvas-helper:update-recheck'),
  onState: callback => {
    const listener = (_, value) => callback(value);
    ipcRenderer.on('canvas-helper:state', listener);
    return () => ipcRenderer.removeListener('canvas-helper:state', listener);
  }
}));
