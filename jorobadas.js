// ── JOROBADAS.JS — ballenas jorobadas del Stock G para NùN/trayectoria ──
// Datos: data/jorobadas-stock-g.json (estático, generado desde GBIF; ver "meta" dentro del archivo)
//   1. TRAYECTORIAS — RAATD (SCAR), seis jorobadas marcadas con transmisor satelital
//      en la Península Antártica en 2013, CC BY 4.0, doi:10.4225/15/5afcb927e8162
//   2. AVISTAMIENTOS — Happywhale (fotoidentificación), solo registros CC0 / CC BY 4.0,
//      solo coordenadas con incertidumbre declarada ≤ 5 km
//      doi:10.82144/4135f1a5 (Pacífico Sur)
//
// NùN no modela ni interpola rutas: la línea une solo posiciones consecutivas de un
// mismo animal tal como vienen de la fuente. Las posiciones de RAATD llegan regularizadas
// cada 2 h por los autores originales; donde la fuente rellenó en línea recta (transmisor
// sin señal) la ruta se dibuja punteada y el cometa se apaga. Los avistamientos son puntos sueltos.
//
// Uso: jorobadas.init(canvas, ctx, proyFn)
//      jorobadas.draw(t)              dentro de frame(), con el reloj global t (s)
//      jorobadas.buscar(px, py, R)    → objeto para el panel de info, o null
//      jorobadas.toggle()

const jorobadas = (() => {

  // ── CONFIG ────────────────────────────────────────────────────────
  const URL_DATOS   = 'data/jorobadas-stock-g.json'
  const COLOR       = [255, 120, 220]   // magenta fluorescente (decisión estética, editable)
  const CICLO_S     = 90                // segundos de pantalla que dura un recorrido completo
  const ESTELA      = 36                // posiciones en la cola del cometa
  const ALPHA_RUTA  = 0.06              // ruta completa, casi invisible
  const ALPHA_AVIST = 0.22

  // ── ESTADO ───────────────────────────────────────────────────────
  let _cvs = null, _ctx = null, _proy = null
  let _ready = false, _on = true
  let tracks = []          // [{ id, inicio, fin, lat:[], lon:[], hrs:[], relleno:[], h0, offset }]
                           // relleno[i] = true → posición de relleno lineal de la fuente (sin señal)
  let avist  = []          // [{ lat, lon, anio, n }]
  let meta   = null

  // ── CARGA ─────────────────────────────────────────────────────────
  async function cargar() {
    const el = document.getElementById('es-jorobadas')
    try {
      const res = await fetch(URL_DATOS)
      if (!res.ok) throw new Error(res.status)
      const d = await res.json()
      meta = d.meta || null
      tracks = (d.tracks || []).map((tr, i) => ({
        id: tr.id, inicio: tr.inicio, fin: tr.fin,
        lat: tr.pts.map(p => p[0]), lon: tr.pts.map(p => p[1]), hrs: tr.pts.map(p => p[2]),
        relleno: tr.pts.map(p => p[3] === 1), h0: tr.h0 || 0,
        offset: i / Math.max(1, d.tracks.length)
      })).filter(tr => tr.lat.length > 1)
      avist = (d.avistamientos || []).map(a => ({ lat: a[0], lon: a[1], anio: a[2], n: a[3] || 1 }))
      _ready = true
      const nReg = avist.reduce((s, a) => s + a.n, 0)
      if (el) el.textContent = `${tracks.length} rastreadas · ${nReg} avistamientos`
    } catch (e) {
      if (el) el.textContent = 'sin datos'
    }
  }

  // posición de la cabeza en el instante t, proporcional al TIEMPO real del track
  function cabeza(tr, t) {
    const p   = ((t / CICLO_S) + tr.offset) % 1
    const h   = tr.hrs[0] + p * (tr.hrs[tr.hrs.length - 1] - tr.hrs[0])
    let i = 0
    while (i < tr.hrs.length - 2 && tr.hrs[i + 1] < h) i++
    const span = tr.hrs[i + 1] - tr.hrs[i] || 1
    const f = Math.min(1, Math.max(0, (h - tr.hrs[i]) / span))
    return { i, f,
      lat: tr.lat[i] + (tr.lat[i + 1] - tr.lat[i]) * f,
      lon: tr.lon[i] + (tr.lon[i + 1] - tr.lon[i]) * f }
  }

  // ── DRAW ──────────────────────────────────────────────────────────
  function draw(t) {
    if (!_ready || !_on || !_cvs) return
    const dpr = window.devicePixelRatio || 1
    const [cr, cg, cb] = COLOR

    _ctx.save()
    _ctx.lineCap = 'round'; _ctx.lineJoin = 'round'

    // avistamientos: polvo tenue
    _ctx.fillStyle = `rgba(${cr},${cg},${cb},${ALPHA_AVIST})`
    avist.forEach(a => {
      const [x, y] = _proy(a.lat, a.lon)
      _ctx.fillRect(x - 0.6 * dpr, y - 0.6 * dpr, 1.2 * dpr, 1.2 * dpr)
    })

    _ctx.globalCompositeOperation = 'lighter'

    tracks.forEach(tr => {
      // ruta completa: continua donde hay señal, punteada donde la fuente rellenó en línea recta
      ;[false, true].forEach(esRelleno => {
        _ctx.beginPath()
        _ctx.setLineDash(esRelleno ? [2 * dpr, 4 * dpr] : [])
        for (let i = 1; i < tr.lat.length; i++) {
          if ((tr.relleno[i] && tr.relleno[i - 1]) !== esRelleno) continue
          const [x0, y0] = _proy(tr.lat[i - 1], tr.lon[i - 1])
          const [x1, y1] = _proy(tr.lat[i], tr.lon[i])
          if (Math.abs(x1 - x0) > _cvs.width * 0.3) continue
          _ctx.moveTo(x0, y0); _ctx.lineTo(x1, y1)
        }
        _ctx.strokeStyle = `rgba(${cr},${cg},${cb},${esRelleno ? ALPHA_RUTA * 1.5 : ALPHA_RUTA})`
        _ctx.lineWidth = 0.5 * dpr
        _ctx.stroke()
      })
      _ctx.setLineDash([])

      // cometa: cola sobre las posiciones reales previas + cabeza interpolada entre dos fixes
      const c   = cabeza(tr, t)
      const sinSenal = tr.relleno[c.i] && tr.relleno[c.i + 1]
      const ini = Math.max(0, c.i - ESTELA)
      const cola = []
      for (let i = ini; i <= c.i; i++) cola.push(_proy(tr.lat[i], tr.lon[i]))
      cola.push(_proy(c.lat, c.lon))
      if (cola.length > 1) {
        const capas = [[2.8, 0.10], [0.9, 0.6]]   // [ancho, alpha]: halo y núcleo
        capas.forEach(([w, a], k) => {
          const desde = k === 0 ? 0 : Math.floor(cola.length / 2)
          _ctx.beginPath(); _ctx.moveTo(cola[desde][0], cola[desde][1])
          for (let i = desde + 1; i < cola.length; i++) {
            if (Math.abs(cola[i][0] - cola[i - 1][0]) > _cvs.width * 0.3) _ctx.moveTo(cola[i][0], cola[i][1])
            else _ctx.lineTo(cola[i][0], cola[i][1])
          }
          _ctx.strokeStyle = `rgba(${cr},${cg},${cb},${sinSenal ? a * 0.3 : a})`
          _ctx.lineWidth = w * dpr
          _ctx.stroke()
        })
      }
      const [hx, hy] = _proy(c.lat, c.lon)
      _ctx.beginPath(); _ctx.arc(hx, hy, 1.8 * dpr, 0, Math.PI * 2)
      _ctx.fillStyle = `rgba(${cr},${cg},${cb},${sinSenal ? 0.35 : 0.95})`; _ctx.fill()
      tr._hx = hx; tr._hy = hy; tr._c = c
    })

    _ctx.restore()
  }

  // ── BÚSQUEDA (hover / click) ─────────────────────────────────────
  function buscar(px, py, R) {
    if (!_ready || !_on) return null
    for (const tr of tracks) {
      if (tr._hx !== undefined && Math.hypot(px - tr._hx, py - tr._hy) < R * 1.8) {
        const i = tr._c.i
        const fecha = new Date((tr.h0 + tr.hrs[i]) * 3600 * 1000).toISOString().slice(0, 10)
        return { _jorobada: 'track', id: tr.id, inicio: tr.inicio, fin: tr.fin, fecha,
                 puntos: tr.lat.length, lat: tr._c.lat, lon: tr._c.lon,
                 sinSenal: !!(tr.relleno[i] && tr.relleno[i + 1]) }
      }
    }
    for (const a of avist) {
      const [x, y] = _proy(a.lat, a.lon)
      if (Math.hypot(px - x, py - y) < R * 0.6) return { _jorobada: 'avist', ...a }
    }
    return null
  }

  // ── API PÚBLICA ───────────────────────────────────────────────────
  function init(canvas, context, proyFn) { _cvs = canvas; _ctx = context; _proy = proyFn; cargar() }
  function toggle() { _on = !_on; return _on }
  function isOn() { return _on }
  function getMeta() { return meta }

  return { init, draw, buscar, toggle, isOn, getMeta }
})()
