"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mvlDesktop", {
  platform: process.platform,
  probeEncoders: () => ipcRenderer.invoke("mvl:probe"),
  pickSavePath: (o) => ipcRenderer.invoke("mvl:pickSave", o),
  exportStart: (o) => ipcRenderer.invoke("mvl:exportStart", o),
  exportFrame: (buf) => ipcRenderer.invoke("mvl:exportFrame", buf),
  exportFinish: () => ipcRenderer.invoke("mvl:exportFinish"),
  exportCancel: () => ipcRenderer.invoke("mvl:exportCancel"),
  showItem: (p) => ipcRenderer.invoke("mvl:showItem", p),
});
