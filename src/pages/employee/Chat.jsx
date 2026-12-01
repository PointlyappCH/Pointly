import { Link } from 'react-router-dom'
import ChatScreen from '../../components/ChatScreen'

export default function EmpChat() {
  return (
    <ChatScreen
      backTo="/emp"
      nav={
        <div className="nav">
          <Link to="/emp" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-layout-dashboard"/>Accueil</div></Link>
          <Link to="/emp/planning" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-calendar"/>Planning</div></Link>
          <Link to="/emp/dispo" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-adjustments"/>Dispos</div></Link>
          <div className="nav-item active"><i className="ti ti-message-2"/>Chat</div>
          <Link to="/emp/profile" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-user-circle"/>Profil</div></Link>
        </div>
      }
    />
  )
}
