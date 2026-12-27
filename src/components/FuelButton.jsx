import { useEffect, useState, forwardRef, useImperativeHandle } from 'react'
import SheetClose from './SheetClose'
import { supabase } from '../lib/supabase'
import { format, parseISO, startOfDay } from 'date-fns'
import { getTankLevels, loadFuelTypes, fmtLiters } from '../lib/fuel'

// Bouton « Faire le plein » + formulaire, affiché sous la pointeuse
// quand l'entreprise a activé l'option carburant dans ses réglages.
// Utilisé côté employé et côté admin.

function toNum(v) {
  if (v === null || v === undefined) return null
  const s = String(v).replace(/\s/g, '').replace(',', '.')
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}

function fmtNum(n, dec = 1) {
  if (n === null || n === undefined) return '—'
  return Number(n).toLocaleString('fr-CH', { maximumFractionDigits: dec })
}


function Chip({ on, onClick, children }) {
  return (
    <button onClick={onClick}
      style={{border:`1.5px solid ${on?'var(--accent)':'var(--border)'}`,background:on?'var(--accent)':'var(--surface)',color:on?'var(--on-accent)':'var(--text)',borderRadius:'10px',padding:'10px 13px',fontSize:'14px',fontWeight:'700',cursor:'pointer',fontFamily:'inherit'}}>
      {children}
    </button>
  )
}

// hideTrigger : n'affiche pas la carte « Faire le plein » (le cockpit a son propre bouton,
// qui ouvre le formulaire via ref.current.open()).
const FuelButton = forwardRef(function FuelButton({ profile, company, onToast, hideTrigger = false }, ref) {
  const [open, setOpen]         = useState(false)
  const [vehicles, setVehicles] = useState([])
  const [types, setTypes]       = useState([])
  const [levels, setLevels]     = useState({})
  const [todayFills, setTodayFills] = useState([])
  const [lastPump, setLastPump] = useState(null)
  const [lastKm, setLastKm]     = useState(null)   // dernier kilométrage relevé pour ce véhicule
  const [lastHours, setLastHours] = useState(null) // dernières heures machine relevées
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState('')

  const [kind, setKind]           = useState('vehicle') // 'vehicle' | 'tank'
  const [source, setSource]       = useState('tank')    // 'tank' | 'station'
  const [typeId, setTypeId]       = useState('')
  const [vehicleId, setVehicleId] = useState('')
  const [freeName, setFreeName]   = useState('')
  const [freeMode, setFreeMode]   = useState(false)
  const [liters, setLiters]       = useState('')
  const [km, setKm]               = useState('')
  const [hours, setHours]         = useState('')
  const [pump, setPump]           = useState('')
  const [remark, setRemark]       = useState('')

  const toast = msg => onToast && onToast(msg)

  // Où l'entreprise fait le plein : citerne, station-service ou les deux
  const mode    = company?.fuel_source_mode || 'tank'
  const hasTank = mode !== 'station'
  const isAdmin = profile?.role === 'admin'   // seul l'admin remplit la citerne

  async function loadAll() {
    if (!company || !profile) return
    const since = startOfDay(new Date()).toISOString()
    const [{ data: v }, t, { data: today }] = await Promise.all([
      supabase.from('vehicles').select('*').eq('company_id', company.id).eq('is_active', true).order('name'),
      loadFuelTypes(company),
      supabase.from('fuel_logs').select('*').eq('user_id', profile.id).gte('filled_at', since).order('filled_at'),
    ])
    setVehicles(v || [])
    setTypes(t)
    setTodayFills(today || [])
    setLevels(await getTankLevels(company, t))
  }

  useEffect(() => { loadAll() }, [company, profile])

  const isTank   = kind === 'tank'
  const fromTank = source === 'tank'
  const selType  = types.find(t => t.id === typeId) || null
  const selected = vehicles.find(v => v.id === vehicleId) || null
  const useFree  = freeMode || vehicles.length === 0
  const vehicleName = useFree ? freeName.trim() : (selected?.name || '')
  const tankLevel = selType ? levels[selType.id] : undefined

  // Dernier index de la pompe de ce carburant (chaque carburant a sa pompe)
  useEffect(() => {
    setLastPump(null)
    if (!company || !open) return
    let q = supabase.from('fuel_logs').select('pump_total').eq('company_id', company.id)
      .eq('kind', 'vehicle').eq('source', 'tank').not('pump_total', 'is', null)
      .order('filled_at', { ascending: false }).limit(1)
    q = typeId ? q.eq('fuel_type_id', typeId) : q.is('fuel_type_id', null)
    q.then(({ data }) => setLastPump(data?.[0]?.pump_total ?? null))
  }, [typeId, open, company])

  // Dernier relevé du compteur pour le véhicule choisi, affiché comme repère
  useEffect(() => {
    setLastKm(null); setLastHours(null)
    if (!company || !vehicleName) return
    let q = supabase.from('fuel_logs').select('km_value, hours_value').eq('company_id', company.id).eq('kind', 'vehicle')
      .order('filled_at', { ascending: false }).limit(20)
    q = selected ? q.eq('vehicle_id', selected.id) : q.ilike('vehicle_name', vehicleName)
    q.then(({ data }) => {
      setLastKm((data || []).find(x => x.km_value != null)?.km_value ?? null)
      setLastHours((data || []).find(x => x.hours_value != null)?.hours_value ?? null)
    })
  }, [vehicleId, freeName, freeMode, company])

  function openModal(k) {
    setKind(k === 'tank' && isAdmin ? 'tank' : 'vehicle')
    setSource(mode === 'station' ? 'station' : 'tank')
    setTypeId(types.length === 1 ? types[0].id : '')
    setVehicleId(vehicles.length === 1 ? vehicles[0].id : '')
    setFreeName(''); setFreeMode(false)
    setLiters(''); setKm(''); setHours(''); setPump(''); setRemark(''); setError('')
    setOpen(true)
  }

  useImperativeHandle(ref, () => ({ open: openModal }))

  const nLiters = toNum(liters)
  const nKm     = toNum(km)
  const nHours  = toNum(hours)
  const nPump   = toNum(pump)

  // Avertissements non bloquants : une faute de frappe se voit avant d'enregistrer
  const warnings = []
  if (!isTank && nKm !== null && !isNaN(nKm) && lastKm != null && nKm < lastKm)
    warnings.push(`Le kilométrage est plus bas que le dernier relevé (${fmtNum(lastKm)} km).`)
  if (!isTank && nHours !== null && !isNaN(nHours) && lastHours != null && nHours < lastHours)
    warnings.push(`Les heures machine sont plus basses que le dernier relevé (${fmtNum(lastHours)} h).`)
  if (!isTank && fromTank && nPump !== null && !isNaN(nPump) && lastPump != null && nPump < lastPump)
    warnings.push(`L'index pompe est plus bas que le dernier relevé (${fmtNum(lastPump)} L).`)
  if (!isTank && nLiters && nLiters > 500)
    warnings.push('Plus de 500 litres : vérifie la quantité.')
  if (!isTank && fromTank && hasTank && tankLevel != null && nLiters && nLiters > tankLevel)
    warnings.push(`C'est plus que ce qu'il reste dans la citerne ${selType.name} (≈ ${fmtLiters(tankLevel)} L). Un remplissage a peut-être été oublié.`)

  function validate() {
    if (types.length > 0 && !selType) return 'Choisis le carburant'
    if (nLiters === null || isNaN(nLiters) || nLiters <= 0) return isTank ? 'Indique le nombre de litres livrés' : 'Indique le nombre de litres'
    if (isTank) return ''
    if (!vehicleName) return useFree ? 'Indique le véhicule ou la machine' : 'Choisis le véhicule'
    if (nKm === null && nHours === null) return 'Indique le kilométrage ou les heures machine (ou les deux)'
    if (nKm !== null && (isNaN(nKm) || nKm < 0)) return "Le kilométrage n'est pas un nombre valide"
    if (nHours !== null && (isNaN(nHours) || nHours < 0)) return "Les heures machine ne sont pas un nombre valide"
    if (fromTank && nPump !== null && (isNaN(nPump) || nPump < 0)) return "L'index pompe n'est pas un nombre valide"
    return ''
  }

  // andAnother = enregistrer puis saisir un autre carburant pour le même véhicule
  // (ex: diesel puis AdBlue) sans retaper le véhicule ni le compteur
  async function save(andAnother = false) {
    if (saving) return
    const msg = validate()
    if (msg) { setError(msg); return }
    setError('')
    setSaving(true)
    try {
      const base = {
        company_id: company.id,
        user_id: profile.id,
        fuel_type_id: selType?.id || null,
        fuel_type_name: selType?.name || null,
        liters: nLiters,
        remark: remark.trim() || null,
        filled_at: new Date().toISOString(),
      }
      const row = isTank
        ? { ...base, kind: 'tank', source: 'tank', vehicle_id: null, vehicle_name: 'Citerne',
            meter_value: null, meter_unit: 'km', km_value: null, hours_value: null, pump_total: null }
        : { ...base, kind: 'vehicle', source: fromTank ? 'tank' : 'station',
            vehicle_id: useFree ? null : selected.id, vehicle_name: vehicleName,
            km_value: nKm, hours_value: nHours,
            // compteur principal (compatibilité) : les heures si saisies, sinon les km
            meter_value: nHours ?? nKm, meter_unit: nHours !== null ? 'h' : 'km',
            pump_total: fromTank ? nPump : null }

      const { error: err } = await supabase.from('fuel_logs').insert(row)
      if (err) throw err
      await loadAll()
      const what = selType ? ` (${selType.name})` : ''
      const after = (typeId && levels[typeId] != null) ? (levels[typeId] + (isTank ? nLiters : -nLiters)) : null
      toast(isTank ? `🛢️ Remplissage citerne enregistré${what}` : `⛽ Plein enregistré${what}${(fromTank && after != null) ? ` · citerne ≈ ${fmtLiters(after)} L` : ''}`)

      if (andAnother) {
        const next = types.find(t => t.id !== typeId)
        setTypeId(next ? next.id : '')
        setLiters(''); setPump(''); setRemark('')
      } else {
        setOpen(false)
      }
    } catch (err) {
      setError(!navigator.onLine ? '📡 Pas de connexion internet — réessaie une fois reconnecté' : 'Erreur : ' + (err?.message || 'réessaie'))
    } finally {
      setSaving(false)
    }
  }

  if (!company?.fuel_enabled) return null

  return (
    <>
      {!hideTrigger && <div className="card" onClick={openModal}
        style={{display:'flex',alignItems:'center',gap:'12px',cursor:'pointer',padding:'14px 16px'}}>
        <div style={{width:'40px',height:'40px',borderRadius:'12px',background:'var(--orange-bg)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
          <i className="ti ti-gas-station" style={{fontSize:'21px',color:'var(--orange)'}}/>
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:'14px',fontWeight:'700'}}>Faire le plein</div>
          <div style={{fontSize:'12px',color:'var(--text2)'}}>
            {todayFills.length === 0
              ? (hasTank ? 'Véhicule, machine ou citerne' : 'Véhicule ou machine')
              : `${todayFills.length} saisie${todayFills.length>1?'s':''} aujourd'hui`}
          </div>
        </div>
        <i className="ti ti-chevron-right" style={{fontSize:'18px',color:'var(--text3)'}}/>
      </div>}

      {todayFills.length > 0 && (
        <div className="card" style={{padding:'10px 16px'}}>
          {todayFills.map(f => (
            <div key={f.id} style={{display:'flex',alignItems:'baseline',gap:'10px',padding:'6px 0',borderBottom:'1px solid var(--border)'}}>
              <span style={{fontSize:'11px',color:'var(--text3)',fontFamily:'var(--mono)'}}>{format(parseISO(f.filled_at),'HH:mm')}</span>
              <span style={{fontSize:'13px',fontWeight:'700',flex:1}}>
                {f.kind==='tank' ? 'Remplissage citerne' : f.vehicle_name}
                {f.fuel_type_name && <span style={{fontWeight:'500',color:'var(--text2)'}}> · {f.fuel_type_name}</span>}
              </span>
              {f.kind!=='tank' && <span style={{fontSize:'12px',color:'var(--text2)',fontFamily:'var(--mono)'}}>
                {[f.km_value!=null && `${fmtNum(f.km_value)} km`, f.hours_value!=null && `${fmtNum(f.hours_value)} h`].filter(Boolean).join(' · ') || (f.meter_value!=null ? `${fmtNum(f.meter_value)} ${f.meter_unit}` : '')}
              </span>}
              <span style={{fontSize:'13px',fontWeight:'800',fontFamily:'var(--mono)'}}>{fmtNum(f.liters)} L</span>
            </div>
          ))}
        </div>
      )}

      {open && (
        <div className="modal-bg" onClick={()=>setOpen(false)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{display:'flex',alignItems:'center',gap:'12px',marginBottom:'16px'}}>
              <div style={{width:'46px',height:'46px',borderRadius:'50%',background:'var(--orange-bg)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                <i className={`ti ${isTank?'ti-droplet':'ti-gas-station'}`} style={{fontSize:'22px',color:'var(--orange)'}}/>
              </div>
              <div>
                <div style={{fontSize:'18px',fontWeight:'800'}}>{isTank ? 'Remplissage de citerne' : 'Faire le plein'}</div>
                <div style={{fontSize:'13px',color:'var(--text2)'}}>{format(new Date(),'dd/MM/yyyy · HH:mm')}</div>
              </div>
            </div>

            {/* Type de saisie — pas de citerne si l'entreprise fait tout en station */}
            {hasTank && isAdmin && (
              <div style={{display:'flex',gap:'8px',marginBottom:'14px'}}>
                <span className={`chip ${!isTank?'c-on':'c-off'}`} onClick={()=>{ setKind('vehicle'); setError('') }}>
                  <i className="ti ti-car"/>Plein d'un véhicule
                </span>
                <span className={`chip ${isTank?'c-on':'c-off'}`} onClick={()=>{ setKind('tank'); setError('') }}>
                  <i className="ti ti-droplet"/>Citerne remplie
                </span>
              </div>
            )}

            {/* Carburant */}
            {types.length > 0 && (
              <>
                <div className="il" style={{marginBottom:'7px'}}>Carburant</div>
                <div style={{display:'flex',flexWrap:'wrap',gap:'7px',marginBottom:'6px'}}>
                  {types.map(t => <Chip key={t.id} on={typeId===t.id} onClick={()=>setTypeId(t.id)}>{t.name}</Chip>)}
                </div>
                {hasTank && (isTank || fromTank) && tankLevel != null && (
                  <div style={{fontSize:'12px',color:'var(--text2)',marginBottom:'10px'}}>
                    <i className="ti ti-droplet"/> Citerne {selType.name} : <strong style={{color:'var(--text)'}}>≈ {fmtLiters(tankLevel)} L</strong>
                    {nLiters > 0 && (
                      <span> → après {isTank ? 'cette livraison' : 'ce plein'} : <strong style={{color: (tankLevel + (isTank ? nLiters : -nLiters)) < 0 ? 'var(--red)' : 'var(--green)'}}>≈ {fmtLiters(tankLevel + (isTank ? nLiters : -nLiters))} L</strong></span>
                    )}
                  </div>
                )}
                <div style={{height:'6px'}}/>
              </>
            )}

            {isTank && (
              <div style={{display:'flex',flexDirection:'column',gap:'10px',marginBottom:'10px'}}>
                <div className="iw">
                  <div className="il">Litres livrés dans la citerne</div>
                  <input className="if" inputMode="decimal" value={liters} onChange={e=>setLiters(e.target.value)}
                    placeholder="Ex: 3 000" style={{fontSize:'20px',fontWeight:'800'}}/>
                </div>
                <textarea className="if" rows="2" placeholder="Remarque optionnelle (fournisseur, n° de bon…)" value={remark} onChange={e=>setRemark(e.target.value)}/>
              </div>
            )}

            {!isTank && (<>
              {mode === 'both' && (
                <>
                  <div className="il" style={{marginBottom:'7px'}}>Carburant pris</div>
                  <div style={{display:'flex',gap:'8px',marginBottom:'12px'}}>
                    <span className={`chip ${fromTank?'c-on':'c-off'}`} onClick={()=>setSource('tank')}>À la citerne</span>
                    <span className={`chip ${!fromTank?'c-on':'c-off'}`} onClick={()=>setSource('station')}>En station-service</span>
                  </div>
                </>
              )}

              {/* Véhicule */}
              <div className="il" style={{marginBottom:'7px'}}>Véhicule / machine</div>
              {!useFree && (
                <div style={{display:'flex',flexWrap:'wrap',gap:'7px',marginBottom:'8px'}}>
                  {vehicles.map(v => <Chip key={v.id} on={vehicleId===v.id} onClick={()=>setVehicleId(v.id)}>{v.name}</Chip>)}
                </div>
              )}
              {useFree && (
                <>
                  <input className="if" value={freeName} onChange={e=>setFreeName(e.target.value)}
                    placeholder="Ex: Tracteur, Quad, VW Transporter…" style={{marginBottom:'8px'}}/>
                </>
              )}
              {vehicles.length > 0 && (
                <button className="btn btn-s btn-sm" style={{marginBottom:'12px'}}
                  onClick={()=>{ setFreeMode(!freeMode); setVehicleId(''); setFreeName('') }}>
                  <i className={`ti ${freeMode?'ti-list':'ti-plus'}`}/>
                  {freeMode ? 'Choisir dans la liste' : 'Autre véhicule'}
                </button>
              )}

              {/* Saisies */}
              <div style={{display:'flex',flexDirection:'column',gap:'10px',marginBottom:'10px'}}>
                <div className="iw">
                  <div className="il">Litres mis{selType ? ` — ${selType.name}` : ''}</div>
                  <input className="if" inputMode="decimal" value={liters} onChange={e=>setLiters(e.target.value)}
                    placeholder="Ex: 42,5" style={{fontSize:'20px',fontWeight:'800'}}/>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
                  <div className="iw">
                    <div className="il">Kilométrage (km)</div>
                    <input className="if" inputMode="decimal" value={km} onChange={e=>setKm(e.target.value)}
                      placeholder={lastKm!=null ? `Dernier : ${fmtNum(lastKm)}` : 'Ex: 84 250'}/>
                  </div>
                  <div className="iw">
                    <div className="il">Heures machine (h)</div>
                    <input className="if" inputMode="decimal" value={hours} onChange={e=>setHours(e.target.value)}
                      placeholder={lastHours!=null ? `Dernier : ${fmtNum(lastHours)}` : 'Ex: 1 532,5'}/>
                  </div>
                </div>
                <div style={{fontSize:'11px',color:'var(--text3)',marginTop:'-4px'}}>Remplis ce que la machine affiche : l'un, l'autre ou les deux.</div>
                {fromTank && (
                  <div className="iw">
                    <div className="il">Index total de la pompe{selType ? ` ${selType.name}` : ''} (litres) — optionnel</div>
                    <input className="if" inputMode="decimal" value={pump} onChange={e=>setPump(e.target.value)}
                      placeholder={lastPump!=null ? `Dernier index : ${fmtNum(lastPump)} L` : 'Le compteur cumulé affiché sur la pompe'}/>
                    {lastPump != null && nPump !== null && !isNaN(nPump) && nPump > lastPump && (
                      <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'6px'}}>
                        Depuis le dernier index : <b style={{color:'var(--text)'}}>{fmtNum(Math.round((nPump - lastPump) * 100) / 100)} L</b>
                        <button type="button" className="btn btn-s btn-sm" style={{marginLeft:'8px'}}
                          onClick={()=>setLiters(String(Math.round((nPump - lastPump) * 100) / 100))}>Utiliser comme litres</button>
                      </div>
                    )}
                  </div>
                )}
                <textarea className="if" rows="2" placeholder="Remarque optionnelle…" value={remark} onChange={e=>setRemark(e.target.value)}/>
              </div>
            </>)}

            {warnings.map((w,i) => (
              <div key={i} style={{background:'var(--orange-bg)',color:'var(--orange-ink)',fontSize:'12px',borderRadius:'var(--rs)',padding:'8px 10px',marginBottom:'8px'}}>
                <i className="ti ti-alert-triangle"/> {w}
              </div>
            ))}
            {error && <div style={{color:'var(--red)',fontSize:'13px',marginBottom:'10px',textAlign:'center'}}>{error}</div>}

            <button className="btn btn-p" onClick={()=>save(false)} disabled={saving}>
              <i className="ti ti-check"/>{saving ? '…' : (isTank ? 'Enregistrer le remplissage' : 'Enregistrer le plein')}
            </button>
            {!isTank && types.length > 1 && (
              <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>save(true)} disabled={saving}>
                <i className="ti ti-plus"/>Enregistrer + autre carburant, même véhicule
              </button>
            )}
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>setOpen(false)}>Annuler</button>
          </div>
        </div>
      )}
    </>
  )
})

export default FuelButton
