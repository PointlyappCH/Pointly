import { supabase } from './supabase'

// Calculs de temps partagés par tous les écrans.
// Les heures officielles (net_hours) sont calculées par la base ; ces fonctions ne servent
// qu'à l'affichage en direct (compteur qui tourne pendant le service).

export const MAX_MS = 24 * 60 * 60 * 1000

// Pause totale : pauses terminées (pause_minutes) + pause en cours éventuelle
export function pauseMsOf(log, now = Date.now()) {
  if (!log) return 0
  const closed = Number(log.pause_minutes || 0) * 60000
  const running = isPausedLog(log) ? Math.max(0, now - new Date(log.pause_start).getTime()) : 0
  return closed + running
}

export function isPausedLog(log) {
  return !!(log && log.punched_in && !log.punched_out && log.pause_start && !log.pause_end)
}

// Temps travaillé : (fin − début, plafonné à 24 h) − pauses
export function workedMsOf(log, now = Date.now()) {
  if (!log?.punched_in) return 0
  const start = new Date(log.punched_in).getTime()
  const end = log.punched_out ? new Date(log.punched_out).getTime() : now
  return Math.max(0, Math.min(end, start + MAX_MS) - start - pauseMsOf(log, now))
}

// Le service à afficher sur l'accueil : celui encore ouvert (même commencé la veille,
// ex. nuit de damage), sinon celui du jour.
export async function loadCurrentLog(userId, today) {
  const { data: open } = await supabase.from('time_logs').select('*')
    .eq('user_id', userId).not('punched_in', 'is', null).is('punched_out', null)
    .order('punched_in', { ascending: false }).limit(1).maybeSingle()
  if (open) return open
  const { data: todayLog } = await supabase.from('time_logs').select('*')
    .eq('user_id', userId).eq('log_date', today).maybeSingle()
  return todayLog || null
}

// Messages clairs pour les refus du serveur
export function punchErrorMessage(err) {
  const m = err?.message || ''
  if (m.includes('BAD_CODE'))   return 'Code incorrect'
  if (m.includes('ALREADY_IN')) return 'Tu es déjà pointé'
  if (m.includes('OPEN_24H'))   return 'Un dépointage a été oublié : corrige-le d\'abord'
  if (m.includes('NO_ACCESS'))  return "Ce compte ne peut pas pointer"
  if (m.includes('NOT_IN'))     return "Aucun service en cours"
  if (!navigator.onLine)        return '📡 Pas de connexion internet — réessaie une fois reconnecté'
  if (m.toLowerCase().includes('fetch') || m.toLowerCase().includes('network')) return '📡 Connexion instable — réessaie dans quelques secondes'
  return 'Erreur : ' + (m || 'réessaie dans quelques secondes')
}

// Pause minimale légale (art. 15 LTr) selon le temps de travail de la journée :
// plus de 5 h 30 → 15 min, plus de 7 h → 30 min, plus de 9 h → 1 h
export function requiredPauseMin(workedMs) {
  const h = workedMs / 3600000
  if (h > 9) return 60
  if (h > 7) return 30
  if (h > 5.5) return 15
  return 0
}
