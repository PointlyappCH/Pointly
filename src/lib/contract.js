// Heures dues et vacances d'une fiche.
// h_due vide (null) = « pas d'heures fixes » : on compte les heures sans calculer d'heures supp.
// vac_droit à 0 = pas de vacances payées (ex. salaire au mois qui les inclut).
export function dueOf(p) {
  const v = p?.h_due
  if (v === null || v === undefined || v === '') return null
  return Number(v)
}
export const vacRightOf = p => (p?.vac_droit === null || p?.vac_droit === undefined ? 0 : Number(p.vac_droit))
export const vacLeftOf  = p => vacRightOf(p) - Number(p?.vac_pris || 0)
