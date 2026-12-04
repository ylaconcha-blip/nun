const https = require('https')

// Solo se aceptan los estudios que usa NùN.
// Sin esta lista, la función serviría como proxy abierto
// con las credenciales de Movebank del proyecto.
const ESTUDIOS_PERMITIDOS = new Set([
  '5161274049', // Megaptera novaeangliae · jorobada Pacífico
  '446603',     // Puffinus creatopus · pardela patas rosadas
  '5549752586', // Sula variegata · piquero peruano
  '5371230531', // Spheniscus humboldti · pingüino de Humboldt
  '2911040',    // Phoebastria irrorata · albatros de Galápagos
  '492444603',  // Chelonia mydas · tortuga verde Pacífico
  '1381110575', // Numenius tahitiensis · Kivi Kuaka
])

const CABECERAS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*'
}

const vacio = () => ({ statusCode: 200, headers: CABECERAS, body: '[]' })

exports.handler = async (event) => {
  const studyId = event.queryStringParameters?.study_id
  if (!studyId) return { statusCode: 400, body: 'study_id requerido' }
  if (!ESTUDIOS_PERMITIDOS.has(studyId)) return { statusCode: 403, body: 'estudio no permitido' }

  const auth = Buffer.from(`${process.env.MB_USER}:${process.env.MB_PASS}`).toString('base64')
  const url = `https://www.movebank.org/movebank/service/direct-read?entity_type=event&study_id=${studyId}&max_events_per_individual=30&attributes=timestamp,location_lat,location_long,individual_local_identifier`

  return new Promise((resolve) => {
    const req = https.get(url, {
      headers: { 'Authorization': `Basic ${auth}` }
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        resolve({ statusCode: 502, body: `movebank respondió ${res.statusCode}` })
        return
      }
      let data = ''
      res.on('data', chunk => data += chunk)
      res.on('end', () => {
        // parsear CSV y devolver solo coordenadas como JSON compacto
        const lineas = data.trim().split('\n')
        if (lineas.length < 2) { resolve(vacio()); return }
        const h = lineas[0].split(',').map(x => x.replace(/"/g,'').trim())
        // acepta nombres con guion bajo (API direct-read) o con guion (export CSV)
        const col  = (nombre) => { const i = h.indexOf(nombre); return i >= 0 ? i : h.indexOf(nombre.replace(/_/g, '-')) }
        const iLat = col('location_lat')
        const iLon = col('location_long')
        const iId  = col('individual_local_identifier')
        const iTs  = col('timestamp')
        if (iLat < 0 || iLon < 0) { resolve(vacio()); return }
        // agrupar por individuo
        const individuos = new Map()
        for (let i = 1; i < lineas.length; i++) {
          const c = lineas[i].split(',')
          const lat = parseFloat(c[iLat])
          const lon = parseFloat(c[iLon])
          const id  = c[iId]?.replace(/"/g,'') || 'x'
          const ts  = iTs >= 0 ? (c[iTs] || '').replace(/"/g,'') : ''
          if (isNaN(lat) || isNaN(lon)) continue
          if (!individuos.has(id)) individuos.set(id, { puntos: [], ultima: '' })
          const ind = individuos.get(id)
          ind.puntos.push([parseFloat(lat.toFixed(4)), parseFloat(lon.toFixed(4))])
          if (ts > ind.ultima) ind.ultima = ts
        }
        // convertir a array compacto: { id, puntos:[[lat,lon],...], ultima }
        const resultado = []
        individuos.forEach((ind, id) => {
          if (ind.puntos.length > 1) resultado.push({ id, puntos: ind.puntos, ultima: ind.ultima })
        })
        resolve({
          statusCode: 200,
          headers: { ...CABECERAS, 'Cache-Control': 'public, max-age=86400' },
          body: JSON.stringify(resultado)
        })
      })
    })
    req.setTimeout(20000, () => req.destroy(new Error('tiempo de espera agotado')))
    req.on('error', (e) => resolve({ statusCode: 500, body: e.message }))
  })
}
