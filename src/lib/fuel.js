import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { format, parseISO, addMonths, startOfMonth, endOfMonth } from 'date-fns'
import { fr } from 'date-fns/locale'

const EMPTY = { user_id:'', log_date:format(new Date(),'yyyy-MM-dd'), vehicle:'', liters:'', amount:'', odometer:'', remark:'' }
const num = v => parseFloat(String(v).replace(',','.'))
const chf = n => (n||0).toLocaleString('fr-CH',{minimumFractionDigits:2,maximumFractionDigits:2})

export default function AdminFuel() {
  const { profile, company } = useAuth()
  const [month, setMonth] = useState(format(new Date(),'yyyy-MM'))
  const [logs, setLogs]   = useState([])
  const [emps, setEmps]   = useState([])
  const [filter, setFilter] = useState('')
  const [edit, setEdit]   = useState(null)   // {id?, ...form}
  const [toast, setToast] = useState('')
  const [err, setErr]     = useState('')

  function showToast(m){ setToast(m); setTimeout(()=>setToast(''),2800) }

  async function load() {
    if (!company) return
    const m = parseISO(month+'-01')
    const [{ data: l, error }, { data: e }] = await Promise.all([
      supabase.from('fuel_logs').select('*')
        .eq('company_id', company.id)
        .gte('log_date', format(startOfMonth(m),'yyyy-MM-dd'))
        .lte('log_date', format(endOfMonth(m),'yyyy-MM-dd'))
        .order('log_date',{ascending:false}),
      supabase.from('profiles').select('id,full_name').eq('company_id', company.id).order('full_name'),
    ])
    setErr(error ? error.message : '')
    setLogs(l||[]); setEmps(e||[])
  }
  useEffect(() => { load() }, [company, month])

  const name = id => emps.find(e=>e.id===id)?.full_name || '—'
  const shown = logs.filter(l=>!filter || l.user_id===filter)
  const totL = shown.reduce((a,l)=>a+(Number(l.liters)||0),0)
  const totC = shown.reduce((a,l)=>a+(Number(l.amount)||0),0)

  function openNew(){ setEdit({ ...EMPTY, user_id: filter || profile.id }) }
  function openEdit(l){ setEdit({ id:l.id, user_id:l.user_id, log_date:l.log_date, vehicle:l.vehicle||'', liters:l.liters??'', amount:l.amount??'', odometer:l.odometer??'', remark:l.remark||'' }) }

  async function save() {
    const liters = num(edit.liters), amount = num(edit.amount)
    if (!edit.user_id || !edit.log_date) { showToast('Personne et date requises'); return }
    if (isNaN(liters) && isNaN(amount)) { showToast('Indique les litres ou le montant'); return }
    const payload = {
      user_id: edit.user_id, log_date: edit.log_date, vehicle: edit.vehicle||null,
      liters: isNaN(liters)?null:liters, amount: isNaN(amount)?null:amount,
      odometer: isNaN(num(edit.odometer))?null:num(edit.odometer), remark: edit.remark||null,
    }
    const { error } = edit.id
      ? await supabase.from('fuel_logs').update({ ...payload, modified_by: profile.id }).eq('id', edit.id)
      : await supabase.from('fuel_logs').insert({ ...payload, company_id: company.id, created_by: profile.id })
    if (error) { showToast('Erreur : '+error.message); return }
    setEdit(null); load(); showToast('Plein enregistré ✅')
  }

  async function remove() {
    if (!edit?.id || !window.confirm('Supprimer ce plein ?')) return
    const { error } = await supabase.from('fuel_logs').delete().eq('id', edit.id)
    if (error) { showToast('Erreur : '+error.message); return }
    setEdit(null); load(); showToast('Plein supprimé')
  }

  const mDate = parseISO(month+'-01')
  const set = k => e => setEdit(f=>({...f,[k]:e.target.value}))

  return (
    <div className="screen">
      <div className="topbar">
        <Link to="/admin/profile" style={{textDecoration:'none',color:'var(--text2)'}}><i className="ti ti-arrow-left" style={{fontSize:'22px'}}/></Link>
        <h1>Pleins de carburant</h1>
        <button className="btn btn-p btn-sm" onClick={openNew}><i className="ti ti-plus"/>Ajouter</button>
      </div>

      <div className="content">
        {err && <div className="card" style={{color:'var(--red)',fontSize:'13px'}}>⚠️ {err}<br/>As-tu lancé le SQL « pointly-update.sql » dans Supabase ?</div>}

        <div className="card" style={{display:'flex',alignItems:'center',gap:'8px',padding:'10px 12px'}}>
          <button className="btn btn-s btn-sm" onClick={()=>setMonth(format(addMonths(mDate,-1),'yyyy-MM'))}><i className="ti ti-chevron-left"/></button>
          <div style={{flex:1,textAlign:'center',fontWeight:'800',textTransform:'capitalize'}}>{format(mDate,'MMMM yyyy',{locale:fr})}</div>
          <button className="btn btn-s btn-sm" onClick={()=>setMonth(format(addMonths(mDate,1),'yyyy-MM'))}><i className="ti ti-chevron-right"/></button>
        </div>

        <select className="if" value={filter} onChange={e=>setFilter(e.target.value)} style={{cursor:'pointer'}}>
          <option value="">Toute l'équipe</option>
          {emps.map(e=><option key={e.id} value={e.id}>{e.full_name}</option>)}
        </select>

        <div className="card" style={{display:'flex',justifyContent:'space-around',textAlign:'center'}}>
          <div><div style={{fontSize:'20px',fontWeight:'800'}}>{shown.length}</div><div style={{fontSize:'11px',color:'var(--text2)'}}>pleins</div></div>
          <div><div style={{fontSize:'20px',fontWeight:'800'}}>{chf(totL)} L</div><div style={{fontSize:'11px',color:'var(--text2)'}}>litres</div></div>
          <div><div style={{fontSize:'20px',fontWeight:'800',color:'var(--green)'}}>{chf(totC)}</div><div style={{fontSize:'11px',color:'var(--text2)'}}>CHF</div></div>
        </div>

        <div className="card">
          {shown.length===0 && <div style={{fontSize:'13px',color:'var(--text2)',textAlign:'center',padding:'12px'}}>Aucun plein ce mois-ci</div>}
          {shown.map(l=>(
            <div key={l.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
              <div style={{width:'54px',fontSize:'12px',fontWeight:'700',textTransform:'capitalize'}}>{format(parseISO(l.log_date),'EEE d',{locale:fr})}</div>
              <div style={{flex:1}}>
                <div style={{fontSize:'14px',fontWeight:'700'}}>{name(l.user_id)}</div>
                <div style={{fontSize:'12px',color:'var(--text2)'}}>
                  {l.vehicle||'Véhicule —'}{l.odometer!=null&&` · ${l.odometer} km`}
                </div>
                {l.remark && <div style={{fontSize:'11px',fontStyle:'italic',color:'var(--text2)'}}>{l.remark}</div>}
              </div>
              <div style={{textAlign:'right'}}>
                <div style={{fontWeight:'700'}}>{l.amount!=null?chf(Number(l.amount))+' CHF':'—'}</div>
                <div style={{fontSize:'12px',color:'var(--text2)'}}>{l.liters!=null?chf(Number(l.liters))+' L':''}</div>
              </div>
              <button className="btn btn-s btn-sm" onClick={()=>openEdit(l)}><i className="ti ti-pencil"/></button>
            </div>))}
        </div>
      </div>

      {edit && (
        <div className="modal-bg" onClick={()=>setEdit(null)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/>
            <div style={{fontSize:'18px',fontWeight:'800',marginBottom:'14px'}}>{edit.id?'Modifier le plein':'Ajouter un plein'}</div>
            <div className="iw" style={{marginBottom:'10px'}}>
              <div className="il">Qui a fait le plein</div>
              <select className="if" value={edit.user_id} onChange={set('user_id')}>
                {emps.map(e=><option key={e.id} value={e.id}>{e.full_name}{e.id===profile.id?' (moi)':''}</option>)}
              </select>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px',marginBottom:'10px'}}>
              <div className="iw"><div className="il">Date</div><input className="if" type="date" value={edit.log_date} onChange={set('log_date')}/></div>
              <div className="iw"><div className="il">Véhicule</div><input className="if" value={edit.vehicle} onChange={set('vehicle')} placeholder="Ex: Camion 1"/></div>
              <div className="iw"><div className="il">Litres</div><input className="if" inputMode="decimal" value={edit.liters} onChange={set('liters')} placeholder="45.5"/></div>
              <div className="iw"><div className="il">Montant (CHF)</div><input className="if" inputMode="decimal" value={edit.amount} onChange={set('amount')} placeholder="82.40"/></div>
              <div className="iw"><div className="il">Km compteur</div><input className="if" inputMode="numeric" value={edit.odometer} onChange={set('odometer')}/></div>
            </div>
            <div className="iw" style={{marginBottom:'16px'}}>
              <div className="il">Remarque</div>
              <textarea className="if" rows="2" value={edit.remark} onChange={set('remark')}/>
            </div>
            <button className="btn btn-p" onClick={save}><i className="ti ti-check"/>Enregistrer</button>
            {edit.id && <button className="btn btn-s" style={{marginTop:'8px',color:'var(--red)'}} onClick={remove}><i className="ti ti-trash"/>Supprimer</button>}
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>setEdit(null)}>Annuler</button>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
