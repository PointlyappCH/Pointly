import { format, parseISO } from 'date-fns'

// Fonctions d'affichage partagées par tous les écrans (une seule définition).

// Initiales au format TRB : 2 premières lettres du prénom + 1ère lettre du nom.
// « Jule Florey » → « JUF »
export function mkIni(name = '') {
  const p = name.trim().split(' ')
  return ((p[0] || '').substring(0, 2) + (p[1] || '').substring(0, 1)).toUpperCase()
}

// Horodatage ISO → « 08:30 » (« — » si vide)
export function fmtTime(ts) {
  if (!ts) return '—'
  return format(parseISO(ts), 'HH:mm')
}

// Heures décimales → « 7h30 » (« — » si vide)
export function fmtHours(h) {
  if (!h && h !== 0) return '—'
  const ih = Math.floor(h)
  const im = Math.round((h - ih) * 60)
  return `${ih}h${String(im).padStart(2, '0')}`
}
