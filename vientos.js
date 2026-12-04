// ── VIENTOS.JS — capa de vientos en vivo para NùN/trayectoria ────
// Fuente: Open-Meteo API (gratuita, sin key)
// Se integra al canvas principal de trayectoria.html
// Uso: vientos.init(canvas, ctx, proyFn) al inicio
//      vientos.draw() dentro de frame() — DESPUÉS del clearRect y del fondo,
//      ANTES de las demás capas

const vientos = (() => {

  // ── CONFIG ────────────────────────────────────────────────────────
  const GRID_COLS   = 24
  const GRID_ROWS   = 16
  const N_PARTICLES = 1800
  const SPEED_SCALE = 0.00012      // muy lento — deriva suave
  const MAX_AGE     = 420          // frames antes de respawn
  const RESPAWN_R   = 0.0002       // probabilidad de respawn por frame

  // zona: Pacífico Sur centrado
  const LAT_MIN = -65, LAT_MAX = 25
  const LON_MIN = -155, LON_MAX = 25

  const LATS = Array.from({ length: GRID_ROWS }, (_, i) =>
    +(LAT_MIN + (LAT_MAX - LAT_MIN) * i / (GRID_ROWS - 1)).toFixed(2))
  const LONS = Array.from({ length: GRID_COLS }, (_, i) =>
    +(LON_MIN + (LON_MAX - LON_MIN) * i / (GRID_COLS - 1)).toFixed(2))

  // ── ESTADO ───────────────────────────────────────────────────────
  let _cvs   = null
  let _ctx   = null
  let _proy  = null
  let _ready = false
  let _on    = true

  const campo = Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, () => ({ u: 0, v: 0, spd: 0 })))

  let particulas = []

  // ── FETCH VIENTO ──────────────────────────────────────────────────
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
        const items = Array.isArray(data) ? data : [data]
        items.forEach((item, i) => {
          const p = lote[i]
          const h = item.hourly
          if (!h) return
          // la serie horaria viene en UTC (timezone=UTC): indexar con hora UTC
          const hIdx = Math.min(new Date().getUTCHours(), (h.wind_speed_10m?.length || 1) - 1)
          const spd  = h.wind_speed_10m?.[hIdx]    ?? 0
          const dir  = h.wind_direction_10m?.[hIdx] ?? 0
          // convención meteorológica: dir = de dónde VIENE el viento
          // u (este) = -spd·sin(dir), v (norte) = -spd·cos(dir)
          const rad  = dir * Math.PI / 180
          const u    = -spd * Math.sin(rad)
          const v    = -spd * Math.cos(rad)
          const ri   = LATS.reduce((b, la, ii) => Math.abs(la - p.lat) < Math.abs(LATS[b] - p.lat) ? ii : b, 0)
          const ci   = LONS.reduce((b, lo, ii) => Math.abs(lo - p.lon) < Math.abs(LONS[b] - p.lon) ? ii : b, 0)
          campo[ri][ci] = { u, v, spd }
        })
      } catch (e) {}
    }

    _ready = true
    sembrarParticulas()
    const el = document.getElementById('es-vientos')
    if (el) el.textContent = 'en vivo'
    setTimeout(fetchGrilla, 15 * 60 * 1000)
  }

  // ── INTERPOLACIÓN BILINEAL ────────────────────────────────────────
  function interpolar(lat, lon) {
    const latN = (lat - LAT_MIN) / (LAT_MAX - LAT_MIN) * (GRID_ROWS - 1)
    const lonN = (lon - LON_MIN) / (LON_MAX - LON_MIN) * (GRID_COLS - 1)
    const r0 = Math.max(0, Math.min(GRID_ROWS - 2, Math.floor(latN)))
    const c0 = Math.max(0, Math.min(GRID_COLS - 2, Math.floor(lonN)))
    const r1 = r0 + 1, c1 = c0 + 1
    const fr = latN - r0, fc = lonN - c0
    const bl = k =>
      campo[r0][c0][k] * (1-fr)*(1-fc) +
      campo[r0][c1][k] * (1-fr)*fc     +
      campo[r1][c0][k] * fr*(1-fc)     +
      campo[r1][c1][k] * fr*fc
    return { u: bl('u'), v: bl('v'), spd: bl('spd') }
  }

  // ── PARTÍCULAS ────────────────────────────────────────────────────
  function semilla() {
    return {
      lat:   LAT_MIN  + Math.random() * (LAT_MAX - LAT_MIN),
      lon:   LON_MIN  + Math.random() * (LON_MAX - LON_MIN),
      age:   Math.floor(Math.random() * MAX_AGE),
      alpha: 0.06 + Math.random() * 0.18   // muy bajo — sutil
    }
  }

  function sembrarParticulas() {
    particulas = Array.from({ length: N_PARTICLES }, semilla)
  }

  // ── DRAW ──────────────────────────────────────────────────────────
  // Se llama DESPUÉS del clearRect y el fondo, ANTES de las demás capas.
  // Dibuja directamente sobre _ctx con alpha muy bajo.
  function draw() {
    if (!_ready || !_on || !_cvs) return

    const dpr = window.devicePixelRatio || 1

    particulas.forEach(p => {
      p.age++
      if (p.age > MAX_AGE || Math.random() < RESPAWN_R) {
        Object.assign(p, semilla()); return
      }

      const { u, v, spd } = interpolar(p.lat, p.lon)
      if (spd < 0.5) return

      const prevLat = p.lat, prevLon = p.lon
      const cosLat  = Math.cos(p.lat * Math.PI / 180)
      p.lat += v * SPEED_SCALE / (Math.PI / 180)
      p.lon += u * SPEED_SCALE / (Math.PI / 180 * (cosLat || 0.01))

      if (p.lat < LAT_MIN || p.lat > LAT_MAX || p.lon < LON_MIN || p.lon > LON_MAX) {
        Object.assign(p, semilla()); return
      }

      const [x0, y0] = _proy(prevLat, prevLon)
      const [x1, y1] = _proy(p.lat, p.lon)

      if (Math.abs(x1 - x0) > _cvs.width * 0.3) return

      // color: blanco azulado muy tenue, más intenso a mayor velocidad
      const t      = Math.min(1, spd / 14)
      const bright = Math.round(160 + t * 80)
      const alpha  = p.alpha * (0.3 + t * 0.5)

      _ctx.beginPath()
      _ctx.moveTo(x0, y0)
      _ctx.lineTo(x1, y1)
      _ctx.strokeStyle = `rgba(${bright},${bright + 10},${Math.min(255, bright + 40)},${alpha.toFixed(3)})`
      _ctx.lineWidth   = (0.4 + t * 0.5) * dpr
      _ctx.stroke()
    })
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
    return _on
  }

  function isOn()    { return _on }
  function isReady() { return _ready }

  return { init, draw, toggle, isOn, isReady }
})()
