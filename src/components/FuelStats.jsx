import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { loadFuelTypes, fmtLiters } from '../lib/fuel'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

/* Centre de consommation carburant : litres par carburant et par véhicule,
   livraisons citerne, consommation moyenne, et correction des saisies
   (litres négatifs autorisés pour annuler une erreur). */

const num = v => {
  if (v === '' || v === null || v === undefined) return null
  const n = parseFloat(String(v).replace(',', '.'))
  return isNaN(n) ? NaN : n
}
const fmt1 = n => Number(n).toLocaleString('fr-CH', { maximumFractionDigits: 1 })
const toLocalInput = ts => format(ts ? parseISO(ts) : new Date(), "yyyy-MM-dd'T'HH:mm")

export default function FuelStats({ company, profile, start, end, canEdit }) {
  const [logs, setLogs]   = useState([])
  const [types, setTypes] = useState([])
  const [names, setNames] = useState({})
  const [edit, setEdit]   = useState(null)
  const [toast, setToast] = useState('')
  const [err, setErr]     = useState('')
  const [saving, setSaving] = useState(false)

  const showToast = m => { setToast(m); setTimeout(() => setToast(''), 2800) }

  async function load() {
    if (!company) return
    const from = new Date(start); from.setHours(0, 0, 0, 0)       // copies : ne jamais modifier les dates reçues
    const to = new Date(end);     to.setHours(0, 0, 0, 0); to.setDate(to.getDate() + 1)
    const [{ data, error }, t, { data: p }] = await Promise.all([
      supabase.from('fuel_logs').select('*').eq('company_id', company.id)
        .gte('filled_at', from.toISOString())
        .lt('filled_at', to.toISOString())
        .order('filled_at', { ascending: false }),
      loadFuelTypes(company, false),
      supabase.from('profiles').select('id,full_name').eq('company_id', company.id),
    ])
    setErr(error ? error.message : '')
    setLogs(data || []); setTypes(t)
    setNames(Object.fromEntries((p || []).map(x => [x.id, x.full_name])))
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

  /* ── Édition / correction ── */
  function openNew() {
    setEdit({ kind: 'vehicle', source: company?.fuel_source_mode === 'station' ? 'station' : 'tank',
      fuel_type_id: types.find(t => t.is_active)?.id || '', vehicle_name: '', liters: '', km_value: '',
      hours_value: '', pump_total: '', remark: '', filled_at: toLocalInput(null), user_id: profile.id })
  }
  function openEdit(l) {
    setEdit({ id: l.id, kind: l.kind || 'vehicle', source: l.source || 'tank', fuel_type_id: l.fuel_type_id || '',
      vehicle_name: l.vehicle_name || '', liters: l.liters ?? '', km_value: l.km_value ?? '', hours_value: l.hours_value ?? '',
      pump_total: l.pump_total ?? '', remark: l.remark || '', filled_at: toLocalInput(l.filled_at), user_id: l.user_id,
      vehicle_id: l.vehicle_id || null })
  }
  const set = k => e => setEdit(f => ({ ...f, [k]: e.target.value }))

  async function save() {
    const liters = num(edit.liters)
    if (liters === null || isNaN(liters) || liters === 0) { showToast('Indique les litres (négatif = correction)'); return }
    const t = types.find(x => x.id === edit.fuel_type_id)
    const isTank = edit.kind === 'tank'
    const km = num(edit.km_value), h = num(edit.hours_value), pump = num(edit.pump_total)
    const row = {
      kind: isTank ? 'tank' : 'vehicle', source: isTank ? 'tank' : edit.source,
      fuel_type_id: t?.id || null, fuel_type_name: t?.name || null,
      liters, remark: edit.remark.trim() || null, filled_at: new Date(edit.filled_at).toISOString(),
      vehicle_name: isTank ? 'Citerne' : (edit.vehicle_name.trim() || null),
      km_value: isTank || isNaN(km) ? null : km, hours_value: isTank || isNaN(h) ? null : h,
      pump_total: isTank || edit.source !== 'tank' || isNaN(pump) ? null : pump,
    }
    if (!isTank) { row.meter_value = row.hours_value ?? row.km_value; row.meter_unit = row.hours_value != null ? 'h' : 'km' }
    setSaving(true)
    const { error } = edit.id
      ? await supabase.from('fuel_logs').update(row).eq('id', edit.id)
      : await supabase.from('fuel_logs').insert({ ...row, company_id: company.id, user_id: edit.user_id })
    setSaving(false)
    if (error) { showToast('Erreur : ' + error.message); return }
    setEdit(null); load(); showToast('Enregistré ✅')
  }

  async function remove() {
    if (!edit?.id || !window.confirm('Supprimer cette saisie ? Les niveaux de citerne seront recalculés.')) return
    const { error } = await supabase.from('fuel_logs').delete().eq('id', edit.id)
    if (error) { showToast('Erreur : ' + error.message); return }
    setEdit(null); load(); showToast('Saisie supprimée')
  }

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

      <div className="card">
        <div className="card-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Saisies de la période</span>
          {canEdit && <button className="btn btn-s btn-sm" onClick={openNew}><i className="ti ti-plus" />Ajouter / corriger</button>}
        </div>
        {logs.length === 0 && <div style={{ fontSize: '13px', color: 'var(--text2)', textAlign: 'center', padding: '10px' }}>Aucune saisie sur cette période</div>}
        {logs.map(l => (
          <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 0', borderBottom: '1px solid var(--border)' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: '13px', fontWeight: '700' }}>
                {l.kind === 'tank' ? '🛢️ Livraison citerne' : (l.vehicle_name || 'Véhicule')}
                {l.fuel_type_name && <span style={{ color: 'var(--text2)', fontWeight: '500' }}> · {l.fuel_type_name}</span>}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text2)' }}>
                {format(parseISO(l.filled_at), 'EEE d MMM HH:mm', { locale: fr })} · {names[l.user_id] || '—'}
                {l.kind !== 'tank' && (l.source === 'tank' ? ' · citerne' : ' · station')}
              </div>
              {l.remark && <div style={{ fontSize: '11px', fontStyle: 'italic', color: 'var(--text2)' }}>{l.remark}</div>}
            </div>
            <div style={{ fontWeight: '800', color: Number(l.liters) < 0 ? 'var(--red)' : 'var(--text)' }}>{fmtLiters(l.liters)} L</div>
            {canEdit && <button className="btn btn-s btn-sm" onClick={() => openEdit(l)}><i className="ti ti-pencil" /></button>}
          </div>))}
      </div>

      {edit && (
        <div className="modal-bg" onClick={() => setEdit(null)}>
          <div className="ms" onClick={e => e.stopPropagation()} style={{ maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="mh" />
            <div style={{ fontSize: '18px', fontWeight: '800', marginBottom: '6px' }}>{edit.id ? 'Corriger la saisie' : 'Ajouter / corriger du carburant'}</div>
            <div style={{ fontSize: '12px', color: 'var(--text2)', marginBottom: '14px' }}>
              Tu t'es trompé de sens ? Corrige les litres, ou ajoute une saisie avec des litres <b>négatifs</b> (ex : −40) pour retirer une quantité.
            </div>
            <div className="iw" style={{ marginBottom: '10px' }}>
              <div className="il">Type</div>
              <select className="if" value={edit.kind} onChange={set('kind')}>
                <option value="vehicle">Plein d'un véhicule / machine</option>
                <option value="tank">Livraison dans la citerne</option>
              </select>
            </div>
            {edit.kind !== 'tank' && company?.fuel_source_mode === 'both' && (
              <div className="iw" style={{ marginBottom: '10px' }}>
                <div className="il">Provenance</div>
                <select className="if" value={edit.source} onChange={set('source')}>
                  <option value="tank">Citerne</option><option value="station">Station-service</option>
                </select>
              </div>)}
            {types.length > 0 && (
              <div className="iw" style={{ marginBottom: '10px' }}>
                <div className="il">Carburant</div>
                <select className="if" value={edit.fuel_type_id} onChange={set('fuel_type_id')}>
                  <option value="">—</option>
                  {types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>)}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
              <div className="iw"><div className="il">Litres (− = retrait)</div><input className="if" inputMode="decimal" value={edit.liters} onChange={set('liters')} placeholder="ex : -40" /></div>
              <div className="iw"><div className="il">Date et heure</div><input className="if" type="datetime-local" value={edit.filled_at} onChange={set('filled_at')} /></div>
              {edit.kind !== 'tank' && <>
                <div className="iw" style={{ gridColumn: '1 / -1' }}><div className="il">Véhicule / machine</div><input className="if" value={edit.vehicle_name} onChange={set('vehicle_name')} /></div>
                <div className="iw"><div className="il">Kilométrage</div><input className="if" inputMode="decimal" value={edit.km_value} onChange={set('km_value')} /></div>
                <div className="iw"><div className="il">Heures machine</div><input className="if" inputMode="decimal" value={edit.hours_value} onChange={set('hours_value')} /></div>
                {edit.source === 'tank' && <div className="iw"><div className="il">Index pompe</div><input className="if" inputMode="decimal" value={edit.pump_total} onChange={set('pump_total')} /></div>}
              </>}
            </div>
            <div className="iw" style={{ marginBottom: '16px' }}><div className="il">Remarque</div><textarea className="if" rows="2" value={edit.remark} onChange={set('remark')} /></div>
            <button className="btn btn-p" disabled={saving} onClick={save}><i className="ti ti-check" />Enregistrer</button>
            {edit.id && <button className="btn btn-s" style={{ marginTop: '8px', color: 'var(--red)' }} onClick={remove}><i className="ti ti-trash" />Supprimer cette saisie</button>}
            <button className="btn btn-s" style={{ marginTop: '8px' }} onClick={() => setEdit(null)}>Annuler</button>
          </div>
        </div>)}
      {toast && <div className="toast">{toast}</div>}
    </>
  )
}
