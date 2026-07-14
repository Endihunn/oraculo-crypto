'use strict';

const { app, BrowserWindow, ipcMain, Notification, shell, safeStorage, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const fs = require('fs');

const isDev = process.argv.includes('--dev');
let mainWindow = null;
let tray = null;
let isQuiting = false;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 880,
    minWidth: 960,
    minHeight: 660,
    backgroundColor: '#06070d',
    show: false,
    autoHideMenuBar: true,
    // Barra de título oculta + controles nativos sobrepuestos (look limpio y futurista)
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#080a14',
      symbolColor: '#7fe9ff',
      height: 40
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  // Cualquier link externo se abre en el navegador del sistema, nunca dentro de la app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Al cerrar la ventana se oculta a la bandeja (systray) en vez de salir.
  // Para salir de verdad: menú del tray → "Salir".
  mainWindow.on('close', (e) => {
    if (!isQuiting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

function showOraculo() {
  if (!mainWindow) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;
  let img = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
  if (!img.isEmpty()) img = img.resize({ width: 16, height: 16 });
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('ORÁCULO');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir ORÁCULO', click: () => showOraculo() },
    { type: 'separator' },
    { label: 'Salir', click: () => { isQuiting = true; app.quit(); } },
  ]));
  tray.on('click', () => showOraculo());
  tray.on('double-click', () => showOraculo());
}

app.whenReady().then(() => {
  // Necesario en Windows para que las notificaciones nativas muestren el nombre correcto.
  app.setAppUserModelId('com.darth.oraculo');
  appendLog({ level: 'info', cat: 'app', msg: 'start' });
  createWindow();
  createTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Marca salida real para que el handler 'close' deje cerrar de verdad (no solo ocultar).
app.on('before-quit', () => { isQuiting = true; });

// --- IPC: notificaciones nativas del sistema operativo ---
ipcMain.handle('oraculo:notify', (_evt, payload) => {
  const { title, body } = payload || {};
  if (!Notification.isSupported()) return false;
  const n = new Notification({
    title: title || 'ORÁCULO',
    body: body || '',
    silent: false,
    urgency: 'critical'
  });
  n.on('click', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
  n.show();
  return true;
});

/* ============================================================
   INTEGRACIÓN BITSO (proceso principal — el secreto nunca llega al renderer)
   - Firma HMAC-SHA256
   - Credenciales cifradas en disco con safeStorage (cifrado del SO)
   - Candados: armado (kill switch), tope por operación y tope diario
   ============================================================ */
const bitsoState = {
  key: null, secret: null, connected: false,
  armed: false, maxOrderMxn: 200, dailyCapMxn: 500, minOrderMxn: 30,
  spentTodayMxn: 0, dayStamp: null
};
const credFile = () => path.join(app.getPath('userData'), 'oraculo-bitso.dat');

function saveCreds() {
  try {
    if (!safeStorage.isEncryptionAvailable()) { appendLog({ level: 'warn', cat: 'bitso', msg: 'no se guardó: cifrado del SO no disponible' }); return false; }
    const enc = safeStorage.encryptString(JSON.stringify({ key: bitsoState.key, secret: bitsoState.secret }));
    fs.writeFileSync(credFile(), enc);
    appendLog({ level: 'info', cat: 'bitso', msg: 'credenciales guardadas (cifradas)' });
    return true;
  } catch (e) { appendLog({ level: 'error', cat: 'bitso', msg: 'guardado de credenciales falló', data: { error: e.message } }); return false; }
}
function loadCredsFromDisk() {
  try {
    if (!fs.existsSync(credFile())) return null;
    return JSON.parse(safeStorage.decryptString(fs.readFileSync(credFile())));
  } catch { return null; }
}
let lastNonce = 0;
function nextNonce() { let n = Date.now(); if (n <= lastNonce) n = lastNonce + 1; lastNonce = n; return String(n); }
function bitsoAuth(method, reqPath, bodyStr) {
  const nonce = nextNonce();   // estrictamente creciente (evita colisión de nonce en llamadas rápidas)
  const sig = crypto.createHmac('sha256', bitsoState.secret).update(nonce + method + reqPath + (bodyStr || '')).digest('hex');
  return `Bitso ${bitsoState.key}:${nonce}:${sig}`;
}
let bitsoChain = Promise.resolve();
function bitsoRequest(method, reqPath, bodyObj) {
  // El nonce (en bitsoAuth) se calcula al EJECUTAR; serializamos para que lleguen en orden a Bitso.
  const run = () => new Promise((resolve, reject) => {
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : '';
    const headers = { 'Authorization': bitsoAuth(method, reqPath, bodyStr) };
    if (bodyStr) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(bodyStr); }
    const req = https.request({ hostname: 'api.bitso.com', path: reqPath, method, headers, timeout: 15000 }, res => {
      let data = ''; res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('Respuesta inválida de Bitso')); } });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado')));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
  const p = bitsoChain.then(run, run);          // espera a la anterior (éxito o error) y ejecuta
  bitsoChain = p.then(() => {}, () => {});       // mantener viva la cadena pase lo que pase
  return p;
}
function rollDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (bitsoState.dayStamp !== today) { bitsoState.dayStamp = today; bitsoState.spentTodayMxn = 0; }
}

ipcMain.handle('bitso:connect', async (_e, { key, secret, persist }) => {
  if (!key || !secret) return { ok: false, error: 'Faltan credenciales' };
  bitsoState.key = String(key).trim(); bitsoState.secret = String(secret).trim(); bitsoState.connected = false;
  try {
    const r = await bitsoRequest('GET', '/api/v3/balance');
    if (r && r.success) {
      bitsoState.connected = true;
      const persisted = persist ? saveCreds() : false;
      return { ok: true, balances: r.payload.balances, persisted };
    }
    bitsoState.key = null; bitsoState.secret = null;
    return { ok: false, error: (r && r.error && r.error.message) || 'Credenciales rechazadas' };
  } catch (e) { bitsoState.key = null; bitsoState.secret = null; return { ok: false, error: e.message }; }
});
ipcMain.handle('bitso:hasStored', () => ({ hasStored: fs.existsSync(credFile()) }));
ipcMain.handle('bitso:loadStored', async () => {
  const c = loadCredsFromDisk();
  if (!c) return { ok: false, error: 'No hay credenciales guardadas' };
  bitsoState.key = c.key; bitsoState.secret = c.secret; bitsoState.connected = false;
  try {
    const r = await bitsoRequest('GET', '/api/v3/balance');
    if (r && r.success) { bitsoState.connected = true; return { ok: true, balances: r.payload.balances }; }
    return { ok: false, error: (r && r.error && r.error.message) || 'Credenciales inválidas' };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('bitso:disconnect', (_e, { forget } = {}) => {
  bitsoState.key = null; bitsoState.secret = null; bitsoState.connected = false; bitsoState.armed = false;
  if (forget) { try { fs.unlinkSync(credFile()); } catch {} }
  return { ok: true };
});
ipcMain.handle('bitso:status', () => ({ connected: bitsoState.connected, armed: bitsoState.armed, hasStored: fs.existsSync(credFile()), spentTodayMxn: bitsoState.spentTodayMxn }));
ipcMain.handle('bitso:balances', async () => {
  if (!bitsoState.connected) return { ok: false, error: 'No conectado' };
  try {
    const r = await bitsoRequest('GET', '/api/v3/balance');
    if (r && r.success) return { ok: true, balances: r.payload.balances };
    const err = (r && r.error && r.error.message) || 'Error al leer saldos';
    appendLog({ level: 'warn', cat: 'bitso', msg: 'balances rechazado', data: { error: err } });
    return { ok: false, error: err };
  } catch (e) { appendLog({ level: 'error', cat: 'bitso', msg: 'balances excepción', data: { error: e.message } }); return { ok: false, error: e.message }; }
});
ipcMain.handle('bitso:setGuards', (_e, g) => {
  bitsoState.armed = !!g.armed;
  if (g.maxOrderMxn != null) bitsoState.maxOrderMxn = Number(g.maxOrderMxn) || 0;
  if (g.dailyCapMxn != null) bitsoState.dailyCapMxn = Number(g.dailyCapMxn) || 0;
  if (g.minOrderMxn != null) bitsoState.minOrderMxn = Number(g.minOrderMxn) || 0;
  return { ok: true, armed: bitsoState.armed };
});
ipcMain.handle('bitso:placeOrder', async (_e, order) => {
  rollDay();
  const valueMxn = Number(order.valueMxn) || 0;
  const isBuy = order.side === 'buy';
  // ----- CANDADOS (defensa en profundidad, también en el proceso principal) -----
  if (!bitsoState.connected) return { ok: false, error: 'Bitso no conectado' };
  if (!bitsoState.armed) return { ok: false, error: 'Trading DESARMADO (kill switch activo)' };
  if (valueMxn <= 0) return { ok: false, error: 'Valor de la orden inválido' };
  if (valueMxn < bitsoState.minOrderMxn) return { ok: false, error: `Por debajo del mínimo (${bitsoState.minOrderMxn} MXN)` };
  if (valueMxn > bitsoState.maxOrderMxn) return { ok: false, error: `Excede el tope por operación (${bitsoState.maxOrderMxn} MXN)` };
  // El tope diario limita CAPITAL DESPLEGADO: solo cuenta compras, nunca bloquea una venta protectora.
  if (isBuy && bitsoState.spentTodayMxn + valueMxn > bitsoState.dailyCapMxn) return { ok: false, error: `Excede el tope diario de compra (${bitsoState.dailyCapMxn} MXN)` };
  const body = { book: order.book, side: order.side, type: order.type };
  if (order.type === 'limit') { body.major = String(order.major); body.price = String(order.price); }
  else if (isBuy && order.minor != null) body.minor = String(order.minor);
  else body.major = String(order.major);
  try {
    const r = await bitsoRequest('POST', '/api/v3/orders', body);
    if (r && r.success) {
      if (isBuy) bitsoState.spentTodayMxn += valueMxn;
      appendLog({ level: 'info', cat: 'order', msg: 'placed', data: { book: order.book, side: order.side, type: order.type, valueMxn, oid: r.payload && r.payload.oid } });
      return { ok: true, payload: r.payload };
    }
    appendLog({ level: 'warn', cat: 'order', msg: 'rejected', data: { book: order.book, side: order.side, valueMxn, error: (r && r.error && r.error.message) } });
    return { ok: false, error: (r && r.error && r.error.message) || 'Bitso rechazó la orden' };
  } catch (e) { appendLog({ level: 'error', cat: 'order', msg: 'exception', data: { error: e.message } }); return { ok: false, error: e.message }; }
});

// --- Telegram (opcional) ---
ipcMain.handle('tg:send', (_e, { token, chatId, text }) => new Promise(resolve => {
  if (!token || !chatId) return resolve({ ok: false });
  const body = JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
  const req = https.request({ hostname: 'api.telegram.org', path: `/bot${token}/sendMessage`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout: 12000 },
    res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ ok: res.statusCode === 200, error: j && j.description }); }); });
  req.on('error', e => resolve({ ok: false, error: e.message }));
  req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
  req.write(body); req.end();
}));

/* ============================================================
   CAPTURA DE LOGS (para análisis posterior)
   - JSONL diario en userData/logs/oraculo-YYYY-MM-DD.jsonl
   - NUNCA registra llaves, secretos ni tokens
   ============================================================ */
const logDir = () => path.join(app.getPath('userData'), 'logs');
function appendLog(entry) {
  try {
    const dir = logDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const e = Object.assign({ t: new Date().toISOString(), level: 'info', cat: 'app' }, entry || {});
    fs.appendFileSync(path.join(dir, `oraculo-${e.t.slice(0, 10)}.jsonl`), JSON.stringify(e) + '\n');
  } catch {}
}
ipcMain.handle('log:write', (_e, entry) => { appendLog(entry); return true; });
ipcMain.handle('log:dir', () => ({ dir: logDir() }));
ipcMain.handle('log:open', () => { const d = logDir(); try { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); } catch {} return shell.openPath(d); });
ipcMain.handle('log:tail', (_e, { lines = 1000 } = {}) => {
  try {
    const f = path.join(logDir(), `oraculo-${new Date().toISOString().slice(0, 10)}.jsonl`);
    if (!fs.existsSync(f)) return { ok: true, lines: [], file: f };
    const all = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    return { ok: true, lines: all.slice(-lines), file: f };
  } catch (e) { return { ok: false, error: e.message }; }
});
process.on('uncaughtException', err => appendLog({ level: 'error', cat: 'main', msg: 'uncaughtException', data: { error: String((err && err.message) || err) } }));
process.on('unhandledRejection', err => appendLog({ level: 'error', cat: 'main', msg: 'unhandledRejection', data: { error: String((err && err.message) || err) } }));

/* ============================================================
   TELEGRAM BIDIRECCIONAL — autorización remota de órdenes (modo Semi)
   - Long-polling de getUpdates (un solo lector por bot: usa un bot DEDICADO)
   - Solo acepta callbacks del chat autorizado (seguridad)
   ============================================================ */
const tgPoll = { token: '', chatId: '', offset: 0, running: false };
function tgApi(token, method, params, timeoutMs) {
  return new Promise(resolve => {
    const body = JSON.stringify(params || {});
    const req = https.request({ hostname: 'api.telegram.org', path: `/bot${token}/${method}`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout: timeoutMs || 12000 },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } }); });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.write(body); req.end();
  });
}
async function tgLoop() {
  if (!tgPoll.running) return;
  const token = tgPoll.token;
  try {
    const r = await tgApi(token, 'getUpdates', { offset: tgPoll.offset, timeout: 30, allowed_updates: ['callback_query', 'message'] }, 40000);
    if (r && r.ok && Array.isArray(r.result)) {
      for (const u of r.result) {
        tgPoll.offset = u.update_id + 1;
        const cq = u.callback_query;
        if (cq) {
          const chat = cq.message && cq.message.chat && String(cq.message.chat.id);
          if (!chat || chat !== String(tgPoll.chatId)) continue;   // SEGURIDAD: solo el chat autorizado
          const approved = String(cq.data || '').startsWith('ok:');
          tgApi(token, 'answerCallbackQuery', { callback_query_id: cq.id, text: approved ? 'Aprobado ✅' : 'Rechazado ❌' });
          if (cq.message) tgApi(token, 'editMessageText', { chat_id: chat, message_id: cq.message.message_id, text: (cq.message.text || '') + '\n\n' + (approved ? '✅ APROBADO' : '❌ RECHAZADO') });
          if (mainWindow) mainWindow.webContents.send('tg:callback', { data: cq.data });
          appendLog({ level: 'info', cat: 'telegram', msg: approved ? 'auth approved' : 'auth rejected' });
          continue;
        }
        const m = u.message;
        if (m && m.text && m.text.trim().startsWith('/')) {
          const chat = m.chat && String(m.chat.id);
          if (chat && chat === String(tgPoll.chatId)) {   // SEGURIDAD: solo el chat autorizado
            if (mainWindow) mainWindow.webContents.send('tg:command', { text: m.text.trim() });
            appendLog({ level: 'info', cat: 'telegram', msg: 'command', data: { cmd: m.text.trim().split(/\s+/)[0] } });
          }
        }
      }
    }
  } catch {}
  if (tgPoll.running) setTimeout(tgLoop, 400);
}
ipcMain.handle('tg:listen', async (_e, { token, chatId, enable }) => {
  if (!enable || !token || !chatId) { tgPoll.running = false; return { ok: true, running: false }; }
  tgPoll.token = token; tgPoll.chatId = String(chatId);
  if (!tgPoll.running) {
    tgPoll.running = true;
    const r = await tgApi(token, 'getUpdates', { offset: -1, timeout: 0 });   // primar: ignora mensajes viejos
    if (r && r.ok && r.result && r.result.length) tgPoll.offset = r.result[r.result.length - 1].update_id + 1;
    tgApi(token, 'setMyCommands', { commands: [
      { command: 'estado', description: 'Estado del bot' },
      { command: 'saldo', description: 'Saldos y patrimonio' },
      { command: 'precios', description: 'Precios del watchlist' },
      { command: 'estrategia', description: 'Niveles y señales' },
      { command: 'bitacora', description: 'Últimos eventos' },
      { command: 'armar', description: 'Armar trading' },
      { command: 'desarmar', description: 'Desarmar (kill switch)' },
      { command: 'simular', description: 'Simulación on|off' },
      { command: 'modo', description: 'off|semi|auto|sellauto' },
      { command: 'panico', description: 'Paro total de emergencia' },
      { command: 'ayuda', description: 'Lista de comandos' }
    ] });
    tgLoop();
  }
  return { ok: true, running: true };
});
ipcMain.handle('tg:sendAuth', (_e, { token, chatId, text, authId }) => tgApi(token, 'sendMessage', {
  chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
  reply_markup: { inline_keyboard: [[{ text: '✅ Aprobar', callback_data: 'ok:' + authId }, { text: '❌ Rechazar', callback_data: 'no:' + authId }]] }
}).then(r => ({ ok: !!(r && r.ok) })));
