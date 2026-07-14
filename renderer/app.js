'use strict';

/* ============================================================
   ORÁCULO — lógica de la terminal
   Datos en vivo: Binance (público, sin API key)
   FX USD→MXN: open.er-api.com (sin clave)
   ============================================================ */

const REST_ENDPOINTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const WS_ENDPOINTS   = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443'];

const CATALOG = [
  'BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','AVAXUSDT',
  'LINKUSDT','TRXUSDT','DOTUSDT','TONUSDT','LTCUSDT','BCHUSDT','NEARUSDT','APTUSDT',
  'ARBUSDT','OPUSDT','INJUSDT','SUIUSDT','SHIBUSDT','PEPEUSDT','UNIUSDT','AAVEUSDT',
  'ATOMUSDT','FILUSDT','ETCUSDT','RENDERUSDT','POLUSDT','SEIUSDT','TIAUSDT','WIFUSDT',
  'HBARUSDT'
];

const NAMES = {
  BTC:'Bitcoin', ETH:'Ethereum', SOL:'Solana', BNB:'BNB', XRP:'XRP', DOGE:'Dogecoin',
  ADA:'Cardano', AVAX:'Avalanche', LINK:'Chainlink', TRX:'TRON', DOT:'Polkadot', TON:'Toncoin',
  LTC:'Litecoin', BCH:'Bitcoin Cash', NEAR:'NEAR', APT:'Aptos', ARB:'Arbitrum', OP:'Optimism',
  INJ:'Injective', SUI:'Sui', SHIB:'Shiba Inu', PEPE:'Pepe', UNI:'Uniswap', AAVE:'Aave',
  ATOM:'Cosmos', FIL:'Filecoin', ETC:'Ethereum Classic', RENDER:'Render', POL:'Polygon',
  SEI:'Sei', TIA:'Celestia', WIF:'dogwifhat', HBAR:'Hedera'
};

// colores por activo para la barra de asignación
const PF_COLORS  = { BTCUSDT:'#f7931a', ETHUSDT:'#9d6bff', XRPUSDT:'#22e7ff', HBARUSDT:'#1dffb0' };
const PF_PALETTE = ['#22e7ff','#ff2e9a','#9d6bff','#1dffb0','#ffcf6b','#ff3d6b','#5ad1ff','#b6ff5a'];
function pfColor(sym, i) { return PF_COLORS[sym] || PF_PALETTE[i % PF_PALETTE.length]; }

const STORE_KEY = 'oraculo.state.v3';

// Marcos temporales de la gráfica (rango visible -> interval/limit de Binance)
const TIMEFRAMES = [
  { id: '1H', label: '1H', interval: '1m',  limit: 60,  title: 'Última hora' },
  { id: '5H', label: '5H', interval: '5m',  limit: 60,  title: 'Últimas 5 horas' },
  { id: '1D', label: '1D', interval: '15m', limit: 96,  title: 'Último día' },
  { id: '1S', label: '1S', interval: '1h',  limit: 168, title: 'Última semana' },
  { id: '1M', label: '1M', interval: '4h',  limit: 180, title: 'Último mes' },
  { id: '1A', label: '1A', interval: '1d',  limit: 365, title: 'Último año' },
  { id: '5A', label: '5A', interval: '1w',  limit: 260, title: 'Últimos 5 años (velas semanales)' },
  { id: 'MAX', label: 'MAX', interval: '1M', limit: 156, title: 'Histórico completo (velas mensuales, desde ~2017)' }
];
const DEFAULT_TF = '1H';

// Estrategia inicial: escalera de compra/venta por activo (alertas pre-armadas).
function strategyAlerts() {
  const A = (symbol, dir, price, action, note) =>
    ({ id: 's_' + symbol + '_' + dir + '_' + price, symbol, dir, price, action, note, armed: true, triggeredAt: null });
  return [
    // BTC — núcleo: acumular en caídas, tomar en resistencias
    A('BTCUSDT', 'below', 58000,  'BUY',  'DCA · 1er escalón'),
    A('BTCUSDT', 'below', 52000,  'BUY',  'DCA · soporte intermedio'),
    A('BTCUSDT', 'below', 46000,  'BUY',  'Compra fuerte · soporte mayor 46-48k'),
    A('BTCUSDT', 'above', 79000,  'SELL', 'Resistencia 50/200 MA · toma parcial'),
    A('BTCUSDT', 'above', 106000, 'SELL', 'Resistencia fuerte · toma mayor'),
    // ETH
    A('ETHUSDT', 'below', 1750, 'BUY',  'DCA · acumular debilidad'),
    A('ETHUSDT', 'below', 1550, 'BUY',  'Compra fuerte · soporte profundo'),
    A('ETHUSDT', 'above', 2600, 'SELL', 'Objetivo base · toma parcial'),
    A('ETHUSDT', 'above', 3400, 'SELL', 'Objetivo base alto · toma mayor'),
    // XRP
    A('XRPUSDT', 'below', 1.05, 'BUY',  'Compra · soporte 1.00-1.10'),
    A('XRPUSDT', 'above', 2.50, 'SELL', 'Objetivo base · toma parcial'),
    A('XRPUSDT', 'above', 3.40, 'SELL', 'Objetivo base alto · toma mayor'),
    A('XRPUSDT', 'above', 5.00, 'SELL', 'Escenario ETF · toma fuerte'),
    // HBAR — reducir concentración en los rebotes
    A('HBARUSDT', 'below', 0.078, 'BUY',  'Sobreventa · soporte'),
    A('HBARUSDT', 'above', 0.20,  'SELL', 'Objetivo base · baja concentración'),
    A('HBARUSDT', 'above', 0.30,  'SELL', 'Objetivo base alto · toma mayor'),
    A('HBARUSDT', 'above', 0.45,  'SELL', 'Escenario RWA/ETF · toma fuerte')
  ];
}

const DEFAULT_STATE = {
  watchlist: ['HBARUSDT', 'ETHUSDT', 'XRPUSDT', 'BTCUSDT'],
  holdings: { HBARUSDT: 748.71387047, ETHUSDT: 0.02133562, XRPUSDT: 20.679383, BTCUSDT: 0.00036555 },
  alerts: strategyAlerts(),
  chartTf: {},
  settings: { notify: true, sound: true, fxMxn: 17.32, ccy: 'MXN', pfReal: false, bitsoPersist: true, invertidoMxn: 3075, feePct: 0.78, tradeMode: true, ind: { ma: true, rsi: false, alerts: true, bb: false, macd: false, sr: false }, trading: { mode: 'off', dryRun: true, maxOrderMxn: 200, dailyCapMxn: 500, minOrderMxn: 30, buyMxn: 200, sellPct: 100, cooldownSec: 60, stopLossPct: 25, autoRearm: false, rearmPct: 3, tgToken: '', tgChat: '' } }
};
let state = loadState();

// caches en memoria
const els = {};
const cardData = {};
const latest = {};
const tapeEls = {};
const priceMap = {};
let universe = [];
const flashTimers = {};
const drawTs = {};

// estructura cacheada del panel de patrimonio
let pfSig = '';
const pfSegEls = {};
const pfLegEls = {};

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
function el(tag, cls, txt) { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; }

// ============================================================ PERSISTENCIA
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const p = JSON.parse(raw);
    return {
      watchlist: Array.isArray(p.watchlist) ? p.watchlist : structuredClone(DEFAULT_STATE.watchlist),
      holdings: (p.holdings && typeof p.holdings === 'object') ? p.holdings : {},
      chartTf: (p.chartTf && typeof p.chartTf === 'object') ? p.chartTf : {},
      alerts: Array.isArray(p.alerts) ? p.alerts : [],
      settings: (() => { const s = Object.assign({}, DEFAULT_STATE.settings, p.settings || {}); s.ind = Object.assign({ ma: true, rsi: false, alerts: true, bb: false, macd: false, sr: false }, s.ind || {}); s.trading = Object.assign({ mode: 'off', dryRun: true, maxOrderMxn: 200, dailyCapMxn: 500, minOrderMxn: 30, buyMxn: 200, sellPct: 100, cooldownSec: 60, stopLossPct: 25, autoRearm: false, rearmPct: 3, tgToken: '', tgChat: '' }, s.trading || {}); return s; })()
    };
  } catch { return structuredClone(DEFAULT_STATE); }
}
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch {} }

// ============================================================ CAPTURA DE EVENTOS / LOGS (análisis posterior)
const eventLog = [];
function logEvent(level, cat, msg, data) {
  const e = { t: Date.now(), level, cat, msg, data };
  eventLog.unshift(e); if (eventLog.length > 400) eventLog.pop();
  try { if (window.oraculoLog) window.oraculoLog.write({ level, cat, msg, data }); } catch {}
  return e;
}
window.addEventListener('error', ev => logEvent('error', 'renderer', (ev.message || 'error') + (ev.filename ? ' @ ' + (String(ev.filename).split('/').pop()) + ':' + ev.lineno : '')));
window.addEventListener('unhandledrejection', ev => logEvent('error', 'renderer', 'promise: ' + ((ev.reason && ev.reason.message) || ev.reason || 'rejection')));
async function exportLogs() {
  let lines = [];
  if (window.oraculoLog) { try { const r = await window.oraculoLog.tail(5000); if (r && r.ok) lines = r.lines; } catch {} }
  const text = lines.length ? lines.join('\n') : eventLog.slice().reverse().map(e => JSON.stringify(e)).join('\n');
  const blob = new Blob([text], { type: 'application/x-ndjson' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = `oraculo-logs-${new Date().toISOString().slice(0, 10)}.jsonl`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// ============================================================ UTILIDADES
const baseOf = (sym) => sym.replace(/USDT$/, '');
const nameOf = (sym) => NAMES[baseOf(sym)] || baseOf(sym);

function fmtPrice(p) {
  p = Number(p);
  if (!isFinite(p)) return '—';
  let dec;
  if (p >= 1) dec = 2; else if (p >= 0.01) dec = 4; else if (p >= 0.0001) dec = 6; else dec = 8;
  return p.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function fmtPct(p) { const n = Number(p); return (n >= 0 ? '+' : '') + n.toFixed(2) + '%'; }
function fmtCompact(n) { n = Number(n); return isFinite(n) ? n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 }) : '—'; }
function fmtAmount(n) { n = Number(n); return n.toLocaleString('en-US', { maximumFractionDigits: n >= 1 ? 4 : 8 }); }

// dinero en la moneda elegida (el valor base siempre llega en USD)
function fmtMoney(usd) {
  const ccy = state.settings.ccy || 'MXN';
  const fx = Number(state.settings.fxMxn) || 17.0;
  if (ccy === 'USD') return '$' + Number(usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return Number(usd * fx).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' MXN';
}

// ============================================================ RED (REST con respaldo)
let restIdx = 0;
async function apiGet(path) {
  let lastErr;
  for (let i = 0; i < REST_ENDPOINTS.length; i++) {
    const idx = (restIdx + i) % REST_ENDPOINTS.length;
    try {
      const r = await fetch(REST_ENDPOINTS[idx] + path, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      restIdx = idx;
      return await r.json();
    } catch (e) { lastErr = e; }
  }
  logEvent('error', 'net', 'apiGet falló', { path, error: lastErr && lastErr.message });
  throw lastErr;
}

// ============================================================ AVATAR
function buildAvatar(sym, extraCls) {
  const base = baseOf(sym).toLowerCase();
  const wrap = el('div', 'coin-avatar' + (extraCls ? ' ' + extraCls : ''));
  wrap.appendChild(el('span', 'monogram', baseOf(sym).slice(0, 4)));
  const img = el('img', 'coin-icon');
  img.alt = ''; img.loading = 'lazy';
  img.src = `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@1.0.0/svg/color/${base}.svg`;
  img.addEventListener('error', () => { img.style.display = 'none'; });
  wrap.appendChild(img);
  return wrap;
}

// ============================================================ STATS / CONEXIÓN
function updateStats() {
  $('#stat-coins').textContent = String(state.watchlist.length);
  $('#stat-alerts').textContent = String(state.alerts.filter(a => a.armed).length);
}
let connState = 'off';
function setConn(s) {
  if (s === connState) return;
  connState = s;
  $('#conn').dataset.state = s;
  $('#conn-label').textContent = s === 'live' ? 'EN VIVO' : s === 'connecting' ? 'CONECTANDO' : 'SIN CONEXIÓN';
  logEvent(s === 'off' ? 'warn' : 'info', 'ws', 'conexión: ' + s);
}

// ============================================================ PANEL DE PATRIMONIO
// saldos reales de Bitso (cache) — para el patrimonio basado en la API
let realBalances = null;
function priceUsdOf(cur) {
  if (cur === 'usd') return 1;
  const sym = cur.toUpperCase() + 'USDT';
  if (latest[sym]) return latest[sym].price;
  if (priceMap[sym] != null) return priceMap[sym];
  return null;
}
async function refreshRealBalances() {
  if (!window.oraculoBitso) return;
  try {
    const s = await window.oraculoBitso.status();
    if (!(s && s.connected)) return;
    const b = await window.oraculoBitso.balances();
    if (b && b.ok) {
      const rb = {};
      (b.balances || []).forEach(x => { const tot = Number(x.total) || 0; if (tot > 0) rb[(x.currency || '').toLowerCase()] = tot; });
      realBalances = rb;
      logEvent('info', 'bitso', 'saldos sincronizados', { n: Object.keys(rb).length });
      pfSig = ''; renderPortfolio();
    }
  } catch {}
}
function portfolioParts() {
  const fx = Number(state.settings.fxMxn) || 17;
  let totalUsd = 0, prevUsd = 0; const parts = [];
  if (state.settings.pfReal && realBalances) {
    const entries = [];
    Object.keys(realBalances).forEach(cur => {
      const amt = realBalances[cur]; if (!(amt > 0)) return;
      let vUsd, pct = 0, sym = null;
      if (cur === 'mxn') vUsd = amt / fx;
      else if (cur === 'usd') vUsd = amt;
      else { const p = priceUsdOf(cur); if (p == null) return; vUsd = amt * p; sym = cur.toUpperCase() + 'USDT'; pct = (latest[sym] && latest[sym].pct) || 0; }
      entries.push({ key: cur, label: cur.toUpperCase(), v: vUsd, pct, sym, amt });
    });
    entries.sort((a, b) => b.v - a.v);
    entries.forEach((e, i) => { totalUsd += e.v; prevUsd += e.v / (1 + e.pct / 100); parts.push({ key: e.key, label: e.label, v: e.v, color: e.sym ? pfColor(e.sym, i) : '#5a6285' }); });
    return { totalUsd, prevUsd, parts, real: true };
  }
  const held = state.watchlist.filter(s => (Number(state.holdings[s]) || 0) > 0 && latest[s]);
  held.forEach((s, i) => { const amt = Number(state.holdings[s]), px = latest[s].price, pct = latest[s].pct; const v = amt * px; totalUsd += v; prevUsd += v / (1 + pct / 100); parts.push({ key: s, label: baseOf(s), v, color: pfColor(s, i) }); });
  return { totalUsd, prevUsd, parts, real: false };
}
function renderPortfolio() {
  const pf = $('#portfolio');
  const liveReal = state.settings.pfReal && realBalances;
  if (!state.watchlist.length && !liveReal) { pf.hidden = true; return; }
  pf.hidden = false;
  const fx = Number(state.settings.fxMxn) || 17.0, ccy = state.settings.ccy || 'MXN';
  const { totalUsd, prevUsd, parts, real } = portfolioParts();

  $('#pf-total').textContent = parts.length ? fmtMoney(totalUsd) : '—';
  const srcEl = $('#pf-src'); if (srcEl) srcEl.textContent = real ? 'Bitso (real)' : 'manual';

  const inv = Number(state.settings.invertidoMxn) || 0;
  const plEl = $('#pf-pl');
  if (inv > 0 && parts.length) {
    const totMxn = totalUsd * fx, pl = totMxn - inv, plPct = pl / inv * 100;
    plEl.textContent = (pl >= 0 ? '+' : '') + pl.toLocaleString('es-MX', { maximumFractionDigits: 0 }) + ' MXN (' + (pl >= 0 ? '+' : '') + plPct.toFixed(1) + '%)';
    plEl.className = 'pf-pl ' + (pl >= 0 ? 'up' : 'down');
  } else { plEl.textContent = '—'; plEl.className = 'pf-pl'; }

  const pf24 = prevUsd > 0 ? (totalUsd / prevUsd - 1) * 100 : 0;
  const e24 = $('#pf-24');
  e24.textContent = '24h ' + (pf24 >= 0 ? '+' : '') + pf24.toFixed(2) + '%';
  e24.className = 'pf-24 ' + (pf24 >= 0 ? 'up' : 'down');

  const sig = parts.map(p => p.key).join(',') + '|' + ccy + '|' + (real ? 'r' : 'm');
  if (sig !== pfSig) {
    pfSig = sig;
    const alloc = $('#pf-alloc'), legend = $('#pf-legend');
    alloc.innerHTML = ''; legend.innerHTML = '';
    for (const k in pfSegEls) delete pfSegEls[k];
    for (const k in pfLegEls) delete pfLegEls[k];
    parts.forEach(p => {
      const seg = el('div', 'pf-seg'); seg.style.background = p.color; seg.style.width = (totalUsd > 0 ? p.v / totalUsd * 100 : 0) + '%';
      alloc.appendChild(seg); pfSegEls[p.key] = seg;
      const leg = el('div', 'pf-leg'); const dot = el('span', 'pf-leg-dot'); dot.style.background = p.color;
      const pctEl = el('b', null, (totalUsd > 0 ? (p.v / totalUsd * 100).toFixed(1) : '0') + '%');
      leg.append(dot, document.createTextNode(' ' + p.label + ' '), pctEl);
      legend.appendChild(leg); pfLegEls[p.key] = pctEl;
    });
  } else {
    parts.forEach(p => {
      if (pfSegEls[p.key]) pfSegEls[p.key].style.width = (totalUsd > 0 ? p.v / totalUsd * 100 : 0) + '%';
      if (pfLegEls[p.key]) pfLegEls[p.key].textContent = (totalUsd > 0 ? (p.v / totalUsd * 100).toFixed(1) : '0') + '%';
    });
  }

  state.watchlist.forEach(s => updatePosition(s, totalUsd));
}

function updatePosition(sym, totalUsd) {
  const ref = els[sym]; if (!ref || !ref.posWrap) return;
  const real = state.settings.pfReal && realBalances;
  const amt = real ? (Number(realBalances[baseOf(sym).toLowerCase()]) || 0) : (Number(state.holdings[sym]) || 0);
  if (amt <= 0 || !latest[sym]) { ref.posWrap.hidden = true; return; }
  ref.posWrap.hidden = false;
  const v = amt * latest[sym].price;
  ref.posAmt.textContent = fmtAmount(amt) + ' ' + baseOf(sym);
  ref.posVal.textContent = fmtMoney(v);
  ref.posAlloc.textContent = totalUsd > 0 ? (v / totalUsd * 100).toFixed(1) + '%' : '—';
}

// ============================================================ CINTA DE COTIZACIONES
function renderTape() {
  const tape = $('#tape'), track = $('#tape-track');
  for (const k in tapeEls) delete tapeEls[k];
  track.innerHTML = '';
  if (!state.watchlist.length) { tape.hidden = true; return; }
  tape.hidden = false;
  for (let copy = 0; copy < 2; copy++) {
    state.watchlist.forEach(sym => {
      const item = el('div', 'tape-item');
      const s = el('span', 'tape-sym', baseOf(sym));
      const p = el('span', 'tape-price', latest[sym] ? '$' + fmtPrice(latest[sym].price) : '—');
      const pctVal = latest[sym] ? latest[sym].pct : 0;
      const pc = el('span', 'tape-pct ' + (pctVal >= 0 ? 'up' : 'down'), latest[sym] ? fmtPct(pctVal) : '');
      item.append(s, p, pc);
      track.appendChild(item);
      (tapeEls[sym] = tapeEls[sym] || []).push({ priceEl: p, pctEl: pc });
    });
  }
}
function updateTape(sym) {
  const arr = tapeEls[sym]; if (!arr) return;
  const d = latest[sym]; if (!d) return;
  arr.forEach(({ priceEl, pctEl }) => {
    priceEl.textContent = '$' + fmtPrice(d.price);
    pctEl.textContent = fmtPct(d.pct);
    pctEl.className = 'tape-pct ' + (d.pct >= 0 ? 'up' : 'down');
  });
}

// ============================================================ CUADRÍCULA DE TARJETAS
function renderGrid() {
  const grid = $('#grid');
  for (const k in els) delete els[k];
  grid.innerHTML = '';
  $('#empty').hidden = state.watchlist.length > 0;

  state.watchlist.forEach((sym, i) => {
    const card = el('div', 'card');
    card.style.animationDelay = (i * 0.06) + 's';
    card.dataset.sym = sym;

    const head = el('div', 'card-head');
    head.appendChild(buildAvatar(sym));
    const id = el('div', 'coin-id');
    id.append(el('div', 'coin-sym', baseOf(sym)), el('div', 'coin-name', nameOf(sym)));
    head.appendChild(id);
    const rm = el('button', 'card-remove', '×');
    rm.title = 'Quitar'; rm.addEventListener('click', () => removeCoin(sym));
    head.appendChild(rm);
    card.appendChild(head);

    const prow = el('div', 'price-row');
    const price = el('div', 'price'); price.innerHTML = '<span class="cur">$</span>—';
    const pct = el('div', 'pct up', '—');
    prow.append(price, pct);
    card.appendChild(prow);

    // posición (holdings)
    const pos = el('div', 'position'); pos.hidden = true;
    const posAmt = el('span', 'pos-amt', '—');
    const posVal = el('span', 'pos-val', '—');
    const posAlloc = el('span', 'pos-alloc', '—');
    pos.append(posAmt, posVal, posAlloc);
    card.appendChild(pos);

    // gráfica con selector de marco temporal
    const chart = el('div', 'chart');
    const chartTabs = el('div', 'chart-tabs');
    const curTf = state.chartTf[sym] || (cardData[sym] && cardData[sym].tf) || DEFAULT_TF;
    if (cardData[sym]) cardData[sym].tf = curTf;
    TIMEFRAMES.forEach(tf => {
      const b = el('button', 'tf-btn' + (tf.id === curTf ? ' active' : ''), tf.label);
      b.dataset.tf = tf.id; b.title = tf.title;
      b.addEventListener('click', () => setTimeframe(sym, tf.id));
      chartTabs.appendChild(b);
    });
    const chartDelta = el('span', 'chart-delta', '—');
    chartTabs.appendChild(chartDelta);
    const holder = el('div', 'chart-canvas-holder');
    const spark = el('canvas', 'spark');
    spark.addEventListener('click', () => openChartModal(sym));
    const expand = el('button', 'chart-expand', '⤢'); expand.title = 'Ampliar gráfica';
    expand.addEventListener('click', () => openChartModal(sym));
    holder.append(spark, expand);
    chart.append(chartTabs, holder);
    card.appendChild(chart);

    const stats = el('div', 'card-stats');
    const high = kpi('MÁX 24H'), low = kpi('MÍN 24H'), vol = kpi('VOLUMEN');
    stats.append(high.box, low.box, vol.box);
    card.appendChild(stats);

    // panel de trading diario (consciente de comisiones)
    const trade = el('div', 'trade'); trade.hidden = !state.settings.tradeMode;
    const th = el('div', 'trade-head');
    const tVerdict = el('span', 'trade-verdict', '—');
    th.append(el('span', 'trade-title', 'TRADING DIARIO'), tVerdict);
    const bar = el('div', 'trade-bar');
    const tZone = el('div', 'trade-zone'), tBuy = el('div', 'trade-tick buy'), tSell = el('div', 'trade-tick sell'), tMark = el('div', 'trade-mark');
    bar.append(tZone, tBuy, tSell, tMark);
    const ends = el('div', 'trade-ends'); const tLo = el('span', 'lo', '—'), tHi = el('span', 'hi', '—'); ends.append(tLo, tHi);
    const lv = el('div', 'trade-levels');
    const buyL = el('span', 'tl buy'); buyL.innerHTML = 'COMPRA ≤ <b>—</b>';
    const sellL = el('span', 'tl sell'); sellL.innerHTML = 'VENTA ≥ <b>—</b>';
    lv.append(buyL, sellL);
    const foot = el('div', 'trade-foot');
    const tNet = el('span', 'trade-net', '—');
    const calcBtn = el('button', 'trade-calc', 'CALCULAR');
    calcBtn.addEventListener('click', () => openCalc(sym));
    foot.append(tNet, calcBtn);
    trade.append(th, bar, ends, lv, foot);
    card.appendChild(trade);
    const tradeRefs = { wrap: trade, verdict: tVerdict, zone: tZone, tickBuy: tBuy, tickSell: tSell, mark: tMark, lo: tLo, hi: tHi, buyB: buyL.querySelector('b'), sellB: sellL.querySelector('b'), net: tNet };

    const zone = el('div', 'alerts-zone');
    const zhead = el('div', 'alerts-head');
    zhead.appendChild(el('span', 'alerts-title', 'ALERTAS'));
    const addBtn = el('button', 'add-alert', '+ ALERTA');
    addBtn.addEventListener('click', () => openAlertModal(sym));
    zhead.appendChild(addBtn);
    const chips = el('div', 'alert-chips');
    zone.append(zhead, chips);
    card.appendChild(zone);

    grid.appendChild(card);

    els[sym] = { card, price, pct, high: high.val, low: low.val, vol: vol.val, spark, chartTabs, delta: chartDelta, chips, posWrap: pos, posAmt, posVal, posAlloc, trade: tradeRefs };

    if (latest[sym]) applyData(sym, latest[sym], false);
    renderAlerts(sym);
    if (cardData[sym] && cardData[sym].klines && cardData[sym].klines.length) { drawSpark(sym); updateDelta(sym); } else fetchKlines(sym, (cardData[sym] && cardData[sym].tf) || DEFAULT_TF);
  });
}
function kpi(label) {
  const box = el('div', 'kpi');
  box.appendChild(el('div', 'kpi-label', label));
  const val = el('div', 'kpi-value', '—');
  box.appendChild(val);
  return { box, val };
}

// ============================================================ DATOS EN VIVO
function applyData(sym, d, flash = true) {
  const ref = els[sym]; if (!ref) return;
  const prev = ref.price.dataset.p ? Number(ref.price.dataset.p) : null;

  ref.price.innerHTML = '<span class="cur">$</span>' + fmtPrice(d.price);
  ref.price.dataset.p = d.price;
  ref.pct.textContent = (d.pct >= 0 ? '▲ ' : '▼ ') + fmtPct(d.pct);
  ref.pct.className = 'pct ' + (d.pct >= 0 ? 'up' : 'down');
  ref.high.textContent = '$' + fmtPrice(d.high);
  ref.low.textContent  = '$' + fmtPrice(d.low);
  ref.vol.textContent  = fmtCompact(d.vol);

  if (flash && prev != null && d.price !== prev) {
    const dir = d.price > prev ? 'flash-up' : 'flash-down';
    ref.price.classList.remove('flash-up', 'flash-down');
    void ref.price.offsetWidth;
    ref.price.classList.add(dir);
    clearTimeout(flashTimers[sym]);
    flashTimers[sym] = setTimeout(() => ref.price.classList.remove('flash-up', 'flash-down'), 650);
  }

  if (cardData[sym] && cardData[sym].klines && cardData[sym].klines.length) {
    cardData[sym].klines[cardData[sym].klines.length - 1] = d.price;
    const now = performance.now();
    if (!drawTs[sym] || now - drawTs[sym] > 180) { drawTs[sym] = now; drawSpark(sym); updateDelta(sym); }
  }
  updateTrade(sym);
}

function onTicker(d) {
  const sym = d.s;
  const data = { price: parseFloat(d.c), pct: parseFloat(d.P), high: parseFloat(d.h), low: parseFloat(d.l), vol: parseFloat(d.q) };
  latest[sym] = data;
  applyData(sym, data, true);
  updateTape(sym);
  checkAlerts(sym, data.price);
  updatePeak(sym, data.price);
  checkStopLoss(sym, data.price);
  if (state.settings.trading && state.settings.trading.autoRearm) checkRearm(sym, data.price);
  renderPortfolio();
  if (chartState.sym === sym && !document.getElementById('modal-chart').hidden) updateChartLive(data);
}

// ============================================================ SPARKLINE
async function fetchKlines(sym, tfId) {
  const tf = TIMEFRAMES.find(t => t.id === tfId) || TIMEFRAMES[0];
  try {
    const raw = await apiGet(`/api/v3/klines?symbol=${sym}&interval=${tf.interval}&limit=${tf.limit}`);
    const closes = raw.map(k => parseFloat(k[4]));
    cardData[sym] = cardData[sym] || {};
    cardData[sym].klines = closes;
    cardData[sym].tf = tf.id;
    if (latest[sym]) closes[closes.length - 1] = latest[sym].price;
    drawSpark(sym);
    updateDelta(sym);
  } catch {}
}

function setTimeframe(sym, tfId) {
  state.chartTf[sym] = tfId; save();
  const ref = els[sym];
  if (ref && ref.chartTabs) ref.chartTabs.querySelectorAll('.tf-btn').forEach(b => b.classList.toggle('active', b.dataset.tf === tfId));
  fetchKlines(sym, tfId);
}

// cambio % a lo largo de la ventana visible de la gráfica
function updateDelta(sym) {
  const ref = els[sym], data = cardData[sym];
  if (!ref || !ref.delta || !data || !data.klines || data.klines.length < 2) return;
  const v = data.klines, chg = (v[v.length - 1] / v[0] - 1) * 100;
  ref.delta.textContent = (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%';
  ref.delta.className = 'chart-delta ' + (chg >= 0 ? 'up' : 'down');
}

// ============================================================ GRÁFICA AMPLIADA (velas japonesas)
let chartState = { sym: null, tf: DEFAULT_TF, candles: [], ma50: [], ma200: [], rsi: [], viewStart: 0, viewCount: 0 };
let chartHover = null;
let chartDrag = null;

// indicadores
function sma(arr, period) {
  const out = new Array(arr.length).fill(null); let sum = 0;
  for (let i = 0; i < arr.length; i++) { sum += arr[i]; if (i >= period) sum -= arr[i - period]; if (i >= period - 1) out[i] = sum / period; }
  return out;
}
function rsiArr(arr, period) {
  const out = new Array(arr.length).fill(null);
  if (arr.length <= period) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= period; i++) { const ch = arr[i] - arr[i - 1]; if (ch >= 0) g += ch; else l -= ch; }
  let aG = g / period, aL = l / period;
  out[period] = aL === 0 ? 100 : 100 - 100 / (1 + aG / aL);
  for (let i = period + 1; i < arr.length; i++) {
    const ch = arr[i] - arr[i - 1];
    aG = (aG * (period - 1) + (ch > 0 ? ch : 0)) / period;
    aL = (aL * (period - 1) + (ch < 0 ? -ch : 0)) / period;
    out[i] = aL === 0 ? 100 : 100 - 100 / (1 + aG / aL);
  }
  return out;
}
function ema(arr, period) {
  const out = new Array(arr.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null, count = 0, seed = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i]; if (v == null) continue;
    if (prev == null) { count++; seed += v; if (count === period) { prev = seed / period; out[i] = prev; } }
    else { prev = v * k + prev * (1 - k); out[i] = prev; }
  }
  return out;
}
function bollinger(arr, period, mult) {
  const mid = sma(arr, period);
  const up = new Array(arr.length).fill(null), low = new Array(arr.length).fill(null);
  for (let i = period - 1; i < arr.length; i++) {
    let s = 0; for (let j = i - period + 1; j <= i; j++) s += arr[j];
    const m = s / period; let v = 0; for (let j = i - period + 1; j <= i; j++) v += (arr[j] - m) ** 2;
    const sd = Math.sqrt(v / period); up[i] = m + mult * sd; low[i] = m - mult * sd;
  }
  return { mid, up, low };
}
function macdCalc(closes) {
  const e12 = ema(closes, 12), e26 = ema(closes, 26);
  const line = closes.map((_, i) => (e12[i] != null && e26[i] != null) ? e12[i] - e26[i] : null);
  const signal = ema(line, 9);
  const hist = line.map((v, i) => (v != null && signal[i] != null) ? v - signal[i] : null);
  return { line, signal, hist };
}
// soporte/resistencia por pivotes agrupados
function detectSR(candles, lookback, tol, maxLevels) {
  const piv = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) { if (candles[j].h > candles[i].h) isHigh = false; if (candles[j].l < candles[i].l) isLow = false; }
    if (isHigh) piv.push(candles[i].h);
    if (isLow) piv.push(candles[i].l);
  }
  piv.sort((a, b) => a - b);
  const cl = [];
  for (const p of piv) { const last = cl[cl.length - 1]; if (last && Math.abs(p - last.sum / last.n) / p <= tol) { last.sum += p; last.n++; } else cl.push({ sum: p, n: 1 }); }
  return cl.map(c => ({ price: c.sum / c.n, strength: c.n })).sort((a, b) => b.strength - a.strength).slice(0, maxLevels);
}

function chartView() {
  const len = chartState.candles.length;
  let count = chartState.viewCount || len; count = Math.max(8, Math.min(count, len));
  let start = chartState.viewStart || 0; start = Math.max(0, Math.min(start, len - count));
  chartState.viewStart = start; chartState.viewCount = count;
  return { start, end: start + count };
}
function polyline(ctx, arr, X, Y, color, lw) {
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath(); let on = false;
  for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v == null) { on = false; continue; } const x = X(i), y = Y(v); if (on) ctx.lineTo(x, y); else { ctx.moveTo(x, y); on = true; } }
  ctx.stroke();
}
function syncIndButtons() {
  const ind = state.settings.ind || {};
  [['tg-ma', ind.ma], ['tg-bb', ind.bb], ['tg-sr', ind.sr], ['tg-rsi', ind.rsi], ['tg-macd', ind.macd], ['tg-alerts', ind.alerts]].forEach(([id, on]) => { const b = document.getElementById(id); if (b) b.classList.toggle('on', !!on); });
}

function fmtTime(ms, tf) {
  const d = new Date(ms);
  if (tf === '1H' || tf === '5H' || tf === '1D') return d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (tf === '1S' || tf === '1M') return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
  return d.toLocaleDateString('es-MX', { month: 'short', year: '2-digit' });
}
function fmtFullDate(ms, tf) {
  const d = new Date(ms);
  if (tf === '1H' || tf === '5H' || tf === '1D') return d.toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

function openChartModal(sym) {
  chartState.sym = sym;
  $('#chart-avatar').replaceWith(Object.assign(buildAvatar(sym), { id: 'chart-avatar' }));
  $('#chart-sym').textContent = baseOf(sym);
  $('#chart-name').textContent = nameOf(sym);
  const d = latest[sym];
  $('#chart-price').textContent = d ? '$' + fmtPrice(d.price) : '—';
  const pe = $('#chart-pct');
  if (d) { pe.textContent = (d.pct >= 0 ? '▲ ' : '▼ ') + fmtPct(d.pct); pe.className = 'pct ' + (d.pct >= 0 ? 'up' : 'down'); }
  else { pe.textContent = '—'; pe.className = 'pct'; }
  const tf0 = state.chartTf[sym] || (cardData[sym] && cardData[sym].tf) || DEFAULT_TF;
  chartState.tf = tf0;
  const tabs = $('#chart-modal-tabs'); tabs.innerHTML = '';
  TIMEFRAMES.forEach(tf => {
    const b = el('button', 'tf-btn' + (tf.id === tf0 ? ' active' : ''), tf.label);
    b.dataset.tf = tf.id; b.title = tf.title;
    b.addEventListener('click', () => setChartTf(tf.id));
    tabs.appendChild(b);
  });
  chartState.cmpSym = null; chartState.cmpCloses = [];
  const csel = $('#chart-cmp');
  if (csel) {
    csel.innerHTML = '<option value="">⇄ Comparar…</option>';
    CATALOG.filter(s => s !== sym).forEach(s => { const o = document.createElement('option'); o.value = s; o.textContent = baseOf(s); csel.appendChild(o); });
    csel.value = ''; csel.classList.remove('on');
  }
  syncIndButtons();
  chartHover = null;
  $('#chart-readout').hidden = true;
  $('#modal-chart').hidden = false;
  fetchChartKlines(sym, tf0);
}
function setChartTf(tfId) {
  $$('#chart-modal-tabs .tf-btn').forEach(b => b.classList.toggle('active', b.dataset.tf === tfId));
  chartState.tf = tfId;
  setTimeframe(chartState.sym, tfId);   // sincroniza la mini-gráfica de la tarjeta + persiste
  fetchChartKlines(chartState.sym, tfId);
}
async function fetchChartKlines(sym, tfId) {
  const tf = TIMEFRAMES.find(t => t.id === tfId) || TIMEFRAMES[0];
  const fetchLimit = Math.min(tf.limit + 200, 1000);   // 200 velas extra para que MA50/MA200 nazcan llenas
  try {
    const raw = await apiGet(`/api/v3/klines?symbol=${sym}&interval=${tf.interval}&limit=${fetchLimit}`);
    const all = raw.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }));
    const closes = all.map(c => c.c);
    const m50 = sma(closes, 50), m200 = sma(closes, 200), rs = rsiArr(closes, 14);
    const bb = bollinger(closes, 20, 2), mac = macdCalc(closes);
    const start = Math.max(0, all.length - tf.limit);
    chartState.candles = all.slice(start);
    chartState.ma50 = m50.slice(start);
    chartState.ma200 = m200.slice(start);
    chartState.rsi = rs.slice(start);
    chartState.bbU = bb.up.slice(start); chartState.bbL = bb.low.slice(start); chartState.bbM = bb.mid.slice(start);
    chartState.macd = mac.line.slice(start); chartState.macdSig = mac.signal.slice(start); chartState.macdHist = mac.hist.slice(start);
    chartState.viewStart = 0; chartState.viewCount = chartState.candles.length;
    if (latest[sym] && chartState.candles.length) {
      const L = chartState.candles[chartState.candles.length - 1];
      L.c = latest[sym].price; if (latest[sym].price > L.h) L.h = latest[sym].price; if (latest[sym].price < L.l) L.l = latest[sym].price;
    }
    if (chartState.cmpSym && typeof fetchCompare === 'function') await fetchCompare(chartState.cmpSym);
    chartHover = null; drawChart();
  } catch {}
}
function updateChartLive(data) {
  const L = chartState.candles[chartState.candles.length - 1];
  if (L) { L.c = data.price; if (data.price > L.h) L.h = data.price; if (data.price < L.l) L.l = data.price; }
  $('#chart-price').textContent = '$' + fmtPrice(data.price);
  const pe = $('#chart-pct'); pe.textContent = (data.pct >= 0 ? '▲ ' : '▼ ') + fmtPct(data.pct); pe.className = 'pct ' + (data.pct >= 0 ? 'up' : 'down');
  drawChart(chartHover);
}
function drawChart(hoverIdx) {
  const cvs = $('#chart-canvas'); if (!cvs) return;
  const wrap = cvs.parentElement, dpr = window.devicePixelRatio || 1;
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (!w || !h) return;
  if (cvs.width !== Math.round(w * dpr) || cvs.height !== Math.round(h * dpr)) { cvs.width = Math.round(w * dpr); cvs.height = Math.round(h * dpr); }
  const ctx = cvs.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0a0c16'; ctx.fillRect(0, 0, w, h);   // fondo opaco (para el PNG)
  if (!chartState.candles.length) return;
  if (chartState.cmpSym && typeof drawCompare === 'function') { drawCompare(ctx, w, h, hoverIdx); return; }
  const ind = state.settings.ind || {};
  const { start, end } = chartView();
  const vis = chartState.candles.slice(start, end);
  const m50 = chartState.ma50.slice(start, end), m200 = chartState.ma200.slice(start, end), rsiV = chartState.rsi.slice(start, end);
  const bbU = (chartState.bbU || []).slice(start, end), bbL = (chartState.bbL || []).slice(start, end), bbM = (chartState.bbM || []).slice(start, end);
  const macdL = (chartState.macd || []).slice(start, end), macdS = (chartState.macdSig || []).slice(start, end), macdH = (chartState.macdHist || []).slice(start, end);
  const padR = 62, padB = 22, padT = 10, padL = 8;
  const panes = [];
  if (ind.rsi && rsiV.some(x => x != null)) panes.push('rsi');
  if (ind.macd && macdL.some(x => x != null)) panes.push('macd');
  const gap = 12, paneH = panes.length ? Math.round((h - padT - padB) * (panes.length === 1 ? 0.26 : 0.21)) : 0;
  const mainH = (h - padT - padB) - panes.length * (paneH + gap);
  const plotW = w - padL - padR, n = vis.length;
  let lo = Infinity, hi = -Infinity;
  for (const c of vis) { if (c.l < lo) lo = c.l; if (c.h > hi) hi = c.h; }
  if (ind.ma) { for (const m of m50) if (m != null) { if (m < lo) lo = m; if (m > hi) hi = m; } for (const m of m200) if (m != null) { if (m < lo) lo = m; if (m > hi) hi = m; } }
  if (ind.bb) { for (const m of bbU) if (m != null && m > hi) hi = m; for (const m of bbL) if (m != null && m < lo) lo = m; }
  const range = (hi - lo) || 1;
  const X = i => padL + (i + 0.5) / n * plotW;
  const Y = p => padT + (1 - (p - lo) / range) * mainH;
  ctx.font = '10px "JetBrains Mono", monospace'; ctx.textBaseline = 'middle';
  for (let g = 0; g <= 4; g++) {
    const p = lo + range * g / 4, y = Y(p);
    ctx.strokeStyle = 'rgba(120,180,255,0.07)'; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#6b76a0'; ctx.textAlign = 'left'; ctx.fillText('$' + fmtPrice(p), padL + plotW + 6, y);
  }
  // Bollinger (bajo las velas)
  if (ind.bb) {
    polyline(ctx, bbU, X, Y, 'rgba(138,240,255,0.45)', 1);
    polyline(ctx, bbL, X, Y, 'rgba(138,240,255,0.45)', 1);
    polyline(ctx, bbM, X, Y, 'rgba(138,240,255,0.2)', 1);
  }
  // velas
  const cw = Math.max(1, plotW / n * 0.64);
  for (let i = 0; i < n; i++) {
    const c = vis[i], x = X(i), up = c.c >= c.o, col = up ? '#1dffb0' : '#ff3d6b';
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, Y(c.h)); ctx.lineTo(x, Y(c.l)); ctx.stroke();
    const yo = Y(c.o), yc = Y(c.c), top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yc - yo));
    ctx.fillRect(x - cw / 2, top, cw, bh);
  }
  // medias móviles
  if (ind.ma) {
    polyline(ctx, m50, X, Y, '#7fe9ff', 1.4);
    polyline(ctx, m200, X, Y, '#ffcf6b', 1.4);
    ctx.font = '9px "JetBrains Mono", monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#7fe9ff'; ctx.fillText('— MA50', padL + 4, padT + 3);
    ctx.fillStyle = '#ffcf6b'; ctx.fillText('— MA200', padL + 52, padT + 3);
    ctx.textBaseline = 'middle'; ctx.font = '10px "JetBrains Mono", monospace';
  }
  // soporte / resistencia automáticos
  if (ind.sr) {
    const lv = detectSR(vis, Math.max(2, Math.round(n / 40)), 0.006, 5);
    ctx.setLineDash([2, 4]); ctx.font = '9px "JetBrains Mono", monospace';
    lv.forEach(L => {
      if (L.price < lo || L.price > hi) return;
      const y = Y(L.price);
      ctx.strokeStyle = 'rgba(150,170,220,0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.fillStyle = '#97a2cf'; ctx.textAlign = 'left'; ctx.fillText('S/R $' + fmtPrice(L.price), padL + 4, y - 6);
    });
    ctx.setLineDash([]); ctx.font = '10px "JetBrains Mono", monospace';
  }
  // líneas de tus alertas
  if (ind.alerts) {
    ctx.setLineDash([4, 4]);
    alertsFor(chartState.sym).forEach(a => {
      if (a.price < lo || a.price > hi) return;
      const y = Y(a.price), col = a.action === 'BUY' ? '#1dffb0' : '#ff3d6b';
      ctx.strokeStyle = col; ctx.globalAlpha = 0.6; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke(); ctx.globalAlpha = 1;
      const label = (a.action === 'BUY' ? '▲ ' : '▼ ') + '$' + fmtPrice(a.price);
      ctx.font = '9px "JetBrains Mono", monospace'; const tw = ctx.measureText(label).width + 8;
      ctx.fillStyle = col; ctx.globalAlpha = 0.16; ctx.fillRect(padL + plotW - tw, y - 7, tw, 14); ctx.globalAlpha = 1;
      ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.fillText(label, padL + plotW - tw + 4, y);
      ctx.font = '10px "JetBrains Mono", monospace';
    });
    ctx.setLineDash([]);
  }
  // eje de tiempo
  ctx.fillStyle = '#6b76a0'; ctx.textAlign = 'center';
  const labelN = Math.min(6, n);
  for (let g = 0; g < labelN; g++) {
    const i = labelN > 1 ? Math.round(g / (labelN - 1) * (n - 1)) : 0;
    const x = Math.min(Math.max(X(i), padL + 22), padL + plotW - 22);
    ctx.fillText(fmtTime(vis[i].t, chartState.tf), x, h - padB / 2 + 1);
  }
  // sub-paneles (RSI / MACD)
  panes.forEach((pane, pi) => {
    const top = padT + mainH + gap + pi * (paneH + gap);
    if (pane === 'rsi') {
      const RY = v => top + (1 - v / 100) * paneH;
      ctx.font = '9px "JetBrains Mono", monospace';
      [30, 50, 70].forEach(lv => {
        const y = RY(lv);
        ctx.strokeStyle = lv === 50 ? 'rgba(120,180,255,0.05)' : 'rgba(120,180,255,0.12)';
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
        ctx.fillStyle = '#6b76a0'; ctx.textAlign = 'left'; ctx.fillText(String(lv), padL + plotW + 6, y);
      });
      polyline(ctx, rsiV, X, RY, '#b14aed', 1.4);
      ctx.fillStyle = '#9d6bff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('RSI 14', padL + 4, top + 2); ctx.textBaseline = 'middle';
    } else if (pane === 'macd') {
      let mn = Infinity, mx = -Infinity;
      [macdL, macdS, macdH].forEach(a => a.forEach(v => { if (v != null) { if (v < mn) mn = v; if (v > mx) mx = v; } }));
      const r = (mx - mn) || 1, MY = v => top + (1 - (v - mn) / r) * paneH, zy = MY(0);
      ctx.strokeStyle = 'rgba(120,180,255,0.12)'; ctx.beginPath(); ctx.moveTo(padL, zy); ctx.lineTo(padL + plotW, zy); ctx.stroke();
      const bw = Math.max(1, plotW / n * 0.6);
      for (let i = 0; i < n; i++) { const v = macdH[i]; if (v == null) continue; const x = X(i), y = MY(v); ctx.fillStyle = v >= 0 ? 'rgba(29,255,176,0.55)' : 'rgba(255,61,107,0.55)'; ctx.fillRect(x - bw / 2, Math.min(y, zy), bw, Math.abs(y - zy)); }
      polyline(ctx, macdL, X, MY, '#22e7ff', 1.2);
      polyline(ctx, macdS, X, MY, '#ffcf6b', 1.2);
      ctx.font = '9px "JetBrains Mono", monospace'; ctx.fillStyle = '#22e7ff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('MACD 12,26,9', padL + 4, top + 2); ctx.textBaseline = 'middle';
    }
    ctx.font = '10px "JetBrains Mono", monospace';
  });
  // crosshair
  if (hoverIdx != null && hoverIdx >= 0 && hoverIdx < n) {
    const x = X(hoverIdx);
    ctx.strokeStyle = 'rgba(138,240,255,0.45)'; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, h - padB); ctx.stroke(); ctx.setLineDash([]);
  }
}
// ---- comparación de dos monedas (rendimiento relativo, % normalizado) ----
async function fetchCompare(sym) {
  const tf = TIMEFRAMES.find(t => t.id === chartState.tf) || TIMEFRAMES[0];
  try {
    const raw = await apiGet(`/api/v3/klines?symbol=${sym}&interval=${tf.interval}&limit=${tf.limit}`);
    chartState.cmpCloses = raw.map(k => +k[4]);
    if (latest[sym] && chartState.cmpCloses.length) chartState.cmpCloses[chartState.cmpCloses.length - 1] = latest[sym].price;
  } catch { chartState.cmpCloses = []; }
}
function setCompare(sym) {
  const sel = $('#chart-cmp'); if (sel) sel.classList.toggle('on', !!sym);
  if (!sym) { chartState.cmpSym = null; chartState.cmpCloses = []; chartHover = null; drawChart(); return; }
  chartState.cmpSym = sym;
  fetchCompare(sym).then(() => { chartHover = null; drawChart(); });
}
function drawCompare(ctx, w, h, hoverIdx) {
  const { start, end } = chartView();
  const vis = chartState.candles.slice(start, end);
  const mainC = vis.map(c => c.c);
  const cmpAll = chartState.cmpCloses || [];
  const offset = chartState.candles.length - cmpAll.length;
  const cmpC = [];
  for (let i = start; i < end; i++) { const j = i - offset; cmpC.push(j >= 0 && j < cmpAll.length ? cmpAll[j] : null); }
  const padR = 52, padB = 22, padT = 10, padL = 8;
  const plotW = w - padL - padR, plotH = h - padT - padB, n = mainC.length;
  const base1 = mainC[0], base2 = cmpC.find(v => v != null) || 1;
  const p1 = mainC.map(v => (v / base1 - 1) * 100);
  const p2 = cmpC.map(v => v == null ? null : (v / base2 - 1) * 100);
  let lo = Infinity, hi = -Infinity;
  p1.forEach(v => { if (v < lo) lo = v; if (v > hi) hi = v; });
  p2.forEach(v => { if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } });
  const range = (hi - lo) || 1;
  const X = i => padL + (i + 0.5) / n * plotW;
  const Y = p => padT + (1 - (p - lo) / range) * plotH;
  ctx.font = '10px "JetBrains Mono", monospace'; ctx.textBaseline = 'middle';
  for (let g = 0; g <= 4; g++) {
    const p = lo + range * g / 4, y = Y(p);
    ctx.strokeStyle = Math.abs(p) < range / 100 ? 'rgba(120,180,255,0.2)' : 'rgba(120,180,255,0.07)';
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
    ctx.fillStyle = '#6b76a0'; ctx.textAlign = 'left'; ctx.fillText((p >= 0 ? '+' : '') + p.toFixed(1) + '%', padL + plotW + 6, y);
  }
  polyline(ctx, p1, X, Y, '#22e7ff', 1.8);
  polyline(ctx, p2, X, Y, '#ff2e9a', 1.8);
  const f1 = p1[p1.length - 1], f2 = [...p2].reverse().find(v => v != null) || 0;
  ctx.font = '11px "JetBrains Mono", monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#22e7ff'; ctx.fillText(`${baseOf(chartState.sym)} ${f1 >= 0 ? '+' : ''}${f1.toFixed(1)}%`, padL + 4, padT + 3);
  ctx.fillStyle = '#ff2e9a'; ctx.fillText(`${baseOf(chartState.cmpSym)} ${f2 >= 0 ? '+' : ''}${f2.toFixed(1)}%`, padL + 4, padT + 18);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#6b76a0'; ctx.textAlign = 'center'; ctx.font = '10px "JetBrains Mono", monospace';
  const labelN = Math.min(6, n);
  for (let g = 0; g < labelN; g++) { const i = labelN > 1 ? Math.round(g / (labelN - 1) * (n - 1)) : 0; const x = Math.min(Math.max(X(i), padL + 22), padL + plotW - 22); ctx.fillText(fmtTime(vis[i].t, chartState.tf), x, h - padB / 2 + 1); }
  if (hoverIdx != null && hoverIdx >= 0 && hoverIdx < n) { const x = X(hoverIdx); ctx.strokeStyle = 'rgba(138,240,255,0.45)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke(); ctx.setLineDash([]); }
}

// ---- backtest simplificado de la escalera de alertas (1 año diario) ----
async function openBacktest(sym) {
  $('#bt-coin').textContent = baseOf(sym) + ' · ' + nameOf(sym);
  $('#bt-out').innerHTML = '<div class="bt-row"><span class="lbl">Calculando…</span></div>';
  $('#modal-backtest').hidden = false;
  try {
    const raw = await apiGet(`/api/v3/klines?symbol=${sym}&interval=1d&limit=365`);
    const candles = raw.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }));
    renderBacktest(runBacktest(sym, candles));
  } catch { $('#bt-out').innerHTML = '<div class="bt-row"><span class="lbl">No se pudo cargar el histórico.</span></div>'; }
}
function runBacktest(sym, candles) {
  const al = alertsFor(sym);
  const buys = al.filter(a => a.action === 'BUY').map(a => a.price).sort((a, b) => b - a);
  const sells = al.filter(a => a.action === 'SELL').map(a => a.price).sort((a, b) => a - b);
  const last = candles.length ? candles[candles.length - 1].c : 0;
  const hold = candles.length ? last / candles[0].c - 1 : 0;
  if (!buys.length || !candles.length) return { noStrat: true, hold };
  const fee = (Number(state.settings.feePct) || 0.6) / 100, C0 = 1000, perBuy = C0 / buys.length;
  const firstSell = sells.length ? sells[0] : Infinity;
  let cash = C0, coin = 0, trades = 0, fees = 0, bought = new Set();
  for (const c of candles) {
    for (const L of buys) {
      if (!bought.has(L) && c.l <= L && cash > 0.0001) {
        const spend = Math.min(perBuy, cash);
        coin += spend * (1 - fee) / L; cash -= spend; fees += spend * fee; bought.add(L); trades++;
      }
    }
    if (coin > 0 && c.h >= firstSell) { const gross = coin * firstSell; cash += gross * (1 - fee); fees += gross * fee; coin = 0; trades++; bought.clear(); }
  }
  const finalVal = cash + coin * last;
  return { noStrat: false, strat: finalVal / C0 - 1, hold, trades, fees: fees / C0, hasSell: sells.length > 0 };
}
function renderBacktest(r) {
  const pct = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  const cls = v => v >= 0 ? 'up' : 'down';
  if (r.noStrat) {
    $('#bt-out').innerHTML = `<div class="bt-row hero"><span class="lbl">Compra y mantén (1 año)</span><span class="val ${cls(r.hold)}">${pct(r.hold)}</span></div><div class="bt-row"><span class="lbl">Sin niveles de compra para simular la estrategia.</span></div>`;
    return;
  }
  const diff = r.strat - r.hold;
  $('#bt-out').innerHTML =
    `<div class="bt-row hero"><span class="lbl">Estrategia de alertas</span><span class="val ${cls(r.strat)}">${pct(r.strat)}</span></div>` +
    `<div class="bt-row"><span class="lbl">Compra y mantén (hold)</span><span class="val ${cls(r.hold)}">${pct(r.hold)}</span></div>` +
    `<div class="bt-row"><span class="lbl">Ventaja vs hold</span><span class="val ${cls(diff)}">${pct(diff)}</span></div>` +
    `<div class="bt-row"><span class="lbl">Operaciones</span><span class="val">${r.trades}</span></div>` +
    `<div class="bt-row"><span class="lbl">Comisiones pagadas</span><span class="val">${(r.fees * 100).toFixed(2)}%</span></div>`;
}

// ============================================================ AUTO-TRADING (Bitso)
const tradeLog = [];
let pendingOrder = null;

function fmtMxn0(n) { return Number(n).toLocaleString('es-MX', { maximumFractionDigits: 0 }); }
function trimAmount(n) { return Number(Number(n).toFixed(8)).toString(); }

function logTrade(kind, text) {
  tradeLog.unshift({ t: Date.now(), kind, text });
  if (tradeLog.length > 60) tradeLog.pop();
  renderTradeLog();
  const lvl = kind === 'err' ? 'error' : kind === 'warn' ? 'warn' : (kind === 'ok' || kind === 'sim') ? 'info' : 'debug';
  logEvent(lvl, 'trade', text, { kind });
}
function renderTradeLog() {
  const box = $('#tr-log'); if (!box) return;
  box.innerHTML = '';
  if (!tradeLog.length) { box.appendChild(el('div', 'tr-log-empty', 'Sin actividad todavía.')); return; }
  tradeLog.forEach(e => {
    const row = el('div', 'tr-log-row ' + e.kind);
    row.appendChild(el('span', 'tr-log-time', new Date(e.t).toLocaleTimeString('es-MX', { hour12: false })));
    row.appendChild(el('span', null, e.text));
    box.appendChild(row);
  });
}

function buildOrder(alert, price) {
  const t = state.settings.trading, base = baseOf(alert.symbol);
  const fx = Number(state.settings.fxMxn) || 17, priceMxn = price * fx;
  const book = base.toLowerCase() + '_mxn';
  if (alert.action === 'BUY') {
    const valueMxn = Math.min(Number(t.buyMxn) || 0, Number(t.maxOrderMxn) || 0);
    if (valueMxn <= 0) return null;
    return { book, base, side: 'buy', type: 'market', minor: valueMxn.toFixed(2), valueMxn, label: `Comprar ~$${fmtMxn0(valueMxn)} MXN de ${base}` };
  }
  const held = Number(state.holdings[alert.symbol]) || 0;
  const pct = alert.full ? 100 : (Number(t.sellPct) || 0);
  const major = held * pct / 100;
  if (major <= 0) return null;
  const valueMxn = major * priceMxn;
  return { book, base, side: 'sell', type: 'market', major: trimAmount(major), valueMxn, label: `Vender ${trimAmount(major)} ${base} (~$${fmtMxn0(valueMxn)} MXN)` };
}

let lastTradeAt = 0;
async function executeForAlert(alert, price) {
  const t = state.settings.trading || {};
  if (!t.mode || t.mode === 'off') return;
  const isBuy = alert.action === 'BUY';
  if (t.mode === 'sellauto' && isBuy) { logTrade('skip', `${baseOf(alert.symbol)}: compra ignorada (modo solo-venta)`); return; }
  const cd = (Number(t.cooldownSec) || 0) * 1000;
  if (!alert.urgent && cd && lastTradeAt && Date.now() - lastTradeAt < cd) { logTrade('skip', `${baseOf(alert.symbol)}: en enfriamiento (${t.cooldownSec}s)`); return; }
  const order = buildOrder(alert, price);
  if (!order) { logTrade('err', `${baseOf(alert.symbol)}: no se pudo armar la orden (revisa montos/posición)`); return; }
  if (order.valueMxn < (Number(t.minOrderMxn) || 0)) { logTrade('skip', `${baseOf(alert.symbol)}: orden ($${fmtMxn0(order.valueMxn)}) bajo el mínimo (${t.minOrderMxn} MXN)`); return; }
  lastTradeAt = Date.now();
  if (t.dryRun) { logTrade('sim', 'SIMULADO · ' + order.label); tgNotify('🧪 SIMULADO · ' + order.label); return; }
  if (t.mode === 'semi') { confirmOrder(order); return; }
  await placeReal(order);
}
async function placeReal(order) {
  if (!window.oraculoBitso) { logTrade('err', 'El trading real solo corre en la app de escritorio'); return; }
  const res = await window.oraculoBitso.placeOrder(order);
  if (res && res.ok) {
    const oid = (res.payload && res.payload.oid) || '?';
    logTrade('ok', `${order.label} · OID ${oid}`);
    tgNotify(`✅ ORDEN ENVIADA\n${order.label}\nOID: ${oid}`);
    if (window.oraculo) window.oraculo.notify('ORÁCULO · orden enviada', order.label);
    refreshBitsoStatus();
  } else {
    const err = (res && res.error) || 'falló';
    logTrade('err', `${order.label} · ${err}`);
    tgNotify(`⛔ ORDEN RECHAZADA\n${order.label}\n${err}`);
  }
}
function confirmOrder(order) {
  const authId = 'auth' + Date.now() + Math.random().toString(36).slice(2, 6);
  if (pendingOrder && pendingOrder.timer) clearTimeout(pendingOrder.timer);
  pendingOrder = { order, authId, timer: null };
  const isBuy = order.side === 'buy';
  $('#cf-body').innerHTML =
    `<div><span class="cf-k">Mercado:</span> <span class="cf-v">${order.book}</span></div>` +
    `<div><span class="cf-k">Lado:</span> <span class="cf-v" style="color:${isBuy ? 'var(--up)' : 'var(--down)'}">${isBuy ? 'COMPRA' : 'VENTA'}</span></div>` +
    `<div><span class="cf-k">Tipo:</span> <span class="cf-v">mercado</span></div>` +
    `<div><span class="cf-k">${isBuy ? 'Gastas:' : 'Vendes:'}</span> <span class="cf-v">${isBuy ? '$' + fmtMxn0(order.valueMxn) + ' MXN' : order.major + ' ' + order.base}</span></div>` +
    `<div><span class="cf-k">Valor aprox.:</span> <span class="cf-v">$${fmtMxn0(order.valueMxn)} MXN</span></div>` +
    `<div class="cf-warn">⚠ Se enviará a Bitso al confirmar. Revísala bien. (También puedes autorizar por Telegram.)</div>`;
  $('#modal-confirm').hidden = false;
  const t = state.settings.trading;
  if (t.tgToken && t.tgChat && window.oraculoTelegram && window.oraculoTelegram.sendAuth) {
    window.oraculoTelegram.sendAuth(t.tgToken, t.tgChat, `❓ <b>AUTORIZAR ORDEN</b>\n${order.label}\nValor ≈ $${fmtMxn0(order.valueMxn)} MXN · ${order.book}`, authId);
    logEvent('info', 'trading', 'autorización solicitada (app + Telegram)', { authId });
  }
  pendingOrder.timer = setTimeout(() => {
    if (pendingOrder && pendingOrder.authId === authId) { logTrade('skip', `${order.base}: autorización expiró (5 min sin respuesta)`); pendingOrder = null; closeModal('modal-confirm'); }
  }, 5 * 60 * 1000);
}
function resolvePending(authId, approved, via) {
  if (!pendingOrder || pendingOrder.authId !== authId) return;
  const order = pendingOrder.order; clearTimeout(pendingOrder.timer); pendingOrder = null; closeModal('modal-confirm');
  if (approved) { logEvent('info', 'trading', `orden autorizada vía ${via}`, { via }); placeReal(order); }
  else { logTrade('skip', `${order.base}: orden rechazada (${via})`); }
}
function tgNotify(text) {
  const t = state.settings.trading || {};
  if (t.tgToken && t.tgChat && window.oraculoTelegram) window.oraculoTelegram.send(t.tgToken, t.tgChat, '🔮 ' + text);
}
function syncTgListen() {
  const t = state.settings.trading || {};
  if (window.oraculoTelegram && window.oraculoTelegram.listen) window.oraculoTelegram.listen(t.tgToken, t.tgChat, !!(t.tgToken && t.tgChat));
}
// Al arrancar: si hay credenciales guardadas (cifradas), reconecta solo y pasa el patrimonio a REAL.
async function autoReconnectBitso() {
  if (!window.oraculoBitso || !window.oraculoBitso.hasStored) return;
  try {
    const s = await window.oraculoBitso.hasStored();
    if (!s || !s.hasStored) return;
    const r = await window.oraculoBitso.loadStored();
    if (r && r.ok) {
      setConnUI(true, r.balances);
      state.settings.pfReal = true; save(); syncSrcToggle(); refreshRealBalances();
      logEvent('info', 'bitso', 'auto-reconectado al inicio con credenciales guardadas');
    } else {
      logEvent('warn', 'bitso', 'auto-reconexión falló (vuelve a conectar)', { error: r && r.error });
    }
  } catch (e) { logEvent('warn', 'bitso', 'auto-reconexión error', { error: String((e && e.message) || e) }); }
}
function syncSrcToggle() { $$('#src-toggle .ccy-opt').forEach(o => o.classList.toggle('active', o.dataset.src === (state.settings.pfReal ? 'real' : 'manual'))); }
function setGuardArmed(armed) {
  const t = state.settings.trading;
  if (window.oraculoBitso) return window.oraculoBitso.setGuards({ armed, maxOrderMxn: t.maxOrderMxn, dailyCapMxn: t.dailyCapMxn, minOrderMxn: t.minOrderMxn });
  return Promise.resolve({ ok: true, armed });
}
async function handleTgCommand(text) {
  const t = state.settings.trading;
  const send = async (m) => {
    if (!(t.tgToken && t.tgChat && window.oraculoTelegram)) return;
    try { const r = await window.oraculoTelegram.send(t.tgToken, t.tgChat, m); logEvent(r && r.ok ? 'info' : 'warn', 'telegram', 'respuesta ' + cmd + (r && r.ok ? ' ✓' : ' ✗ ' + ((r && r.error) || ''))); }
    catch (e) { logEvent('error', 'telegram', 'respuesta falló: ' + (e && e.message)); }
  };
  const parts = text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase().replace(/@.*$/, '');
  const arg = (parts[1] || '').toLowerCase();
  const modeNames = { off: 'Apagado', semi: 'Semi (confirmar)', auto: 'Automático', sellauto: 'Solo venta auto' };
  logEvent('info', 'telegram', 'comando ' + cmd);
  try {
    switch (cmd) {
      case '/start': case '/ayuda': case '/help':
        send(['🔮 <b>ORÁCULO — comandos</b>',
          '/estado — estado del bot', '/saldo — saldos + patrimonio', '/precios — precios del watchlist',
          '/estrategia — niveles y señales', '/bitacora — últimos eventos',
          '/armar · /desarmar — kill switch', '/simular on|off — simulación',
          '/modo off|semi|auto|sellauto', '🚨 /panico — paro total'].join('\n'));
        break;
      case '/estado': {
        let armed = false, spent = 0, conn = false;
        if (window.oraculoBitso) { try { const s = await window.oraculoBitso.status(); armed = !!(s && s.armed); spent = (s && s.spentTodayMxn) || 0; conn = !!(s && s.connected); } catch {} }
        send(['📊 <b>ESTADO</b>', 'Modo: <b>' + (modeNames[t.mode] || t.mode) + '</b>',
          (t.dryRun ? '🧪 Simulación ON' : '💸 Modo REAL'), (armed ? '🟢 ARMADO' : '🔴 DESARMADO'),
          'Bitso: ' + (conn ? 'conectado' : 'desconectado') + ' · datos: ' + connState,
          'Gastado hoy: $' + fmtMxn0(spent) + ' / $' + fmtMxn0(t.dailyCapMxn) + ' MXN',
          'Alertas activas: ' + state.alerts.filter(a => a.armed).length + ' · Stop-loss: ' + t.stopLossPct + '%'].join('\n'));
        break;
      }
      case '/saldo': {
        const fx = Number(state.settings.fxMxn) || 17; let total = 0; const lines = ['💰 <b>PATRIMONIO</b>'];
        state.watchlist.forEach(s => { const d = latest[s], amt = Number(state.holdings[s]) || 0; if (d && amt > 0) { const v = amt * d.price * fx; total += v; lines.push(baseOf(s) + ': ' + fmtAmount(amt) + ' ≈ $' + fmtMxn0(v) + ' MXN'); } });
        lines.push('Total ≈ <b>$' + fmtMxn0(total) + ' MXN</b>');
        if (window.oraculoBitso) {
          let b = null;
          try { b = await window.oraculoBitso.balances(); } catch (e) { b = { ok: false, error: 'IPC: ' + (e && e.message) }; }
          logEvent('info', 'telegram', 'saldo→balances', { ok: !!(b && b.ok), error: b && b.error, n: (b && b.balances && b.balances.length) || 0 });
          if (b && b.ok) {
            const live = (b.balances || []).filter(x => Number(x.total) > 0);
            lines.push('', '🏦 <b>Saldos reales Bitso</b>');
            if (live.length) live.slice(0, 14).forEach(x => lines.push((x.currency || '').toUpperCase() + ': ' + (+x.total).toLocaleString('en-US', { maximumFractionDigits: 8 })));
            else lines.push('(sin saldos &gt; 0)');
          } else {
            lines.push('', '⚠️ No pude leer saldos de Bitso: ' + ((b && b.error) || 'desconocido'));
          }
        }
        send(lines.join('\n'));
        break;
      }
      case '/precios': {
        const lines = ['📈 <b>PRECIOS</b>'];
        state.watchlist.forEach(s => { const d = latest[s]; if (d) lines.push(baseOf(s) + ': $' + fmtPrice(d.price) + ' (' + fmtPct(d.pct) + ')'); });
        send(lines.join('\n'));
        break;
      }
      case '/estrategia': {
        const lines = ['🎯 <b>ESTRATEGIA</b>'];
        state.watchlist.forEach(s => {
          const d = latest[s], rec = recommendation(s);
          const nb = alertsFor(s).filter(a => a.armed && a.action === 'BUY').sort((a, b) => b.price - a.price)[0];
          const ns = alertsFor(s).filter(a => a.armed && a.action === 'SELL').sort((a, b) => a.price - b.price)[0];
          lines.push('<b>' + baseOf(s) + '</b> ' + (d ? '$' + fmtPrice(d.price) : '') + ' · ' + rec.label);
          if (nb) lines.push('  compra ≤ $' + fmtPrice(nb.price));
          if (ns) lines.push('  venta ≥ $' + fmtPrice(ns.price));
          const info = stopInfo(s); if (info) lines.push('  stop ≤ $' + fmtPrice(info.stop));
        });
        send(lines.join('\n'));
        break;
      }
      case '/bitacora': case '/log': {
        const n = Math.min(15, eventLog.length), lines = ['🧾 <b>BITÁCORA</b> (' + n + ')'];
        eventLog.slice(0, n).forEach(e => lines.push(new Date(e.t).toLocaleTimeString('es-MX', { hour12: false }) + ' ' + e.cat + ': ' + e.msg));
        send(lines.join('\n'));
        break;
      }
      case '/armar':
        await setGuardArmed(true); setArmUI(true); logEvent('warn', 'trading', 'ARMADO vía Telegram');
        send('🟢 <b>ARMADO</b> — órdenes reales permitidas (según el modo).' + (t.dryRun ? ' (Sigue en simulación.)' : ''));
        break;
      case '/desarmar':
        await setGuardArmed(false); setArmUI(false); logEvent('warn', 'trading', 'DESARMADO vía Telegram');
        send('🔴 <b>DESARMADO</b> — kill switch activo, ninguna orden real se enviará.');
        break;
      case '/simular':
        if (arg === 'on' || arg === 'off') { state.settings.trading.dryRun = arg === 'on'; save(); const c = $('#tr-dry'); if (c) c.checked = state.settings.trading.dryRun; send('🧪 Simulación ' + (arg === 'on' ? 'ACTIVADA' : 'DESACTIVADA (modo REAL)')); }
        else send('Usa: <code>/simular on</code> o <code>/simular off</code>');
        break;
      case '/modo':
        if (['off', 'semi', 'auto', 'sellauto'].includes(arg)) { state.settings.trading.mode = arg; save(); $$('#tr-mode .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === arg)); send('⚙️ Modo: <b>' + (modeNames[arg] || arg) + '</b>'); }
        else send('Usa: <code>/modo off|semi|auto|sellauto</code>');
        break;
      case '/panico':
        await setGuardArmed(false); setArmUI(false);
        state.settings.trading.mode = 'off'; save();
        $$('#tr-mode .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === 'off'));
        logEvent('warn', 'trading', 'PÁNICO vía Telegram (desarmado + apagado)');
        send('🚨 <b>PARO TOTAL</b> — desarmado y modo apagado. Nada se ejecutará.');
        break;
      default:
        send('Comando no reconocido. Usa /ayuda');
    }
  } catch (e) { logEvent('error', 'telegram', 'comando falló: ' + (e && e.message)); }
}

function openTradingModal() {
  const t = state.settings.trading;
  $('#bitso-persist').checked = state.settings.bitsoPersist !== false;
  $('#tr-dry').checked = t.dryRun !== false;
  $('#tr-max').value = t.maxOrderMxn; $('#tr-daily').value = t.dailyCapMxn;
  $('#tr-buy').value = t.buyMxn; $('#tr-sellpct').value = t.sellPct;
  $('#tr-min').value = t.minOrderMxn; $('#tr-cooldown').value = t.cooldownSec;
  $('#tr-sl').value = t.stopLossPct; $('#tr-rearm').value = t.rearmPct; $('#tr-autorearm').checked = !!t.autoRearm;
  $('#tg-token').value = t.tgToken || ''; $('#tg-chat').value = t.tgChat || '';
  $$('#tr-mode .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === (t.mode || 'off')));
  renderTradeLog();
  $('#modal-trading').hidden = false;
  refreshBitsoStatus();
  if (window.oraculoBitso) window.oraculoBitso.hasStored().then(r => { $('#bitso-load').style.display = (r && r.hasStored) ? '' : 'none'; });
  else $('#bitso-load').style.display = 'none';
}
function setConnUI(connected, balances) {
  const pill = $('#bitso-conn');
  pill.textContent = connected ? 'conectado' : 'desconectado';
  pill.classList.toggle('ok', !!connected);
  if (balances) renderBalances(balances);
}
function renderBalances(balances) {
  const box = $('#bitso-balances'); box.innerHTML = '';
  (balances || []).filter(b => Number(b.total) > 0).slice(0, 14).forEach(b => {
    const chip = el('div', 'bal-chip');
    chip.innerHTML = `<b>${(b.currency || '').toUpperCase()}</b> ${(+b.total).toLocaleString('en-US', { maximumFractionDigits: 6 })}`;
    box.appendChild(chip);
  });
}
async function refreshBitsoStatus() {
  if (!window.oraculoBitso) { $('#bitso-msg').innerHTML = 'La conexión a Bitso solo está disponible en la app de escritorio.'; return; }
  const s = await window.oraculoBitso.status();
  setConnUI(s && s.connected); setArmUI(s && s.armed);
  if (s && s.connected) { const b = await window.oraculoBitso.balances(); if (b && b.ok) renderBalances(b.balances); }
}
function setArmUI(armed) {
  $('#arm-bar').classList.toggle('armed', !!armed);
  $('#arm-title').textContent = armed ? 'ARMADO' : 'DESARMADO';
  $('#arm-sub').textContent = armed ? 'Las órdenes reales pueden enviarse (según el modo)' : 'Ninguna orden real se enviará';
  $('#arm-btn').textContent = armed ? 'DESARMAR' : 'ARMAR';
}
function pushGuards(armed) {
  const t = state.settings.trading;
  if (window.oraculoBitso) return window.oraculoBitso.setGuards({ armed, maxOrderMxn: t.maxOrderMxn, dailyCapMxn: t.dailyCapMxn, minOrderMxn: t.minOrderMxn });
  return Promise.resolve({ ok: true, armed });
}

// ---- stop-loss holgado (trailing) + re-arme + recomendaciones + estrategia observable ----
const peaks = {}, stopFired = {};
function updatePeak(sym, price) { if (price > 0 && (!peaks[sym] || price > peaks[sym])) peaks[sym] = price; }
function stopInfo(sym) {
  const t = state.settings.trading, peak = peaks[sym];
  if (!t || !(t.stopLossPct > 0) || !peak) return null;
  return { peak, stop: peak * (1 - t.stopLossPct / 100) };
}
function checkStopLoss(sym, price) {
  const t = state.settings.trading;
  if (!t || !(t.stopLossPct > 0) || (t.mode !== 'auto' && t.mode !== 'sellauto')) return;
  if ((Number(state.holdings[sym]) || 0) <= 0) return;
  const info = stopInfo(sym); if (!info) return;
  if (price <= info.stop && !stopFired[sym]) {
    stopFired[sym] = true;
    logTrade('warn', `🛑 STOP-LOSS ${baseOf(sym)}: $${fmtPrice(price)} ≤ stop $${fmtPrice(info.stop)} (−${t.stopLossPct}% desde máx $${fmtPrice(info.peak)})`);
    executeForAlert({ symbol: sym, action: 'SELL', full: true, urgent: true, note: 'STOP-LOSS' }, price);
  } else if (price > info.stop * 1.02) { stopFired[sym] = false; }
}
function checkRearm(sym, price) {
  const back = (Number(state.settings.trading.rearmPct) || 0) / 100; if (!back) return;
  let changed = false;
  alertsFor(sym).forEach(a => {
    if (a.armed) return;
    if (a.dir === 'below' && price >= a.price * (1 + back)) { a.armed = true; a.triggeredAt = null; changed = true; }
    if (a.dir === 'above' && price <= a.price * (1 - back)) { a.armed = true; a.triggeredAt = null; changed = true; }
  });
  if (changed) { save(); renderAlerts(sym); updateStats(); }
}
function rsiOf(sym) {
  const k = cardData[sym] && cardData[sym].klines;
  if (!k || k.length < 15) return null;
  const r = rsiArr(k, 14); return r[r.length - 1];
}
function recommendation(sym) {
  const d = latest[sym]; if (!d) return { label: '—', cls: '', score: 0, reasons: [] };
  let score = 0; const reasons = [];
  const r = rsiOf(sym);
  if (r != null) { if (r < 30) { score += 2; reasons.push('RSI ' + r.toFixed(0) + ' sobreventa'); } else if (r > 70) { score -= 2; reasons.push('RSI ' + r.toFixed(0) + ' sobrecompra'); } }
  if (d.pct <= -5) { score += 1; reasons.push('cae ' + d.pct.toFixed(1) + '% 24h'); }
  else if (d.pct >= 5) { score -= 1; reasons.push('sube +' + d.pct.toFixed(1) + '% 24h'); }
  alertsFor(sym).forEach(a => {
    const dist = Math.abs(d.price - a.price) / a.price;
    if (dist < 0.02) { if (a.action === 'BUY') { score += 1; reasons.push('cerca de compra'); } else { score -= 1; reasons.push('cerca de venta'); } }
  });
  const info = stopInfo(sym);
  if (info && d.price <= info.stop * 1.05) { score -= 2; reasons.push('cerca del stop-loss'); }
  const label = score >= 3 ? 'COMPRAR FUERTE' : score >= 1 ? 'COMPRAR' : score <= -3 ? 'VENDER FUERTE' : score <= -1 ? 'VENDER' : 'NEUTRAL';
  return { label, cls: score >= 1 ? 'buy' : score <= -1 ? 'sell' : '', score, reasons };
}

function openStrategyModal() { renderStrategy(); $('#modal-strategy').hidden = false; }
function renderStrategy() {
  const box = $('#strategy-body'); if (!box) return;
  box.innerHTML = '';
  const t = state.settings.trading;
  const modeNames = { off: 'Apagado', semi: 'Semi (confirmar)', auto: 'Automático', sellauto: 'Solo venta auto' };
  const head = el('div', 'st-status');
  head.innerHTML = `<span>Bot: <b>${modeNames[t.mode] || t.mode}</b></span><span>${t.dryRun ? '🧪 Simulación' : '💸 Real'}</span><span>Stop-loss: <b>${t.stopLossPct}%</b></span><span>Re-arme: <b>${t.autoRearm ? 'sí · ' + t.rearmPct + '%' : 'no'}</b></span><span>Cooldown: <b>${t.cooldownSec}s</b></span>`;
  box.appendChild(head);
  if (!state.watchlist.length) { box.appendChild(el('div', 'tr-log-empty', 'Sin activos en seguimiento.')); return; }
  state.watchlist.forEach(sym => box.appendChild(strategyCard(sym)));
}
function strategyCard(sym) {
  const d = latest[sym], price = d ? d.price : null;
  const card = el('div', 'st-card');
  const rec = recommendation(sym);
  const h = el('div', 'st-head');
  h.appendChild(buildAvatar(sym));
  const id = el('div', 'st-id');
  id.innerHTML = `<div class="st-sym">${baseOf(sym)}</div><div class="st-price">${price != null ? '$' + fmtPrice(price) : '—'} <span class="${d && d.pct >= 0 ? 'up' : 'down'}">${d ? fmtPct(d.pct) : ''}</span></div>`;
  h.appendChild(id);
  h.appendChild(el('div', 'st-rec ' + rec.cls, rec.label));
  card.appendChild(h);

  const grid = el('div', 'st-levels');
  const lvlRow = (a) => {
    const dist = price != null ? (a.price / price - 1) * 100 : null;
    const row = el('div', 'st-lvl');
    row.innerHTML = `<span class="st-dot ${a.action === 'BUY' ? 'buy' : 'sell'} ${a.armed ? 'on' : ''}"></span>` +
      `<span class="st-tag ${a.action}">${a.action === 'BUY' ? 'COMPRA ≤' : 'VENTA ≥'}</span>` +
      `<b class="st-lp">$${fmtPrice(a.price)}</b>` +
      `<span class="st-dist ${dist >= 0 ? 'up' : 'down'}">${dist != null ? (dist >= 0 ? '+' : '') + dist.toFixed(1) + '%' : ''}</span>` +
      `<span class="st-state">${a.armed ? 'armada' : 'disparada'}</span>`;
    return row;
  };
  alertsFor(sym).filter(a => a.action === 'BUY').sort((a, b) => b.price - a.price).forEach(a => grid.appendChild(lvlRow(a)));
  const info = stopInfo(sym);
  if (info) {
    const dist = price != null ? (info.stop / price - 1) * 100 : null;
    const row = el('div', 'st-lvl');
    row.innerHTML = `<span class="st-dot stop on"></span><span class="st-tag STOP">STOP ≤</span><b class="st-lp">$${fmtPrice(info.stop)}</b><span class="st-dist down">${dist != null ? dist.toFixed(1) + '%' : ''}</span><span class="st-state">−${state.settings.trading.stopLossPct}% de $${fmtPrice(info.peak)}</span>`;
    grid.appendChild(row);
  }
  alertsFor(sym).filter(a => a.action === 'SELL').sort((a, b) => a.price - b.price).forEach(a => grid.appendChild(lvlRow(a)));
  card.appendChild(grid);

  const foot = el('div', 'st-foot');
  foot.innerHTML = `<div class="st-next">${nextAction(sym, price)}</div>` + (rec.reasons.length ? `<div class="st-why">${rec.reasons.join(' · ')}</div>` : '');
  card.appendChild(foot);
  return card;
}
function nextAction(sym, price) {
  const t = state.settings.trading;
  if (!t.mode || t.mode === 'off') return '🤖 Bot apagado.';
  if (price == null) return '⏳ Esperando precio…';
  const armedBuys = alertsFor(sym).filter(a => a.armed && a.action === 'BUY').sort((a, b) => b.price - a.price);
  const armedSells = alertsFor(sym).filter(a => a.armed && a.action === 'SELL').sort((a, b) => a.price - b.price);
  const parts = [];
  if (t.mode !== 'sellauto' && armedBuys[0]) parts.push(`comprar ~$${fmtMxn0(Math.min(t.buyMxn, t.maxOrderMxn))} si baja a $${fmtPrice(armedBuys[0].price)}`);
  if (armedSells[0]) parts.push(`vender ${t.sellPct}% si sube a $${fmtPrice(armedSells[0].price)}`);
  const info = stopInfo(sym);
  if (info && (Number(state.holdings[sym]) || 0) > 0) parts.push(`stop-loss si cae a $${fmtPrice(info.stop)}`);
  return parts.length ? '🤖 ' + (t.dryRun ? '[SIM] ' : '') + parts.join(' · ') : '🤖 Sin acciones pendientes.';
}

function drawSpark(sym) {
  const ref = els[sym], data = cardData[sym];
  if (!ref || !data || !data.klines || !data.klines.length) return;
  const cvs = ref.spark, dpr = window.devicePixelRatio || 1;
  const w = cvs.clientWidth || 280, h = cvs.clientHeight || 56;
  if (!w) return;
  if (cvs.width !== Math.round(w * dpr) || cvs.height !== Math.round(h * dpr)) { cvs.width = Math.round(w * dpr); cvs.height = Math.round(h * dpr); }
  const ctx = cvs.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const v = data.klines, n = v.length;
  const min = Math.min(...v), max = Math.max(...v), range = (max - min) || 1, pad = 5;
  const X = i => (i / (n - 1)) * w;
  const Y = val => pad + (1 - (val - min) / range) * (h - pad * 2);
  const up = v[n - 1] >= v[0], col = up ? '#1dffb0' : '#ff3d6b';
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, up ? 'rgba(29,255,176,0.30)' : 'rgba(255,61,107,0.30)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.beginPath(); ctx.moveTo(0, h);
  for (let i = 0; i < n; i++) ctx.lineTo(X(i), Y(v[i]));
  ctx.lineTo(w, h); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath();
  for (let i = 0; i < n; i++) { const x = X(i), y = Y(v[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.shadowColor = col; ctx.shadowBlur = 8; ctx.stroke(); ctx.shadowBlur = 0;
  const lx = X(n - 1), ly = Y(v[n - 1]);
  ctx.beginPath(); ctx.arc(lx, ly, 2.7, 0, Math.PI * 2); ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 10; ctx.fill(); ctx.shadowBlur = 0;
}
let resizeTimer = null;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { state.watchlist.forEach(drawSpark); if (!document.getElementById('modal-chart').hidden) drawChart(chartHover); }, 120); });

// ============================================================ TRADING DIARIO
function decFor(p) { p = Math.abs(Number(p)); return p >= 1 ? 2 : p >= 0.01 ? 4 : p >= 0.0001 ? 6 : 8; }
const TRADE_BAND = 0.15;   // margen desde cada extremo del rango para colocar la orden

function updateTrade(sym) {
  const ref = els[sym]; if (!ref || !ref.trade) return;
  const t = ref.trade;
  if (!state.settings.tradeMode) { t.wrap.hidden = true; return; }
  t.wrap.hidden = false;
  const d = latest[sym];
  if (!d || !(d.high > d.low)) { t.verdict.textContent = '—'; t.verdict.className = 'trade-verdict'; return; }
  const low = d.low, high = d.high, price = d.price, range = high - low, band = TRADE_BAND;
  const buy = low + band * range, sell = high - band * range;
  const rangePct = range / low * 100, spreadPct = (sell - buy) / buy * 100;
  const fee = Number(state.settings.feePct) || 0.6, be = fee * 2, net = spreadPct - be;
  let v, vc;
  if (net >= 1.5) { v = '✅ VALE LA PENA'; vc = 'ok'; }
  else if (net > 0) { v = '⚠ APRETADO'; vc = 'warn'; }
  else { v = '⛔ NO OPERAR'; vc = 'bad'; }
  t.verdict.textContent = v; t.verdict.className = 'trade-verdict ' + vc;
  t.zone.style.left = (band * 100) + '%'; t.zone.style.width = ((1 - 2 * band) * 100) + '%';
  t.tickBuy.style.left = (band * 100) + '%'; t.tickSell.style.left = ((1 - band) * 100) + '%';
  t.mark.style.left = Math.min(100, Math.max(0, (price - low) / range * 100)) + '%';
  t.lo.textContent = '$' + fmtPrice(low); t.hi.textContent = '$' + fmtPrice(high);
  t.buyB.textContent = '$' + fmtPrice(buy); t.sellB.textContent = '$' + fmtPrice(sell);
  t.net.textContent = 'Rango ' + rangePct.toFixed(1) + '% · neto est. ' + (net >= 0 ? '+' : '') + net.toFixed(1) + '%';
}

function openCalc(sym) {
  $('#calc-coin').textContent = baseOf(sym) + ' · ' + nameOf(sym);
  const d = latest[sym];
  let buy = d ? d.price : '', sell = d ? d.price : '';
  if (d && d.high > d.low) { const range = d.high - d.low; buy = d.low + TRADE_BAND * range; sell = d.high - TRADE_BAND * range; }
  $('#calc-buy').value = buy ? Number(Number(buy).toFixed(decFor(buy))) : '';
  $('#calc-sell').value = sell ? Number(Number(sell).toFixed(decFor(sell))) : '';
  const fx = Number(state.settings.fxMxn) || 17, hv = (Number(state.holdings[sym]) || 0) * (d ? d.price : 0) * fx;
  $('#calc-cap').value = hv > 0 ? Math.round(hv) : 500;
  $('#calc-fee').value = state.settings.feePct != null ? state.settings.feePct : 0.6;
  computeCalc();
  $('#modal-calc').hidden = false;
}
function computeCalc() {
  const C = parseFloat($('#calc-cap').value), B = parseFloat($('#calc-buy').value), S = parseFloat($('#calc-sell').value), f = (parseFloat($('#calc-fee').value) || 0) / 100;
  const out = $('#calc-out');
  if (!(C > 0 && B > 0 && S > 0)) { out.innerHTML = '<div class="calc-hint">Llena capital, precio de compra y precio de venta.</div>'; return; }
  const factor = (S / B) * Math.pow(1 - f, 2);
  const profit = C * (factor - 1), profitPct = (factor - 1) * 100;
  const grossSell = C * (1 - f) * (S / B), fees = C * f + grossSell * f;
  const beSpread = (1 / Math.pow(1 - f, 2) - 1) * 100;
  const up = profit >= 0;
  out.innerHTML =
    '<div class="calc-profit ' + (up ? 'up' : 'down') + '">' + (up ? '+' : '') + profit.toLocaleString('es-MX', { maximumFractionDigits: 2 }) + ' MXN</div>' +
    '<div class="calc-row"><span>Rendimiento neto</span><b>' + (up ? '+' : '') + profitPct.toFixed(2) + '%</b></div>' +
    '<div class="calc-row"><span>Comisiones totales</span><b>' + fees.toLocaleString('es-MX', { maximumFractionDigits: 2 }) + ' MXN</b></div>' +
    '<div class="calc-hint">Necesitas que el precio suba ≥ <b>' + beSpread.toFixed(2) + '%</b> entre compra y venta solo para no perder (comisión ' + (parseFloat($('#calc-fee').value) || 0) + '% por lado).</div>';
}

// ============================================================ WEBSOCKET
let ws = null, wsIdx = 0, backoff = 1000, reconnectTimer = null;
function streamsFor(list) { return list.map(s => s.toLowerCase() + '@ticker').join('/'); }
function connectWS() {
  clearTimeout(reconnectTimer); closeWS();
  if (!state.watchlist.length) { setConn('off'); return; }
  setConn('connecting');
  const base = WS_ENDPOINTS[wsIdx % WS_ENDPOINTS.length];
  let socket;
  try { socket = new WebSocket(`${base}/stream?streams=${streamsFor(state.watchlist)}`); }
  catch { scheduleReconnect(); return; }
  ws = socket;
  socket.onopen = () => { backoff = 1000; setConn('live'); };
  socket.onmessage = ev => { try { const m = JSON.parse(ev.data); if (m && m.data && m.data.e === '24hrTicker') onTicker(m.data); } catch {} };
  socket.onerror = () => { try { socket.close(); } catch {} };
  socket.onclose = () => { if (ws === socket) { ws = null; scheduleReconnect(); } };
}
function scheduleReconnect() {
  setConn('connecting'); wsIdx++;
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectWS, backoff);
  backoff = Math.min(Math.round(backoff * 1.7), 15000);
}
function closeWS() { if (ws) { const s = ws; ws = null; try { s.onclose = null; s.onerror = null; s.close(); } catch {} } }

// ============================================================ MONEDAS
function addCoin(sym) {
  sym = sym.toUpperCase();
  if (state.watchlist.includes(sym)) return;
  state.watchlist.push(sym);
  save(); renderGrid(); renderTape(); updateStats(); renderPortfolio(); connectWS(); seedPrices([sym]);
}
function removeCoin(sym) {
  state.watchlist = state.watchlist.filter(s => s !== sym);
  state.alerts = state.alerts.filter(a => a.symbol !== sym);
  delete state.holdings[sym]; delete latest[sym]; delete cardData[sym];
  save(); renderGrid(); renderTape(); updateStats(); renderPortfolio(); connectWS();
}

// ============================================================ ALERTAS
function alertsFor(sym) { return state.alerts.filter(a => a.symbol === sym); }
function renderAlerts(sym) {
  const ref = els[sym]; if (!ref) return;
  const list = alertsFor(sym);
  ref.chips.innerHTML = '';
  if (!list.length) { ref.chips.appendChild(el('div', 'alert-empty', 'Sin alertas. Crea una para recibir señales.')); return; }
  list.forEach(a => {
    const chip = el('div', 'chip ' + (a.armed ? 'armed' : 'triggered'));
    chip.appendChild(Object.assign(el('span', 'chip-tag ' + a.action), { textContent: a.action === 'SELL' ? 'VENDER' : 'COMPRAR' }));
    const cond = el('span', 'chip-cond');
    cond.innerHTML = (a.dir === 'above' ? '≥ ' : '≤ ') + '<b>$' + fmtPrice(a.price) + '</b>';
    chip.appendChild(cond);
    if (a.note) chip.appendChild(el('span', 'chip-note', '· ' + a.note));
    const stateBox = el('div', 'chip-state');
    if (!a.armed) { const re = el('button', 'chip-rearm', 'REARMAR'); re.addEventListener('click', () => rearmAlert(a.id)); stateBox.appendChild(re); }
    stateBox.appendChild(el('span', 'chip-dot'));
    const x = el('button', 'chip-x', '×'); x.title = 'Eliminar alerta'; x.addEventListener('click', () => removeAlert(a.id));
    stateBox.appendChild(x);
    chip.appendChild(stateBox);
    ref.chips.appendChild(chip);
  });
}
function addAlert(sym, dir, price, action, note) {
  state.alerts.push({ id: 'a' + Date.now() + Math.random().toString(36).slice(2, 6), symbol: sym, dir, price, action, note: note || '', armed: true, triggeredAt: null });
  save(); renderAlerts(sym); updateStats();
}
function removeAlert(id) {
  const a = state.alerts.find(x => x.id === id);
  state.alerts = state.alerts.filter(x => x.id !== id);
  save(); if (a) renderAlerts(a.symbol); updateStats();
}
function rearmAlert(id) {
  const a = state.alerts.find(x => x.id === id); if (!a) return;
  a.armed = true; a.triggeredAt = null;
  save(); renderAlerts(a.symbol); updateStats();
}
function checkAlerts(sym, price) {
  for (const a of alertsFor(sym)) {
    if (!a.armed) continue;
    const hit = (a.dir === 'above' && price >= a.price) || (a.dir === 'below' && price <= a.price);
    if (hit) triggerAlert(a, price);
  }
}
function triggerAlert(a, price) {
  a.armed = false; a.triggeredAt = Date.now();
  save(); renderAlerts(a.symbol); updateStats();
  logEvent('info', 'alert', `disparada ${a.action} ${baseOf(a.symbol)} @ ${fmtPrice(price)}`, { symbol: a.symbol, action: a.action, target: a.price, price });
  const verb = a.action === 'SELL' ? 'VENDER' : 'COMPRAR', base = baseOf(a.symbol);
  const title = (a.action === 'SELL' ? '🔻 SEÑAL DE VENTA · ' : '🟢 SEÑAL DE COMPRA · ') + base;
  const body = `${base} llegó a $${fmtPrice(price)} (objetivo ${a.dir === 'above' ? '≥' : '≤'} $${fmtPrice(a.price)}). Sugerencia: ${verb}.` + (a.note ? ' [' + a.note + ']' : '');
  const ref = els[a.symbol];
  if (ref) {
    ref.card.classList.remove('alarmed', 'buy'); void ref.card.offsetWidth;
    ref.card.classList.add('alarmed'); if (a.action === 'BUY') ref.card.classList.add('buy');
    setTimeout(() => ref.card.classList.remove('alarmed', 'buy'), 10000);
  }
  showToast(a.action, (a.action === 'SELL' ? 'VENDER' : 'COMPRAR') + ' · ' + base,
    `Llegó a <b>$${fmtPrice(price)}</b><br>Objetivo ${a.dir === 'above' ? '≥' : '≤'} $${fmtPrice(a.price)}` + (a.note ? '<br>' + a.note : ''));
  if (state.settings.sound) playTone(a.action);
  if (state.settings.notify && window.oraculo) window.oraculo.notify(title, body);
  executeForAlert(a, price);
}

// ============================================================ TOASTS
function showToast(action, title, bodyHtml) {
  const t = el('div', 'toast ' + action);
  const head = el('div', 'toast-head');
  head.appendChild(Object.assign(el('span', 'toast-badge'), { textContent: action === 'SELL' ? 'VENTA' : 'COMPRA' }));
  head.appendChild(el('span', 'toast-title', title));
  const body = el('div', 'toast-body'); body.innerHTML = bodyHtml;
  t.append(head, body);
  $('#toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 360); }, 7000);
}

// ============================================================ SONIDO
let audioCtx = null;
function unlockAudio() {
  if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
function playTone(action) {
  unlockAudio(); if (!audioCtx) return;
  const now = audioCtx.currentTime;
  const notes = action === 'BUY' ? [523.25, 659.25, 783.99] : [659.25, 523.25, 392.00];
  notes.forEach((f, i) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    const t = now + i * 0.12;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + 0.18);
  });
}

// ============================================================ UNIVERSO + SEMILLA DE PRECIOS
async function loadUniverse() {
  try {
    const all = await apiGet('/api/v3/ticker/price');
    const bad = /(UP|DOWN|BULL|BEAR)USDT$/;
    universe = all.filter(t => t.symbol.endsWith('USDT') && !bad.test(t.symbol))
      .map(t => { priceMap[t.symbol] = parseFloat(t.price); return { symbol: t.symbol, base: baseOf(t.symbol) }; });
  } catch { universe = CATALOG.map(s => ({ symbol: s, base: baseOf(s) })); }
}
async function seedPrices(list) {
  const syms = list || state.watchlist;
  if (!syms.length) return;
  try {
    const data = await apiGet('/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(syms)));
    (Array.isArray(data) ? data : [data]).forEach(d => {
      const o = { price: parseFloat(d.lastPrice), pct: parseFloat(d.priceChangePercent), high: parseFloat(d.highPrice), low: parseFloat(d.lowPrice), vol: parseFloat(d.quoteVolume) };
      latest[d.symbol] = o; applyData(d.symbol, o, false); updateTape(d.symbol);
    });
    renderPortfolio();
  } catch {}
}
async function fetchFx() {
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' });
    const j = await r.json();
    if (j && j.rates && j.rates.MXN) { state.settings.fxMxn = j.rates.MXN; save(); pfSig = ''; renderPortfolio(); if ($('#pf-fx')) $('#pf-fx').placeholder = String(j.rates.MXN.toFixed(2)); }
  } catch {}
}

// ============================================================ MODAL: AÑADIR ACTIVO
function openAdd() {
  $('#modal-add').hidden = false;
  const input = $('#search-input'); input.value = ''; renderResults(''); setTimeout(() => input.focus(), 30);
}
function renderResults(query) {
  const box = $('#search-results'); box.innerHTML = '';
  query = query.trim().toUpperCase();
  let list;
  if (!query) list = CATALOG.slice();
  else {
    const pool = universe.length ? universe.map(u => u.symbol) : CATALOG;
    list = pool.filter(s => baseOf(s).includes(query) || s.includes(query)).sort((a, b) => {
      const ba = baseOf(a), bb = baseOf(b);
      const sa = ba.startsWith(query) ? 0 : 1, sb = bb.startsWith(query) ? 0 : 1; if (sa !== sb) return sa - sb;
      const ca = CATALOG.includes(a) ? 0 : 1, cb = CATALOG.includes(b) ? 0 : 1; if (ca !== cb) return ca - cb;
      return ba.length - bb.length;
    }).slice(0, 50);
  }
  if (!list.length) { box.appendChild(el('div', 'result-none', 'Sin resultados para “' + query + '”.')); return; }
  list.forEach(sym => {
    const row = el('div', 'result' + (state.watchlist.includes(sym) ? ' added' : ''));
    row.appendChild(buildAvatar(sym));
    const idb = el('div', 'result-id');
    idb.append(el('div', 'result-sym', baseOf(sym)), el('div', 'result-name', nameOf(sym)));
    row.appendChild(idb);
    if (priceMap[sym] != null) row.appendChild(el('div', 'result-price', '$' + fmtPrice(priceMap[sym])));
    const add = el('button', 'result-add', state.watchlist.includes(sym) ? '✓' : '+');
    row.appendChild(add);
    row.addEventListener('click', () => { if (state.watchlist.includes(sym)) return; addCoin(sym); row.classList.add('added'); add.textContent = '✓'; });
    box.appendChild(row);
  });
}

// ============================================================ MODAL: NUEVA ALERTA
let alertCtx = { sym: null, dir: 'above', action: 'SELL' };
function openAlertModal(sym) {
  alertCtx = { sym, dir: 'above', action: 'SELL' };
  $('#alert-avatar').replaceWith(Object.assign(buildAvatar(sym), { id: 'alert-avatar' }));
  $('#alert-coin-sym').textContent = baseOf(sym) + ' · ' + nameOf(sym);
  const cur = latest[sym] ? latest[sym].price : priceMap[sym];
  $('#alert-coin-price').textContent = cur != null ? '$' + fmtPrice(cur) : '—';
  $('#alert-price').value = cur != null ? Number(cur).toString() : '';
  syncSeg('#alert-dir', 'above'); syncSeg('#alert-action', 'SELL');
  $('#modal-alert').hidden = false; setTimeout(() => $('#alert-price').focus(), 30);
}
function syncSeg(sel, val) { $$(sel + ' .seg-btn').forEach(b => b.classList.toggle('active', (b.dataset.dir || b.dataset.action) === val)); }

// ============================================================ MODAL: CARTERA
function openPortfolioModal() {
  const rows = $('#pf-rows'); rows.innerHTML = '';
  state.watchlist.forEach(sym => {
    const row = el('div', 'pf-row');
    row.appendChild(buildAvatar(sym));
    const idb = el('div', 'pf-row-id');
    idb.append(el('div', 'pf-row-sym', baseOf(sym)), el('div', 'pf-row-name', nameOf(sym)));
    row.appendChild(idb);
    const inp = el('input', 'pf-row-amt'); inp.type = 'number'; inp.step = 'any'; inp.dataset.sym = sym;
    inp.value = state.holdings[sym] != null ? state.holdings[sym] : '';
    row.appendChild(inp);
    row.appendChild(el('span', 'pf-row-unit', baseOf(sym)));
    rows.appendChild(row);
  });
  $('#pf-invertido').value = state.settings.invertidoMxn != null ? state.settings.invertidoMxn : '';
  $('#pf-fx').value = state.settings.fxMxn != null ? state.settings.fxMxn : '';
  $('#modal-portfolio').hidden = false;
}
function savePortfolio() {
  $$('#pf-rows .pf-row-amt').forEach(inp => {
    const sym = inp.dataset.sym, v = parseFloat(inp.value);
    if (isFinite(v) && v > 0) state.holdings[sym] = v; else delete state.holdings[sym];
  });
  const inv = parseFloat($('#pf-invertido').value); if (isFinite(inv) && inv >= 0) state.settings.invertidoMxn = inv;
  const fx = parseFloat($('#pf-fx').value); if (isFinite(fx) && fx > 0) state.settings.fxMxn = fx;
  save(); pfSig = ''; renderPortfolio(); closeModal('modal-portfolio');
}
async function syncCarteraFromBitso() {
  const msg = $('#pf-sync-msg');
  const set = (txt, cls) => { if (msg) { msg.textContent = txt; msg.className = 'tr-hint ' + (cls || ''); } };
  if (!window.oraculoBitso) { set('Solo en la app de escritorio', 'err'); return; }
  set('Trayendo saldos…');
  await refreshRealBalances();
  if (!realBalances) { set('Conéctate a Bitso primero (⚡ Trading)', 'err'); return; }
  let added = 0;
  // espejo: cada moneda del watchlist toma su saldo real (0 = sin posición)
  state.watchlist.forEach(sym => {
    const cur = baseOf(sym).toLowerCase();
    const amt = realBalances[cur] != null ? realBalances[cur] : 0;
    if (amt > 0) state.holdings[sym] = amt; else delete state.holdings[sym];
  });
  // agrega monedas que tienes en Bitso y no están en el watchlist (si tienen par en Binance)
  Object.keys(realBalances).forEach(cur => {
    if (cur === 'mxn' || cur === 'usd' || !(realBalances[cur] > 0)) return;
    const sym = cur.toUpperCase() + 'USDT';
    if (state.watchlist.includes(sym)) return;
    const hasPair = priceMap[sym] != null || latest[sym] || (universe.length && universe.some(u => u.symbol === sym));
    if (hasPair) { state.watchlist.push(sym); state.holdings[sym] = realBalances[cur]; added++; }
  });
  save();
  if (added) { renderGrid(); renderTape(); updateStats(); connectWS(); seedPrices(); }
  pfSig = ''; renderPortfolio();
  openPortfolioModal();   // re-dibuja las filas con los montos reales
  logEvent('info', 'bitso', 'cartera sincronizada', { coins: Object.keys(state.holdings).length, added });
  set('✓ Cartera actualizada con tus saldos reales' + (added ? ' (+' + added + ' nueva' + (added > 1 ? 's' : '') + ')' : ''), 'ok');
}

// ============================================================ MODALES utils
function closeModal(id) { const m = document.getElementById(id); if (m) m.hidden = true; }
function closeAllModals() { $$('.modal').forEach(m => m.hidden = true); }

// ============================================================ RELOJ
function tickClock() { $('#clock').textContent = new Date().toLocaleTimeString('es-MX', { hour12: false }); }

// ============================================================ EVENTOS
function wireEvents() {
  $('#btn-add').addEventListener('click', openAdd);
  $('#btn-add-empty').addEventListener('click', openAdd);
  $('#btn-settings').addEventListener('click', () => { $('#modal-settings').hidden = false; });
  $('#btn-portfolio').addEventListener('click', openPortfolioModal);
  $('#pf-save').addEventListener('click', savePortfolio);
  $('#pf-sync').addEventListener('click', syncCarteraFromBitso);

  $('#ccy-toggle').addEventListener('click', e => {
    const b = e.target.closest('.ccy-opt'); if (!b) return;
    state.settings.ccy = b.dataset.c; save();
    $$('#ccy-toggle .ccy-opt').forEach(o => o.classList.toggle('active', o.dataset.c === state.settings.ccy));
    pfSig = ''; renderPortfolio();
  });
  $('#src-toggle').addEventListener('click', e => {
    const b = e.target.closest('.ccy-opt'); if (!b) return;
    state.settings.pfReal = b.dataset.src === 'real'; save();
    syncSrcToggle();
    if (state.settings.pfReal) refreshRealBalances();
    pfSig = ''; renderPortfolio();
  });
  syncSrcToggle();

  $('#search-input').addEventListener('input', e => renderResults(e.target.value));
  $$('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.close)));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAllModals(); });

  $('#alert-dir').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    alertCtx.dir = b.dataset.dir; syncSeg('#alert-dir', alertCtx.dir);
    alertCtx.action = alertCtx.dir === 'above' ? 'SELL' : 'BUY'; syncSeg('#alert-action', alertCtx.action);
  });
  $('#alert-action').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    alertCtx.action = b.dataset.action; syncSeg('#alert-action', alertCtx.action);
  });
  $('#alert-create').addEventListener('click', () => {
    const input = $('#alert-price'), price = parseFloat(input.value);
    if (!isFinite(price) || price <= 0) { input.parentElement.style.borderColor = 'var(--down)'; setTimeout(() => input.parentElement.style.borderColor = '', 800); return; }
    addAlert(alertCtx.sym, alertCtx.dir, price, alertCtx.action, $('#alert-note').value.trim());
    $('#alert-note').value = ''; closeModal('modal-alert');
  });

  const notify = $('#set-notify'), sound = $('#set-sound');
  notify.checked = state.settings.notify; sound.checked = state.settings.sound;
  notify.addEventListener('change', () => { state.settings.notify = notify.checked; save(); });
  sound.addEventListener('change', () => { state.settings.sound = sound.checked; save(); if (sound.checked) playTone('BUY'); });

  const setFee = $('#set-fee'), setTrade = $('#set-trade');
  setFee.value = state.settings.feePct; setTrade.checked = state.settings.tradeMode;
  setFee.addEventListener('input', () => { const v = parseFloat(setFee.value); if (isFinite(v) && v >= 0) { state.settings.feePct = v; save(); state.watchlist.forEach(updateTrade); } });
  setTrade.addEventListener('change', () => { state.settings.tradeMode = setTrade.checked; save(); state.watchlist.forEach(updateTrade); });
  ['#calc-cap', '#calc-buy', '#calc-sell', '#calc-fee'].forEach(s => $(s).addEventListener('input', computeCalc));

  // ---- gráfica ampliada: crosshair, zoom (rueda) y arrastre ----
  const cc = $('#chart-canvas');
  if (cc) {
    cc.addEventListener('mousedown', e => { chartDrag = { x: e.clientX, start: chartState.viewStart }; cc.style.cursor = 'grabbing'; });
    window.addEventListener('mouseup', () => { if (chartDrag) { chartDrag = null; const c2 = document.getElementById('chart-canvas'); if (c2) c2.style.cursor = 'crosshair'; } });
    cc.addEventListener('mousemove', e => {
      if (!chartState.candles.length) return;
      const rect = cc.getBoundingClientRect(), padL = 8, padR = 62, plotW = rect.width - padL - padR;
      if (chartDrag) {
        const dC = Math.round((e.clientX - chartDrag.x) / plotW * chartState.viewCount);
        chartState.viewStart = Math.max(0, Math.min(chartDrag.start - dC, chartState.candles.length - chartState.viewCount));
        chartHover = null; $('#chart-readout').hidden = true; drawChart(); return;
      }
      let idx = Math.floor((e.clientX - rect.left - padL) / plotW * chartState.viewCount);
      idx = Math.min(chartState.viewCount - 1, Math.max(0, idx));
      chartHover = idx; drawChart(idx);
      const c = chartState.candles[chartState.viewStart + idx]; if (!c) return;
      const chg = (c.c / c.o - 1) * 100, cls = chg >= 0 ? 'up' : 'down';
      $('#chart-readout').innerHTML = `<b>${fmtFullDate(c.t, chartState.tf)}</b>   Ap $${fmtPrice(c.o)} · Máx $${fmtPrice(c.h)} · Mín $${fmtPrice(c.l)} · Cie $<b>${fmtPrice(c.c)}</b> <span class="${cls}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>`;
      $('#chart-readout').hidden = false;
    });
    cc.addEventListener('mouseleave', () => { if (chartDrag) return; chartHover = null; $('#chart-readout').hidden = true; drawChart(); });
    cc.addEventListener('wheel', e => {
      if (!chartState.candles.length) return;
      e.preventDefault();
      const rect = cc.getBoundingClientRect(), padL = 8, padR = 62, plotW = rect.width - padL - padR;
      const frac = Math.min(1, Math.max(0, (e.clientX - rect.left - padL) / plotW));
      const len = chartState.candles.length, pivot = chartState.viewStart + frac * chartState.viewCount;
      let newCount = Math.round(chartState.viewCount * (e.deltaY < 0 ? 0.82 : 1 / 0.82));
      newCount = Math.max(10, Math.min(len, newCount));
      chartState.viewCount = newCount;
      chartState.viewStart = Math.max(0, Math.min(Math.round(pivot - frac * newCount), len - newCount));
      drawChart(chartHover);
    }, { passive: false });
  }
  // toggles de indicadores + reset de zoom + captura PNG
  [['ma', 'tg-ma'], ['bb', 'tg-bb'], ['sr', 'tg-sr'], ['rsi', 'tg-rsi'], ['macd', 'tg-macd'], ['alerts', 'tg-alerts']].forEach(([key, id]) => {
    const b = document.getElementById(id);
    if (b) b.addEventListener('click', () => { state.settings.ind[key] = !state.settings.ind[key]; save(); b.classList.toggle('on', state.settings.ind[key]); drawChart(chartHover); });
  });
  const chReset = $('#chart-reset');
  if (chReset) chReset.addEventListener('click', () => { chartState.viewStart = 0; chartState.viewCount = chartState.candles.length; chartHover = null; drawChart(); });
  const chCap = $('#chart-capture');
  if (chCap) chCap.addEventListener('click', () => {
    const cv = $('#chart-canvas'); if (!cv) return;
    cv.toBlob(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = `oraculo-${baseOf(chartState.sym || 'CHART')}-${chartState.tf}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
  });
  const cmpSel = $('#chart-cmp');
  if (cmpSel) cmpSel.addEventListener('change', () => setCompare(cmpSel.value));
  const btBtn = $('#chart-bt');
  if (btBtn) btBtn.addEventListener('click', () => { if (chartState.sym) openBacktest(chartState.sym); });

  // ---- auto-trading / Bitso ----
  $('#btn-trading').addEventListener('click', openTradingModal);
  $('#tr-mode').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    state.settings.trading.mode = b.dataset.mode; save();
    $$('#tr-mode .seg-btn').forEach(x => x.classList.toggle('active', x === b));
  });
  $('#tr-dry').addEventListener('change', () => { state.settings.trading.dryRun = $('#tr-dry').checked; save(); });
  const guardInput = (sel, key) => $(sel).addEventListener('input', () => { const v = parseFloat($(sel).value); if (isFinite(v) && v >= 0) { state.settings.trading[key] = v; save(); pushGuards($('#arm-bar').classList.contains('armed')); } });
  guardInput('#tr-max', 'maxOrderMxn'); guardInput('#tr-daily', 'dailyCapMxn'); guardInput('#tr-buy', 'buyMxn'); guardInput('#tr-sellpct', 'sellPct');
  guardInput('#tr-min', 'minOrderMxn'); guardInput('#tr-cooldown', 'cooldownSec'); guardInput('#tr-sl', 'stopLossPct'); guardInput('#tr-rearm', 'rearmPct');
  $('#tr-autorearm').addEventListener('change', () => { state.settings.trading.autoRearm = $('#tr-autorearm').checked; save(); });
  $('#open-strategy').addEventListener('click', () => { closeModal('modal-trading'); openStrategyModal(); });
  $('#btn-strategy').addEventListener('click', openStrategyModal);
  $('#tg-token').addEventListener('input', () => { state.settings.trading.tgToken = $('#tg-token').value.trim(); save(); });
  $('#tg-chat').addEventListener('input', () => { state.settings.trading.tgChat = $('#tg-chat').value.trim(); save(); });
  $('#tg-token').addEventListener('change', syncTgListen);
  $('#tg-chat').addEventListener('change', syncTgListen);
  $('#tg-test').addEventListener('click', async () => {
    const t = state.settings.trading, msg = $('#tg-msg');
    if (!t.tgToken || !t.tgChat) { msg.textContent = 'Falta token o chat ID'; msg.className = 'tr-hint err'; return; }
    if (!window.oraculoTelegram) { msg.textContent = 'Solo en la app de escritorio'; msg.className = 'tr-hint err'; return; }
    msg.textContent = 'Enviando…'; msg.className = 'tr-hint';
    const r = await window.oraculoTelegram.send(t.tgToken, t.tgChat, '🔮 ORÁCULO conectado a Telegram ✅');
    msg.textContent = (r && r.ok) ? 'Mensaje enviado ✅' : 'Falló — revisa token/chat'; msg.className = 'tr-hint ' + ((r && r.ok) ? 'ok' : 'err');
    if (r && r.ok) syncTgListen();   // arranca el lector de aprobaciones
  });
  $('#bitso-persist').addEventListener('change', () => { state.settings.bitsoPersist = $('#bitso-persist').checked; save(); });
  $('#bitso-connect').addEventListener('click', async () => {
    const msg = $('#bitso-msg');
    if (!window.oraculoBitso) { msg.textContent = 'Solo en la app de escritorio'; msg.className = 'tr-hint err'; return; }
    const key = $('#bitso-key').value.trim(), secret = $('#bitso-secret').value.trim();
    if (!key || !secret) { msg.textContent = 'Captura API Key y Secret'; msg.className = 'tr-hint err'; return; }
    msg.textContent = 'Conectando…'; msg.className = 'tr-hint';
    const r = await window.oraculoBitso.connect(key, secret, $('#bitso-persist').checked);
    if (r && r.ok) { msg.textContent = 'Conectado ✅' + (r.persisted ? ' · guardado 🔒' : ($('#bitso-persist').checked ? ' · ⚠ no se pudo guardar' : ' · sin guardar')); msg.className = 'tr-hint ok'; $('#bitso-secret').value = ''; setConnUI(true, r.balances); logEvent('info', 'bitso', 'conectado', { guardado: !!r.persisted }); state.settings.pfReal = true; save(); syncSrcToggle(); refreshRealBalances(); }
    else { msg.textContent = 'Falló: ' + ((r && r.error) || 'error'); msg.className = 'tr-hint err'; logEvent('warn', 'bitso', 'conexión falló', { error: r && r.error }); }
  });
  $('#bitso-load').addEventListener('click', async () => {
    const msg = $('#bitso-msg'); if (!window.oraculoBitso) return;
    msg.textContent = 'Cargando…'; msg.className = 'tr-hint';
    const r = await window.oraculoBitso.loadStored();
    if (r && r.ok) { msg.textContent = 'Conectado con llaves guardadas ✅'; msg.className = 'tr-hint ok'; setConnUI(true, r.balances); state.settings.pfReal = true; save(); syncSrcToggle(); refreshRealBalances(); }
    else { msg.textContent = 'No se pudo: ' + ((r && r.error) || ''); msg.className = 'tr-hint err'; }
  });
  $('#bitso-disconnect').addEventListener('click', async () => {
    if (window.oraculoBitso) await window.oraculoBitso.disconnect(false);
    setConnUI(false); setArmUI(false); $('#bitso-balances').innerHTML = '';
    $('#bitso-msg').textContent = 'Desconectado'; $('#bitso-msg').className = 'tr-hint';
  });
  $('#arm-btn').addEventListener('click', async () => {
    const willArm = !$('#arm-bar').classList.contains('armed');
    const r = await pushGuards(willArm);
    const armed = r && r.armed != null ? r.armed : willArm;
    setArmUI(armed);
    logEvent('warn', 'trading', armed ? 'ARMADO (kill switch off)' : 'DESARMADO', { dryRun: state.settings.trading.dryRun, mode: state.settings.trading.mode });
  });
  $('#cf-go').addEventListener('click', () => { if (pendingOrder) resolvePending(pendingOrder.authId, true, 'app'); });
  const cfCancel = $('#cf-cancel'); if (cfCancel) cfCancel.addEventListener('click', () => { if (pendingOrder) resolvePending(pendingOrder.authId, false, 'app'); });
  if (window.oraculoTelegram && window.oraculoTelegram.onCallback) {
    window.oraculoTelegram.onCallback(d => {
      if (!d || !d.data || !pendingOrder) return;
      const parts = String(d.data).split(':');
      if (pendingOrder.authId === parts[1]) resolvePending(parts[1], parts[0] === 'ok', 'Telegram');
    });
  }
  if (window.oraculoTelegram && window.oraculoTelegram.onCommand) {
    window.oraculoTelegram.onCommand(d => { if (d && d.text) handleTgCommand(d.text); });
  }
  const logOpen = $('#log-open'); if (logOpen) logOpen.addEventListener('click', () => { if (window.oraculoLog) window.oraculoLog.open(); else exportLogs(); });
  const logExport = $('#log-export'); if (logExport) logExport.addEventListener('click', exportLogs);

  // estado inicial del toggle de moneda
  $$('#ccy-toggle .ccy-opt').forEach(o => o.classList.toggle('active', o.dataset.c === (state.settings.ccy || 'MXN')));

  window.addEventListener('pointerdown', unlockAudio, { once: true });
}

// ============================================================ ARRANQUE
function init() {
  wireEvents();
  logEvent('info', 'app', 'renderer start', { coins: state.watchlist.length, mode: state.settings.trading.mode, dryRun: state.settings.trading.dryRun });
  renderGrid();
  renderTape();
  updateStats();
  renderPortfolio();
  tickClock(); setInterval(tickClock, 1000);
  connectWS();
  seedPrices();
  loadUniverse();
  fetchFx();
  syncTgListen();   // si hay Telegram configurado, escucha aprobaciones remotas
  autoReconnectBitso();   // reconecta Bitso solo si hay credenciales guardadas (cifradas)
  setInterval(fetchFx, 30 * 60 * 1000);   // refresca el tipo de cambio cada 30 min
  setInterval(refreshRealBalances, 60 * 1000);   // saldos reales de Bitso cada minuto
  setInterval(() => { if (!document.getElementById('modal-strategy').hidden) renderStrategy(); }, 1500);  // estrategia en vivo
}
init();
