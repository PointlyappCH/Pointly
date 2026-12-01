import { useState } from 'react'
import SheetClose from './SheetClose'

// Bouton « Déconnexion » avec confirmation, pour éviter de se déconnecter par erreur
// (et de devoir retaper son mot de passe sur le terrain).
export default function LogoutButton({ onConfirm }) {
  const [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false)

  async function confirm() {
    setBusy(true)
    try { await onConfirm() } finally { setBusy(false); setAsk(false) }
  }

  return (
    <>
      <div className="card">
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'8px 0',cursor:'pointer'}} onClick={()=>setAsk(true)}>
          <span style={{fontSize:'14px',fontWeight:'700',color:'var(--red)'}}>Déconnexion</span>
          <i className="ti ti-logout" style={{color:'var(--red)',fontSize:'20px'}}/>
        </div>
      </div>

      {ask && (
        <div className="modal-bg" onClick={()=>setAsk(false)}>
          <div className="ms" onClick={e=>e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{textAlign:'center',padding:'4px 0 16px'}}>
              <div style={{width:'52px',height:'52px',borderRadius:'50%',background:'var(--red-bg)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 12px'}}>
                <i className="ti ti-logout" style={{fontSize:'24px',color:'var(--red)'}}/>
              </div>
              <div style={{fontSize:'18px',fontWeight:'800',marginBottom:'6px'}}>Se déconnecter ?</div>
              <div style={{fontSize:'13px',color:'var(--text2)',lineHeight:'1.5'}}>
                Il faudra retaper ton email et ton mot de passe pour revenir.<br/>
                Un pointage en cours continue de tourner.
              </div>
            </div>
            <button className="btn btn-r" onClick={confirm} disabled={busy}>
              <i className="ti ti-logout"/>{busy ? '…' : 'Oui, me déconnecter'}
            </button>
            <button className="btn btn-s" style={{marginTop:'8px'}} onClick={()=>setAsk(false)}>Annuler</button>
          </div>
        </div>
      )}
    </>
  )
}
