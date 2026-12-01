import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import { getTankDetails, loadFuelTypes, fmtLiters } from '../../lib/fuel'
import { downloadBackup, lastBackupDate } from '../../lib/backup'

export default function AdminSettings() {
  const { profile, company, refreshProfile } = useAuth()
  const [toast, setToast]   = useState('')
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({
    name: '', sector: 'Restauration', pause_mode: 'managed', brand_color: '#3E7A83', theme: 'classic', stats_visibility: 'admin', sectors_enabled: false, sector_input_mode: 'free', require_daily_code: true, fuel_enabled: false, fuel_source_mode: 'tank'
  })
  const [postes, setPostes] = useState([])
  const [zones, setZones] = useState([])
  const [newZone, setNewZone] = useState('')
  const [newPoste, setNewPoste] = useState('')
  const [vehicles, setVehicles] = useState([])
  const [newVehicle, setNewVehicle] = useState('')
  const [newVehicleUnit, setNewVehicleUnit] = useState('km')
  const [fuelTypes, setFuelTypes] = useState([])
  const [tankDetails, setTankDetails] = useState({})
  const [newFuel, setNewFuel] = useState('')
  const [newFuelCap, setNewFuelCap] = useState('')
  const [newFuelNow, setNewFuelNow] = useState('')
  const [openGauge, setOpenGauge] = useState(null)   // carburant dont on corrige le niveau
  const [backingUp, setBackingUp] = useState('')     // table en cours de sauvegarde
  const [gauges, setGauges] = useState({})   // saisie jauge par carburant

  function showToast(msg){ setToast(msg); setTimeout(()=>setToast(''),2800) }
  function set(k){ return e => setForm(f=>({...f,[k]:e.target.value})) }

  useEffect(() => {
    if (company) {
      setForm({
        name:        company.name       || '',
        sector:      company.sector     || 'Restauration',
        pause_mode:  company.pause_mode || 'managed',
        brand_color: (company.brand_color && company.brand_color.toUpperCase()!=='#1A1A2E') ? company.brand_color : '#3E7A83',
        theme:       company.theme || 'classic',
        stats_visibility: company.stats_visibility || 'admin',
        sectors_enabled: company.sectors_enabled || false,
        sector_input_mode: company.sector_input_mode || 'free',
        require_daily_code: company.require_daily_code !== false,
        fuel_enabled: company.fuel_enabled || false,
        fuel_source_mode: company.fuel_source_mode || 'tank',
      })
    }
    loadPostes()
    loadZones()
    loadVehicles()
    loadFuel()
  }, [company])

  async function loadPostes() {
    if (!company) return
    const { data } = await supabase.from('postes')
      .select('*').eq('company_id', company.id).order('name')
    setPostes(data || [])
  }

  async function loadZones() {
    if (!company) return
    const { data } = await supabase.from('sectors')
      .select('*').eq('company_id', company.id).order('name')
    setZones(data || [])
  }

  async function loadVehicles() {
    if (!company) return
    const { data } = await supabase.from('vehicles')
      .select('*').eq('company_id', company.id).order('name')
    setVehicles(data || [])
  }

  async function addVehicle() {
    if (!newVehicle.trim() || !company) return
    const { error } = await supabase.from('vehicles')
      .insert({ company_id: company.id, name: newVehicle.trim(), meter_unit: newVehicleUnit })
    if (error) {
      showToast(error.code === '23505' ? 'Ce véhicule existe déjà' : 'Erreur : '+error.message)
      return
    }
    setNewVehicle(''); loadVehicles(); showToast('Véhicule ajouté ✅')
  }

  async function toggleVehicleActive(v) {
    await supabase.from('vehicles').update({ is_active: !v.is_active }).eq('id', v.id)
    loadVehicles()
  }

  async function deleteVehicle(id) {
    await supabase.from('vehicles').delete().eq('id', id)
    loadVehicles()
  }

  const numOrNull = v => { const n = Number(String(v).replace(/\s/g,'').replace(',','.')); return String(v).trim()==='' || !Number.isFinite(n) ? null : n }

  async function doBackup() {
    if (!company || backingUp) return
    setBackingUp('…')
    try {
      const { counts } = await downloadBackup(company, t => setBackingUp(t))
      showToast(`Sauvegarde téléchargée ✅ (${counts.time_logs || 0} pointages)`)
    } catch (e) {
      showToast('Erreur : ' + e.message)
    } finally { setBackingUp('') }
  }

  async function loadFuel() {
    if (!company) return
    const t = await loadFuelTypes(company, false)
    setFuelTypes(t)
    setTankDetails(await getTankDetails({ ...company, fuel_enabled: true }, t.filter(x => x.is_active)))
  }

  // Ajout d'un carburant avec sa citerne : contenance + ce qu'elle contient maintenant.
  // Le contenu actuel sert de point de départ au calcul du stock.
  async function addFuel() {
    if (!newFuel.trim() || !company) { showToast('Indique le nom du carburant'); return }
    const withTank = form.fuel_source_mode !== 'station'
    const cap = numOrNull(newFuelCap), now = numOrNull(newFuelNow)
    if (withTank && now === null) { showToast('Indique combien la citerne contient maintenant'); return }
    if (withTank && cap !== null && now > cap) { showToast('Le contenu dépasse la contenance de la citerne'); return }
    const row = { company_id: company.id, name: newFuel.trim() }
    if (withTank) Object.assign(row, { capacity: cap, start_liters: now, start_at: new Date().toISOString() })
    const { error } = await supabase.from('fuel_types').insert(row)
    if (error) { showToast(error.code === '23505' ? 'Ce carburant existe déjà' : 'Erreur : '+error.message); return }
    setNewFuel(''); setNewFuelCap(''); setNewFuelNow(''); loadFuel(); showToast('Carburant ajouté ✅')
  }

  async function updateFuel(id, patch) {
    const { error } = await supabase.from('fuel_types').update(patch).eq('id', id)
    if (error) { showToast('Erreur : '+error.message); return false }
    loadFuel(); return true
  }

  async function deleteFuel(id) {
    await supabase.from('fuel_types').delete().eq('id', id)
    loadFuel()
  }

  // Recale le stock sur le niveau lu à la jauge : point de départ du calcul
  async function setTankGauge(t) {
    const n = numOrNull(gauges[t.id] ?? '')
    if (n === null || n < 0) { showToast('Indique le niveau lu sur la jauge'); return }
    if (await updateFuel(t.id, { start_liters: n, start_at: new Date().toISOString() })) {
      setGauges(g => ({ ...g, [t.id]: '' }))
      setOpenGauge(null)
      showToast(`Niveau ${t.name} enregistré ✅`)
    }
  }

  async function addZone() {
    if (!newZone.trim() || !company) return
    const { error } = await supabase.from('sectors')
      .insert({ company_id: company.id, name: newZone.trim(), created_by: profile?.id })
    if (error) {
      showToast(error.code === '23505' ? 'Ce secteur existe déjà' : 'Erreur : '+error.message)
      return
    }
    setNewZone(''); loadZones(); showToast('Secteur ajouté ✅')
  }

  async function validateZone(id) {
    await supabase.from('sectors').update({ is_pending: false }).eq('id', id)
    loadZones(); showToast('Secteur validé ✅')
  }

  async function toggleZoneActive(z) {
    await supabase.from('sectors').update({ is_active: !z.is_active }).eq('id', z.id)
    loadZones()
  }

  async function deleteZone(id) {
    await supabase.from('sectors').delete().eq('id', id)
    loadZones()
  }

  async function saveCompany() {
    if (!company) return
    setLoading(true)
    const { error } = await supabase.from('companies')
      .update({ name: form.name, sector: form.sector, pause_mode: form.pause_mode, brand_color: form.brand_color, theme: form.theme, stats_visibility: form.stats_visibility, sectors_enabled: form.sectors_enabled, sector_input_mode: form.sector_input_mode, require_daily_code: form.require_daily_code, fuel_enabled: form.fuel_enabled, fuel_source_mode: form.fuel_source_mode })
      .eq('id', company.id)
    setLoading(false)
    if (error) { showToast('Erreur : '+error.message); return }
    // La couleur et le thème s'appliquent via refreshProfile (useAuth)
    // Recharge l'entreprise pour que les options (secteurs, carburant…) s'appliquent tout de suite
    if (refreshProfile) await refreshProfile()
    showToast('Réglages sauvegardés ✅')
  }

  async function addPoste() {
    if (!newPoste.trim() || !company) return
    await supabase.from('postes').insert({ company_id: company.id, name: newPoste.trim() })
    setNewPoste('')
    loadPostes()
    showToast('Poste ajouté ✅')
  }

  async function deletePoste(id) {
    await supabase.from('postes').delete().eq('id', id)
    loadPostes()
  }

  const sectors = ['Restauration','Commerce','Loisirs','Hôtellerie','Santé','Autre PME']
  const colors  = ['#3E7A83','#5E7A5E','#4A5A78','#C47B57','#993556','#534AB7','#185FA5','#1A1A2E']

  return (
    <div className="screen">
      <div className="topbar">
        <Link to="/admin" style={{textDecoration:'none',color:'var(--text2)'}}><i className="ti ti-arrow-left" style={{fontSize:'22px'}}/></Link>
        <h1>Réglages</h1>
        <button className="btn btn-sm btn-p" onClick={saveCompany} disabled={loading}>
          {loading ? '…' : 'Sauver'}
        </button>
      </div>

      <div className="content">

        {/* Infos entreprise */}
        <div className="card">
          <div className="card-title">Entreprise</div>
          <div style={{display:'flex',flexDirection:'column',gap:'10px'}}>
            <div className="iw"><div className="il">Nom de l'entreprise</div>
              <input className="if" value={form.name} onChange={set('name')} placeholder="Café du Lac"/>
            </div>
            <div className="iw"><div className="il">Secteur</div>
              <select className="if" value={form.sector} onChange={set('sector')} style={{cursor:'pointer'}}>
                {sectors.map(s=><option key={s}>{s}</option>)}
              </select>
            </div>
          </div>
        </div>

        {/* Thème visuel */}
        <div className="card">
          <div className="card-title">Thème de l'application</div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
            {[
              {k:'classic',  title:'Classique', sub:'Lagon doux, ou la couleur de votre marque', bg:'#F3F7F8', a:'#3E7A83', b:'#D9826F', t:'#22343A'},
              {k:'sage',     title:'Sauge',     sub:'Vert sauge et terracotta, naturel', bg:'#F5F6F1', a:'#5E7A5E', b:'#C47B57', t:'#2A3128'},
              {k:'slate',    title:'Ardoise',   sub:'Bleu ardoise et ocre, sobre et pro', bg:'#F4F5F7', a:'#4A5A78', b:'#C9A061', t:'#252B38'},
              {k:'pistes',   title:'Plan des pistes', sub:'Vos secteurs dessinés en pistes sur un plan', bg:'#F3F6F8', a:'#2F6F9F', b:'#C25B4E', t:'#22343A'},
              {k:'mountain', title:'Montagne',  sub:'Cockpit de dameuse, sombre et orange', bg:'#0D1014', a:'#E8963F', b:'#C2503F', t:'#DDE3EA'},
            ].map(o=>(
              <div key={o.k} onClick={()=>setForm(f=>({...f,theme:o.k}))}
                style={{border:`2px solid ${form.theme===o.k?'var(--accent)':'var(--border)'}`,borderRadius:'var(--rs)',padding:'8px',cursor:'pointer',transition:'border-color .15s'}}>
                <div style={{background:o.bg,borderRadius:'8px',padding:'10px',marginBottom:'8px',display:'flex',flexDirection:'column',gap:'5px'}}>
                  <div style={{height:'22px',borderRadius:'5px',background:o.k==='mountain'?'#1A1F26':o.a,border:o.k==='mountain'?`1px solid ${o.a}`:'none',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'var(--mono)',fontSize:'11px',color:o.k==='mountain'?o.a:'#fff'}}>03:41</div>
                  <div style={{display:'flex',gap:'4px'}}>
                    <div style={{flex:1,height:'10px',borderRadius:'3px',background:o.b}}/>
                    <div style={{width:'10px',height:'10px',borderRadius:'3px',background:o.a,opacity:.6}}/>
                  </div>
                </div>
                <div style={{fontSize:'14px',fontWeight:'700'}}>{o.title}</div>
                <div style={{fontSize:'11px',color:'var(--text2)',marginTop:'2px',lineHeight:'1.4'}}>{o.sub}</div>
              </div>
            ))}
          </div>
          <div style={{fontSize:'11px',color:'var(--text3)',marginTop:'10px',lineHeight:'1.5'}}>
            S'applique à toute l'équipe après « Sauver ». Seul Classique utilise votre couleur de marque.
            Le thème Montagne est pensé pour le travail de nuit :
            écran sombre, vocabulaire de cabine et jauges des citernes sur l'accueil.
          </div>
        </div>

        {/* Couleur de marque — utilisée par le thème Classique */}
        {form.theme === 'classic' && (
        <div className="card">
          <div className="card-title">Couleur de marque</div>
          <div style={{display:'flex',gap:'10px',flexWrap:'wrap',marginBottom:'10px'}}>
            {colors.map(c=>(
              <div key={c} onClick={()=>setForm(f=>({...f,brand_color:c}))}
                style={{width:'34px',height:'34px',borderRadius:'50%',background:c,cursor:'pointer',
                  border:`3px solid ${form.brand_color===c?'white':'transparent'}`,
                  boxShadow:form.brand_color===c?`0 0 0 2px ${c}`:'none',transition:'all .15s'}}>
              </div>
            ))}
          </div>
          <div className="iw"><div className="il">Ou entrez une couleur hex</div>
            <input className="if" value={form.brand_color} onChange={set('brand_color')} placeholder="#3E7A83"/>
          </div>
          <div style={{marginTop:'10px',padding:'12px',borderRadius:'var(--rs)',background:form.brand_color,color:'#fff',fontSize:'13px',fontWeight:'700',textAlign:'center'}}>
            Aperçu — {form.name||'Mon Entreprise'}
          </div>
        </div>
        )}

        {/* Qui voit les statistiques */}
        <div className="card">
          <div className="card-title">Qui voit les statistiques ?</div>
          {[
            {k:'admin', title:"L'admin et la fiduciaire", sub:"Les heures de l'équipe restent confidentielles"},
            {k:'all',   title:"Toute l'équipe", sub:"Chacun peut ouvrir les statistiques depuis son profil"},
          ].map(o=>(
            <div key={o.k} onClick={()=>setForm(f=>({...f,stats_visibility:o.k}))}
              style={{border:`2px solid ${form.stats_visibility===o.k?'var(--accent)':'var(--border)'}`,borderRadius:'var(--rs)',padding:'12px',cursor:'pointer',marginBottom:'8px',transition:'border-color .15s'}}>
              <div style={{fontSize:'14px',fontWeight:'700'}}>{o.title}</div>
              <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'2px'}}>{o.sub}</div>
            </div>
          ))}
        </div>

        {/* Pauses : déduction automatique au choix de l'admin */}
        <div className="card">
          <div className="card-title">Pauses</div>
          <div onClick={()=>setForm(f=>({...f,pause_mode: f.pause_mode==='fixed' ? 'managed' : 'fixed'}))}
            style={{display:'flex',alignItems:'center',gap:'12px',cursor:'pointer',padding:'4px 0'}}>
            <div style={{
              width:'46px',height:'26px',borderRadius:'20px',flexShrink:0,position:'relative',
              background:form.pause_mode==='fixed'?'var(--accent)':'var(--border)',transition:'background .15s'
            }}>
              <div style={{
                width:'20px',height:'20px',borderRadius:'50%',background:'#fff',position:'absolute',top:'3px',
                left:form.pause_mode==='fixed'?'23px':'3px',transition:'left .15s',boxShadow:'0 1px 3px rgba(0,0,0,.3)'
              }}/>
            </div>
            <div>
              <div style={{fontSize:'14px',fontWeight:'700'}}>Déduire automatiquement 30 min de pause</div>
              <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'2px'}}>
                {form.pause_mode==='fixed'
                  ? "Activé : au dépointage, si un service dépasse 5 h 30 et que la pause badgée fait moins de 30 min, la pause est portée à 30 min."
                  : "Désactivé : seules les pauses badgées par les employés sont déduites. Rien n'est retiré automatiquement."}
              </div>
            </div>
          </div>
          <div style={{fontSize:'11px',color:'var(--text3)',marginTop:'10px',lineHeight:'1.5'}}>
            Dans tous les cas, le bouton Pause reste disponible et l'app rappelle les pauses légales
            (art. 15 LTr) sans rien déduire d'elle-même. Les jours où la pause est trop courte sont signalés dans la feuille d'heures.
          </div>
        </div>

        {/* Code de pointage */}
        <div className="card">
          <div className="card-title">Code de pointage</div>
          <div onClick={()=>setForm(f=>({...f,require_daily_code:!f.require_daily_code}))}
            style={{display:'flex',alignItems:'center',gap:'12px',cursor:'pointer',padding:'4px 0'}}>
            <div style={{
              width:'46px',height:'26px',borderRadius:'20px',flexShrink:0,position:'relative',
              background:form.require_daily_code?'var(--accent)':'var(--border)',transition:'background .15s'
            }}>
              <div style={{
                width:'20px',height:'20px',borderRadius:'50%',background:'#fff',position:'absolute',top:'3px',
                left:form.require_daily_code?'23px':'3px',transition:'left .15s',boxShadow:'0 1px 3px rgba(0,0,0,.3)'
              }}/>
            </div>
            <div>
              <div style={{fontSize:'14px',fontWeight:'700'}}>Exiger un code pour pointer</div>
              <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'2px'}}>
                {form.require_daily_code
                  ? "Un code à 4 chiffres change chaque jour. À afficher sur le lieu de travail — empêche de pointer à distance."
                  : "Vos employés pointent en un clic, où qu'ils soient."}
              </div>
            </div>
          </div>
        </div>

        {/* Suivi par secteur */}
        <div className="card">
          <div className="card-title">Suivi par secteur</div>
          <div onClick={()=>setForm(f=>({...f,sectors_enabled:!f.sectors_enabled}))}
            style={{display:'flex',alignItems:'center',gap:'12px',cursor:'pointer',padding:'4px 0'}}>
            <div style={{
              width:'46px',height:'26px',borderRadius:'20px',flexShrink:0,position:'relative',
              background:form.sectors_enabled?'var(--accent)':'var(--border)',transition:'background .15s'
            }}>
              <div style={{
                width:'20px',height:'20px',borderRadius:'50%',background:'#fff',position:'absolute',top:'3px',
                left:form.sectors_enabled?'23px':'3px',transition:'left .15s',boxShadow:'0 1px 3px rgba(0,0,0,.3)'
              }}/>
            </div>
            <div>
              <div style={{fontSize:'14px',fontWeight:'700'}}>Activer les secteurs/chantiers</div>
              <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'2px'}}>
                Permet à l'équipe de découper sa journée par secteur (ex: pistes, chantiers) pour faciliter la facturation. Le compteur d'heures continue de tourner normalement.
              </div>
            </div>
          </div>
        </div>

        {/* Liste des secteurs — visible uniquement si l'option est activée */}
        {form.sectors_enabled && (
          <>
            <div className="card">
              <div className="card-title">Saisie du secteur par l'employé</div>
              {[
                {k:'free',      title:'Liste + saisie libre',        sub:'Un nouveau secteur rejoint la liste automatiquement'},
                {k:'validated', title:'Liste + saisie à valider',    sub:'Vous validez les nouveaux secteurs avant qu\'ils rejoignent la liste'},
                {k:'locked',    title:'Liste uniquement',            sub:'Impossible de créer un secteur depuis le terrain'},
              ].map(o=>(
                <div key={o.k} onClick={()=>setForm(f=>({...f,sector_input_mode:o.k}))}
                  style={{border:`2px solid ${form.sector_input_mode===o.k?'var(--accent)':'var(--border)'}`,borderRadius:'var(--rs)',padding:'12px',cursor:'pointer',marginBottom:'8px',transition:'border-color .15s'}}>
                  <div style={{fontSize:'14px',fontWeight:'700'}}>{o.title}</div>
                  <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'2px'}}>{o.sub}</div>
                </div>
              ))}
            </div>

            <div className="card">
              <div className="card-title">Mes secteurs ({zones.length})</div>
              <div style={{display:'flex',gap:'8px',marginBottom:'12px'}}>
                <input className="if" style={{flex:1}} value={newZone}
                  onChange={e=>setNewZone(e.target.value)}
                  onKeyDown={e=>{ if(e.key==='Enter') addZone() }}
                  placeholder="Ex: Piste des Mélèzes"/>
                <button className="btn btn-p btn-sm" onClick={addZone}><i className="ti ti-plus"/></button>
              </div>

              {zones.length===0 && (
                <div style={{fontSize:'13px',color:'var(--text3)'}}>
                  Aucun secteur — ajoutez ceux que votre équipe utilise le plus
                </div>
              )}

              {zones.map(z=>(
                <div key={z.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'14px',fontWeight:'700',color: z.is_active ? 'var(--text)' : 'var(--text3)', textDecoration: z.is_active ? 'none' : 'line-through'}}>
                      {z.name}
                    </div>
                    {z.is_pending && (
                      <span className="badge" style={{background:'var(--orange-bg)',color:'var(--orange-ink)',fontSize:'10px',marginTop:'3px',display:'inline-block'}}>
                        Créé sur le terrain — à valider
                      </span>
                    )}
                  </div>
                  {z.is_pending && (
                    <button className="btn btn-g btn-sm" onClick={()=>validateZone(z.id)} title="Valider">
                      <i className="ti ti-check"/>
                    </button>
                  )}
                  <button className="btn btn-s btn-sm" onClick={()=>toggleZoneActive(z)} title={z.is_active?'Désactiver':'Réactiver'}>
                    <i className={`ti ${z.is_active?'ti-eye-off':'ti-eye'}`}/>
                  </button>
                  <button className="btn btn-s btn-sm" style={{color:'var(--red)'}} onClick={()=>deleteZone(z.id)} title="Supprimer">
                    <i className="ti ti-trash"/>
                  </button>
                </div>
              ))}

              <div style={{fontSize:'11px',color:'var(--text3)',marginTop:'10px',lineHeight:'1.5'}}>
                Désactiver un secteur le retire des choix proposés sans effacer l'historique.
                Le supprimer ne modifie pas les pointages déjà enregistrés.
              </div>
            </div>
          </>
        )}

        {/* Carburant */}
        <div className="card">
          <div className="card-title">Carburant</div>
          <div onClick={()=>setForm(f=>({...f,fuel_enabled:!f.fuel_enabled}))}
            style={{display:'flex',alignItems:'center',gap:'12px',cursor:'pointer',padding:'4px 0'}}>
            <div style={{
              width:'46px',height:'26px',borderRadius:'20px',flexShrink:0,position:'relative',
              background:form.fuel_enabled?'var(--accent)':'var(--border)',transition:'background .15s'
            }}>
              <div style={{
                width:'20px',height:'20px',borderRadius:'50%',background:'#fff',position:'absolute',top:'3px',
                left:form.fuel_enabled?'23px':'3px',transition:'left .15s',boxShadow:'0 1px 3px rgba(0,0,0,.3)'
              }}/>
            </div>
            <div>
              <div style={{fontSize:'14px',fontWeight:'700'}}>Activer le suivi des pleins</div>
              <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'2px'}}>
                Ajoute un bouton « Faire le plein » sous la pointeuse : litres, kilométrage ou heures machine, index de la pompe. Les pleins apparaissent dans l'export.
              </div>
            </div>
          </div>
        </div>

        {form.fuel_enabled && (
          <div className="card">
            <div className="card-title">Où faites-vous le plein ?</div>
            {[
              {k:'tank',    title:'À notre citerne',     sub:'Suivi du stock, index pompe, remplissages de la citerne'},
              {k:'station', title:'En station-service',  sub:'Juste les litres et le compteur du véhicule'},
              {k:'both',    title:'Les deux',            sub:'L\'employé indique à chaque plein d\'où vient le carburant'},
            ].map(o=>(
              <div key={o.k} onClick={()=>setForm(f=>({...f,fuel_source_mode:o.k}))}
                style={{border:`2px solid ${form.fuel_source_mode===o.k?'var(--accent)':'var(--border)'}`,borderRadius:'var(--rs)',padding:'12px',cursor:'pointer',marginBottom:'8px',transition:'border-color .15s'}}>
                <div style={{fontSize:'14px',fontWeight:'700'}}>{o.title}</div>
                <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'2px'}}>{o.sub}</div>
              </div>
            ))}
          </div>
        )}

        {form.fuel_enabled && (
          <div className="card">
            <div className="card-title">{form.fuel_source_mode!=='station' ? 'Carburants et citernes' : 'Carburants'} ({fuelTypes.length})</div>

            {/* Ajouter un carburant (et sa citerne) */}
            <div style={{background:'var(--bg)',borderRadius:'var(--rs)',padding:'10px',marginBottom:'12px',display:'flex',flexDirection:'column',gap:'8px'}}>
              <div className="iw"><div className="il">Carburant</div>
                <input className="if" value={newFuel} onChange={e=>setNewFuel(e.target.value)} placeholder="Ex: Diesel, AdBlue, Essence"/>
              </div>
              {form.fuel_source_mode!=='station' && (
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
                  <div className="iw"><div className="il">Contenance citerne (L)</div>
                    <input className="if" inputMode="decimal" value={newFuelCap} onChange={e=>setNewFuelCap(e.target.value)} placeholder="Ex: 5 000"/>
                  </div>
                  <div className="iw"><div className="il">Contient maintenant (L)</div>
                    <input className="if" inputMode="decimal" value={newFuelNow} onChange={e=>setNewFuelNow(e.target.value)} placeholder="Ex: 3 200"/>
                  </div>
                </div>
              )}
              <button className="btn btn-p btn-sm" style={{width:'100%'}} onClick={addFuel}>
                <i className="ti ti-plus"/>{form.fuel_source_mode!=='station' ? 'Ajouter ce carburant et sa citerne' : 'Ajouter ce carburant'}
              </button>
            </div>

            {fuelTypes.map(t => {
              const d = tankDetails[t.id]
              const level = d ? d.level : (t.start_liters != null ? Number(t.start_liters) : null)
              const cap = Number(t.capacity) || null
              const pct = cap && level != null ? Math.max(0, Math.min(100, level / cap * 100)) : null
              const alert = t.alert_liters != null && level != null && level <= Number(t.alert_liters)
              const withTank = form.fuel_source_mode!=='station'
              return (
              <div key={t.id} style={{border:'1.5px solid var(--border)',borderRadius:'var(--rs)',padding:'12px',marginBottom:'10px',opacity:t.is_active?1:.55}}>
                <div style={{display:'flex',alignItems:'center',gap:'10px'}}>
                  <i className="ti ti-droplet" style={{fontSize:'18px',color:'var(--orange)'}}/>
                  <div style={{flex:1,fontSize:'15px',fontWeight:'800',textDecoration:t.is_active?'none':'line-through'}}>{t.name}</div>
                  <button className="btn btn-s btn-sm" onClick={()=>updateFuel(t.id,{ is_active: !t.is_active })} title={t.is_active?'Désactiver':'Réactiver'}>
                    <i className={`ti ${t.is_active?'ti-eye-off':'ti-eye'}`}/>
                  </button>
                  <button className="btn btn-s btn-sm" style={{color:'var(--red)'}} onClick={()=>deleteFuel(t.id)} title="Supprimer">
                    <i className="ti ti-trash"/>
                  </button>
                </div>

                {withTank && t.is_active && (
                  <>
                    {level == null ? (
                      <div style={{marginTop:'10px',fontSize:'13px',color:'var(--orange-ink)',background:'var(--orange-bg)',borderRadius:'8px',padding:'8px 10px'}}>
                        Indiquez combien contient la citerne pour démarrer le calcul.
                      </div>
                    ) : (
                      <>
                        {/* Ce qu'il reste */}
                        <div style={{display:'flex',alignItems:'baseline',justifyContent:'space-between',marginTop:'10px'}}>
                          <span style={{fontSize:'12px',color:'var(--text2)'}}>Il reste dans la citerne</span>
                          <span style={{fontSize:'22px',fontWeight:'800',fontFamily:'var(--mono)',color: alert ? 'var(--red)' : 'var(--text)'}}>
                            {fmtLiters(level)} L{cap ? <span style={{fontSize:'13px',color:'var(--text3)',fontWeight:'500'}}> / {fmtLiters(cap)}</span> : null}
                          </span>
                        </div>
                        {pct != null && (
                          <div style={{height:'8px',borderRadius:'8px',background:'var(--border)',marginTop:'6px',overflow:'hidden'}}>
                            <div style={{width:pct+'%',height:'100%',background: alert ? 'var(--red)' : 'var(--orange)'}}/>
                          </div>
                        )}
                        {cap && level > cap && (
                          <div style={{fontSize:'12px',color:'var(--red-ink)',background:'var(--red-bg)',borderRadius:'8px',padding:'7px 10px',marginTop:'8px'}}>
                            Le calcul dépasse la contenance : un remplissage ou un plein a sans doute été mal saisi. Corrigez le contenu ci-dessous.
                          </div>
                        )}
                        {level < 0 && (
                          <div style={{fontSize:'12px',color:'var(--red-ink)',background:'var(--red-bg)',borderRadius:'8px',padding:'7px 10px',marginTop:'8px'}}>
                            Niveau négatif : un remplissage de citerne n'a probablement pas été saisi.
                          </div>
                        )}
                        {/* Le calcul, ligne par ligne */}
                        <div style={{fontSize:'12px',color:'var(--text2)',marginTop:'8px',lineHeight:'1.7',fontFamily:'var(--mono)'}}>
                          <div style={{display:'flex',justifyContent:'space-between'}}><span>Contenu le {new Date(t.start_at).toLocaleDateString('fr-CH')}</span><span>{fmtLiters(d?.start ?? t.start_liters)} L</span></div>
                          <div style={{display:'flex',justifyContent:'space-between'}}><span>+ remplissages citerne</span><span>{fmtLiters(d?.delivered ?? 0)} L</span></div>
                          <div style={{display:'flex',justifyContent:'space-between'}}><span>− pleins des machines ({d?.fills ?? 0})</span><span>{fmtLiters(d?.consumed ?? 0)} L</span></div>
                          <div style={{display:'flex',justifyContent:'space-between',borderTop:'1px solid var(--border)',fontWeight:'700',color:'var(--text)'}}><span>= reste</span><span>{fmtLiters(level)} L</span></div>
                        </div>
                      </>
                    )}

                    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px',marginTop:'10px'}}>
                      <div className="iw"><div className="il">Contenance (L)</div>
                        <input className="if" inputMode="decimal" defaultValue={t.capacity ?? ''} placeholder="Ex: 5 000"
                          onBlur={e=>{ const n=numOrNull(e.target.value); if(n!==(t.capacity??null)) updateFuel(t.id,{ capacity:n }) }}/>
                      </div>
                      <div className="iw"><div className="il">Alerte sous (L)</div>
                        <input className="if" inputMode="decimal" defaultValue={t.alert_liters ?? ''} placeholder="Optionnel"
                          onBlur={e=>{ const n=numOrNull(e.target.value); if(n!==(t.alert_liters??null)) updateFuel(t.id,{ alert_liters:n }) }}/>
                      </div>
                    </div>

                    {/* Corriger le contenu (jauge lue sur place) */}
                    {openGauge === t.id || level == null ? (
                      <div style={{marginTop:'10px'}}>
                        <div className="il" style={{marginBottom:'5px'}}>Contient maintenant (lu sur la jauge, L)</div>
                        <div style={{display:'flex',gap:'8px'}}>
                          <input className="if" style={{flex:1}} inputMode="decimal" value={gauges[t.id] ?? ''}
                            onChange={e=>setGauges(g=>({...g,[t.id]:e.target.value}))} placeholder="Ex: 1 850"/>
                          <button className="btn btn-p btn-sm" onClick={()=>setTankGauge(t)}><i className="ti ti-check"/>Valider</button>
                        </div>
                      </div>
                    ) : (
                      <button className="btn btn-s btn-sm" style={{marginTop:'10px'}} onClick={()=>setOpenGauge(t.id)}>
                        <i className="ti ti-adjustments"/>Corriger le contenu
                      </button>
                    )}
                  </>
                )}
              </div>
              )
            })}

            {form.fuel_source_mode!=='station' && fuelTypes.length > 0 && (
              <div style={{fontSize:'11px',color:'var(--text3)',lineHeight:'1.5'}}>
                Chaque plein pris à la citerne est déduit automatiquement, chaque « Citerne remplie » est ajouté.
                Si le chiffre s'écarte de la jauge (oubli, faute de frappe), utilisez « Corriger le contenu ».
              </div>
            )}
          </div>
        )}

        {form.fuel_enabled && (
          <div className="card">
            <div className="card-title">Mes véhicules et machines ({vehicles.length})</div>
            <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
              <input className="if" style={{flex:1}} value={newVehicle}
                onChange={e=>setNewVehicle(e.target.value)}
                onKeyDown={e=>{ if(e.key==='Enter') addVehicle() }}
                placeholder="Ex: Tracteur John Deere"/>
              <button className="btn btn-p btn-sm" onClick={addVehicle}><i className="ti ti-plus"/></button>
            </div>
            <div style={{fontSize:'11px',color:'var(--text3)',marginBottom:'12px'}}>
              À chaque plein, on peut saisir le kilométrage et/ou les heures machine.
            </div>

            {vehicles.length===0 && (
              <div style={{fontSize:'13px',color:'var(--text3)'}}>
                Aucun véhicule — sans liste, l'équipe tape le nom à chaque plein
              </div>
            )}

            {vehicles.map(v=>(
              <div key={v.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 0',borderBottom:'1px solid var(--border)'}}>
                <i className="ti ti-car" style={{fontSize:'18px',color:'var(--text2)'}}/>
                <div style={{flex:1}}>
                  <div style={{fontSize:'14px',fontWeight:'700',color: v.is_active ? 'var(--text)' : 'var(--text3)', textDecoration: v.is_active ? 'none' : 'line-through'}}>
                    {v.name}
                  </div>
                </div>
                <button className="btn btn-s btn-sm" onClick={()=>toggleVehicleActive(v)} title={v.is_active?'Désactiver':'Réactiver'}>
                  <i className={`ti ${v.is_active?'ti-eye-off':'ti-eye'}`}/>
                </button>
                <button className="btn btn-s btn-sm" style={{color:'var(--red)'}} onClick={()=>deleteVehicle(v.id)} title="Supprimer">
                  <i className="ti ti-trash"/>
                </button>
              </div>
            ))}

            <div style={{fontSize:'11px',color:'var(--text3)',marginTop:'10px',lineHeight:'1.5'}}>
              Supprimer un véhicule ne modifie pas les pleins déjà enregistrés.
            </div>
          </div>
        )}

        {/* Postes de travail */}
        <div className="card">
          <div className="card-title">Postes de travail</div>
          <div style={{display:'flex',gap:'8px',marginBottom:'12px'}}>
            <input className="if" style={{flex:1}} placeholder="Ex: 🍳 Cuisinier" value={newPoste} onChange={e=>setNewPoste(e.target.value)} onKeyDown={e=>e.key==='Enter'&&addPoste()}/>
            <button className="btn btn-p btn-sm" onClick={addPoste}><i className="ti ti-plus"/>Ajouter</button>
          </div>
          {postes.length===0 && <div style={{fontSize:'13px',color:'var(--text3)'}}>Aucun poste — ajoutez les postes de votre équipe</div>}
          {postes.map(p=>(
            <div key={p.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 0',borderBottom:'1px solid var(--border)'}}>
              <span style={{flex:1,fontSize:'14px',fontWeight:'500'}}>{p.name}</span>
              <button style={{background:'none',border:'none',cursor:'pointer',color:'var(--red)',fontSize:'18px'}} onClick={()=>deletePoste(p.id)}>
                <i className="ti ti-trash"/>
              </button>
            </div>
          ))}
        </div>

        {/* Sauvegarde des données */}
        <div className="card">
          <div className="card-title">Sauvegarde des données</div>
          <div style={{fontSize:'12px',color:'var(--text2)',lineHeight:'1.55',marginBottom:'10px'}}>
            Télécharge toutes les données de l'entreprise (pointages, pauses, planning, carburant, équipe…)
            dans un seul fichier. À faire <strong>chaque mois</strong> et à garder en lieu sûr : les relevés
            d'heures doivent être conservés 5 ans et l'hébergement gratuit ne permet pas de restauration.
          </div>
          <div style={{fontSize:'12px',color: lastBackupDate(company) ? 'var(--text3)' : 'var(--orange-ink)',marginBottom:'10px'}}>
            {lastBackupDate(company)
              ? `Dernière sauvegarde depuis cet appareil : ${new Date(lastBackupDate(company)).toLocaleDateString('fr-CH')}`
              : 'Aucune sauvegarde depuis cet appareil'}
          </div>
          <button className="btn btn-s" onClick={doBackup} disabled={!!backingUp}>
            <i className="ti ti-download"/>{backingUp ? `Sauvegarde en cours (${backingUp})…` : 'Télécharger une sauvegarde complète'}
          </button>
        </div>

        <button className="btn btn-p" onClick={saveCompany} disabled={loading}>
          <i className="ti ti-check"/>{loading?'Sauvegarde…':'Sauvegarder les réglages'}
        </button>
      </div>

      <div className="nav">
        <Link to="/admin" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-layout-dashboard"/>Accueil</div></Link>
        <Link to="/admin/planning" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-calendar"/>Planning</div></Link>
        <Link to="/admin/team" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-users"/>Équipe</div></Link>
        <Link to="/admin/chat" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-message-2"/>Chat</div></Link>
        <div className="nav-item active"><i className="ti ti-settings"/>Réglages</div>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
