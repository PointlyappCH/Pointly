import { endOfMonth, eachDayOfInterval } from 'date-fns'

// Périodes (mois, cycles de paie) et intervalles de jours
export const MONTHS = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre']

export function getCyclePeriod(cycle, monthIdx, year) {
  const day = parseInt((cycle||'1-1').split('-')[0]) || 1
  if (day === 1) {
    const start = new Date(year, monthIdx, 1)
    const end   = endOfMonth(start)
    return { start, end, label: MONTHS[monthIdx]+' '+year }
  }
  const start = new Date(year, monthIdx-1, day)
  const end   = new Date(year, monthIdx, day-1)
  return { start, end, label: `${String(day).padStart(2,'0')}/${String(monthIdx).padStart(2,'0')} → ${String(day-1).padStart(2,'0')}/${String(monthIdx+1).padStart(2,'0')} ${year}` }
}

export function safeDaysInterval(start, end) {
  try {
    if (!(start instanceof Date) || isNaN(start.getTime())) return []
    if (!(end instanceof Date) || isNaN(end.getTime())) return []
    if (start > end) return []
    return eachDayOfInterval({ start, end }) || []
  } catch {
    return []
  }
}
