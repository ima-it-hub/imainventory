import { Pencil, Plus, Trash2, X } from 'lucide-react'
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

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function addMonths(date, count) {
  return new Date(date.getFullYear(), date.getMonth() + count, 1)
}

function formatMonth(date) {
  if (!date) return '—'
  return date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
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
  const [amountDrafts, setAmountDrafts] = useState({})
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
  const [cardFilter, setCardFilter] = useState('due')
  const now = todayDate()
  const [filterYear, setFilterYear] = useState('all')
  const [filterMonth, setFilterMonth] = useState('all')
  const [nameFilter, setNameFilter] = useState('')

  async function loadRents() {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`${apiUrl}/api/rents`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load rents')
      setRents(data.rents || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRents()
  }, [apiUrl])

  const historyRows = useMemo(() => {
    const currentIndex = now.getFullYear() * 12 + now.getMonth()
    const scopedRents = nameFilter
      ? rents.filter((rent) => String(rent.name || '') === nameFilter)
      : rents
    return scopedRents.flatMap((rent) => {
      const start = parseDate(rent.startDate)
      if (!start) return []
      const end = parseDate(rent.endDate)
      const covered = coveredMonths(rent)
      let last = new Date(now.getFullYear(), now.getMonth(), 1)
      if (end && new Date(end.getFullYear(), end.getMonth(), 1) < last) {
        last = new Date(end.getFullYear(), end.getMonth(), 1)
      }
      covered.forEach((_, key) => {
        const [year, month] = key.split('-').map(Number)
        const date = new Date(year, month, 1)
        if (date > last) last = date
      })
      if (filterYear !== 'all' && filterMonth !== 'all') {
        const selected = new Date(Number(filterYear), Number(filterMonth), 1)
        if (selected > last) last = selected
      }

      const entries = []
      let cursor = new Date(start.getFullYear(), start.getMonth(), 1)
      while (cursor <= last) {
        const year = cursor.getFullYear()
        const month = cursor.getMonth()
        const yearMatches = filterYear === 'all' || year === Number(filterYear)
        const monthMatches = filterMonth === 'all' || month === Number(filterMonth)
        const charge = monthCharge(rent, year, month)
        if (yearMatches && monthMatches && charge.amount > 0) {
          const cover = covered.get(monthKey(year, month))
          const monthIndex = year * 12 + month
          let bucket = 'due'
          if (cover && monthIndex < currentIndex) bucket = 'past'
          else if (cover) bucket = 'advance'
          else if (monthIndex < currentIndex) bucket = 'unpaid'
          entries.push({
            ...rent,
            historyKey: `${rent.id}-${year}-${month}`,
            period: new Date(year, month, 1),
            monthDays: charge.days,
            monthLength: charge.daysInMonth,
            monthAmount: bucket === 'advance' || bucket === 'past' ? cover.amount : charge.amount,
            dueAmount: charge.amount,
            payment: cover?.payment || null,
            bucket,
          })
        }
        cursor = addMonths(cursor, 1)
      }
      return entries
    })
  }, [rents, filterYear, filterMonth, nameFilter, now])

  const visibleRows = historyRows.filter((rent) => {
    if (cardFilter === 'advance' && rent.bucket !== 'advance') return false
    if (cardFilter === 'past' && rent.bucket !== 'past') return false
    if (cardFilter === 'unpaid' && rent.bucket !== 'unpaid') return false
    return true
  })
  const dueTotal = historyRows.reduce((sum, rent) => sum + rent.dueAmount, 0)
  const advanceTotal = historyRows.reduce((sum, rent) => sum + (rent.bucket === 'advance' ? rent.monthAmount : 0), 0)
  const pastPaidTotal = historyRows.reduce((sum, rent) => sum + (rent.bucket === 'past' ? rent.monthAmount : 0), 0)
  const unpaidTotal = historyRows.reduce((sum, rent) => sum + (rent.bucket === 'unpaid' ? rent.dueAmount : 0), 0)
  const yearOptions = useMemo(() => {
    const years = new Set([now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1])
    rents.forEach((rent) => {
      const start = parseDate(rent.startDate)
      const end = parseDate(rent.endDate)
      if (start) years.add(start.getFullYear())
      if (end) years.add(end.getFullYear())
      ;(rent.payments || []).forEach((payment) => {
        const coverage = parseDate(payment.coverageStart)
        if (coverage) years.add(coverage.getFullYear())
      })
    })
    return [...years].sort((a, b) => a - b)
  }, [rents, now])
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

  function openPayment() {
    if (!rents.length) {
      toast.error('Add a rent before recording a payment.')
      return
    }
    choosePaymentRent(rents[0])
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
    const draft = {
      ...paymentForm,
      amount: Number(paymentForm.amount),
      paymentType: paymentTypeFor(paymentForm.coverageStart),
    }
    const slices = slicesForPayment(paymentRent, draft)
    if (!slices.length) {
      const message = 'This amount does not cover any unpaid month from the selected start.'
      setError(message)
      toast.error(message)
      return
    }
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`${apiUrl}/api/rents/${paymentRent.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paidOn: paymentForm.paidOn,
          coverageStart: coverageStartFor(new Date(slices[0].year, slices[0].month, 1)),
          monthsCovered: slices.length,
          paymentType: draft.paymentType,
          amount: Number(paymentForm.amount),
          notes: paymentForm.notes,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to record payment')
      toast.success(`Payment covers ${slices.length} month${slices.length === 1 ? '' : 's'}.`)
      setPaymentOpen(false)
      await loadRents()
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

  function amountValue(row) {
    if (Object.prototype.hasOwnProperty.call(amountDrafts, row.historyKey)) return amountDrafts[row.historyKey]
    return roundMoney(row.dueAmount).toFixed(2)
  }

  async function saveMonthAmount(row) {
    const raw = amountValue(row).trim().replace(',', '.')
    const amount = roundMoney(raw)
    setAmountDrafts((current) => {
      const next = { ...current }
      delete next[row.historyKey]
      return next
    })
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error('Amount must be zero or more.')
      return
    }
    if (Math.abs(amount - roundMoney(row.dueAmount)) < 0.001) return
    const month = `${row.period.getFullYear()}-${String(row.period.getMonth() + 1).padStart(2, '0')}`
    try {
      const response = await fetch(`${apiUrl}/api/rents/${row.id}/month-amount`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, amount }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update amount')
      setRents((current) => current.map((rent) => {
        if (rent.id !== row.id) return rent
        const monthAmounts = [...(rent.monthAmounts || [])]
        const index = monthAmounts.findIndex((item) => String(item.month || '').slice(0, 7) === month)
        const nextAmount = { month: data.monthAmount?.month || `${month}-01`, amount }
        if (index >= 0) monthAmounts[index] = nextAmount
        else monthAmounts.push(nextAmount)
        return { ...rent, monthAmounts }
      }))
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
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
      <div className="grid shrink-0 gap-3 md:grid-cols-4">
        {[
          ['due', 'Due', dueTotal, 'accent-amber', 'All rent months in this view'],
          ['advance', 'Paid in front', advanceTotal, 'accent-emerald', 'Still covering this month or later'],
          ['past', 'Paid past month', pastPaidTotal, 'accent-blue', 'Months that have already passed'],
          ['unpaid', 'Still to collect', unpaidTotal, 'accent-amber', 'Past months that were not paid'],
        ].map(([filter, label, total, accent, hint]) => (
          <button
            key={filter}
            type="button"
            onClick={() => setCardFilter(filter)}
            className={`summary-card ${accent} rounded-xl border bg-white p-4 text-left ${cardFilter === filter ? 'border-slate-900 ring-2 ring-slate-900' : 'border-slate-200'}`}
          >
            <span className="summary-label">{label}</span>
            <strong>{money(total)}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white p-4">
        <div className="mb-4 flex shrink-0 flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-nowrap items-center gap-2">
            <select
              value={nameFilter}
              onChange={(event) => setNameFilter(event.target.value)}
              aria-label="Filter by name"
              className="w-56 shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800"
            >
              <option value="">All names</option>
              {nameOptions.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
            <select
              value={String(filterMonth)}
              onChange={(event) => setFilterMonth(event.target.value === 'all' ? 'all' : Number(event.target.value))}
              aria-label="Filter by month"
              className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800"
            >
              <option value="all">All months</option>
              {monthNames.map((name, index) => (
                <option key={name} value={index}>{name}</option>
              ))}
            </select>
            <select
              value={String(filterYear)}
              onChange={(event) => setFilterYear(event.target.value === 'all' ? 'all' : Number(event.target.value))}
              aria-label="Filter by year"
              className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800"
            >
              <option value="all">All years</option>
              {yearOptions.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-500"
            >
              <Plus className="h-4 w-4" />
              Add rent
            </button>
            <button
              type="button"
              onClick={openPayment}
              className="inline-flex items-center gap-2 rounded-xl border border-emerald-700 bg-white px-4 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-50"
            >
              <Plus className="h-4 w-4" />
              Add payment
            </button>
          </div>
        </div>

        {error ? <p role="alert" className="mb-3 text-sm text-rose-700">{error}</p> : null}

        <div className="min-h-0 flex-1 overflow-auto border border-slate-200">
          <table className="w-full min-w-[980px] border-collapse text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-bold uppercase tracking-wide text-slate-600">
              <tr>
                {['Name', 'Place', 'Period', 'Monthly price', 'Start', 'End', 'Amount', 'Days', 'Payment', ''].map((label) => (
                  <th key={label || 'actions'} className="border border-slate-200 px-3 py-2">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} className="border border-slate-200 px-3 py-10 text-center text-slate-500">Loading rents...</td>
                </tr>
              ) : visibleRows.length ? visibleRows.map((rent) => (
                <tr key={rent.historyKey} className="odd:bg-white even:bg-slate-50/70">
                  <td className="border border-slate-200 px-3 py-2 font-medium text-slate-900">
                    {rent.name}
                    {rent.notes ? <p className="mt-1 text-xs font-normal text-slate-500">{rent.notes}</p> : null}
                  </td>
                  <td className="border border-slate-200 px-3 py-2 text-slate-700">{rent.place}</td>
                  <td className="border border-slate-200 px-3 py-2 text-slate-700">{formatMonth(rent.period)}</td>
                  <td className="border border-slate-200 px-3 py-2 tabular-nums text-slate-800">{money(rent.monthlyPrice)}</td>
                  <td className="border border-slate-200 px-3 py-2 text-slate-700">{formatDate(rent.startDate)}</td>
                  <td className="border border-slate-200 px-3 py-2 text-slate-700">{formatDate(rent.endDate)}</td>
                  <td className="border border-slate-200 px-3 py-2">
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={amountValue(rent)}
                        aria-label={`Amount for ${rent.name} ${formatMonth(rent.period)}`}
                        onChange={(event) => setAmountDrafts((current) => ({ ...current, [rent.historyKey]: event.target.value }))}
                        onBlur={() => saveMonthAmount(rent)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur()
                        }}
                        className="w-32 rounded border border-slate-200 bg-white px-2 py-1 text-right text-sm font-semibold tabular-nums text-slate-900 outline-none focus:border-sky-500"
                      />
                      <span className="text-xs font-medium text-slate-500">DZD</span>
                    </div>
                  </td>
                  <td className="border border-slate-200 px-3 py-2 tabular-nums text-slate-600">{rent.monthDays}/{rent.monthLength}</td>
                  <td className="border border-slate-200 px-3 py-2">
                    {rent.payment ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-sky-100 px-2 py-1 text-xs font-bold text-sky-800">Paid on {formatDate(rent.payment.paidOn)}</span>
                        <button type="button" onClick={() => deletePayment(rent.payment)} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-rose-600 hover:bg-rose-50" title="Remove payment" aria-label="Remove payment">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <span className={`rounded-full px-2 py-1 text-xs font-bold ${rent.bucket === 'unpaid' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>{rent.bucket === 'unpaid' ? 'Not paid' : 'Not due yet'}</span>
                    )}
                  </td>
                  <td className="border border-slate-200 px-2 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <button type="button" onClick={() => openEdit(rent)} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100" title="Edit rent">
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button type="button" onClick={() => deleteRent(rent)} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-rose-600 hover:bg-rose-50" title="Delete rent">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={10} className="border border-slate-200 px-3 py-10 text-center text-slate-500">No rents for this filter.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {paymentOpen && paymentRent ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setPaymentOpen(false)}>
          <form
            onSubmit={savePayment}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-xl border border-slate-200 bg-white p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-xl font-black text-slate-900">Add payment</h3>
              </div>
              <button type="button" onClick={() => setPaymentOpen(false)} className="inline-flex h-8 w-8 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-100" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Rent
                <select
                  required
                  value={paymentRent.id}
                  onChange={(event) => {
                    const rent = rents.find((item) => String(item.id) === event.target.value)
                    if (rent) choosePaymentRent(rent, true)
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500"
                >
                  {rents.map((rent) => (
                    <option key={rent.id} value={rent.id}>{rent.name} · {rent.place}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Paid on
                <input required type="date" value={paymentForm.paidOn} onChange={(event) => setPaymentForm((current) => ({ ...current, paidOn: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                First covered month
                <input required type="month" value={paymentForm.coverageStart.slice(0, 7)} onChange={(event) => updateCoverageStart(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Amount paid (DZD)
                <input required type="number" min="0" step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm((current) => ({ ...current, amount: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
                <span className="mt-1 block text-xs font-normal text-slate-500">
                  {paymentRent && Number(paymentForm.amount) > 0
                    ? coverageDescription(paymentRent, { ...paymentForm, amount: Number(paymentForm.amount), paymentType: paymentTypeFor(paymentForm.coverageStart) })
                    : 'Enter the amount. Covered months follow the monthly price. Money left after past months continues into upcoming months.'}
                </span>
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Notes
                <input value={paymentForm.notes} onChange={(event) => setPaymentForm((current) => ({ ...current, notes: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPaymentOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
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
            className="w-full max-w-xl border border-slate-200 bg-white p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-xl font-black text-slate-900">{editingId ? 'Edit rent' : 'Add rent'}</h3>
              <button type="button" onClick={() => setFormOpen(false)} className="inline-flex h-8 w-8 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-100" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700">
                Name
                <input required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Place
                <input required value={form.place} onChange={(event) => setForm((current) => ({ ...current, place: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Monthly price (DZD)
                <input required type="number" min="0" step="0.01" value={form.monthlyPrice} onChange={(event) => setForm((current) => ({ ...current, monthlyPrice: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Start date
                <input required type="date" value={form.startDate} onChange={(event) => setForm((current) => ({ ...current, startDate: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                End date
                <input type="date" value={form.endDate} onChange={(event) => setForm((current) => ({ ...current, endDate: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                Notes
                <textarea value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal outline-none focus:border-sky-500" />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setFormOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-60">
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  )
}
