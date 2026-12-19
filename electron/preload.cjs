const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rovlo', {
  isElectron: true,
  platform: process.platform,
  getServerUrl: () => ipcRenderer.invoke('rovlo:get-server-url'),
  setServerUrl: (url) => ipcRenderer.invoke('rovlo:set-server-url', url),
  getAppInfo: () => ipcRenderer.invoke('rovlo:get-app-info'),
  openExternal: (url) => ipcRenderer.invoke('rovlo:open-external', url),
  notify: (payload) => ipcRenderer.invoke('rovlo:notify', payload),
  chooseScreen: () => ipcRenderer.invoke('rovlo:pick-screen'),
  setOwnerMenu: (isOwner) => ipcRenderer.send('rovlo:set-owner-menu', !!isOwner),
  onOpenChannel: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('rovlo:open-channel', listener);
    return () => ipcRenderer.removeListener('rovlo:open-channel', listener);
  },
  onOpenSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('rovlo:open-settings', listener);
    return () => ipcRenderer.removeListener('rovlo:open-settings', listener);
  },
});
