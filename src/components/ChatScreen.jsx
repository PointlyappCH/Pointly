import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { format, isToday, isYesterday } from 'date-fns'
import { fr } from 'date-fns/locale'
import { useAuth } from '../hooks/useAuth'
import { supabase } from '../lib/supabase'
import SheetClose from './SheetClose'

// Écran de chat partagé par l'admin et les employés.
// • Canaux : créés par l'admin, ouverts à toute l'équipe ou à certaines personnes
// • Privés : conversations à deux, lisibles uniquement par ces deux personnes
//   (la base de données refuse à toute autre personne, admin compris)

function mkIni(name = '') { const p = name.trim().split(' '); return ((p[0] || '').substring(0, 2) + (p[1] || '').substring(0, 1)).toUpperCase() }
function when(d) {
  const x = new Date(d)
  if (isToday(x)) return format(x, 'HH:mm')
  if (isYesterday(x)) return 'hier ' + format(x, 'HH:mm')
  return format(x, 'd MMM HH:mm', { locale: fr })
}

function Avatar({ p, size = 30 }) {
  return (
    <div className="av" style={{ width: size, height: size, fontSize: Math.round(size / 3) + 'px', background: p?.color_bg || '#E6F1FB', color: p?.color_fg || '#185FA5' }}>
      {mkIni(p?.full_name || '')}
    </div>
  )
}

export default function ChatScreen({ backTo, nav }) {
  const { profile, company } = useAuth()
  const isAdmin = profile?.role === 'admin'

  const [channels, setChannels] = useState([])
  const [members, setMembers]   = useState([])   // { channel_id, user_id }
  const [people, setPeople]     = useState([])   // l'équipe (pour les privés et les membres)
  const [view, setView]         = useState(null) // { type:'channel', id } | { type:'dms' } | { type:'dm', userId }
  const [messages, setMessages] = useState([])
  const [dmThreads, setDmThreads] = useState([]) // conversations privées : { other, last }
  const [input, setInput]       = useState('')
  const [toast, setToast]       = useState('')
  const [picking, setPicking]   = useState(false) // choisir un destinataire
  const [manage, setManage]     = useState(false) // gérer les canaux (admin)
  const bottomRef = useRef(null)

  function showToast(m) { setToast(m); setTimeout(() => setToast(''), 2800) }

  // ── Chargements ──
  async function loadChannels() {
    if (!company) return
    const [{ data: ch }, { data: mb }, { data: pp }] = await Promise.all([
      supabase.from('chat_channels').select('*').eq('company_id', company.id).order('is_default', { ascending: false }).order('name'),
      supabase.from('chat_channel_members').select('*'),
      supabase.from('profiles').select('id, full_name, color_bg, color_fg, role, archived_at')
        .eq('company_id', company.id).is('archived_at', null).neq('role', 'fiduciary').order('full_name'),
    ])
    setChannels(ch || []); setMembers(mb || []); setPeople(pp || [])
    setView(v => v || (ch && ch.length ? { type: 'channel', id: ch[0].id } : { type: 'dms' }))
  }

  async function loadDmThreads() {
    if (!company || !profile) return
    const { data } = await supabase.from('chat_messages')
      .select('id, user_id, recipient_id, content, created_at')
      .eq('company_id', company.id).not('recipient_id', 'is', null)
      .order('created_at', { ascending: false }).limit(400)
    const map = {}
    ;(data || []).forEach(m => {
      const other = m.user_id === profile.id ? m.recipient_id : m.user_id
      if (!map[other]) map[other] = { other, last: m }
    })
    setDmThreads(Object.values(map))
  }

  async function loadMessages() {
    if (!company || !profile || !view) return
    if (view.type === 'dms') { setMessages([]); return }
    let q = supabase.from('chat_messages')
      .select('*, profiles!chat_messages_user_id_fkey(full_name,color_bg,color_fg,role)')
      .eq('company_id', company.id)
    q = view.type === 'channel'
      ? q.eq('channel_id', view.id).is('recipient_id', null)
      : q.or(`and(user_id.eq.${profile.id},recipient_id.eq.${view.userId}),and(user_id.eq.${view.userId},recipient_id.eq.${profile.id})`)
    const { data } = await q.order('created_at', { ascending: true }).limit(200)
    setMessages(data || [])
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 80)
  }

  useEffect(() => { loadChannels(); loadDmThreads() }, [company, profile])
  useEffect(() => { loadMessages() }, [view])

  // Nouveaux messages et changements de canaux en direct
  useEffect(() => {
    if (!company) return
    const ch = supabase.channel('chat-live-' + profile?.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter: `company_id=eq.${company.id}` }, () => { loadMessages(); loadDmThreads() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_channels', filter: `company_id=eq.${company.id}` }, () => loadChannels())
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [company, view])

  async function send() {
    const txt = input.trim()
    if (!txt || !company || !profile || !view || view.type === 'dms') return
    setInput('')
    const row = view.type === 'channel'
      ? { company_id: company.id, user_id: profile.id, channel: 'channel', channel_id: view.id, content: txt }
      : { company_id: company.id, user_id: profile.id, channel: 'dm', recipient_id: view.userId, content: txt }
    const { error } = await supabase.from('chat_messages').insert(row)
    if (error) { setInput(txt); showToast('Message non envoyé : ' + error.message); return }
    loadMessages(); if (view.type === 'dm') loadDmThreads()
  }

  async function removeMessage(m) {
    const { error } = await supabase.from('chat_messages').delete().eq('id', m.id)
    if (error) showToast('Erreur : ' + error.message); else loadMessages()
  }

  const person = id => people.find(p => p.id === id)
  const current = view?.type === 'channel' ? channels.find(c => c.id === view.id) : null
  const dmPerson = view?.type === 'dm' ? person(view.userId) : null
  const memberCount = cid => members.filter(m => m.channel_id === cid).length

  return (
    <div className="screen">
      <div className="topbar" style={{ paddingBottom: 0, flexDirection: 'column', alignItems: 'stretch', gap: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', paddingBottom: '10px' }}>
          {view?.type === 'dm'
            ? <i className="ti ti-arrow-left" style={{ fontSize: '22px', color: 'var(--text2)', cursor: 'pointer' }} onClick={() => setView({ type: 'dms' })}/>
            : <Link to={backTo} style={{ textDecoration: 'none', color: 'var(--text2)' }}><i className="ti ti-arrow-left" style={{ fontSize: '22px' }}/></Link>}
          {view?.type === 'dm'
            ? <><Avatar p={dmPerson} size={28}/><h1 style={{ fontSize: '16px' }}>{dmPerson?.full_name || 'Conversation'}</h1></>
            : <h1>Chat</h1>}
          {isAdmin && view?.type !== 'dm' && (
            <button className="btn btn-s btn-sm" onClick={() => setManage(true)}><i className="ti ti-settings"/>Canaux</button>
          )}
        </div>
        {view?.type !== 'dm' && (
          <div className="tabs">
            {channels.map(c => (
              <div key={c.id} className={`tab ${view?.type === 'channel' && view.id === c.id ? 'active' : ''}`} onClick={() => setView({ type: 'channel', id: c.id })}>
                {c.is_private ? <i className="ti ti-users-group"/> : <i className="ti ti-hash"/>}{c.name}
              </div>
            ))}
            <div className={`tab ${view?.type === 'dms' ? 'active' : ''}`} onClick={() => setView({ type: 'dms' })}>
              <i className="ti ti-lock"/>Privés
            </div>
          </div>
        )}
      </div>

      {/* ── Liste des conversations privées ── */}
      {view?.type === 'dms' && (
        <div className="content">
          <div style={{ background: 'var(--blue-bg)', color: 'var(--blue-ink)', borderRadius: 'var(--rs)', padding: '10px 12px', fontSize: '12px', lineHeight: 1.5 }}>
            <i className="ti ti-lock"/> Les messages privés ne sont visibles que par vous et votre interlocuteur. Personne d'autre, même l'administrateur, ne peut les lire.
          </div>
          <button className="btn btn-p" onClick={() => setPicking(true)}><i className="ti ti-message-plus"/>Nouveau message privé</button>
          {dmThreads.length === 0 && (
            <div style={{ textAlign: 'center', fontSize: '13px', color: 'var(--text3)', padding: '16px 0' }}>Aucune conversation privée pour l'instant.</div>
          )}
          {dmThreads.length > 0 && (
            <div className="card" style={{ padding: '4px 14px' }}>
              {dmThreads.map(t => {
                const p = person(t.other)
                return (
                  <div key={t.other} onClick={() => setView({ type: 'dm', userId: t.other })}
                    style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 0', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}>
                    <Avatar p={p} size={36}/>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '14px', fontWeight: 700 }}>{p?.full_name || 'Ancien membre'}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {t.last.user_id === profile?.id ? 'Vous : ' : ''}{t.last.content}
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', color: 'var(--text3)' }}>{when(t.last.created_at)}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Fil de messages (canal ou privé) ── */}
      {view && view.type !== 'dms' && (
        <>
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {current?.is_private && (
              <div style={{ fontSize: '11px', color: 'var(--text3)', textAlign: 'center' }}>
                <i className="ti ti-users-group"/> Canal réservé à {memberCount(current.id)} personne{memberCount(current.id) > 1 ? 's' : ''}{isAdmin ? ' (+ admin)' : ''}
              </div>
            )}
            {view.type === 'dm' && (
              <div style={{ fontSize: '11px', color: 'var(--text3)', textAlign: 'center' }}><i className="ti ti-lock"/> Visible seulement par vous deux</div>
            )}
            {messages.length === 0 && <div style={{ textAlign: 'center', fontSize: '13px', color: 'var(--text3)', padding: '20px 0' }}>Aucun message, écrivez le premier !</div>}
            {messages.map((msg, i) => {
              const isMe = msg.user_id === profile?.id
              const p = msg.profiles
              return (
                <div key={msg.id || i} style={{ alignSelf: isMe ? 'flex-end' : 'flex-start', maxWidth: '82%' }}>
                  {!isMe && view.type === 'channel' && (
                    <div style={{ fontSize: '11px', color: 'var(--text3)', marginBottom: '3px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <Avatar p={p} size={16}/>{p?.full_name?.split(' ')[0]}{p?.role === 'admin' ? ' (Patron)' : ''}
                    </div>
                  )}
                  <div className={`mb ${isMe ? 'mout' : 'min'}`}>{msg.content}</div>
                  <div style={{ fontSize: '10px', color: 'var(--text3)', marginTop: '2px', textAlign: isMe ? 'right' : 'left', display: 'flex', gap: '6px', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                    {when(msg.created_at)}
                    {(isMe || (isAdmin && view.type === 'channel')) && (
                      <span style={{ cursor: 'pointer', textDecoration: 'underline' }} onClick={() => removeMessage(msg)}>supprimer</span>
                    )}
                  </div>
                </div>
              )
            })}
            <div ref={bottomRef}/>
          </div>

          <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', background: 'var(--surface)', display: 'flex', gap: '8px' }}>
            <input className="if" placeholder={view.type === 'dm' ? `Message à ${dmPerson?.full_name?.split(' ')[0] || ''}…` : `Message dans ${current?.name || 'le canal'}…`}
              style={{ flex: 1, padding: '10px 14px' }} value={input}
              onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()}/>
            <button style={{ width: '44px', height: '44px', borderRadius: '50%', background: 'var(--accent)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }} onClick={send} aria-label="Envoyer">
              <i className="ti ti-send" style={{ fontSize: '17px', color: 'var(--on-accent)' }}/>
            </button>
          </div>
        </>
      )}

      {/* ── Choisir à qui écrire en privé ── */}
      {picking && (
        <div className="modal-bg" onClick={() => setPicking(false)}>
          <div className="ms" onClick={e => e.stopPropagation()}>
            <div className="mh"/><SheetClose/>
            <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '12px' }}>Écrire à…</div>
            {people.filter(p => p.id !== profile?.id).map(p => (
              <div key={p.id} onClick={() => { setPicking(false); setView({ type: 'dm', userId: p.id }) }}
                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 0', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}>
                <Avatar p={p} size={34}/>
                <span style={{ flex: 1, fontSize: '14px', fontWeight: 600 }}>{p.full_name}</span>
                {p.role === 'admin' && <span className="badge bb">Patron</span>}
              </div>
            ))}
            <button className="btn btn-s" style={{ marginTop: '12px' }} onClick={() => setPicking(false)}>Annuler</button>
          </div>
        </div>
      )}

      {/* ── Gestion des canaux (admin) ── */}
      {manage && (
        <ManageChannels
          company={company} profile={profile} channels={channels} members={members} people={people}
          onClose={() => setManage(false)}
          onChanged={() => loadChannels()}
          onToast={showToast}
        />
      )}

      {nav}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

// ── Fenêtre de gestion des canaux : créer, renommer, choisir l'accès, supprimer ──
function ManageChannels({ company, profile, channels, members, people, onClose, onChanged, onToast }) {
  const [edit, setEdit] = useState(null)     // { id?, name, is_private, memberIds:Set }
  const [confirmDel, setConfirmDel] = useState(null)
  const [busy, setBusy] = useState(false)

  function openNew() { setEdit({ name: '', is_private: false, memberIds: new Set() }) }
  function openEdit(c) {
    setEdit({ id: c.id, name: c.name, is_private: c.is_private, is_default: c.is_default,
      memberIds: new Set(members.filter(m => m.channel_id === c.id).map(m => m.user_id)) })
  }
  function toggleMember(id) {
    setEdit(e => { const s = new Set(e.memberIds); s.has(id) ? s.delete(id) : s.add(id); return { ...e, memberIds: s } })
  }

  async function save() {
    const name = edit.name.trim()
    if (!name) { onToast('Donne un nom au canal'); return }
    if (edit.is_private && edit.memberIds.size === 0) { onToast('Choisis au moins une personne'); return }
    setBusy(true)
    try {
      let id = edit.id
      if (id) {
        const { error } = await supabase.from('chat_channels').update({ name, is_private: edit.is_private }).eq('id', id)
        if (error) throw error
      } else {
        const { data, error } = await supabase.from('chat_channels')
          .insert({ company_id: company.id, name, is_private: edit.is_private, created_by: profile.id }).select().single()
        if (error) throw error
        id = data.id
      }
      // Membres : on remplace la liste (seulement utile pour un canal réservé)
      await supabase.from('chat_channel_members').delete().eq('channel_id', id)
      if (edit.is_private && edit.memberIds.size) {
        const { error } = await supabase.from('chat_channel_members')
          .insert([...edit.memberIds].map(uid => ({ channel_id: id, user_id: uid })))
        if (error) throw error
      }
      onToast(edit.id ? 'Canal modifié ✅' : 'Canal créé ✅')
      setEdit(null); onChanged()
    } catch (e) {
      onToast(e.code === '23505' ? 'Un canal porte déjà ce nom' : 'Erreur : ' + e.message)
    } finally { setBusy(false) }
  }

  async function remove() {
    setBusy(true)
    const { error } = await supabase.from('chat_channels').delete().eq('id', confirmDel.id)
    setBusy(false)
    if (error) { onToast('Erreur : ' + error.message); return }
    onToast('Canal supprimé'); setConfirmDel(null); onChanged()
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="ms" onClick={e => e.stopPropagation()}>
        <div className="mh"/><SheetClose/>

        {!edit && !confirmDel && (
          <>
            <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '4px' }}>Canaux du chat</div>
            <div style={{ fontSize: '12px', color: 'var(--text2)', marginBottom: '14px' }}>Créez des canaux par équipe ou par secteur. Les messages privés, eux, restent entre deux personnes.</div>
            {channels.map(c => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                <i className={`ti ${c.is_private ? 'ti-users-group' : 'ti-hash'}`} style={{ fontSize: '18px', color: 'var(--text2)' }}/>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '14px', fontWeight: 700 }}>{c.name}</div>
                  <div style={{ fontSize: '11px', color: 'var(--text3)' }}>
                    {c.is_private ? `Réservé à ${members.filter(m => m.channel_id === c.id).length} personne(s)` : "Toute l'équipe"}{c.is_default ? ' · canal principal' : ''}
                  </div>
                </div>
                <button className="btn btn-s btn-sm" onClick={() => openEdit(c)} aria-label="Modifier"><i className="ti ti-pencil"/></button>
                {!c.is_default && (
                  <button className="btn btn-s btn-sm" style={{ color: 'var(--red)' }} onClick={() => setConfirmDel(c)} aria-label="Supprimer"><i className="ti ti-trash"/></button>
                )}
              </div>
            ))}
            <button className="btn btn-p" style={{ marginTop: '14px' }} onClick={openNew}><i className="ti ti-plus"/>Nouveau canal</button>
          </>
        )}

        {edit && (
          <>
            <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '14px' }}>{edit.id ? 'Modifier le canal' : 'Nouveau canal'}</div>
            <div className="iw" style={{ marginBottom: '12px' }}>
              <div className="il">Nom</div>
              <input className="if" value={edit.name} onChange={e => setEdit(x => ({ ...x, name: e.target.value }))} placeholder="Ex: Damage, Atelier, Parc aventure" autoFocus/>
            </div>
            {!edit.is_default && (
              <>
                <div className="il" style={{ marginBottom: '7px' }}>Qui y a accès ?</div>
                {[
                  { k: false, title: "Toute l'équipe", sub: 'Tout le monde voit et écrit dans ce canal' },
                  { k: true,  title: 'Certaines personnes', sub: 'Seuls les membres choisis (et vous) le voient' },
                ].map(o => (
                  <div key={String(o.k)} onClick={() => setEdit(x => ({ ...x, is_private: o.k }))}
                    style={{ border: `2px solid ${edit.is_private === o.k ? 'var(--accent)' : 'var(--border)'}`, borderRadius: 'var(--rs)', padding: '10px 12px', cursor: 'pointer', marginBottom: '8px' }}>
                    <div style={{ fontSize: '14px', fontWeight: 700 }}>{o.title}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text2)' }}>{o.sub}</div>
                  </div>
                ))}
                {edit.is_private && (
                  <div style={{ marginTop: '4px' }}>
                    {people.filter(p => p.id !== profile?.id).map(p => (
                      <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}>
                        <input type="checkbox" checked={edit.memberIds.has(p.id)} onChange={() => toggleMember(p.id)} style={{ width: '18px', height: '18px', accentColor: 'var(--accent)' }}/>
                        <Avatar p={p} size={28}/>
                        <span style={{ fontSize: '14px' }}>{p.full_name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
            <button className="btn btn-p" style={{ marginTop: '14px' }} onClick={save} disabled={busy}><i className="ti ti-check"/>{busy ? '…' : 'Enregistrer'}</button>
            <button className="btn btn-s" style={{ marginTop: '8px' }} onClick={() => setEdit(null)}>Retour</button>
          </>
        )}

        {confirmDel && (
          <>
            <div style={{ textAlign: 'center', padding: '6px 0 14px' }}>
              <div style={{ fontSize: '18px', fontWeight: 800, marginBottom: '6px' }}>Supprimer « {confirmDel.name} » ?</div>
              <div style={{ fontSize: '13px', color: 'var(--text2)', lineHeight: 1.5 }}>Tous les messages de ce canal seront effacés définitivement.</div>
            </div>
            <button className="btn btn-r" onClick={remove} disabled={busy}><i className="ti ti-trash"/>{busy ? '…' : 'Oui, supprimer'}</button>
            <button className="btn btn-s" style={{ marginTop: '8px' }} onClick={() => setConfirmDel(null)}>Annuler</button>
          </>
        )}
      </div>
    </div>
  )
}
