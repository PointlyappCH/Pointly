// Message temporaire en bas d'écran. Utilisation : <Toast text={toast} /> avec useToast()
export default function Toast({ text }) {
  return text ? <div className="toast">{text}</div> : null
}
