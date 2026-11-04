// Garde la base Supabase eveillee (appele chaque jour par le cron Vercel)
export default async function handler(req, res) {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) return res.status(500).json({ ok: false, error: 'Variables Supabase manquantes' })
  try {
    const r = await fetch(url + '/rest/v1/companies?select=id&limit=1', { headers: { apikey: key, Authorization: 'Bearer ' + key } })
    return res.status(200).json({ ok: r.ok, status: r.status, at: new Date().toISOString() })
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e) })
  }
}
