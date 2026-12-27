import { useState, useEffect, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { supabase } from '../../lib/supabase'
import FuelStats from '../../components/FuelStats'
import StatsHero from '../../components/stats/StatsHero'
import {
  format, startOfWeek, endOfWeek, startOfMonth, endOfMonth,
  startOfYear, endOfYear, eachDayOfInterval, eachMonthOfInterval,
  addDays, subDays, addWeeks, subWeeks,
  addMonths, subMonths, addYears, subYears, isSameDay, isSameMonth,
  isToday, eachWeekOfInterval, getISOWeek,
} from 'date-fns'
import { fr } from 'date-fns/locale'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'

/* Palette stable : chaque employé / secteur garde sa couleur d'une vue à l'autre */
const PALETTE = [
  '#185FA5','#1D9E75','#EF9F27','#8B5CF6','#E24B4A',
  '#0A5E45','#B75CE0','#3E7CB1','#C4562E','#5B7C99',
]
function colorOf(name, index) {
  return PALETTE[index % PALETTE.length]
}

function fmtH(h) {
  if (!h && h !== 0) return '0h00'
  const tot = Math.round(h * 60)            // minutes entières : évite « 11h60 »
  const ih = Math.floor(tot / 60)
  const im = tot % 60
  return `${ih}h${String(im).padStart(2, '0')}`
}

/* Saison d'hiver : du 1er novembre au 15 avril. Hors saison (mai–octobre) : la dernière saison terminée. */
function seasonBounds(d) {
  const y = d.getMonth() >= 10 ? d.getFullYear() : d.getFullYear() - 1
  return { start: new Date(y, 10, 1), end: new Date(y + 1, 3, 15), label: `${y}–${String(y + 1).slice(2)}` }
}

const PERIODS = [
  { k: 'day',   label: 'Jour' },
  { k: 'week',  label: 'Semaine' },
  { k: 'month', label: 'Mois' },
  { k: 'year',  label: 'Année' },
  { k: 'season', label: 'Saison' },
]

export default function AdminStats() {
  const { company, profile } = useAuth()
  const navigate = useNavigate()
  const isManager = profile?.role === 'admin' || profile?.role === 'moderator'
  const backTo = profile?.role === 'fiduciary' ? '/fiduciaire' : isManager ? '/admin' : '/emp/profile'

  const [period, setPeriod] = useState('week')
  const [cursor, setCursor] = useState(new Date())
  const [splitBy, setSplitBy] = useState('employee')  // 'employee' | 'sector'
  const [view, setView] = useState('hours')            // 'hours' | 'fuel'

  const [emps, setEmps] = useState([])
  const [logs, setLogs] = useState([])
  const [segs, setSegs] = useState([])
  const [fuel, setFuel] = useState([])
  const [loading, setLoading] = useState(true)

  /* ── Bornes de la période ── */
  const { start, end } = useMemo(() => {
    switch (period) {
      case 'day':   return { start: cursor, end: cursor }
      case 'week':  return { start: startOfWeek(cursor, { weekStartsOn: 1 }), end: endOfWeek(cursor, { weekStartsOn: 1 }) }
      case 'month': return { start: startOfMonth(cursor), end: endOfMonth(cursor) }
      case 'season': { const b = seasonBounds(cursor); return { start: b.start, end: b.end } }
      default:      return { start: startOfYear(cursor), end: endOfYear(cursor) }
    }
  }, [period, cursor])

  const periodLabel = useMemo(() => {
    switch (period) {
      case 'day':   return isToday(cursor) ? "Aujourd'hui" : format(cursor, 'EEEE d MMMM', { locale: fr })
      case 'week':  return `${format(start, 'd MMM', { locale: fr })} — ${format(end, 'd MMM yyyy', { locale: fr })}`
      case 'month': return format(cursor, 'MMMM yyyy', { locale: fr })
      case 'season': return `Saison ${seasonBounds(cursor).label} · 1 nov. → 15 avr.`
      default:      return format(cursor, 'yyyy')
    }
  }, [period, cursor, start, end])

  function shift(dir) {
    setCursor(c => {
      if (period === 'day')   return dir > 0 ? addDays(c, 1)   : subDays(c, 1)
      if (period === 'week')  return dir > 0 ? addWeeks(c, 1)  : subWeeks(c, 1)
      if (period === 'month') return dir > 0 ? addMonths(c, 1) : subMonths(c, 1)
      if (period === 'season') return dir > 0 ? addYears(c, 1) : subYears(c, 1)
      return dir > 0 ? addYears(c, 1) : subYears(c, 1)
    })
  }

  /* ── Chargement ── */
  async function load() {
    if (!company) return
    setLoading(true)
    const sKey = format(start, 'yyyy-MM-dd')
    const eKey = format(end, 'yyyy-MM-dd')

    const [{ data: e }, { data: l }] = await Promise.all([
      supabase.from('profiles').select('id, company_id, full_name, role, poste, color_bg, color_fg, archived_at')
        .eq('company_id', company.id).order('full_name'),
      supabase.from('time_logs')
        .select('*, profiles!time_logs_user_id_fkey(full_name)')
        .eq('company_id', company.id)
        .gte('log_date', sKey).lte('log_date', eKey),
    ])
    setEmps(e || [])
    setLogs(l || [])

    if (company.sectors_enabled) {
      const { data: sg } = await supabase.from('shift_segments')
        .select('*')
        .eq('company_id', company.id)
        .gte('started_at', start.toISOString())
        .lt('started_at', new Date(end.getTime() + 86400000).toISOString())
      setSegs(sg || [])
    } else {
      setSegs([])
    }
    if (company.fuel_enabled) {
      const from = new Date(start); from.setHours(0, 0, 0, 0)
      const to = new Date(end); to.setHours(0, 0, 0, 0); to.setDate(to.getDate() + 1)
      const { data: fl } = await supabase.from('fuel_logs').select('*')
        .eq('company_id', company.id).eq('kind', 'vehicle')
        .gte('filled_at', from.toISOString()).lt('filled_at', to.toISOString())
      setFuel(fl || [])
    } else {
      setFuel([])
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [company, period, cursor])

  /* ── Séries : une "tranche" de temps par barre ── */
  const buckets = useMemo(() => {
    if (period === 'day') {
      return Array.from({ length: 24 }, (_, h) => ({
        key: String(h),
        label: `${String(h).padStart(2, '0')}h`,
        test: d => d.getHours() === h,
      }))
    }
    if (period === 'week' || period === 'month') {
      return eachDayOfInterval({ start, end }).map(d => ({
        key: format(d, 'yyyy-MM-dd'),
        label: period === 'week' ? format(d, 'EEE', { locale: fr }) : format(d, 'd'),
        test: x => isSameDay(x, d),
      }))
    }
    if (period === 'season') {
      return eachWeekOfInterval({ start, end }, { weekStartsOn: 1 }).map(w => ({
        key: format(w, 'yyyy-MM-dd'),
        label: 'S' + getISOWeek(w),
        test: x => { const t = x.getTime(); return t >= w.getTime() && t < addDays(w, 7).getTime() },
      }))
    }
    return eachMonthOfInterval({ start, end }).map(m => ({
      key: format(m, 'yyyy-MM'),
      label: format(m, 'MMM', { locale: fr }),
      test: x => isSameMonth(x, m),
    }))
  }, [period, start, end])

  /* Clés de découpage : employés ou secteurs */
  const series = useMemo(() => {
    if (splitBy === 'sector') {
      const names = [...new Set(segs.filter(s => s.ended_at).map(s => s.sector))].sort()
      return names.map((n, i) => ({ id: n, name: n, color: colorOf(n, i) }))
    }
    const ids = [...new Set(logs.map(l => l.user_id))]
    return ids.map((id, i) => {
      const emp = emps.find(e => e.id === id)
      const log = logs.find(l => l.user_id === id)
      return {
        id,
        name: emp?.full_name || log?.profiles?.full_name || 'Inconnu',
        color: colorOf(id, i),
      }
    }).sort((a, b) => a.name.localeCompare(b.name))
  }, [splitBy, logs, segs, emps])

  /* Données du graphique empilé */
  const chartData = useMemo(() => {
    return buckets.map(b => {
      const row = { label: b.label }
      series.forEach(s => { row[s.name] = 0 })

      if (splitBy === 'sector') {
        segs.filter(s => s.ended_at).forEach(s => {
          const st = new Date(s.started_at)
          if (!b.test(st)) return
          const h = (new Date(s.ended_at) - st) / 3600000
          row[s.sector] = +( (row[s.sector] || 0) + h ).toFixed(2)
        })
      } else {
        logs.forEach(l => {
          if (!l.punched_in) return
          const st = new Date(l.punched_in)
          if (!b.test(st)) return
          const name = emps.find(e => e.id === l.user_id)?.full_name
            || l.profiles?.full_name || 'Inconnu'
          const h = l.net_hours != null
            ? l.net_hours
            : (l.punched_out ? (new Date(l.punched_out) - st) / 3600000 : 0)
          row[name] = +( (row[name] || 0) + h ).toFixed(2)
        })
      }
      return row
    })
  }, [buckets, series, splitBy, logs, segs, emps])

  /* ── Totaux ── */
  const totals = useMemo(() => {
    const map = {}
    series.forEach(s => { map[s.name] = 0 })
    chartData.forEach(row => {
      series.forEach(s => { map[s.name] += row[s.name] || 0 })
    })
    return Object.entries(map)
      .map(([name, hours]) => ({ name, hours }))
      .filter(x => x.hours > 0)
      .sort((a, b) => b.hours - a.hours)
  }, [chartData, series])

  const sectorTotals = useMemo(() => {
    const m = {}
    segs.filter(g => g.ended_at).forEach(g => { m[g.sector] = (m[g.sector] || 0) + (new Date(g.ended_at) - new Date(g.started_at)) / 3600000 })
    const sorted = Object.entries(m).sort((a, b) => b[1] - a[1])
    // Heures pointées sans aucun secteur : on les montre au lieu de les laisser disparaître
    const missing = logs.reduce((acc, l) => acc + (l.punched_out && l.net_hours != null ? Number(l.net_hours) : 0), 0) - sorted.reduce((acc, [, h]) => acc + h, 0)
    if (missing > 0.05) sorted.push(['⚠️ Sans secteur', missing])
    return sorted
  }, [segs, logs])

  /* ── Tableau de statistiques : heures par personne, carburant saisi et ratio ── */
  const personRows = useMemo(() => {
    const rows = {}
    logs.forEach(l => {
      if (!l.punched_in) return
      const r = rows[l.user_id] || (rows[l.user_id] = { id: l.user_id, hours: 0, days: new Set(), liters: 0 })
      const st = new Date(l.punched_in)
      r.hours += l.net_hours != null ? Number(l.net_hours) : (l.punched_out ? (new Date(l.punched_out) - st) / 3600000 : 0)
      r.days.add(l.log_date)
    })
    fuel.forEach(f => {
      const r = rows[f.user_id] || (rows[f.user_id] = { id: f.user_id, hours: 0, days: new Set(), liters: 0 })
      r.liters += Number(f.liters) || 0
    })
    return Object.values(rows).map(r => ({
      ...r, nDays: r.days.size,
      name: emps.find(e => e.id === r.id)?.full_name || logs.find(l => l.user_id === r.id)?.profiles?.full_name || 'Inconnu',
    })).sort((a, b) => b.hours - a.hours)
  }, [logs, fuel, emps])

  /* Carburant rattaché à un secteur : celui où la personne travaillait au moment du plein */
  const sectorFuel = useMemo(() => {
    const m = {}
    const add = (k, h, l) => { const r = m[k] || (m[k] = { name: k, hours: 0, liters: 0 }); r.hours += h; r.liters += l }
    segs.filter(g => g.ended_at).forEach(g => add(g.sector, (new Date(g.ended_at) - new Date(g.started_at)) / 3600000, 0))
    fuel.forEach(f => {
      const t = new Date(f.filled_at).getTime()
      const g = segs.find(x => x.user_id === f.user_id && x.ended_at && new Date(x.started_at).getTime() <= t && t <= new Date(x.ended_at).getTime())
      add(g ? g.sector : 'Sans secteur', 0, Number(f.liters) || 0)
    })
    return Object.values(m).sort((a, b) => b.hours - a.hours)
  }, [segs, fuel])

  /* Une ligne par semaine (saison) : heures, personnes, secteurs, carburant */
  const weekRows = useMemo(() => {
    if (period !== 'season') return []
    const weeks = eachWeekOfInterval({ start, end }, { weekStartsOn: 1 })
    const sectorNames = [...new Set(segs.filter(g => g.ended_at).map(g => g.sector))].sort()
    return weeks.map(w => {
      const w0 = w.getTime(), w1 = addDays(w, 7).getTime()
      const inWeek = ts => { const t = new Date(ts).getTime(); return t >= w0 && t < w1 }
      const wl = logs.filter(l => l.punched_in && inWeek(l.punched_in))
      const hours = wl.reduce((a, l) => a + (l.net_hours != null ? Number(l.net_hours) : (l.punched_out ? (new Date(l.punched_out) - new Date(l.punched_in)) / 3600000 : 0)), 0)
      const sectors = {}
      sectorNames.forEach(n => { sectors[n] = 0 })
      segs.filter(g => g.ended_at && inWeek(g.started_at)).forEach(g => { sectors[g.sector] += (new Date(g.ended_at) - new Date(g.started_at)) / 3600000 })
      const liters = fuel.filter(f => inWeek(f.filled_at)).reduce((a, f) => a + (Number(f.liters) || 0), 0)
      const wEnd = addDays(w, 6)
      return {
        key: format(w, 'yyyy-MM-dd'), num: getISOWeek(w),
        label: `${format(w, 'd MMM', { locale: fr })} – ${format(wEnd, 'd MMM', { locale: fr })}`,
        hours, people: new Set(wl.map(l => l.user_id)).size, sectors, liters,
      }
    })
  }, [period, start, end, logs, segs, fuel])
  const weekSectorNames = useMemo(() => [...new Set(segs.filter(g => g.ended_at).map(g => g.sector))].sort(), [segs])

  const totalLiters = fuel.reduce((a, f) => a + (Number(f.liters) || 0), 0)
  const fuelByType = useMemo(() => {
    const m = {}
    fuel.forEach(f => { const k = f.fuel_type_name || 'Non précisé'; m[k] = (m[k] || 0) + (Number(f.liters) || 0) })
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [fuel])
  const ratio = (l, h) => (h > 0 ? (l / h).toLocaleString('fr-CH', { maximumFractionDigits: 2 }) : '—')
  const th = { textAlign: 'right', padding: '6px 4px', fontSize: '11px', color: 'var(--text2)', fontWeight: '700' }
  const td = { textAlign: 'right', padding: '8px 4px', fontSize: '13px', borderTop: '1px solid var(--border)' }

  const grandTotal = totals.reduce((a, t) => a + t.hours, 0)
  const activeCount = new Set(logs.filter(l => l.punched_in).map(l => l.user_id)).size
  const hasData = grandTotal > 0

  /* Jour le plus chargé — utile pour repérer les pics */
  const busiest = useMemo(() => {
    let best = null
    chartData.forEach((row, i) => {
      const sum = series.reduce((a, s) => a + (row[s.name] || 0), 0)
      if (sum > 0 && (!best || sum > best.sum)) best = { label: buckets[i]?.label, sum }
    })
    return best
  }, [chartData, series, buckets])

  return (
    <div className="screen">
      <div className="topbar">
        <Link to={backTo} style={{ textDecoration: 'none', color: 'var(--text2)' }}>
          <i className="ti ti-arrow-left" style={{ fontSize: '22px' }} />
        </Link>
        <h1>Statistiques</h1>
      </div>

      <div className="content">

        {/* Période */}
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {PERIODS.map(p => (
            <span key={p.k}
              className={`chip ${period === p.k ? 'c-on' : 'c-off'}`}
              onClick={() => setPeriod(p.k)}>
              {p.label}
            </span>
          ))}
        </div>

        {/* Centre de visionnage : heures ou carburant */}
        {company?.fuel_enabled && (
          <div style={{ display: 'flex', gap: '8px' }}>
            <button className={'btn btn-sm ' + (view === 'hours' ? 'btn-p' : 'btn-s')} style={{ flex: 1 }} onClick={() => setView('hours')}><i className="ti ti-clock" />Heures</button>
            <button className={'btn btn-sm ' + (view === 'fuel' ? 'btn-p' : 'btn-s')} style={{ flex: 1 }} onClick={() => setView('fuel')}><i className="ti ti-gas-station" />Carburant</button>
          </div>
        )}

        {/* Navigation */}
        <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px' }}>
          <i className="ti ti-chevron-left"
            style={{ fontSize: '20px', cursor: 'pointer', color: 'var(--text2)' }}
            onClick={() => shift(-1)} />
          <span style={{ fontSize: '14px', fontWeight: '700', textAlign: 'center' }}>{periodLabel}</span>
          <i className="ti ti-chevron-right"
            style={{ fontSize: '20px', cursor: 'pointer', color: 'var(--text2)' }}
            onClick={() => shift(1)} />
        </div>

        {view === 'fuel' ? (
          <FuelStats company={company} profile={profile} start={start} end={end} canEdit={isManager} />
        ) : (<>
        {/* Carnet clair : grand chiffre + graphiques */}
        <StatsHero
          periodLabel={periodLabel}
          hours={grandTotal}
          people={activeCount}
          activeDays={new Set(logs.filter(l => l.punched_in).map(l => l.log_date)).size}
          liters={totalLiters}
          fuelEnabled={!!company?.fuel_enabled}
          bars={chartData.map(r => ({ label: r.label, hours: series.reduce((a, s) => a + (r[s.name] || 0), 0) }))}
          sectors={company?.sectors_enabled ? sectorTotals : []}
          peopleRows={personRows}
          colorOf={colorOf}
          noSectorHours={company?.sectors_enabled ? (sectorTotals.find(([n]) => n.includes('Sans secteur'))?.[1] || 0) : 0}
          onFixNoSector={isManager ? () => navigate('/admin/corrections') : undefined}
        />

        {/* ── TABLEAU DE STATISTIQUES ── */}
        <div className="card">
          <div className="card-title">Tableau des statistiques — {periodLabel}</div>
          {personRows.length === 0 ? (
            <div style={{ fontSize: '13px', color: 'var(--text2)', textAlign: 'center', padding: '10px' }}>Aucune donnée sur cette période</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr>
                  <th style={{ ...th, textAlign: 'left' }}>Personne</th>
                  <th style={th}>Jours</th><th style={th}>Heures</th><th style={th}>Moy./jour</th>
                  {company?.fuel_enabled && <th style={th}>Carb. saisi</th>}
                </tr></thead>
                <tbody>
                  {personRows.map(r => (
                    <tr key={r.id}>
                      <td style={{ ...td, textAlign: 'left', fontWeight: '700' }}>{r.name}</td>
                      <td style={td}>{r.nDays}</td>
                      <td style={{ ...td, fontFamily: 'var(--mono)' }}>{fmtH(r.hours)}</td>
                      <td style={{ ...td, fontFamily: 'var(--mono)' }}>{r.nDays ? fmtH(r.hours / r.nDays) : '—'}</td>
                      {company?.fuel_enabled && <td style={td}>{r.liters ? Math.round(r.liters) + ' L' : '—'}</td>}
                    </tr>))}
                  <tr>
                    <td style={{ ...td, textAlign: 'left', fontWeight: '800' }}>Total</td>
                    <td style={{ ...td, fontWeight: '800' }}>{activeCount}</td>
                    <td style={{ ...td, fontWeight: '800', fontFamily: 'var(--mono)' }}>{fmtH(personRows.reduce((a, r) => a + r.hours, 0))}</td>
                    <td style={td} />
                    {company?.fuel_enabled && <td style={{ ...td, fontWeight: '800' }}>{Math.round(totalLiters)} L</td>}
                  </tr>
                </tbody>
              </table>
            </div>)}
        </div>

        {/* ── TABLEAU DE SAISON : UNE LIGNE PAR SEMAINE ── */}
        {period === 'season' && (
          <div className="card">
            <div className="card-title">Saison {seasonBounds(cursor).label} — une ligne par semaine</div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '420px' }}>
                <thead><tr>
                  <th style={{ ...th, textAlign: 'left' }}>Semaine</th>
                  <th style={th}>Pers.</th><th style={th}>Heures</th>
                  {company?.sectors_enabled && weekSectorNames.map(n => <th key={n} style={th}>{n}</th>)}
                  {company?.fuel_enabled && <><th style={th}>Litres</th><th style={th}>L/h</th></>}
                </tr></thead>
                <tbody>
                  {weekRows.map(r => (
                    <tr key={r.key} style={{ opacity: r.hours === 0 && r.liters === 0 ? 0.45 : 1 }}>
                      <td style={{ ...td, textAlign: 'left', fontWeight: '700', whiteSpace: 'nowrap' }}>S{r.num} <span style={{ fontWeight: '400', color: 'var(--text2)', fontSize: '11px' }}>{r.label}</span></td>
                      <td style={td}>{r.people || '—'}</td>
                      <td style={{ ...td, fontFamily: 'var(--mono)' }}>{r.hours ? fmtH(r.hours) : '—'}</td>
                      {company?.sectors_enabled && weekSectorNames.map(n => <td key={n} style={{ ...td, fontFamily: 'var(--mono)' }}>{r.sectors[n] ? fmtH(r.sectors[n]) : '—'}</td>)}
                      {company?.fuel_enabled && <><td style={td}>{r.liters ? Math.round(r.liters) + ' L' : '—'}</td><td style={{ ...td, fontWeight: '700' }}>{ratio(r.liters, r.hours)}</td></>}
                    </tr>))}
                  <tr>
                    <td style={{ ...td, textAlign: 'left', fontWeight: '800' }}>Total saison</td>
                    <td style={td} />
                    <td style={{ ...td, fontWeight: '800', fontFamily: 'var(--mono)' }}>{fmtH(weekRows.reduce((a, r) => a + r.hours, 0))}</td>
                    {company?.sectors_enabled && weekSectorNames.map(n => <td key={n} style={{ ...td, fontWeight: '800', fontFamily: 'var(--mono)' }}>{fmtH(weekRows.reduce((a, r) => a + r.sectors[n], 0))}</td>)}
                    {company?.fuel_enabled && <><td style={{ ...td, fontWeight: '800' }}>{Math.round(weekRows.reduce((a, r) => a + r.liters, 0))} L</td><td style={{ ...td, fontWeight: '800' }}>{ratio(weekRows.reduce((a, r) => a + r.liters, 0), weekRows.reduce((a, r) => a + r.hours, 0))}</td></>}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>)}

        {/* ── CONSOMMATION RAPPORTÉE AUX HEURES TRAVAILLÉES ── */}
        {company?.fuel_enabled && (
          <div className="card">
            <div className="card-title">Consommation selon les heures travaillées</div>
            <div className="sg" style={{ marginBottom: '12px' }}>
              <div className="sc"><div className="sv" style={{ fontFamily: 'var(--mono)' }}>{ratio(totalLiters, personRows.reduce((a, r) => a + r.hours, 0))}</div><div className="sl">Litres par heure travaillée</div></div>
              <div className="sc"><div className="sv" style={{ fontFamily: 'var(--mono)' }}>{Math.round(totalLiters)} L</div><div className="sl">Consommés sur la période</div></div>
            </div>

            {sectorFuel.length > 0 && (
              <div style={{ overflowX: 'auto', marginBottom: '8px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr><th style={{ ...th, textAlign: 'left' }}>Secteur</th><th style={th}>Heures</th><th style={th}>Litres</th><th style={th}>L / heure</th></tr></thead>
                  <tbody>
                    {sectorFuel.map(r => (
                      <tr key={r.name}>
                        <td style={{ ...td, textAlign: 'left', fontWeight: '700' }}>{r.name}</td>
                        <td style={{ ...td, fontFamily: 'var(--mono)' }}>{fmtH(r.hours)}</td>
                        <td style={td}>{Math.round(r.liters)} L</td>
                        <td style={{ ...td, fontWeight: '700' }}>{ratio(r.liters, r.hours)}</td>
                      </tr>))}
                  </tbody>
                </table>
              </div>)}

            {fuelByType.length > 0 && (
              <div style={{ fontSize: '12px', color: 'var(--text2)' }}>
                {fuelByType.map(([n, v]) => `${n} : ${Math.round(v)} L`).join(' · ')}
              </div>)}
            <div style={{ fontSize: '11px', color: 'var(--text3)', marginTop: '8px' }}>
              Les litres d'un plein sont rattachés au secteur où la personne travaillait à l'heure du plein. Seuls les pleins de véhicules sont comptés, pas les livraisons en citerne.
            </div>
          </div>)}
        {/* Graphique principal */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
            <div className="card-title" style={{ margin: 0 }}>Répartition dans le temps</div>
            {company?.sectors_enabled && (
              <div style={{ display: 'flex', gap: '6px' }}>
                <span className={`chip ${splitBy === 'employee' ? 'c-on' : 'c-off'}`}
                  style={{ fontSize: '12px' }}
                  onClick={() => setSplitBy('employee')}>Par personne</span>
                <span className={`chip ${splitBy === 'sector' ? 'c-on' : 'c-off'}`}
                  style={{ fontSize: '12px' }}
                  onClick={() => setSplitBy('sector')}>Par secteur</span>
              </div>
            )}
          </div>

          {loading ? (
            <div style={{ fontSize: '13px', color: 'var(--text3)', padding: '30px 0', textAlign: 'center' }}>
              Chargement…
            </div>
          ) : !hasData ? (
            <div style={{ textAlign: 'center', padding: '30px 10px' }}>
              <i className="ti ti-chart-bar-off" style={{ fontSize: '30px', color: 'var(--text3)', display: 'block', marginBottom: '8px' }} />
              <div style={{ fontSize: '14px', color: 'var(--text2)', fontWeight: '600' }}>Aucune heure sur cette période</div>
              <div style={{ fontSize: '12px', color: 'var(--text3)', marginTop: '4px' }}>
                Seules les journées terminées sont comptées.
              </div>
            </div>
          ) : (
            <>
              <div style={{ width: '100%', height: period === 'day' ? 240 : 260 }}>
                <ResponsiveContainer>
                  <BarChart data={chartData} margin={{ left: -18, right: 6, top: 4, bottom: 0 }} barCategoryGap="18%">
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E5EA" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} width={38}
                      tickFormatter={v => v === 0 ? '0' : `${v}h`} />
                    <Tooltip
                      formatter={(v, n) => [fmtH(v), n]}
                      contentStyle={{ fontSize: '12px', borderRadius: '10px', border: '1px solid var(--border)' }}
                    />
                    {series.map(s => (
                      <Bar key={s.id} dataKey={s.name} stackId="a" fill={s.color} radius={[3, 3, 0, 0]} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Légende + totaux, fusionnés : la couleur fait le lien avec le graphique */}
              <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '9px' }}>
                {totals.map(t => {
                  const s = series.find(x => x.name === t.name)
                  const pct = grandTotal > 0 ? Math.round(t.hours / grandTotal * 100) : 0
                  return (
                    <div key={t.name} style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '3px', background: s?.color || '#999', flexShrink: 0 }} />
                      <span style={{ fontSize: '13px', fontWeight: '600', flex: 1 }}>{t.name}</span>
                      <span style={{ fontSize: '11px', color: 'var(--text3)', width: '34px', textAlign: 'right' }}>{pct}%</span>
                      <span style={{ fontSize: '13px', fontWeight: '700', fontFamily: 'var(--mono)', width: '52px', textAlign: 'right' }}>
                        {fmtH(t.hours)}
                      </span>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>

        {/* Lecture rapide */}
        {hasData && busiest && (
          <div className="card" style={{ display: 'flex', alignItems: 'center', gap: '11px', padding: '13px 15px' }}>
            <i className="ti ti-flame" style={{ fontSize: '20px', color: 'var(--orange)', flexShrink: 0 }} />
            <div style={{ fontSize: '13px', color: 'var(--text2)', lineHeight: '1.45' }}>
              Pic d'activité : <strong style={{ color: 'var(--text)' }}>{busiest.label}</strong>
              {' · '}<strong style={{ color: 'var(--text)' }}>{fmtH(busiest.sum)}</strong>
              {activeCount > 0 && <> · moyenne <strong style={{ color: 'var(--text)' }}>{fmtH(grandTotal / activeCount)}</strong> par personne</>}
            </div>
          </div>
        )}

        {/* Heures par secteur (toujours visible, quel que soit le découpage du graphique) */}
        {company?.sectors_enabled && sectorTotals.length > 0 && (
          <div className="card">
            <div className="card-title">Heures par secteur</div>
            {sectorTotals.map(([n, h], i) => (
              <div key={n} style={{ marginBottom: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', fontWeight: '600' }}><span>{n}</span><span>{fmtH(h)}</span></div>
                <div style={{ height: '6px', background: 'var(--border)', borderRadius: '3px' }}>
                  <div style={{ height: '6px', borderRadius: '3px', background: colorOf(n, i), width: Math.min(100, h / sectorTotals[0][1] * 100) + '%' }} />
                </div>
              </div>))}
          </div>)}

        </>)}
      </div>

      {isManager && (
      <div className="nav">
        <Link to="/admin" style={{ textDecoration: 'none', flex: 1 }}>
          <div className="nav-item"><i className="ti ti-layout-dashboard" />Accueil</div>
        </Link>
        <Link to="/admin/planning" style={{ textDecoration: 'none', flex: 1 }}>
          <div className="nav-item"><i className="ti ti-calendar" />Planning</div>
        </Link>
        <Link to="/admin/team" style={{ textDecoration: 'none', flex: 1 }}>
          <div className="nav-item"><i className="ti ti-users" />Équipe</div>
        </Link>
        <Link to="/admin/chat" style={{ textDecoration: 'none', flex: 1 }}>
          <div className="nav-item"><i className="ti ti-message-2" />Chat</div>
        </Link>
        <Link to="/admin/profile" style={{ textDecoration: 'none', flex: 1 }}>
          <div className="nav-item"><i className="ti ti-user-circle" />Profil</div>
        </Link>
      </div>
      )}
    </div>
  )
}
