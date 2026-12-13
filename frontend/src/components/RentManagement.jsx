import { Pencil, Plus, Trash2, Wallet, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useToast } from './ToastProvider'

const emptyForm = {
  name: '',
  place: '',
  monthlyPrice: '',
  startDate: '',
  endDate: '',
  notes: '',
}

function parseDate(value) {
  const [year, month, day] = String(value || '').slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return null
  return new Date(year, month - 1, day)
}

function formatDate(value) {
  const date = parseDate(value)
  if (!date) return '—'
  return date.toLocaleDateString('fr-FR')
}

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate()
}

function todayDate() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100
}

function money(value) {
  return `${Number(value || 0).toLocaleString('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} DZD`
}

function monthOverride(rent, year, monthIndex) {
  const key = `${year}-${String(monthIndex + 1).padStart(2, '0')}`
  const found = (rent.monthAmounts || []).find((item) => String(item.month || '').slice(0, 7) === key)
  if (!found) return null
  const amount = Number(found.amount)
  return Number.isFinite(amount) ? roundMoney(amount) : null
}

function monthCharge(rent, year, monthIndex) {
  const start = parseDate(rent.startDate)
  const end = parseDate(rent.endDate)
  const price = Number(rent.monthlyPrice)
  if (!start || !Number.isFinite(price)) {
    return { days: 0, daysInMonth: daysInMonth(year, monthIndex), amount: 0 }
  }

  const monthStart = new Date(year, monthIndex, 1)
  const monthLength = daysInMonth(year, monthIndex)
  const monthEnd = new Date(year, monthIndex, monthLength)
  const from = start > monthStart ? start : monthStart
  const to = end && end < monthEnd ? end : monthEnd
  if (from > to) return { days: 0, daysInMonth: monthLength, amount: 0 }

  const days = Math.round((to - from) / 86400000) + 1
  const calculated = days === monthLength ? price : (price * days) / monthLength
  const override = monthOverride(rent, year, monthIndex)
  return { days, daysInMonth: monthLength, amount: override == null ? roundMoney(calculated) : override }
}

function addMonths(date, count) {
  return new Date(date.getFullYear(), date.getMonth() + count, 1)
}

function formatMonth(date) {
  if (!date) return '—'
  return date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
}

function formatSheetDate(value) {
  const date = parseDate(value)
  if (!date) return '—'
  const day = String(date.getDate()).padStart(2, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  return `${day}-${month}-${date.getFullYear()}`
}

function formatRemainingMonths(value) {
  if (value == null) return '—'
  const months = Math.round(Number(value))
  if (!Number.isFinite(months) || months <= 0) return '0'
  return String(months)
}

function remainingMonthsInPeriod(start, end, now) {
  if (!end) return null
  if (end < now) return 0
  const startMonth = start ? new Date(start.getFullYear(), start.getMonth(), 1) : new Date(now.getFullYear(), now.getMonth(), 1)
  const currentMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  const from = currentMonth > startMonth ? currentMonth : startMonth
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1)
  if (from > endMonth) return 0
  return (endMonth.getFullYear() - from.getFullYear()) * 12 + (endMonth.getMonth() - from.getMonth()) + 1
}

function rentPosition(rent, now = todayDate()) {
  const start = parseDate(rent.startDate)
  const price = roundMoney(rent.monthlyPrice)
  const end = parseDate(rent.endDate)
  const finished = Boolean(end && end < now)
  if (!start || !Number.isFinite(price)) {
    return { price: 0, advance: 0, credit: 0, remainingMonths: 0, finished }
  }

  const currentMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastPast = addMonths(currentMonth, -1)
  const periodEndMonth = end ? new Date(end.getFullYear(), end.getMonth(), 1) : lastPast
  const consumeUntil = periodEndMonth < lastPast ? periodEndMonth : lastPast
  let pool = roundMoney((rent.payments || []).reduce((sum, payment) => sum + Number(payment.amount || 0), 0))
  let credit = 0
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1)
  while (cursor <= consumeUntil) {
    const charge = monthCharge(rent, cursor.getFullYear(), cursor.getMonth())
    if (charge.amount > 0) {
      const applied = roundMoney(Math.min(pool, charge.amount))
      pool = roundMoney(pool - applied)
      const uncovered = roundMoney(charge.amount - applied)
      if (uncovered > 0.009) credit = roundMoney(credit + uncovered)
    }
    cursor = addMonths(cursor, 1)
  }

  const advance = pool > 0.009 ? pool : 0
  return {
    price,
    advance,
    credit,
    remainingMonths: remainingMonthsInPeriod(start, end, now),
    finished,
  }
}

function monthKey(year, monthIndex) {
  return `${year}-${monthIndex}`
}

function allocateAdvance(rent, payment, covered = new Map()) {
  const start = parseDate(payment.coverageStart)
  let remaining = roundMoney(payment.amount)
  if (!start || remaining <= 0) return []

  const slices = []
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1)
  const rentEnd = parseDate(rent.endDate)
  for (let index = 0; index < 120 && remaining > 0.009; index += 1) {
    const charge = monthCharge(rent, cursor.getFullYear(), cursor.getMonth())
    if (charge.amount <= 0) {
      if (rentEnd && cursor > rentEnd) break
      cursor = addMonths(cursor, 1)
      if (rentEnd && cursor > new Date(rentEnd.getFullYear(), rentEnd.getMonth(), 1)) break
      continue
    }
    if (covered?.has(monthKey(cursor.getFullYear(), cursor.getMonth()))) {
      cursor = addMonths(cursor, 1)
      continue
    }
    const applied = roundMoney(Math.min(remaining, charge.amount))
    slices.push({
      year: cursor.getFullYear(),
      month: cursor.getMonth(),
      amount: applied,
      charge: charge.amount,
      days: charge.days,
      daysInMonth: charge.daysInMonth,
      payment,
    })
    remaining = roundMoney(remaining - applied)
    cursor = addMonths(cursor, 1)
  }
  return slices
}

function pastMonthCharges(rent) {
  const start = parseDate(rent.startDate)
  if (!start) return []
  const current = new Date(todayDate().getFullYear(), todayDate().getMonth(), 1)
  const end = parseDate(rent.endDate)
  const last = end && new Date(end.getFullYear(), end.getMonth(), 1) < current
    ? new Date(end.getFullYear(), end.getMonth(), 1)
    : addMonths(current, -1)
  const months = []
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1)
  while (cursor <= last) {
    const charge = monthCharge(rent, cursor.getFullYear(), cursor.getMonth())
    if (charge.amount > 0) {
      months.push({
        year: cursor.getFullYear(),
        month: cursor.getMonth(),
        amount: charge.amount,
        days: charge.days,
        daysInMonth: charge.daysInMonth,
      })
    }
    cursor = addMonths(cursor, 1)
  }
  return months
}

function orderedPayments(rent, extraPayment = null) {
  const payments = [...(rent.payments || [])].sort((a, b) => Number(a.id) - Number(b.id))
  if (extraPayment && !extraPayment.id) payments.push(extraPayment)
  return payments
}

function slicesForPayment(rent, payment) {
  const covered = new Map()
  const currentIndex = todayDate().getFullYear() * 12 + todayDate().getMonth()
  for (const item of orderedPayments(rent, payment.id ? null : payment)) {
    const slices = allocateAdvance(rent, item, covered)
    if ((payment.id && Number(item.id) === Number(payment.id)) || (!payment.id && item === payment)) {
      return slices
    }
    for (const slice of slices) {
      const sliceIndex = slice.year * 12 + slice.month
      covered.set(monthKey(slice.year, slice.month), {
        bucket: sliceIndex < currentIndex ? 'past' : 'advance',
        amount: slice.amount,
        payment: item,
      })
    }
  }
  return []
}

function paymentSpanLabel(slices) {
  const currentIndex = todayDate().getFullYear() * 12 + todayDate().getMonth()
  const hasPast = slices.some((slice) => slice.year * 12 + slice.month < currentIndex)
  const hasUpcoming = slices.some((slice) => slice.year * 12 + slice.month >= currentIndex)
  if (hasPast && hasUpcoming) return 'Past months, then upcoming months'
  if (hasPast) return 'Past months'
  return 'Payment in front'
}

function describeSlices(slices, paymentAmount) {
  if (!slices.length) return 'No unpaid months match this amount.'
  const first = new Date(slices[0].year, slices[0].month, 1)
  const lastSlice = slices[slices.length - 1]
  const last = new Date(lastSlice.year, lastSlice.month, 1)
  const partial = lastSlice.amount + 0.01 < lastSlice.charge
  const used = roundMoney(slices.reduce((sum, slice) => sum + slice.amount, 0))
  const extra = roundMoney(Number(paymentAmount) - used)
  const range = `${paymentSpanLabel(slices)}: ${formatMonth(first)} – ${formatMonth(last)}${partial ? ' (partial)' : ''}`
  return extra > 0.01 ? `${range}. ${money(extra)} is above the months that can be covered.` : range
}

function coverageDescription(rent, payment) {
  return describeSlices(slicesForPayment(rent, payment), payment.amount)
}

function coveredMonths(rent) {
  const covered = new Map()
  const currentIndex = todayDate().getFullYear() * 12 + todayDate().getMonth()
  for (const payment of orderedPayments(rent)) {
    const slices = allocateAdvance(rent, payment, covered)
    for (const slice of slices) {
      const sliceIndex = slice.year * 12 + slice.month
      covered.set(monthKey(slice.year, slice.month), {
        bucket: sliceIndex < currentIndex ? 'past' : 'advance',
        amount: slice.amount,
        payment,
      })
    }
  }
  return covered
}

function firstUnpaidMonth(rent) {
  const start = parseDate(rent.startDate) || todayDate()
  const end = parseDate(rent.endDate)
  const covered = coveredMonths(rent)
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1)
  const limit = end || addMonths(todayDate(), 36)
  while (cursor <= limit) {
    const charge = monthCharge(rent, cursor.getFullYear(), cursor.getMonth())
    if (charge.days > 0 && !covered.has(monthKey(cursor.getFullYear(), cursor.getMonth()))) return cursor
    cursor = addMonths(cursor, 1)
  }
  return new Date(start.getFullYear(), start.getMonth(), 1)
}

export default function RentManagement({ apiUrl }) {
  const toast = useToast()
  const [rents, setRents] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentRent, setPaymentRent] = useState(null)
  const [paymentForm, setPaymentForm] = useState({
    paidOn: '',
    coverageStart: '',
    monthsCovered: '3',
    amount: '',
    notes: '',
  })
  const now = todayDate()
  const [nameFilter, setNameFilter] = useState('')

  async function loadRents() {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`${apiUrl}/api/rents`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load rents')
      const nextRents = data.rents || []
      setRents(nextRents)
      return nextRents
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRents()
  }, [apiUrl])

  const sheetRows = useMemo(() => {
    const scopedRents = nameFilter
      ? rents.filter((rent) => String(rent.name || '') === nameFilter)
      : rents
    return scopedRents.map((rent) => ({ ...rent, ...rentPosition(rent, now) }))
  }, [rents, nameFilter, now])
  const priceTotal = sheetRows.reduce((sum, rent) => sum + rent.price, 0)
  const advanceTotal = sheetRows.reduce((sum, rent) => sum + rent.advance, 0)
  const creditTotal = sheetRows.reduce((sum, rent) => sum + rent.credit, 0)
  const nameOptions = useMemo(() => {
    return [...new Set(rents.map((rent) => String(rent.name || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'fr'))
  }, [rents])

  function openCreate() {
    setEditingId(null)
    setForm(emptyForm)
    setFormOpen(true)
  }

  function openEdit(rent) {
    setEditingId(rent.id)
    setForm({
      name: rent.name || '',
      place: rent.place || '',
      monthlyPrice: String(rent.monthlyPrice ?? ''),
      startDate: rent.startDate || '',
      endDate: rent.endDate || '',
      notes: rent.notes || '',
    })
    setFormOpen(true)
  }

  async function saveRent(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const response = await fetch(editingId ? `${apiUrl}/api/rents/${editingId}` : `${apiUrl}/api/rents`, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          place: form.place,
          monthlyPrice: Number(form.monthlyPrice),
          startDate: form.startDate,
          endDate: form.endDate,
          notes: form.notes,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save rent')
      toast.success(editingId ? 'Rent updated.' : 'Rent added.')
      setFormOpen(false)
      await loadRents()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  function coverageStartFor(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`
  }

  function oldestUnpaidPastMonth(rent) {
    const charges = pastMonthCharges(rent)
    const covered = coveredMonths(rent)
    const unpaid = charges.find((month) => !covered.has(monthKey(month.year, month.month)))
    return unpaid ? new Date(unpaid.year, unpaid.month, 1) : null
  }

  function paymentTypeFor(coverageStart) {
    const start = parseDate(coverageStart)
    if (!start) return 'advance'
    const currentIndex = todayDate().getFullYear() * 12 + todayDate().getMonth()
    return start.getFullYear() * 12 + start.getMonth() < currentIndex ? 'past' : 'advance'
  }

  function choosePaymentRent(rent, keepDetails = false) {
    const today = todayDate()
    const start = oldestUnpaidPastMonth(rent) || firstUnpaidMonth(rent)
    setPaymentRent(rent)
    setPaymentForm((current) => ({
      paidOn: keepDetails && current.paidOn
        ? current.paidOn
        : `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`,
      coverageStart: coverageStartFor(start),
      monthsCovered: '1',
      amount: keepDetails ? current.amount : '',
      notes: keepDetails ? current.notes : '',
    }))
  }

  function openPayment(rent) {
    choosePaymentRent(rent)
    setPaymentOpen(true)
  }

  function updateCoverageStart(value) {
    setPaymentForm((current) => ({
      ...current,
      coverageStart: value ? `${value}-01` : '',
    }))
  }

  async function savePayment(event) {
    event.preventDefault()
    if (!paymentRent) return
    const amount = roundMoney(paymentForm.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      const message = 'Enter a payment amount greater than zero.'
      setError(message)
      toast.error(message)
      return
    }
    const today = todayDate()
    const paidOn = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`${apiUrl}/api/rents/${paymentRent.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paidOn,
          coverageStart: paidOn,
          monthsCovered: 1,
          paymentType: 'advance',
          amount,
          notes: '',
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to record payment')
      const position = rentPosition(paymentRent)
      const fromCredit = roundMoney(Math.min(position.credit, amount))
      const toAdvance = roundMoney(amount - fromCredit)
      toast.success(fromCredit > 0 && toAdvance > 0
        ? `${money(fromCredit)} taken from credit. ${money(toAdvance)} added to avance.`
        : fromCredit > 0
          ? `${money(fromCredit)} taken from credit.`
          : `${money(toAdvance)} added to avance.`)
      const nextRents = await loadRents()
      const refreshed = (nextRents || []).find((item) => item.id === paymentRent.id)
      if (refreshed) choosePaymentRent(refreshed)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function deletePayment(payment) {
    if (!window.confirm('Delete this upfront payment?')) return
    try {
      const response = await fetch(`${apiUrl}/api/rent-payments/${payment.id}`, { method: 'DELETE' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to delete payment')
      toast.success('Payment deleted.')
      await loadRents()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }

  async function deleteRent(rent) {
    if (!window.confirm(`Delete the rent for ${rent.name}?`)) return
    setError('')
    try {
      const response = await fetch(`${apiUrl}/api/rents/${rent.id}`, { method: 'DELETE' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to delete rent')
      toast.success('Rent deleted.')
      setRents((current) => current.filter((item) => item.id !== rent.id))
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }

  return (
    <section className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[
          ['Prix', priceTotal, 'accent-blue', 'Monthly price of the rents in this view'],
          ['Avance', advanceTotal, 'accent-emerald', 'Prepaid balance after passed months'],
          ['Credit', creditTotal, 'accent-amber', 'Passed months not covered by the advance'],
        ].map(([label, total, accent, hint]) => (
          <div key={label} className={`summary-card ${accent} border border-slate-200 bg-white p-4`}>
            <span className="summary-label">{label}</span>
            <strong className="text-lg">{money(total)}</strong>
            <small>{hint}</small>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
          Name
          <select
            value={nameFilter}
            onChange={(event) => setNameFilter(event.target.value)}
            aria-label="Filter by name"
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-sky-600"
          >
            <option value="">All names</option>
            {nameOptions.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
        >
          <Plus className="h-4 w-4" />
          Add rent
        </button>
      </div>

      <section className="border border-slate-200 bg-white p-4">
        <h2 className="mb-3 text-base font-bold text-slate-900">Rents</h2>
        {error ? <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                {['Lieu', 'Durée restante', 'Prix', 'Avance', 'Credit', 'Période', 'Actions'].map((label) => (
                  <th key={label} className="border-b border-slate-200 px-3 py-2 font-semibold">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-slate-500">Loading rents...</td>
                </tr>
              ) : sheetRows.length ? sheetRows.map((rent) => (
                <tr key={rent.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-3">
                    <div className="font-semibold text-slate-900">{rent.name}</div>
                    {rent.place && rent.place !== rent.name ? <div className="text-xs text-slate-500">{rent.place}</div> : null}
                    {rent.finished ? <span className="mt-1 inline-flex rounded-md border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Period finished — update</span> : null}
                  </td>
                  <td className="px-3 py-3 text-center font-semibold tabular-nums text-slate-900">{formatRemainingMonths(rent.remainingMonths)}</td>
                  <td className="px-3 py-3 text-right font-medium text-slate-900">{money(rent.price)}</td>
                  <td className="px-3 py-3 text-right text-slate-700">{rent.advance > 0 ? money(rent.advance) : '—'}</td>
                  <td className="px-3 py-3 text-right text-slate-700">{rent.credit > 0 ? money(rent.credit) : '—'}</td>
                  <td className="px-3 py-3 whitespace-nowrap text-slate-700">{formatSheetDate(rent.startDate)} au {rent.endDate ? formatSheetDate(rent.endDate) : '—'}</td>
                  <td className="px-3 py-3">
                    <div className="flex gap-2">
                      <button type="button" onClick={() => openPayment(rent)} className="inline-flex h-9 w-9 items-center justify-center border border-emerald-200 text-emerald-700 hover:bg-emerald-50" title="Manage payments" aria-label="Manage payments">
                        <Wallet className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => openEdit(rent)} className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 text-slate-700 hover:bg-slate-100" title="Edit rent" aria-label="Edit rent">
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => deleteRent(rent)} className="inline-flex h-9 w-9 items-center justify-center border border-rose-200 text-rose-700 hover:bg-rose-50" title="Delete rent" aria-label="Delete rent">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-slate-500">No rents for this filter.</td>
                </tr>
              )}
              {sheetRows.length ? (
                <tr className="font-semibold text-slate-900">
                  <td className="px-3 py-3" colSpan={2}>Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(priceTotal)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(advanceTotal)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(creditTotal)}</td>
                  <td className="px-3 py-3" colSpan={2} />
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {paymentOpen && paymentRent ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setPaymentOpen(false)}>
          <form
            onSubmit={savePayment}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-xl border border-slate-200 bg-white p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Payments</h3>
                <p className="text-sm text-slate-500">{paymentRent.name}{paymentRent.place ? ` · ${paymentRent.place}` : ''}</p>
              </div>
              <button type="button" onClick={() => setPaymentOpen(false)} className="inline-flex h-8 w-8 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mb-4 max-h-40 space-y-1 overflow-auto">
              {(rents.find((rent) => rent.id === paymentRent.id)?.payments || []).length ? rents.find((rent) => rent.id === paymentRent.id).payments.map((payment) => (
                <div key={payment.id} className="flex items-center justify-between border border-slate-200 px-3 py-2 text-sm">
                  <span>{money(payment.amount)} · paid on {formatDate(payment.paidOn)}</span>
                  <button type="button" onClick={() => deletePayment(payment)} className="inline-flex h-9 w-9 items-center justify-center border border-rose-200 text-rose-700 hover:bg-rose-50" title="Remove payment" aria-label="Remove payment">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )) : <p className="text-sm text-slate-500">No payments yet.</p>}
            </div>
            <label className="block text-sm font-semibold text-slate-700">
              Amount paid (DZD)
              <input required type="number" min="0" step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm((current) => ({ ...current, amount: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-sky-600" />
              <span className="mt-1 block text-xs font-normal text-slate-500">
                {(() => {
                  const amount = Number(paymentForm.amount)
                  if (!paymentRent || !Number.isFinite(amount) || amount <= 0) {
                    return 'Enter the amount. It is taken from the credit first. Anything left is added to the avance.'
                  }
                  const position = rentPosition(rents.find((rent) => rent.id === paymentRent.id) || paymentRent)
                  const fromCredit = roundMoney(Math.min(position.credit, amount))
                  const toAdvance = roundMoney(amount - fromCredit)
                  return `${money(fromCredit)} will be taken from credit. ${money(toAdvance)} will be added to avance.`
                })()}
              </span>
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPaymentOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
                {saving ? 'Saving...' : 'Record payment'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {formOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setFormOpen(false)}>
          <form
            onSubmit={saveRent}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-xl border border-slate-200 bg-white p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900">{editingId ? 'Edit rent' : 'Add rent'}</h3>
              <button type="button" onClick={() => setFormOpen(false)} className="inline-flex h-8 w-8 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700">
                Name
                <input required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-sky-600" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Place
                <input required value={form.place} onChange={(event) => setForm((current) => ({ ...current, place: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-sky-600" />
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Monthly price (DZD)
                <input required type="number" min="0" step="0.01" value={form.monthlyPrice} onChange={(event) => setForm((current) => ({ ...current, monthlyPrice: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-sky-600" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Start date
                <input required type="date" value={form.startDate} onChange={(event) => setForm((current) => ({ ...current, startDate: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-sky-600" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                End date
                <input type="date" value={form.endDate} onChange={(event) => setForm((current) => ({ ...current, endDate: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-sky-600" />
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Notes
                <textarea value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} rows={3} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal outline-none focus:border-sky-600" />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setFormOpen(false)} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  )
}
