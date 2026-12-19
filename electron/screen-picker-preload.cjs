const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('halunePicker', {
  choose: (id) => ipcRenderer.send('halune-pick:choose', id),
  cancel: () => ipcRenderer.send('halune-pick:cancel'),
});
