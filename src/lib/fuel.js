import { supabase } from './supabase'

// Niveaux estimés de chaque citerne (un carburant = une citerne) :
//   dernier niveau lu à la jauge (réglages)
// + litres livrés depuis ce relevé
// − litres pris à la citerne par les véhicules depuis ce relevé
// Retourne { [fuel_type_id]: litres } ; un carburant sans relevé de jauge n'y figure pas.
export async function getTankLevels(company, types) {
  if (!company?.fuel_enabled || company.fuel_source_mode === 'station') return {}
  const withStart = (types || []).filter(t => t.start_liters != null && t.start_at)
  if (withStart.length === 0) return {}

  const oldest = withStart.map(t => t.start_at).sort()[0]
  const { data, error } = await supabase.from('fuel_logs')
    .select('kind, source, liters, fuel_type_id, filled_at')
    .eq('company_id', company.id)
    .gte('filled_at', oldest)
  if (error) return {}

  const levels = {}
  withStart.forEach(t => {
    let level = Number(t.start_liters)
    const since = new Date(t.start_at).getTime()
    ;(data || []).forEach(f => {
      if (f.fuel_type_id !== t.id || new Date(f.filled_at).getTime() < since) return
      if (f.kind === 'tank') level += Number(f.liters || 0)
      else if (f.source === 'tank') level -= Number(f.liters || 0)
    })
    levels[t.id] = level
  })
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
