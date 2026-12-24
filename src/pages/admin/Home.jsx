import { useEffect, useState, useRef } from 'react'
import SheetClose from '../../components/SheetClose'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { workedMsOf, loadCurrentLog, punchErrorMessage } from '../../lib/time'
import { useOfflinePunch, getQueue, getLocalLog } from '../../lib/offline'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import FuelButton from '../../components/FuelButton'
import TankLevel from '../../components/TankLevel'
import FleetView from '../../components/FleetView'
import Cockpit from '../../components/Cockpit'
import PisteMap from '../../components/PisteMap'
import LegalPauseNotice from '../../components/LegalPauseNotice'
import { mkIni } from '../../lib/format'

const MAX_MS = 24 * 60 * 60 * 1000

export default function AdminHome() {
  const { profile, company, canSeeStats } = useAuth()
  const [logs, setLogs]     = useState([])
  const [shifts, setShifts] = useState([])
  const [myLog, setMyLog]   = useState(null)
  const [now, setNow]       = useState(Date.now())
  const [toast, setToast]   = useState('')
  const [showDepoint, setShowDepoint] = useState(false)
  const [remark, setRemark] = useState('')
  const [showCodeModal, setShowCodeModal] = useState(false)
  const [codeInput, setCodeInput] = useState('')
  const [codeError, setCodeError] = useState('')
  const [checkingCode, setCheckingCode] = useState(false)
  const [startSector, setStartSector] = useState('')
  const [segments, setSegments] = useState([])
  const fuelRef = useRef(null)
  // Pointage hors réseau : gardé sur le téléphone puis envoyé automatiquement
  const { pending: offlinePending, act } = useOfflinePunch(() => loadData(), msg => showToast(msg))
  const [showSectorModal, setShowSectorModal] = useState(false)
  const [sectorInput, setSectorInput] = useState('')
  const [savingSector, setSavingSector] = useState(false)
  const [zones, setZones] = useState([])
  const [freeInput, setFreeInput] = useState(false)
  const [depointing, setDepointing] = useState(false)
  const [pauseLoading, setPauseLoading] = useState(false)

  const today = format(new Date(), 'yyyy-MM-dd')
  function showToast(msg){ setToast(msg); setTimeout(()=>setToast(''),3200) }
  function fmtH(ms){ const h=Math.floor(ms/3600000); const m=Math.floor((ms%3600000)/60000); return `${h}h${String(m).padStart(2,'0')}` }

  // Message clair selon le type d'erreur — distingue une vraie coupure réseau
  // d'une erreur serveur, pour que la personne sache si réessayer suffit.
  function networkErrorMessage(err) {
    if (!navigator.onLine) return '📡 Pas de connexion internet — réessaie une fois reconnecté'
    if (err?.message?.toLowerCase().includes('fetch') || err?.message?.toLowerCase().includes('network')) {
      return '📡 Connexion instable — réessaie dans quelques secondes'
    }
    return 'Erreur : ' + (err?.message || 'réessaie dans quelques secondes')
  }

  async function loadData() {
    if (!company || !profile) return
    try {
      const [{ data: s }, { data: l }, { data: ml }] = await Promise.all([
        supabase.from('shifts').select('*, profiles!shifts_user_id_fkey(full_name,color_bg,color_fg,poste)')
          .eq('company_id', company.id).eq('shift_date', today),
        supabase.from('time_logs').select('*, profiles!time_logs_user_id_fkey(full_name,color_bg,color_fg)')
          .eq('company_id', company.id).eq('log_date', today),
        loadCurrentLog(profile.id, today).then(data => ({ data })),
      ])
      setShifts(s||[])
      setLogs(l||[])
      setMyLog(getQueue().length && getLocalLog() ? getLocalLog() : ml)
      if (ml?.id) {
        const { data: segs } = await supabase.from('shift_segments')
          .select('*').eq('time_log_id', ml.id).order('started_at')
        setSegments(segs||[])
      } else {
        setSegments([])
      }
    } catch (err) {
      // Un échec de chargement (ex: coupure au démarrage) ne doit pas bloquer l'écran,
      // juste prévenir — les données existantes restent affichées, on peut réessayer.
      showToast(networkErrorMessage(err))
    }
  }

  useEffect(() => {
    loadData()
    const interval = setInterval(() => setNow(Date.now()), 1000)
    const ch = supabase.channel('admin-home-live')
      .on('postgres_changes',{event:'*',schema:'public',table:'time_logs'},loadData)
      .subscribe()
    return () => { clearInterval(interval); supabase.removeChannel(ch) }
  }, [company, profile])

  // ── Timer admin ──
  function getWorkedMs() { return workedMsOf(myLog, now) }
  function fmtMs(ms){ const s=Math.floor(ms/1000); return `${String(Math.floor(s/3600)).padStart(2,'0')}:${String(Math.floor((s%3600)/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}` }

  const workedMs   = getWorkedMs()
  const isError    = myLog?.punched_in && !myLog?.punched_out && (now - new Date(myLog.punched_in).getTime()) >= MAX_MS
  // Liste des secteurs proposés
  useEffect(() => {
    if (!company?.sectors_enabled) return
    supabase.from('sectors').select('*')
      .eq('company_id', company.id)
      .eq('is_active', true)
      .order('name')
      .then(({ data }) => setZones(data || []))
  }, [company])

  const canTypeFree = company?.sector_input_mode !== 'locked'
  const needCode = company?.require_daily_code !== false

  const isDone     = !!myLog?.punched_out
  const isPaused   = !isDone && myLog?.pause_start && !myLog?.pause_end
  const isWorking  = myLog?.punched_in && !myLog?.punched_out && !isPaused && !isError

  function punch() {
    if (isError) { setShowDepoint(true); return }
    if (isWorking || isPaused) { setShowDepoint(true); return }
    startPunchFlow()
  }

  function startPunchFlow() {
    setCodeInput(''); setCodeError(''); setStartSector(''); setFreeInput(false)
    const nc = company?.require_daily_code !== false
    if (!nc && !company?.sectors_enabled) doPunchIn()
    else setShowCodeModal(true)
  }

  async function confirmCodeAndPunchIn() { doPunchIn() }

  async function doPunchIn() {
    if (!profile || !company || checkingCode) return
    setCheckingCode(true); setCodeError('')
    try {
      const nc = company.require_daily_code !== false
      if (nc && !codeInput.trim()) { setCodeError('Entre le code affiché sur place'); setCheckingCode(false); return }
      // Le serveur vérifie le code et crée (ou reprend) le service : rien n'est calculé ici
      const r = await act('in', { code: nc ? codeInput.trim() : null }, myLog)
      if (r.error) throw r.error
      if (r.offline) {
        setMyLog(r.data); setShowCodeModal(false); setCodeInput(''); setStartSector('')
        showToast('📡 Pas de réseau : pointage gardé, envoi automatique')
        return
      }
      const newLog = r.data

      if (newLog && company.sectors_enabled) {
        const { data: resolved } = await supabase.rpc('resolve_sector', {
          p_company_id: company.id,
          p_name: startSector.trim() || 'Général',
          p_mark_pending: company.sector_input_mode === 'validated',
        })
        await supabase.from('shift_segments').insert({
          time_log_id: newLog.id, company_id: company.id, user_id: profile.id,
          sector: resolved || startSector.trim() || 'Général',
          started_at: new Date().toISOString(),
        })
      }

      setShowCodeModal(false); setCodeInput(''); setStartSector('')
      await loadData()
      showToast('Pointé ✅')
    } catch (err) {
      // On garde la modale ouverte : la personne voit l'erreur et peut réessayer
      setCodeError(punchErrorMessage(err))
    } finally {
      setCheckingCode(false)
    }
  }

  function currentOpenSegment() {
    return segments.find(s => !s.ended_at) || null
  }

  async function togglePause() {
    if (!myLog || pauseLoading) return
    setPauseLoading(true)
    const nowIso = new Date().toISOString()
    try {
      if (isPaused) {
        const r = await act('pause', {}, myLog)
        if (r.error) throw r.error
        if (r.offline) { setMyLog(r.data); return }
        if (company?.sectors_enabled) {
          const lastSector = segments[segments.length-1]?.sector || 'Général'
          await supabase.from('shift_segments').insert({
            time_log_id: myLog.id, company_id: company.id, user_id: profile.id,
            sector: lastSector, started_at: nowIso,
          })
        }
      } else {
        const r = await act('pause', {}, myLog)
        if (r.error) throw r.error
        if (r.offline) { setMyLog(r.data); return }
        if (company?.sectors_enabled) {
          const open = currentOpenSegment()
          if (open) await supabase.from('shift_segments').update({ ended_at: nowIso }).eq('id', open.id)
        }
      }
      await loadData()
    } catch (err) {
      showToast(punchErrorMessage(err))
    } finally {
      setPauseLoading(false)
    }
  }

  async function changeSector() {
    if (!myLog || !sectorInput.trim() || savingSector) return
    setSavingSector(true)
    try {
      const nowIso = new Date().toISOString()
      const { data: resolved } = await supabase.rpc('resolve_sector', {
        p_company_id: company.id,
        p_name: sectorInput.trim(),
        p_mark_pending: company.sector_input_mode === 'validated',
      })
      const open = currentOpenSegment()
      if (open) await supabase.from('shift_segments').update({ ended_at: nowIso }).eq('id', open.id)
      const { error } = await supabase.from('shift_segments').insert({
        time_log_id: myLog.id, company_id: company.id, user_id: profile.id,
        sector: resolved || sectorInput.trim(), started_at: nowIso,
      })
      if (error) throw error

      setShowSectorModal(false); setSectorInput(''); setFreeInput(false)
      await loadData()
      showToast('Secteur changé ✅')
    } catch (err) {
      // Modale laissée ouverte pour permettre de réessayer sans tout retaper.
      showToast(networkErrorMessage(err))
    } finally {
      setSavingSector(false)
    }
  }

  async function depoint() {
    if (!myLog || depointing) return
    setDepointing(true)
    try {
      const nowIso = new Date().toISOString()
      if (company?.sectors_enabled) {
        const open = currentOpenSegment()
        if (open) await supabase.from('shift_segments').update({ ended_at: nowIso }).eq('id', open.id)
      }
      // Le serveur ferme le service et calcule les heures nettes
      const r = await act('out', { remark: remark || null }, myLog)
      if (r.error) throw r.error
      if (r.offline) {
        setMyLog(r.data); setShowDepoint(false); setRemark('')
        showToast('📡 Pas de réseau : dépointage gardé, envoi automatique')
        return
      }

      setShowDepoint(false); setRemark('')
      await loadData()
      showToast(isError ? '⚠️ Correction enregistrée' : 'Dépointé ✅')
    } catch (err) {
      // On ne ferme pas la modale : si le dépointage a échoué, mieux vaut que
      // la personne le voie et réessaie plutôt que de croire que c'est fait.
      showToast(punchErrorMessage(err))
    } finally {
      setDepointing(false)
    }
  }

  // Statut UI punch
  let circleClass='pc', icon='ti-clock', label='Pointer'
  if (isError)    { circleClass='pc error'; icon='ti-alert-triangle'; label='Erreur 24h' }
  else if (isDone)   { circleClass='pc done';  icon='ti-player-play';    label='Repointer' }
  else if (isPaused) { circleClass='pc ps';    icon='ti-player-pause';   label='En pause' }
  else if (isWorking){ circleClass='pc in';    icon='ti-clock-check';    label='En cours' }

  const pointed = logs.filter(l=>l.punched_in&&!l.punched_out).length
  const errors  = logs.filter(l=>l.error_24h).length
  const firstName = profile?.full_name?.split(' ')[0]||''
  const dateLabel = format(new Date(),'EEEE d MMMM',{locale:fr})

  function statusBadge(log) {
    if (!log) return <span className="badge bk">Non pointé</span>
    if (log.error_24h) return <span className="badge br">⚠ Erreur</span>
    if (log.punched_out) return <span className="badge bg">Terminé</span>
    if (log.pause_start&&!log.pause_end) return <span className="badge bo">Pause</span>
    if (log.punched_in) return <span className="badge bg">Pointé</span>
    return <span className="badge bk">—</span>
  }

  return (
    <div className="screen">
      <div className="topbar">
        <div style={{width:'30px',height:'30px',borderRadius:'9px',background:'var(--accent)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
          <i className="ti ti-clock-check" style={{fontSize:'15px',color:'#fff'}}/>
        </div>
        <h1>{company?.name||'Pointly'}</h1>
        <span className="badge bb">Admin</span>
      </div>

      <div className="content">
        {company?.theme !== 'mountain' && company?.theme !== 'pistes' && <div style={{fontSize:'14px',color:'var(--text2)'}}>
          Bonjour <strong style={{color:'var(--text)'}}>{firstName}</strong> · {dateLabel}
        </div>}

        {offlinePending > 0 && (
          <div style={{background:'var(--blue-bg)',border:'1px solid var(--blue)',borderRadius:'var(--rs)',padding:'10px 12px',fontSize:'13px',color:'var(--blue-ink)',display:'flex',gap:'10px',alignItems:'center'}}>
            <i className="ti ti-wifi-off" style={{fontSize:'20px'}}/>
            <div><strong>Hors réseau</strong> — {offlinePending} pointage{offlinePending>1?'s':''} gardé{offlinePending>1?'s':''} sur le téléphone avec l'heure exacte. Envoi automatique au retour du réseau.</div>
          </div>
        )}
        <LegalPauseNotice log={myLog} now={now} company={company}/>

        {/* MON POINTAGE ADMIN — thèmes Montagne et Plan des pistes : même écran que les employés */}
        {company?.theme === 'mountain' && (
          <Cockpit
            profile={profile} company={company} log={myLog} now={now} workedMs={workedMs}
            myShift={shifts.find(s => s.user_id === profile?.id)}
            isError={isError} isWorking={isWorking} isPaused={isPaused} isDone={isDone}
            currentSector={currentOpenSegment()?.sector} pauseLoading={pauseLoading}
            onStart={punch} onRestart={startPunchFlow} onStop={()=>setShowDepoint(true)}
            onPause={togglePause}
            onSector={()=>{ setSectorInput(''); setShowSectorModal(true) }}
            onFuel={()=>fuelRef.current?.open()}
            isAdmin chatLink="/admin/chat"
          />
        )}
        {company?.theme === 'pistes' && (
          <PisteMap
            profile={profile} company={company} log={myLog} now={now} workedMs={workedMs}
            myShift={shifts.find(s => s.user_id === profile?.id)}
            isError={isError} isWorking={isWorking} isPaused={isPaused} isDone={isDone}
            currentSector={currentOpenSegment()?.sector} segments={segments} pauseLoading={pauseLoading}
            onStart={punch} onRestart={startPunchFlow} onStop={()=>setShowDepoint(true)}
            onPause={togglePause}
            onSector={()=>{ setSectorInput(''); setShowSectorModal(true) }}
          />
        )}

        {/* MON POINTAGE ADMIN — thèmes Classique, Sauge, Ardoise */}
        {company?.theme !== 'mountain' && company?.theme !== 'pistes' && <div className="card" style={{padding:'16px',textAlign:'center'}}>
          <div style={{fontSize:'12px',color:'var(--text2)',marginBottom:'4px',fontWeight:'600'}}>{company?.theme === 'mountain' ? 'MA CABINE' : 'MON POINTAGE'}</div>
          <div style={{fontSize:'26px',fontWeight:'800',fontVariantNumeric:'tabular-nums',margin:'6px 0',color:isError?'var(--red)':'var(--text)'}}>
            {fmtMs(workedMs)}
          </div>
          <div className={circleClass} onClick={punch}>
            <i className={`ti ${icon} pi`}/>
            <div className="pl">{label}</div>
          </div>
          {(isWorking||isPaused) && !isDone && (
            <div style={{display:'flex',gap:'8px',marginTop:'12px',justifyContent:'center',flexWrap:'wrap'}}>
              <button className={`btn btn-sm ${isPaused?'btn-g':'btn-o'}`} onClick={togglePause} disabled={pauseLoading}>
                <i className={`ti ${isPaused?'ti-play':'ti-player-pause'}`}/>
                {pauseLoading ? '…' : (isPaused?'Reprendre':'Pause')}
              </button>
              {isWorking && company?.sectors_enabled && (
                <button className="btn btn-sm btn-s" onClick={()=>{ setSectorInput(''); setShowSectorModal(true) }}>
                  <i className="ti ti-map-pin"/>{company?.theme === 'mountain' ? 'Changer de piste' : 'Changer de secteur'}
                </button>
              )}
              <button className="btn btn-sm btn-r" onClick={()=>setShowDepoint(true)}>
                <i className="ti ti-player-stop"/>Dépointer
              </button>
            </div>
          )}
          {company?.sectors_enabled && isWorking && currentOpenSegment() && (
            <div style={{marginTop:'10px',fontSize:'12px',color:'var(--text2)'}}>
              📍 {company?.theme === 'mountain' ? 'Piste actuelle' : 'Secteur actuel'} : <strong style={{color:'var(--text)'}}>{currentOpenSegment().sector}</strong> · depuis {format(parseISO(currentOpenSegment().started_at),'HH:mm')}
            </div>
          )}
        </div>}

        {/* Carburant — si l'option est activée */}
        <FuelButton ref={fuelRef} profile={profile} company={company} onToast={showToast} hideTrigger={company?.theme === 'mountain'}/>
        {company?.theme !== 'mountain' && <TankLevel company={company} isAdmin/>}
        {profile?.role === 'admin' && company?.fuel_enabled && company?.fuel_source_mode !== 'station' && (
          <button onClick={()=>fuelRef.current?.open('tank')}
            style={{width:'100%',display:'flex',alignItems:'center',justifyContent:'center',gap:'8px',padding:'14px',border:'none',borderRadius:'var(--r,14px)',background:'var(--red,#C0392B)',color:'#fff',fontSize:'15px',fontWeight:'800',cursor:'pointer'}}>
            <i className="ti ti-droplet-filled" style={{fontSize:'20px'}}/>Remplir la citerne
          </button>
        )}

        {/* Thème Montagne : la flotte en direct (y compris les nuits commencées la veille) */}
        {company?.theme === 'mountain' && <FleetView company={company}/>}

        {/* Historique des secteurs du jour */}
        {company?.sectors_enabled && segments.length > 0 && (
          <div className="card">
            <div className="card-title">{company?.theme === 'mountain' ? 'Mes pistes cette nuit' : company?.theme === 'pistes' ? "Mes pistes aujourd'hui" : "Mes secteurs aujourd'hui"}</div>
            {segments.map(seg => {
              const end = seg.ended_at ? new Date(seg.ended_at).getTime() : now
              const dur = Math.max(0, end - new Date(seg.started_at).getTime())
              return (
                <div key={seg.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:'1px solid var(--border)'}}>
                  <i className="ti ti-map-pin" style={{fontSize:'16px',color:'var(--blue)',flexShrink:0}}/>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'13px',fontWeight:'700'}}>{seg.sector}</div>
                    <div style={{fontSize:'11px',color:'var(--text3)'}}>
                      {format(parseISO(seg.started_at),'HH:mm')} → {seg.ended_at?format(parseISO(seg.ended_at),'HH:mm'):'en cours'}
                    </div>
                  </div>
                  <div style={{fontSize:'12px',fontWeight:'700',color:'var(--text2)'}}>{fmtH(dur)}</div>
                </div>
              )
            })}
          </div>
        )}

        {/* Stats équipe */}
        <div className="sg">
          <div className="sc"><div className="sv" style={{color:'var(--green)'}}>{pointed}</div><div className="sl">Équipe pointée</div></div>
          <div className="sc" style={{cursor:errors>0?'pointer':'default'}}>
            <div className="sv" style={{color:errors>0?'var(--red)':'var(--text2)'}}>{errors}</div>
            <div className="sl">{errors>0?'⚠ Erreurs':'Erreurs'}</div>
          </div>
        </div>

        {/* Alerte erreurs */}
        {errors > 0 && (
          <Link to="/admin/corrections" style={{textDecoration:'none'}}>
            <div style={{background:'var(--red-bg)',border:'1.5px solid var(--red)',borderRadius:'var(--rs)',padding:'12px 14px',display:'flex',alignItems:'center',gap:'10px'}}>
              <i className="ti ti-alert-triangle" style={{fontSize:'20px',color:'var(--red)',flexShrink:0}}/>
              <div style={{flex:1}}>
                <div style={{fontSize:'13px',fontWeight:'700',color:'var(--red)'}}>{errors} oubli{errors>1?'s':''} de dépointage</div>
                <div style={{fontSize:'11px',color:'var(--red-ink)'}}>Corriger →</div>
              </div>
            </div>
          </Link>
        )}

        {/* Live équipe — en thème Montagne, remplacé par la vue flotte */}
        {company?.theme !== 'mountain' && <div className="card">
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'10px'}}>
            <div style={{display:'flex',alignItems:'center',gap:'6px'}}>
              <span className="live-dot"/>
              <span style={{fontSize:'14px',fontWeight:'700'}}>Équipe aujourd'hui</span>
            </div>
            <Link to="/admin/today" style={{textDecoration:'none',fontSize:'12px',color:'var(--text3)'}}>Tout voir →</Link>
          </div>
          {shifts.length===0 && (
            <div style={{fontSize:'13px',color:'var(--text3)',padding:'6px 0'}}>
              Aucun shift planifié — <Link to="/admin/planning" style={{color:'var(--accent)'}}>Ajouter →</Link>
            </div>
          )}
          {shifts.slice(0,5).map(s=>{
            const log = logs.find(l=>l.user_id===s.user_id)
            return (
              <div key={s.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 0',borderBottom:'1px solid var(--border)'}}>
                <div className="av" style={{width:'30px',height:'30px',fontSize:'10px',fontWeight:'700',background:s.profiles?.color_bg||'#E6F1FB',color:s.profiles?.color_fg||'#185FA5'}}>
                  {mkIni(s.profiles?.full_name)}
                </div>
                <div style={{flex:1}}>
                  <div style={{fontSize:'13px',fontWeight:'700'}}>{s.profiles?.full_name?.split(' ')[0]}</div>
                  <div style={{fontSize:'11px',color:'var(--text2)'}}>{s.poste} · {s.start_time?.slice(0,5)}</div>
                </div>
                {statusBadge(log)}
              </div>
            )
          })}
        </div>}

        {/* Actions rapides */}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
          <Link to="/admin/today" style={{textDecoration:'none'}}>
            <div className="card" style={{textAlign:'center',padding:'16px',cursor:'pointer'}}>
              <i className="ti ti-users" style={{fontSize:'26px',color:'var(--green)',display:'block',marginBottom:'6px'}}/>
              <div style={{fontSize:'12px',fontWeight:'700'}}>Qui travaille ?</div>
            </div>
          </Link>
          {canSeeStats && <Link to="/admin/stats" style={{textDecoration:'none'}}>
            <div className="card" style={{textAlign:'center',padding:'16px',cursor:'pointer'}}>
              <i className="ti ti-chart-bar" style={{fontSize:'26px',color:'var(--blue)',display:'block',marginBottom:'6px'}}/>
              <div style={{fontSize:'12px',fontWeight:'700'}}>Statistiques</div>
            </div>
          </Link>}
          <Link to={`/admin/day?date=${format(new Date(),'yyyy-MM-dd')}`} style={{textDecoration:'none'}}>
            <div className="card" style={{textAlign:'center',padding:'16px',cursor:'pointer',border:'1.5px solid var(--blue)'}}>
              <i className="ti ti-timeline" style={{fontSize:'26px',color:'var(--blue)',display:'block',marginBottom:'6px'}}/>
              <div style={{fontSize:'12px',fontWeight:'700',color:'var(--blue)'}}>Timeline du jour</div>
            </div>
          </Link>
          <Link to="/admin/export" style={{textDecoration:'none'}}>
            <div className="card" style={{textAlign:'center',padding:'16px',cursor:'pointer'}}>
              <i className="ti ti-file-type-pdf" style={{fontSize:'26px',color:'var(--red)',display:'block',marginBottom:'6px'}}/>
              <div style={{fontSize:'12px',fontWeight:'700'}}>Export PDF</div>
            </div>
          </Link>
        </div>

        {/* Notif planning */}
        <div style={{background:'var(--green-bg)',border:'1px solid #9FE1CB',borderRadius:'var(--rs)',padding:'12px 14px',display:'flex',alignItems:'center',gap:'10px'}}>
          <i className="ti ti-bell-ringing" style={{fontSize:'20px',color:'var(--green)',flexShrink:0}}/>
          <div style={{flex:1,fontSize:'13px',color:'var(--green-ink)',fontWeight:'600'}}>Planning prêt ? Notifiez l'équipe</div>
          <button className="btn btn-sm btn-g" onClick={()=>showToast('🔜 Notifications push — bientôt disponible')}>Notifier</button>
        </div>
      </div>

      {/* MODAL CODE DE POINTAGE */}
      {showCodeModal && (
        <div className="modal-bg" onClick={()=>setShowCodeModal(false)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{display:'flex',alignItems:'center',gap:'12px',marginBottom:'16px'}}>
              <div style={{width:'46px',height:'46px',borderRadius:'50%',background:'var(--blue-bg)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                <i className="ti ti-shield-lock" style={{fontSize:'22px',color:'var(--blue)'}}/>
              </div>
              <div>
                <div style={{fontSize:'18px',fontWeight:'800'}}>{needCode?'Code de pointage':'Démarrer la journée'}</div>
                <div style={{fontSize:'13px',color:'var(--text2)'}}>{needCode?'Le code affiché sur place':'Choisissez votre secteur de départ'}</div>
              </div>
            </div>
            {needCode && (
              <input
                className="if"
                type="text"
                inputMode="numeric"
                maxLength={4}
                placeholder="····"
                autoFocus
                value={codeInput}
                onChange={e=>{ setCodeInput(e.target.value.replace(/\D/g,'')); setCodeError('') }}
                onKeyDown={e=>{ if(e.key==='Enter') confirmCodeAndPunchIn() }}
                style={{fontSize:'26px',textAlign:'center',letterSpacing:'.3em',fontWeight:'800',marginBottom:'8px'}}
              />
            )}
            {codeError && <div style={{color:'var(--red)',fontSize:'13px',marginBottom:'10px',textAlign:'center'}}>{codeError}</div>}
            {company?.sectors_enabled && (
              <div style={{marginBottom:'10px'}}>
                <div className="il" style={{marginBottom:'7px'}}>Secteur de départ (optionnel)</div>
                {zones.length > 0 && !freeInput && (
                  <div style={{display:'flex',flexWrap:'wrap',gap:'7px',marginBottom:'8px'}}>
                    {zones.map(z=>(
                      <button key={z.id} onClick={()=>setStartSector(startSector===z.name?'':z.name)}
                        style={{border:`1.5px solid ${startSector===z.name?'var(--accent)':'var(--border)'}`,background:startSector===z.name?'var(--accent)':'var(--surface)',color:startSector===z.name?'var(--on-accent)':'var(--text)',borderRadius:'10px',padding:'10px 13px',fontSize:'14px',fontWeight:'700',cursor:'pointer',fontFamily:'inherit'}}>
                        {z.name}
                      </button>
                    ))}
                  </div>
                )}
                {(freeInput || zones.length === 0) && (
                  <input className="if" value={startSector} onChange={e=>setStartSector(e.target.value)} placeholder="Ex: Piste 3, Chantier Nord…"/>
                )}
                {canTypeFree && zones.length > 0 && (
                  <button className="btn btn-s btn-sm" onClick={()=>{ setFreeInput(!freeInput); setStartSector('') }}>
                    <i className={`ti ${freeInput?'ti-list':'ti-plus'}`}/>
                    {freeInput ? 'Choisir dans la liste' : 'Autre secteur'}
                  </button>
                )}
              </div>
            )}
            <button className="btn btn-p" onClick={confirmCodeAndPunchIn} disabled={checkingCode} style={{marginTop:'8px'}}>
              <i className="ti ti-check"/>{checkingCode?'…':(needCode?'Valider et pointer':'Pointer')}
            </button>
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>setShowCodeModal(false)}>Annuler</button>
          </div>
        </div>
      )}

      {/* MODAL CHANGEMENT DE SECTEUR */}
      {showSectorModal && (
        <div className="modal-bg" onClick={()=>setShowSectorModal(false)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{display:'flex',alignItems:'center',gap:'12px',marginBottom:'16px'}}>
              <div style={{width:'46px',height:'46px',borderRadius:'50%',background:'var(--blue-bg)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                <i className="ti ti-map-pin" style={{fontSize:'22px',color:'var(--blue)'}}/>
              </div>
              <div>
                <div style={{fontSize:'18px',fontWeight:'800'}}>Changer de secteur</div>
                <div style={{fontSize:'13px',color:'var(--text2)'}}>Le compteur continue de tourner</div>
              </div>
            </div>
            {zones.length > 0 && !freeInput && (
              <div style={{display:'flex',flexWrap:'wrap',gap:'8px',marginBottom:'14px'}}>
                {zones.map(z=>(
                  <button key={z.id}
                    onClick={()=>{ setSectorInput(z.name); setTimeout(changeSector, 0) }}
                    disabled={savingSector}
                    style={{border:'1.5px solid var(--border)',background:'var(--surface)',borderRadius:'12px',padding:'13px 16px',fontSize:'15px',fontWeight:'700',color:'var(--text)',cursor:'pointer',fontFamily:'inherit'}}>
                    {z.name}
                  </button>
                ))}
              </div>
            )}

            {(freeInput || zones.length === 0) && (
              <div className="iw" style={{marginBottom:'14px'}}>
                <div className="il">Nom du secteur</div>
                <input className="if" autoFocus value={sectorInput} onChange={e=>setSectorInput(e.target.value)}
                  onKeyDown={e=>{ if(e.key==='Enter') changeSector() }}
                  placeholder="Ex: Piste 3, Chantier Nord…"/>
              </div>
            )}

            {canTypeFree && zones.length > 0 && (
              <button className="btn btn-s btn-sm" style={{marginBottom:'12px'}}
                onClick={()=>{ setFreeInput(!freeInput); setSectorInput('') }}>
                <i className={`ti ${freeInput?'ti-list':'ti-plus'}`}/>
                {freeInput ? 'Choisir dans la liste' : 'Autre secteur'}
              </button>
            )}

            {(freeInput || zones.length === 0) && (
              <button className="btn btn-p" onClick={changeSector} disabled={!sectorInput.trim()||savingSector}>
                <i className="ti ti-check"/>{savingSector?'…':'Confirmer le changement'}
              </button>
            )}
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>{ setShowSectorModal(false); setFreeInput(false) }}>Annuler</button>
          </div>
        </div>
      )}

      {/* MODAL DEPOINT */}
      {showDepoint && (
        <div className="modal-bg" onClick={()=>setShowDepoint(false)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{display:'flex',alignItems:'center',gap:'12px',marginBottom:'16px'}}>
              <div style={{width:'46px',height:'46px',borderRadius:'50%',background:'var(--red-bg)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                <i className="ti ti-player-stop" style={{fontSize:'22px',color:'var(--red)'}}/>
              </div>
              <div>
                <div style={{fontSize:'18px',fontWeight:'800'}}>Terminer la journée ?</div>
                <div style={{fontSize:'13px',color:'var(--text2)'}}>Temps travaillé : {fmtH(workedMs)}</div>
              </div>
            </div>
            <textarea className="if" rows="2" placeholder="Remarque optionnelle…" value={remark} onChange={e=>setRemark(e.target.value)} style={{marginBottom:'16px'}}/>
            <button className="btn btn-r" onClick={depoint} disabled={depointing}>
              <i className="ti ti-check"/>{depointing?'…':'Confirmer le dépointage'}
            </button>
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>setShowDepoint(false)}>Annuler</button>
          </div>
        </div>
      )}

      <div className="nav">
        <div className="nav-item active"><i className="ti ti-layout-dashboard"/>Accueil</div>
        <Link to="/admin/planning" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-calendar"/>Planning</div></Link>
        <Link to="/admin/team" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-users"/>Équipe</div></Link>
        <Link to="/admin/chat" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-message-2"/>Chat</div></Link>
        <Link to="/admin/profile" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-user-circle"/>Profil</div></Link>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
