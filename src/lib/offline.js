import { useEffect, useState, useCallback, useRef } from 'react'
import { supabase } from './supabase'

// ═══ Pointage hors réseau ═══
// Sans connexion, le pointage (arrivée, pause, départ) est gardé dans le téléphone avec
// l'heure réelle, puis envoyé automatiquement au retour du réseau. Le serveur accepte
// l'heure jusqu'à 12 h en arrière et marque ces pointages « hors ligne ».

const QUEUE_KEY = 'pointly-offline-queue'
const LOG_KEY   = 'pointly-offline-log'

function read(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback } catch { return fallback }
}
function write(key, value) {
  try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)) } catch { /* stockage indisponible */ }
}

export const getQueue    = () => read(QUEUE_KEY, [])
export const getLocalLog = () => read(LOG_KEY, null)

export function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const m = String(err?.message || err || '')
  return /failed to fetch|networkerror|network request failed|load failed|fetch/i.test(m)
}

// Applique l'action au pointage affiché, pour que l'écran suive même sans réseau
function applyLocal(kind, log, at) {
  const t = new Date(at).getTime()
  if (kind === 'in') {
    if (log && log.punched_out && !String(log.id).startsWith('local')) {
      // repointage : l'interruption compte comme une coupure
      const gap = (t - new Date(log.punched_out).getTime()) / 60000
      return { ...log, punched_out: null, pause_start: null, pause_end: null,
               pause_minutes: Number(log.pause_minutes || 0) + Math.max(0, gap), offline: true }
    }
    return { id: 'local-' + t, punched_in: at, punched_out: null, pause_start: null, pause_end: null,
             pause_minutes: 0, offline: true }
  }
  if (kind === 'pause') {
    if (log.pause_start && !log.pause_end) {
      const mins = (t - new Date(log.pause_start).getTime()) / 60000
      return { ...log, pause_end: at, pause_minutes: Number(log.pause_minutes || 0) + Math.max(0, mins), offline: true }
    }
    return { ...log, pause_start: at, pause_end: null, offline: true }
  }
  if (kind === 'out') {
    let l = { ...log }
    if (l.pause_start && !l.pause_end) {
      const mins = (t - new Date(l.pause_start).getTime()) / 60000
      l = { ...l, pause_end: at, pause_minutes: Number(l.pause_minutes || 0) + Math.max(0, mins) }
    }
    return { ...l, punched_out: at, offline: true }
  }
  return log
}

function callServer(kind, item, logId) {
  if (kind === 'in')    return supabase.rpc('punch_in',     { p_code: item.code ?? null, p_at: item.at })
  if (kind === 'pause') return supabase.rpc('toggle_pause', { p_log: logId, p_at: item.at })
  return supabase.rpc('punch_out', { p_log: logId, p_remark: item.remark ?? null, p_at: item.at })
}

let flushing = false

// Envoie la file d'attente dans l'ordre. S'arrête au premier problème de réseau.
export async function flushQueue() {
  if (flushing) return { sent: 0, errors: [] }
  flushing = true
  const errors = []
  let sent = 0
  try {
    let queue = getQueue()
    const idMap = {}
    while (queue.length) {
      const item = queue[0]
      let logId = item.logId && idMap[item.logId] ? idMap[item.logId] : item.logId
      if (item.kind !== 'in' && (!logId || String(logId).startsWith('local'))) {
        // Le service a été ouvert ailleurs : on retrouve le service ouvert côté serveur
        const { data: u } = await supabase.auth.getUser()
        const { data: open } = await supabase.from('time_logs').select('id')
          .eq('user_id', u?.user?.id).not('punched_in', 'is', null).is('punched_out', null)
          .order('punched_in', { ascending: false }).limit(1).maybeSingle()
        logId = open?.id
      }
      const { data, error } = item.kind !== 'in' && !logId
        ? { data: null, error: { message: 'NOT_IN' } }
        : await callServer(item.kind, item, logId)
      if (error && isNetworkError(error)) break           // toujours hors réseau : on réessaiera
      if (error) errors.push(error.message)              // refus du serveur : on n'insiste pas
      if (!error && item.kind === 'in' && data?.id && item.localId) idMap[item.localId] = data.id
      if (!error) sent++
      queue = queue.slice(1)
      write(QUEUE_KEY, queue)
    }
    if (!queue.length) write(LOG_KEY, null)
  } finally {
    flushing = false
  }
  return { sent, errors }
}

// Hook pour les écrans de pointage.
// act(kind, args, currentLog) : envoie au serveur, ou garde dans le téléphone si pas de réseau.
export function useOfflinePunch(onSynced, onToast) {
  const [pending, setPending] = useState(getQueue().length)
  // Références stables : l'écran se redessine chaque seconde (compteur), le hook ne doit pas repartir
  const syncedRef = useRef(onSynced), toastRef = useRef(onToast)
  syncedRef.current = onSynced; toastRef.current = onToast

  const sync = useCallback(async () => {
    if (!getQueue().length) { setPending(0); return }
    const { sent, errors } = await flushQueue()
    setPending(getQueue().length)
    if (sent && toastRef.current) toastRef.current(`📡 ${sent} pointage${sent > 1 ? 's' : ''} hors ligne envoyé${sent > 1 ? 's' : ''} ✅`)
    if (errors.length && toastRef.current) toastRef.current('Un pointage hors ligne a été refusé : ' + errors[0])
    if (sent || errors.length) syncedRef.current && syncedRef.current()
  }, [])

  useEffect(() => {
    sync()
    const on = () => sync()
    window.addEventListener('online', on)
    const iv = setInterval(sync, 30000)
    return () => { window.removeEventListener('online', on); clearInterval(iv) }
  }, [sync])

  async function act(kind, args, currentLog) {
    const at = new Date().toISOString()
    // Des pointages attendent déjà : on garde l'ordre en mettant celui-ci à la suite
    if (!getQueue().length) {
      try {
        const res = await callServer(kind, args, currentLog?.id)
        if (!res.error) return { data: res.data, offline: false }
        if (!isNetworkError(res.error)) return { error: res.error }
      } catch (e) {
        if (!isNetworkError(e)) return { error: e }
      }
    }
    // Pas de réseau : on garde le pointage avec l'heure réelle
    const local = applyLocal(kind, currentLog, at)
    const item = { kind, at, code: args.code ?? null, remark: args.remark ?? null,
                   logId: currentLog?.id ?? null, localId: kind === 'in' ? local.id : null }
    write(QUEUE_KEY, [...getQueue(), item])
    write(LOG_KEY, local)
    setPending(getQueue().length)
    return { data: local, offline: true }
  }

  return { pending, act, sync }
}
