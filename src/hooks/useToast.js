import { useState, useRef, useCallback, useEffect } from 'react'

// Message temporaire (toast) : un seul endroit pour toute l'application.
//   const [toast, showToast] = useToast()
//   showToast('Enregistré ✅')
//   {toast && <div className="toast">{toast}</div>}
export function useToast(duration = 2800) {
  const [toast, setToast] = useState('')
  const timer = useRef(null)

  const showToast = useCallback(msg => {
    setToast(msg)
    clearTimeout(timer.current)                       // un nouveau message remplace l'ancien proprement
    timer.current = setTimeout(() => setToast(''), duration)
  }, [duration])

  useEffect(() => () => clearTimeout(timer.current), [])   // pas de mise à jour après démontage
  return [toast, showToast]
}
