const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('haluneToast', {
  open: () => ipcRenderer.send('halune-toast:open'),
  close: () => ipcRenderer.send('halune-toast:close'),
});
