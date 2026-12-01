import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { getTankLevels, loadFuelTypes, fmtLiters } from '../lib/fuel'

// Jauges des citernes (une par carburant), visibles par toute l'équipe.
// Le lien vers les réglages n'apparaît que pour l'admin.
// Se met à jour quand quelqu'un fait le plein ou remplit une citerne.
export default function TankLevel({ company, isAdmin = false }) {
  const [types, setTypes]   = useState([])
  const [levels, setLevels] = useState({})

  const active = company?.fuel_enabled && company?.fuel_source_mode !== 'station'

  useEffect(() => {
    if (!active) return
    const load = async () => {
      const t = await loadFuelTypes(company)
      setTypes(t)
      setLevels(await getTankLevels(company, t))
    }
    load()
    const ch = supabase.channel('tank-level-' + company.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fuel_logs' }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [company])

  if (!active || types.length === 0) return null
  // Côté employé, on n'affiche rien tant qu'aucune jauge n'a été relevée
  if (!isAdmin && types.every(t => t.start_liters == null)) return null

  const missing = types.filter(t => t.start_liters == null)

  // Thème Montagne : jauges verticales façon tableau de bord
  if (company?.theme === 'mountain') {
    const shown = types.filter(t => t.start_liters != null)
    return (
      <div className="ck">
        {shown.length > 0 && (
          <div style={{display:'grid',gridTemplateColumns:`repeat(${Math.min(shown.length,2)}, 1fr)`,gap:'8px'}}>
            {shown.map(t => {
              const level = levels[t.id]
              const cap   = Number(t.capacity) || null
              const alert = t.alert_liters != null && level != null && level <= Number(t.alert_liters)
              const pct   = cap && level != null ? Math.max(0, Math.min(100, level / cap * 100)) : null
              return (
                <div key={t.id} className="ck-scr" style={{display:'flex',alignItems:'center',gap:'10px',borderColor: alert ? '#6B2D27' : undefined}}>
                  <div className="ck-gauge" style={{padding:0}}>
                    <div className="tube" style={{height:'58px'}}><div style={{height:(pct ?? 50)+'%',background: alert ? 'var(--red)' : 'var(--accent)'}}/></div>
                  </div>
                  <div style={{minWidth:0}}>
                    <div className="ck-cap" style={alert ? {color:'var(--red)'} : undefined}>CITERNE {t.name.toUpperCase()}</div>
                    <div style={{fontFamily:'var(--mono)',fontSize:'19px',color: alert ? 'var(--red)' : 'var(--text)'}}>{fmtLiters(level)} L</div>
                    <div style={{fontSize:'10px',color: alert ? 'var(--red)' : 'var(--text3)'}}>
                      {alert
                        ? (isAdmin ? `Sous ${fmtLiters(t.alert_liters)} L · commander` : 'Niveau bas · prévenez')
                        : (pct != null ? `${Math.round(pct)} % · ${fmtLiters(cap)} L` : 'estimation')}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {isAdmin && missing.length > 0 && (
          <Link to="/admin/settings" style={{textDecoration:'none',fontSize:'12px',color:'var(--text3)'}}>
            <i className="ti ti-info-circle"/> Niveau à saisir pour : {missing.map(t=>t.name).join(', ')} →
          </Link>
        )}
      </div>
    )
  }

  return (
    <div className="card">
      <div className="card-title">Citernes</div>
      {types.filter(t => t.start_liters != null).map(t => {
        const level = levels[t.id]
        const cap   = Number(t.capacity) || null
        const alert = t.alert_liters != null && level != null && level <= Number(t.alert_liters)
        const pct   = cap && level != null ? Math.max(0, Math.min(100, level / cap * 100)) : null
        const color = alert ? 'var(--red)' : 'var(--orange)'
        return (
          <div key={t.id} style={{padding:'8px 0',borderBottom:'1px solid var(--border)'}}>
            <div style={{display:'flex',alignItems:'baseline',gap:'10px'}}>
              <i className="ti ti-droplet" style={{fontSize:'16px',color}}/>
              <div style={{flex:1,fontSize:'14px',fontWeight:'700'}}>{t.name}</div>
              <div style={{fontSize:'17px',fontWeight:'800',fontFamily:'var(--mono)',color: alert ? 'var(--red)' : 'var(--text)'}}>
                ≈ {fmtLiters(level)} L
              </div>
            </div>
            {pct != null && (
              <div style={{height:'7px',borderRadius:'7px',background:'var(--border)',marginTop:'7px',overflow:'hidden'}}>
                <div style={{width:pct+'%',height:'100%',background:color,transition:'width .3s'}}/>
              </div>
            )}
            <div style={{fontSize:'11px',color: alert ? 'var(--red)' : 'var(--text3)',marginTop:'5px'}}>
              {alert
                ? (isAdmin
                    ? `⚠️ Sous le seuil de ${fmtLiters(t.alert_liters)} L — pensez à commander`
                    : `⚠️ Niveau bas (sous ${fmtLiters(t.alert_liters)} L) — prévenez votre responsable`)
                : (cap ? `${Math.round(pct)} % de ${fmtLiters(cap)} L` : 'Estimation à partir des pleins enregistrés')}
            </div>
            {level != null && level < 0 && (
              <div style={{fontSize:'11px',color:'var(--red)',marginTop:'3px'}}>
                Niveau négatif : un remplissage n'a probablement pas été saisi.{isAdmin && ' Recalez le niveau dans les réglages.'}
              </div>
            )}
          </div>
        )
      })}
      {isAdmin && missing.length > 0 && (
        <Link to="/admin/settings" style={{textDecoration:'none'}}>
          <div style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'12px',color:'var(--text2)',paddingTop:'8px'}}>
            <i className="ti ti-info-circle"/>
            <div style={{flex:1}}>Niveau à saisir pour : {missing.map(t=>t.name).join(', ')}</div>
            <i className="ti ti-chevron-right"/>
          </div>
        </Link>
      )}
    </div>
  )
}
