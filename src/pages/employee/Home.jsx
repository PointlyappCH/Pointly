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
import Cockpit from '../../components/Cockpit'
import PisteMap from '../../components/PisteMap'
import LegalPauseNotice from '../../components/LegalPauseNotice'

const MAX_MS = 24 * 60 * 60 * 1000

export default function EmpHome() {
  const { profile, company } = useAuth()
  const [log, setLog]         = useState(null)
  const [myShift, setMyShift] = useState(null)
  const [now, setNow]         = useState(Date.now())
  const [toast, setToast]     = useState('')
  const [showDepoint, setShowDepoint] = useState(false)
  const [remark, setRemark]   = useState('')
  const [pendingExchanges, setPendingExchanges] = useState(0)
  const [showCodeModal, setShowCodeModal] = useState(false)
  const [codeInput, setCodeInput] = useState('')
  const [codeError, setCodeError] = useState('')
  const [checkingCode, setCheckingCode] = useState(false)
  const [startSector, setStartSector] = useState('')
  const [segments, setSegments] = useState([])
  const [showSectorModal, setShowSectorModal] = useState(false)
  const [sectorInput, setSectorInput] = useState('')
  const [savingSector, setSavingSector] = useState(false)
  const [zones, setZones] = useState([])
  const [freeInput, setFreeInput] = useState(false)
  const [depointing, setDepointing] = useState(false)
  const [pauseLoading, setPauseLoading] = useState(false)
  const fuelRef = useRef(null)
  // Pointage hors réseau : gardé sur le téléphone puis envoyé automatiquement
  const { pending: offlinePending, act } = useOfflinePunch(() => loadLog(), msg => showToast(msg))

  const today = format(new Date(), 'yyyy-MM-dd')
  const dateLabel = format(new Date(), "EEEE d MMMM", { locale: fr })
  const firstName = profile?.full_name?.split(' ')[0] || ''

  function showToast(msg){ setToast(msg); setTimeout(()=>setToast(''),3200) }
  function mkIni(n=''){ const p=n.trim().split(' '); return((p[0]||'').substring(0,2)+(p[1]||'').substring(0,1)).toUpperCase() }

  // Message clair selon le type d'erreur — distingue une vraie coupure réseau
  // d'une erreur serveur, pour que la personne sache si réessayer suffit.
  function networkErrorMessage(err) {
    if (!navigator.onLine) return '📡 Pas de connexion internet — réessaie une fois reconnecté'
    if (err?.message?.toLowerCase().includes('fetch') || err?.message?.toLowerCase().includes('network')) {
      return '📡 Connexion instable — réessaie dans quelques secondes'
    }
    return 'Erreur : ' + (err?.message || 'réessaie dans quelques secondes')
  }

  async function loadLog() {
    if (!profile || !company) return
    try {
      const [{ data: l }, { data: s }, { data: ex }] = await Promise.all([
        loadCurrentLog(profile.id, today).then(data => ({ data })),
        supabase.from('shifts').select('*').eq('user_id', profile.id).eq('shift_date', today).maybeSingle(),
        supabase.from('exchanges').select('id').eq('target_id', profile.id).eq('status','pending'),
      ])
      setLog(getQueue().length && getLocalLog() ? getLocalLog() : l); setMyShift(s); setPendingExchanges((ex||[]).length)
      if (l?.id) {
        const { data: segs } = await supabase.from('shift_segments')
          .select('*').eq('time_log_id', l.id).order('started_at')
        setSegments(segs||[])
      } else {
        setSegments([])
      }
    } catch (err) {
      // Un échec de chargement (ex: coupure au démarrage) ne doit pas bloquer l'écran —
      // les données déjà affichées restent visibles, on peut réessayer plus tard.
      showToast(networkErrorMessage(err))
    }
  }

  useEffect(() => {
    loadLog()
    const iv = setInterval(() => setNow(Date.now()), 1000)
    const ch = supabase.channel('emp-home-'+profile?.id)
      .on('postgres_changes',{event:'*',schema:'public',table:'time_logs'},loadLog)
      .subscribe()
    return () => { clearInterval(iv); supabase.removeChannel(ch) }
  }, [profile, company])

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
  const mt = company?.theme === 'mountain'   // thème Montagne : cockpit + vocabulaire de cabine
  const pm = company?.theme === 'pistes'     // thème Plan des pistes : plan de montagne
  const fixedPause = company?.pause_mode === 'fixed' // pause déduite automatiquement, pas de bouton
  const needCode = company?.require_daily_code !== false

  function getWorkedMs() { return workedMsOf(log, now) }

  function fmtHM(ms){ const s=Math.floor(ms/1000); return `${Math.floor(s/3600)}h${String(Math.floor((s%3600)/60)).padStart(2,'0')}` }

  const workedMs   = getWorkedMs()
  const isError    = log?.punched_in && !log?.punched_out && (now - new Date(log.punched_in).getTime()) >= MAX_MS
  const isDone     = !!log?.punched_out
  const isPaused   = !isDone && log?.pause_start && !log?.pause_end
  const isWorking  = log?.punched_in && !log?.punched_out && !isPaused && !isError

  function punch() {
    if (!profile || !company) return
    if (isError) { setShowDepoint(true); return }
    if (isWorking || isPaused) { setShowDepoint(true); return }
    startPunchFlow()
  }

  // Modal si un code est exigé ou si un secteur peut être choisi, sinon pointage direct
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
      const r = await act('in', { code: nc ? codeInput.trim() : null }, log)
      if (r.error) throw r.error
      if (r.offline) {
        setLog(r.data); setShowCodeModal(false); setCodeInput(''); setStartSector('')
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
      await loadLog()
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
    if (!log || pauseLoading) return
    setPauseLoading(true)
    const nowIso = new Date().toISOString()
    try {
      if (isPaused) {
        const r = await act('pause', {}, log)
        if (r.error) throw r.error
        if (r.offline) { setLog(r.data); return }
        if (company?.sectors_enabled) {
          const lastSector = segments[segments.length-1]?.sector || 'Général'
          await supabase.from('shift_segments').insert({
            time_log_id: log.id, company_id: company.id, user_id: profile.id,
            sector: lastSector, started_at: nowIso,
          })
        }
      } else {
        const r = await act('pause', {}, log)
        if (r.error) throw r.error
        if (r.offline) { setLog(r.data); return }
        if (company?.sectors_enabled) {
          const open = currentOpenSegment()
          if (open) await supabase.from('shift_segments').update({ ended_at: nowIso }).eq('id', open.id)
        }
      }
      await loadLog()
    } catch (err) {
      showToast(punchErrorMessage(err))
    } finally {
      setPauseLoading(false)
    }
  }

  async function changeSector() {
    if (!log || !sectorInput.trim() || savingSector) return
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
        time_log_id: log.id, company_id: company.id, user_id: profile.id,
        sector: resolved || sectorInput.trim(), started_at: nowIso,
      })
      if (error) throw error

      setShowSectorModal(false); setSectorInput(''); setFreeInput(false)
      await loadLog()
      showToast('Secteur changé ✅')
    } catch (err) {
      // Modale laissée ouverte pour permettre de réessayer sans tout retaper.
      showToast(networkErrorMessage(err))
    } finally {
      setSavingSector(false)
    }
  }

  async function depoint() {
    if (!log || depointing) return
    setDepointing(true)
    try {
      const nowIso = new Date().toISOString()
      if (company?.sectors_enabled) {
        const open = currentOpenSegment()
        if (open) await supabase.from('shift_segments').update({ ended_at: nowIso }).eq('id', open.id)
      }
      // Le serveur ferme le service et calcule les heures nettes
      const r = await act('out', { remark: remark || null }, log)
      if (r.error) throw r.error
      if (r.offline) {
        setLog(r.data); setShowDepoint(false); setRemark('')
        showToast('📡 Pas de réseau : dépointage gardé, envoi automatique')
        return
      }

      setShowDepoint(false); setRemark('')
      await loadLog()
      showToast(isError ? '⚠️ Correction enregistrée' : 'Dépointé ✅')
    } catch (err) {
      // On ne ferme pas la modale : si le dépointage a échoué, mieux vaut que
      // la personne le voie et réessaie plutôt que de croire que c'est fait.
      showToast(punchErrorMessage(err))
    } finally {
      setDepointing(false)
    }
  }

  return (
    <div className="screen">
      <div className="topbar">
        <div style={{width:'30px',height:'30px',borderRadius:'9px',background:'var(--accent)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
          <i className="ti ti-clock-check" style={{fontSize:'15px',color:'#fff'}}/>
        </div>
        <h1>Mon espace</h1>
        {pendingExchanges > 0 && <span className="badge bo">{pendingExchanges} échange{pendingExchanges>1?'s':''}</span>}
      </div>

      <div className="content">
        {!mt && !pm && <div style={{fontSize:'14px',color:'var(--text2)'}}>
          Bonjour <strong style={{color:'var(--text)'}}>{firstName}</strong> · {dateLabel}
        </div>}

        {/* Oubli de dépointage */}
        {isError && (
          <div className="punch-alert">
            <i className="ti ti-alert-triangle"/>
            <div style={{flex:1}}>
              Dépointage oublié — compteur arrêté après 24h.
              <button className="btn btn-r btn-sm" style={{marginTop:'8px'}} onClick={()=>setShowDepoint(true)}>
                <i className="ti ti-pencil"/>Corriger
              </button>
            </div>
          </div>
        )}

        {/* Shift du jour */}
        {myShift && (
          <Link to={`/emp/day?date=${today}`} style={{textDecoration:'none'}}>
            <div style={{background:'var(--blue-bg)',border:'1px solid var(--blue)',borderRadius:'var(--rs)',padding:'10px 14px',display:'flex',alignItems:'center',gap:'10px'}}>
              <i className="ti ti-calendar-event" style={{fontSize:'20px',color:'var(--blue)',flexShrink:0}}/>
              <div style={{flex:1}}>
                <div style={{fontSize:'13px',fontWeight:'700',color:'var(--blue)'}}>{myShift.poste}</div>
                <div style={{fontSize:'12px',color:'var(--blue)',opacity:.8}}>
                  {myShift.start_time?.slice(0,5)} → {myShift.end_time?.slice(0,5)||'fin au dépointage'} · Voir ma journée →
                </div>
              </div>
            </div>
          </Link>
        )}

        {offlinePending > 0 && (
          <div style={{background:'var(--blue-bg)',border:'1px solid var(--blue)',borderRadius:'var(--rs)',padding:'10px 12px',fontSize:'13px',color:'var(--blue-ink)',display:'flex',gap:'10px',alignItems:'center'}}>
            <i className="ti ti-wifi-off" style={{fontSize:'20px'}}/>
            <div><strong>Hors réseau</strong> — {offlinePending} pointage{offlinePending>1?'s':''} gardé{offlinePending>1?'s':''} sur le téléphone avec l'heure exacte. Envoi automatique au retour du réseau.</div>
          </div>
        )}
        {/* Rappel des pauses obligatoires (art. 15 LTr) */}
        <LegalPauseNotice log={log} now={now} company={company}/>
        {fixedPause && (isWorking || isPaused) && (
          <div style={{fontSize:'12px',color:'var(--text2)',textAlign:'center'}}>
            <i className="ti ti-coffee"/> Si ta pause fait moins de 30 min, 30 min seront déduites au dépointage (service de plus de 5 h 30)
          </div>
        )}

        {/* ═══ POINTAGE — thème Montagne : cockpit ═══ */}
        {mt && (
          <Cockpit
            profile={profile} company={company} log={log} myShift={myShift} now={now} workedMs={workedMs}
            isError={isError} isWorking={isWorking} isPaused={isPaused} isDone={isDone}
            currentSector={currentOpenSegment()?.sector} pauseLoading={pauseLoading}
            onStart={punch} onRestart={startPunchFlow} onStop={()=>setShowDepoint(true)}
            onPause={togglePause}
            onSector={()=>{ setSectorInput(''); setShowSectorModal(true) }}
            onFuel={()=>fuelRef.current?.open()}
          />
        )}

        {/* ═══ POINTAGE — thème Plan des pistes ═══ */}
        {pm && (
          <PisteMap
            profile={profile} company={company} log={log} myShift={myShift} now={now} workedMs={workedMs}
            isError={isError} isWorking={isWorking} isPaused={isPaused} isDone={isDone}
            currentSector={currentOpenSegment()?.sector} segments={segments} pauseLoading={pauseLoading}
            onStart={punch} onRestart={startPunchFlow} onStop={()=>setShowDepoint(true)}
            onPause={togglePause}
            onSector={()=>{ setSectorInput(''); setShowSectorModal(true) }}
          />
        )}

        {/* ═══ POINTAGE — thèmes Classique, Sauge, Ardoise ═══ */}
        {!mt && !pm && <div className={`punch ${isError ? 'punch-error' : isWorking||isPaused ? 'punch-live' : isDone ? 'punch-done' : 'punch-idle'}`}>

          {/* En-tête d'état */}
          {isError && <div className="punch-eyebrow">Dépointage manquant</div>}
          {!isError && isWorking && (
            <div className="punch-eyebrow">
              Depuis {format(parseISO(log.punched_in),'HH:mm')}
            </div>
          )}
          {!isError && isPaused && <div className="punch-eyebrow">En pause</div>}
          {!isError && isDone && <div className="punch-eyebrow">Journée terminée</div>}
          {!isError && !isWorking && !isPaused && !isDone && <div className="punch-eyebrow">{dateLabel}</div>}

          {/* Compteur */}
          <div className="punch-time">{fmtHM(workedMs)}</div>

          {/* Sous-titre */}
          {isDone && log?.punched_in && (
            <div className="punch-note">
              {format(parseISO(log.punched_in),'HH:mm')} → {format(parseISO(log.punched_out),'HH:mm')}
            </div>
          )}
          {!isWorking && !isPaused && !isDone && (
            <div className="punch-note">Pas encore pointé</div>
          )}

          {/* Timeline des secteurs */}
          {company?.sectors_enabled && segments.length > 0 && (isWorking||isPaused) && (
            <div className="seg-rail">
              {segments.map(seg => {
                const end = seg.ended_at ? new Date(seg.ended_at).getTime() : now
                const dur = Math.max(0, end - new Date(seg.started_at).getTime())
                return (
                  <div key={seg.id} className={`seg-row ${seg.ended_at ? 'past' : ''}`}>
                    <span className="seg-name">{seg.sector}</span>
                    <span className="seg-time">{fmtHM(dur)}</span>
                  </div>
                )
              })}
            </div>
          )}

          {/* Action principale */}
          {!isWorking && !isPaused && !isDone && !isError && (
            <button className="punch-cta punch-cta-start" onClick={punch}>
              <i className="ti ti-player-play"/>Pointer
            </button>
          )}
          {isDone && (
            <button className="punch-cta punch-cta-start" onClick={startPunchFlow}>
              <i className="ti ti-player-play"/>Repointer
            </button>
          )}
          {isError && (
            <button className="punch-cta punch-cta-stop" onClick={()=>setShowDepoint(true)}>
              <i className="ti ti-pencil"/>Corriger
            </button>
          )}
          {(isWorking||isPaused) && (
            <>
              <button className="punch-cta punch-cta-stop" onClick={()=>setShowDepoint(true)}>
                <i className="ti ti-player-stop"/>Dépointer
              </button>
              <div className="punch-actions">
                <button className="punch-act" onClick={togglePause} disabled={pauseLoading}>
                  <i className={`ti ${isPaused?'ti-player-play':'ti-player-pause'}`}/>
                  {pauseLoading ? '…' : (isPaused?'Reprendre':'Pause')}
                </button>
                {company?.sectors_enabled ? (
                  <button className="punch-act" onClick={()=>{ setSectorInput(''); setShowSectorModal(true) }}>
                    <i className="ti ti-map-pin"/>Secteur
                  </button>
                ) : (
                  <Link to="/emp/planning" style={{textDecoration:'none'}}>
                    <button className="punch-act" style={{width:'100%'}}>
                      <i className="ti ti-calendar"/>Planning
                    </button>
                  </Link>
                )}
              </div>
            </>
          )}
        </div>}

        {/* Carburant — si l'option est activée (en Montagne, le bouton est dans le cockpit) */}
        <FuelButton ref={fuelRef} profile={profile} company={company} onToast={showToast} hideTrigger={mt}/>
        {!mt && <TankLevel company={company}/>}

        {/* Secteurs du jour — après dépointage */}
        {company?.sectors_enabled && segments.length > 0 && isDone && (
          <div className="card">
            <div className="card-title">Secteurs aujourd'hui</div>
            {segments.map(seg => {
              const end = seg.ended_at ? new Date(seg.ended_at).getTime() : now
              const dur = Math.max(0, end - new Date(seg.started_at).getTime())
              return (
                <div key={seg.id} style={{display:'flex',alignItems:'baseline',justifyContent:'space-between',gap:'10px',padding:'7px 0',borderBottom:'1px solid var(--border)'}}>
                  <div>
                    <div style={{fontSize:'13px',fontWeight:'700'}}>{seg.sector}</div>
                    <div style={{fontSize:'11px',color:'var(--text3)',fontFamily:'var(--mono)'}}>
                      {format(parseISO(seg.started_at),'HH:mm')} → {seg.ended_at?format(parseISO(seg.ended_at),'HH:mm'):'en cours'}
                    </div>
                  </div>
                  <div style={{fontSize:'13px',fontWeight:'700',color:'var(--text2)',fontFamily:'var(--mono)'}}>{fmtHM(dur)}</div>
                </div>
              )
            })}
          </div>
        )}

        {/* Stats */}
        <div className="sg">
          <div className="sc"><div className="sv">{fmtHM(workedMs)}</div><div className="sl">Aujourd'hui</div></div>
          <div className="sc"><div className="sv">{profile?.h_due==null?'—':profile.h_due+'h'}</div><div className="sl">{profile?.h_due==null?'Sans h. fixes':'Dues/mois'}</div></div>
        </div>

        {/* Raccourcis */}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
          <Link to="/emp/planning" style={{textDecoration:'none'}}>
            <div className="card" style={{textAlign:'center',padding:'16px',cursor:'pointer'}}>
              <i className="ti ti-calendar" style={{fontSize:'26px',color:'var(--blue)',display:'block',marginBottom:'6px'}}/>
              <div style={{fontSize:'12px',fontWeight:'700'}}>Mon planning</div>
            </div>
          </Link>
          <Link to="/emp/exchanges" style={{textDecoration:'none'}}>
            <div className="card" style={{textAlign:'center',padding:'16px',cursor:'pointer',position:'relative'}}>
              <i className="ti ti-arrows-exchange" style={{fontSize:'26px',color:'var(--orange)',display:'block',marginBottom:'6px'}}/>
              <div style={{fontSize:'12px',fontWeight:'700'}}>Échanges</div>
              {pendingExchanges>0 && <span style={{position:'absolute',top:'8px',right:'8px',background:'var(--red)',color:'#fff',fontSize:'10px',fontWeight:'700',width:'18px',height:'18px',borderRadius:'50%',display:'flex',alignItems:'center',justifyContent:'center'}}>{pendingExchanges}</span>}
            </div>
          </Link>
        </div>
      </div>

      {/* MODAL CODE DE POINTAGE */}
      {showCodeModal && (
        <div className="modal-bg" onClick={()=>setShowCodeModal(false)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{display:'flex',alignItems:'center',gap:'12px',marginBottom:'16px'}}>
              <div style={{width:'46px',height:'46px',borderRadius:'50%',background:'var(--blue-bg)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                <i className={`ti ${needCode?'ti-shield-lock':'ti-map-pin'}`} style={{fontSize:'22px',color:'var(--blue)'}}/>
              </div>
              <div>
                <div style={{fontSize:'18px',fontWeight:'800'}}>{needCode?(mt?'Code moteur du jour':'Code de pointage'):(mt?'Démarrer le service':'Démarrer la journée')}</div>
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
                <div className="il" style={{marginBottom:'7px'}}>{(mt||pm)?'Piste de départ (optionnel)':'Secteur de départ (optionnel)'}</div>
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
                <div style={{fontSize:'18px',fontWeight:'800'}}>{(mt||pm)?'Changer de piste':'Changer de secteur'}</div>
                <div style={{fontSize:'13px',color:'var(--text2)'}}>Le compteur continue de tourner</div>
              </div>
            </div>
            {/* Choix rapide dans la liste */}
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

            {/* Saisie libre */}
            {(freeInput || zones.length === 0) && (
              <div className="iw" style={{marginBottom:'14px'}}>
                <div className="il">Nom du secteur</div>
                <input className="if" autoFocus value={sectorInput} onChange={e=>setSectorInput(e.target.value)}
                  onKeyDown={e=>{ if(e.key==='Enter') changeSector() }}
                  placeholder="Ex: Piste 3, Chantier Nord…"/>
              </div>
            )}

            {/* Basculer entre liste et saisie libre */}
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
                <div style={{fontSize:'18px',fontWeight:'800'}}>{mt?'Couper le moteur ?':'Terminer la journée ?'}</div>
                <div style={{fontSize:'13px',color:'var(--text2)'}}>{mt?'Heures de service':'Temps travaillé'} : {fmtHM(workedMs)}</div>
              </div>
            </div>
            <textarea className="if" rows="2" placeholder="Remarque optionnelle…" value={remark} onChange={e=>setRemark(e.target.value)} style={{marginBottom:'16px'}}/>
            <button className="btn btn-r" onClick={depoint} disabled={depointing}>
              <i className="ti ti-check"/>{depointing?'…':(mt?'Fin de service':'Confirmer le dépointage')}
            </button>
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>setShowDepoint(false)}>Annuler</button>
          </div>
        </div>
      )}

      <div className="nav">
        <div className="nav-item active"><i className="ti ti-layout-dashboard"/>Accueil</div>
        <Link to="/emp/planning" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-calendar"/>Planning</div></Link>
        <Link to="/emp/dispo" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-adjustments"/>Dispos</div></Link>
        <Link to="/emp/chat" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-message-2"/>Chat</div></Link>
        <Link to="/emp/profile" style={{textDecoration:'none',flex:1}}><div className="nav-item" style={{position:'relative'}}>
          <i className="ti ti-user-circle"/>Profil
        </div></Link>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
