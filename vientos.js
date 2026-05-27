// ── VIENTOS.JS — capa de vientos en vivo para NùN/trayectoria ────
// Fuente: Open-Meteo API (gratuita, sin key)
// Renderiza sobre el canvas existente (#c) con proyección proy(lat,lon)
// Uso: <script src="vientos.js"></script> + vientos.init(canvas, ctx, proyFn)
//      después llamar vientos.draw(t) dentro de frame()

const vientos = (() => {

  // ── CONFIG ────────────────────────────────────────────────────────
  const GRID_COLS   = 28          // puntos de grilla horizontal
  const GRID_ROWS   = 18          // puntos de grilla vertical
  const N_PARTICLES = 2200        // partículas totales en pantalla
  const SPEED_SCALE = 0.00028     // cuánto desplaza cada m/s por frame
  const FADE_ALPHA  = 0.018       // velocidad de desvanecimiento de estelas
  const RESPAWN_R   = 0.0004      // tasa de respawn por partícula por frame
  const MAX_AGE     = 280         // frames máximos antes de respawn forzado

  // zona geográfica — Pacífico Sur + algo de Atlántico
  const LAT_MIN = -70, LAT_MAX = 30
  const LON_MIN = -160, LON_MAX = 20

  // grilla de lat/lon a consultar (aplastada para minimizar requests)
  const LATS = Array.from({ length: GRID_ROWS }, (_, i) =>
    +(LAT_MIN + (LAT_MAX - LAT_MIN) * i / (GRID_ROWS - 1)).toFixed(2))
  const LONS = Array.from({ length: GRID_COLS }, (_, i) =>
    +(LON_MIN + (LON_MAX - LON_MIN) * i / (GRID_COLS - 1)).toFixed(2))

  // ── ESTADO ───────────────────────────────────────────────────────
  let _cvs   = null
  let _ctx   = null
  let _proy  = null          // función proy(lat,lon) → [x,y] del canvas principal
  let _ready = false
  let _on    = true

  // campo de viento: grilla[row][col] = { u, v, spd }
  // u = componente E-O (positivo hacia este), v = componente N-S (positivo hacia norte)
  const campo = Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, () => ({ u: 0, v: 0, spd: 0 })))

  // partículas: { lat, lon, age, alpha }
  let particulas = []

  // canvas de estelas (offscreen para fade acumulado)
  let cvsTail   = null
  let ctxTail   = null
  let tailReady = false

  // ── FETCH VIENTO ──────────────────────────────────────────────────
  // Open-Meteo acepta hasta ~100 coords por request en bulk
  // Dividimos en lotes de 50 puntos
  async function fetchGrilla() {
    const puntos = []
    for (const lat of LATS) for (const lon of LONS) puntos.push({ lat, lon })

    const LOTE = 50
    const lotes = []
    for (let i = 0; i < puntos.length; i += LOTE)
      lotes.push(puntos.slice(i, i + LOTE))

    for (const lote of lotes) {
      const latStr = lote.map(p => p.lat).join(',')
      const lonStr = lote.map(p => p.lon).join(',')
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${latStr}&longitude=${lonStr}` +
        `&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&forecast_days=1&timezone=UTC`

      try {
        const res  = await fetch(url)
        if (!res.ok) continue
        const data = await res.json()

        // data puede ser array (bulk) o objeto (un solo punto)
        const items = Array.isArray(data) ? data : [data]

        items.forEach((item, i) => {
          const p   = lote[i]
          const h   = item.hourly
          if (!h) return

          // usar la hora actual (índice más cercano)
          const now  = new Date()
          const hIdx = Math.min(now.getHours(), (h.wind_speed_10m?.length || 1) - 1)

          const spd = h.wind_speed_10m?.[hIdx]   ?? 0   // m/s
          const dir = h.wind_direction_10m?.[hIdx] ?? 0  // grados meteorológicos
          // convención meteorológica: dir = DE DONDE VIENE el viento
          // u positivo = hacia este, v positivo = hacia norte
          const rad = dir * Math.PI / 180
          const u   = -spd * Math.sin(rad)
          const v   =  spd * Math.cos(rad)

          // asignar a celda más cercana
          const ri = LATS.reduce((best, la, ii) =>
            Math.abs(la - p.lat) < Math.abs(LATS[best] - p.lat) ? ii : best, 0)
          const ci = LONS.reduce((best, lo, ii) =>
            Math.abs(lo - p.lon) < Math.abs(LONS[best] - p.lon) ? ii : best, 0)
          campo[ri][ci] = { u, v, spd }
        })
      } catch (e) {
        // silencioso — la capa simplemente no aparece si falla
      }
    }

    _ready = true
    sembrarParticulas()
    // actualizar estado UI
    const el = document.getElementById('es-vientos')
    if (el) el.textContent = 'en vivo'
    // refrescar cada 15 minutos
    setTimeout(fetchGrilla, 15 * 60 * 1000)
  }

  // ── INTERPOLACIÓN BILINEAL ────────────────────────────────────────
  // Dado un punto geográfico, interpola u/v del campo de grilla
  function interpolar(lat, lon) {
    const latN = (lat  - LAT_MIN) / (LAT_MAX - LAT_MIN) * (GRID_ROWS - 1)
    const lonN = (lon  - LON_MIN) / (LON_MAX - LON_MIN) * (GRID_COLS - 1)

    const r0 = Math.max(0, Math.min(GRID_ROWS - 2, Math.floor(latN)))
    const c0 = Math.max(0, Math.min(GRID_COLS - 2, Math.floor(lonN)))
    const r1 = r0 + 1, c1 = c0 + 1
    const fr = latN - r0, fc = lonN - c0

    const bilinear = (key) =>
      campo[r0][c0][key] * (1-fr) * (1-fc) +
      campo[r0][c1][key] * (1-fr) *    fc  +
      campo[r1][c0][key] *    fr  * (1-fc) +
      campo[r1][c1][key] *    fr  *    fc

    return { u: bilinear('u'), v: bilinear('v'), spd: bilinear('spd') }
  }

  // ── PARTÍCULAS ────────────────────────────────────────────────────
  function semilla() {
    // sembrar aleatoriamente dentro del bbox geográfico
    const lat = LAT_MIN + Math.random() * (LAT_MAX - LAT_MIN)
    const lon = LON_MIN + Math.random() * (LON_MAX - LON_MIN)
    return {
      lat, lon,
      age:   Math.floor(Math.random() * MAX_AGE),  // edades distribuidas
      alpha: 0.1 + Math.random() * 0.55
    }
  }

  function sembrarParticulas() {
    particulas = Array.from({ length: N_PARTICLES }, semilla)
  }

  // ── CANVAS DE ESTELAS ─────────────────────────────────────────────
  function initTail() {
    cvsTail = document.createElement('canvas')
    cvsTail.width  = _cvs.width
    cvsTail.height = _cvs.height
    ctxTail = cvsTail.getContext('2d')
    tailReady = true
  }

  function resizeTail() {
    if (!tailReady) return
    cvsTail.width  = _cvs.width
    cvsTail.height = _cvs.height
  }

  // ── COLOR POR VELOCIDAD ───────────────────────────────────────────
  // Paleta fría — azul profundo a cian a blanco
  // Velocidades típicas oceánicas: 0–18 m/s
  function colorViento(spd, alpha) {
    const t = Math.min(1, spd / 16)
    // 0 → azul oscuro, 0.5 → cian, 1 → blanco casi
    const r = Math.round(20  + t * 180)
    const g = Math.round(60  + t * 180)
    const b = Math.round(160 + t * 80)
    return `rgba(${r},${g},${b},${(alpha * (0.35 + t * 0.45)).toFixed(3)})`
  }

  // ── DRAW — llamar dentro de frame(t) ─────────────────────────────
  function draw() {
    if (!_ready || !_on || !_cvs) return

    // sincronizar tamaño del canvas de estelas
    if (!tailReady) initTail()
    if (cvsTail.width !== _cvs.width || cvsTail.height !== _cvs.height) resizeTail()

    // 1. fade del canvas de estelas
    ctxTail.fillStyle = `rgba(5,8,16,${FADE_ALPHA})`
    ctxTail.fillRect(0, 0, cvsTail.width, cvsTail.height)

    // 2. mover cada partícula y dibujar segmento en cvsTail
    particulas.forEach(p => {
      // respawn por edad o probabilidad
      p.age++
      if (p.age > MAX_AGE || Math.random() < RESPAWN_R) {
        Object.assign(p, semilla())
        return
      }

      const { u, v, spd } = interpolar(p.lat, p.lon)
      if (spd < 0.3) return  // ignorar calmas absolutas

      const prevLat = p.lat
      const prevLon = p.lon

      // mover en grados (1° lat ≈ 111 km, 1° lon ≈ 111*cos(lat) km)
      const cosLat  = Math.cos(p.lat * Math.PI / 180)
      p.lat += v * SPEED_SCALE / (Math.PI / 180)          // v en m/s → °lat
      p.lon += u * SPEED_SCALE / (Math.PI / 180 * (cosLat || 0.01))  // u en m/s → °lon

      // salir del bbox → respawn
      if (p.lat < LAT_MIN || p.lat > LAT_MAX || p.lon < LON_MIN || p.lon > LON_MAX) {
        Object.assign(p, semilla())
        return
      }

      // coordenadas de pantalla
      const [x0, y0] = _proy(prevLat, prevLon)
      const [x1, y1] = _proy(p.lat,   p.lon)

      // saltar si cruza borde de pantalla (antimeridiaro)
      if (Math.abs(x1 - x0) > _cvs.width * 0.3) return

      ctxTail.beginPath()
      ctxTail.moveTo(x0, y0)
      ctxTail.lineTo(x1, y1)
      ctxTail.strokeStyle = colorViento(spd, p.alpha)
      ctxTail.lineWidth   = (0.55 + Math.min(1, spd / 14) * 0.7) * (window.devicePixelRatio || 1)
      ctxTail.stroke()
    })

    // 3. volcar cvsTail sobre el canvas principal (bajo las demás capas)
    _ctx.drawImage(cvsTail, 0, 0)
  }

  // ── API PÚBLICA ───────────────────────────────────────────────────
  function init(canvas, context, proyFn) {
    _cvs  = canvas
    _ctx  = context
    _proy = proyFn
    fetchGrilla()
  }

  function toggle() {
    _on = !_on
    // limpiar estelas al apagar
    if (!_on && tailReady) ctxTail.clearRect(0, 0, cvsTail.width, cvsTail.height)
    return _on
  }

  function isOn()    { return _on }
  function isReady() { return _ready }

  return { init, draw, toggle, isOn, isReady }
})()
