import { supabase } from './supabase'

// Niveaux estimés de chaque citerne (un carburant = une citerne) :
//   dernier niveau lu à la jauge (réglages)
// + litres livrés depuis ce relevé
// − litres pris à la citerne par les véhicules depuis ce relevé
// Retourne { [fuel_type_id]: litres } ; un carburant sans relevé de jauge n'y figure pas.
export async function getTankDetails(company, types, includeEstimate = false) {
  if (!company?.fuel_enabled || company.fuel_source_mode === 'station') return {}
  const hasStart = t => t.start_liters != null && t.start_at
  // Sans relevé de jauge, on estime depuis le début : livraisons − pleins (marqué « estimated »)
  const withStart = (types || []).filter(t => hasStart(t) || includeEstimate)
  if (withStart.length === 0) return {}

  let q = supabase.from('fuel_logs')
    .select('kind, source, liters, fuel_type_id, filled_at')
    .eq('company_id', company.id)
  if (withStart.every(hasStart)) q = q.gte('filled_at', withStart.map(t => t.start_at).sort()[0])
  const { data, error } = await q
  if (error) return {}

  const details = {}
  withStart.forEach(t => {
    const since = hasStart(t) ? new Date(t.start_at).getTime() : 0
    let delivered = 0, consumed = 0, fills = 0
    ;(data || []).forEach(f => {
      if (f.fuel_type_id !== t.id || new Date(f.filled_at).getTime() < since) return
      if (f.kind === 'tank') delivered += Number(f.liters || 0)
      else if (f.source === 'tank') { consumed += Number(f.liters || 0); fills++ }
    })
    const start = hasStart(t) ? Number(t.start_liters) : 0
    details[t.id] = { start, startAt: t.start_at, estimated: !hasStart(t), delivered, consumed, fills, level: start + delivered - consumed }
  })
  return details
}

// Version simple : { [fuel_type_id]: litres restants }
export async function getTankLevels(company, types) {
  const d = await getTankDetails(company, types, true)
  const levels = {}
  Object.entries(d).forEach(([id, x]) => { levels[id] = x.level })
  return levels
}

export async function loadFuelTypes(company, onlyActive = true) {
  if (!company) return []
  let q = supabase.from('fuel_types').select('*').eq('company_id', company.id).order('created_at')
  if (onlyActive) q = q.eq('is_active', true)
  const { data } = await q
  return data || []
}

export function fmtLiters(n) {
  if (n === null || n === undefined) return '—'
  return Number(n).toLocaleString('fr-CH', { maximumFractionDigits: 0 })
}
