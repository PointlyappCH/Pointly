import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { fmtLiters } from '../lib/fuel'
import FuelEntries from './FuelEntries'
import TankBalance from './TankBalance'

/* Centre de consommation carburant : litres par carburant et par véhicule,
   livraisons citerne, consommation moyenne, et correction des saisies
   (litres négatifs autorisés pour annuler une erreur). */

const fmt1 = n => Number(n).toLocaleString('fr-CH', { maximumFractionDigits: 1 })

export default function FuelStats({ company, profile, start, end, canEdit }) {
  const [logs, setLogs]   = useState([])
  const [err, setErr]     = useState('')

  async function load() {
    if (!company) return
    const from = new Date(start); from.setHours(0, 0, 0, 0)       // copies : ne jamais modifier les dates reçues
    const to = new Date(end);     to.setHours(0, 0, 0, 0); to.setDate(to.getDate() + 1)
    const { data, error } = await supabase.from('fuel_logs').select('*').eq('company_id', company.id)
      .gte('filled_at', from.toISOString())
      .lt('filled_at', to.toISOString())
      .order('filled_at', { ascending: false })
    setErr(error ? error.message : '')
    setLogs(data || [])
  }
  useEffect(() => { load() }, [company, start.getTime(), end.getTime()])

  /* ── Agrégats ── */
  const agg = useMemo(() => {
    const veh = logs.filter(l => l.kind !== 'tank')
    const tank = logs.filter(l => l.kind === 'tank')
    const sum = a => a.reduce((s, l) => s + (Number(l.liters) || 0), 0)

    const byType = {}
    veh.forEach(l => { const k = l.fuel_type_name || 'Non précisé'; byType[k] = (byType[k] || 0) + (Number(l.liters) || 0) })

    const byVeh = {}
    veh.forEach(l => {
      const k = l.vehicle_name || '—'
      const v = byVeh[k] || (byVeh[k] = { liters: 0, fills: 0, km: [], h: [] })
      v.liters += Number(l.liters) || 0; v.fills++
      if (l.km_value != null) v.km.push(Number(l.km_value))
      if (l.hours_value != null) v.h.push(Number(l.hours_value))
    })
    const vehicles = Object.entries(byVeh).map(([name, v]) => {
      const dKm = v.km.length > 1 ? Math.max(...v.km) - Math.min(...v.km) : null
      const dH  = v.h.length > 1 ? Math.max(...v.h) - Math.min(...v.h) : null
      return { name, liters: v.liters, fills: v.fills,
        per100: dKm > 0 ? (v.liters / dKm) * 100 : null,
        perHour: dH > 0 ? v.liters / dH : null }
    }).sort((a, b) => b.liters - a.liters)

    return {
      consumed: sum(veh), delivered: sum(tank),
      fromTank: sum(veh.filter(l => l.source === 'tank')),
      fromStation: sum(veh.filter(l => l.source !== 'tank')),
      byType: Object.entries(byType).sort((a, b) => b[1] - a[1]), vehicles,
    }
  }, [logs])

  const maxType = Math.max(1, ...agg.byType.map(x => Math.abs(x[1])))
  const maxVeh  = Math.max(1, ...agg.vehicles.map(x => Math.abs(x.liters)))
  const bar = (v, max, color) => (
    <div style={{ height: '6px', background: 'var(--border)', borderRadius: '3px' }}>
      <div style={{ height: '6px', borderRadius: '3px', background: color, width: Math.min(100, Math.abs(v) / max * 100) + '%' }} />
    </div>)

  return (
    <>
      {err && <div className="card" style={{ color: 'var(--red)', fontSize: '13px' }}>⚠️ {err}</div>}

      <div className="sg">
        <div className="sc"><div className="sv" style={{ fontFamily: 'var(--mono)' }}>{fmtLiters(agg.consumed)} L</div><div className="sl">Consommés</div></div>
        <div className="sc"><div className="sv" style={{ fontFamily: 'var(--mono)' }}>{fmtLiters(agg.delivered)} L</div><div className="sl">Livrés en citerne</div></div>
      </div>
      <div className="card" style={{ display: 'flex', justifyContent: 'space-around', textAlign: 'center' }}>
        <div><div style={{ fontWeight: '800' }}>{fmtLiters(agg.fromTank)} L</div><div style={{ fontSize: '11px', color: 'var(--text2)' }}>depuis la citerne</div></div>
        <div><div style={{ fontWeight: '800' }}>{fmtLiters(agg.fromStation)} L</div><div style={{ fontSize: '11px', color: 'var(--text2)' }}>en station</div></div>
        <div><div style={{ fontWeight: '800' }}>{logs.length}</div><div style={{ fontSize: '11px', color: 'var(--text2)' }}>saisies</div></div>
      </div>

      <TankBalance company={company} start={start} end={end} canEdit={canEdit && profile?.role === 'admin'} onChanged={load} />

      {agg.byType.length > 0 && (
        <div className="card">
          <div className="card-title">Consommation par carburant</div>
          {agg.byType.map(([n, v]) => (
            <div key={n} style={{ marginBottom: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', fontWeight: '600' }}><span>{n}</span><span>{fmtLiters(v)} L</span></div>
              {bar(v, maxType, 'var(--blue)')}
            </div>))}
        </div>)}

      {agg.vehicles.length > 0 && (
        <div className="card">
          <div className="card-title">Par véhicule / machine</div>
          {agg.vehicles.map(v => (
            <div key={v.name} style={{ marginBottom: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', fontWeight: '600' }}>
                <span>{v.name} <span style={{ color: 'var(--text2)', fontWeight: '400' }}>· {v.fills} plein{v.fills > 1 ? 's' : ''}</span></span>
                <span>{fmtLiters(v.liters)} L</span>
              </div>
              {bar(v.liters, maxVeh, 'var(--green)')}
              {(v.per100 != null || v.perHour != null) && (
                <div style={{ fontSize: '11px', color: 'var(--text2)', marginTop: '3px' }}>
                  {v.per100 != null && `≈ ${fmt1(v.per100)} L/100 km`}{v.per100 != null && v.perHour != null && ' · '}{v.perHour != null && `≈ ${fmt1(v.perHour)} L/h`}
                </div>)}
            </div>))}
          <div style={{ fontSize: '11px', color: 'var(--text3)' }}>La moyenne est estimée sur les relevés de compteur de la période.</div>
        </div>)}

      <FuelEntries company={company} profile={profile} start={start} end={end} canEdit={canEdit} title="Saisies de la période" onChanged={load} />
    </>
  )
}
