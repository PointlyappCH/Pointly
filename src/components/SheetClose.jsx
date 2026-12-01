// Croix de fermeture en haut à droite des fenêtres (modales).
// Elle « clique » sur le fond de la fenêtre, qui contient déjà la logique de fermeture :
// pas besoin de la recâbler pour chaque fenêtre de l'app.
export default function SheetClose() {
  return (
    <button type="button" className="ms-x" aria-label="Fermer"
      onClick={e => { e.stopPropagation(); e.currentTarget.closest('.modal-bg')?.click() }}>
      <i className="ti ti-x"/>
    </button>
  )
}
