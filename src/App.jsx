import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './hooks/useAuth'

import Login              from './pages/Login'

// Chaque page n'est téléchargée qu'au moment où on l'ouvre (démarrage plus rapide en 3G)
const SetPassword = lazy(() => import('./pages/SetPassword'))
const Register = lazy(() => import('./pages/Register'))
const AdminHome = lazy(() => import('./pages/admin/Home'))
const AdminPlanning = lazy(() => import('./pages/admin/Planning'))
const AdminDayView = lazy(() => import('./pages/admin/DayView'))
const AdminTeam = lazy(() => import('./pages/admin/Team'))
const AdminChat = lazy(() => import('./pages/admin/Chat'))
const AdminProfile = lazy(() => import('./pages/admin/Profile'))
const AdminCorrections = lazy(() => import('./pages/admin/Corrections'))
const AdminExport = lazy(() => import('./pages/admin/Export'))
const AdminExchanges = lazy(() => import('./pages/admin/Exchanges'))
const AdminSettings = lazy(() => import('./pages/admin/Settings'))
const AdminToday = lazy(() => import('./pages/admin/Today'))
const AdminStats = lazy(() => import('./pages/admin/Stats'))
const EmpHome = lazy(() => import('./pages/employee/Home'))
const EmpPlanning = lazy(() => import('./pages/employee/Planning'))
const EmpDayView = lazy(() => import('./pages/employee/DayView'))
const EmpDispo = lazy(() => import('./pages/employee/Dispo'))
const EmpChat = lazy(() => import('./pages/employee/Chat'))
const EmpProfile = lazy(() => import('./pages/employee/Profile'))
const EmpExchanges = lazy(() => import('./pages/employee/Exchanges'))

function ProtectedRoute({ children, requireAdmin, requireManager, allowFiduciary }) {
  const { user, profile, loading } = useAuth()
  if (loading) return <div className="loading-screen"><div className="spinner"/></div>
  if (!user)   return <Navigate to="/login" replace />
  // Mot de passe provisoire donné par l'admin : l'employé choisit le sien d'abord
  if (profile?.must_change_password) return <Navigate to="/set-password" replace />
  // La fiduciaire n'a accès qu'à son espace d'export
  if (profile?.role === 'fiduciary' && !allowFiduciary) return <Navigate to="/fiduciaire" replace />
  // Admin seulement
  if (requireAdmin && profile?.role !== 'admin') return <Navigate to="/emp" replace />
  // Admin ou Modérateur
  if (requireManager && profile?.role !== 'admin' && profile?.role !== 'moderator') return <Navigate to="/emp" replace />
  return children
}

// Statistiques : selon le réglage de l'entreprise (admin + fiduciaire, ou toute l'équipe)
function StatsRoute() {
  const { canSeeStats } = useAuth()
  if (!canSeeStats) return <Navigate to="/" replace />
  return <AdminStats />
}

function FiduRoute() {
  const { profile } = useAuth()
  if (profile?.role !== 'fiduciary') return <Navigate to="/" replace />
  return <AdminExport />
}

function RootRedirect() {
  const { user, profile, loading } = useAuth()
  if (loading) return <div className="loading-screen"><div className="spinner"/></div>
  if (!user)   return <Navigate to="/login" replace />
  if (profile?.role === 'fiduciary') return <Navigate to="/fiduciaire" replace />
  if (profile?.role === 'admin' || profile?.role === 'moderator') return <Navigate to="/admin" replace />
  return <Navigate to="/emp" replace />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<div className="loading-screen"><div className="spinner"/></div>}>
        <Routes>
          <Route path="/"         element={<RootRedirect />} />
          <Route path="/login"    element={<Login />} />
          <Route path="/register" element={<Register />} />

          {/* Admin + Modérateur */}
          <Route path="/set-password"      element={<SetPassword />} /> 
          <Route path="/admin"             element={<ProtectedRoute requireManager><AdminHome /></ProtectedRoute>} />
          <Route path="/admin/planning"    element={<ProtectedRoute requireManager><AdminPlanning /></ProtectedRoute>} />
          <Route path="/admin/day"         element={<ProtectedRoute requireManager><AdminDayView /></ProtectedRoute>} />
          <Route path="/admin/team"        element={<ProtectedRoute requireManager><AdminTeam /></ProtectedRoute>} />
          <Route path="/admin/chat"        element={<ProtectedRoute requireManager><AdminChat /></ProtectedRoute>} />
          <Route path="/admin/profile"     element={<ProtectedRoute requireManager><AdminProfile /></ProtectedRoute>} />
          <Route path="/admin/corrections" element={<ProtectedRoute requireManager><AdminCorrections /></ProtectedRoute>} />
          <Route path="/admin/exchanges"   element={<ProtectedRoute requireManager><AdminExchanges /></ProtectedRoute>} />
          <Route path="/admin/settings"    element={<ProtectedRoute requireManager><AdminSettings /></ProtectedRoute>} />
          <Route path="/admin/today"       element={<ProtectedRoute requireManager><AdminToday /></ProtectedRoute>} />
          <Route path="/admin/stats"       element={<ProtectedRoute allowFiduciary><StatsRoute /></ProtectedRoute>} />

          {/* Admin SEULEMENT — export heures */}
          <Route path="/admin/export"      element={<ProtectedRoute requireAdmin><AdminExport /></ProtectedRoute>} />

          {/* Fiduciaire — lecture seule : export des heures et du carburant */}
          <Route path="/fiduciaire"        element={<ProtectedRoute allowFiduciary><FiduRoute /></ProtectedRoute>} />

          {/* Employé */}
          <Route path="/emp"              element={<ProtectedRoute><EmpHome /></ProtectedRoute>} />
          <Route path="/emp/planning"     element={<ProtectedRoute><EmpPlanning /></ProtectedRoute>} />
          <Route path="/emp/day"          element={<ProtectedRoute><EmpDayView /></ProtectedRoute>} />
          <Route path="/emp/dispo"        element={<ProtectedRoute><EmpDispo /></ProtectedRoute>} />
          <Route path="/emp/chat"         element={<ProtectedRoute><EmpChat /></ProtectedRoute>} />
          <Route path="/emp/profile"      element={<ProtectedRoute><EmpProfile /></ProtectedRoute>} />
          <Route path="/emp/exchanges"    element={<ProtectedRoute><EmpExchanges /></ProtectedRoute>} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  )
}
