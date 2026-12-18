const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rovlo', {
  isElectron: true,
  platform: process.platform,
  getServerUrl: () => ipcRenderer.invoke('rovlo:get-server-url'),
  setServerUrl: (url) => ipcRenderer.invoke('rovlo:set-server-url', url),
  getAppInfo: () => ipcRenderer.invoke('rovlo:get-app-info'),
  openExternal: (url) => ipcRenderer.invoke('rovlo:open-external', url),
  onOpenSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('rovlo:open-settings', listener);
    return () => ipcRenderer.removeListener('rovlo:open-settings', listener);
  },
});
