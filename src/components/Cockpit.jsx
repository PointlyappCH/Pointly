import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import { supabase } from '../lib/supabase'
import { getTankLevels, loadFuelTypes, fmtLiters } from '../lib/fuel'

// Accueil employé du thème Montagne : un tableau de bord de cabine de dameuse.
// Toute la logique (pointer, pause, secteur, dépointer) reste dans la page d'accueil :
// ce composant ne fait qu'afficher l'état et appeler les actions reçues en props.

// Étiquette courte d'une jauge : DSL pour diesel, ADB pour AdBlue, sinon les 3 premières lettres
function gaugeLabel(name = '') {
  const n = name.toLowerCase()
  if (n.includes('diesel') || n.includes('gazole')) return 'DSL'
  if (n.includes('adblue')) return 'ADB'
  if (n.includes('essence') || n.includes('benzin')) return 'ESS'
  return name.slice(0, 3).toUpperCase()
}

function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`
}

// Vue de dessus de la machine : les éléments actifs s'allument, comme sur un terminal de cabine
function Machine({ state, pisteLabel }) {
  const working = state === 'working'
  const paused  = state === 'paused'
  const error   = state === 'error'
  const onShift = working || paused
  const ORANGE = '#E8963F', TEAL = '#3E7A83', RED = '#E25C4F', OFF = '#232A33', EDGE = '#4A5563', DIM = '#66717F'

  const blade = error ? RED : working ? ORANGE : OFF
  const cab   = error ? RED : onShift ? TEAL : OFF
  const pause = paused ? ORANGE : OFF

  return (
    <svg viewBox="0 0 220 150" width="100%" role="img" aria-label="Vue de la machine, éléments actifs en couleur" style={{display:'block'}}>
      <rect x="0" y="0" width="220" height="150" fill="#141920" rx="8"/>
      <text x="110" y="12" textAnchor="middle" fill={working ? '#F2B36A' : DIM} fontSize="9" fontFamily="DM Mono, monospace" letterSpacing="1">
        {error ? 'DÉPOINTAGE MANQUANT' : working ? (pisteLabel || 'EN PISTE').toUpperCase() : paused ? 'EN PAUSE' : 'MOTEUR COUPÉ'}
      </text>
      <path d="M30 18 L190 18 L178 34 L42 34 Z" fill={blade} stroke={working||error ? 'none' : EDGE}/>
      <rect x="52" y="40" width="24" height="78" rx="5" fill="#2A313B" stroke={EDGE}/>
      <rect x="144" y="40" width="24" height="78" rx="5" fill="#2A313B" stroke={EDGE}/>
      {[48,60,72,84,96,108].map(y => (
        <g key={y}><line x1="52" y1={y} x2="76" y2={y} stroke="#1A1F26"/><line x1="144" y1={y} x2="168" y2={y} stroke="#1A1F26"/></g>
      ))}
      <rect x="82" y="44" width="56" height="34" rx="4" fill={cab} stroke={onShift||error ? 'none' : EDGE}/>
      <text x="110" y="65" textAnchor="middle" fill={onShift||error ? '#E6F2F3' : DIM} fontSize="9" fontFamily="DM Mono, monospace">CABINE</text>
      <rect x="82" y="82" width="56" height="34" rx="4" fill={OFF} stroke={EDGE}/>
      <text x="110" y="102" textAnchor="middle" fill={DIM} fontSize="8" fontFamily="DM Mono, monospace">MOTEUR</text>
      <rect x="60" y="124" width="100" height="16" rx="3" fill={pause} stroke={paused ? 'none' : EDGE}/>
      <text x="110" y="135" textAnchor="middle" fill={paused ? '#24160A' : DIM} fontSize="8" fontFamily="DM Mono, monospace">PAUSE</text>
      {onShift && <circle cx="110" cy="40" r="3" fill={ORANGE}><animate attributeName="opacity" values="1;.2;1" dur="1.4s" repeatCount="indefinite"/></circle>}
    </svg>
  )
}

export default function Cockpit({
  profile, company, log, myShift, now, workedMs,
  isError, isWorking, isPaused, isDone,
  currentSector, pauseLoading,
  onStart, onRestart, onStop, onPause, onSector, onFuel,
  isAdmin = false, chatLink = '/emp/chat',
}) {
  const [machine, setMachine] = useState('')
  const [tanks, setTanks]     = useState([])
  const [levels, setLevels]   = useState({})

  const fuelOn   = !!company?.fuel_enabled
  const tanksOn  = fuelOn && company?.fuel_source_mode !== 'station'
  const sectorsOn = !!company?.sectors_enabled

  // Machine : la dernière utilisée par cette personne pour un plein
  useEffect(() => {
    if (!profile || !fuelOn) return
    supabase.from('fuel_logs').select('vehicle_name').eq('user_id', profile.id).eq('kind', 'vehicle')
      .order('filled_at', { ascending: false }).limit(1)
      .then(({ data }) => setMachine(data?.[0]?.vehicle_name || ''))
  }, [profile, fuelOn])

  // Jauges des citernes, mises à jour quand quelqu'un fait le plein
  useEffect(() => {
    if (!company || !tanksOn) return
    const load = async () => {
      const t = await loadFuelTypes(company)
      setTanks(t.filter(x => x.start_liters != null))
      setLevels(await getTankLevels(company, t))
    }
    load()
    const ch = supabase.channel('cockpit-tanks-' + (profile?.id || ''))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fuel_logs' }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [company, tanksOn])

  const state = isError ? 'error' : isWorking ? 'working' : isPaused ? 'paused' : isDone ? 'done' : 'idle'
  const onShift = isWorking || isPaused
  const firstName = profile?.full_name?.split(' ')[0] || ''
  const hour = new Date(now).getHours()
  const night = hour >= 18 || hour < 6

  const alerts = tanks.filter(t => t.alert_liters != null && levels[t.id] != null && levels[t.id] <= Number(t.alert_liters))

  const buttons = [
    sectorsOn && { key:'piste', icon:'ti-shovel', label:'Piste', on:isWorking, disabled:!isWorking, action:onSector },
    { key:'pause', icon:isPaused ? 'ti-player-play' : 'ti-coffee', label:pauseLoading ? '…' : (isPaused ? 'Reprendre' : 'Pause'), on:isPaused, disabled:!onShift || pauseLoading, action:onPause },
    fuelOn && { key:'plein', icon:'ti-gas-station', label:'Plein', action:onFuel },
    { key:'radio', icon:'ti-antenna', label:'Radio', link:chatLink },
  ].filter(Boolean)

  return (
    <div className="ck">
      {/* Bandeau supérieur */}
      <div className="ck-bar">
        <span>{onShift && <span className="ck-beacon"/>} {(machine || company?.name || 'POINTLY').toUpperCase()}</span>
        <span>{format(new Date(now), 'EEE d MMM', { locale: fr }).toUpperCase()}</span>
        <span>{format(new Date(now), 'HH:mm')}</span>
      </div>

      {(state === 'idle' || state === 'done') && (
        <div style={{color:'var(--text)',fontSize:'16px',fontWeight:'700',padding:'2px 2px 0'}}>
          Salut {firstName}.
          <div style={{fontSize:'13px',color:'var(--text2)',fontWeight:'500'}}>
            {state === 'done' ? 'Machine au garage. Bien joué.' : night ? 'Bon damage cette nuit.' : 'Bonne journée sur les pistes.'}
          </div>
        </div>
      )}

      {/* La machine */}
      <div className="ck-scr" style={{padding:'6px'}}>
        <Machine state={state} pisteLabel={currentSector}/>
      </div>

      {/* Compteur + jauges */}
      <div style={{display:'flex',gap:'8px',alignItems:'stretch'}}>
        <div className="ck-scr" style={{flex:1,textAlign:'center',display:'flex',flexDirection:'column',justifyContent:'center',background:'var(--ink)'}}>
          <div className="ck-cap">HEURES DE SERVICE</div>
          <div className={`ck-counter ${onShift ? 'on' : ''}`} style={isError ? {color:'var(--red)'} : undefined}>{fmtClock(workedMs)}</div>
          <div style={{fontSize:'11px',color:'var(--text3)',marginTop:'2px'}}>
            {log?.punched_in
              ? (isDone
                  ? `${format(parseISO(log.punched_in),'HH:mm')} → ${format(parseISO(log.punched_out),'HH:mm')}`
                  : `depuis ${format(parseISO(log.punched_in),'HH:mm')}`)
              : myShift
                ? `Prévu ${myShift.start_time?.slice(0,5)}${myShift.end_time ? ' → '+myShift.end_time.slice(0,5) : ''}${myShift.poste ? ' · '+myShift.poste : ''}`
                : 'Moteur coupé'}
          </div>
        </div>
        {tanksOn && tanks.length > 0 && (
          <div className="ck-gauges">
            {tanks.slice(0, 3).map(t => {
              const lvl = levels[t.id]
              const cap = Number(t.capacity) || null
              const alert = t.alert_liters != null && lvl != null && lvl <= Number(t.alert_liters)
              const pct = cap && lvl != null ? Math.max(0, Math.min(100, lvl / cap * 100)) : (lvl != null && lvl > 0 ? 50 : 0)
              return (
                <div key={t.id} className={`ck-scr ck-gauge ${alert ? 'alert' : ''}`} title={`${t.name} ≈ ${fmtLiters(lvl)} L`}>
                  <div className="tube"><div style={{height: pct+'%', background: alert ? 'var(--red)' : 'var(--accent)'}}/></div>
                  <span className="lbl">{gaugeLabel(t.name)}</span>
                  <span style={{fontSize:'9px',fontFamily:'var(--mono)',color: alert ? 'var(--red)' : 'var(--text3)'}}>{fmtLiters(lvl)}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {alerts.length > 0 && (
        <div style={{fontSize:'12px',color:'var(--red-ink)',background:'var(--red-bg)',border:'1px solid #6B2D27',borderRadius:'9px',padding:'7px 10px'}}>
          <i className="ti ti-alert-triangle"/> {alerts.map(t=>t.name).join(' et ')} bas — {isAdmin ? 'pensez à commander' : 'prévenez votre responsable'}
        </div>
      )}

      {/* Démarrage : la clé */}
      {state === 'idle' && (
        <>
          <button className="ck-key" onClick={onStart} aria-label="Démarrer le service">
            <i className="ti ti-key"/>CONTACT
          </button>
          <div style={{fontSize:'12px',color:'var(--text3)',textAlign:'center'}}>Tourne la clé pour démarrer ton service</div>
        </>
      )}

      {/* Boutons de cabine */}
      {state !== 'idle' && (
        <div className="ck-grid" style={{gridTemplateColumns:`repeat(${buttons.length}, 1fr)`}}>
          {buttons.map(b => b.link ? (
            <Link key={b.key} to={b.link} className="ck-btn"><i className={`ti ${b.icon}`}/>{b.label}</Link>
          ) : (
            <button key={b.key} className={`ck-btn ${b.on ? 'on' : ''}`} onClick={b.action} disabled={b.disabled}>
              <i className={`ti ${b.icon}`}/>{b.label}
            </button>
          ))}
        </div>
      )}
      {state === 'idle' && fuelOn && (
        <button className="ck-btn" onClick={onFuel} style={{flexDirection:'row',gap:'8px',padding:'11px'}}>
          <i className="ti ti-gas-station" style={{fontSize:'18px'}}/>Faire le plein
        </button>
      )}

      {/* Action principale */}
      {onShift && (
        <button className="ck-stop" onClick={onStop}><i className="ti ti-power"/>Arrêt moteur · fin de service</button>
      )}
      {isError && (
        <button className="ck-stop" onClick={onStop}><i className="ti ti-pencil"/>Corriger le dépointage</button>
      )}
      {isDone && (
        <button className="ck-btn" onClick={onRestart} style={{flexDirection:'row',gap:'8px',padding:'11px',color:'var(--accent)',borderColor:'var(--accent)'}}>
          <i className="ti ti-key" style={{fontSize:'18px'}}/>Redémarrer un service
        </button>
      )}
    </div>
  )
}
