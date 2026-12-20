// ── CORRIENTES.JS — corrientes oceánicas en vivo para NùN/trayectoria ──
// Fuente: Open-Meteo Marine API (gratuita, sin key, uso no comercial)
//         modelo Météo-France SMOC (Copernicus Marine), 0.08°, se actualiza cada 24 h
//         atribución obligatoria: Open-Meteo + Météo-France / Copernicus Marine
// Zona: Pacífico Sudoriental — sistema de la Corriente de Humboldt, frente a Arica
//
// Uso: corrientes.init(canvas, ctx, proyFn) al inicio
//      corrientes.draw() dentro de frame() — después de vientos.draw(),
//      antes de las demás capas
//
// Estética: estelas tipo cometa, luminosas, que avanzan siguiendo el campo real.
// El CAMPO es dato (velocidad y dirección medidas/modeladas).
// La VELOCIDAD de animación es una exageración visual: el agua real se mueve
// del orden de 0.1–1 m/s; aquí se acelera para que el ojo la perciba.
// Donde no hay dato (tierra, celda vacía) no se dibuja nada: no se interpola
// sobre la costa ni se inventa corriente.

const corrientes = (() => {

  // ── CONFIG ────────────────────────────────────────────────────────
  const GRID_COLS   = 26
  const GRID_ROWS   = 24
  const N_PARTICLES = 1100
  const TRAIL_LEN   = 14            // puntos de estela por partícula
  const SPEED_SCALE = 0.004         // exageración visual (ver nota arriba)
  const MAX_AGE     = 520           // frames antes de renacer
  const RESPAWN_R   = 0.0004        // probabilidad de renacer por frame
  const COLOR       = [90, 255, 210] // verde-cian fluorescente
  const REFRESCO_MS = 60 * 60 * 1000 // SMOC cambia cada 24 h; basta 1 h

  // zona: Pacífico Sudoriental (Humboldt), Arica ≈ -18.48, -70.32
  const LAT_MIN = -55, LAT_MAX = 5
  const LON_MIN = -120, LON_MAX = -68

  const D_LAT = (LAT_MAX - LAT_MIN) / (GRID_ROWS - 1)
  const D_LON = (LON_MAX - LON_MIN) / (GRID_COLS - 1)

  const LATS = Array.from({ length: GRID_ROWS }, (_, i) => +(LAT_MIN + D_LAT * i).toFixed(3))
  const LONS = Array.from({ length: GRID_COLS }, (_, i) => +(LON_MIN + D_LON * i).toFixed(3))

  // ── ESTADO ───────────────────────────────────────────────────────
  let _cvs   = null
  let _ctx   = null
  let _proy  = null
  let _ready = false
  let _on    = true

  // null = sin dato (tierra o celda vacía)
  const campo = Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, () => null))
  let celdasValidas = []   // [[ri, ci], ...] para sembrar solo sobre el mar

  let particulas = []

  // ── FETCH CORRIENTES ──────────────────────────────────────────────
  async function fetchGrilla() {
    const puntos = []
    LATS.forEach((lat, ri) => LONS.forEach((lon, ci) => puntos.push({ lat, lon, ri, ci })))

    const LOTE = 50
    let recibidos = 0

    for (let i = 0; i < puntos.length; i += LOTE) {
      const lote   = puntos.slice(i, i + LOTE)
      const latStr = lote.map(p => p.lat).join(',')
      const lonStr = lote.map(p => p.lon).join(',')
      // cell_selection=nearest: no desplazar puntos de tierra a la celda de mar más cercana
      const url = `https://marine-api.open-meteo.com/v1/marine?latitude=${latStr}&longitude=${lonStr}` +
        `&hourly=ocean_current_velocity,ocean_current_direction` +
        `&cell_selection=nearest&forecast_days=1&timezone=UTC`
      try {
        const res = await fetch(url)
        if (!res.ok) continue
        const data  = await res.json()
        const items = Array.isArray(data) ? data : [data]
        items.forEach((item, k) => {
          const p = lote[k]
          const h = item?.hourly
          if (!p || !h) return
          // si la API devolvió una celda lejana al punto pedido, no es este punto: descartar
          if (typeof item.latitude === 'number' && typeof item.longitude === 'number' &&
              (Math.abs(item.latitude - p.lat) > D_LAT / 2 || Math.abs(item.longitude - p.lon) > D_LON / 2)) return
          const n    = h.ocean_current_velocity?.length || 0
          if (!n) return
          const hIdx = Math.min(new Date().getUTCHours(), n - 1)
          const kmh  = h.ocean_current_velocity[hIdx]
          const dir  = h.ocean_current_direction?.[hIdx]
          if (kmh === null || kmh === undefined || dir === null || dir === undefined) return
          // convención oceanográfica: dir = hacia DÓNDE va el agua (0° norte, 90° este)
          const spd = kmh / 3.6               // km/h → m/s
          const rad = dir * Math.PI / 180
          campo[p.ri][p.ci] = { u: spd * Math.sin(rad), v: spd * Math.cos(rad), spd }
          recibidos++
        })
      } catch (e) {}
    }

    celdasValidas = []
    campo.forEach((fila, ri) => fila.forEach((c, ci) => { if (c) celdasValidas.push([ri, ci]) }))

    const el = document.getElementById('es-corrientes')
    if (!celdasValidas.length) {
      if (el) el.textContent = 'sin datos'
      setTimeout(fetchGrilla, REFRESCO_MS)
      return
    }

    if (!_ready) sembrarParticulas()
    _ready = true
    if (el) el.textContent = 'en vivo · smoc'
    setTimeout(fetchGrilla, REFRESCO_MS)
  }

  // ── INTERPOLACIÓN BILINEAL (solo si las 4 esquinas tienen dato) ───
  function interpolar(lat, lon) {
    const latN = (lat - LAT_MIN) / D_LAT
    const lonN = (lon - LON_MIN) / D_LON
    const r0 = Math.floor(latN), c0 = Math.floor(lonN)
    if (r0 < 0 || c0 < 0 || r0 > GRID_ROWS - 2 || c0 > GRID_COLS - 2) return null
    const a = campo[r0][c0], b = campo[r0][c0 + 1]
    const c = campo[r0 + 1][c0], d = campo[r0 + 1][c0 + 1]
    if (!a || !b || !c || !d) return null
    const fr = latN - r0, fc = lonN - c0
    const bl = k => a[k] * (1-fr)*(1-fc) + b[k] * (1-fr)*fc + c[k] * fr*(1-fc) + d[k] * fr*fc
    return { u: bl('u'), v: bl('v'), spd: bl('spd') }
  }

  // ── PARTÍCULAS ────────────────────────────────────────────────────
  function semilla() {
    // nacer en una celda con dato, con desplazamiento aleatorio dentro de ella
    const [ri, ci] = celdasValidas[Math.floor(Math.random() * celdasValidas.length)]
    const lat = LAT_MIN + (ri + Math.random()) * D_LAT
    const lon = LON_MIN + (ci + Math.random()) * D_LON
    return {
      lat, lon,
      trail: [],
      age:   Math.floor(Math.random() * MAX_AGE),
      alpha: 0.25 + Math.random() * 0.45
    }
  }

  function sembrarParticulas() {
    particulas = Array.from({ length: N_PARTICLES }, semilla)
  }

  function renacer(p) { Object.assign(p, semilla()) }

  // ── DRAW ──────────────────────────────────────────────────────────
  function draw() {
    if (!_ready || !_on || !_cvs) return

    const dpr = window.devicePixelRatio || 1
    const [cr, cg, cb] = COLOR

    _ctx.save()
    _ctx.globalCompositeOperation = 'lighter'   // las estelas suman luz al cruzarse
    _ctx.lineCap  = 'round'
    _ctx.lineJoin = 'round'

    particulas.forEach(p => {
      p.age++
      if (p.age > MAX_AGE || Math.random() < RESPAWN_R) { renacer(p); return }

      const f = interpolar(p.lat, p.lon)
      if (!f) { renacer(p); return }      // tocó costa o celda sin dato

      const cosLat = Math.cos(p.lat * Math.PI / 180)
      p.lat += f.v * SPEED_SCALE / (Math.PI / 180)
      p.lon += f.u * SPEED_SCALE / (Math.PI / 180 * (cosLat || 0.01))

      p.trail.push(_proy(p.lat, p.lon))
      if (p.trail.length > TRAIL_LEN) p.trail.shift()
      if (p.trail.length < 3) return

      // brillo según rapidez: el núcleo de Humboldt (~0.1–0.5 m/s) queda tenue,
      // los chorros más rápidos encienden
      const tSpd  = Math.min(1, f.spd / 0.6)
      // fundido de entrada/salida en la vida de la partícula
      const vida  = Math.min(1, p.age / 40, (MAX_AGE - p.age) / 40)
      const alpha = p.alpha * (0.25 + tSpd * 0.75) * Math.max(0, vida)
      if (alpha < 0.01) return

      // halo: toda la estela, ancha y tenue
      _ctx.beginPath()
      _ctx.moveTo(p.trail[0][0], p.trail[0][1])
      for (let i = 1; i < p.trail.length; i++) _ctx.lineTo(p.trail[i][0], p.trail[i][1])
      _ctx.strokeStyle = `rgba(${cr},${cg},${cb},${(alpha * 0.10).toFixed(3)})`
      _ctx.lineWidth   = 2.4 * dpr
      _ctx.stroke()

      // núcleo: la mitad delantera de la estela, fina y brillante (la cabeza del cometa)
      const mitad = Math.floor(p.trail.length / 2)
      _ctx.beginPath()
      _ctx.moveTo(p.trail[mitad][0], p.trail[mitad][1])
      for (let i = mitad + 1; i < p.trail.length; i++) _ctx.lineTo(p.trail[i][0], p.trail[i][1])
      _ctx.strokeStyle = `rgba(${cr},${cg},${cb},${(alpha * 0.55).toFixed(3)})`
      _ctx.lineWidth   = 0.6 * dpr
      _ctx.stroke()
    })

    _ctx.restore()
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
    if (_on) particulas.forEach(p => { p.trail = [] })  // evitar trazo fantasma al volver
    return _on
  }

  function isOn()    { return _on }
  function isReady() { return _ready }

  return { init, draw, toggle, isOn, isReady }
})()
