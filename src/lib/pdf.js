// Chargement à la demande de jsPDF (gros paquet : chargé seulement quand on exporte)
export async function loadPdf() {
  const [{ jsPDF }, { applyPlugin }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  applyPlugin(jsPDF)
  return jsPDF
}
