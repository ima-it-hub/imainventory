const config = require('../config')
const { query } = require('./db')
const { queryOdbc } = require('./odbc')

const MONTH_LABELS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
const IGNORED_CATEGORY_PARENT = 46
const LOCATION_CATEGORY_ID = 23
const INVESTMENT_CATEGORY_ID = 16
const INVESTMENT_SHARE = 0.15
const IGNORED_CATEGORY_IDS = new Set([7, 13, 44, 72, 74, 75, 76, 80, 81, 82, 182])
const IGNORED_CATEGORY_NAMES = new Set([
  'compte ideal market',
  'decalage caisse',
  'alimentation caisse et remboursement',
  'avance associe',
  'amanat',
  'amanat sadakat',
  'amenagement a rembourser',
  'instance',
  'instance etranger',
  'instance fm',
  'sadakat showroom',
])

function emptyMonths() {
  return Array.from({ length: 12 }, () => 0)
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

function addMonthAmount(months, month, amount) {
  const index = Number(month) - 1
  if (index < 0 || index > 11) return
  months[index] = roundMoney(months[index] + Number(amount || 0))
}

function totalOf(months) {
  return roundMoney(months.reduce((sum, value) => sum + Number(value || 0), 0))
}

function sumMonths(seriesList) {
  const months = emptyMonths()
  for (const series of seriesList) {
    ;(series || []).forEach((amount, index) => {
      months[index] = roundMoney(months[index] + Number(amount || 0))
    })
  }
  return months
}

function subtractMonths(left, right) {
  return emptyMonths().map((_, index) => roundMoney(Number(left[index] || 0) - Number(right[index] || 0)))
}

function normalizeLabel(label) {
  return String(label || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function isFixedChargeGroup(label) {
  const name = normalizeLabel(label)
  return name.includes('communication') || name.includes('administration') || name.includes('amort')
}

function parseDate(value) {
  const [year, month, day] = String(value || '').slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return null
  return new Date(year, month - 1, day)
}

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate()
}

function rentMonthCharge(rent, year, monthIndex) {
  const start = parseDate(rent.startDate)
  const end = parseDate(rent.endDate)
  const price = Number(rent.monthlyPrice)
  if (!start || !Number.isFinite(price)) return 0
  const key = `${year}-${String(monthIndex + 1).padStart(2, '0')}`
  const override = (rent.monthAmounts || []).find((item) => String(item.month || '').slice(0, 7) === key)
  const monthStart = new Date(year, monthIndex, 1)
  const monthLength = daysInMonth(year, monthIndex)
  const monthEnd = new Date(year, monthIndex, monthLength)
  const from = start > monthStart ? start : monthStart
  const to = end && end < monthEnd ? end : monthEnd
  if (from > to) return 0
  if (override && Number.isFinite(Number(override.amount))) return roundMoney(override.amount)
  const days = Math.round((to - from) / 86400000) + 1
  const calculated = days === monthLength ? price : (price * days) / monthLength
  return roundMoney(calculated)
}

async function loadSales(year) {
  const rows = await queryOdbc(`
    SELECT EXTRACT(MONTH FROM d."Date")::int AS "month",
      ROUND(SUM(
        CASE
          WHEN d."Type" = 10 THEN dd."AmountATI" - (dd."AmountATI" * (COALESCE(d."DiscountPercent", 0) / 100))
          WHEN d."Type" = 12 THEN (dd."AmountATI" - (dd."AmountATI" * (COALESCE(d."DiscountPercent", 0) / 100))) * -1
          ELSE 0
        END
      )::numeric, 2) AS "sales",
      ROUND(SUM(
        (CASE
          WHEN d."Type" = 10 THEN COALESCE(dd."VWAP", 0)
          WHEN d."Type" = 12 THEN COALESCE(dd."VWAP", 0) * -1
          ELSE 0
        END) * COALESCE(dd."Quantity", 0)
      )::numeric, 2) AS "consumption"
    FROM "COM_Document" AS d
    INNER JOIN "COM_DocumentDetail" AS dd ON d."Oid" = dd."Document"
    WHERE d."Type" IN (10, 12)
      AND d."DeleteDate" IS NULL
      AND d."Date" >= ?
      AND d."Date" < ?
    GROUP BY EXTRACT(MONTH FROM d."Date")
  `, [`${year}-01-01`, `${year + 1}-01-01`])
  const sales = emptyMonths()
  const consumption = emptyMonths()
  for (const row of rows) {
    addMonthAmount(sales, row.month, row.sales)
    addMonthAmount(consumption, row.month, row.consumption)
  }
  return { sales, consumption }
}

async function loadObjectives(year) {
  const rows = await query(`
    SELECT month, amount
    FROM tcr_sales_objectives
    WHERE year = $1
    ORDER BY month ASC
  `, [year])
  const months = emptyMonths()
  for (const row of rows) addMonthAmount(months, row.month, row.amount)
  return months
}

async function loadTransactionGroups(year) {
  const categories = await queryOdbc(`
    SELECT "Oid" AS "id", "Label1" AS "label", "Parent" AS "parent"
    FROM "COM_TransactionCategory1"
  `)
  const byId = new Map(categories.map((category) => [Number(category.id), {
    id: Number(category.id),
    label: String(category.label || '').trim() || `Category ${category.id}`,
    parent: category.parent == null ? null : Number(category.parent),
  }]))

  function isIgnored(category) {
    let current = category
    const seen = new Set()
    while (current && !seen.has(current.id)) {
      if (current.id === IGNORED_CATEGORY_PARENT || current.parent === IGNORED_CATEGORY_PARENT) return true
      if (current.id === LOCATION_CATEGORY_ID || current.parent === LOCATION_CATEGORY_ID) return true
      if (IGNORED_CATEGORY_IDS.has(current.id)) return true
      const name = normalizeLabel(current.label)
      if (IGNORED_CATEGORY_NAMES.has(name)) return true
      seen.add(current.id)
      current = current.parent == null ? null : byId.get(current.parent)
    }
    return false
  }

  function rootOf(category) {
    let current = category
    const seen = new Set()
    while (current?.parent != null && byId.has(current.parent) && !seen.has(current.id)) {
      seen.add(current.id)
      current = byId.get(current.parent)
    }
    return current
  }

  function isInvestment(category) {
    const root = rootOf(category)
    if (root?.id === INVESTMENT_CATEGORY_ID) return true
    return normalizeLabel(root?.label).includes('investis')
  }

  const sums = await queryOdbc(`
    SELECT c."Oid" AS "id",
      EXTRACT(MONTH FROM t."TransactionDate")::int AS "month",
      ROUND(SUM(COALESCE(t."Debit", 0) - COALESCE(t."Credit", 0))::numeric, 2) AS "amount"
    FROM "COM_Transaction" AS t
    INNER JOIN "COM_TransactionCategory1" AS c ON c."Oid" = t."Category1"
    WHERE t."DeletionDate" IS NULL
      AND t."TransactionDate" >= ?
      AND t."TransactionDate" < ?
      AND COALESCE(c."Parent", 0) <> 46
      AND c."Oid" <> 46
      AND c."Oid" <> 23
      AND COALESCE(c."Parent", 0) <> 23
    GROUP BY c."Oid", EXTRACT(MONTH FROM t."TransactionDate")
  `, [`${year}-01-01`, `${year + 1}-01-01`])

  const rowMonths = new Map()
  for (const row of sums) {
    const id = Number(row.id)
    const category = byId.get(id)
    if (!category || isIgnored(category)) continue
    if (!rowMonths.has(id)) rowMonths.set(id, emptyMonths())
    const share = isInvestment(category) ? INVESTMENT_SHARE : 1
    addMonthAmount(rowMonths.get(id), row.month, Number(row.amount || 0) * share)
  }

  const groups = new Map()
  for (const [id, months] of rowMonths) {
    if (Math.abs(totalOf(months)) < 0.01) continue
    const category = byId.get(id)
    const root = rootOf(category)
    if (!groups.has(root.id)) {
      groups.set(root.id, { id: root.id, label: root.label, rows: [] })
    }
    groups.get(root.id).rows.push({
      id: `tx-${id}`,
      label: category.id === root.id ? root.label : category.label,
      months,
      total: totalOf(months),
    })
  }

  return [...groups.values()]
    .map((group) => {
      const rows = group.rows.sort((a, b) => a.label.localeCompare(b.label, 'fr'))
      const months = emptyMonths()
      for (const row of rows) {
        row.months.forEach((amount, index) => {
          months[index] = roundMoney(months[index] + amount)
        })
      }
      return { ...group, rows, months, total: totalOf(months) }
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'))
}

async function loadPayroll(year) {
  if (!config.rh.apiToken) {
    return { error: 'RH API token is not configured.', rows: [] }
  }
  const response = await fetch(`${config.rh.payrollSummaryUrl}?year=${year}`, {
    headers: { 'x-api-token': config.rh.apiToken },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.error || 'Unable to load the payroll summary.')
  }

  const prime = emptyMonths()
  const salary = emptyMonths()
  for (const item of data.primeByMonth || []) addMonthAmount(prime, item.month, item.total)
  for (const item of data.salaryByMonth || []) addMonthAmount(salary, item.month, item.total)

  return {
    rows: [
      { id: 'prime', label: 'Prime RH variable', months: prime, total: totalOf(prime), emphasis: true },
      { id: 'salary', label: 'Salaires', months: salary, total: totalOf(salary), emphasis: true },
    ],
  }
}

async function loadLocations(year) {
  const rents = await query(`
    SELECT id, name, place, monthly_price AS "monthlyPrice",
      to_char(start_date, 'YYYY-MM-DD') AS "startDate",
      to_char(end_date, 'YYYY-MM-DD') AS "endDate"
    FROM rents
    ORDER BY name ASC
  `)
  const amounts = await query(`
    SELECT rent_id AS "rentId", to_char(month_start, 'YYYY-MM-DD') AS month, amount
    FROM rent_month_amounts
  `)
  const byRent = new Map()
  for (const amount of amounts) {
    const list = byRent.get(amount.rentId) || []
    list.push(amount)
    byRent.set(amount.rentId, list)
  }

  const rows = rents.map((rent) => {
    const months = emptyMonths()
    const withAmounts = { ...rent, monthAmounts: byRent.get(rent.id) || [] }
    for (let monthIndex = 0; monthIndex < 12; monthIndex += 1) {
      months[monthIndex] = rentMonthCharge(withAmounts, year, monthIndex)
    }
    return {
      id: `rent-${rent.id}`,
      label: rent.name,
      detail: rent.place && rent.place !== rent.name ? rent.place : '',
      months,
      total: totalOf(months),
    }
  }).filter((row) => row.total !== 0)

  const months = emptyMonths()
  for (const row of rows) {
    row.months.forEach((amount, index) => {
      months[index] = roundMoney(months[index] + amount)
    })
  }
  return { rows, months, total: totalOf(months) }
}

async function getTcrReport(year) {
  const [salesFigures, objectives, groups, payroll, location] = await Promise.all([
    loadSales(year),
    loadObjectives(year),
    loadTransactionGroups(year),
    loadPayroll(year).catch((error) => ({ error: error.message, rows: [] })),
    loadLocations(year),
  ])

  const chargeMonths = emptyMonths()
  for (const group of groups) {
    group.months.forEach((amount, index) => {
      chargeMonths[index] = roundMoney(chargeMonths[index] + amount)
    })
  }

  const sales = salesFigures.sales
  const consumption = salesFigures.consumption
  const salary = (payroll.rows || []).find((row) => row.id === 'salary')?.months || emptyMonths()
  const prime = (payroll.rows || []).find((row) => row.id === 'prime')?.months || emptyMonths()
  const fixedGroups = groups.filter((group) => isFixedChargeGroup(group.label))
  const variableGroups = groups.filter((group) => !isFixedChargeGroup(group.label))
  const otherVariable = sumMonths([...variableGroups.map((group) => group.months), prime])
  const fixed = sumMonths([salary, location.months, ...fixedGroups.map((group) => group.months)])
  const totalVariable = sumMonths([consumption, otherVariable])
  const variableMargin = subtractMonths(sales, totalVariable)
  const result = subtractMonths(variableMargin, fixed)
  const totalCharges = sumMonths([otherVariable, fixed])
  const grossProfit = subtractMonths(sales, consumption)
  const breakEven = variableMargin.map((margin, index) => (
    margin > 0.005 ? roundMoney((fixed[index] * sales[index]) / margin) : 0
  ))
  const variableMarginTotal = totalOf(variableMargin)
  const breakEvenTotal = variableMarginTotal > 0.005
    ? roundMoney((totalOf(fixed) * totalOf(sales)) / variableMarginTotal)
    : 0

  const lines = [
    { key: 'otherVariable', label: 'Autres charges variables', months: otherVariable },
    { key: 'totalVariable', label: 'Total charges variables', months: totalVariable },
    { key: 'variableMargin', label: 'Marge sur coût var.', months: variableMargin },
    { key: 'fixed', label: 'Charges fixes', months: fixed },
    { key: 'result', label: 'Résultat', months: result },
    { key: 'breakEven', label: 'Seuil de rentabilité', months: breakEven, total: breakEvenTotal },
    { key: 'grossProfit', label: 'Bénéfice brute', months: grossProfit },
    { key: 'totalCharges', label: 'Total charges', months: totalCharges },
  ].map((line) => ({ ...line, total: line.total == null ? totalOf(line.months) : line.total }))

  return {
    year,
    months: MONTH_LABELS.map((label, index) => ({ index: index + 1, label })),
    objectives: { label: 'CA Obj', months: objectives, total: totalOf(objectives) },
    sales: { label: "Chiffre d'affaires", months: salesFigures.sales, total: totalOf(salesFigures.sales) },
    consumption: { label: 'Consommations', months: salesFigures.consumption, total: totalOf(salesFigures.consumption) },
    lines,
    charges: { groups, months: chargeMonths, total: totalOf(chargeMonths) },
    payroll,
    location,
  }
}

async function loadTotalObjectives(year) {
  const rows = await query(`
    SELECT line_key AS "key", percent
    FROM tcr_total_objectives
    WHERE year = $1
  `, [year])
  const objectives = { sales: null, consumption: null, otherVariable: null, fixed: null }
  for (const row of rows) {
    if (row.key === 'sales' || row.key === 'consumption' || row.key === 'otherVariable' || row.key === 'fixed') {
      objectives[row.key] = row.percent == null ? null : Number(row.percent)
    }
  }
  return objectives
}

async function getSavedTcrReport(year) {
  const rows = await query(`
    SELECT payload, synced_at AS "syncedAt"
    FROM tcr_reports
    WHERE year = $1
  `, [year])
  if (!rows.length) return null
  const payload = rows[0].payload || {}
  const [objectives, totalObjectives] = await Promise.all([
    loadObjectives(year),
    loadTotalObjectives(year),
  ])
  return {
    ...payload,
    objectives: { label: 'CA Obj', months: objectives, total: totalOf(objectives) },
    totalObjectives,
    syncedAt: rows[0].syncedAt,
  }
}

async function syncTcrReport(year) {
  const report = await getTcrReport(year)
  const rows = await query(`
    INSERT INTO tcr_reports (year, payload, synced_at)
    VALUES ($1, $2::jsonb, NOW())
    ON CONFLICT (year)
    DO UPDATE SET payload = EXCLUDED.payload, synced_at = NOW()
    RETURNING synced_at AS "syncedAt"
  `, [year, JSON.stringify(report)])
  const totalObjectives = await loadTotalObjectives(year)
  return { ...report, totalObjectives, syncedAt: rows[0].syncedAt }
}

module.exports = { getTcrReport, getSavedTcrReport, syncTcrReport }
