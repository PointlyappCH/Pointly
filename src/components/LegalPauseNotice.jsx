import { workedMsOf, pauseMsOf, requiredPauseMin, isPausedLog } from '../lib/time'

// Rappel des pauses obligatoires (art. 15 LTr) pendant le service :
// s'affiche quand le temps travaillé dépasse un seuil sans assez de pause.
export default function LegalPauseNotice({ log, now, company }) {
  if (!log?.punched_in || log.punched_out || isPausedLog(log)) return null
  const worked = workedMsOf(log, now)
  const required = requiredPauseMin(worked)
  const taken = Math.round(pauseMsOf(log, now) / 60000)
  // En pause fixe, 30 min sont déduites automatiquement au dépointage
  const covered = company?.pause_mode === 'fixed' ? Math.max(taken, 30) : taken
  if (!required || covered >= required) return null
  const h = Math.floor(worked / 3600000), m = Math.floor((worked % 3600000) / 60000)
  return (
    <div style={{background:'var(--orange-bg)',border:'1px solid var(--orange)',borderRadius:'var(--rs)',padding:'10px 12px',display:'flex',gap:'10px',alignItems:'flex-start'}}>
      <i className="ti ti-coffee" style={{fontSize:'20px',color:'var(--orange)',flexShrink:0}}/>
      <div style={{fontSize:'13px',color:'var(--orange-ink)',lineHeight:1.45}}>
        <strong>Pause obligatoire</strong> — {h}h{String(m).padStart(2,'0')} de travail : il te faut au moins
        {' '}<strong>{required} min</strong> de pause{taken > 0 ? ` (déjà ${taken} min)` : ''}.
        <div style={{fontSize:'11px',opacity:.8}}>Art. 15 de la loi sur le travail</div>
      </div>
    </div>
  )
}
