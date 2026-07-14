'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Puente seguro: el renderer solo puede pedir notificaciones, nada más.
contextBridge.exposeInMainWorld('oraculo', {
  notify: (title, body) => ipcRenderer.invoke('oraculo:notify', { title, body }),
  platform: process.platform
});

// Puente Bitso: el renderer pide acciones, pero el secreto y los candados viven en el main.
contextBridge.exposeInMainWorld('oraculoBitso', {
  connect: (key, secret, persist) => ipcRenderer.invoke('bitso:connect', { key, secret, persist }),
  loadStored: () => ipcRenderer.invoke('bitso:loadStored'),
  hasStored: () => ipcRenderer.invoke('bitso:hasStored'),
  disconnect: (forget) => ipcRenderer.invoke('bitso:disconnect', { forget }),
  status: () => ipcRenderer.invoke('bitso:status'),
  balances: () => ipcRenderer.invoke('bitso:balances'),
  setGuards: (g) => ipcRenderer.invoke('bitso:setGuards', g),
  placeOrder: (order) => ipcRenderer.invoke('bitso:placeOrder', order)
});

// Puente Telegram (notificaciones + autorización remota bidireccional)
contextBridge.exposeInMainWorld('oraculoTelegram', {
  send: (token, chatId, text) => ipcRenderer.invoke('tg:send', { token, chatId, text }),
  sendAuth: (token, chatId, text, authId) => ipcRenderer.invoke('tg:sendAuth', { token, chatId, text, authId }),
  listen: (token, chatId, enable) => ipcRenderer.invoke('tg:listen', { token, chatId, enable }),
  onCallback: (cb) => ipcRenderer.on('tg:callback', (_e, d) => cb(d)),
  onCommand: (cb) => ipcRenderer.on('tg:command', (_e, d) => cb(d))
});

// Puente de logs persistentes (para análisis posterior)
contextBridge.exposeInMainWorld('oraculoLog', {
  write: (entry) => ipcRenderer.invoke('log:write', entry),
  dir: () => ipcRenderer.invoke('log:dir'),
  open: () => ipcRenderer.invoke('log:open'),
  tail: (lines) => ipcRenderer.invoke('log:tail', { lines })
});
