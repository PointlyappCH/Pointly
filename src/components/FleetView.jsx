import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { format, parseISO, subDays } from 'date-fns'
import { supabase } from '../lib/supabase'

// Vue « flotte » de l'accueil admin (thème Montagne) :
// une carte par personne en service, avec sa machine, sa piste et son compteur.
// Inclut les services commencés la veille et encore ouverts (nuits de damage après minuit).

const MAX_MS = 24 * 60 * 60 * 1000

function fmtHM(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 3600)).padStart(2,'0')}:${String(Math.floor((s % 3600) / 60)).padStart(2,'0')}`
}

export default function FleetView({ company }) {
  const [logs, setLogs]       = useState([])
  const [sectors, setSectors] = useState({})   // time_log_id → piste en cours
  const [machines, setMachines] = useState({}) // user_id → dernière machine utilisée
  const [now, setNow]         = useState(Date.now())

  async function load() {
    if (!company) return
    const today = format(new Date(), 'yyyy-MM-dd')
    const yesterday = format(subDays(new Date(), 1), 'yyyy-MM-dd')
    const { data: l } = await supabase.from('time_logs')
      .select('*, profiles!time_logs_user_id_fkey(full_name)')
      .eq('company_id', company.id)
      .gte('log_date', yesterday).lte('log_date', today)
      .order('punched_in', { ascending: false })
    // On garde : les services ouverts (hier ou aujourd'hui) + ceux terminés aujourd'hui
    const rows = (l || []).filter(x => x.punched_in && (!x.punched_out || x.log_date === today))
    setLogs(rows)

    const openIds = rows.filter(x => !x.punched_out).map(x => x.id)
    if (company.sectors_enabled && openIds.length) {
      const { data: segs } = await supabase.from('shift_segments')
        .select('time_log_id, sector').in('time_log_id', openIds).is('ended_at', null)
      const map = {}; (segs || []).forEach(s => { map[s.time_log_id] = s.sector })
      setSectors(map)
    } else setSectors({})

    if (company.fuel_enabled) {
      const { data: f } = await supabase.from('fuel_logs').select('user_id, vehicle_name')
        .eq('company_id', company.id).eq('kind', 'vehicle')
        .order('filled_at', { ascending: false }).limit(300)
      const map = {}; (f || []).forEach(x => { if (x.user_id && !map[x.user_id]) map[x.user_id] = x.vehicle_name })
      setMachines(map)
    }
  }

  useEffect(() => {
    load()
    const iv = setInterval(() => setNow(Date.now()), 30000)
    const ch = supabase.channel('fleet-' + company?.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'time_logs' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_segments' }, load)
      .subscribe()
    return () => { clearInterval(iv); supabase.removeChannel(ch) }
  }, [company])

  function workedMs(l) {
    const start = new Date(l.punched_in).getTime()
    const end = l.punched_out ? new Date(l.punched_out).getTime() : Math.min(now, start + MAX_MS)
    const pause = l.pause_start && l.pause_end
      ? new Date(l.pause_end) - new Date(l.pause_start)
      : l.pause_start && !l.pause_end ? now - new Date(l.pause_start).getTime() : 0
    return Math.max(0, end - start - pause)
  }

  const cards = logs.map(l => {
    const open   = !l.punched_out
    const error  = open && now - new Date(l.punched_in).getTime() >= MAX_MS
    const paused = open && !error && l.pause_start && !l.pause_end
    const state  = error ? 'error' : paused ? 'paused' : open ? 'working' : 'done'
    return { l, state }
  }).sort((a, b) => ['error','working','paused','done'].indexOf(a.state) - ['error','working','paused','done'].indexOf(b.state))

  const onPiste = cards.filter(c => c.state === 'working').length
  const alerts  = cards.filter(c => c.state === 'error').length

  const COLORS = {
    working: { border: 'var(--accent)', text: 'var(--orange-ink)' },
    paused:  { border: '#C9A061',       text: '#C9A061' },
    error:   { border: 'var(--red)',    text: 'var(--red)' },
    done:    { border: 'var(--border)', text: 'var(--text3)' },
  }

  return (
    <div className="ck">
      <div className="ck-bar">
        <span>FLOTTE · {format(new Date(now), 'dd.MM')}</span>
        <span>{onPiste} EN PISTE{alerts ? ` · ${alerts} ALERTE${alerts>1?'S':''}` : ''}</span>
      </div>

      {cards.length === 0 && (
        <div className="ck-scr" style={{textAlign:'center',color:'var(--text3)',fontSize:'13px',padding:'18px'}}>
          Aucune machine en service pour l'instant.
        </div>
      )}

      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill, minmax(150px, 1fr))',gap:'8px'}}>
        {cards.map(({ l, state }) => {
          const c = COLORS[state]
          const machine = machines[l.user_id]
          const piste = sectors[l.id]
          const label = state === 'error' ? 'Contact pas coupé'
            : state === 'paused' ? `Pause · ${Math.round((now - new Date(l.pause_start)) / 60000)} min`
            : state === 'done' ? `Garage · ${format(parseISO(l.punched_out), 'HH:mm')}`
            : (piste || 'En service')
          const card = (
            <div className="ck-scr" style={{borderColor:c.border, opacity: state === 'done' ? .7 : 1}}>
              <div className="ck-cap">{(machine || 'En service').toUpperCase()}</div>
              <div style={{fontWeight:'700',fontSize:'14px',marginTop:'2px'}}>{l.profiles?.full_name?.split(' ')[0] || '—'}</div>
              <div style={{fontSize:'12px',color:c.text,marginTop:'1px'}}>
                {state === 'error' && <i className="ti ti-alert-triangle"/>} {label}
              </div>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',marginTop:'5px'}}>
                <span style={{fontFamily:'var(--mono)',fontSize:'18px',color: state === 'working' ? 'var(--accent)' : 'var(--text2)'}}>{fmtHM(workedMs(l))}</span>
                <span style={{fontSize:'10px',color:'var(--text3)',fontFamily:'var(--mono)'}}>dès {format(parseISO(l.punched_in), 'HH:mm')}</span>
              </div>
            </div>
          )
          return state === 'error'
            ? <Link key={l.id} to="/admin/corrections" style={{textDecoration:'none',color:'inherit'}}>{card}</Link>
            : <div key={l.id}>{card}</div>
        })}
      </div>
    </div>
  )
}
