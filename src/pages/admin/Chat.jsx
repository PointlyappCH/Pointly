import { Link } from 'react-router-dom'
import ChatScreen from '../../components/ChatScreen'

export default function AdminChat() {
  return (
    <ChatScreen
      backTo="/admin"
      nav={
        <div className="nav">
          <Link to="/admin" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-layout-dashboard"/>Accueil</div></Link>
          <Link to="/admin/planning" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-calendar"/>Planning</div></Link>
          <Link to="/admin/team" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-users"/>Équipe</div></Link>
          <div className="nav-item active"><i className="ti ti-message-2"/>Chat</div>
          <Link to="/admin/profile" style={{textDecoration:'none',flex:1}}><div className="nav-item"><i className="ti ti-user-circle"/>Profil</div></Link>
        </div>
      }
    />
  )
}
