import { fmtHours } from '../../lib/format'

// « Carnet clair » : un grand chiffre, des graphiques sobres, les alertes en bas.
// Reçoit uniquement des données déjà calculées par la page Statistiques.
//   bars     : [{ label, hours }]   heures par jour / semaine / mois
//   sectors  : [[nom, heures]]      répartition par secteur (peut contenir « ⚠️ Sans secteur »)
//   people   : [{ name, hours }]    classement
//   colorOf  : (nom, index) => couleur
const MISSING = '⚠️ Sans secteur'

function Bars({ bars }) {
  const max = Math.max(...bars.map(b => b.hours), 0.0001)
  const W = 320, H = 96, pad = 16
  const n = bars.length
  const step = (W - pad) / Math.max(n, 1)
  const bw = Math.max(3, Math.min(26, step * 0.68))
  const best = bars.reduce((bi, b, i) => (b.hours > bars[bi].hours ? i : bi), 0)
  const every = n > 14 ? Math.ceil(n / 10) : 1               // étiquettes espacées si beaucoup de barres
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} width="100%" role="img"
      aria-label={`Heures par période, maximum ${fmtHours(max)}`}>
      {[0.5, 1].map(f => (
        <line key={f} x1={pad / 2} x2={W} y1={H - H * f * 0.9} y2={H - H * f * 0.9} stroke="var(--border)" strokeWidth="1" strokeDasharray="3 3" />
      ))}
      {bars.map((b, i) => {
        const h = b.hours > 0 ? Math.max(3, (b.hours / max) * H * 0.9) : 0
        const x = pad / 2 + i * step + (step - bw) / 2
        return (
          <g key={i}>
            <rect x={x} y={H - h} width={bw} height={h} rx="3" fill={i === best ? 'var(--accent)' : 'var(--accent)'} opacity={i === best ? 1 : 0.35} />
            {i === best && b.hours > 0 && (
              <text x={x + bw / 2} y={H - h - 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--text)">{fmtHours(b.hours)}</text>
            )}
            {i % every === 0 && (
              <text x={x + bw / 2} y={H + 13} textAnchor="middle" fontSize="9" fill="var(--text2)">{b.label}</text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export default function StatsHero({
  periodLabel, hours, people, activeDays, liters, fuelEnabled,
  bars, sectors, peopleRows, colorOf, noSectorHours, onFixNoSector,
}) {
  const sectorSum = sectors.reduce((a, [, h]) => a + h, 0)
  const lph = hours > 0 && liters > 0 ? liters / hours : null
  const maxPerson = Math.max(...peopleRows.map(p => p.hours), 0.0001)
  const label = { fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 8 }

  return (
    <div className="card" style={{ padding: '18px 16px', display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Grand chiffre */}
      <div>
        <div style={{ fontSize: 12, color: 'var(--text2)' }}>{periodLabel}</div>
        <div style={{ fontSize: 44, fontWeight: 700, lineHeight: 1.1, fontFamily: 'var(--mono)' }}>
          {fmtHours(hours)}
        </div>
        <div style={{ fontSize: 13, color: 'var(--text2)' }}>
          {people} {people > 1 ? 'personnes' : 'personne'} · {activeDays} {activeDays > 1 ? 'jours travaillés' : 'jour travaillé'}
          {people > 0 && ` · ${fmtHours(hours / people)} par personne`}
        </div>
      </div>

      {/* Graphique par période */}
      {bars.length > 0 && hours > 0 && <Bars bars={bars} />}

      {/* Carburant */}
      {fuelEnabled && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, padding: '12px 0', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text2)' }}>Carburant</div>
            <div style={{ fontSize: 24, fontWeight: 700 }}>{Math.round(liters).toLocaleString('fr-CH')} L</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text2)' }}>Consommation</div>
            <div style={{ fontSize: 24, fontWeight: 700 }}>{lph ? lph.toLocaleString('fr-CH', { maximumFractionDigits: 2 }) : '—'}{lph && <span style={{ fontSize: 13, color: 'var(--text2)', fontWeight: 400 }}> L/h</span>}</div>
          </div>
        </div>
      )}

      {/* Secteurs : barre empilée + légende */}
      {sectors.length > 0 && sectorSum > 0 && (
        <div>
          <div style={label}>Par secteur</div>
          <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', gap: 2 }}>
            {sectors.map(([n, h], i) => (
              <div key={n} title={`${n} · ${fmtHours(h)}`} style={{ flex: h, background: n === MISSING ? 'var(--orange)' : colorOf(n, i) }} />
            ))}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', fontSize: 12, marginTop: 10 }}>
            {sectors.map(([n, h], i) => (
              <span key={n} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: n === MISSING ? 'var(--orange-ink)' : 'var(--text)' }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: n === MISSING ? 'var(--orange)' : colorOf(n, i) }} />
                {n.replace('⚠️ ', '')} <b>{Math.round(h / sectorSum * 100)} %</b>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Classement des personnes */}
      {peopleRows.length > 0 && (
        <div>
          <div style={label}>Classement</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {peopleRows.slice(0, 6).map((p, i) => (
              <div key={p.name}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span>{p.name}</span><span style={{ fontFamily: 'var(--mono)' }}>{fmtHours(p.hours)}</span>
                </div>
                <div style={{ height: 6, borderRadius: 3, background: 'var(--surface2)', marginTop: 3 }}>
                  <div style={{ height: 6, borderRadius: 3, width: `${p.hours / maxPerson * 100}%`, background: colorOf(p.name, i) }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Alerte */}
      {noSectorHours > 0.05 && (
        <div onClick={onFixNoSector} role={onFixNoSector ? 'button' : undefined}
          style={{ padding: '10px 12px', background: 'var(--orange-bg)', color: 'var(--orange-ink)', borderRadius: 'var(--rs)', fontSize: 13, display: 'flex', gap: 8, alignItems: 'center', cursor: onFixNoSector ? 'pointer' : 'default' }}>
          <i className="ti ti-alert-triangle" />
          {fmtHours(noSectorHours)} sans secteur : à corriger dans « Corrections »
        </div>
      )}
    </div>
  )
}
