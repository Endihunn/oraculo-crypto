# 🔮 ORÁCULO — Terminal de vigilancia cripto

App de escritorio (Electron) para **monitorear precios de criptomonedas en tiempo real**
con **alertas de compra/venta** y notificaciones nativas de Windows. Estética cyberpunk
holográfica: aurora a la deriva, vidrio neón y precios que destellan en cada tick.

![estética](https://img.shields.io/badge/estilo-cyberpunk-22e7ff) ![datos](https://img.shields.io/badge/datos-Binance%20(sin%20API%20key)-1dffb0)

## Características

- **Tiempo real** vía WebSocket de Binance (gratis, sin clave, con reconexión automática y endpoint de respaldo).
- **Watchlist** personalizable: busca y agrega cualquier par USDT (BTC, ETH, SOL, DOGE, PEPE…).
- **Alertas** por moneda: "cuando suba a ≥ X → VENDER" o "cuando baje a ≤ X → COMPRAR".
  - Notificación nativa de Windows + toast en la app + sonido (tono ascendente=compra, descendente=venta) + halo pulsante en la tarjeta.
  - Alertas re-armables; se guardan entre sesiones.
- **Mini-gráficas** (sparklines) de 60 min por moneda, alimentadas en vivo.
- **Cinta de cotizaciones** desplazándose en la parte superior.
- Todo se **persiste localmente** (watchlist, alertas, ajustes).

## Requisitos

- [Node.js](https://nodejs.org) 18+ (probado con Node 24).
- Conexión a internet (los datos vienen de Binance).

## Cómo correrla

**Opción portable (recomendada, sin instalar nada):** doble clic en el acceso directo
**ORÁCULO** del escritorio, o en `dist\ORACULO-win-x64\ORACULO.exe`. Es autocontenido
(trae su propio runtime de Electron) — puedes copiar esa carpeta a otra PC o a una USB y
corre igual, sin Node ni npm.

**Opción `run.bat`:** doble clic en `run.bat`. Reutiliza un Electron ya instalado en el
sistema (depende de que exista; menos robusto que el portable).

**Opción estándar:**

```powershell
cd C:\Users\darth\oraculo-crypto
npm install      # solo la primera vez (descarga Electron)
npm start
```

Para abrir con DevTools:

```powershell
npm run dev
```

> Si `npm install` truena con `Exit handler never called!`, suele ser el antivirus (ESET)
> bloqueando la descarga del binario. Solución: usa `run.bat`, o pausa la protección en
> tiempo real un momento y reintenta `npm install`.

## Notas

- El oráculo **solo sugiere**; no ejecuta operaciones ni mueve dinero. Las decisiones son tuyas.
- Si Binance estuviera bloqueado en tu red, la app alterna automáticamente entre
  `data-api.binance.vision` y `api.binance.com`.

## Estructura

```
oraculo-crypto/
├── main.js              # proceso principal de Electron (ventana + notificaciones)
├── preload.js           # puente seguro (contextBridge)
└── renderer/
    ├── index.html       # estructura de la UI
    ├── styles.css        # estética cyberpunk holográfica
    └── app.js           # WebSocket, sparklines, motor de alertas, persistencia
```

---
Hecho para sacarnos de pobres. 🚀 — *que el plan MAX caiga solo.*
