import { supabase } from './supabase'

// Sauvegarde complète des données de l'entreprise dans un seul fichier.
// Le plan gratuit de Supabase ne permet pas de restaurer une base : ce fichier,
// téléchargé régulièrement, garde une copie des heures (conservation légale 5 ans).

async function fetchAll(table, column, value) {
  const rows = []
  const size = 1000
  for (let from = 0; ; from += size) {
    let q = supabase.from(table).select('*').range(from, from + size - 1)
    q = Array.isArray(value) ? q.in(column, value) : q.eq(column, value)
    const { data, error } = await q
    if (error) return { rows, error: error.message }     // table absente ou non accessible
    rows.push(...(data || []))
    if (!data || data.length < size) break
  }
  return { rows }
}

export async function downloadBackup(company, onProgress) {
  const out = { app: 'Pointly', version: 1, created_at: new Date().toISOString(), company_id: company.id, tables: {}, skipped: {} }
  const byCompany = ['companies:id', 'profiles', 'time_logs', 'time_pauses', 'shift_segments', 'shifts', 'day_notes',
    'exchanges', 'shift_tasks', 'sectors', 'postes', 'fuel_types', 'vehicles', 'fuel_logs', 'chat_channels', 'chat_messages']

  for (const entry of byCompany) {
    const [table, col] = entry.split(':')
    onProgress && onProgress(table)
    const { rows, error } = await fetchAll(table, col || 'company_id', company.id)
    out.tables[table] = rows
    if (error) out.skipped[table] = error
  }
  // Tables rattachées aux personnes ou aux canaux
  const userIds = (out.tables.profiles || []).map(p => p.id)
  if (userIds.length) {
    const { rows, error } = await fetchAll('dispos', 'user_id', userIds)
    out.tables.dispos = rows; if (error) out.skipped.dispos = error
  }
  const channelIds = (out.tables.chat_channels || []).map(c => c.id)
  if (channelIds.length) {
    const { rows, error } = await fetchAll('chat_channel_members', 'channel_id', channelIds)
    out.tables.chat_channel_members = rows; if (error) out.skipped.chat_channel_members = error
  }

  const name = `Pointly-sauvegarde_${(company.name || 'entreprise').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '_')}_${new Date().toISOString().slice(0, 10)}.json`
  const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  URL.revokeObjectURL(url)
  try { localStorage.setItem('pointly-last-backup-' + company.id, out.created_at) } catch { /* rien */ }

  const counts = Object.fromEntries(Object.entries(out.tables).map(([k, v]) => [k, v.length]))
  return { name, counts }
}

export function lastBackupDate(company) {
  try { return localStorage.getItem('pointly-last-backup-' + company?.id) } catch { return null }
}
