import { Fragment, useEffect, useState } from 'react'
import { BarChart3, Calendar, RefreshCw } from 'lucide-react'

const money = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function formatAmount(value) {
  const amount = Number(value) || 0
  if (Math.abs(amount) < 0.005) return '—'
  return money.format(amount)
}

function percentValue(part, whole) {
  const base = Number(whole) || 0
  if (Math.abs(base) < 0.005) return null
  return ((Number(part) || 0) / base) * 100
}

const percentFormat = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

function formatPercent(value) {
  if (value == null || !Number.isFinite(value)) return ''
  return `${percentFormat.format(value)}\u00a0%`
}

function YearSelect({ year, onChange }) {
  const current = new Date().getFullYear()
  const years = []
  for (let value = current - 2; value <= current + 1; value += 1) years.push(value)
  return (
    <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
      <Calendar className="h-4 w-4 text-slate-500" />
      Year
      <select
        value={year}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-label="TCR year"
        className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-sky-600"
      >
        {years.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>
  )
}

const RESULT_TONE = { bg: 'bg-amber-100', text: 'text-amber-950' }
const LINE_TONES = {
  totalCharges: { bg: 'bg-rose-700', text: 'text-white' },
}

const GROUP_TONES = [
  { header: 'bg-sky-300', row: 'bg-sky-50', text: 'text-sky-950' },
  { header: 'bg-emerald-300', row: 'bg-emerald-50', text: 'text-emerald-950' },
  { header: 'bg-amber-300', row: 'bg-amber-50', text: 'text-amber-950' },
  { header: 'bg-violet-300', row: 'bg-violet-50', text: 'text-violet-950' },
  { header: 'bg-rose-200', row: 'bg-rose-50', text: 'text-rose-950' },
  { header: 'bg-cyan-300', row: 'bg-cyan-50', text: 'text-cyan-950' },
  { header: 'bg-orange-300', row: 'bg-orange-50', text: 'text-orange-950' },
  { header: 'bg-lime-300', row: 'bg-lime-50', text: 'text-lime-950' },
]

function amountClass(value, strong) {
  const amount = Number(value) || 0
  if (amount < -0.005) return 'font-semibold text-rose-700'
  if (strong) return 'font-semibold'
  return ''
}

function AmountBar({ value, peak }) {
  const amount = Number(value) || 0
  if (Math.abs(amount) < 0.005) {
    return <div className="flex h-5 min-w-[7.5rem] items-center justify-end px-1 text-[11px]">—</div>
  }
  const width = peak > 0 ? Math.max(0, Math.min((Math.abs(amount) / peak) * 100, 100)) : 0
  const negative = amount < -0.005
  return (
    <div className="relative h-5 min-w-[7.5rem] overflow-hidden rounded-sm bg-white/90">
      <div className={`absolute inset-y-0 left-0 ${negative ? 'bg-rose-400/85' : 'bg-sky-500/50'}`} style={{ width: `${width}%` }} />
      <span className={`relative flex h-full items-center justify-end px-1 text-[11px] font-semibold tabular-nums ${negative ? 'text-rose-800' : 'text-slate-900'}`}>
        {formatAmount(value)}
      </span>
    </div>
  )
}

function PercentSlot({ part, whole, show }) {
  const percent = show ? percentValue(part, whole) : null
  const text = percent == null || Math.abs(Number(part) || 0) < 0.005 ? '' : formatPercent(percent)
  return (
    <td className="min-w-[4.75rem] whitespace-nowrap border-l border-white/30 px-1.5 py-0.5 text-right text-[10px] font-semibold tabular-nums">
      {text}
    </td>
  )
}

function AmountCells({ months, total, strong = false, bases = null, baseTotal = null, embedded = false, section = false, totalObjective = null }) {
  if (embedded) {
    const peak = Math.max(0, ...(months || []).map((value) => Math.abs(Number(value) || 0)))
    return (
      <>
        {(months || []).map((value, index) => (
          <Fragment key={index}>
            <td className="border-l border-white/70 px-1 py-0.5">
              <AmountBar value={value} peak={peak} />
            </td>
            <PercentSlot part={value} whole={bases?.[index]} show={section} />
          </Fragment>
        ))}
        <td className="border-l border-white/70 px-1 py-0.5">
          <AmountBar value={total} peak={peak} />
        </td>
        <PercentSlot part={total} whole={baseTotal} show={section} />
        <TotalObjCell>{totalObjective}</TotalObjCell>
      </>
    )
  }

  return (
    <>
      {(months || []).map((value, index) => (
        <Fragment key={index}>
          <td className={`min-w-36 whitespace-nowrap border-l border-white/70 px-2 py-0.5 text-right text-xs tabular-nums ${amountClass(value, strong)}`}>
            {formatAmount(value)}
          </td>
          <PercentSlot part={value} whole={bases?.[index]} show={section} />
        </Fragment>
      ))}
      <td className={`min-w-36 whitespace-nowrap border-l border-white/70 px-2 py-0.5 text-right text-xs font-bold tabular-nums ${amountClass(total, true)}`}>
        {formatAmount(total)}
      </td>
      <PercentSlot part={total} whole={baseTotal} show={section} />
      <TotalObjCell>{totalObjective}</TotalObjCell>
    </>
  )
}

function TotalObjCell({ children }) {
  return (
    <td className="min-w-[9rem] whitespace-nowrap border-l border-white/40 px-1 py-0.5 text-right text-[10px] font-semibold tabular-nums">
      {children || ''}
    </td>
  )
}

function BandRow({ label, detail, months, total, className, stickyClass, indent = false, bases = null, baseTotal = null, embedded = false, section = false, totalObjective = null }) {
  return (
    <tr className={className}>
      <td className={`sticky left-0 z-20 min-w-56 border-b border-r border-white/70 border-r-black/10 px-3 py-1 text-xs shadow-[4px_0_8px_-4px_rgba(15,23,42,0.45)] ${indent ? 'pl-6 font-medium' : 'font-bold'} ${stickyClass}`}>
        <div className="truncate" title={label}>{label}</div>
        {detail ? <div className="truncate text-[10px] font-normal opacity-70">{detail}</div> : null}
      </td>
      <AmountCells months={months} total={total} strong={!indent} bases={bases} baseTotal={baseTotal} embedded={embedded} section={section} totalObjective={totalObjective} />
    </tr>
  )
}

export default function TcrReport({ apiUrl }) {
  const [year, setYear] = useState(new Date().getFullYear())
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [objectiveDrafts, setObjectiveDrafts] = useState({})
  const [totalObjDrafts, setTotalObjDrafts] = useState({})
  const [syncing, setSyncing] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setLoading(true)
      setError('')
      setObjectiveDrafts({})
      setTotalObjDrafts({})
      try {
        const response = await fetch(`${apiUrl}/api/tcr?year=${year}`, { signal: controller.signal })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load TCR')
        setReport(data.synced === false ? null : data)
      } catch (err) {
        if (err.name !== 'AbortError') setError(err.message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    load()
    return () => controller.abort()
  }, [apiUrl, year])

  const monthCount = report?.months?.length || 12

  async function synchronize() {
    setSyncing(true)
    setError('')
    try {
      const response = await fetch(`${apiUrl}/api/tcr/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to synchronize TCR')
      setObjectiveDrafts({})
      setTotalObjDrafts({})
      setReport(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setSyncing(false)
    }
  }

  async function saveTotalObjective(key) {
    if (!Object.prototype.hasOwnProperty.call(totalObjDrafts, key)) return
    const raw = String(totalObjDrafts[key] ?? '').trim().replace(/\s/g, '').replace(',', '.')
    setTotalObjDrafts((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    const clearing = raw === ''
    const percent = clearing ? null : Math.round(Number(raw) * 100) / 100
    if (!clearing && (!Number.isFinite(percent) || percent < 0)) {
      setError('The total objective must be zero or more.')
      return
    }
    const saved = report?.totalObjectives?.[key]
    if (clearing && (saved == null || saved === '')) return
    if (!clearing && saved != null && Math.abs(percent - Number(saved)) < 0.001) return
    try {
      const response = await fetch(`${apiUrl}/api/tcr/total-objectives`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, key, percent }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save the total objective')
      setReport((current) => ({
        ...current,
        totalObjectives: { ...(current?.totalObjectives || {}), [key]: percent },
      }))
    } catch (err) {
      setError(err.message)
    }
  }

  function totalObjectiveAmount(key) {
    const typed = (name) => {
      const value = report?.totalObjectives?.[name]
      return value == null || value === '' ? null : Number(value)
    }
    const caObj = typed('sales')
    const consumption = typed('consumption')
    const otherVariable = typed('otherVariable')
    const fixed = typed('fixed')
    const variable = otherVariable == null || consumption == null ? null : Math.round((otherVariable + consumption) * 100) / 100
    const margin = caObj == null || variable == null ? null : Math.round((caObj - variable) * 100) / 100
    const result = margin == null || fixed == null ? null : Math.round((margin - fixed) * 100) / 100
    const grossProfit = caObj == null || consumption == null ? null : Math.round((caObj - consumption) * 100) / 100
    const breakEven = caObj == null || margin == null || fixed == null || margin <= 0.005 ? null : Math.round(((fixed * caObj) / margin) * 100) / 100
    const totalCharges = otherVariable == null || fixed == null ? null : Math.round((otherVariable + fixed) * 100) / 100
    const amounts = {
      sales: caObj,
      consumption,
      otherVariable,
      totalVariable: variable,
      variableMargin: margin,
      fixed,
      result,
      breakEven,
      grossProfit,
      totalCharges,
    }
    return Object.prototype.hasOwnProperty.call(amounts, key) ? amounts[key] : null
  }

  function totalObjectiveContent(key) {
    if (key === 'sales' || key === 'consumption' || key === 'otherVariable' || key === 'fixed') {
      const labels = {
        sales: "Objectif total du chiffre d'affaires",
        consumption: 'Objectif total des consommations',
        otherVariable: 'Objectif total des autres charges variables',
        fixed: 'Objectif total des charges fixes',
      }
      return totalObjectiveInput(key, labels[key])
    }
    const amount = totalObjectiveAmount(key)
    if (amount == null) return ''
    return <span className={amount < -0.005 ? 'text-rose-700' : ''}>{formatAmount(amount)}</span>
  }

  function totalObjectiveInput(key, label) {
    const saved = report?.totalObjectives?.[key]
    const value = Object.prototype.hasOwnProperty.call(totalObjDrafts, key)
      ? totalObjDrafts[key]
      : (saved == null ? '' : Number(saved).toFixed(2))
    return (
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={value}
        onChange={(event) => setTotalObjDrafts((current) => ({ ...current, [key]: event.target.value }))}
        onBlur={() => saveTotalObjective(key)}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
        className="w-full min-w-[8rem] rounded border border-slate-300 bg-white px-1 py-0.5 text-right text-[11px] font-semibold tabular-nums text-slate-900 outline-none focus:border-sky-600"
      />
    )
  }

  const syncedLabel = report?.syncedAt
    ? new Date(report.syncedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
    : ''

  async function saveObjective(monthIndex) {
    if (!Object.prototype.hasOwnProperty.call(objectiveDrafts, monthIndex)) return
    const raw = String(objectiveDrafts[monthIndex] ?? '').trim().replace(',', '.')
    const amount = Math.round(Number(raw || 0) * 100) / 100
    setObjectiveDrafts((current) => {
      const next = { ...current }
      delete next[monthIndex]
      return next
    })
    if (!Number.isFinite(amount) || amount < 0) {
      setError('The objective must be zero or more.')
      return
    }
    const currentAmount = Number(report?.objectives?.months?.[monthIndex] || 0)
    if (Math.abs(amount - currentAmount) < 0.001) return
    try {
      const response = await fetch(`${apiUrl}/api/tcr/objectives`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, month: monthIndex + 1, amount }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save the objective')
      setReport((current) => {
        if (!current?.objectives) return current
        const months = [...current.objectives.months]
        months[monthIndex] = amount
        const total = Math.round(months.reduce((sum, value) => sum + Number(value || 0), 0) * 100) / 100
        return { ...current, objectives: { ...current.objectives, months, total } }
      })
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="summary-card accent-blue border border-slate-200 bg-white p-4">
          <span className="summary-label">Chiffre d'affaires</span>
          <strong className="text-lg">{formatAmount(report?.sales?.total)}</strong>
          <small>Ventes nettes, documents 10 et 12</small>
        </div>
        <div className="summary-card accent-amber border border-slate-200 bg-white p-4">
          <span className="summary-label">Charges</span>
          <strong className="text-lg">{formatAmount(report?.charges?.total)}</strong>
          <small>Transactions hors RH et location</small>
        </div>
        <div className="summary-card accent-emerald border border-slate-200 bg-white p-4">
          <span className="summary-label">RH</span>
          <strong className="text-lg">{formatAmount((report?.payroll?.rows || []).filter((row) => row.id === 'prime' || row.id === 'salary').reduce((sum, row) => sum + Number(row.total || 0), 0))}</strong>
          <small>Primes et salaires</small>
        </div>
        <div className="summary-card accent-sky border border-slate-200 bg-white p-4">
          <span className="summary-label">Location</span>
          <strong className="text-lg">{formatAmount(report?.location?.total)}</strong>
          <small>Monthly rent charges</small>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <YearSelect year={year} onChange={setYear} />
        <div className="flex items-center gap-3">
          {syncedLabel ? <span className="text-xs font-medium text-slate-500">Saved {syncedLabel}</span> : null}
          <button
            type="button"
            onClick={synchronize}
            disabled={syncing || loading}
            className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Synchronizing...' : 'Synchronize'}
          </button>
        </div>
      </div>

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white p-4">
        <div className="mb-3 flex shrink-0 items-center gap-2">
          <BarChart3 className="h-4 w-4 text-sky-700" />
          <h2 className="text-base font-bold text-slate-900">TCR {year}</h2>
        </div>
        {error ? <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p> : null}
        {report?.payroll?.error ? <p role="alert" className="mb-3 text-sm text-rose-700">{report.payroll.error}</p> : null}
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[2100px] border-separate border-spacing-0 text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-white">
              <tr>
                <th className="sticky left-0 top-0 z-30 bg-slate-900 px-3 py-1.5 text-left font-semibold">Libellé</th>
                {(report?.months || []).map((month) => (
                  <Fragment key={month.index}>
                    <th className="sticky top-0 z-20 border-l border-slate-700 bg-slate-900 px-2 py-1.5 text-right font-semibold">{month.label}</th>
                    <th className="sticky top-0 z-20 whitespace-nowrap border-l border-slate-700 bg-slate-900 px-1.5 py-1.5 text-right font-semibold">%</th>
                  </Fragment>
                ))}
                <th className="sticky top-0 z-20 border-l border-slate-700 bg-slate-800 px-2 py-1.5 text-right font-semibold">Total</th>
                <th className="sticky top-0 z-20 whitespace-nowrap border-l border-slate-700 bg-slate-800 px-1.5 py-1.5 text-right font-semibold">%</th>
                <th className="sticky top-0 z-20 whitespace-nowrap border-l border-slate-700 bg-slate-800 px-1.5 py-1.5 text-right font-semibold">Total obj</th>
              </tr>
            </thead>
            <tbody>
              {loading || syncing ? (
                <tr><td colSpan={monthCount * 2 + 4} className="px-3 py-10 text-center text-slate-500">{syncing ? 'Synchronizing TCR...' : 'Loading TCR...'}</td></tr>
              ) : report ? (
                <>
                  <tr className="bg-amber-200 text-amber-950">
                    <td className="sticky left-0 z-20 min-w-56 border-b border-r border-white/70 border-r-black/10 bg-amber-200 px-3 py-1 text-xs font-bold shadow-[4px_0_8px_-4px_rgba(15,23,42,0.45)]">CA Obj</td>
                    {(report.objectives?.months || []).map((value, index) => (
                      <Fragment key={index}>
                        <td className="border-l border-white/70 px-1 py-0.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Objectif ${report.months[index]?.label || index + 1}`}
                            value={Object.prototype.hasOwnProperty.call(objectiveDrafts, index) ? objectiveDrafts[index] : (Number(value) ? Number(value).toFixed(2) : '')}
                            onChange={(event) => setObjectiveDrafts((current) => ({ ...current, [index]: event.target.value }))}
                            onBlur={() => saveObjective(index)}
                            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
                            className="w-full min-w-28 rounded border border-amber-300 bg-white px-1 py-0.5 text-right text-xs font-semibold tabular-nums text-slate-900 outline-none focus:border-sky-600"
                          />
                        </td>
                        <PercentSlot />
                      </Fragment>
                    ))}
                    <td className="border-l border-white/70 px-2 py-0.5 text-right text-xs font-bold tabular-nums">{formatAmount(report.objectives?.total)}</td>
                    <PercentSlot />
                    <TotalObjCell />
                  </tr>
                  <BandRow label="Chiffre d'affaires" months={report.sales.months} total={report.sales.total} className="bg-yellow-300 text-yellow-950" stickyClass="bg-yellow-300" bases={report.objectives?.months} baseTotal={report.objectives?.total} section totalObjective={totalObjectiveContent('sales')} />
                  <BandRow label="Consommations" months={report.consumption?.months} total={report.consumption?.total} className="bg-yellow-100 text-yellow-950" stickyClass="bg-yellow-100" bases={report.sales.months} baseTotal={report.sales.total} section totalObjective={totalObjectiveContent('consumption')} />
                  {(report.lines || []).map((line) => {
                    const tone = LINE_TONES[line.key] || RESULT_TONE
                    return (
                      <BandRow
                        key={line.key}
                        label={line.label}
                        months={line.months}
                        total={line.total}
                        className={`${tone.bg} ${tone.text}`}
                        stickyClass={tone.bg}
                        bases={report.sales.months}
                        baseTotal={report.sales.total}
                        embedded
                        section
                        totalObjective={totalObjectiveContent(line.key)}
                      />
                    )
                  })}
                  {report.charges.groups.map((group, groupIndex) => {
                    const tone = GROUP_TONES[groupIndex % GROUP_TONES.length]
                    const singleRow = group.rows.length === 1 && group.rows[0].label === group.label
                    return (
                      <Fragment key={`group-${group.id}`}>
                        <BandRow label={group.label} months={group.months} total={group.total} className={`${tone.header} ${tone.text}`} stickyClass={tone.header} bases={report.sales.months} baseTotal={report.sales.total} embedded section />
                        {singleRow ? null : group.rows.map((row) => (
                          <BandRow key={row.id} label={row.label} months={row.months} total={row.total} className={`${tone.row} ${tone.text}`} stickyClass={tone.row} indent bases={report.sales.months} baseTotal={report.sales.total} embedded />
                        ))}
                      </Fragment>
                    )
                  })}
                  <BandRow label="RH" months={emptyRhMonths(report)} total={rhTotal(report)} className="bg-cyan-600 text-white" stickyClass="bg-cyan-600" bases={report.sales.months} baseTotal={report.sales.total} embedded section />
                  {(report.payroll.rows || []).map((row) => (
                    <BandRow
                      key={row.id}
                      label={row.label}
                      detail={row.detail}
                      months={row.months}
                      total={row.total}
                      className={row.emphasis ? 'bg-cyan-200 text-cyan-950' : 'bg-cyan-50 text-cyan-950'}
                      stickyClass={row.emphasis ? 'bg-cyan-200' : 'bg-cyan-50'}
                      indent={!row.emphasis}
                      bases={report.sales.months}
                      baseTotal={report.sales.total}
                      embedded
                    />
                  ))}
                  <BandRow label="Location" months={report.location.months} total={report.location.total} className="bg-emerald-600 text-white" stickyClass="bg-emerald-600" bases={report.sales.months} baseTotal={report.sales.total} embedded section />
                  {report.location.rows.map((row) => (
                    <BandRow key={row.id} label={row.label} detail={row.detail} months={row.months} total={row.total} className="bg-emerald-50 text-emerald-950" stickyClass="bg-emerald-50" indent bases={report.sales.months} baseTotal={report.sales.total} embedded />
                  ))}
                </>
              ) : (
                <tr><td colSpan={monthCount * 2 + 4} className="px-3 py-10 text-center text-slate-500">No saved TCR for {year}. Use Synchronize to load it.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  )
}

function emptyRhMonths(report) {
  const months = Array.from({ length: report.months.length }, () => 0)
  for (const row of report.payroll.rows || []) {
    if (row.id !== 'prime' && row.id !== 'salary') continue
    row.months.forEach((value, index) => {
      months[index] = Math.round((months[index] + Number(value || 0)) * 100) / 100
    })
  }
  return months
}

function rhTotal(report) {
  return emptyRhMonths(report).reduce((sum, value) => sum + value, 0)
}
