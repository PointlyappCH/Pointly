import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { loadFuelTypes, fmtLiters } from '../lib/fuel'
import { format } from 'date-fns'
import { fr } from 'date-fns/locale'

/* Bilan de citerne sur la période choisie, par carburant :
     niveau au début + livraisons − pleins pris à la citerne = niveau à la fin.
   Le niveau de départ est la dernière quantité mesurée (« recalage ») ;
   chaque plein est déduit automatiquement à partir de cette date. */

async function fetchAll(buildQuery) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await buildQuery().range(from, from + 999)
    if (error) return rows
    rows.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return rows
}

export default function TankBalance({ company, start, end, canEdit, onChanged }) {
  const [types, setTypes] = useState([])
  const [logs, setLogs]   = useState([])
  const [setup, setSetup] = useState(null)   // { type, liters }
  const [msg, setMsg]     = useState('')

  const from = new Date(start); from.setHours(0, 0, 0, 0)
  const to = new Date(end); to.setHours(0, 0, 0, 0); to.setDate(to.getDate() + 1)   // fin exclusive

  async function load() {
    if (!company?.fuel_enabled || company.fuel_source_mode === 'station') return
    const [t, l] = await Promise.all([
      loadFuelTypes(company),
      fetchAll(() => supabase.from('fuel_logs').select('kind, source, liters, fuel_type_id, filled_at')
        .eq('company_id', company.id).lt('filled_at', to.toISOString()).order('filled_at')),
    ])
    setTypes(t); setLogs(l)
  }
  useEffect(() => { load() }, [company, start.getTime(), end.getTime()])

  if (!company?.fuel_enabled || company.fuel_source_mode === 'station' || types.length === 0) return null

  // Mouvement d'une saisie sur la citerne : + livraison, − plein pris à la citerne
  const delta = f => f.kind === 'tank' ? Number(f.liters || 0) : (f.source === 'tank' ? -Number(f.liters || 0) : 0)

  const rows = types.map(t => {
    const hasBase = t.start_liters != null && t.start_at
    const base = hasBase ? new Date(t.start_at).getTime() : 0
    const mine = logs.filter(f => f.fuel_type_id === t.id && new Date(f.filled_at).getTime() >= base)
    const t0 = from.getTime(), t1 = to.getTime()
    const before = mine.filter(f => new Date(f.filled_at).getTime() < t0)
    const within = mine.filter(f => { const x = new Date(f.filled_at).getTime(); return x >= t0 && x < t1 })
    const baseLevel = hasBase ? Number(t.start_liters) : 0
    const opening = baseLevel + before.reduce((a, f) => a + delta(f), 0)
    const delivered = within.filter(f => f.kind === 'tank').reduce((a, f) => a + Number(f.liters || 0), 0)
    const filled = within.filter(f => f.kind !== 'tank' && f.source === 'tank').reduce((a, f) => a + Number(f.liters || 0), 0)
    return { t, hasBase, baseAfterStart: hasBase && base > t0, opening, delivered, filled, closing: opening + delivered - filled }
  })

  async function saveBase() {
    const v = parseFloat(String(setup.liters).replace(',', '.'))
    if (isNaN(v) || v < 0) { setMsg('Indique une quantité valide'); return }
    const { error } = await supabase.from('fuel_types')
      .update({ start_liters: v, start_at: from.toISOString() }).eq('id', setup.type.id)
    if (error) { setMsg('Erreur : ' + error.message); return }
    setSetup(null); setMsg(''); load(); onChanged && onChanged()
  }

  return (
    <div className="card">
      <div className="card-title">🛢️ Bilan de la citerne — {format(from, 'd MMM', { locale: fr })} au {format(end, 'd MMM yyyy', { locale: fr })}</div>
      {rows.map(r => (
        <div key={r.t.id} style={{ marginBottom: '14px' }}>
          <div style={{ fontWeight: '800', fontSize: '14px', marginBottom: '6px' }}>{r.t.name}</div>
          {[
            ['Niveau au début', r.baseAfterStart ? '—' : fmtLiters(r.opening) + ' L', 'var(--text)'],
            ['+ Livraisons', '+ ' + fmtLiters(r.delivered) + ' L', 'var(--green)'],
            ['− Pleins (déduits)', '− ' + fmtLiters(r.filled) + ' L', 'var(--red)'],
          ].map(([l, v, c]) => (
            <div key={l} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '3px 0' }}>
              <span style={{ color: 'var(--text2)' }}>{l}</span><span style={{ fontWeight: '700', color: c }}>{v}</span>
            </div>))}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '15px', fontWeight: '800', padding: '6px 0', borderTop: '1px solid var(--border)', marginTop: '4px' }}>
            <span>Niveau à la fin</span>
            <span style={{ color: r.closing < 0 ? 'var(--red)' : 'var(--text)' }}>{r.baseAfterStart ? '—' : '≈ ' + fmtLiters(r.closing) + ' L'}</span>
          </div>
          {!r.hasBase && <div style={{ fontSize: '11px', color: 'var(--orange)' }}>Pas de quantité de départ mesurée : calcul estimé depuis la première saisie.</div>}
          {r.baseAfterStart && <div style={{ fontSize: '11px', color: 'var(--orange)' }}>La quantité de départ date d'après cette période.</div>}
          {canEdit && (
            <button className="btn btn-s btn-sm" style={{ marginTop: '6px' }}
              onClick={() => { setSetup({ type: r.t, liters: '' }); setMsg('') }}>
              <i className="ti ti-adjustments" />Définir la quantité au {format(from, 'd MMMM', { locale: fr })}
            </button>)}
        </div>))}

      {setup && (
        <div className="modal-bg" onClick={() => setSetup(null)}>
          <div className="ms" onClick={e => e.stopPropagation()}>
            <div className="mh" />
            <div style={{ fontSize: '18px', fontWeight: '800', marginBottom: '6px' }}>Quantité de la citerne {setup.type.name}</div>
            <div style={{ fontSize: '12px', color: 'var(--text2)', marginBottom: '14px' }}>
              Quantité mesurée à la jauge au <b>{format(from, 'd MMMM yyyy', { locale: fr })}</b> (début de période). Toutes les livraisons et tous les pleins
              depuis cette date sont ensuite pris en compte pour mettre le niveau à jour.
            </div>
            <div className="iw" style={{ marginBottom: '14px' }}>
              <div className="il">Litres dans la citerne</div>
              <input className="if" inputMode="decimal" autoFocus value={setup.liters} onChange={e => setSetup(s => ({ ...s, liters: e.target.value }))} placeholder="ex : 3 200" style={{ fontSize: '20px', fontWeight: '800' }} />
            </div>
            {msg && <div style={{ color: 'var(--red)', fontSize: '13px', marginBottom: '10px' }}>{msg}</div>}
            <button className="btn btn-p" onClick={saveBase}><i className="ti ti-check" />Enregistrer</button>
            <button className="btn btn-s" style={{ marginTop: '8px' }} onClick={() => setSetup(null)}>Annuler</button>
          </div>
        </div>)}
    </div>
  )
}
