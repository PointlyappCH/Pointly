import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { format, parseISO, addDays, addMonths, startOfMonth, endOfMonth } from 'date-fns'
import { fr } from 'date-fns/locale'

export default function AdminCorrections() {
  const { profile, company } = useAuth()
  const [logs, setLogs]       = useState([])
  const [emps, setEmps]       = useState([])
  const [editLog, setEditLog] = useState(null)
  const [toast, setToast]     = useState('')
  const [postes, setPostes]   = useState([])
  const [date, setDate]       = useState(format(new Date(),'yyyy-MM-dd'))
  const [addFor, setAddFor]   = useState(null)   // membre sans pointage ce jour
  const [shifts, setShifts] = useState([])
  const [view, setView]     = useState('day')   // 'day' | 'person'
  const [month, setMonth]     = useState(format(new Date(),'yyyy-MM'))
  const [monthLogs, setMonthLogs] = useState([])
  const [selPerson, setSelPerson] = useState(null)
  const [addDate, setAddDate] = useState(format(new Date(),'yyyy-MM-dd'))
  const [split, setSplit]     = useState(false)
  const [splitRows, setSplitRows] = useState([])
  const [form, setForm]       = useState({ punched_in:'', pause_start:'', pause_end:'', punched_out:'', remark:'', sector:'' })

  function showToast(msg){ setToast(msg); setTimeout(()=>setToast(''),2800) }

  async function load() {
    if (!company) return
    const [{ data: l }, { data: e }, { data: p }] = await Promise.all([
      supabase.from('time_logs')
        .select('*, profiles(full_name,color_bg,color_fg)')
        .eq('company_id', company.id).eq('log_date', date).order('created_at'),
      supabase.from('profiles').select('*').eq('company_id', company.id).order('full_name'),
      supabase.from('postes').select('*').eq('company_id', company.id).order('name'),
    ])
    setLogs(l||[]); setEmps(e||[]); setPostes(p||[])
    loadShifts()
    loadMonth()
  }

  async function loadShifts() {
    if (!company) return
    const m0=startOfMonth(parseISO(month+'-01')), m1=endOfMonth(m0)
    const a=format(m0<parseISO(date)?m0:parseISO(date),'yyyy-MM-dd')
    const b=format(m1>parseISO(date)?m1:parseISO(date),'yyyy-MM-dd')
    const { data } = await supabase.from('shifts').select('*').eq('company_id',company.id).gte('shift_date',a).lte('shift_date',b)
    setShifts(data||[])
  }
  useEffect(() => { loadShifts() }, [company, month, date])

  async function loadMonth() {
    if (!company) return
    const m = parseISO(month+'-01')
    const { data } = await supabase.from('time_logs')
      .select('*, profiles(full_name,color_bg,color_fg)')
      .eq('company_id', company.id)
      .gte('log_date', format(startOfMonth(m),'yyyy-MM-dd'))
      .lte('log_date', format(endOfMonth(m),'yyyy-MM-dd'))
      .order('log_date')
    setMonthLogs(data||[])
  }
  useEffect(() => { loadMonth() }, [company, month])

  useEffect(() => { load() }, [company, date])

  function toTime(ts){ return ts ? format(parseISO(ts),'HH:mm') : '' }

  function openEdit(log) {
    setAddFor(null)
    setEditLog(log)
    setForm({
      punched_in: toTime(log.punched_in), pause_start: toTime(log.pause_start),
      pause_end: toTime(log.pause_end),   punched_out: toTime(log.punched_out),
      remark: log.remark||'', sector: log.sector||'',
    })
    const sp = Array.isArray(log.sector_split) ? log.sector_split : []
    setSplit(sp.length>0)
    setSplitRows(sp.length>0 ? sp.map(r=>({name:r.name,hours:String(r.hours)})) : [])
  }

  function openAdd(emp, d, sh) {
    setAddDate(d || date)
    setEditLog(null)
    setAddFor(emp)
    setForm({ punched_in: sh?.start_time?.slice(0,5)||'', pause_start:'', pause_end:'', punched_out: sh?.end_time?.slice(0,5)||'', remark:'', sector: sh?.poste||emp.poste||'' })
    setSplit(false); setSplitRows([])
  }

  function toISO(timeStr, baseDate) {
    if (!timeStr) return null
    return new Date(`${baseDate}T${timeStr}:00`).toISOString()
  }

  function computeNet() {
    if (!form.punched_in || !form.punched_out) return null
    const base = editLog?.log_date || addDate
    const pi=new Date(`${base}T${form.punched_in}:00`)
    let po=new Date(`${base}T${form.punched_out}:00`)
    if (po<=pi) po=new Date(po.getTime()+86400000)   // départ après minuit
    let pause=0
    if (form.pause_start && form.pause_end) pause=(new Date(`${base}T${form.pause_end}:00`)-new Date(`${base}T${form.pause_start}:00`))/3600000
    return Math.max(0,(po-pi)/3600000-pause)
  }

  async function saveCorrection() {
    const isNew = !editLog
    if (isNew && (!form.punched_in || !form.punched_out)) { showToast('Arrivée et départ requis'); return }
    const base = isNew ? addDate : editLog.log_date
    const pi = toISO(form.punched_in, base)
    const ps = toISO(form.pause_start, base)
    const pe = toISO(form.pause_end, base)
    let po = toISO(form.punched_out, base)
    if (pi && po && new Date(po) <= new Date(pi)) po = new Date(new Date(po).getTime()+86400000).toISOString()
    const net = computeNet()

    let sp = null
    if (split) {
      sp = splitRows.map(r=>({name:r.name, hours:parseFloat(String(r.hours).replace(',','.'))||0})).filter(r=>r.name&&r.hours>0)
      if (net!=null && sp.length) {
        const tot = sp.reduce((a,r)=>a+r.hours,0)
        if (Math.abs(tot-net)>0.02) { showToast(`Total secteurs (${tot.toFixed(2)}h) ≠ heures nettes (${net.toFixed(2)}h)`); return }
      }
      if (!sp.length) sp = null
    }

    const payload = {
      punched_in:pi, pause_start:ps, pause_end:pe, punched_out:po, net_hours:net,
      remark: form.remark||null, sector: form.sector||null, sector_split: sp,
      is_modified:true, modified_by:profile.id, error_24h:false,
    }
    const { error } = isNew
      ? await supabase.from('time_logs').insert({ ...payload, user_id:addFor.id, company_id:company.id, log_date:base })
      : await supabase.from('time_logs').update(payload).eq('id', editLog.id)
    if (error) { showToast('Erreur : '+error.message); return }
    setEditLog(null); setAddFor(null); load()
    showToast(isNew ? 'Heures ajoutées ✅' : 'Correction enregistrée ✅')
  }

  function mkIni(name=''){ const p=name.trim().split(' '); return((p[0]||'').substring(0,2)+(p[1]||'').substring(0,1)).toUpperCase() }
  function fmtTime(ts){ if(!ts)return'—'; return format(parseISO(ts),'HH:mm') }
  function fmtNet(h){ if(!h&&h!==0)return'—'; const ih=Math.floor(h); const im=Math.round((h-ih)*60); return `${ih}h${String(im).padStart(2,'0')}` }

  function secLabel(log){
    const sp = Array.isArray(log.sector_split)?log.sector_split:[]
    const txt = sp.length ? sp.map(r=>`${r.name} ${fmtNet(r.hours)}`).join(' · ') : log.sector
    return txt
      ? <div style={{fontSize:'11px',color:'var(--blue,#185FA5)',fontWeight:'600',marginTop:'2px'}}><i className="ti ti-tag"/> {txt}</div>
      : <div style={{fontSize:'11px',color:'var(--text3)',marginTop:'2px'}}>Secteur non renseigné</div>
  }
  function sectorTotals(list){
    const t={}
    list.forEach(l=>{ if(!l.punched_in) return
      const sp=Array.isArray(l.sector_split)&&l.sector_split.length?l.sector_split:[{name:l.sector||'Non renseigné',hours:l.net_hours||0}]
      sp.forEach(r=>{ t[r.name]=(t[r.name]||0)+(r.hours||0) }) })
    return Object.entries(t).sort((a,b)=>b[1]-a[1])
  }
  const missing  = emps.filter(e=>!logs.some(l=>l.user_id===e.id))
  const errors   = logs.filter(l=>l.error_24h || (!l.punched_out && l.punched_in))
  const modified = logs.filter(l=>l.is_modified)
  const normal   = logs.filter(l=>!l.error_24h && l.punched_out && !l.is_modified)

  function personView(){
    const mDate=parseISO(month+'-01')
    const nav=(
      <div className="card" style={{display:'flex',alignItems:'center',gap:'8px',padding:'10px 12px'}}>
        <button className="btn btn-s btn-sm" onClick={()=>setMonth(format(addMonths(mDate,-1),'yyyy-MM'))}><i className="ti ti-chevron-left"/></button>
        <div style={{flex:1,textAlign:'center',fontWeight:'800',textTransform:'capitalize'}}>{format(mDate,'MMMM yyyy',{locale:fr})}</div>
        <button className="btn btn-s btn-sm" onClick={()=>setMonth(format(addMonths(mDate,1),'yyyy-MM'))}><i className="ti ti-chevron-right"/></button>
      </div>)
    if(!selPerson){
      return (<>
        {nav}
        <div className="card">
          <div className="card-title">Équipe — touche un nom pour le détail</div>
          {emps.map(e=>{
            const ls=monthLogs.filter(l=>l.user_id===e.id&&l.punched_in)
            const tot=ls.reduce((a,l)=>a+(l.net_hours||0),0)
            return (
              <div key={e.id} onClick={()=>setSelPerson(e)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)',cursor:'pointer'}}>
                <div className="av" style={{width:'34px',height:'34px',fontSize:'11px',background:e.color_bg||'#E6F1FB',color:e.color_fg||'#185FA5'}}>{mkIni(e.full_name)}</div>
                <div style={{flex:1}}>
                  <div style={{fontSize:'14px',fontWeight:'700'}}>{e.full_name}{e.id===profile.id&&' (moi)'}</div>
                  <div style={{fontSize:'12px',color:'var(--text2)'}}>{ls.length} jour{ls.length>1?'s':''} pointé{ls.length>1?'s':''}</div>
                </div>
                <div style={{fontWeight:'800',color:'var(--green)'}}>{fmtNet(tot)}</div>
                <i className="ti ti-chevron-right" style={{color:'var(--text3)'}}/>
              </div>)
          })}
        </div>
      </>)
    }
    const ls=monthLogs.filter(l=>l.user_id===selPerson.id)
    const tot=ls.reduce((a,l)=>a+(l.net_hours||0),0)
    const secs=sectorTotals(ls)
    return (<>
      {nav}
      <div className="card">
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'10px'}}>
          <button className="btn btn-s btn-sm" onClick={()=>setSelPerson(null)}><i className="ti ti-arrow-left"/></button>
          <div style={{flex:1,fontSize:'16px',fontWeight:'800'}}>{selPerson.full_name}</div>
          <div style={{fontWeight:'800',color:'var(--green)'}}>{fmtNet(tot)}</div>
        </div>
        <div className="card-title">Temps par secteur</div>
        {secs.length===0 && <div style={{fontSize:'13px',color:'var(--text2)'}}>Aucune heure ce mois-ci</div>}
        {secs.map(([name,h])=>(
          <div key={name} style={{marginBottom:'8px'}}>
            <div style={{display:'flex',justifyContent:'space-between',fontSize:'13px',fontWeight:'600'}}><span>{name}</span><span>{fmtNet(h)}</span></div>
            <div style={{height:'6px',background:'var(--border)',borderRadius:'3px'}}><div style={{height:'6px',borderRadius:'3px',background:'var(--green)',width:(tot?Math.min(100,h/tot*100):0)+'%'}}/></div>
          </div>))}
      </div>
      <div className="card">
        <div className="card-title" style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <span>Jours pointés</span>
          <button className="btn btn-s btn-sm" onClick={()=>openAdd(selPerson, month+'-01')}><i className="ti ti-plus"/>Ajouter un jour</button>
        </div>
        {ls.filter(l=>l.punched_in).map(l=>(
          <div key={l.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
            <div style={{width:'54px',fontSize:'12px',fontWeight:'700',textTransform:'capitalize'}}>{format(parseISO(l.log_date),'EEE d',{locale:fr})}</div>
            <div style={{flex:1}}>
              <div style={{fontSize:'13px'}}>{fmtTime(l.punched_in)} → {fmtTime(l.punched_out)} {l.is_modified&&<span className="badge bo" style={{fontSize:'10px'}}>{l.modified_by&&l.modified_by!==l.user_id?'Ajouté/modifié':'Modifié'}</span>}{l.error_24h&&<span className="badge" style={{fontSize:'10px',color:'var(--red)'}}> Erreur</span>}</div>
              {secLabel(l)}
              {l.remark&&<div style={{fontSize:'11px',fontStyle:'italic',color:'var(--text2)'}}>{l.remark}</div>}
            </div>
            <div style={{fontWeight:'700'}}>{fmtNet(l.net_hours)}</div>
            <button className="btn btn-s btn-sm" onClick={()=>openEdit(l)}><i className="ti ti-pencil"/></button>
          </div>))}
        {shifts.filter(x=>x.user_id===selPerson.id&&x.shift_date.startsWith(month)&&!ls.some(l=>l.log_date===x.shift_date)).sort((a,b)=>a.shift_date<b.shift_date?-1:1).map(x=>(
          <div key={x.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px dashed var(--border)',background:'#FFFBF0'}}>
            <div style={{width:'54px',fontSize:'12px',fontWeight:'700',textTransform:'capitalize'}}>{format(parseISO(x.shift_date),'EEE d',{locale:fr})}</div>
            <div style={{flex:1,fontSize:'13px',color:'var(--orange)'}}>📅 Planifié {x.start_time?.slice(0,5)}{x.end_time&&'–'+x.end_time.slice(0,5)}{x.poste&&' · '+x.poste}<div style={{fontSize:'11px',color:'var(--text2)'}}>Pas encore de pointage</div></div>
            <button className="btn btn-s btn-sm" onClick={()=>openAdd(selPerson,x.shift_date,x)}><i className="ti ti-plus"/>Heures</button>
          </div>))}
        {ls.filter(l=>l.punched_in).length===0 && <div style={{fontSize:'13px',color:'var(--text2)'}}>Aucun pointage ce mois-ci</div>}
      </div>
    </>)
  }

  return (
    <div className="screen">
      <div className="topbar">
        <Link to="/admin" style={{textDecoration:'none',color:'var(--text2)'}}><i className="ti ti-arrow-left" style={{fontSize:'22px'}}/></Link>
        <h1>Corrections d'heures</h1>
        <div style={{width:'22px'}}/>
      </div>

      <div className="content">
        {/* Onglets */}
        <div style={{display:'flex',gap:'8px'}}>
          <button className={'btn btn-sm '+(view==='day'?'btn-p':'btn-s')} style={{flex:1}} onClick={()=>{setView('day');setSelPerson(null)}}><i className="ti ti-calendar-day"/>Par jour</button>
          <button className={'btn btn-sm '+(view==='person'?'btn-p':'btn-s')} style={{flex:1}} onClick={()=>setView('person')}><i className="ti ti-users"/>Par personne / mois</button>
        </div>
        {view==='person' && personView()}
        {view==='day' && <>
        {/* Sélecteur de date */}
        <div className="card" style={{display:'flex',alignItems:'center',gap:'8px',padding:'10px 12px'}}>
          <button className="btn btn-s btn-sm" onClick={()=>setDate(format(addDays(parseISO(date),-1),'yyyy-MM-dd'))}><i className="ti ti-chevron-left"/></button>
          <input className="if" type="date" value={date} onChange={e=>e.target.value&&setDate(e.target.value)} style={{flex:1,textAlign:'center',fontWeight:'700'}}/>
          <button className="btn btn-s btn-sm" onClick={()=>setDate(format(addDays(parseISO(date),1),'yyyy-MM-dd'))}><i className="ti ti-chevron-right"/></button>
        </div>
        {/* ALERTES */}
        {errors.length > 0 && (
          <div style={{background:'var(--red-bg)',border:'1px solid var(--red)',borderRadius:'var(--rs)',padding:'10px 14px',display:'flex',alignItems:'center',gap:'8px'}}>
            <i className="ti ti-alert-circle" style={{color:'var(--red)',fontSize:'18px',flexShrink:0}}/>
            <span style={{fontSize:'13px',color:'#8B1F1F',fontWeight:'600'}}>{errors.length} correction{errors.length>1?'s':''} nécessaire{errors.length>1?'s':''}</span>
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
                  <button className="btn btn-r btn-sm" onClick={()=>openEdit(log)}>
                    <i className="ti ti-pencil"/>Corriger
                  </button>
                </div>
              )
            })}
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
                      {log.pause_start&&log.pause_end&&` · pause ${fmtTime(log.pause_start)}–${fmtTime(log.pause_end)}`}
                    </div>
                    {secLabel(log)}
                  </div>
                  <div style={{textAlign:'right'}}>
                    <div style={{fontSize:'14px',fontWeight:'700',color:'var(--green)'}}>{fmtNet(log.net_hours)}</div>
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
                <div key={log.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)',background:'#FFFBF0',borderRadius:'var(--rs)',padding:'8px 10px',marginBottom:'4px'}}>
                  <div className="av" style={{width:'34px',height:'34px',fontSize:'11px',background:p?.color_bg||'#FAEEDA',color:p?.color_fg||'#7A4500'}}>{mkIni(p?.full_name)}</div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'14px',fontWeight:'700'}}>{p?.full_name}</div>
                    <div style={{fontSize:'12px',color:'var(--text2)'}}>
                      {fmtTime(log.punched_in)} → {fmtTime(log.punched_out)} · {fmtNet(log.net_hours)}
                    </div>
                    {secLabel(log)}
                    {log.remark && <div style={{fontSize:'11px',color:'#7A4500',fontStyle:'italic',marginTop:'2px'}}>{log.remark}</div>}
                  </div>
                  <button className="btn btn-s btn-sm" onClick={()=>openEdit(log)}><i className="ti ti-pencil"/></button>
                </div>
              )
            })}
          </div>
        )}

        {logs.length === 0 && (
          <div className="card" style={{textAlign:'center',padding:'18px'}}>
            <div style={{fontSize:'14px',color:'var(--text2)'}}>Aucun pointage ce jour</div>
          </div>
        )}

        {/* Sans pointage : ajout manuel */}
        {missing.length > 0 && (
          <div className="card">
            <div className="card-title">Sans pointage ({missing.length}) — ajouter des heures</div>
            {missing.map(e=>(
              <div key={e.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 0',borderBottom:'1px solid var(--border)'}}>
                <div className="av" style={{width:'34px',height:'34px',fontSize:'11px',background:e.color_bg||'#E6F1FB',color:e.color_fg||'#185FA5'}}>{mkIni(e.full_name)}</div>
                {(()=>{ const sh=shifts.find(x=>x.user_id===e.id&&x.shift_date===date); return (
                <div style={{flex:1}}>
                  <div style={{fontSize:'14px',fontWeight:'700'}}>{e.full_name}{e.id===profile.id&&' (moi)'}</div>
                  {sh && <div style={{fontSize:'12px',color:'var(--orange)'}}>📅 Prévu {sh.start_time?.slice(0,5)}{sh.end_time&&'–'+sh.end_time.slice(0,5)}{sh.poste&&' · '+sh.poste}</div>}
                </div>)})()}
                <button className="btn btn-s btn-sm" onClick={()=>openAdd(e,date,shifts.find(x=>x.user_id===e.id&&x.shift_date===date))}><i className="ti ti-plus"/>Ajouter</button>
              </div>
            ))}
          </div>
        )}
        </>}
      </div>

      {/* MODAL CORRECTION */}
      {(editLog||addFor) && (
        <div className="modal-bg" onClick={()=>{setEditLog(null);setAddFor(null)}}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/>
            <div style={{fontSize:'18px',fontWeight:'800',marginBottom:'4px'}}>
              {editLog ? 'Corriger' : 'Ajouter des heures'} — {editLog ? editLog.profiles?.full_name : addFor.full_name}
            </div>
            <div style={{fontSize:'13px',color:'var(--text2)',marginBottom:'16px'}}>
              {format(parseISO(editLog?.log_date||addDate),'EEEE d MMMM yyyy',{locale:fr})}
            </div>
            {!editLog && <div className="iw" style={{marginBottom:'10px'}}><div className="il">Date</div><input className="if" type="date" value={addDate} onChange={e=>e.target.value&&setAddDate(e.target.value)}/></div>}
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px',marginBottom:'10px'}}>
              <div className="iw">
                <div className="il">Arrivée</div>
                <input className="if" type="time" value={form.punched_in} onChange={e=>setForm(f=>({...f,punched_in:e.target.value}))} style={{fontSize:'18px',fontWeight:'700',textAlign:'center'}}/>
              </div>
              <div className="iw">
                <div className="il">Départ</div>
                <input className="if" type="time" value={form.punched_out} onChange={e=>setForm(f=>({...f,punched_out:e.target.value}))} style={{fontSize:'18px',fontWeight:'700',textAlign:'center'}}/>
              </div>
              <div className="iw">
                <div className="il">Début pause</div>
                <input className="if" type="time" value={form.pause_start} onChange={e=>setForm(f=>({...f,pause_start:e.target.value}))}/>
              </div>
              <div className="iw">
                <div className="il">Fin pause</div>
                <input className="if" type="time" value={form.pause_end} onChange={e=>setForm(f=>({...f,pause_end:e.target.value}))}/>
              </div>
            </div>
            {(()=>{ const net=computeNet(); if(net==null) return null
              const ih=Math.floor(net); const im=Math.round((net-ih)*60)
              return (
                <div style={{background:'var(--green-bg)',borderRadius:'var(--rs)',padding:'10px 14px',display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'10px'}}>
                  <span style={{fontSize:'13px',color:'#0A5E45',fontWeight:'600'}}>Heures nettes calculées</span>
                  <span style={{fontSize:'18px',fontWeight:'800',color:'var(--green)'}}>{ih}h{String(im).padStart(2,'0')}</span>
                </div>)})()}
            <div className="iw" style={{marginBottom:'10px'}}>
              <div className="il">Secteur travaillé (statistiques)</div>
              <select className="if" value={form.sector} disabled={split} onChange={e=>setForm(f=>({...f,sector:e.target.value}))} style={{cursor:'pointer'}}>
                <option value="">— Non renseigné</option>
                {postes.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}
              </select>
              <label style={{display:'flex',alignItems:'center',gap:'6px',fontSize:'12px',marginTop:'6px',color:'var(--text2)'}}>
                <input type="checkbox" checked={split} onChange={e=>{setSplit(e.target.checked); if(e.target.checked&&splitRows.length===0) setSplitRows([{name:form.sector||postes[0]?.name||'',hours:''},{name:'',hours:''}])}}/>
                Répartir sur plusieurs secteurs
              </label>
              {split && (
                <div style={{marginTop:'8px',display:'flex',flexDirection:'column',gap:'6px'}}>
                  {splitRows.map((r,i)=>(
                    <div key={i} style={{display:'flex',gap:'6px'}}>
                      <select className="if" style={{flex:2}} value={r.name} onChange={e=>setSplitRows(rs=>rs.map((x,j)=>j===i?{...x,name:e.target.value}:x))}>
                        <option value="">— Secteur</option>
                        {postes.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}
                      </select>
                      <input className="if" style={{flex:1}} inputMode="decimal" placeholder="h (ex 3.5)" value={r.hours} onChange={e=>setSplitRows(rs=>rs.map((x,j)=>j===i?{...x,hours:e.target.value}:x))}/>
                    </div>
                  ))}
                  <button className="btn btn-s btn-sm" onClick={()=>setSplitRows(rs=>[...rs,{name:'',hours:''}])}><i className="ti ti-plus"/>Ligne</button>
                </div>
              )}
            </div>
            <div className="iw" style={{marginBottom:'16px'}}>
              <div className="il">Remarque (visible dans l'export)</div>
              <textarea className="if" rows="2" value={form.remark} onChange={e=>setForm(f=>({...f,remark:e.target.value}))} placeholder="Ex: oubli de dépointage, maladie…"/>
            </div>
            <button className="btn btn-p" onClick={saveCorrection}><i className="ti ti-check"/>{editLog?'Enregistrer la correction':'Ajouter les heures'}</button>
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>{setEditLog(null);setAddFor(null)}}>Annuler</button>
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
