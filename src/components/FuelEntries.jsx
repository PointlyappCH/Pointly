import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { loadFuelTypes, fmtLiters } from '../lib/fuel'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import Toast from './Toast'
import { useToast } from '../hooks/useToast'

/* Centre de consommation carburant : litres par carburant et par véhicule,
   livraisons citerne, consommation moyenne, et correction des saisies
   (litres négatifs autorisés pour annuler une erreur). */

const num = v => {
  if (v === '' || v === null || v === undefined) return null
  const n = parseFloat(String(v).replace(',', '.'))
  return isNaN(n) ? NaN : n
}
const toLocalInput = ts => format(ts ? parseISO(ts) : new Date(), "yyyy-MM-dd'T'HH:mm")

export default function FuelEntries({ company, profile, start, end, canEdit, userId = null, title = 'Saisies de carburant', onChanged }) {
  const [logs, setLogs]   = useState([])
  const [types, setTypes] = useState([])
  const [names, setNames] = useState({})
  const [vehicles, setVehicles] = useState([])
  const [edit, setEdit]   = useState(null)
  const [toast, showToast] = useToast(2800)
  const [err, setErr]     = useState('')
  const [saving, setSaving] = useState(false)
  const [prev, setPrev]   = useState(null)   // dernier plein avec index pompe, avant celui qu'on corrige


  async function load() {
    if (!company) return
    const from = new Date(start); from.setHours(0, 0, 0, 0)       // copies : ne jamais modifier les dates reçues
    const to = new Date(end);     to.setHours(0, 0, 0, 0); to.setDate(to.getDate() + 1)
    let q = supabase.from('fuel_logs').select('*').eq('company_id', company.id)
        .gte('filled_at', from.toISOString())
        .lt('filled_at', to.toISOString())
        .order('filled_at', { ascending: false })
    if (userId) q = q.eq('user_id', userId)
    const [{ data, error }, t, { data: p }, { data: v }] = await Promise.all([
      q,
      loadFuelTypes(company, false),
      supabase.from('profiles').select('id,full_name').eq('company_id', company.id),
      supabase.from('vehicles').select('id,name').eq('company_id', company.id).eq('is_active', true).order('name'),
    ])
    setErr(error ? error.message : '')
    setLogs(data || []); setTypes(t); setVehicles(v || [])
    setNames(Object.fromEntries((p || []).map(x => [x.id, x.full_name])))
  }
  useEffect(() => { load() }, [company, start.getTime(), end.getTime(), userId])

  /* ── Édition / correction ── */
  function openNew() {
    setEdit({ kind: 'vehicle', source: company?.fuel_source_mode === 'station' ? 'station' : 'tank',
      fuel_type_id: types.find(t => t.is_active)?.id || '', vehicle_name: vehicles.length === 1 ? vehicles[0].name : '', liters: '', km_value: '',
      hours_value: '', pump_total: '', remark: '', filled_at: toLocalInput(userId ? start : null), user_id: userId || profile.id })
  }
  function openEdit(l) {
    setEdit({ id: l.id, kind: l.kind || 'vehicle', source: l.source || 'tank', fuel_type_id: l.fuel_type_id || '',
      vehicle_name: l.vehicle_name || '', liters: l.liters ?? '', km_value: l.km_value ?? '', hours_value: l.hours_value ?? '',
      pump_total: l.pump_total ?? '', remark: l.remark || '', filled_at: toLocalInput(l.filled_at), user_id: l.user_id,
      vehicle_id: l.vehicle_id || null })
  }
  const set = k => e => setEdit(f => ({ ...f, [k]: e.target.value }))

  // Dernier plein à la citerne avec un index de pompe (même carburant, avant la date de cette saisie)
  useEffect(() => {
    setPrev(null)
    if (!edit || edit.kind === 'tank' || edit.source !== 'tank' || !company) return
    const d = new Date(edit.filled_at)
    if (isNaN(d)) return
    let q = supabase.from('fuel_logs').select('id, liters, pump_total, vehicle_name, filled_at')
      .eq('company_id', company.id).eq('kind', 'vehicle').eq('source', 'tank')
      .not('pump_total', 'is', null).lt('filled_at', d.toISOString())
      .order('filled_at', { ascending: false }).limit(1)
    q = edit.fuel_type_id ? q.eq('fuel_type_id', edit.fuel_type_id) : q.is('fuel_type_id', null)
    if (edit.id) q = q.neq('id', edit.id)
    q.then(({ data }) => setPrev(data?.[0] || null))
  }, [edit?.id, edit?.kind, edit?.source, edit?.fuel_type_id, edit?.filled_at, company])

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
    // Relie la saisie à la machine de la liste (un nom hors liste garde son lien d'origine)
    const veh = vehicles.find(x => x.name === row.vehicle_name)
    if (isTank) row.vehicle_id = null
    else if (veh) row.vehicle_id = veh.id
    if (!isTank) { row.meter_value = row.hours_value ?? row.km_value; row.meter_unit = row.hours_value != null ? 'h' : 'km' }
    setSaving(true)
    const { error } = edit.id
      ? await supabase.from('fuel_logs').update(row).eq('id', edit.id)
      : await supabase.from('fuel_logs').insert({ ...row, company_id: company.id, user_id: edit.user_id })
    setSaving(false)
    if (error) { showToast('Erreur : ' + error.message); return }
    setEdit(null); load(); onChanged && onChanged(); showToast('Enregistré ✅')
  }

  async function remove() {
    if (!edit?.id || !window.confirm('Supprimer cette saisie ? Les niveaux de citerne seront recalculés.')) return
    const { error } = await supabase.from('fuel_logs').delete().eq('id', edit.id)
    if (error) { showToast('Erreur : ' + error.message); return }
    setEdit(null); load(); onChanged && onChanged(); showToast('Saisie supprimée')
  }

  return (
    <>
      {err && <div className="card" style={{ color: 'var(--red)', fontSize: '13px' }}>⚠️ {err}</div>}

      <div className="card">
        <div className="card-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{title}</span>
          {canEdit && <button className="btn btn-s btn-sm" onClick={openNew}><i className="ti ti-plus" />Ajouter / corriger</button>}
        </div>
        {logs.length === 0 && <div style={{ fontSize: '13px', color: 'var(--text2)', textAlign: 'center', padding: '10px' }}>Aucun plein sur cette période</div>}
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
              <div className="iw"><div className="il">Litres (− = retrait)</div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {/* Le clavier numérique n'a pas de « − » : ce bouton inverse le signe */}
                  <button type="button" className="btn btn-s" style={{ width: '46px', flexShrink: 0, fontSize: '20px', fontWeight: '800', color: String(edit.liters).trim().startsWith('-') ? 'var(--red)' : 'var(--text2)' }}
                    onClick={() => setEdit(f => { const v = String(f.liters ?? '').trim(); return { ...f, liters: v.startsWith('-') ? v.slice(1) : (v === '' ? '-' : '-' + v) } })}>−</button>
                  <input className="if" inputMode="decimal" value={edit.liters} onChange={set('liters')} placeholder="ex : 40" />
                </div></div>
              <div className="iw"><div className="il">Date et heure</div><input className="if" type="datetime-local" value={edit.filled_at} onChange={set('filled_at')} /></div>
              {edit.kind !== 'tank' && <>
                <div className="iw" style={{ gridColumn: '1 / -1' }}><div className="il">Véhicule / machine</div>{vehicles.length > 0 ? (
                  <select className="if" value={edit.vehicle_name} onChange={set('vehicle_name')}>
                    <option value="">— Sélectionne la machine —</option>
                    {/* Ancien nom tapé à la main : conservé tant qu'on ne le change pas */}
                    {edit.vehicle_name && !vehicles.some(v => v.name === edit.vehicle_name) && <option value={edit.vehicle_name}>{edit.vehicle_name}</option>}
                    {vehicles.map(v => <option key={v.id} value={v.name}>{v.name}</option>)}
                  </select>
                ) : <input className="if" value={edit.vehicle_name} onChange={set('vehicle_name')} />}</div>
                <div className="iw"><div className="il">Kilométrage</div><input className="if" inputMode="decimal" value={edit.km_value} onChange={set('km_value')} /></div>
                <div className="iw"><div className="il">Heures machine</div><input className="if" inputMode="decimal" value={edit.hours_value} onChange={set('hours_value')} /></div>
                {edit.source === 'tank' && <div className="iw"><div className="il">Index pompe</div><input className="if" inputMode="decimal" value={edit.pump_total} onChange={set('pump_total')} /></div>}
              </>}
            </div>
            {edit.kind !== 'tank' && edit.source === 'tank' && (() => {
              const nPump = num(edit.pump_total)
              const diff = (prev && nPump !== null && !isNaN(nPump)) ? nPump - Number(prev.pump_total) : null
              return (
                <div style={{ background: 'var(--surface2, rgba(127,127,127,.12))', borderRadius: 'var(--rs)', padding: '10px 12px', marginBottom: '12px', fontSize: '12px' }}>
                  {prev ? (<>
                    <div style={{ fontWeight: '700', marginBottom: '2px' }}>⛽ Dernier plein avant celui-ci</div>
                    <div style={{ color: 'var(--text2)' }}>
                      {format(parseISO(prev.filled_at), 'EEE d MMM HH:mm', { locale: fr })} · {prev.vehicle_name || 'Véhicule'} · {fmtLiters(prev.liters)} L
                    </div>
                    <div>Index pompe : <b>{fmtLiters(prev.pump_total)} L</b></div>
                    {diff !== null && (
                      <div style={{ marginTop: '6px' }}>
                        Écart avec ton index : <b style={{ color: diff < 0 ? 'var(--red)' : 'var(--text)' }}>{fmtLiters(diff)} L</b>
                        {diff > 0 && <button type="button" className="btn btn-s btn-sm" style={{ marginLeft: '8px' }}
                          onClick={() => setEdit(f => ({ ...f, liters: String(Math.round(diff * 100) / 100) }))}>Utiliser comme litres</button>}
                      </div>)}
                  </>) : <div style={{ color: 'var(--text2)' }}>Aucun plein précédent avec index de pompe pour ce carburant.</div>}
                </div>)
            })()}
            <div className="iw" style={{ marginBottom: '16px' }}><div className="il">Remarque</div><textarea className="if" rows="2" value={edit.remark} onChange={set('remark')} /></div>
            <button className="btn btn-p" disabled={saving} onClick={save}><i className="ti ti-check" />Enregistrer</button>
            {edit.id && <button className="btn btn-s" style={{ marginTop: '8px', color: 'var(--red)' }} onClick={remove}><i className="ti ti-trash" />Supprimer cette saisie</button>}
            <button className="btn btn-s" style={{ marginTop: '8px' }} onClick={() => setEdit(null)}>Annuler</button>
          </div>
        </div>)}
      <Toast text={toast} />
    </>
  )
}
