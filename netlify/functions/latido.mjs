// Latido diario: una lectura real a la base para que Supabase no pause el proyecto (plan Free).
// Corre sola una vez al día (00:00 UTC) en el deploy publicado. No escribe nada.
const SURL = 'https://uwduhddojpodzyvipbrq.supabase.co'
const SKEY = 'sb_publishable_V38s6emQE9jMQ54WhSIlJw_7WzJhGFY' // la misma clave pública de index.html

export default async () => {
  const res = await fetch(`${SURL}/rest/v1/nodos?select=id&limit=1`, {
    headers: { apikey: SKEY }
  })
  console.log('latido supabase', res.status, new Date().toISOString())
}

export const config = { schedule: '@daily' }
