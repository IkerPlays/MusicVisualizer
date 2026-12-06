"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mvlDesktop", {
  platform: process.platform,
  arch: process.arch,
  pickSavePath: (o) => ipcRenderer.invoke("mvl:pickSave", o),
  fileOpen: (p) => ipcRenderer.invoke("mvl:fileOpen", p),
  fileWrite: (id, pos, buf) => ipcRenderer.invoke("mvl:fileWrite", id, pos, buf),
  fileClose: (id, discard) => ipcRenderer.invoke("mvl:fileClose", id, !!discard),
  showItem: (p) => ipcRenderer.invoke("mvl:showItem", p),
  installVersion: (url, name) => ipcRenderer.invoke("mvl:installVersion", url, name),
  onInstallProgress: (cb) => ipcRenderer.on("mvl:installProgress", (_e, p) => cb(p)),
  updateInstall: () => ipcRenderer.invoke("mvl:updateInstall"),
  updateCheck: () => ipcRenderer.invoke("mvl:updateCheck"),
  onUpdate: (cb) => ipcRenderer.on("mvl:update", (_e, msg) => cb(msg)),
});
