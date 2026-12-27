// Consommation moyenne par véhicule / machine.
//
// Méthode « plein à plein » : les litres d'un plein remplacent ce qui a été consommé depuis le plein
// précédent. On divise donc les litres de chaque plein par les heures (ou km) parcourus entre ce plein
// et le précédent relevé du même véhicule. Le tout premier relevé de la période s'appuie sur le dernier
// plein d'avant la période (priorLogs), sinon ses litres ne sont pas comptés.
// Hypothèse : chaque plein remplit le réservoir.

const byTime = (a, b) => new Date(a.filled_at) - new Date(b.filled_at)

// field : 'hours_value' ou 'km_value'
function usage(periodFills, priorFills, field) {
  const prior = priorFills.filter(f => f[field] != null).sort(byTime).slice(-1)       // dernier relevé avant la période
  const seq = [...prior, ...periodFills.filter(f => f[field] != null).sort(byTime)]
  let liters = 0, amount = 0
  for (let i = 1; i < seq.length; i++) {
    const d = Number(seq[i][field]) - Number(seq[i - 1][field])
    if (d > 0 && Number(seq[i].liters) > 0) { liters += Number(seq[i].liters); amount += d }
  }
  return { liters, amount }
}

export function computeAverages(periodLogs, priorLogs = []) {
  const clean = l => l.kind !== 'tank' && (l.vehicle_name || '').trim()
  const group = (arr) => {
    const m = {}
    arr.filter(clean).forEach(l => { (m[l.vehicle_name.trim()] ||= []).push(l) })
    return m
  }
  const now = group(periodLogs), before = group(priorLogs)
  return Object.keys(now).map(name => {
    const fills = now[name], prior = before[name] || []
    const h = usage(fills, prior, 'hours_value')
    const k = usage(fills, prior, 'km_value')
    return {
      name, fills: fills.length,
      liters: fills.reduce((a, l) => a + (Number(l.liters) || 0), 0),
      hours: h.amount, hoursLiters: h.liters, perHour: h.amount > 0 ? h.liters / h.amount : null,
      km: k.amount, kmLiters: k.liters, per100: k.amount > 0 ? (k.liters / k.amount) * 100 : null,
    }
  }).sort((a, b) => b.liters - a.liters)
}
