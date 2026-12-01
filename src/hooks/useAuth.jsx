import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null)
  const [profile, setProfile] = useState(null)
  const [company, setCompany] = useState(null)
  const [loading, setLoading] = useState(true)

  async function loadProfile(userId) {
    if (!userId) return
    for (let i = 0; i < 3; i++) {
      // Fiche complète via la fonction serveur (la table ne montre que l'annuaire)
      const { data: own } = await supabase.rpc('profiles_full').eq('id', userId).maybeSingle()
      let prof = own
      if (prof) {
        const { data: co } = await supabase.from('companies').select('*').eq('id', prof.company_id).maybeSingle()
        prof = { ...prof, companies: co || null }
      }
      if (prof) {
        // Employé archivé : on le déconnecte, il n'a plus accès à l'entreprise
        if (prof.archived_at) {
          await supabase.auth.signOut()
          setUser(null); setProfile(null); setCompany(null)
          return 'archived'
        }
        setProfile(prof)
        setCompany(prof.companies || null)
        return 'ok'
      }
      await new Promise(r => setTimeout(r, 1000))
    }
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null)
      if (session?.user) loadProfile(session.user.id).finally(()=>setLoading(false))
      else setLoading(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, session) => {
      setUser(session?.user ?? null)
      if (session?.user) await loadProfile(session.user.id)
      else { setProfile(null); setCompany(null) }
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  async function signIn(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    if (data.user) {
      const status = await loadProfile(data.user.id)
      if (status === 'archived') throw new Error('ARCHIVED')
    }
    return data
  }

  async function signOut() {
    await supabase.auth.signOut()
    setUser(null); setProfile(null); setCompany(null)
  }

  async function registerCompany({ companyName, fullName, email, password, sector, pauseMode }) {
    const { data: authData, error: authErr } = await supabase.auth.signUp({ email, password })
    if (authErr) throw authErr
    // L'identifiant est créé ici : pas besoin de relire l'entreprise juste après
    // (la base ne la rend visible qu'une fois le profil admin créé).
    const co = { id: crypto.randomUUID() }
    const { error: coErr } = await supabase.from('companies')
      .insert({ id: co.id, name: companyName, sector, pause_mode: pauseMode })
    if (coErr) throw coErr
    const { error: profErr } = await supabase.from('profiles').upsert({
      id: authData.user.id, company_id: co.id, full_name: fullName,
      email, role: 'admin', poste: 'Administrateur',
    })
    if (profErr) throw profErr
    await loadProfile(authData.user.id)
    return authData
  }

  async function addEmployee({ fullName, email, password, poste, contract, hDue, vacDroit, cycle, role='employee', hireDate=null }) {
    if (!company) throw new Error('Pas de société')
    // Passe par une fonction serveur : créer le compte depuis le navigateur
    // écraserait la session de l'admin connecté.
    const { data, error } = await supabase.functions.invoke('create-employee', {
      body: { fullName, email, password, poste, contract, hDue, vacDroit, cycle, role, hireDate },
    })

    let errMsg = null
    if (data?.error) errMsg = data.error
    else if (error) {
      try {
        const ctx = await error.context?.json?.()
        errMsg = ctx?.error || error.message
      } catch { errMsg = error.message }
    }
    if (errMsg) throw new Error(errMsg)

    // Heures « pas fixes » (vide) et 0 jour de vacances : on enregistre exactement la saisie
    if (data?.user_id) {
      await supabase.from('profiles')
        .update({ h_due: hDue ?? null, vac_droit: vacDroit ?? 0, hire_date: hireDate || null })
        .eq('id', data.user_id)
    }
    return data
  }

  async function updateEmployee(profileId, updates) {
    const { error } = await supabase.from('profiles').update(updates).eq('id', profileId)
    if (error) throw error
  }

  async function refreshProfile() {
    if (user) await loadProfile(user.id)
  }

  function mkIni(name='') {
    const p = name.trim().split(' ')
    return ((p[0]||'').substring(0,2)+(p[1]||'').substring(0,1)).toUpperCase()
  }

  // Thème visuel de l'entreprise : Classique (Lagon doux) ou Montagne (cockpit).
  // En Classique, la couleur de marque de l'entreprise remplace la couleur principale.
  // Sauge, Ardoise, Plan des pistes et Montagne ont leur propre palette complète.
  useEffect(() => {
    const root = document.documentElement
    const theme = ['sage','slate','pistes','mountain'].includes(company?.theme) ? company.theme : 'classic'
    root.dataset.theme = theme
    const brand = company?.brand_color
    // '#1A1A2E' était l'ancienne couleur par défaut : on la traite comme « pas de couleur choisie »
    if (theme === 'classic' && brand && brand.toUpperCase() !== '#1A1A2E') root.style.setProperty('--accent', brand)
    else root.style.removeProperty('--accent')
    const meta = document.querySelector('meta[name="theme-color"]')
    const bars = { classic:'#F3F7F8', sage:'#F5F6F1', slate:'#F4F5F7', pistes:'#F3F6F8', mountain:'#0D1014' }
    if (meta) meta.setAttribute('content', bars[theme])
  }, [company])

  const isAdmin     = profile?.role === 'admin'
  const isModerator = profile?.role === 'moderator'
  const isEmployee  = profile?.role === 'employee'
  const isFiduciary = profile?.role === 'fiduciary' // lecture seule : export des heures et du carburant
  const canManage   = isAdmin || isModerator  // peut gérer planning, équipe, etc.
  const canExport   = isAdmin || isFiduciary  // l'admin et la fiduciaire peuvent exporter
  // Statistiques : toujours l'admin et la fiduciaire ; toute l'équipe si l'admin l'a choisi
  const canSeeStats = isAdmin || isFiduciary || company?.stats_visibility === 'all'

  return (
    <AuthContext.Provider value={{
      user, profile, company, loading,
      signIn, signOut, registerCompany, addEmployee, updateEmployee, refreshProfile,
      isAdmin, isModerator, isEmployee, isFiduciary, canManage, canExport, canSeeStats,
      initials: profile ? mkIni(profile.full_name) : '',
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
