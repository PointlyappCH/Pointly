import { useEffect, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import { supabase } from '../lib/supabase'

// Accueil employé du thème « Plan des pistes » : un petit plan de montagne stylisé.
// Chaque secteur de l'entreprise devient une piste (verte, bleue, rouge, noire à tour de rôle),
// la piste en cours s'allume avec un point de position.
// Ce n'est pas la vraie carte du domaine : le dessin est généré à partir de la liste des secteurs.
// Toute la logique de pointage reste dans la page d'accueil (props).

const PISTE_COLORS = [
  { name: 'verte', color: '#4E8A57' },
  { name: 'bleue', color: '#2F6F9F' },
  { name: 'rouge', color: '#C25B4E' },
  { name: 'noire', color: '#22343A' },
]

function fmtHM(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2,'0')}`
}

// Tracé d'une piste i sur n : part du sommet et descend en serpentant vers le bas
function trailPath(i, n) {
  const span = 300 / Math.max(n, 1)
  const x0 = 150 + (i - (n - 1) / 2) * Math.min(span, 46) * 0.5
  const x1 = 20 + span * i + span / 2
  const mid = (x0 + x1) / 2 + (i % 2 ? 22 : -22)
  return { d: `M${x0} 22 Q${mid} 70 ${x1} 112`, mx: (x0 + 2 * mid + x1) / 4, my: 66 }
}

export default function PisteMap({
  profile, company, log, myShift, now, workedMs,
  isError, isWorking, isPaused, isDone,
  currentSector, segments = [], pauseLoading,
  onStart, onRestart, onStop, onPause, onSector,
}) {
  const [zones, setZones] = useState([])
  const sectorsOn = !!company?.sectors_enabled

  useEffect(() => {
    if (!company || !sectorsOn) return
    supabase.from('sectors').select('name').eq('company_id', company.id).eq('is_active', true).order('name')
      .then(({ data }) => setZones((data || []).map(z => z.name)))
  }, [company, sectorsOn])

  // Pistes affichées : celles de l'entreprise, plus celles du jour si elles n'y sont pas
  const names = [...zones]
  segments.forEach(s => { if (s.sector && !names.includes(s.sector)) names.push(s.sector) })
  const trails = (names.length ? names : ['Ma journée']).slice(0, 6)
  const doneToday = new Set(segments.filter(s => s.ended_at).map(s => s.sector))
  const activeName = isWorking ? (currentSector || (names.length ? null : 'Ma journée')) : null

  const state = isError ? 'error' : isWorking ? 'working' : isPaused ? 'paused' : isDone ? 'done' : 'idle'
  const STATUS = {
    working: { sym: '●', label: 'En piste', bg: '#E3EFE3', fg: '#3F6B3F' },
    paused:  { sym: '◆', label: 'En pause', bg: '#FBEFD9', fg: '#8A5A12' },
    error:   { sym: '▲', label: 'Dépointage oublié', bg: '#F6E1DE', fg: '#9A3F33' },
    done:    { sym: '■', label: 'Journée terminée', bg: '#E6EBEF', fg: '#4C5B66' },
    idle:    { sym: '○', label: 'Pas encore sur les pistes', bg: '#E6EBEF', fg: '#4C5B66' },
  }[state]
  const firstName = profile?.full_name?.split(' ')[0] || ''

  return (
    <div className="pm">
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline'}}>
        <div style={{fontSize:'16px',fontWeight:'700',color:'var(--text)'}}>{firstName}</div>
        <div style={{fontSize:'12px',color:'var(--text2)'}}>{format(new Date(now), 'EEEE d MMMM', { locale: fr })}</div>
      </div>

      <div className="card" style={{padding:'12px'}}>
        {/* Le plan */}
        <svg viewBox="0 0 300 120" width="100%" role="img" aria-label="Plan des pistes, piste en cours mise en évidence" style={{display:'block'}}>
          <path d="M0 120 L40 58 L70 76 L112 20 L150 8 L190 30 L222 16 L262 50 L300 34 L300 120 Z" fill="#E8EEF2"/>
          <path d="M112 20 L150 8 L190 30 L170 34 L150 22 L128 32 Z" fill="#FFFFFF"/>
          {trails.map((name, i) => {
            const c = PISTE_COLORS[i % PISTE_COLORS.length].color
            const t = trailPath(i, trails.length)
            const active = name === activeName
            const groomed = doneToday.has(name)
            const dim = activeName && !active
            return (
              <g key={name}>
                <path d={t.d} stroke={c} strokeWidth={active ? 5 : 3} fill="none" strokeLinecap="round"
                  strokeDasharray={groomed || active ? 'none' : '6 5'} opacity={dim ? .35 : 1}/>
                {active && (
                  <circle cx={t.mx} cy={t.my} r="6" fill="#E7A541" stroke="#fff" strokeWidth="2">
                    <animate attributeName="r" values="6;8;6" dur="1.6s" repeatCount="indefinite"/>
                  </circle>
                )}
              </g>
            )
          })}
        </svg>

        {/* Légende des pistes */}
        <div style={{display:'flex',flexWrap:'wrap',gap:'6px 12px',margin:'6px 0 10px'}}>
          {trails.map((name, i) => (
            <span key={name} style={{fontSize:'11px',color: name === activeName ? 'var(--text)' : 'var(--text2)',fontWeight: name === activeName ? 700 : 500,display:'inline-flex',alignItems:'center',gap:'5px'}}>
              <span style={{width:'10px',height:'4px',borderRadius:'2px',background:PISTE_COLORS[i % PISTE_COLORS.length].color}}/>
              {name}{doneToday.has(name) ? ' ✓' : ''}
            </span>
          ))}
        </div>

        {/* État + compteur */}
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'10px'}}>
          <span style={{background:STATUS.bg,color:STATUS.fg,borderRadius:'8px',padding:'6px 10px',fontSize:'12px',fontWeight:'700'}}>
            {STATUS.sym} {state === 'working' && activeName ? activeName : STATUS.label}
          </span>
          <span style={{fontFamily:'var(--mono)',fontSize:'26px',fontWeight:'500',color:'var(--text)'}}>{fmtHM(workedMs)}</span>
        </div>
        <div style={{fontSize:'11px',color:'var(--text3)',textAlign:'right',marginTop:'2px'}}>
          {log?.punched_in
            ? (isDone ? `${format(parseISO(log.punched_in),'HH:mm')} → ${format(parseISO(log.punched_out),'HH:mm')}` : `depuis ${format(parseISO(log.punched_in),'HH:mm')}`)
            : myShift ? `Prévu à ${myShift.start_time?.slice(0,5)}` : ''}
        </div>

        {/* Actions */}
        {state === 'idle' && (
          <button className="pm-cta" onClick={onStart}><i className="ti ti-flag"/>Départ · pointer</button>
        )}
        {isDone && (
          <button className="pm-cta" onClick={onRestart}><i className="ti ti-flag"/>Repartir · repointer</button>
        )}
        {isError && (
          <button className="pm-cta" style={{background:'var(--red)'}} onClick={onStop}><i className="ti ti-pencil"/>Corriger le dépointage</button>
        )}
        {(isWorking || isPaused) && (
          <>
            <button className="pm-cta" onClick={onStop}><i className="ti ti-flag-check"/>Fin de piste · dépointer</button>
            <div style={{display:'grid',gridTemplateColumns: sectorsOn ? '1fr 1fr' : '1fr',gap:'8px',marginTop:'8px'}}>
              <button className="btn btn-s" onClick={onPause} disabled={pauseLoading}>
                <i className={`ti ${isPaused ? 'ti-player-play' : 'ti-coffee'}`}/>{pauseLoading ? '…' : (isPaused ? 'Reprendre' : 'Pause')}
              </button>
              {sectorsOn && (
                <button className="btn btn-s" onClick={onSector} disabled={!isWorking}>
                  <i className="ti ti-route"/>Changer de piste
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Code des pistes = code des états */}
      <div style={{display:'flex',gap:'6px'}}>
        {[
          { sym:'●', label:'En piste', bg:'#E3EFE3', fg:'#3F6B3F', on: state==='working' },
          { sym:'◆', label:'Pause',    bg:'#FBEFD9', fg:'#8A5A12', on: state==='paused' },
          { sym:'▲', label:'Alerte',   bg:'#F6E1DE', fg:'#9A3F33', on: state==='error' },
        ].map(x => (
          <span key={x.label} style={{flex:1,background:x.bg,color:x.fg,borderRadius:'8px',padding:'7px',textAlign:'center',fontSize:'12px',fontWeight: x.on ? 800 : 500,outline: x.on ? `2px solid ${x.fg}` : 'none'}}>
            {x.sym} {x.label}
          </span>
        ))}
      </div>
    </div>
  )
}
