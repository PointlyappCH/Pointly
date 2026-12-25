import { useState, useEffect } from 'react'
import SheetClose from '../../components/SheetClose'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { format, parseISO, addDays, subDays, isToday, startOfMonth, endOfMonth, addMonths, subMonths } from 'date-fns'
import { fr } from 'date-fns/locale'
import FuelEntries from '../../components/FuelEntries'
import { mkIni, fmtTime, fmtHours as fmtNet } from '../../lib/format'

export default function AdminCorrections() {
  const { profile, company } = useAuth()
  const [logs, setLogs]       = useState([])
  const [emps, setEmps]       = useState([])
  const [editLog, setEditLog] = useState(null)
  const [toast, setToast]     = useState('')
  const [form, setForm]       = useState({ punched_in:'', punched_out:'', pause_minutes:'', remark:'' })
  const [editPauses, setEditPauses] = useState([])   // pauses enregistrées du pointage corrigé
  const [cursor, setCursor]   = useState(new Date())
  const [mode, setMode]       = useState('day') // 'day' | 'employee'
  const [selEmpId, setSelEmpId] = useState('')
  const [empMonthCursor, setEmpMonthCursor] = useState(new Date())
  const [empLogs, setEmpLogs] = useState([])
  const [cover, setCover] = useState({})   // time_log_id → heures couvertes par un secteur
  const [segModal, setSegModal] = useState(null) // { log, segments }
  const [sectorList, setSectorList] = useState([])  // secteurs de l'entreprise
  const [editSegs, setEditSegs] = useState([])      // secteurs du pointage en cours de correction
  const [segForm, setSegForm] = useState(null)      // { id?, sector, start, end }

  const dateKey = format(cursor,'yyyy-MM-dd')

  function showToast(msg){ setToast(msg); setTimeout(()=>setToast(''),2800) }

  async function load() {
    if (!company) return
    // Logs du jour sélectionné (par défaut aujourd'hui) avec erreurs ou incomplets
    const { data: l } = await supabase.from('time_logs')
      .select('*, profiles!time_logs_user_id_fkey(full_name,color_bg,color_fg)')
      .eq('company_id', company.id)
      .eq('log_date', dateKey)
      .order('created_at')
    const { data: e } = await supabase.rpc('profiles_full')
      .eq('company_id', company.id).in('role',['employee','moderator','admin']).order('full_name')
    setLogs(l||[])
    setEmps(e||[])
  }

  useEffect(() => { load() }, [company, dateKey])

  // Quels pointages ont des heures sans secteur ? (quand les secteurs sont activés)
  async function loadCover(list) {
    if (!company?.sectors_enabled || !list.length) { setCover({}); return }
    const { data } = await supabase.from('shift_segments').select('time_log_id, started_at, ended_at').in('time_log_id', list.map(l => l.id))
    const m = {}
    ;(data || []).forEach(g => { if (g.ended_at) m[g.time_log_id] = (m[g.time_log_id] || 0) + (new Date(g.ended_at) - new Date(g.started_at)) / 3600000 })
    setCover(m)
  }
  useEffect(() => { loadCover(mode === 'employee' ? empLogs : logs) }, [logs, empLogs, mode, company])
  const noSector = l => !!company?.sectors_enabled && !!l.punched_out && (Number(l.net_hours) || 0) - (cover[l.id] || 0) > 0.05
  const noSectorBadge = l => noSector(l)
    ? <span className="badge" style={{fontSize:'9px',background:'var(--red-bg)',color:'var(--red)',marginLeft:'6px'}}>Sans secteur</span> : null

  useEffect(() => {
    if (!company?.sectors_enabled) { setSectorList([]); return }
    supabase.from('sectors').select('name,is_active').eq('company_id', company.id).order('name')
      .then(({ data }) => setSectorList((data||[]).filter(z=>z.is_active!==false).map(z=>z.name)))
  }, [company])

  async function loadEmployeeLogs() {
    if (!company || !selEmpId) { setEmpLogs([]); return }
    const start = format(startOfMonth(empMonthCursor),'yyyy-MM-dd')
    const end   = format(endOfMonth(empMonthCursor),'yyyy-MM-dd')
    const { data } = await supabase.from('time_logs')
      .select('*, profiles!time_logs_user_id_fkey(full_name,color_bg,color_fg)')
      .eq('company_id', company.id)
      .eq('user_id', selEmpId)
      .gte('log_date', start).lte('log_date', end)
      .order('log_date', { ascending: false })
    setEmpLogs(data||[])
  }

  useEffect(() => { if (mode==='employee') loadEmployeeLogs() }, [mode, selEmpId, empMonthCursor, company])

  async function openSegments(log) {
    const { data } = await supabase.from('shift_segments')
      .select('*').eq('time_log_id', log.id).order('started_at')
    setSegModal({ log, segments: data||[] })
    setSegForm(null)
  }

  const hhmm = ts => ts ? format(parseISO(ts),'HH:mm') : ''
  function segISO(timeStr, baseDate, after) {
    const [h,m] = timeStr.split(':')
    const d = new Date(baseDate+'T00:00:00'); d.setHours(parseInt(h), parseInt(m), 0, 0)
    if (after && d <= after) d.setDate(d.getDate()+1)
    return d
  }

  async function saveSeg() {
    const { log } = segModal
    if (!segForm.sector) { showToast('Choisis un secteur'); return }
    if (!segForm.start || !segForm.end) { showToast('Heures de début et de fin requises'); return }
    const st = segISO(segForm.start, log.log_date)
    const en = segISO(segForm.end, log.log_date, st)
    const row = { sector: segForm.sector, started_at: st.toISOString(), ended_at: en.toISOString() }

    // 1) Les autres secteurs qui chevauchent la plage sont raccourcis / coupés,
    //    pour que les mêmes heures ne soient jamais comptées deux fois dans les statistiques.
    let adjusted = 0
    for (const o of segModal.segments) {
      if (o.id === segForm.id) continue
      const oEnd = o.ended_at || log.punched_out
      if (!oEnd) continue
      const os = new Date(o.started_at), oe = new Date(oEnd)
      if (oe <= st || os >= en) continue                 // pas de chevauchement
      adjusted++
      if (os >= st && oe <= en) {                         // entièrement recouvert → supprimé
        await supabase.from('shift_segments').delete().eq('id', o.id)
      } else if (os < st && oe > en) {                    // la plage est au milieu → on coupe en deux
        await supabase.from('shift_segments').update({ ended_at: st.toISOString() }).eq('id', o.id)
        await supabase.from('shift_segments').insert({
          time_log_id: log.id, company_id: company.id, user_id: log.user_id,
          sector: o.sector, started_at: en.toISOString(), ended_at: oe.toISOString() })
      } else if (os < st) {                               // chevauche par la fin
        await supabase.from('shift_segments').update({ ended_at: st.toISOString() }).eq('id', o.id)
      } else {                                            // chevauche par le début
        await supabase.from('shift_segments').update({ started_at: en.toISOString() }).eq('id', o.id)
      }
    }

    // 2) Enregistrement du secteur
    const { error } = segForm.id
      ? await supabase.from('shift_segments').update(row).eq('id', segForm.id)
      : await supabase.from('shift_segments').insert({ ...row, time_log_id: log.id, company_id: company.id, user_id: log.user_id })
    if (error) { showToast('Erreur : '+error.message); return }
    showToast(adjusted ? `Secteur validé ✅ (${adjusted} autre${adjusted>1?'s':''} secteur${adjusted>1?'s':''} ajusté${adjusted>1?'s':''})` : 'Secteur validé ✅')
    openSegments(log)
  }

  // Les heures sans secteur disparaissent : le pointage est ramené exactement à la durée couverte par les secteurs
  async function trimToSectors() {
    const { log, segments } = segModal
    const done = segments.filter(g => g.ended_at)
    if (!done.length) return
    const newIn  = new Date(Math.min(...done.map(g => new Date(g.started_at))))
    const newOut = new Date(Math.max(...done.map(g => new Date(g.ended_at))))
    const pauseMin = Number(log.pause_minutes || 0)
    const expected = Math.max(0, (newOut - newIn) / 3600000 - pauseMin / 60)
    if (!window.confirm(`Ramener le pointage de ${fmtNet(Number(log.net_hours)||0)} à ${fmtNet(expected)} (${format(newIn,'HH:mm')} → ${format(newOut,'HH:mm')}) ?\nLes heures sans secteur seront supprimées.`)) return
    const TAG = 'Heures sans secteur retirées'
    const remark = (log.remark || '').includes(TAG) ? log.remark : (log.remark ? `${log.remark} — ${TAG}` : TAG)
    const { error } = await supabase.from('time_logs').update({
      punched_in: newIn.toISOString(), punched_out: newOut.toISOString(),
      is_modified: true, modified_by: profile.id, error_24h: false, remark,
    }).eq('id', log.id)
    if (error) { showToast('Erreur : ' + error.message); return }
    // Contrôle des heures nettes (même vérification qu'à la correction)
    const read = async () => (await supabase.from('time_logs').select('*').eq('id', log.id).single()).data
    let row = await read()
    if (row && Math.abs(Number(row.net_hours) - expected) > 0.02) {
      await supabase.from('time_logs').update({ net_hours: Number(expected.toFixed(4)) }).eq('id', log.id)
      row = await read()
    }
    showToast(`Pointage ramené à ${fmtNet(Number(row?.net_hours ?? expected))} ✅`)
    await load()
    if (mode === 'employee') loadEmployeeLogs()
    openSegments({ ...log, ...(row || {}) })
  }

  async function deleteSeg(id) {
    if (!window.confirm('Supprimer ce secteur ?')) return
    const { error } = await supabase.from('shift_segments').delete().eq('id', id)
    if (error) { showToast('Erreur : '+error.message); return }
    openSegments(segModal.log)
  }

  // Ouvre l'édition pour un jour donné (existant ou non) depuis la vue par employé
  function openEditForDate(dateStr) {
    const emp = emps.find(e=>e.id===selEmpId)
    const existing = empLogs.find(l=>l.log_date===dateStr)
    if (existing) { openEdit(existing); return }
    setEditLog({ id: null, log_date: dateStr, user_id: selEmpId, profiles: emp })
    setForm({ punched_in:'', punched_out:'', pause_minutes:'', remark:'', sector:'' }); setEditPauses([]); setEditSegs([])
  }

  function openEdit(log) {
    setEditLog(log)
    function toTime(ts) {
      if (!ts) return ''
      return format(parseISO(ts), 'HH:mm')
    }
    setForm({
      punched_in:    toTime(log.punched_in),
      punched_out:   toTime(log.punched_out),
      pause_minutes: String(Math.round(Number(log.pause_minutes || 0))),
      remark:        log.remark||'',
    })
    // Détail des pauses enregistrées (lecture seule, pour aider à corriger le total)
    setEditPauses([])
    supabase.from('time_pauses').select('*').eq('time_log_id', log.id).order('started_at')
      .then(({ data }) => setEditPauses(data || []))
    setEditSegs([]); setForm(f=>({...f, sector:''}))
    if (company?.sectors_enabled) {
      supabase.from('shift_segments').select('*').eq('time_log_id', log.id).order('started_at')
        .then(({ data }) => { setEditSegs(data||[]); setForm(f=>({...f, sector:(data&&data.length===1)?data[0].sector:''})) })
    }
  }

  // Ouvre l'édition pour un employé qui n'a AUCUN pointage ce jour-là (oubli total)
  function openAddMissing(emp) {
    setEditLog({ id: null, log_date: dateKey, user_id: emp.id, profiles: emp })
    setForm({ punched_in:'', punched_out:'', pause_minutes:'', remark:'', sector:'' }); setEditPauses([]); setEditSegs([])
  }

  function toISO(timeStr, baseDate) {
    if (!timeStr) return null
    const [h,m] = timeStr.split(':')
    const d = new Date(baseDate)
    d.setHours(parseInt(h), parseInt(m), 0, 0)
    return d.toISOString()
  }

  async function saveCorrection() {
    if (!editLog) return
    const base = editLog.log_date
    const pi   = toISO(form.punched_in,  base)
    let   po   = toISO(form.punched_out, base)
    // Service de nuit (ex. 21:00 → 05:00) : le départ est le lendemain
    if (pi && po && new Date(po) <= new Date(pi)) {
      const d = new Date(po); d.setDate(d.getDate() + 1); po = d.toISOString()
    }
    // Les heures doivent toujours appartenir à un secteur, sinon elles sont perdues dans les statistiques
    if (company?.sectors_enabled && sectorList.length > 0 && po && editSegs.length <= 1 && !form.sector) {
      showToast('Choisis le secteur travaillé : les heures sans secteur ne sont pas comptées dans les statistiques')
      return
    }
    const pauseMin = Math.max(0, Number(String(form.pause_minutes).replace(',', '.')) || 0)
    // Les heures nettes sont recalculées par la base à l'enregistrement

    // Remarque automatique pour tracer une saisie/correction manuelle
    const AUTO_TAG = 'Heures modifiées manuellement'
    let finalRemark = form.remark.trim()
    if (!finalRemark) finalRemark = AUTO_TAG
    else if (!finalRemark.includes(AUTO_TAG)) finalRemark = `${AUTO_TAG} — ${finalRemark}`

    const payload = {
      punched_in:    pi,
      punched_out:   po,
      pause_minutes: pauseMin,
      remark:        finalRemark,
      is_modified: true,
      modified_by: profile.id,
      error_24h:   false,
    }

    let logId = editLog.id
    let error
    if (logId) {
      ;({ error } = await supabase.from('time_logs').update(payload).eq('id', logId))
    } else {
      const r = await supabase.from('time_logs').insert({
          ...payload,
          user_id: editLog.user_id,
          company_id: company.id,
          log_date: editLog.log_date,
        }).select('id').single()
      error = r.error; logId = r.data?.id
    }

    if (error) { showToast('Erreur : '+error.message); return }

    // Secteur choisi : 0 secteur → on le crée sur toute la journée ; 1 secteur → on l'ajuste
    if (company?.sectors_enabled && form.sector && logId && pi) {
      const row = { sector: form.sector, started_at: pi, ended_at: po }
      let e2
      if (editSegs.length === 0) {
        ;({ error: e2 } = await supabase.from('shift_segments').insert({ ...row, time_log_id: logId, company_id: company.id, user_id: editLog.user_id }))
      } else if (editSegs.length === 1) {
        ;({ error: e2 } = await supabase.from('shift_segments').update(row).eq('id', editSegs[0].id))
      }
      if (e2) { showToast('Heures enregistrées, mais secteur : '+e2.message); setEditLog(null); load(); return }
    }
    // Plusieurs secteurs : on les recale sur les nouvelles heures (plus aucun secteur hors du pointage)
    if (company?.sectors_enabled && logId && pi && editSegs.length > 1) {
      const t0 = new Date(pi), t1 = po ? new Date(po) : null
      for (const g of editSegs) {
        const gs = new Date(g.started_at), ge = g.ended_at ? new Date(g.ended_at) : t1
        const ns = gs < t0 ? t0 : gs
        const ne = (ge && t1 && ge > t1) ? t1 : ge
        if (ne && ns >= ne) { await supabase.from('shift_segments').delete().eq('id', g.id); continue }
        if (ns.getTime() !== gs.getTime() || (ne && (!g.ended_at || ne.getTime() !== new Date(g.ended_at).getTime()))) {
          await supabase.from('shift_segments').update({ started_at: ns.toISOString(), ended_at: ne ? ne.toISOString() : null }).eq('id', g.id)
        }
      }
    }

    // Contrôle : les heures nettes enregistrées doivent correspondre aux nouvelles heures
    let netWarn = ''
    if (logId && pi && po) {
      const expected = Math.max(0, (new Date(po) - new Date(pi)) / 3600000 - pauseMin / 60)
      const read = async () => (await supabase.from('time_logs').select('net_hours').eq('id', logId).single()).data?.net_hours
      let got = await read()
      if (got == null || Math.abs(Number(got) - expected) > 0.02) {
        await supabase.from('time_logs').update({ net_hours: Number(expected.toFixed(4)) }).eq('id', logId)
        got = await read()
        if (got == null || Math.abs(Number(got) - expected) > 0.02) netWarn = ` ⚠️ La base garde ${fmtNet(Number(got))} au lieu de ${fmtNet(expected)} : dis-le à l'assistance`
      }
    }
    setEditLog(null)
    if (netWarn) showToast('Enregistré.' + netWarn)
    load()
    if (mode==='employee') loadEmployeeLogs()
    if (!netWarn) showToast('Correction enregistrée ✅')
  }

  const errors   = logs.filter(l=>l.error_24h || (!l.punched_out && l.punched_in))
  const modified = logs.filter(l=>l.is_modified)
  const normal   = logs.filter(l=>!l.error_24h && l.punched_out && !l.is_modified)
  const withLog  = new Set(logs.map(l=>l.user_id))
  const missing  = emps.filter(e=>!withLog.has(e.id))

  return (
    <div className="screen">
      <div className="topbar">
        <Link to="/admin" style={{textDecoration:'none',color:'var(--text2)'}}><i className="ti ti-arrow-left" style={{fontSize:'22px'}}/></Link>
        <h1>Corrections d'heures</h1>
      </div>

      <div className="content">
        {/* Heures sans secteur : à corriger pour qu'elles comptent dans les statistiques */}
        {company?.sectors_enabled && (mode === 'employee' ? empLogs : logs).some(noSector) && (
          <div className="card" style={{background:'var(--red-bg)',color:'var(--red)',fontSize:'13px',fontWeight:'600'}}>
            ⚠️ {(mode === 'employee' ? empLogs : logs).filter(noSector).length} pointage(s) avec des heures sans secteur. Ouvre-les avec le bouton 📍 ou le crayon et choisis le secteur.
          </div>
        )}

        {/* Toggle mode */}
        <div style={{display:'flex',gap:'8px'}}>
          <span className={`chip ${mode==='day'?'c-on':'c-off'}`} onClick={()=>setMode('day')}>Vue du jour</span>
          <span className={`chip ${mode==='employee'?'c-on':'c-off'}`} onClick={()=>setMode('employee')}>Par employé</span>
        </div>

        {mode==='employee' ? (
          <>
            {/* Sélecteur employé */}
            <div className="card">
              <div className="card-title">Employé</div>
              <select className="if" value={selEmpId} onChange={e=>setSelEmpId(e.target.value)} style={{cursor:'pointer'}}>
                <option value="">— Choisir un employé —</option>
                {emps.map(e=><option key={e.id} value={e.id}>{e.full_name}</option>)}
              </select>
            </div>

            {selEmpId && (
              <>
                {/* Navigation mois */}
                <div className="card" style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'10px 14px'}}>
                  <i className="ti ti-chevron-left" style={{fontSize:'20px',cursor:'pointer',color:'var(--text2)'}} onClick={()=>setEmpMonthCursor(c=>subMonths(c,1))}/>
                  <span style={{fontSize:'14px',fontWeight:'700'}}>{format(empMonthCursor,'MMMM yyyy',{locale:fr})}</span>
                  <i className="ti ti-chevron-right" style={{fontSize:'20px',cursor:'pointer',color:'var(--text2)'}} onClick={()=>setEmpMonthCursor(c=>addMonths(c,1))}/>
                </div>

                {/* Bouton ajouter un jour précis */}
                <div className="card" style={{display:'flex',gap:'8px',alignItems:'center'}}>
                  <input type="date" className="if" style={{flex:1}} id="manualDateInput"
                    max={format(new Date(),'yyyy-MM-dd')}/>
                  <button className="btn btn-s btn-sm" onClick={()=>{
                    const val = document.getElementById('manualDateInput').value
                    if (val) openEditForDate(val)
                  }}>
                    <i className="ti ti-plus"/>Saisir
                  </button>
                </div>

                {/* Liste des logs du mois pour cet employé */}
                <div className="card">
                  <div className="card-title">
                    Historique — {format(empMonthCursor,'MMMM yyyy',{locale:fr})} ({empLogs.length})
                  </div>
                  {empLogs.length===0 && (
                    <div style={{fontSize:'13px',color:'var(--text3)',padding:'6px 0'}}>Aucun pointage ce mois pour cet employé</div>
                  )}
                  {empLogs.map(log => (
                    <div key={log.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
                      <div style={{width:'44px',fontSize:'12px',fontWeight:'700',color:'var(--text2)'}}>{format(parseISO(log.log_date),'d MMM',{locale:fr})}</div>
                      <div style={{flex:1}}>
                        <div style={{fontSize:'13px',fontWeight:'600'}}>
                          {fmtTime(log.punched_in)} → {fmtTime(log.punched_out)}
                          {Number(log.pause_minutes)>0 && ` · pauses ${Math.round(Number(log.pause_minutes))} min`}{log.offline && ' · 📡 hors réseau'}
                        </div>
                        {log.remark && <div style={{fontSize:'11px',color:'var(--text3)',fontStyle:'italic',marginTop:'2px'}}>{log.remark}</div>}
                      </div>
                      <div style={{textAlign:'right'}}>
                        <div style={{fontSize:'13px',fontWeight:'700',color:log.error_24h?'var(--red)':'var(--green)'}}>{fmtNet(log.net_hours)}</div>
                        {noSectorBadge(log)}
                        {log.is_modified && <span className="badge bo" style={{fontSize:'9px'}}>Modifié</span>}
                      </div>
                      {company?.sectors_enabled && (
                        <button className="btn btn-s btn-sm" style={{fontSize:'11px'}} onClick={()=>openSegments(log)} title="Voir les secteurs">
                          <i className="ti ti-map-pin"/>
                        </button>
                      )}
                      <button className="btn btn-s btn-sm" style={{fontSize:'11px'}} onClick={()=>openEdit(log)}>
                        <i className="ti ti-pencil"/>
                      </button>
                    </div>
                  ))}
                </div>

                {company?.fuel_enabled && (
                  <FuelEntries company={company} profile={profile} userId={selEmpId}
                    start={startOfMonth(empMonthCursor)} end={endOfMonth(empMonthCursor)} canEdit
                    title={`⛽ Pleins — ${format(empMonthCursor,'MMMM yyyy',{locale:fr})}`} />
                )}
              </>
            )}
          </>
        ) : (
          <>
        {/* Navigation jour */}
        <div className="card" style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'10px 14px'}}>
          <i className="ti ti-chevron-left" style={{fontSize:'20px',cursor:'pointer',color:'var(--text2)'}} onClick={()=>setCursor(c=>subDays(c,1))}/>
          <div style={{fontSize:'14px',fontWeight:'700',textAlign:'center'}}>
            {isToday(cursor) ? "Aujourd'hui" : format(cursor,'EEEE d MMMM',{locale:fr})}
            {!isToday(cursor) && <div style={{fontSize:'11px',color:'var(--text3)',fontWeight:'500'}}>{format(cursor,'d MMM yyyy',{locale:fr})}</div>}
          </div>
          <i className="ti ti-chevron-right" style={{fontSize:'20px',cursor:'pointer',color:'var(--text2)'}} onClick={()=>setCursor(c=>addDays(c,1))}/>
        </div>
        {!isToday(cursor) && (
          <div style={{textAlign:'center'}}>
            <span className="chip c-off" style={{fontSize:'12px'}} onClick={()=>setCursor(new Date())}>Revenir à aujourd'hui</span>
          </div>
        )}

        {errors.length > 0 && (
          <div style={{background:'var(--red-bg)',border:'1px solid var(--red)',borderRadius:'var(--rs)',padding:'10px 14px',display:'flex',alignItems:'center',gap:'8px'}}>
            <i className="ti ti-alert-circle" style={{color:'var(--red)',fontSize:'18px',flexShrink:0}}/>
            <span style={{fontSize:'13px',color:'var(--red-ink)',fontWeight:'600'}}>{errors.length} correction{errors.length>1?'s':''} nécessaire{errors.length>1?'s':''}</span>
          </div>
        )}

        {/* À corriger */}
        {errors.length > 0 && (
          <div className="card">
            <div className="card-title" style={{display:'flex',alignItems:'center',gap:'6px'}}>
              <span style={{width:'8px',height:'8px',borderRadius:'50%',background:'var(--red)',display:'inline-block'}}/>
              À corriger ({errors.length})
            </div>
            {errors.map(log => {
              const p = log.profiles
              return (
                <div key={log.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
                  <div className="av" style={{width:'34px',height:'34px',fontSize:'11px',background:p?.color_bg||'#FCEBEB',color:p?.color_fg||'#8B1F1F'}}>{mkIni(p?.full_name)}</div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'14px',fontWeight:'700'}}>{p?.full_name}</div>
                    <div style={{fontSize:'12px',color:'var(--text2)'}}>
                      {log.error_24h ? '⚠️ Oubli de dépointage (>24h)' : `Pointé ${fmtTime(log.punched_in)} · dépointage manquant`}
                    </div>
                  </div>
                  {company?.sectors_enabled && <button className="btn btn-s btn-sm" style={{marginRight:'6px'}} onClick={()=>openSegments(log)} title="Secteurs"><i className="ti ti-map-pin"/></button>}
                  <button className="btn btn-r btn-sm" onClick={()=>openEdit(log)}>
                    <i className="ti ti-pencil"/>Corriger
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* Employés sans aucun pointage ce jour */}
        {missing.length > 0 && (
          <div className="card">
            <div className="card-title" style={{display:'flex',alignItems:'center',gap:'6px'}}>
              <span style={{width:'8px',height:'8px',borderRadius:'50%',background:'var(--text3)',display:'inline-block'}}/>
              Sans pointage ({missing.length})
            </div>
            {missing.map(emp => (
              <div key={emp.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
                <div className="av" style={{width:'34px',height:'34px',fontSize:'11px',background:emp.color_bg||'#E6F1FB',color:emp.color_fg||'#185FA5'}}>{mkIni(emp.full_name)}</div>
                <div style={{flex:1,fontSize:'14px',fontWeight:'700'}}>{emp.full_name}</div>
                <button className="btn btn-s btn-sm" onClick={()=>openAddMissing(emp)}>
                  <i className="ti ti-plus"/>Saisir les heures
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Logs normaux */}
        {normal.length > 0 && (
          <div className="card">
            <div className="card-title" style={{display:'flex',alignItems:'center',gap:'6px'}}>
              <span style={{width:'8px',height:'8px',borderRadius:'50%',background:'var(--green)',display:'inline-block'}}/>
              Terminés ({normal.length})
            </div>
            {normal.map(log => {
              const p = log.profiles
              return (
                <div key={log.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
                  <div className="av" style={{width:'34px',height:'34px',fontSize:'11px',background:p?.color_bg||'#E6F1FB',color:p?.color_fg||'#185FA5'}}>{mkIni(p?.full_name)}</div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'14px',fontWeight:'700'}}>{p?.full_name}</div>
                    <div style={{fontSize:'12px',color:'var(--text2)'}}>
                      {fmtTime(log.punched_in)} → {fmtTime(log.punched_out)}
                      {Number(log.pause_minutes)>0 && ` · pauses ${Math.round(Number(log.pause_minutes))} min`}{log.offline && ' · 📡 hors réseau'}
                    </div>
                  </div>
                  <div style={{textAlign:'right'}}>
                    <div style={{fontSize:'14px',fontWeight:'700',color:'var(--green)'}}>{fmtNet(log.net_hours)}</div>
                    {noSectorBadge(log)}
                    {company?.sectors_enabled && <button className="btn btn-s btn-sm" style={{marginTop:'4px',marginRight:'4px',fontSize:'11px'}} onClick={()=>openSegments(log)} title="Secteurs"><i className="ti ti-map-pin"/></button>}
                    <button className="btn btn-s btn-sm" style={{marginTop:'4px',fontSize:'11px'}} onClick={()=>openEdit(log)}>
                      <i className="ti ti-pencil"/>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Modifiés */}
        {modified.length > 0 && (
          <div className="card">
            <div className="card-title" style={{display:'flex',alignItems:'center',gap:'6px'}}>
              <span style={{width:'8px',height:'8px',borderRadius:'50%',background:'var(--orange)',display:'inline-block'}}/>
              Modifiés manuellement ({modified.length})
            </div>
            {modified.map(log => {
              const p = log.profiles
              return (
                <div key={log.id} style={{display:'flex',alignItems:'center',gap:'10px',borderBottom:'1px solid var(--border)',background:'var(--orange-bg)',borderRadius:'var(--rs)',padding:'8px 10px',marginBottom:'4px'}}>
                  <div className="av" style={{width:'34px',height:'34px',fontSize:'11px',background:p?.color_bg||'#FAEEDA',color:p?.color_fg||'#7A4500'}}>{mkIni(p?.full_name)}</div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'14px',fontWeight:'700'}}>{p?.full_name}</div>
                    <div style={{fontSize:'12px',color:'var(--text2)'}}>
                      {fmtTime(log.punched_in)} → {fmtTime(log.punched_out)} · {fmtNet(log.net_hours)}{noSectorBadge(log)}
                    </div>
                    {log.remark && <div style={{fontSize:'11px',color:'var(--orange-ink)',fontStyle:'italic',marginTop:'2px'}}>{log.remark}</div>}
                  </div>
                  <span className="badge bo" style={{fontSize:'10px'}}>Modifié</span>
                  {company?.sectors_enabled && <button className="btn btn-s btn-sm" onClick={()=>openSegments(log)} title="Secteurs"><i className="ti ti-map-pin"/></button>}
                  <button className="btn btn-s btn-sm" onClick={()=>openEdit(log)}><i className="ti ti-pencil"/></button>
                </div>
              )
            })}
          </div>
        )}

        {logs.length === 0 && (
          <div className="card" style={{textAlign:'center',padding:'24px'}}>
            <i className="ti ti-clock-check" style={{fontSize:'32px',color:'var(--text3)',display:'block',marginBottom:'8px'}}/>
            <div style={{fontSize:'14px',color:'var(--text2)'}}>Aucun pointage aujourd'hui</div>
          </div>
        )}

        {/* Pleins de carburant du jour : voir qui a fait le plein, et corriger */}
        {company?.fuel_enabled && (
          <FuelEntries company={company} profile={profile} start={cursor} end={cursor} canEdit
            title={`⛽ Pleins du ${format(cursor,'d MMMM',{locale:fr})}`} />
        )}
          </>
        )}
      </div>

      {/* MODAL DÉTAIL SECTEURS */}
      {segModal && (
        <div className="modal-bg" onClick={()=>setSegModal(null)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{fontSize:'18px',fontWeight:'800',marginBottom:'4px'}}>
              Secteurs — {segModal.log.profiles?.full_name}
            </div>
            <div style={{fontSize:'13px',color:'var(--text2)',marginBottom:'16px'}}>
              {format(parseISO(segModal.log.log_date),'EEEE d MMMM yyyy',{locale:fr})}
            </div>

            {segModal.segments.length === 0 && (
              <div style={{fontSize:'13px',color:'var(--text3)',padding:'10px 0'}}>Aucun secteur enregistré pour ce jour.</div>
            )}

            {segModal.segments.map(seg => {
              const dur = seg.ended_at
                ? new Date(seg.ended_at).getTime() - new Date(seg.started_at).getTime()
                : 0
              return (
                <div key={seg.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 0',borderBottom:'1px solid var(--border)'}}>
                  <i className="ti ti-map-pin" style={{fontSize:'16px',color:'var(--blue)',flexShrink:0}}/>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'13px',fontWeight:'700'}}>{seg.sector}</div>
                    <div style={{fontSize:'11px',color:'var(--text3)'}}>
                      {format(parseISO(seg.started_at),'HH:mm')} → {seg.ended_at?format(parseISO(seg.ended_at),'HH:mm'):'en cours'}
                    </div>
                  </div>
                  <div style={{fontSize:'12px',fontWeight:'700',color:'var(--text2)'}}>{fmtNet(dur/3600000)}</div>
                  <button className="btn btn-s btn-sm" onClick={()=>setSegForm({id:seg.id,sector:seg.sector,start:hhmm(seg.started_at),end:hhmm(seg.ended_at)})}><i className="ti ti-pencil"/></button>
                  <button className="btn btn-s btn-sm" style={{color:'var(--red)'}} onClick={()=>deleteSeg(seg.id)}><i className="ti ti-trash"/></button>
                </div>
              )
            })}

            {segForm ? (
              <div style={{marginTop:'12px',padding:'12px',border:'1px solid var(--border)',borderRadius:'var(--rs)'}}>
                <div className="iw" style={{marginBottom:'8px'}}>
                  <div className="il">Secteur</div>
                  <select className="if" value={segForm.sector} onChange={e=>setSegForm(f=>({...f,sector:e.target.value}))} style={{cursor:'pointer'}}>
                    <option value="">— Choisir —</option>
                    {[...new Set([...(segForm.sector&&!sectorList.includes(segForm.sector)?[segForm.sector]:[]),...sectorList])].map(n=><option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'10px'}}>
                  <div className="iw"><div className="il">De</div><input className="if" type="time" value={segForm.start} onChange={e=>setSegForm(f=>({...f,start:e.target.value}))}/></div>
                  <div className="iw"><div className="il">À</div><input className="if" type="time" value={segForm.end} onChange={e=>setSegForm(f=>({...f,end:e.target.value}))}/></div>
                </div>
                <button className="btn btn-p btn-sm" onClick={saveSeg}><i className="ti ti-check"/>Valider</button>
                <button className="btn btn-s btn-sm" style={{marginLeft:'8px'}} onClick={()=>setSegForm(null)}>Annuler</button>
              </div>
            ) : (
              <button className="btn btn-s btn-sm" style={{marginTop:'12px'}} onClick={()=>setSegForm({sector:'',start:hhmm(segModal.log.punched_in),end:hhmm(segModal.log.punched_out)||''})}>
                <i className="ti ti-plus"/>Ajouter un secteur
              </button>
            )}

            {/* Contrôle : secteurs vs heures pointées */}
            {(() => {
              const sec = segModal.segments.filter(g=>g.ended_at).reduce((a,g)=>a+(new Date(g.ended_at)-new Date(g.started_at)),0)/3600000
              const net = Number(segModal.log.net_hours)||0
              const gap = net - sec
              if (!segModal.log.punched_out || Math.abs(gap) < 0.05) return null
              return (
                <div style={{marginTop:'12px',background:'var(--orange-bg,#FAEEDA)',borderRadius:'var(--rs)',padding:'8px 12px',fontSize:'12px',color:'var(--orange,#7A4500)'}}>
                  Heures pointées {fmtNet(net)} · secteurs {fmtNet(sec)} — {gap>0?`il reste ${fmtNet(gap)} sans secteur`:`les secteurs dépassent de ${fmtNet(-gap)}`}
                  {gap>0 && sec>0 && (
                    <button className="btn btn-sm" style={{display:'block',marginTop:'8px',width:'100%',background:'var(--red)',color:'#fff',border:'none'}} onClick={trimToSectors}>
                      <i className="ti ti-scissors"/>Retirer les {fmtNet(gap)} sans secteur
                    </button>)}
                </div>)
            })()}

            {/* Total par secteur — pratique pour la facturation */}
            {segModal.segments.length > 0 && (() => {
              const totals = {}
              segModal.segments.forEach(seg => {
                if (!seg.ended_at) return
                const dur = new Date(seg.ended_at).getTime() - new Date(seg.started_at).getTime()
                totals[seg.sector] = (totals[seg.sector]||0) + dur
              })
              return (
                <div style={{marginTop:'12px',background:'var(--bg)',borderRadius:'var(--rs)',padding:'10px 14px'}}>
                  <div style={{fontSize:'12px',fontWeight:'700',color:'var(--text2)',marginBottom:'6px'}}>Total par secteur</div>
                  {Object.entries(totals).map(([sector,ms]) => (
                    <div key={sector} style={{display:'flex',justifyContent:'space-between',fontSize:'13px',padding:'3px 0'}}>
                      <span>{sector}</span>
                      <strong>{fmtNet(ms/3600000)}</strong>
                    </div>
                  ))}
                </div>
              )
            })()}

            <button className="btn btn-s" style={{marginTop:'16px'}} onClick={()=>setSegModal(null)}>Fermer</button>
          </div>
        </div>
      )}

      {/* MODAL CORRECTION */}
      {editLog && (
        <div className="modal-bg" onClick={()=>setEditLog(null)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{fontSize:'18px',fontWeight:'800',marginBottom:'4px'}}>
              Corriger — {editLog.profiles?.full_name}
            </div>
            <div style={{fontSize:'13px',color:'var(--text2)',marginBottom:'16px'}}>
              {format(parseISO(editLog.log_date),'EEEE d MMMM yyyy',{locale:fr})}
            </div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px',marginBottom:'10px'}}>
              <div className="iw">
                <div className="il">Arrivée</div>
                <input className="if" type="time" value={form.punched_in} onChange={e=>setForm(f=>({...f,punched_in:e.target.value}))} style={{fontSize:'18px',fontWeight:'700',textAlign:'center'}}/>
              </div>
              <div className="iw">
                <div className="il">Départ</div>
                <input className="if" type="time" value={form.punched_out} onChange={e=>setForm(f=>({...f,punched_out:e.target.value}))} style={{fontSize:'18px',fontWeight:'700',textAlign:'center'}}/>
              </div>
              <div className="iw" style={{gridColumn:'1 / -1'}}>
                <div className="il">Pauses (total en minutes)</div>
                <input className="if" inputMode="numeric" value={form.pause_minutes} onChange={e=>setForm(f=>({...f,pause_minutes:e.target.value.replace(/[^0-9.,]/g,'')}))} placeholder="Ex: 45"/>
              </div>
            </div>
            {editPauses.length > 0 && (
              <div style={{fontSize:'12px',color:'var(--text2)',marginBottom:'10px',lineHeight:'1.6'}}>
                Pauses enregistrées : {editPauses.map(p => `${format(parseISO(p.started_at),'HH:mm')}–${p.ended_at ? format(parseISO(p.ended_at),'HH:mm') : '…'}${p.kind==='coupure' ? ' (coupure)' : ''}`).join(', ')}
              </div>
            )}
            {/* Aperçu calcul */}
            {form.punched_in && form.punched_out && (() => {
              const pi = new Date(`2000-01-01T${form.punched_in}`)
              const po = new Date(`2000-01-01T${form.punched_out}`)
              let brut = (po-pi)/3600000
              if (brut <= 0) brut += 24   // service de nuit
              const pause = (Number(String(form.pause_minutes).replace(',', '.')) || 0) / 60
              const net = Math.max(0, brut-pause)
              const ih=Math.floor(net); const im=Math.round((net-ih)*60)
              return (
                <div style={{background:'var(--green-bg)',borderRadius:'var(--rs)',padding:'10px 14px',display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'10px'}}>
                  <span style={{fontSize:'13px',color:'var(--green-ink)',fontWeight:'600'}}>Heures nettes calculées</span>
                  <span style={{fontSize:'18px',fontWeight:'800',color:'var(--green)'}}>{ih}h{String(im).padStart(2,'0')}</span>
                </div>
              )
            })()}
            {company?.sectors_enabled && (
              <div className="iw" style={{marginBottom:'10px'}}>
                <div className="il">Secteur travaillé (obligatoire)</div>
                {editSegs.length > 1 ? (
                  <div style={{fontSize:'12px',color:'var(--text2)'}}>Plusieurs secteurs ce jour-là ({editSegs.map(g=>g.sector).join(', ')}). Modifie-les avec le bouton <i className="ti ti-map-pin"/> de la liste.</div>
                ) : (
                  <select className="if" value={form.sector||''} onChange={e=>setForm(f=>({...f,sector:e.target.value}))} style={{cursor:'pointer'}}>
                    <option value="">— Choisir le secteur —</option>
                    {[...new Set([...(form.sector&&!sectorList.includes(form.sector)?[form.sector]:[]),...sectorList])].map(n=><option key={n} value={n}>{n}</option>)}
                  </select>
                )}
              </div>
            )}
            <div className="iw" style={{marginBottom:'16px'}}>
              <div className="il">Remarque (visible dans l'export)</div>
              <textarea className="if" rows="2" value={form.remark} onChange={e=>setForm(f=>({...f,remark:e.target.value}))} placeholder="Ex: oubli de dépointage, maladie…"/>
            </div>
            <button className="btn btn-p" onClick={saveCorrection}><i className="ti ti-check"/>Enregistrer la correction</button>
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>setEditLog(null)}>Annuler</button>
          </div>
        </div>
      )}

      <div className="nav">
        <Link to="/admin" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-layout-dashboard"/>Accueil</div></Link>
        <Link to="/admin/planning" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-calendar"/>Planning</div></Link>
        <Link to="/admin/team" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-users"/>Équipe</div></Link>
        <Link to="/admin/chat" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-message-2"/>Chat</div></Link>
        <Link to="/admin/profile" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-user-circle"/>Profil</div></Link>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
