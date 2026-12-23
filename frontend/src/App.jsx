import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  LineChart,
  Boxes,
  Building2,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  CircleOff,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  FileUp,
  Flashlight,
  KeyRound,
  ListChecks,
  ListFilter,
  Menu,
  Check,
  PackageSearch,
  Printer,
  QrCode,
  RefreshCcw,
  Search,
  ShieldCheck,
  StickyNote,
  Truck,
  UserRound,
  Warehouse,
  X,
} from 'lucide-react'
import { Html5QrcodeScanner } from 'html5-qrcode'
import { readSheet } from 'read-excel-file/browser'
import { warehouseCode, warehouseSkuFor } from './lib/warehouseSku'
import LogisticsOrders from './components/LogisticsOrders'
import OrderStatusDashboard from './components/OrderStatusDashboard'
import DriversManagement from './components/DriversManagement'
import DeliverySchedule from './components/DeliverySchedule'
import UserAccessManagement from './components/UserAccessManagement'
import AssetManagement from './components/AssetManagement'
import RentManagement from './components/RentManagement'
import TcrReport from './components/TcrReport'
import TeamTasks from './components/TeamTasks'
import InventoryItemDetailsDialog from './components/InventoryItemDetailsDialog'
import OrderDetailsDialog, { formatColisage } from './components/OrderDetailsDialog'
import DemandTransfer from './components/DemandTransfer'
import VenteRatee from './components/VenteRatee'
import QuantityCalculator, { CalculatorButton } from './components/QuantityCalculator'
import LogisticsStatistics from './components/LogisticsStatistics'
import { useToast } from './components/ToastProvider'
import './App.css'

const API_URL = import.meta.env.VITE_API_URL
  || (import.meta.env.PROD ? 'http://191.164.16.151:4000' : 'http://localhost:4000')
const DELIVERY_SCHEDULE_KEY = 'inventory-delivery-schedule'
const AUTH_SESSION_KEY = 'inventory-auth-session'

const logisticsStatuses = ['Pending', 'Packing', 'Ready', 'Delivered']
const orderStatuses = [...logisticsStatuses, 'Cancelled', 'Failed']
const TRANSFER_PAGE_SIZE = 50
const INVENTORY_PAGE_SIZE = 50
const INVENTORY_COLUMN_WIDTHS_KEY = 'inventory-column-widths'
const DEFAULT_INVENTORY_COLUMN_WIDTHS = {
  select: 48,
  sku: 110,
  item: 320,
  colisage: 140,
  system: 90,
  showroom: 110,
  depot: 110,
  total: 80,
  diff: 80,
  counted: 90,
  employee: 130,
  act: 72,
}

function loadInventoryColumnWidths() {
  try {
    const saved = JSON.parse(localStorage.getItem(INVENTORY_COLUMN_WIDTHS_KEY) || '{}')
    const widths = { ...DEFAULT_INVENTORY_COLUMN_WIDTHS }
    for (const key of Object.keys(DEFAULT_INVENTORY_COLUMN_WIDTHS)) {
      const width = Number(saved?.[key])
      if (Number.isFinite(width)) widths[key] = Math.min(800, Math.max(48, Math.round(width)))
    }
    widths.act = Math.max(widths.act, 72)
    return widths
  } catch {
    return { ...DEFAULT_INVENTORY_COLUMN_WIDTHS }
  }
}

function ResizableHeader({ width, label, className = '', onResizeStart, children }) {
  return (
    <th className={`relative ${className}`} style={{ width, minWidth: width, maxWidth: width }}>
      {children}
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${label} column`}
        title="Drag to resize"
        onPointerDown={onResizeStart}
        onClick={(event) => event.stopPropagation()}
        className="absolute inset-y-0 right-0 z-20 w-2 cursor-col-resize touch-none select-none hover:bg-sky-500/80"
      />
    </th>
  )
}

function displaySku(item) {
  if (!item) return ''
  return item.warehouse_sku || warehouseSkuFor(item.sku, item.warehouse_name)
}

function inventoryColisageLabel(item, quantity) {
  return formatColisage({ Colisage: item?.colisage, Quantity: quantity })
}

function isAdminUser(user) {
  return String(user?.role || '').trim().toLowerCase() === 'admin'
}

function assignedWarehousesFor(user) {
  const list = Array.isArray(user?.workingWarehouses) ? user.workingWarehouses : []
  const cleaned = []
  for (const warehouse of list) {
    const name = String(warehouse || '').trim()
    if (name && !cleaned.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      cleaned.push(name)
    }
  }
  if (cleaned.length) return cleaned
  const single = String(user?.workingWarehouse || '').trim()
  return single ? [single] : []
}

function assignedWarehouseFor(user) {
  return assignedWarehousesFor(user)[0] || ''
}

function warehouseAllowedFor(user, warehouse) {
  const name = String(warehouse || '').trim().toLowerCase()
  if (!name) return false
  if (isAdminUser(user)) return true
  return assignedWarehousesFor(user).some((assigned) => assigned.toLowerCase() === name)
}

function activeWarehouseFor(user, selectedWarehouse) {
  const selected = String(selectedWarehouse || '').trim()
  if (warehouseAllowedFor(user, selected)) return selected
  return assignedWarehouseFor(user) || (isAdminUser(user) ? selected : '')
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function SummaryPercentRing({ percent = 0, color = '#f59e0b', trackColor = '#fef3c7', label = '' }) {
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0))
  const radius = 34
  const circumference = 2 * Math.PI * radius
  const offset = circumference - (safePercent / 100) * circumference
  const displayPercent = Number.isInteger(safePercent) ? String(safePercent) : safePercent.toFixed(1)

  return (
    <div className="summary-ring" aria-label={`${label} ${displayPercent}%`}>
      <svg viewBox="0 0 84 84" className="summary-ring-svg" aria-hidden="true">
        <circle
          className="summary-ring-track"
          cx="42"
          cy="42"
          r={radius}
          stroke={trackColor}
        />
        <circle
          className="summary-ring-progress"
          cx="42"
          cy="42"
          r={radius}
          stroke={color}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="summary-ring-value">
        <strong>{displayPercent}%</strong>
      </div>
    </div>
  )
}

function downloadExcelWorkbook(filename, sheetName, headers, rows) {
  const headerRow = `<Row>${headers.map((header) => `<Cell><Data ss:Type="String">${escapeXml(header)}</Data></Cell>`).join('')}</Row>`
  const dataRows = rows.map((row) => `<Row>${row.map((cell) => {
    const isNumber = typeof cell === 'number' && Number.isFinite(cell)
    return `<Cell><Data ss:Type="${isNumber ? 'Number' : 'String'}">${escapeXml(isNumber ? cell : (cell ?? ''))}</Data></Cell>`
  }).join('')}</Row>`).join('')
  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="${escapeXml(sheetName || 'Sheet1')}">
    <Table>
      ${headerRow}
      ${dataRows}
    </Table>
  </Worksheet>
</Workbook>`
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function parseSystemQuantityImportSheet(sheetRows) {
  const normalizeHeader = (value) => String(value ?? '')
    .trim()
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
  const aliases = {
    code: new Set(['code', 'itemcode', 'silwancode', 'codearticle']),
    name: new Set(['name', 'item', 'itemname', 'label1', 'designation']),
    quantity: new Set(['quantity', 'qty', 'qte', 'quantite', 'quantitedepot', 'systemquantity']),
  }
  const headerRowIndex = sheetRows.findIndex((row) => {
    const headers = row.map(normalizeHeader)
    return Object.keys(aliases).every((key) => headers.some((header) => aliases[key].has(header)))
  })

  if (headerRowIndex < 0) {
    throw new Error('The Excel file must include Code, Item Name, and Quantity columns.')
  }

  const headers = sheetRows[headerRowIndex].map(normalizeHeader)
  const indexes = Object.fromEntries(Object.keys(aliases).map((key) => [
    key,
    headers.findIndex((header) => aliases[key].has(header)),
  ]))
  const seenCodes = new Set()
  const entries = []

  sheetRows.slice(headerRowIndex + 1).forEach((row, rowIndex) => {
    if (row.every((value) => value === null || value === undefined || (typeof value === 'string' && !value.trim()))) return

    const spreadsheetRow = headerRowIndex + rowIndex + 2
    const code = String(row[indexes.code] ?? '').trim()
    const name = String(row[indexes.name] ?? '').trim()
    const rawQuantity = row[indexes.quantity]
    const quantity = typeof rawQuantity === 'string' && !rawQuantity.trim() ? NaN : Number(rawQuantity)

    if (!code) throw new Error(`Item code is missing on spreadsheet row ${spreadsheetRow}.`)
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new Error(`Quantity must be a whole number greater than or equal to zero on spreadsheet row ${spreadsheetRow}.`)
    }

    const normalizedCode = code.toLocaleLowerCase()
    if (seenCodes.has(normalizedCode)) {
      throw new Error(`Item code "${code}" appears more than once in the Excel file.`)
    }
    seenCodes.add(normalizedCode)
    entries.push({ code, name, quantity })
  })

  if (!entries.length) throw new Error('The Excel file contains no item rows to import.')
  if (entries.length > 5000) throw new Error('The Excel file cannot contain more than 5,000 item rows.')
  return entries
}

function buildItemQrPayload(item) {
  if (!item) return JSON.stringify({ type: 'item', sku: '', id: '' })
  return JSON.stringify({
    type: 'item',
    id: item.id,
    sku: item.sku,
    warehouseSku: displaySku(item),
    warehouse: item.warehouse_name || '',
  })
}

function sameWarehouseName(left, right) {
  return String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase()
}

function splitWarehouseSku(value, warehouses) {
  const text = String(value || '').trim()
  const dash = text.lastIndexOf('-')
  if (dash <= 0) return null
  const suffix = text.slice(dash + 1).trim().toUpperCase()
  const sku = text.slice(0, dash).trim()
  if (!sku || !suffix || suffix.length > 4) return null
  const warehouse = (warehouses || []).find((name) => warehouseCode(name).toUpperCase() === suffix)
  if (!warehouse) return null
  return { sku, warehouse }
}

async function lookupInventoryFromQr(cleaned, selectedWarehouse, warehouses = []) {
  let parsed = null
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    parsed = null
  }

  if (parsed?.type === 'order') {
    return { order: parsed }
  }

  const suffixMatch = splitWarehouseSku(parsed?.warehouseSku || (!parsed ? cleaned : ''), warehouses)
  const warehouseFromQr = String(parsed?.warehouse || suffixMatch?.warehouse || '').trim()
  const skuFromQr = String(parsed?.sku || suffixMatch?.sku || '').trim()

  const itemId = Number(parsed?.id || parsed?.itemId)
  const lookupValue = skuFromQr || parsed?.warehouseSku || parsed?.sku || parsed?.value || cleaned
  const params = new URLSearchParams()
  if (Number.isInteger(itemId) && itemId > 0) params.set('id', String(itemId))
  if (skuFromQr) params.set('sku', skuFromQr)
  params.set('q', String(lookupValue))
  if (warehouseFromQr) {
    params.set('warehouse', warehouseFromQr)
  } else if (!parsed?.warehouseSku && !suffixMatch && String(selectedWarehouse || '').trim()) {
    params.set('warehouse', String(selectedWarehouse).trim())
  }

  const response = await fetch(`${API_URL}/api/items/lookup?${params.toString()}`)
  if (response.status === 404) return {}
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Unable to look up the scanned item')
  return data.item ? { item: data.item } : {}
}

function isIgnorableQrScanError(error) {
  const message = String(error?.message || error || '').toLowerCase()
  if (!message) return true
  return (
    message.includes('notfoundexception')
    || message.includes('no qr code')
    || message.includes('no barcode')
    || message.includes('not found')
    || message.includes('no multiformat')
    || message.includes('qr code parse error')
    || message.includes('index 0')
  )
}

const initialOrders = [
  {
    id: 1,
    orderNumber: 'ORD-1042',
    customerName: 'Northstar Retail',
    wilaya: 'Algiers',
    status: 'Packed',
    employeePrepared: 'E-204',
    createdAt: '2026-09-19T08:30',
  },
  {
    id: 2,
    orderNumber: 'ORD-1048',
    customerName: 'Metro Supplies',
    wilaya: 'Oran',
    status: 'Ready for dispatch',
    employeePrepared: 'E-118',
    createdAt: '2026-09-19T10:15',
  },
]

function App() {
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [items, setItems] = useState([])
  const [itemsHasMore, setItemsHasMore] = useState(false)
  const [loadingMoreItems, setLoadingMoreItems] = useState(false)
  const [selectedItemIds, setSelectedItemIds] = useState(() => new Set())
  const [inventoryColumnWidths, setInventoryColumnWidths] = useState(loadInventoryColumnWidths)
  const inventoryColumnWidthsRef = useRef(loadInventoryColumnWidths())
  const [selectedItem, setSelectedItem] = useState(null)
  const [itemDetailsOpen, setItemDetailsOpen] = useState(false)
  const [auditHistory, setAuditHistory] = useState([])
  const [auditHistoryLoading, setAuditHistoryLoading] = useState(false)
  const [auditHistoryError, setAuditHistoryError] = useState('')
  const [auditHistoryRevision, setAuditHistoryRevision] = useState(0)
  const [qrScanShowroomQty, setQrScanShowroomQty] = useState('')
  const [qrScanCalculator, setQrScanCalculator] = useState(null)
  const [qrScanPopupOpen, setQrScanPopupOpen] = useState(false)
  const [qrScanDepotQty, setQrScanDepotQty] = useState('')
  const [qrScanCheckMatches, setQrScanCheckMatches] = useState(null)
  const [pendingOrderDetails, setPendingOrderDetails] = useState(null)
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem(AUTH_SESSION_KEY)
      if (!saved) return null
      const parsed = JSON.parse(saved)
      return parsed?.currentUser?.sessionToken ? parsed.currentUser : null
    } catch {
      return null
    }
  })
  const [authForm, setAuthForm] = useState({ username: '', password: '' })
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    try {
      const saved = localStorage.getItem(AUTH_SESSION_KEY)
      if (!saved) return false
      const parsed = JSON.parse(saved)
      return Boolean(parsed?.isAuthenticated && parsed?.currentUser?.sessionToken)
    } catch {
      return false
    }
  })
  const [teamTodoCount, setTeamTodoCount] = useState(0)
  const [users, setUsers] = useState([])
  const [physicalQuantities, setPhysicalQuantities] = useState({})
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [exportingItems, setExportingItems] = useState(false)
  const [importingSystemQuantities, setImportingSystemQuantities] = useState(false)
  const [printingWarehouseQrs, setPrintingWarehouseQrs] = useState(false)
  const [qrScanScannerReady, setQrScanScannerReady] = useState(false)
  const [qrScanFlashOn, setQrScanFlashOn] = useState(false)
  const qrScanScannerRef = useRef(null)
  const [syncingItems, setSyncingItems] = useState(false)
  const [syncingOrders, setSyncingOrders] = useState(false)
  const [syncingTransfers, setSyncingTransfers] = useState(false)
  const [warehouses, setWarehouses] = useState([])
  const [selectedWarehouse, setSelectedWarehouse] = useState('')
  const systemQuantityImportInputRef = useRef(null)
  const isAdmin = isAdminUser(currentUser)
  const assignedWarehouses = assignedWarehousesFor(currentUser)
  const assignedWarehouse = assignedWarehouses[0] || ''
  const canSelectWarehouse = isAdmin || assignedWarehouses.length > 1
  const selectableWarehouses = isAdmin ? warehouses : assignedWarehouses
  const [employees, setEmployees] = useState([])
  const authenticatedEmployeeId = employees.find((employee) => {
    const employeeIdValue = String(employee.employee_id || '').trim().toLowerCase()
    const employeeName = String(employee.name || '').trim().toLowerCase()
    const username = String(currentUser?.username || '').trim().toLowerCase()
    const fullName = String(currentUser?.fullName || '').trim().toLowerCase()

    return (
      (currentUser?.employeeId && employeeIdValue === String(currentUser.employeeId).trim().toLowerCase()) ||
      (username && (employeeIdValue === username || employeeName === username)) ||
      (fullName && employeeName === fullName)
    )
  })?.employee_id || ''
  const [itemFilter, setItemFilter] = useState('all')
  const [countFilterOpen, setCountFilterOpen] = useState(false)
  const [countStatus, setCountStatus] = useState('')
  const [countedTimesInput, setCountedTimesInput] = useState('')
  const [recountListEnabled, setRecountListEnabled] = useState(false)
  const [recountListOpen, setRecountListOpen] = useState(false)
  const [recountItems, setRecountItems] = useState([])
  const [recountItemsLoading, setRecountItemsLoading] = useState(false)
  const [recountSort, setRecountSort] = useState('diff')
  const [countListCountedEnabled, setCountListCountedEnabled] = useState(false)
  const [countListUncountedEnabled, setCountListUncountedEnabled] = useState(false)
  const [countListEmployeeUncountedEnabled, setCountListEmployeeUncountedEnabled] = useState(false)
  const [countListOpen, setCountListOpen] = useState('')
  const [countListTimes, setCountListTimes] = useState('')
  const [countListItems, setCountListItems] = useState([])
  const [countListLoading, setCountListLoading] = useState(false)
  const [inventorySummary, setInventorySummary] = useState({
    totalItems: 0,
    mismatchedItems: 0,
    countedItems: 0,
    mismatchedPercent: 0,
    countedPercent: 0,
  })
  const [error, setError] = useState('')
  const [activeView, setActiveView] = useState(() => {
    try {
      const saved = localStorage.getItem(AUTH_SESSION_KEY)
      if (!saved) return 'inventory'
      const parsed = JSON.parse(saved)
      return parsed?.activeView || 'inventory'
    } catch {
      return 'inventory'
    }
  })
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [allowedPages, setAllowedPages] = useState(() => {
    try {
      const saved = localStorage.getItem(AUTH_SESSION_KEY)
      if (!saved) return ['inventory', 'logistics', 'transfer', 'drivers', 'schedule']
      const parsed = JSON.parse(saved)
      return Array.isArray(parsed?.allowedPages) && parsed.allowedPages.length ? parsed.allowedPages : ['inventory', 'logistics', 'transfer', 'drivers', 'schedule']
    } catch {
      return ['inventory', 'logistics', 'transfer', 'drivers', 'schedule']
    }
  })
  const [orders, setOrders] = useState([])
  const [transfers, setTransfers] = useState([])
  const [transferToView, setTransferToView] = useState(null)
  const [noteTransfer, setNoteTransfer] = useState(null)
  const [transferNoteDraft, setTransferNoteDraft] = useState('')
  const [savingTransferNote, setSavingTransferNote] = useState(false)
  const [drivers, setDrivers] = useState([])
  const [deliverySchedule, setDeliverySchedule] = useState([])
  const [scheduleForm, setScheduleForm] = useState({
    wilaya: '',
    day: 'Monday',
    driverId: '',
  })
  const [driverForm, setDriverForm] = useState({
    name: '',
    phone: '',
    region: '',
    vehicle: '',
    notes: '',
  })
  const [orderSearch, setOrderSearch] = useState('')
  const [orderStatusFilter, setOrderStatusFilter] = useState('All')
  const [orderWilayaFilter, setOrderWilayaFilter] = useState([])
  const [orderDeliveryFilter, setOrderDeliveryFilter] = useState('')
  const [transferSearch, setTransferSearch] = useState('')
  const [transferStatusFilter, setTransferStatusFilter] = useState('All')
  const [transferPage, setTransferPage] = useState(1)
  const [demandTransfers, setDemandTransfers] = useState([])
  const [demandTransfersLoading, setDemandTransfersLoading] = useState(false)
  const [demandTransfersError, setDemandTransfersError] = useState('')
  const [demandTransferUpdatingId, setDemandTransferUpdatingId] = useState(null)
  const [demandTransferBulkUpdating, setDemandTransferBulkUpdating] = useState(false)
  const [venteRateeItems, setVenteRateeItems] = useState([])
  const [venteRateeLoading, setVenteRateeLoading] = useState(false)
  const [venteRateeError, setVenteRateeError] = useState('')
  const [venteRateeResolvingId, setVenteRateeResolvingId] = useState(null)

  useEffect(() => {
    if (!error) return undefined
    toast.error(error)
    const timer = setTimeout(() => setError(''), 0)
    return () => clearTimeout(timer)
  }, [error, toast])

  useEffect(() => {
    if (!result) return
    const isSync = String(result.message || '').toLowerCase().includes('sync')
    const title = isSync
      ? 'Sync complete'
      : result.status === 'MATCH'
        ? 'Count matched'
        : `${result.direction || result.status || 'Update'} detected`
    const message = result.message
      || `Expected ${result.expected}, Counted ${result.counted}, Delta ${result.delta}.`
    toast.pushToast({
      type: result.status === 'MATCH' ? 'success' : 'warning',
      title,
      message,
    })
  }, [result, toast])

  useEffect(() => {
    if (!demandTransfersError) return undefined
    toast.error(demandTransfersError)
    const timer = setTimeout(() => setDemandTransfersError(''), 0)
    return () => clearTimeout(timer)
  }, [demandTransfersError, toast])

  useEffect(() => {
    if (!venteRateeError) return undefined
    toast.error(venteRateeError)
    const timer = setTimeout(() => setVenteRateeError(''), 0)
    return () => clearTimeout(timer)
  }, [venteRateeError, toast])

  const [driverSearch, setDriverSearch] = useState('')
  const [orderForm, setOrderForm] = useState({
    orderNumber: '',
    customerName: '',
    wilaya: '',
    status: 'Pending',
    employeePrepared: '',
    createdAt: new Date().toISOString().slice(0, 16),
  })

  const qrRef = useRef(null)
  const inventoryScrollRef = useRef(null)
  const itemsRef = useRef([])
  const itemsHasMoreRef = useRef(false)
  const loadingMoreItemsRef = useRef(false)
  const inventorySearchRequestRef = useRef(0)
  const selectedWarehouseRef = useRef(selectedWarehouse)
  const warehousesRef = useRef(warehouses)
  const currentUserRef = useRef(currentUser)
  const qrCameraErrorShownRef = useRef(false)
  const qrScanPopupOpenRef = useRef(false)
  const qrLookupBusyRef = useRef(false)
  const qrScanHoldRef = useRef(false)
  const qrLastScanRef = useRef({ text: '', at: 0 })
  const recountListScrollRef = useRef(null)
  const recountListScrollTopRef = useRef(0)
  const recountListScrollLockRef = useRef(false)
  const recountSortRef = useRef('diff')
  recountSortRef.current = recountSort
  selectedWarehouseRef.current = selectedWarehouse
  warehousesRef.current = warehouses
  currentUserRef.current = currentUser
  qrScanPopupOpenRef.current = qrScanPopupOpen
  itemsRef.current = items
  itemsHasMoreRef.current = itemsHasMore
  loadingMoreItemsRef.current = loadingMoreItems

  function closeQrScanPopup() {
    if (recountListScrollRef.current) {
      recountListScrollTopRef.current = recountListScrollRef.current.scrollTop
    }
    qrScanPopupOpenRef.current = false
    qrScanHoldRef.current = false
    setQrScanPopupOpen(false)
    resumeQrScanner()
    setSelectedItem(null)
    setQrScanShowroomQty('')
    setQrScanDepotQty('')
    setQrScanCheckMatches(null)
    setQrScanCalculator(null)
  }

  function pauseQrScanner() {
    try {
      qrScanScannerRef.current?.pause(false)
    } catch {
      // Scanner is not running yet.
    }
  }

  function resumeQrScanner() {
    try {
      qrScanScannerRef.current?.resume()
    } catch {
      // Scanner is not running yet.
    }
  }

  function applyQrScannedItem(item) {
    qrScanPopupOpenRef.current = true
    qrScanHoldRef.current = true
    const warehouseName = String(item.warehouse_name || '').trim()
    if (
      warehouseAllowedFor(currentUserRef.current, warehouseName)
      && warehouseName !== String(selectedWarehouseRef.current || '').trim()
    ) {
      setSelectedWarehouse(warehouseName)
    }
    setSelectedItem(item)
    setQrScanShowroomQty('')
    setQrScanDepotQty('')
    setQrScanCheckMatches(null)
    setError('')
    setResult(null)
    setQrScanPopupOpen(true)
  }

  useEffect(() => {
    let isMounted = true

    async function loadDeliverySchedule() {
      try {
        const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim()
        if (!warehouse) {
          if (isMounted) setDeliverySchedule([])
          return
        }
        const response = await fetch(`${API_URL}/api/delivery-schedule?warehouse=${encodeURIComponent(warehouse)}`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load delivery schedule')

        let routes = data.routes || []
        if (!routes.length) {
          let savedRoutes = []
          try {
            const saved = localStorage.getItem(DELIVERY_SCHEDULE_KEY)
            const parsed = saved ? JSON.parse(saved) : []
            savedRoutes = Array.isArray(parsed) ? parsed : []
          } catch {
            savedRoutes = []
          }

          const migratedRoutes = []
          for (const route of savedRoutes) {
            const payload = {
              wilaya: route.wilaya,
              day: route.day,
              driverId: route.driverId || '',
              warehouse,
            }
            let migrationResponse = await fetch(`${API_URL}/api/delivery-schedule`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            })
            let routeData = await migrationResponse.json()

            if (!migrationResponse.ok && payload.driverId) {
              migrationResponse = await fetch(`${API_URL}/api/delivery-schedule`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...payload, driverId: '' }),
              })
              routeData = await migrationResponse.json()
            }
            if (!migrationResponse.ok) throw new Error(routeData.error || 'Unable to migrate saved delivery routes')
            migratedRoutes.push(routeData.route)
          }

          routes = migratedRoutes
          localStorage.removeItem(DELIVERY_SCHEDULE_KEY)
        } else {
          localStorage.removeItem(DELIVERY_SCHEDULE_KEY)
        }

        if (isMounted) setDeliverySchedule(routes)
      } catch (scheduleError) {
        if (isMounted) setError(scheduleError.message || 'Unable to load delivery schedule')
      }
    }

    loadDeliverySchedule()
    return () => {
      isMounted = false
    }
  }, [selectedWarehouse, currentUser?.workingWarehouse])

  useEffect(() => {
    try {
      if (isAuthenticated && currentUser) {
        localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
          isAuthenticated: true,
          currentUser,
          allowedPages,
          activeView,
        }))
      } else {
        localStorage.removeItem(AUTH_SESSION_KEY)
      }
    } catch {
      // Ignore storage errors.
    }
  }, [isAuthenticated, currentUser, allowedPages, activeView])

  useEffect(() => {
    if (!isAuthenticated || !currentUser?.sessionToken) return undefined

    let active = true
    async function refreshTodoCount() {
      try {
        const response = await fetch(`${API_URL}/api/team-tasks/summary`, {
          headers: { Authorization: `Bearer ${currentUser.sessionToken}` },
        })
        if (!response.ok) return
        const data = await response.json()
        if (active) setTeamTodoCount(Number(data.todoCount) || 0)
      } catch {
        // Keep the last known count while the API is temporarily unavailable.
      }
    }

    function handleVisibilityChange() {
      if (!document.hidden) refreshTodoCount()
    }

    refreshTodoCount()
    const intervalId = window.setInterval(refreshTodoCount, 60000)
    window.addEventListener('focus', refreshTodoCount)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      active = false
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refreshTodoCount)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [isAuthenticated, currentUser?.sessionToken])

  useEffect(() => {
    if (!selectedItem?.id) return undefined

    const controller = new AbortController()
    setAuditHistory([])
    setAuditHistoryError('')
    setAuditHistoryLoading(true)

    async function loadAuditHistory() {
      try {
        const response = await fetch(
          `${API_URL}/api/inventory/items/${encodeURIComponent(selectedItem.id)}/audit-history`,
          { signal: controller.signal },
        )
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to fetch item audit history')
        setAuditHistory(data.history || [])
      } catch (historyError) {
        if (historyError.name !== 'AbortError') {
          setAuditHistoryError(historyError.message || 'Unable to fetch item audit history')
        }
      } finally {
        if (!controller.signal.aborted) setAuditHistoryLoading(false)
      }
    }

    loadAuditHistory()
    return () => controller.abort()
  }, [selectedItem?.id, auditHistoryRevision])

  const sidebarPages = [
    { key: 'statistics', label: 'Statistics', icon: BarChart3 },
    { key: 'inventory', label: 'Inventory', icon: Warehouse },
    { key: 'qr-scan', label: 'QR scan', icon: QrCode },
    { key: 'logistics', label: 'Logistics', icon: Truck },
    { key: 'status-dashboard', label: 'Status dashboard', icon: ClipboardList },
    { key: 'transfer', label: 'Transfer', icon: PackageSearch },
    { key: 'demand-transfer', label: 'Demand Transfer', icon: ArrowLeftRight },
    { key: 'vente-ratee', label: 'Vente ratée', icon: CircleOff },
    { key: 'drivers', label: 'Drivers', icon: UserRound },
    { key: 'schedule', label: 'Delivery plan', icon: CalendarRange },
    { key: 'assets', label: 'Assets', icon: Boxes },
    { key: 'rents', label: 'Rents', icon: Building2 },
    { key: 'tcr', label: 'TCR', icon: LineChart },
    { key: 'team-tasks', label: 'To-do list', icon: ClipboardList },
    { key: 'access', label: 'Access', icon: KeyRound },
  ]

  function escapeHtml(value = '') {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')
  }

  function formatOrderDate(dateValue) {
    if (!dateValue) return '—'

    const date = new Date(dateValue)
    if (Number.isNaN(date.getTime())) return '—'

    return date.toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  function getStatusClasses(status) {
    switch (status) {
      case 'Delivered':
        return 'bg-teal-100 text-teal-800 border border-teal-300'
      case 'Ready':
        return 'bg-indigo-100 text-indigo-800 border border-indigo-300'
      case 'Packing':
        return 'bg-orange-100 text-orange-800 border border-orange-300'
      case 'Cancelled':
        return 'bg-gray-100 text-gray-700 border border-gray-300'
      case 'Failed':
        return 'bg-yellow-100 text-yellow-800 border border-yellow-300'
      default:
        return 'bg-rose-100 text-rose-800 border border-rose-300'
    }
  }

  function getNextStatus(currentStatus) {
    const cycle = ['Pending', 'Packing', 'Ready', 'Delivered']
    const index = cycle.indexOf(currentStatus)
    return cycle[(index + 1) % cycle.length]
  }

  async function handleCreateOrder(event) {
    event.preventDefault()

    const { orderNumber, customerName, wilaya, status, employeePrepared, createdAt } = orderForm

    if (!orderNumber || !customerName || !wilaya || !employeePrepared) {
      setError('Please complete the order number, customer, wilaya, and prepared-by fields.')
      return
    }

    setLoading(true)
    setError('')

    try {
      const response = await fetch(`${API_URL}/api/logistics/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNumber: orderNumber.trim(),
          customerName: customerName.trim(),
          wilaya: wilaya.trim(),
          status: status || 'Pending',
          employeePrepared: employeePrepared.trim(),
          createdAt: createdAt || new Date().toISOString().slice(0, 16),
        }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to create order')

      setOrders((current) => [data.order, ...current])
      setOrderForm({
        orderNumber: '',
        customerName: '',
        wilaya: '',
        status: 'Pending',
        employeePrepared: employees[0]?.employee_id || '',
        createdAt: new Date().toISOString().slice(0, 16),
      })
      setActiveView('logistics')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleOrderStatusChange(orderId, nextStatus, driverId = null) {
    try {
      const payload = { status: nextStatus }
      if (driverId !== null && driverId !== undefined) {
        payload.driverId = driverId
      }

      const response = await fetch(`${API_URL}/api/logistics/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update order status')

      setOrders((current) => current.map((order) => (
        order.id === orderId ? { ...order, ...data.order } : order
      )))
      return true
    } catch (err) {
      setError(err.message)
      return false
    }
  }

  async function handleOrderEmployeeChange(orderId, nextEmployeeId) {
    try {
      const response = await fetch(`${API_URL}/api/logistics/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeePrepared: nextEmployeeId }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update employee')

      setOrders((current) => current.map((order) => (
        order.id === orderId ? data.order : order
      )))
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleTransferStatusChange(transferReference, nextStatus) {
    try {
      const response = await fetch(`${API_URL}/api/logistics/transfers/${encodeURIComponent(transferReference)}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update transfer status')

      setTransfers((current) => current.map((transfer) => (
        transfer.reference === transferReference ? { ...transfer, status: data.transfer.status } : transfer
      )))
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleSaveOrderNote(orderId, notes) {
    const response = await fetch(`${API_URL}/api/logistics/orders/${orderId}/notes`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to save order note')

    setOrders((current) => current.map((order) => (
      order.id === orderId ? { ...order, notes: data.order.notes } : order
    )))
    return true
  }

  async function handleSaveTransferNote(transferReference, notes) {
    const response = await fetch(`${API_URL}/api/logistics/transfers/${encodeURIComponent(transferReference)}/notes`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to save transfer note')

    setTransfers((current) => current.map((transfer) => (
      transfer.reference === transferReference ? { ...transfer, notes: data.transfer.notes } : transfer
    )))
    return true
  }

  async function handleFetchTransferDetails(transfer) {
    const identifier = transfer.reference || transfer.id
    const response = await fetch(`${API_URL}/api/logistics/transfers/${encodeURIComponent(identifier)}/details`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to fetch transfer details')
    return data.details || []
  }

  async function handleSaveTransferPhysicalQuantities(transfer, physicalQuantities, controlQuantities, employeePrepared, controllerEmployeeId) {
    const identifier = transfer.reference || transfer.id
    const response = await fetch(`${API_URL}/api/logistics/transfers/${encodeURIComponent(identifier)}/physical-counts`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ physicalQuantities, controlQuantities, employeePrepared, controllerEmployeeId }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to save transfer physical quantities')
    return data
  }

  async function handleDeleteOrder(orderId) {
    const shouldDelete = window.confirm('Delete this logistics order?')
    if (!shouldDelete) return

    try {
      const response = await fetch(`${API_URL}/api/logistics/orders/${orderId}`, {
        method: 'DELETE',
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to delete order')

      setOrders((current) => current.filter((order) => order.id !== orderId))
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleCreateDriver(event) {
    event.preventDefault()

    const { name, phone, region, vehicle, notes } = driverForm
    if (!name || !phone || !region || !vehicle) {
      setError('Name, phone, region, and vehicle are required for a driver.')
      return
    }

    try {
      const response = await fetch(`${API_URL}/api/drivers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          region: region.trim(),
          vehicle: vehicle.trim(),
          notes: notes.trim(),
        }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to create driver')

      setDrivers((current) => [data.driver, ...current])
      setDriverForm({ name: '', phone: '', region: '', vehicle: '', notes: '' })
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleDeleteDriver(driverId) {
    const shouldDelete = window.confirm('Delete this driver?')
    if (!shouldDelete) return

    try {
      const response = await fetch(`${API_URL}/api/drivers/${driverId}`, {
        method: 'DELETE',
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to delete driver')

      setDrivers((current) => current.filter((driver) => driver.id !== driverId))
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleAddDeliverySlot(event) {
    event.preventDefault()

    if (!scheduleForm.wilaya || !scheduleForm.day) {
      setError('Please select a wilaya and day for the delivery route.')
      return
    }

    setError('')
    try {
      const response = await fetch(`${API_URL}/api/delivery-schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wilaya: scheduleForm.wilaya.trim(),
          day: scheduleForm.day,
          driverId: scheduleForm.driverId || '',
          warehouse: String(selectedWarehouse || currentUser?.workingWarehouse || '').trim(),
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to save delivery route')

      setDeliverySchedule((current) => [...current, data.route])
      setScheduleForm({ wilaya: '', day: 'Monday', driverId: '' })
    } catch (scheduleError) {
      setError(scheduleError.message || 'Unable to save delivery route')
    }
  }

  async function handleDeleteDeliverySlot(id) {
    setError('')
    try {
      const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim()
      const response = await fetch(`${API_URL}/api/delivery-schedule/${id}?warehouse=${encodeURIComponent(warehouse)}`, { method: 'DELETE' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to delete delivery route')
      setDeliverySchedule((current) => current.filter((route) => route.id !== id))
    } catch (scheduleError) {
      setError(scheduleError.message || 'Unable to delete delivery route')
    }
  }

  async function handleOrderDriverChange(orderId, nextDriverId) {
    try {
      const response = await fetch(`${API_URL}/api/logistics/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driverId: nextDriverId || null }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update driver assignment')

      setOrders((current) => current.map((order) => (
        order.id === orderId ? data.order : order
      )))
    } catch (err) {
      setError(err.message)
    }
  }

  function handlePrintLabel(qrElement = qrRef.current) {
    if (!selectedItem) {
      setError('Select an item before printing its QR label.')
      return
    }

    const printWindow = window.open('', '_blank', 'width=700,height=900')
    if (!printWindow) {
      setError('Your browser blocked the print window. Please allow pop-ups and try again.')
      return
    }

    const qrMarkup = qrElement ? new XMLSerializer().serializeToString(qrElement) : ''

    if (!qrMarkup) {
      setError('The QR code is not ready to print yet. Please try again.')
      printWindow.close()
      return
    }

    const printedTitle = escapeHtml(selectedItem.name || 'Inventory item')
    const printedSku = escapeHtml(displaySku(selectedItem))
    const printedWarehouse = escapeHtml(selectedItem.warehouse_name || '')

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Print QR Label</title>
          <style>
            * { box-sizing: border-box; }
            body {
              margin: 0;
              min-height: 100vh;
              display: grid;
              place-items: center;
              background: #f8fafc;
              font-family: Arial, sans-serif;
            }
            .label-card {
              width: 300px;
              background: white;
              border: 2px solid #e2e8f0;
              border-radius: 18px;
              padding: 20px 18px 16px;
              box-shadow: 0 18px 36px rgba(15, 23, 42, 0.08);
              text-align: center;
            }
            .label-card svg {
              width: 220px;
              height: 220px;
              display: block;
              margin: 0 auto 12px;
            }
            .label-card h2 {
              margin: 8px 0 4px;
              font-size: 18px;
              color: #0f172a;
            }
            .label-card p {
              margin: 0;
              color: #475569;
              font-size: 13px;
              letter-spacing: 0.08em;
              text-transform: uppercase;
            }
            @media print {
              body { background: white; }
              .label-card { box-shadow: none; border: none; }
            }
          </style>
        </head>
        <body>
          <div class="label-card">
            ${qrMarkup}
            <h2>${printedTitle}</h2>
            <p>SKU: ${printedSku}</p>
            ${printedWarehouse ? `<p>${printedWarehouse}</p>` : ''}
          </div>
          <script>
            window.onload = function () {
              window.print();
              setTimeout(function () { window.close(); }, 800);
            };
          </script>
        </body>
      </html>
    `)
    printWindow.document.close()
  }

  function buildTicketQrUrl(payload) {
    return `https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(JSON.stringify(payload))}`
  }

  function buildOrderQrUrl(order) {
    return buildTicketQrUrl({
      type: 'order',
      id: order?.id,
      orderNumber: order?.orderNumber || '',
      customerName: order?.customerName || '',
      wilaya: order?.wilaya || '',
      createdAt: order?.createdAt || '',
    })
  }

  function buildTransferQrUrl(transfer) {
    return buildTicketQrUrl({
      type: 'transfer',
      id: transfer?.id,
      reference: transfer?.reference || transfer?.orderNumber || '',
      customerName: transfer?.customerName || '',
      wilaya: transfer?.wilaya || transfer?.destinationWarehouse || '',
      createdAt: transfer?.createdAt || transfer?.transferDate || '',
    })
  }

  function calculateOrderColisCount(details = []) {
    return details.reduce((total, detail) => {
      const coefficient = Number(detail.Colisage ?? detail.colisage ?? detail.Coefficient ?? detail.coefficient)
      if (!Number.isFinite(coefficient) || coefficient <= 0) return total

      const rawPhysical = detail.physicalQuantity
      if (rawPhysical === '' || rawPhysical === null || rawPhysical === undefined) return total
      const physical = Number(rawPhysical)
      if (!Number.isFinite(physical) || physical <= 0) return total
      return total + (physical / coefficient)
    }, 0)
  }

  function openEticketPrintWindow({
    documentCode,
    customerName,
    wilaya,
    phone,
    qrImage,
    totalColis,
  }) {
    const printWindow = window.open('', '_blank', 'width=700,height=900')
    if (!printWindow) {
      setError('Your browser blocked the print window. Please allow pop-ups and try again.')
      return
    }

    const safeCustomer = escapeHtml(customerName || 'Customer')
    const safeWilaya = escapeHtml(wilaya || '—')
    const safeOrderNumber = escapeHtml(documentCode || '—')
    const safePhone = escapeHtml(String(phone || '').trim() || '—')
    const safeLogo = '/ima.png'

    const ticketsMarkup = Array.from({ length: totalColis }, (_, index) => {
      const pageNumber = index + 1
      const colisLabel = escapeHtml(`${pageNumber}/${totalColis}`)
      return `
          <div class="ticket">
            <div class="media-row">
              <img class="logo" src="${safeLogo}" alt="IMA logo" />
              <img class="qr" src="${qrImage}" alt="Document QR code" />
            </div>

            <div class="center-block">
              <table class="order-code-table" cellpadding="0" cellspacing="0" bgcolor="#000000">
                <tr>
                  <td align="center" bgcolor="#000000" style="background-color:#000000;color:#ffffff;">
                    <h1 class="order-code">${safeOrderNumber}</h1>
                  </td>
                </tr>
              </table>
              <p class="wilaya">${safeWilaya}</p>
            </div>

            <div class="facts">
              <div class="fact">
                <span class="label">Client</span>
                <span class="value">${safeCustomer}</span>
              </div>
              <div class="fact dark">
                <span class="label">NB Colis</span>
                <span class="value">${colisLabel}</span>
              </div>
            </div>

            <div class="phone">
              <span>N. Tel</span>
              <strong>${safePhone}</strong>
            </div>
          </div>`
    }).join('')

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Ticket ${safeOrderNumber}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@600;700;800&family=IBM+Plex+Mono:wght@600&display=swap');
            * { box-sizing: border-box; }
            @page { size: 100mm 100mm; margin: 0; }
            body {
              margin: 0;
              background: #ffffff;
              color: #000000;
              font-family: Manrope, Arial, sans-serif;
            }
            .ticket {
              width: 100mm;
              height: 100mm;
              padding: 3.5mm;
              background: #ffffff;
              border: none;
              overflow: hidden;
              box-shadow: none;
              color: #000000;
              page-break-after: always;
              break-after: page;
              display: flex;
              flex-direction: column;
            }
            .ticket:last-child {
              page-break-after: auto;
              break-after: auto;
            }
            .media-row {
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 4mm;
              flex-shrink: 0;
            }
            .media-row img {
              object-fit: contain;
              display: block;
              background: #ffffff;
              border: none;
              padding: 0;
            }
            .media-row .logo {
              width: 34mm;
              height: 34mm;
            }
            .media-row .qr {
              width: 24mm;
              height: 24mm;
            }
            .center-block {
              margin-top: 2mm;
              text-align: center;
              flex-shrink: 0;
            }
            .order-code-table {
              width: 100%;
              border-collapse: collapse;
              background: #000000 !important;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .order-code-table td {
              background: #000000 !important;
              color: #ffffff !important;
              padding: 1.8mm 2.5mm;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .order-code {
              margin: 0;
              font-family: 'IBM Plex Mono', monospace;
              font-size: 5.8mm;
              font-weight: 600;
              line-height: 1;
              letter-spacing: 0.01em;
              color: #ffffff !important;
              background: transparent;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .wilaya {
              margin: 1.6mm 0 0;
              font-size: 3.2mm;
              font-weight: 700;
              letter-spacing: 0.04em;
              text-transform: uppercase;
              color: #000000;
            }
            .facts {
              margin-top: 2.2mm;
              margin-bottom: 2mm;
              display: grid;
              grid-template-columns: 1.2fr 0.8fr;
              gap: 3mm;
              flex-shrink: 0;
              align-items: start;
            }
            .fact {
              position: relative;
              padding: 0.6mm 0 0.6mm 3.2mm;
              background: transparent;
              border: none;
              color: #000000;
            }
            .fact::before {
              content: '';
              position: absolute;
              left: 0;
              top: 0.8mm;
              bottom: 0.8mm;
              width: 0;
              border-left: 0.7mm solid #000000;
            }
            .fact.dark {
              background: transparent;
              color: #000000;
            }
            .fact .label {
              display: block;
              margin-bottom: 1.1mm;
              font-size: 2.6mm;
              font-weight: 800;
              letter-spacing: 0.12em;
              text-transform: uppercase;
              color: #000000;
            }
            .fact.dark .label { color: #000000; }
            .fact .value {
              display: block;
              font-size: 5mm;
              font-weight: 800;
              line-height: 1.15;
              overflow-wrap: anywhere;
              color: #000000;
            }
            .fact.dark .value {
              font-family: 'IBM Plex Mono', monospace;
              font-size: 7mm;
              color: #000000;
            }
            .phone {
              margin-top: 0;
              padding: 2.6mm 2.8mm;
              border: 0.35mm dashed #000000;
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 2mm;
              color: #000000;
              flex-shrink: 0;
            }
            .phone span {
              font-size: 2.6mm;
              font-weight: 800;
              letter-spacing: 0.1em;
              text-transform: uppercase;
              color: #000000;
            }
            .phone strong {
              flex: 1;
              min-height: 3.5mm;
              font-size: 3.6mm;
              font-weight: 800;
              text-align: right;
              overflow-wrap: anywhere;
              color: #000000;
            }
            @media print {
              body { background: #fff; }
              .ticket {
                margin: 0;
                box-shadow: none;
                page-break-after: always;
                break-after: page;
              }
              .ticket:last-child {
                page-break-after: auto;
                break-after: auto;
              }
            }
          </style>
        </head>
        <body>
          ${ticketsMarkup}
          <script>
            window.onload = function () {
              window.print();
              setTimeout(function () { window.close(); }, 800);
            };
          </script>
        </body>
      </html>
    `)
    printWindow.document.close()
  }

  async function handlePrintOrderTicket(order) {
    if (!order) return

    let colisCount = 0
    try {
      const details = await handleFetchOrderDetails(order)
      colisCount = calculateOrderColisCount(details)
    } catch (err) {
      setError(err.message || 'Unable to prepare order ticket')
            return
          }

    const totalColis = Math.ceil(Number(colisCount) || 0)
    if (totalColis <= 0) {
      setError('Enter and save prepared quantities before printing tickets.')
      return
    }

    openEticketPrintWindow({
      documentCode: order.orderNumber || '—',
      customerName: order.customerName || 'Customer',
      wilaya: order.wilaya || '—',
      phone: order.customerPhone || order.customer_phone || '',
      qrImage: buildOrderQrUrl(order),
      totalColis,
    })
  }

  async function handlePrintTransferTicket(transfer) {
    if (!transfer) return

    let colisCount = 0
    try {
      const details = await handleFetchTransferDetails(transfer)
      colisCount = calculateOrderColisCount(details)
    } catch (err) {
      setError(err.message || 'Unable to prepare transfer ticket')
      return
    }

    const totalColis = Math.ceil(Number(colisCount) || 0)
    if (totalColis <= 0) {
      setError('Enter and save prepared quantities before printing tickets.')
      return
    }

    openEticketPrintWindow({
      documentCode: transfer.reference || transfer.orderNumber || '—',
      customerName: transfer.customerName || 'Transfer',
      wilaya: transfer.wilaya || transfer.destinationWarehouse || '—',
      phone: transfer.customerPhone || transfer.customer_phone || '',
      qrImage: buildTransferQrUrl(transfer),
      totalColis,
    })
  }

  useEffect(() => {
    if (activeView !== 'qr-scan') {
      setQrScanScannerReady(false)
      setQrScanFlashOn(false)
      return
    }

    const scanner = new Html5QrcodeScanner(
      'qr-scan-target',
      { fps: 10, qrbox: { width: 260, height: 260 }, rememberLastUsedCamera: true },
      false,
    )
    qrScanScannerRef.current = scanner

    scanner.render(
      async (decodedText) => {
        if (qrScanPopupOpenRef.current || qrLookupBusyRef.current || qrScanHoldRef.current) return
        const cleaned = String(decodedText || '').trim()
        if (!cleaned) {
          setError('No QR code content was detected.')
          return
        }

        const now = Date.now()
        if (qrLastScanRef.current.text === cleaned && now - qrLastScanRef.current.at < 2500) return

        qrLookupBusyRef.current = true
        qrLastScanRef.current = { text: cleaned, at: now }
        pauseQrScanner()

        try {
          const resolved = await lookupInventoryFromQr(cleaned, selectedWarehouseRef.current, warehousesRef.current)
          if (resolved?.order) {
            qrScanHoldRef.current = true
            const parsed = resolved.order
            setPendingOrderDetails({
              id: parsed.id,
              orderNumber: parsed.orderNumber || String(parsed.id || ''),
              customerName: parsed.customerName || 'Order',
              wilaya: parsed.wilaya || '',
              createdAt: parsed.createdAt || '',
              warehouseName: parsed.warehouseName || selectedWarehouseRef.current || '',
            })
            setSelectedItem(null)
            setError('')
            setResult(null)
            return
          }

          if (!resolved?.item) {
            setSelectedItem(null)
            setQrScanShowroomQty('')
            setQrScanDepotQty('')
            setError('This QR code does not match any item in the database.')
            return
          }

          applyQrScannedItem(resolved.item)
        } catch {
            setSelectedItem(null)
          setQrScanShowroomQty('')
          setQrScanDepotQty('')
            setError('This QR code does not match any item in the database.')
        } finally {
          qrLookupBusyRef.current = false
          if (!qrScanPopupOpenRef.current && !qrScanHoldRef.current) resumeQrScanner()
        }
      },
      (scanError) => {
        if (isIgnorableQrScanError(scanError)) return
        if (qrCameraErrorShownRef.current) return
        qrCameraErrorShownRef.current = true
        setError('Unable to access the camera on this page. Please allow camera access and retry.')
      },
    )

    setQrScanScannerReady(true)
    qrCameraErrorShownRef.current = false

    return () => {
      qrScanScannerRef.current = null
      scanner.clear().catch(() => {})
      setQrScanScannerReady(false)
      setQrScanFlashOn(false)
      qrCameraErrorShownRef.current = false
    }
  }, [activeView])

  async function toggleQrScanFlash() {
    const scanner = qrScanScannerRef.current
    if (!scanner) {
      setError('Start the camera before turning on the flashlight.')
      return
    }

    try {
      const capabilities = scanner.getRunningTrackCapabilities()
      if (!capabilities?.torch) {
        setError('This camera has no flashlight. Start the back camera and try again.')
        return
      }

      const next = !qrScanFlashOn
      await scanner.applyVideoConstraints({ advanced: [{ torch: next }] })
      setQrScanFlashOn(next)
      setError('')
    } catch {
      setQrScanFlashOn(false)
      setError('Start the camera, then turn on the flashlight.')
    }
  }

  async function searchItems(value = query, { silent = false, append = false } = {}) {
    const term = (value ?? query).trim()
    const warehouseForQuery = String(
      activeWarehouseFor(currentUser, selectedWarehouse),
    ).trim() || 'Main warehouse'

    if (append) {
      if (loadingMoreItemsRef.current || !itemsHasMoreRef.current) return
      setLoadingMoreItems(true)
      loadingMoreItemsRef.current = true
    } else if (!silent) {
      setLoading(true)
      setError('')
    }

    const requestId = ++inventorySearchRequestRef.current
    const offset = append ? itemsRef.current.length : 0
    const limit = append
      ? INVENTORY_PAGE_SIZE
      : Math.max(INVENTORY_PAGE_SIZE, silent ? itemsRef.current.length || INVENTORY_PAGE_SIZE : INVENTORY_PAGE_SIZE)

    try {
      const params = new URLSearchParams()
      if (term) params.set('q', term)
      if (warehouseForQuery) params.set('warehouse', warehouseForQuery)
      if (itemFilter === 'mismatched') params.set('mismatchOnly', 'true')
      if (countedTimesInput.trim() !== '') params.set('countedTimes', countedTimesInput.trim())
      else if (countStatus) params.set('countStatus', countStatus)
      params.set('limit', String(limit))
      params.set('offset', String(offset))

      const response = await fetch(`${API_URL}/api/items/search?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Search failed')
      if (requestId !== inventorySearchRequestRef.current) return

      const nextItems = data.items || []
      setItems((current) => {
        if (!append) return nextItems
        const seen = new Set(current.map((item) => item.id))
        return [...current, ...nextItems.filter((item) => !seen.has(item.id))]
      })
      setItemsHasMore(Boolean(data.hasMore))
      itemsHasMoreRef.current = Boolean(data.hasMore)
      if (!append && !silent) setSelectedItemIds(new Set())

      if (!term && !silent && !append) {
        setSelectedItem((current) => {
          const currentWarehouse = String(current?.warehouse_name || '').trim()
          if (currentWarehouse && currentWarehouse === warehouseForQuery) return current
          return null
        })
      }
    } catch (err) {
      if (!silent && !append) setError(err.message)
    } finally {
      if (append) {
        setLoadingMoreItems(false)
        loadingMoreItemsRef.current = false
      } else if (!silent) {
        setLoading(false)
      }
    }
  }

  function startInventoryColumnResize(columnKey, event) {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = inventoryColumnWidthsRef.current[columnKey] || DEFAULT_INVENTORY_COLUMN_WIDTHS[columnKey] || 80
    let latestWidth = startWidth
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    function onMove(moveEvent) {
      latestWidth = Math.min(800, Math.max(48, Math.round(startWidth + (moveEvent.clientX - startX))))
      setInventoryColumnWidths((current) => {
        const next = { ...current, [columnKey]: latestWidth }
        inventoryColumnWidthsRef.current = next
        return next
      })
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      const next = { ...inventoryColumnWidthsRef.current, [columnKey]: latestWidth }
      inventoryColumnWidthsRef.current = next
      localStorage.setItem(INVENTORY_COLUMN_WIDTHS_KEY, JSON.stringify(next))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function handleInventoryScroll(event) {
    const target = event.currentTarget
    if (!target || loadingMoreItemsRef.current || !itemsHasMoreRef.current) return
    const remaining = target.scrollHeight - target.scrollTop - target.clientHeight
    if (remaining < 180) {
      searchItems(query, { append: true, silent: true })
    }
  }

  function selectedLoadedItems() {
    if (!selectedItemIds.size) return []
    return items.filter((item) => selectedItemIds.has(item.id))
  }

  function toggleItemSelection(itemId) {
    setSelectedItemIds((current) => {
      const next = new Set(current)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  function toggleSelectAllLoaded() {
    const loadedIds = items.map((item) => item.id)
    const allSelected = loadedIds.length > 0 && loadedIds.every((id) => selectedItemIds.has(id))
    setSelectedItemIds((current) => {
      const next = new Set(current)
      if (allSelected) loadedIds.forEach((id) => next.delete(id))
      else loadedIds.forEach((id) => next.add(id))
      return next
    })
  }

  async function handleExportInventoryItems() {
    const warehouse = String(
      activeWarehouseFor(currentUser, selectedWarehouse),
    ).trim()

    if (!warehouse) {
      setError('Select a warehouse before exporting items.')
      return
    }

    const mismatchOnly = itemFilter === 'mismatched'
    const pickedItems = selectedLoadedItems()
    const exportLabel = pickedItems.length ? 'selected' : (mismatchOnly ? 'not matching' : 'all')
    setExportingItems(true)
    setError('')

    try {
      let exportItems = pickedItems
      if (!exportItems.length) {
        const params = new URLSearchParams({
          warehouse,
          mismatchOnly: mismatchOnly ? 'true' : 'false',
        })
        if (countedTimesInput.trim() !== '') params.set('countedTimes', countedTimesInput.trim())
        else if (countStatus) params.set('countStatus', countStatus)
        const response = await fetch(`${API_URL}/api/items/mismatched?${params.toString()}`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || `Unable to export ${exportLabel} items`)
        exportItems = data.items || []
      }
      if (!exportItems.length) {
        toast.success(
          mismatchOnly
            ? 'There are no not matching items for this warehouse.'
            : 'There are no items for this warehouse.',
        )
        return
      }

      const rows = exportItems.map((item) => {
        const showroom = Number(item.last_showroom_qty ?? 0)
        const depot = Number(item.last_depot_qty ?? 0)
        const counted = Number(item.last_counted_qty ?? 0)
        const resolvedDepot = showroom === 0 && depot === 0 && counted !== 0 ? counted : depot
        const total = showroom + resolvedDepot
        const systemQty = Number(item.system_qty ?? 0)
        return [
          item.code || '',
          displaySku(item),
          item.name || '',
          inventoryColisageLabel(item, systemQty),
          systemQty,
          showroom,
          resolvedDepot,
          total,
          total - systemQty,
          Number(item.counted_times ?? 0),
          item.last_counted_employee || '',
          item.warehouse_name || warehouse,
        ]
      })

      const safeWarehouse = warehouse.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()
      const dateStamp = new Date().toISOString().slice(0, 10)
      const filePrefix = pickedItems.length ? 'selected-items' : (mismatchOnly ? 'not-matching' : 'all-items')
      const sheetName = pickedItems.length ? 'Selected items' : (mismatchOnly ? 'Not matching' : 'All items')
      downloadExcelWorkbook(
        `${filePrefix}-${safeWarehouse || 'warehouse'}-${dateStamp}.xls`,
        sheetName,
        ['Code', 'SKU', 'Item', 'Colisage', 'System', 'Showroom', 'Depot', 'Total', 'Diff', 'Counted', 'Employee', 'Warehouse'],
        rows,
      )
      const exportedKind = pickedItems.length ? 'selected ' : (mismatchOnly ? 'not matching ' : '')
      toast.success(
        `Exported ${exportItems.length} ${exportedKind}item${exportItems.length === 1 ? '' : 's'}.`,
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setExportingItems(false)
    }
  }

  async function handleImportSystemQuantities(event) {
    const file = event.target.files?.[0]
    if (!file) return

    const warehouse = String(
      activeWarehouseFor(currentUser, selectedWarehouse),
    ).trim()
    if (!warehouse) {
      setError('Select a warehouse before importing system quantities.')
      event.target.value = ''
      return
    }

    setImportingSystemQuantities(true)
    setError('')
    try {
      const sheetRows = await readSheet(file)
      const entries = parseSystemQuantityImportSheet(sheetRows)
      const response = await fetch(`${API_URL}/api/inventory/import-system-quantities`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouse, items: entries }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to import system quantities.')

      await searchItems(query)
      await loadWarehouseInventorySummary(warehouse)
      const unmatched = Array.isArray(data.unmatched) ? data.unmatched : []
      if (unmatched.length) {
        const examples = unmatched.slice(0, 5).map((item) => item.code).join(', ')
        toast.error(
          `Imported ${data.updated} item row${data.updated === 1 ? '' : 's'}; ${unmatched.length} code${unmatched.length === 1 ? '' : 's'} were not found in ${warehouse}${examples ? `: ${examples}` : ''}${unmatched.length > 5 ? ', ...' : ''}.`,
        )
      } else {
        toast.success(`Imported system quantities for ${data.updated} item${data.updated === 1 ? '' : 's'} in ${warehouse}.`)
      }
    } catch (err) {
      setError(err.message || 'Unable to import system quantities.')
    } finally {
      setImportingSystemQuantities(false)
      event.target.value = ''
    }
  }

  async function handlePrintWarehouseQrLabels() {
    const warehouse = String(
      activeWarehouseFor(currentUser, selectedWarehouse),
    ).trim()

    if (!warehouse) {
      setError('Select a warehouse before printing QR codes.')
      return
    }

    const mismatchOnly = itemFilter === 'mismatched'
    const pickedItems = selectedLoadedItems()
    setPrintingWarehouseQrs(true)
    setError('')

    try {
      let labelItems = pickedItems
      if (!labelItems.length) {
        const params = new URLSearchParams({ warehouse })
        if (mismatchOnly) params.set('mismatchOnly', 'true')
        if (countedTimesInput.trim() !== '') params.set('countedTimes', countedTimesInput.trim())
        else if (countStatus) params.set('countStatus', countStatus)
        const response = await fetch(`${API_URL}/api/items/labels?${params.toString()}`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load warehouse items for printing')
        labelItems = data.items || []
      }
      if (!labelItems.length) {
        toast.success(
          mismatchOnly
            ? 'There are no not matching items to print for this warehouse.'
            : 'There are no items to print for this warehouse.',
        )
        return
      }

      const printScope = pickedItems.length
        ? 'selected'
        : (mismatchOnly ? 'not matching' : 'warehouse')
      const confirmed = window.confirm(
        `Print ${labelItems.length} ${printScope} QR ticket${labelItems.length === 1 ? '' : 's'} (58 mm × 45 mm) for ${warehouse}?`,
      )
      if (!confirmed) return

      const printWindow = window.open('', '_blank', 'width=900,height=700')
      if (!printWindow) {
        throw new Error('Your browser blocked the print window. Please allow pop-ups and try again.')
      }

      const tickets = labelItems.map((item) => {
        const payload = buildItemQrPayload(item)
        const qrImage = `https://api.qrserver.com/v1/create-qr-code/?size=1000x1000&data=${encodeURIComponent(payload)}`
        return `
          <section class="ticket">
            <img class="qr" src="${qrImage}" alt="${escapeHtml(displaySku(item))}" />
            <h1>${escapeHtml(item.name || 'Inventory item')}</h1>
            <p>SKU: ${escapeHtml(displaySku(item))}</p>
            <p>${escapeHtml(item.warehouse_name || warehouse)}</p>
          </section>
        `
      }).join('')

      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>Warehouse QR tickets - ${escapeHtml(warehouse)}</title>
            <style>
              * { box-sizing: border-box; }
              html, body {
                margin: 0;
                padding: 0;
                background: #ffffff;
                font-family: Arial, sans-serif;
                color: #0f172a;
              }
              @page {
                size: 58mm 45mm;
                margin: 0;
              }
              .ticket {
                width: 58mm;
                height: 45mm;
                padding: 1mm 2mm;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                text-align: center;
                break-after: page;
                break-inside: avoid;
                overflow: hidden;
              }
              .ticket:last-child {
                break-after: auto;
              }
              .qr {
                width: 27mm;
                height: 27mm;
                object-fit: contain;
              }
              h1 {
                margin: 0.8mm 0 0.3mm;
                font-size: 7.5pt;
                line-height: 1.1;
                max-width: 54mm;
                overflow-wrap: anywhere;
              }
              p {
                margin: 0.2mm 0 0;
                font-size: 5.5pt;
                font-weight: 700;
                letter-spacing: 0.04em;
                text-transform: uppercase;
                color: #334155;
              }
            </style>
          </head>
          <body>
            ${tickets}
            <script>
              function printWhenReady() {
                var images = Array.prototype.slice.call(document.images);
                if (!images.length) {
                  window.print();
                  return;
                }
                var remaining = images.length;
                function done() {
                  if (remaining <= 0) window.print();
                }
                images.forEach(function (img) {
                  if (img.complete) {
                    remaining -= 1;
                    done();
                    return;
                  }
                  img.onload = img.onerror = function () {
                    remaining -= 1;
                    done();
                  };
                });
              }
              window.onload = printWhenReady;
            </script>
          </body>
        </html>
      `)
      printWindow.document.close()
      toast.success(`Prepared ${labelItems.length} QR ticket${labelItems.length === 1 ? '' : 's'} for printing.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setPrintingWarehouseQrs(false)
    }
  }

  async function loadWarehouseInventorySummary(warehouseName = selectedWarehouse) {
    const warehouse = String(
      activeWarehouseFor(currentUser, warehouseName),
    ).trim()

    if (!warehouse) {
      setInventorySummary({
        totalItems: 0,
        mismatchedItems: 0,
        countedItems: 0,
        mismatchedPercent: 0,
        countedPercent: 0,
      })
      return
    }

    try {
      const params = new URLSearchParams({ warehouse })
      const response = await fetch(`${API_URL}/api/items/summary?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load inventory summary')
      setInventorySummary({
        totalItems: Number(data.totalItems || 0),
        mismatchedItems: Number(data.mismatchedItems || 0),
        countedItems: Number(data.countedItems || 0),
        mismatchedPercent: Number(data.mismatchedPercent || 0),
        countedPercent: Number(data.countedPercent || 0),
      })
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    if (activeView !== 'inventory' || !selectedWarehouse) return
    searchItems('')
    loadWarehouseInventorySummary(selectedWarehouse)
  }, [activeView, selectedWarehouse, itemFilter, countStatus, countedTimesInput])

  async function loadRecountListSetting(warehouseName = selectedWarehouse) {
    const warehouse = String(warehouseName || '').trim()
    if (!warehouse) {
      setRecountListEnabled(false)
      return false
    }

    const response = await fetch(`${API_URL}/api/inventory/recount-list?warehouse=${encodeURIComponent(warehouse)}`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to load the recount list setting')
    setRecountListEnabled(Boolean(data.enabled))
    return Boolean(data.enabled)
  }

  function recountItemDiff(item) {
    return Number(item?.difference_quantity ?? (Number(item?.last_counted_qty ?? 0) - Number(item?.system_qty ?? item?.current_quantity ?? 0)))
  }

  function sortRecountItems(items, sortKey = 'diff') {
    return [...items].sort((left, right) => {
      if (sortKey === 'name') {
        return String(left.name || '').localeCompare(String(right.name || ''))
      }
      return Math.abs(recountItemDiff(right)) - Math.abs(recountItemDiff(left))
        || String(left.name || '').localeCompare(String(right.name || ''))
    })
  }

  function changeRecountSort(sortKey) {
    recountSortRef.current = sortKey
    setRecountSort(sortKey)
    setRecountItems((current) => sortRecountItems(current, sortKey))
  }

  async function loadRecountItems(warehouseName = selectedWarehouse) {
    const warehouse = String(activeWarehouseFor(currentUser, warehouseName) || '').trim()
    if (!warehouse) {
      setRecountItems([])
      return
    }

    if (recountListScrollRef.current) {
      recountListScrollTopRef.current = recountListScrollRef.current.scrollTop
    }
    if (!recountItems.length) setRecountItemsLoading(true)
    try {
      const response = await fetch(`${API_URL}/api/inventory/recount-items?warehouse=${encodeURIComponent(warehouse)}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load not matching items')
      setRecountListEnabled(Boolean(data.enabled))
      setRecountItems(sortRecountItems(data.items || [], recountSortRef.current))
      if (!data.enabled) setRecountListOpen(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setRecountItemsLoading(false)
    }
  }

  async function toggleRecountList() {
    const warehouse = String(selectedWarehouse || '').trim()
    if (!warehouse || !isAdmin) return

    const nextEnabled = !recountListEnabled
    try {
      const response = await fetch(`${API_URL}/api/inventory/recount-list`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${currentUser?.sessionToken || ''}`,
        },
        body: JSON.stringify({ warehouse, enabled: nextEnabled }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update the recount list')
      setRecountListEnabled(Boolean(data.enabled))
    } catch (err) {
      setError(err.message)
    }
  }

  async function markItemRecounted(item, recounted) {
    const warehouse = String(item?.warehouse_name || activeWarehouseFor(currentUser, selectedWarehouse) || '').trim()
    if (!item?.id || !warehouse) return

    const response = await fetch(`${API_URL}/api/inventory/recount-mark`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: item.id, warehouse, recounted }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to update the recount mark')

    setRecountItems((current) => current.map((entry) => (
      entry.id === item.id ? { ...entry, recounted } : entry
    )))
    setItems((current) => current.map((entry) => (
      entry.id === item.id ? { ...entry, recounted } : entry
    )))
  }

  useLayoutEffect(() => {
    const node = recountListScrollRef.current
    if (!node || !recountListOpen) return
    recountListScrollLockRef.current = true
    node.scrollTop = recountListScrollTopRef.current
    requestAnimationFrame(() => {
      recountListScrollLockRef.current = false
    })
  }, [recountItems, recountItemsLoading, recountListOpen, qrScanPopupOpen])

  async function openRecountItem(item) {
    if (recountListScrollRef.current) {
      recountListScrollTopRef.current = recountListScrollRef.current.scrollTop
    }
    try {
      const response = await fetch(`${API_URL}/api/items/${item.id}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to open this item')
      applyQrScannedItem(data)
    } catch (err) {
      setError(err.message)
    }
  }

  async function loadCountListSetting(warehouseName = selectedWarehouse) {
    const warehouse = String(warehouseName || '').trim()
    if (!warehouse) {
      setCountListCountedEnabled(false)
      setCountListUncountedEnabled(false)
      setCountListEmployeeUncountedEnabled(false)
      return
    }

    const response = await fetch(`${API_URL}/api/inventory/count-list?warehouse=${encodeURIComponent(warehouse)}`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to load the count list setting')
    setCountListCountedEnabled(Boolean(data.countedEnabled))
    setCountListUncountedEnabled(Boolean(data.uncountedEnabled))
    setCountListEmployeeUncountedEnabled(Boolean(data.employeeUncountedEnabled))
  }

  async function loadCountListItems(mode = countListOpen, times = countListTimes) {
    const warehouse = String(activeWarehouseFor(currentUser, selectedWarehouse) || '').trim()
    if (!warehouse || !mode) {
      setCountListItems([])
      return
    }
    if (mode === 'employeeUncounted' && !authenticatedEmployeeId) {
      setCountListItems([])
      setError('Your employee account is required to load this list')
      return
    }

    setCountListLoading(true)
    try {
      const params = new URLSearchParams({ warehouse })
      if (mode === 'counted' && String(times).trim() !== '') params.set('countedTimes', String(times).trim())
      else params.set('countStatus', mode)
      if (mode === 'employeeUncounted') params.set('employeeId', authenticatedEmployeeId)
      const response = await fetch(`${API_URL}/api/inventory/count-items?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load count list items')
      setCountListCountedEnabled(Boolean(data.countedEnabled))
      setCountListUncountedEnabled(Boolean(data.uncountedEnabled))
      setCountListEmployeeUncountedEnabled(Boolean(data.employeeUncountedEnabled))
      let nextItems = data.items || []
      if ((mode === 'uncounted' || mode === 'employeeUncounted') && nextItems.some((item) => item.system_qty == null && item.current_quantity == null)) {
        const searchParams = new URLSearchParams({
          warehouse,
          limit: '20000',
        })
        if (mode === 'uncounted') searchParams.set('countStatus', 'uncounted')
        const searchResponse = await fetch(`${API_URL}/api/items/search?${searchParams.toString()}`)
        const searchData = await searchResponse.json()
        if (searchResponse.ok) {
          const quantityById = new Map((searchData.items || []).map((item) => [item.id, item.system_qty ?? item.current_quantity]))
          nextItems = nextItems.map((item) => ({
            ...item,
            system_qty: quantityById.has(item.id) ? quantityById.get(item.id) : item.system_qty,
          }))
        }
      }
      if (mode === 'uncounted' || mode === 'employeeUncounted') {
        nextItems = nextItems.filter((item) => Number(item.system_qty ?? item.current_quantity ?? 0) > 0)
      }
      setCountListItems(nextItems)
    } catch (err) {
      setError(err.message)
    } finally {
      setCountListLoading(false)
    }
  }

  async function toggleCountList(kind) {
    const warehouse = String(selectedWarehouse || '').trim()
    if (!warehouse || !isAdmin) return

    const nextCounted = kind === 'counted' ? !countListCountedEnabled : countListCountedEnabled
    const nextUncounted = kind === 'uncounted' ? !countListUncountedEnabled : countListUncountedEnabled
    const nextEmployeeUncounted = kind === 'employeeUncounted' ? !countListEmployeeUncountedEnabled : countListEmployeeUncountedEnabled
    try {
      const response = await fetch(`${API_URL}/api/inventory/count-list`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${currentUser?.sessionToken || ''}`,
        },
        body: JSON.stringify({
          warehouse,
          countedEnabled: nextCounted,
          uncountedEnabled: nextUncounted,
          employeeUncountedEnabled: nextEmployeeUncounted,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update the count lists')
      setCountListCountedEnabled(Boolean(data.countedEnabled))
      setCountListUncountedEnabled(Boolean(data.uncountedEnabled))
      setCountListEmployeeUncountedEnabled(Boolean(data.employeeUncountedEnabled))
    } catch (err) {
      setError(err.message)
    }
  }

  useEffect(() => {
    if ((activeView !== 'inventory' && activeView !== 'qr-scan') || !selectedWarehouse) return
    const warehouse = activeWarehouseFor(currentUser, selectedWarehouse)
    loadRecountListSetting(warehouse).catch((err) => setError(err.message))
    loadCountListSetting(warehouse).catch((err) => setError(err.message))
  }, [activeView, selectedWarehouse, currentUser])

  async function loadUsers() {
    try {
      const response = await fetch(`${API_URL}/api/users`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load users')
      setUsers(data.users || [])
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleLogin(event) {
    event.preventDefault()
    setError('')

    try {
      const response = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: authForm.username.trim(),
          password: authForm.password.trim(),
        }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Login failed')

      const nextUser = data.user
      setCurrentUser(nextUser)
      setAllowedPages(nextUser.allowedPages || [])
      const assigned = assignedWarehousesFor(nextUser)
      if (assigned.length) {
        if (isAdminUser(nextUser)) {
          setSelectedWarehouse((current) => String(current || '').trim() || assigned[0])
        } else {
          setSelectedWarehouse(assigned[0])
        }
      }
      setIsAuthenticated(true)
      setActiveView(nextUser.role === 'admin' ? 'inventory' : nextUser.allowedPages?.[0] || 'inventory')
      await loadUsers()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleCreateUser(payload) {
    try {
      const response = await fetch(`${API_URL}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to create user')
      await loadUsers()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleUpdateUser(userId, payload) {
    try {
      const response = await fetch(`${API_URL}/api/users/${userId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update user')

      if (currentUser && currentUser.id === userId) {
        setCurrentUser({ ...data.user, sessionToken: currentUser.sessionToken })
        setAllowedPages(data.user.allowedPages || [])
        const assigned = assignedWarehousesFor(data.user)
        if (assigned.length) {
          if (isAdminUser(data.user)) {
            setSelectedWarehouse((current) => String(current || '').trim() || assigned[0])
          } else {
            setSelectedWarehouse((current) => (warehouseAllowedFor(data.user, current) ? current : assigned[0]))
          }
        }
      }

      await loadUsers()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleDeleteUser(userId) {
    try {
      const response = await fetch(`${API_URL}/api/users/${userId}`, {
        method: 'DELETE',
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to delete user')
      await loadUsers()
    } catch (err) {
      setError(err.message)
    }
  }

  useEffect(() => {
    async function fetchWarehouses() {
      try {
        const response = await fetch(`${API_URL}/api/warehouses`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load warehouses')

        const list = (data.warehouses || [])
          .map((value) => String(value).trim())
          .filter((value) => value && value.toLowerCase() !== 'main warehouse')
        setWarehouses(list)
      } catch (err) {
        setWarehouses([])
        setError(err.message)
      }
    }

    fetchWarehouses()
  }, [])

  useEffect(() => {
    if (!isAuthenticated || !currentUser) return

    const assignedList = assignedWarehousesFor(currentUser)
    const assigned = assignedList[0] || ''
    if (!isAdminUser(currentUser) && assignedList.length) {
      setSelectedWarehouse((current) => {
        const currentValue = String(current || '').trim().toLowerCase()
        return assignedList.find((warehouse) => warehouse.toLowerCase() === currentValue) || assigned
      })
      return
    }

    setSelectedWarehouse((current) => {
      const currentValue = String(current || '').trim()
      if (currentValue && currentValue.toLowerCase() !== 'main warehouse' && (!warehouses.length || warehouses.includes(currentValue))) {
        return currentValue
      }
      if (assigned && assigned.toLowerCase() !== 'main warehouse') return assigned
      return warehouses[0] || currentValue || ''
    })
  }, [isAuthenticated, currentUser, warehouses])

  useEffect(() => {
    if (!isAuthenticated) return
    loadUsers()
  }, [isAuthenticated])

  useEffect(() => {
    if (!isAuthenticated || !currentUser?.id || !users.length) return
    const fresh = users.find((user) => Number(user.id) === Number(currentUser.id))
    if (!fresh) return

    const sameWarehouses = JSON.stringify(assignedWarehousesFor(fresh)) === JSON.stringify(assignedWarehousesFor(currentUser))
    const samePages = JSON.stringify(fresh.allowedPages || []) === JSON.stringify(currentUser.allowedPages || [])
    if (
      sameWarehouses
      && samePages
      && fresh.role === currentUser.role
      && fresh.username === currentUser.username
      && (fresh.fullName || fresh.username) === (currentUser.fullName || currentUser.username)
    ) {
      return
    }

    setCurrentUser((previous) => ({ ...previous, ...fresh, sessionToken: previous.sessionToken }))
    setAllowedPages(fresh.allowedPages || [])
  }, [isAuthenticated, users, currentUser])

  useEffect(() => {
    async function fetchEmployees() {
      try {
        const response = await fetch(`${API_URL}/api/employees`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load employees')

        const list = data.employees || []
        setEmployees(list)
        setOrderForm((current) => ({
          ...current,
          employeePrepared: current.employeePrepared || list[0]?.employee_id || '',
        }))
      } catch (err) {
        setError(err.message)
      }
    }

    async function fetchDrivers() {
      try {
        const response = await fetch(`${API_URL}/api/drivers`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load drivers')
        setDrivers(data.drivers || [])
      } catch (err) {
        setError(err.message)
      }
    }

    fetchEmployees()
    fetchDrivers()
  }, [])

  async function loadOrders() {
    try {
      const warehouseParam = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim();
      const params = new URLSearchParams()
      if (warehouseParam) params.set('warehouse', warehouseParam)

      const response = await fetch(`${API_URL}/api/logistics/orders?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to fetch orders')

      const filteredOrders = (data.orders || []).filter((order) => {
        if (!warehouseParam) return true

        const orderWarehouse = String(order.warehouseName || order.warehouse_name || '').trim()
        const normalizedWarehouse = String(warehouseParam).trim()

        if (!orderWarehouse) return true
        if (orderWarehouse.toLowerCase() === normalizedWarehouse.toLowerCase()) return true
        if (String(order.warehouseId ?? order.warehouse_id ?? '').trim() === String(normalizedWarehouse).trim()) return true
        return false
      })

      setOrders(filteredOrders.map((order) => ({
        ...order,
        orderNumber: order.orderNumber || order.order_number,
        associationReference: order.associationReference || order.association_reference || '',
        customerName: order.customerName || order.customer_name,
        customerPhone: order.customerPhone || order.customer_phone || '',
        employeePrepared: order.employeePrepared || order.employee_prepared,
        createdAt: order.createdAt || order.created_at,
      })))
    } catch (err) {
      setOrders([])
      setError(err.message)
    }
  }

  async function loadTransfers() {
    try {
      const warehouseParam = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim()
      const params = new URLSearchParams()
      if (warehouseParam) params.set('warehouse', warehouseParam)

      const response = await fetch(`${API_URL}/api/logistics/transfers?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to fetch transfers')

      setTransfers((data.transfers || []).map((transfer) => ({
        ...transfer,
        id: transfer.id ?? transfer.oid ?? transfer.reference,
        transferDate: transfer.date || transfer.createdAt || transfer.created_at,
        sourceWarehouse: transfer.warehouseSourceName || transfer.warehouseSource || transfer.sourceWarehouse || '—',
        destinationWarehouse: transfer.warehouseDestinationName || transfer.warehouseDestination || transfer.destinationWarehouse || '—',
        status: transfer.status || 'Pending',
      })))
    } catch (err) {
      setTransfers([])
      setError(err.message)
    }
  }

  async function handleSyncTransfersFromOdbc() {
    setSyncingTransfers(true)
    setError('')

    try {
      const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim() || null
      const response = await fetch(`${API_URL}/api/logistics/transfers/sync-odbc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouse }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to sync transfers')
      await loadTransfers()
    } catch (err) {
      setError(err.message)
    } finally {
      setSyncingTransfers(false)
    }
  }

  async function handleFetchOrderDetails(order) {
    const identifier = order.orderNumber || order.id
    const response = await fetch(`${API_URL}/api/logistics/orders/${encodeURIComponent(identifier)}/details`)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to fetch order details')
    return data.details || []
  }

  async function handleSaveOrderPhysicalQuantities(
    order,
    physicalQuantities,
    controlQuantities,
    employeePrepared,
    controllerEmployeeId,
    demandTransfersPayload = {},
    requestingWarehouse = '',
  ) {
    const identifier = order.orderNumber || order.id
    const response = await fetch(`${API_URL}/api/logistics/orders/${encodeURIComponent(identifier)}/physical-counts`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        physicalQuantities,
        controlQuantities,
        employeePrepared,
        controllerEmployeeId,
        demandTransfers: demandTransfersPayload,
        requestingWarehouse: requestingWarehouse || selectedWarehouse || currentUser?.workingWarehouse || '',
      }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Unable to save physical quantities')
    if (data.employeePrepared || data.controllerEmployeeId) {
      setOrders((current) => current.map((currentOrder) => (
        currentOrder.id === order.id
          ? {
              ...currentOrder,
              employeePrepared: data.employeePrepared,
              preparedBy: employees.find((employee) => employee.employee_id === data.employeePrepared)?.name || data.employeePrepared,
              controllerEmployeeId: data.controllerEmployeeId,
              controlledBy: employees.find((employee) => employee.employee_id === data.controllerEmployeeId)?.name || data.controllerEmployeeId,
            }
          : currentOrder
      )))
    }
    return data
  }

  async function loadDemandTransfers() {
    const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim()
    if (!warehouse) {
      setDemandTransfers([])
      return
    }

    setDemandTransfersLoading(true)
    setDemandTransfersError('')
    try {
      const params = new URLSearchParams({ warehouse })
      const response = await fetch(`${API_URL}/api/demand-transfers?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to fetch demand transfers')
      setDemandTransfers(data.demands || [])
    } catch (error) {
      setDemandTransfersError(error.message || 'Unable to fetch demand transfers')
      setDemandTransfers([])
    } finally {
      setDemandTransfersLoading(false)
    }
  }

  async function loadVenteRateeItems() {
    const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim()
    setVenteRateeLoading(true)
    setVenteRateeError('')
    try {
      const params = new URLSearchParams()
      if (warehouse) params.set('warehouse', warehouse)
      const response = await fetch(`${API_URL}/api/vente-ratee?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to fetch vente ratée items')
      setVenteRateeItems(data.items || [])
    } catch (error) {
      setVenteRateeError(error.message || 'Unable to fetch vente ratée items')
      setVenteRateeItems([])
    } finally {
      setVenteRateeLoading(false)
    }
  }

  async function handleVenteRateeResolve(itemId) {
    setVenteRateeResolvingId(itemId)
    setVenteRateeError('')
    try {
      const response = await fetch(`${API_URL}/api/vente-ratee/${itemId}/resolve`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updatedBy: authenticatedEmployeeId || currentUser?.username || '',
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to resolve vente ratée item')
      setVenteRateeItems((current) => current.filter((item) => item.id !== itemId))
    } catch (error) {
      setVenteRateeError(error.message || 'Unable to resolve vente ratée item')
    } finally {
      setVenteRateeResolvingId(null)
    }
  }

  async function handleDemandTransferStatusChange(demandId, nextStatus) {
    setDemandTransferUpdatingId(demandId)
    setDemandTransfersError('')
    try {
      const response = await fetch(`${API_URL}/api/demand-transfers/${demandId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          updatedBy: authenticatedEmployeeId || currentUser?.username || '',
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update demand transfer status')

      if (nextStatus === 'doesnt_have' || nextStatus === 'transferred') {
        setDemandTransfers((current) => current.filter((demand) => demand.id !== demandId))
      } else {
        setDemandTransfers((current) => current.map((demand) => (
          demand.id === demandId ? { ...demand, status: nextStatus } : demand
        )))
      }
    } catch (error) {
      setDemandTransfersError(error.message || 'Unable to update demand transfer status')
    } finally {
      setDemandTransferUpdatingId(null)
    }
  }

  async function handleDemandTransferQuantityChange(demandId, differenceQuantity) {
    setDemandTransferUpdatingId(demandId)
    setDemandTransfersError('')
    try {
      const response = await fetch(`${API_URL}/api/demand-transfers/${demandId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          differenceQuantity,
          updatedBy: authenticatedEmployeeId || currentUser?.username || '',
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update demanded quantity')

      setDemandTransfers((current) => current.map((demand) => (
        demand.id === demandId
          ? { ...demand, differenceQuantity: data.demand?.differenceQuantity ?? differenceQuantity }
          : demand
      )))
    } catch (error) {
      setDemandTransfersError(error.message || 'Unable to update demanded quantity')
      await loadDemandTransfers()
    } finally {
      setDemandTransferUpdatingId(null)
    }
  }

  async function handleDemandTransferBulkStatusChange(nextStatus) {
    const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim()
    if (!warehouse) return

    setDemandTransferBulkUpdating(true)
    setDemandTransfersError('')
    try {
      const response = await fetch(`${API_URL}/api/demand-transfers/bulk-status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouse,
          status: nextStatus,
          updatedBy: authenticatedEmployeeId || currentUser?.username || '',
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to update demand transfers')

      if (nextStatus === 'transferred') {
        setDemandTransfers([])
      } else {
        setDemandTransfers((current) => current.map((demand) => ({ ...demand, status: 'accepted' })))
      }
    } catch (error) {
      setDemandTransfersError(error.message || 'Unable to update demand transfers')
    } finally {
      setDemandTransferBulkUpdating(false)
    }
  }

  useEffect(() => {
    if (activeView === 'logistics' || activeView === 'status-dashboard') {
      loadOrders()
    }
    if (activeView === 'transfer') {
      loadTransfers()
    }
    if (activeView === 'demand-transfer') {
      loadDemandTransfers()
    }
    if (activeView === 'vente-ratee') {
      loadVenteRateeItems()
    }
  }, [activeView, selectedWarehouse, currentUser?.workingWarehouse])

  useEffect(() => {
    if (!isAuthenticated) return undefined

    let refreshInProgress = false

    async function refreshActiveView() {
      if (document.hidden || refreshInProgress) return
      refreshInProgress = true

      try {
        // Skip inventory/qr-scan/access auto-refresh — those views are user-driven and were
        // hammering Supabase every few seconds for little benefit.
        if (activeView === 'logistics' || activeView === 'status-dashboard') {
          await loadOrders()
        } else if (activeView === 'transfer') {
          await loadTransfers()
        } else if (activeView === 'demand-transfer') {
          await loadDemandTransfers()
        } else if (activeView === 'vente-ratee') {
          await loadVenteRateeItems()
        } else if (activeView === 'drivers') {
          const response = await fetch(`${API_URL}/api/drivers`)
          const data = await response.json()
          if (response.ok) setDrivers(data.drivers || [])
        } else if (activeView === 'schedule') {
          const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim()
          if (!warehouse) return
          const response = await fetch(`${API_URL}/api/delivery-schedule?warehouse=${encodeURIComponent(warehouse)}`)
          const data = await response.json()
          if (response.ok) setDeliverySchedule(data.routes || [])
        }
      } finally {
        refreshInProgress = false
      }
    }

    function handleVisibilityChange() {
      if (!document.hidden) refreshActiveView()
    }

    const intervalId = window.setInterval(refreshActiveView, 60000)
    window.addEventListener('focus', refreshActiveView)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refreshActiveView)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [isAuthenticated, activeView, selectedWarehouse, currentUser?.workingWarehouse])


  async function handleSyncFromOdbc() {
    setSyncingItems(true)
    setError('')

    try {
      const response = await fetch(`${API_URL}/api/sync/odbc-to-supabase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouse: selectedWarehouse || null }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Sync failed')

      setResult({
        status: 'MATCH',
        direction: 'MATCH',
        message: data.message,
        expected: 'Supabase sync',
        counted: data.synced,
        delta: 0,
      })
      await searchItems('')
      await loadWarehouseInventorySummary(selectedWarehouse)
    } catch (err) {
      setError(err.message)
    } finally {
      setSyncingItems(false)
    }
  }

  async function handleSyncLogisticsFromOdbc() {
    setSyncingOrders(true)
    setError('')

    try {
      const warehouse = String(selectedWarehouse || currentUser?.workingWarehouse || '').trim() || null
      const response = await fetch(`${API_URL}/api/logistics/orders/sync-odbc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouse }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to sync logistics orders')

      await loadOrders()
      setResult({
        status: 'MATCH',
        direction: 'MATCH',
        message: data.message,
        expected: 'Logistics orders',
        counted: data.count,
        delta: 0,
      })
      setActiveView('logistics')
    } catch (err) {
      setError(err.message)
    } finally {
      setSyncingOrders(false)
    }
  }

  function parseCountPart(value) {
    if (value === '' || value === null || value === undefined) return 0
    const quantity = Number(value)
    if (!Number.isInteger(quantity) || quantity < 0) return NaN
    return quantity
  }

  function keptCountPart(item, field) {
    const showroom = Number(item?.last_showroom_qty ?? 0)
    const depot = Number(item?.last_depot_qty ?? 0)
    const total = Number(item?.last_counted_qty ?? 0)
    const safeShowroom = Number.isInteger(showroom) && showroom >= 0 ? showroom : 0
    const safeDepot = Number.isInteger(depot) && depot >= 0 ? depot : 0
    const safeTotal = Number.isInteger(total) && total >= 0 ? total : 0
    if (field === 'depot' && safeShowroom === 0 && safeDepot === 0 && safeTotal !== 0) return safeTotal
    return field === 'showroom' ? safeShowroom : safeDepot
  }

  function resolveScanQuantity(value, item, field) {
    if (value === '' || value === null || value === undefined) return keptCountPart(item, field)
    return parseCountPart(value)
  }

  async function handleReconcile(item, showroomQty, depotQty, options = {}) {
    if (!item) {
      setError('Choose an item and enter the showroom and depot quantities before reconciling.')
      return
    }

    const showroomQuantity = parseCountPart(showroomQty)
    const depotQuantity = parseCountPart(depotQty)
    if (!Number.isInteger(showroomQuantity) || !Number.isInteger(depotQuantity)) {
      setError('Showroom and depot quantities must be whole numbers greater than or equal to zero.')
      return
    }

    if (!authenticatedEmployeeId) {
      setError('Your signed-in user is not linked to an employee record.')
      return
    }

    setLoading(true)
    setError('')

    try {
      const response = await fetch(`${API_URL}/api/inventory/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_id: item.id,
          warehouse_name: item.warehouse_name || '',
          showroom_qty: showroomQuantity,
          depot_qty: depotQuantity,
          employee_id: authenticatedEmployeeId,
          notes: '',
        }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Reconciliation failed')

      setPhysicalQuantities((current) => ({
        ...current,
        [item.id]: {
          showroom: String(data.showroom_qty ?? showroomQuantity),
          depot: String(data.depot_qty ?? depotQuantity),
        },
      }))
      if (options.closeQrPopup) {
        closeQrScanPopup()
      } else {
      setSelectedItem((current) => ({
        ...(current || {}),
        id: current?.id || item.id,
        system_qty: Number(data.expected ?? current?.system_qty ?? 0),
        last_counted_qty: Number(data.counted ?? current?.last_counted_qty ?? 0),
          last_showroom_qty: Number(data.showroom_qty ?? showroomQuantity),
          last_depot_qty: Number(data.depot_qty ?? depotQuantity),
        counted_times: Number(current?.counted_times ?? 0) + 1,
      }))
        setQrScanShowroomQty(String(data.showroom_qty ?? showroomQuantity))
        setQrScanDepotQty(String(data.depot_qty ?? depotQuantity))
      }
      setResult(data)
      if (activeView === 'qr-scan' && recountListEnabled) {
        try {
          await markItemRecounted(item, true)
        } catch (markError) {
          setError(markError.message)
        }
      }
      const countedWarehouse = String(item.warehouse_name || '').trim().toLowerCase()
      const listWarehouse = String(selectedWarehouse || assignedWarehouseFor(currentUser) || '').trim().toLowerCase()
      if (activeView === 'inventory' && (!countedWarehouse || countedWarehouse === listWarehouse)) {
      await searchItems('')
        await loadWarehouseInventorySummary(selectedWarehouse || item.warehouse_name)
      }
      if (activeView === 'qr-scan' && recountListEnabled) {
        await loadRecountItems(selectedWarehouse)
      }
      if (activeView === 'qr-scan' && countListOpen) {
        await loadCountListItems(countListOpen, countListTimes)
      }
      setAuditHistoryRevision((current) => current + 1)
      if (data.status === 'MATCH') {
        playTone('success')
      } else {
        playTone('warning')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function playTone(type) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return

    const audio = new AudioCtx()
    const oscillator = audio.createOscillator()
    const gainNode = audio.createGain()

    oscillator.type = type === 'success' ? 'triangle' : 'sawtooth'
    oscillator.frequency.value = type === 'success' ? 780 : 220
    gainNode.gain.value = 0.04
    oscillator.connect(gainNode)
    gainNode.connect(audio.destination)
    oscillator.start()
    oscillator.stop(audio.currentTime + (type === 'success' ? 0.18 : 0.35))
  }

  const qrValue = buildItemQrPayload(selectedItem)

  const orderWilayaOptions = [...new Set(
    orders
      .map((order) => String(order?.wilaya || '').trim())
      .filter(Boolean),
  )].sort((first, second) => first.localeCompare(second))

  const filteredOrders = orders
    .filter((order) => {
      const customerName = String(order?.customerName || '').toLowerCase()
      const wilaya = String(order?.wilaya || '').toLowerCase()
      const orderWilaya = String(order?.wilaya || '').trim()
      const orderNumber = String(order?.orderNumber || '').toLowerCase()
      const associationReference = String(order?.associationReference || order?.association_reference || '').toLowerCase()
      const search = String(orderSearch || '').toLowerCase()
      const selectedSchedule = String(orderDeliveryFilter || '').trim().toLowerCase()
      const selectedWilayas = (orderWilayaFilter || [])
        .map((value) => String(value || '').trim().toLowerCase())
        .filter(Boolean)

      const matchesSearch = !search
        || customerName.includes(search)
        || wilaya.includes(search)
        || orderNumber.includes(search)
        || associationReference.includes(search)
      const matchesStatus = orderStatusFilter === 'All' || order.status === orderStatusFilter
      const matchesWilaya = !selectedWilayas.length
        || selectedWilayas.includes(orderWilaya.toLowerCase())

      let matchesDelivery = true
      if (selectedSchedule) {
        matchesDelivery = deliverySchedule.some((route) => (
          String(route.day || '').trim().toLowerCase() === selectedSchedule
          && String(route.wilaya || '').trim().toLowerCase() === orderWilaya.toLowerCase()
        ))
      }

      return matchesSearch && matchesStatus && matchesWilaya && matchesDelivery
    })
    .sort((a, b) => {
      const aTime = new Date(a?.createdAt || 0).getTime()
      const bTime = new Date(b?.createdAt || 0).getTime()
      return bTime - aTime
    })

  const filteredTransfers = transfers
    .filter((transfer) => {
      const search = String(transferSearch || '').trim().toLowerCase()
      const searchableValues = [
        transfer.reference,
        transfer.customerName,
        transfer.sourceWarehouse,
        transfer.destinationWarehouse,
      ]
      const matchesSearch = !search || searchableValues.some((value) => String(value || '').toLowerCase().includes(search))
      const matchesStatus = transferStatusFilter === 'All' || transfer.status === transferStatusFilter
      return matchesSearch && matchesStatus
    })
    .sort((first, second) => new Date(second.transferDate || 0).getTime() - new Date(first.transferDate || 0).getTime())
  const transferTotalPages = Math.max(1, Math.ceil(filteredTransfers.length / TRANSFER_PAGE_SIZE))
  const currentTransferPage = Math.min(transferPage, transferTotalPages)
  const visibleTransfers = filteredTransfers.slice(
    (currentTransferPage - 1) * TRANSFER_PAGE_SIZE,
    currentTransferPage * TRANSFER_PAGE_SIZE,
  )

  const totalPendingOrders = orders.filter((order) => order.status === 'Pending').length
  const totalReadyOrders = orders.filter((order) => order.status === 'Ready').length

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 shadow-xl">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
              <ShieldCheck className="h-8 w-8" />
            </div>
            <h1 className="text-3xl font-black text-slate-900">Inventory system</h1>
            <p className="mt-2 text-sm text-slate-500">Admin or staff sign in</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <label className="block text-sm font-medium text-slate-700">
              Username
              <input
                type="text"
                value={authForm.username}
                onChange={(e) => setAuthForm({ ...authForm, username: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 outline-none focus:border-sky-500"
                placeholder="Username"
              />
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Password
              <input
                type="password"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 outline-none focus:border-sky-500"
                placeholder="Password"
              />
            </label>

            <button
              type="submit"
              className="w-full rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-500"
            >
              Sign in
            </button>
          </form>

          <div className="mt-5 rounded-xl border border-sky-100 bg-sky-50 px-3 py-2 text-xs text-sky-800">
            
          </div>

        </div>
      </div>
    )
  }

  const visibleSidebarPages = sidebarPages.filter((page) => {
    const isAdminVisiblePage = ['access', 'assets', 'rents', 'tcr', 'transfer', 'demand-transfer', 'vente-ratee', 'status-dashboard', 'statistics', 'team-tasks'].includes(page.key)
    return isAdminVisiblePage
      ? currentUser?.role === 'admin' || allowedPages.includes(page.key)
      : allowedPages.includes(page.key)
  })

  return (
    <div className="app-shell h-screen overflow-hidden bg-white p-0 md:p-0 lg:p-0">
      <div className="w-full h-full">
        <div className="dashboard-layout relative flex min-h-screen flex-col gap-0 lg:flex-row">
          <aside className={`sidebar-panel fixed left-0 top-0 z-40 flex h-[100dvh] max-h-[100dvh] w-[210px] flex-col overflow-hidden p-0 text-slate-100 shadow-none transition-transform duration-200 lg:fixed lg:top-0 lg:w-[210px] lg:flex-shrink-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
            <div className="brand-header flex w-full flex-shrink-0 items-center justify-center px-3 py-4">
              <div className="brand-logo flex h-28 w-full max-w-[190px] items-center justify-center overflow-hidden rounded-md bg-white/5 ring-0">
                <img src="/ima.png" alt="Company logo" className="h-full w-full object-contain" />
              </div>
            </div>

            <nav className="sidebar-nav mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-2 pb-4">
              {visibleSidebarPages.map((page) => {
                const Icon = page.icon

                return (
                  <button
                    key={page.key}
                    type="button"
                    onClick={() => {
                      setActiveView(page.key)
                      setSidebarOpen(false)
                    }}
                    className={`sidebar-item flex w-full items-center gap-3 px-3 py-3 text-left text-[15px] font-semibold transition ${activeView === page.key ? 'is-active' : ''}`}
                  >
                    <Icon className="h-4 w-4" />
                    {page.label}
                    {page.key === 'team-tasks' && teamTodoCount > 0 ? (
                      <span aria-label={`${teamTodoCount} to-do tasks`} className="ml-auto min-w-5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-center text-[10px] font-bold text-white">
                        {teamTodoCount > 99 ? '99+' : teamTodoCount}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </nav>

            <div className="flex-shrink-0 border-t border-slate-700/80 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={async () => {
                  if (currentUser?.sessionToken) {
                    try {
                      await fetch(`${API_URL}/api/auth/session`, {
                        method: 'DELETE',
                        headers: { Authorization: `Bearer ${currentUser.sessionToken}` },
                      })
                    } catch {
                      // Sign-out still clears the browser session if the API is unavailable.
                    }
                  }
                  setIsAuthenticated(false)
                  setCurrentUser(null)
                  setTeamTodoCount(0)
                  setAllowedPages(['inventory', 'logistics', 'transfer', 'drivers', 'schedule'])
                  setActiveView('inventory')
                  setError('')
                  try {
                    localStorage.removeItem(AUTH_SESSION_KEY)
                  } catch {
                    // Ignore storage errors.
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-600 bg-slate-900/30 px-3 py-3 text-sm font-semibold text-slate-100 transition hover:bg-slate-800"
              >
                Sign out
              </button>
            </div>
          </aside>

          {sidebarOpen ? (
            <button
              type="button"
              aria-label="Close sidebar"
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
            />
          ) : null}

          <div className={`main-panel flex w-full flex-1 flex-col space-y-2 px-2 pt-3 md:px-3 md:pt-4 lg:pl-[234px] lg:pr-4 lg:pt-4 ${activeView === 'tcr' ? 'h-screen max-h-screen overflow-hidden pb-3' : 'min-h-screen'}`}>
            <header className="app-header flex shrink-0 flex-col gap-3 border-b border-slate-200 bg-white p-3 md:flex-row md:items-center md:justify-between">
              <div className="brand-wrap flex items-center gap-3">
                <button
                  type="button"
                  aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
                  onClick={() => setSidebarOpen((current) => !current)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 lg:hidden"
                >
                  {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </button>
                <div className="brand-copy">
                  <h1 className="text-2xl font-black text-slate-900">
                    {activeView === 'inventory'
                      ? 'Inventory Reconciliation'
                      : activeView === 'assets'
                        ? 'Asset Management'
                      : activeView === 'rents'
                        ? 'Rent management'
                      : activeView === 'tcr'
                        ? 'TCR'
                      : activeView === 'drivers'
                        ? 'Drivers Management'
                        : activeView === 'schedule'
                          ? 'Delivery Schedule'
                          : activeView === 'access'
                            ? 'Access management'
                            : activeView === 'qr-scan'
                              ? 'QR counting'
                              : activeView === 'transfer'
                                ? 'Transfer Management'
                                : activeView === 'demand-transfer'
                                  ? 'Demand Transfer'
                                  : activeView === 'vente-ratee'
                                    ? 'Vente ratée'
                                        : activeView === 'status-dashboard'
                                          ? 'Order Status Dashboard'
                                          : activeView === 'statistics'
                                            ? 'Logistics Statistics'
                                            : activeView === 'team-tasks'
                                              ? 'Team To-do list'
                                : 'Logistics Management'}
                  </h1>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">
                  {currentUser?.fullName || currentUser?.username}
                </div>
              </div>

              {activeView === 'inventory' || activeView === 'logistics' || activeView === 'status-dashboard' || activeView === 'transfer' || activeView === 'demand-transfer' || activeView === 'vente-ratee' || activeView === 'qr-scan' || activeView === 'schedule' ? (
                <div className="header-actions flex items-center gap-3">
                  {canSelectWarehouse ? (
                  <select
                    value={selectedWarehouse}
                    onChange={(e) => setSelectedWarehouse(String(e.target.value).trim())}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none ring-0 transition focus:border-sky-500 focus:shadow-sm"
                  >
                    {selectableWarehouses.length ? selectableWarehouses.map((warehouse) => (
                      <option key={warehouse} value={warehouse}>{warehouse}</option>
                    )) : <option value="">Select warehouse</option>}
                  </select>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800">
                      {selectedWarehouse || assignedWarehouse || 'No warehouse assigned'}
                    </div>
                  )}

                  {activeView === 'inventory' ? (
                    <button
                      type="button"
                      onClick={handleSyncFromOdbc}
                      disabled={syncingItems || !selectedWarehouse}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {syncingItems ? 'Syncing items...' : 'Sync from silwan'}
                    </button>
                  ) : activeView === 'logistics' ? (
                    <button
                      type="button"
                      onClick={handleSyncLogisticsFromOdbc}
                      disabled={syncingOrders}
                      className="rounded-xl bg-[#1ecf9b] px-4 py-3 text-sm font-semibold text-[#0d1a2d] shadow-sm transition hover:bg-[#19b88e] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {syncingOrders ? 'Syncing orders...' : 'Sync from silwan'}
                    </button>
                  ) : activeView === 'transfer' ? (
                    <button
                      type="button"
                      onClick={handleSyncTransfersFromOdbc}
                      disabled={syncingTransfers}
                      className="rounded-xl bg-[#1ecf9b] px-4 py-3 text-sm font-semibold text-[#0d1a2d] shadow-sm transition hover:bg-[#19b88e] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {syncingTransfers ? 'Syncing transfers...' : 'Sync transfers'}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </header>

            {activeView === 'assets' ? (
              <AssetManagement apiUrl={API_URL} />
            ) : activeView === 'rents' ? (
              <RentManagement apiUrl={API_URL} />
            ) : activeView === 'tcr' ? (
              <TcrReport apiUrl={API_URL} />
            ) : activeView === 'demand-transfer' ? (
              <DemandTransfer
                demands={demandTransfers}
                loading={demandTransfersLoading}
                error={demandTransfersError}
                selectedWarehouse={selectedWarehouse || currentUser?.workingWarehouse || ''}
                warehouses={warehouses}
                onStatusChange={handleDemandTransferStatusChange}
                onQuantityChange={handleDemandTransferQuantityChange}
                onBulkStatusChange={handleDemandTransferBulkStatusChange}
                updatingId={demandTransferUpdatingId}
                bulkUpdating={demandTransferBulkUpdating}
              />
            ) : activeView === 'vente-ratee' ? (
              <VenteRatee
                items={venteRateeItems}
                loading={venteRateeLoading}
                error={venteRateeError}
                selectedWarehouse={selectedWarehouse || currentUser?.workingWarehouse || ''}
                onResolve={handleVenteRateeResolve}
                resolvingId={venteRateeResolvingId}
              />
            ) : activeView === 'team-tasks' ? (
              <TeamTasks apiUrl={API_URL} currentUser={currentUser} users={users} />
            ) : activeView === 'access' ? (
              <UserAccessManagement
                users={users}
                onCreateUser={handleCreateUser}
                onUpdateUser={handleUpdateUser}
                onDeleteUser={handleDeleteUser}
                currentUser={currentUser}
                warehouses={warehouses}
              />
            ) : activeView === 'qr-scan' ? (
              <>
              <section className="space-y-4 border border-slate-200 bg-white p-4 shadow-none">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center bg-sky-50 text-sky-700">
                    <QrCode className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-600">Quick count</p>
                    <h3 className="text-2xl font-black text-slate-900">QR scan counting</h3>
                  </div>
                </div>

                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                    <div id="qr-scan-target" className="min-h-[360px] w-full" />
                  </div>
                  <button
                    type="button"
                    onClick={toggleQrScanFlash}
                    disabled={!qrScanScannerReady}
                    aria-pressed={qrScanFlashOn}
                    className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${
                      qrScanFlashOn
                        ? 'bg-amber-500 text-white hover:bg-amber-400'
                        : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <Flashlight className="h-4 w-4" />
                    {qrScanFlashOn ? 'Flashlight on' : 'Flashlight'}
                  </button>
                  {recountListEnabled ? (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => {
                          const nextOpen = !recountListOpen
                          setRecountListOpen(nextOpen)
                          if (nextOpen) loadRecountItems()
                        }}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        <AlertTriangle className="h-4 w-4" />
                        Not matching items
                      </button>
                      {recountListOpen ? (
                        <div
                          ref={recountListScrollRef}
                          onScroll={(event) => {
                            if (recountListScrollLockRef.current) return
                            recountListScrollTopRef.current = event.currentTarget.scrollTop
                          }}
                          className="max-h-80 overflow-auto rounded-xl border border-slate-200 bg-white"
                        >
                          <table className="w-full text-left text-sm">
                            <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-[0.12em] text-slate-500">
                              <tr>
                                <th className="w-12 px-3 py-2 font-semibold">Done</th>
                                <th className="px-3 py-2 font-semibold">
                                  <button
                                    type="button"
                                    onClick={() => changeRecountSort('name')}
                                    className={`font-semibold uppercase tracking-[0.12em] ${recountSort === 'name' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'}`}
                                    aria-pressed={recountSort === 'name'}
                                  >
                                    Item
                                  </button>
                                </th>
                                <th className="px-3 py-2 text-right font-semibold">
                                  <button
                                    type="button"
                                    onClick={() => changeRecountSort('diff')}
                                    className={`font-semibold uppercase tracking-[0.12em] ${recountSort === 'diff' ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'}`}
                                    aria-pressed={recountSort === 'diff'}
                                  >
                                    Diff
                                  </button>
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {recountItemsLoading ? (
                                <tr>
                                  <td colSpan="3" className="px-3 py-4 text-slate-500">Loading not matching items...</td>
                                </tr>
                              ) : recountItems.length ? recountItems.map((item) => {
                                const diff = Number(item.difference_quantity ?? (Number(item.last_counted_qty ?? 0) - Number(item.system_qty ?? item.current_quantity ?? 0)))
                                return (
                                <tr key={item.id} className="border-t border-slate-100">
                                  <td className="px-3 py-2">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(item.recounted)}
                                      onChange={(event) => {
                                        markItemRecounted(item, event.target.checked).catch((err) => setError(err.message))
                                      }}
                                      aria-label={`Mark ${item.name} as recounted`}
                                      className="h-4 w-4 accent-emerald-600"
                                    />
                                  </td>
                                  <td className="px-3 py-2">
                                    <button
                                      type="button"
                                      onClick={() => openRecountItem(item)}
                                      className="text-left font-semibold text-slate-900 hover:text-sky-700"
                                    >
                                      {item.name}
                                    </button>
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-red-600">
                                    {diff !== 0 ? `${diff > 0 ? '+' : '-'}${Math.abs(diff)}` : '0'}
                                  </td>
                                </tr>
                                )
                              }) : (
                                <tr>
                                  <td colSpan="3" className="px-3 py-4 text-slate-500">No not matching items in this warehouse.</td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {countListUncountedEnabled || countListCountedEnabled || countListEmployeeUncountedEnabled ? (
                    <div className="space-y-3">
                      <div className="grid gap-2 sm:grid-cols-2">
                        {countListUncountedEnabled ? (
                          <button
                            type="button"
                            onClick={() => {
                              const nextOpen = countListOpen === 'uncounted' ? '' : 'uncounted'
                              setCountListOpen(nextOpen)
                              setCountListTimes('')
                              if (nextOpen) loadCountListItems('uncounted', '')
                            }}
                            className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${
                              countListOpen === 'uncounted'
                                ? 'border-slate-700 bg-slate-800 text-white'
                                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <CircleOff className="h-4 w-4" />
                            Not counted
                          </button>
                        ) : null}
                        {countListCountedEnabled ? (
                          <button
                            type="button"
                            onClick={() => {
                              const nextOpen = countListOpen === 'counted' ? '' : 'counted'
                              setCountListOpen(nextOpen)
                              if (nextOpen) loadCountListItems('counted', countListTimes)
                            }}
                            className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${
                              countListOpen === 'counted'
                                ? 'border-emerald-700 bg-emerald-600 text-white'
                                : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            }`}
                          >
                            <ListChecks className="h-4 w-4" />
                            Counted
                          </button>
                        ) : null}
                        {countListEmployeeUncountedEnabled ? (
                          <button
                            type="button"
                            onClick={() => {
                              const nextOpen = countListOpen === 'employeeUncounted' ? '' : 'employeeUncounted'
                              setCountListOpen(nextOpen)
                              setCountListTimes('')
                              if (nextOpen) loadCountListItems('employeeUncounted', '')
                            }}
                            className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${
                              countListOpen === 'employeeUncounted'
                                ? 'border-sky-700 bg-sky-600 text-white'
                                : 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100'
                            }`}
                          >
                            <UserRound className="h-4 w-4" />
                            Not counted by me
                          </button>
                        ) : null}
                      </div>
                      {countListOpen ? (
                        <div className="space-y-2">
                          {countListOpen === 'counted' ? (
                            <label className="block text-sm font-medium text-slate-700">
                              Counted times
                              <input
                                type="number"
                                min="0"
                                step="1"
                                inputMode="numeric"
                                value={countListTimes}
                                onChange={(event) => {
                                  const nextValue = event.target.value
                                  if (nextValue === '' || /^\d+$/.test(nextValue)) {
                                    setCountListTimes(nextValue)
                                    loadCountListItems('counted', nextValue)
                                  }
                                }}
                                placeholder="Example: 1"
                                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500"
                              />
                            </label>
                          ) : null}
                          <div className="max-h-80 overflow-auto rounded-xl border border-slate-200 bg-white">
                            <table className="w-full text-left text-sm">
                              <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-[0.12em] text-slate-500">
                                <tr>
                                  <th className="px-3 py-2 font-semibold">Item</th>
                                  {countListOpen === 'uncounted' ? (
                                    <th className="px-3 py-2 text-right font-semibold">System qty</th>
                                  ) : null}
                                </tr>
                              </thead>
                              <tbody>
                                {countListLoading ? (
                                  <tr>
                                    <td colSpan={countListOpen === 'uncounted' ? 2 : 1} className="px-3 py-4 text-slate-500">Loading items...</td>
                                  </tr>
                                ) : countListItems.length ? countListItems.map((item) => (
                                  <tr key={item.id} className="border-t border-slate-100">
                                    <td className="px-3 py-2">
                                      <button
                                        type="button"
                                        onClick={() => openRecountItem(item)}
                                        className="text-left font-semibold text-slate-900 hover:text-sky-700"
                                      >
                                        {item.name}
                                      </button>
                                    </td>
                                    {countListOpen === 'uncounted' ? (
                                      <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                                        {Number(item.system_qty ?? item.current_quantity ?? 0)}
                                      </td>
                                    ) : null}
                                  </tr>
                                )) : (
                                  <tr>
                                    <td colSpan={countListOpen === 'uncounted' ? 2 : 1} className="px-3 py-4 text-slate-500">No items match this count.</td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  <p className="text-sm text-slate-500">Scan an item QR from any warehouse to enter its showroom and depot quantities.</p>
                </section>
                {qrScanPopupOpen && selectedItem ? (
                  <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
                    onClick={closeQrScanPopup}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') closeQrScanPopup()
                    }}
                  >
                    <section
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="qr-scanned-item-title"
                      className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto border border-slate-200 bg-white shadow-2xl"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <header className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Scanned item</p>
                          <h2 id="qr-scanned-item-title" className="mt-1 text-lg font-bold text-slate-900">{selectedItem.name}</h2>
                          <p className="text-sm text-slate-600">SKU: {displaySku(selectedItem)}</p>
                          <p className="text-sm text-slate-600">Warehouse: {selectedItem.warehouse_name || '—'}</p>
                        </div>
                        <button
                          type="button"
                          onClick={closeQrScanPopup}
                          className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-100"
                          aria-label="Close scanned item"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </header>
                      <div className="space-y-3 p-5">
                        <div className="text-sm font-medium text-slate-700">
                          Showroom quantity
                          <div className="mt-1 flex items-center gap-2">
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={qrScanShowroomQty}
                              placeholder="Optional"
                              onChange={(e) => {
                                setQrScanShowroomQty(e.target.value)
                                setQrScanCheckMatches(null)
                              }}
                              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-sky-500"
                            />
                            <CalculatorButton label="showroom quantity" onClick={() => setQrScanCalculator('showroom')} />
                          </div>
                        </div>
                        <div className="text-sm font-medium text-slate-700">
                          Depot quantity
                          <div className="mt-1 flex items-center gap-2">
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={qrScanDepotQty}
                              placeholder="Optional"
                              onChange={(e) => {
                                setQrScanDepotQty(e.target.value)
                                setQrScanCheckMatches(null)
                              }}
                              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-sky-500"
                            />
                            <CalculatorButton label="depot quantity" onClick={() => setQrScanCalculator('depot')} />
                          </div>
                        </div>
                        {qrScanCalculator ? (
                          <QuantityCalculator
                            key={qrScanCalculator}
                            label={qrScanCalculator === 'showroom' ? 'Showroom quantity' : 'Depot quantity'}
                            onClose={() => setQrScanCalculator(null)}
                            onApply={(quantity) => {
                              if (qrScanCalculator === 'showroom') setQrScanShowroomQty(String(quantity))
                              else setQrScanDepotQty(String(quantity))
                              setQrScanCheckMatches(null)
                              setQrScanCalculator(null)
                            }}
                          />
                        ) : null}
                        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                          <span className="font-medium text-slate-500">Total physical</span>
                          <span className="ml-2 text-lg font-black text-slate-900">
                            {(Number.isInteger(resolveScanQuantity(qrScanShowroomQty, selectedItem, 'showroom')) ? resolveScanQuantity(qrScanShowroomQty, selectedItem, 'showroom') : 0)
                              + (Number.isInteger(resolveScanQuantity(qrScanDepotQty, selectedItem, 'depot')) ? resolveScanQuantity(qrScanDepotQty, selectedItem, 'depot') : 0)}
                          </span>
                        </div>
                        {qrScanCheckMatches !== null && (
                          <div
                            role="status"
                            className={`rounded-xl px-3 py-2.5 text-sm font-semibold ${
                              qrScanCheckMatches
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {qrScanCheckMatches ? 'Physical quantity matches the system quantity.' : 'Physical quantity does not match the system quantity.'}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const showroomQuantity = resolveScanQuantity(qrScanShowroomQty, selectedItem, 'showroom')
                            const depotQuantity = resolveScanQuantity(qrScanDepotQty, selectedItem, 'depot')
                            if (qrScanCheckMatches === null) {
                              const physicalTotal = showroomQuantity + depotQuantity
                              const matchesSystemQuantity = physicalTotal === Number(selectedItem.system_qty ?? 0)
                              setQrScanCheckMatches(matchesSystemQuantity)
                              if (matchesSystemQuantity) {
                                handleReconcile(selectedItem, showroomQuantity, depotQuantity, { closeQrPopup: true })
                              }
                              return
                            }
                            handleReconcile(selectedItem, showroomQuantity, depotQuantity, { closeQrPopup: true })
                          }}
                          disabled={
                            loading
                            || (qrScanShowroomQty === '' && qrScanDepotQty === '')
                            || (qrScanShowroomQty !== '' && !Number.isInteger(parseCountPart(qrScanShowroomQty)))
                            || (qrScanDepotQty !== '' && !Number.isInteger(parseCountPart(qrScanDepotQty)))
                          }
                          className="w-full rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {loading && qrScanCheckMatches
                            ? 'Saving...'
                            : (qrScanCheckMatches === null ? 'Check quantity' : 'Save physical quantity')}
                        </button>
                      </div>
                    </section>
                      </div>
                ) : null}
                {pendingOrderDetails && (
                  <OrderDetailsDialog
                    key={pendingOrderDetails.orderNumber || pendingOrderDetails.id}
                    order={pendingOrderDetails}
                    onClose={() => {
                      qrScanHoldRef.current = false
                      setPendingOrderDetails(null)
                      resumeQrScanner()
                    }}
                    onFetchOrderDetails={handleFetchOrderDetails}
                    onSavePhysicalQuantities={handleSaveOrderPhysicalQuantities}
                    authenticatedEmployeeId={authenticatedEmployeeId}
                    selectedWarehouse={selectedWarehouse || currentUser?.workingWarehouse || ''}
                    warehouses={warehouses}
                  />
                )}
              </>
            ) : activeView === 'drivers' ? (
              <DriversManagement
                driverForm={driverForm}
                setDriverForm={setDriverForm}
                drivers={drivers}
                loading={loading}
                onCreateDriver={handleCreateDriver}
                onDeleteDriver={handleDeleteDriver}
                driverSearch={driverSearch}
                setDriverSearch={setDriverSearch}
              />
            ) : activeView === 'schedule' ? (
              <DeliverySchedule
                drivers={drivers}
                orderWilayas={orders.map((order) => order.wilaya)}
                deliverySchedule={deliverySchedule}
                scheduleForm={scheduleForm}
                setScheduleForm={setScheduleForm}
                onAddDeliverySlot={handleAddDeliverySlot}
                onDeleteDeliverySlot={handleDeleteDeliverySlot}
              />
            ) : activeView === 'statistics' ? (
              <LogisticsStatistics
                apiUrl={API_URL}
                warehouses={warehouses}
                employees={employees}
              />
            ) : activeView === 'status-dashboard' ? (
              <OrderStatusDashboard
                orders={orders}
                deliverySchedule={deliverySchedule}
                onStatusChange={handleOrderStatusChange}
                onFetchOrderDetails={handleFetchOrderDetails}
                onSavePhysicalQuantities={handleSaveOrderPhysicalQuantities}
                authenticatedEmployeeId={authenticatedEmployeeId}
                selectedWarehouse={selectedWarehouse || currentUser?.workingWarehouse || ''}
                warehouses={warehouses}
              />
            ) : activeView === 'transfer' ? (
              <section className="space-y-4 border border-slate-200 bg-white p-4 shadow-none">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-600">Warehouse transfers</p>
                    <h3 className="text-2xl font-black text-slate-900">Transfer list</h3>
                  </div>
                </div>

                <div className="mb-3 flex flex-col gap-3 md:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={transferSearch}
                      onChange={(event) => {
                        setTransferPage(1)
                        setTransferSearch(event.target.value)
                      }}
                      placeholder="Search by reference, warehouse, or customer"
                      className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {['All', ...logisticsStatuses].map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={() => {
                          setTransferPage(1)
                          setTransferStatusFilter(status)
                        }}
                        className={`rounded-lg px-3 py-2 text-xs font-bold transition ${transferStatusFilter === status ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'}`}
                      >
                        {status}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="max-h-[calc(100vh-450px)] min-h-[260px] flex-1 overflow-auto">
                  <table className="w-full min-w-[1100px] border-collapse text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        {['Reference', 'Date', 'Warehouse source', 'Warehouse destination', 'Customer', 'Prepared by', 'Controlled by', 'Status', 'Actions'].map((label) => (
                          <th key={label} className="border-b border-slate-200 px-4 py-3 font-semibold">{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleTransfers.length ? visibleTransfers.map((transfer) => (
                        <tr
                          key={transfer.id}
                          tabIndex={0}
                          onClick={() => setTransferToView(transfer)}
                          onKeyDown={(event) => {
                            if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                              event.preventDefault()
                              setTransferToView(transfer)
                            }
                          }}
                          className={`cursor-pointer border-b focus:outline-none ${getStatusClasses(transfer.status)} hover:brightness-[0.98]`}
                          aria-label={`View details for transfer ${transfer.reference}; current status ${transfer.status}`}
                        >
                          <td className="px-4 py-3 font-semibold text-slate-900">{transfer.reference || '—'}</td>
                          <td className="px-4 py-3 text-slate-600">{transfer.transferDate ? formatOrderDate(transfer.transferDate) : '—'}</td>
                          <td className="px-4 py-3 text-slate-700">{transfer.sourceWarehouse}</td>
                          <td className="px-4 py-3 text-slate-700">{transfer.destinationWarehouse}</td>
                          <td className="px-4 py-3 text-slate-600">{transfer.customerName || '—'}</td>
                          <td className="px-4 py-3 text-slate-600">{transfer.preparedBy || '—'}</td>
                          <td className="px-4 py-3 text-slate-600">{transfer.controlledBy || '—'}</td>
                          <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                            <select
                              value={transfer.status || 'Pending'}
                              onChange={(event) => {
                                event.stopPropagation()
                                handleTransferStatusChange(transfer.reference, event.target.value)
                              }}
                              className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold text-slate-800 outline-none focus:border-sky-600"
                            >
                              {[
                                { value: 'Pending', label: 'A Preparer' },
                                { value: 'Packing', label: 'Encours' },
                                { value: 'Ready', label: 'Preparer' },
                                { value: 'Delivered', label: 'livrer' },
                              ].map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setNoteTransfer(transfer)
                                  setTransferNoteDraft(String(transfer.notes || ''))
                                }}
                                className={`relative inline-flex h-9 w-9 items-center justify-center border bg-white/80 hover:bg-amber-50 ${transfer.notes ? 'border-amber-300 text-amber-700' : 'border-slate-300 text-slate-700 hover:bg-white'}`}
                                title={transfer.notes ? 'Edit note' : 'Add note'}
                                aria-label={`${transfer.notes ? 'Edit' : 'Add'} note for transfer ${transfer.reference}`}
                              >
                                <StickyNote className="h-4 w-4" />
                                {Boolean(transfer.notes) && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />}
                              </button>
                            <button
                              type="button"
                              onClick={() => setTransferToView(transfer)}
                              className="inline-flex h-9 w-9 items-center justify-center border border-slate-300 bg-white/80 text-slate-700 hover:bg-white"
                              title="View transfer details"
                              aria-label={`View details for transfer ${transfer.reference}`}
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                              <button
                                type="button"
                                onClick={() => handlePrintTransferTicket(transfer)}
                                className="inline-flex h-9 w-9 items-center justify-center border border-slate-300 bg-white/80 text-slate-700 hover:bg-white"
                                title="Print transfer e-ticket"
                                aria-label={`Print e-ticket for transfer ${transfer.reference}`}
                              >
                                <Printer className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )) : (
                        <tr>
                          <td colSpan="9" className="px-4 py-10 text-center text-slate-500">No transfers found for the selected filters.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-3">
                  <p className="text-xs text-slate-600">
                    Showing {filteredTransfers.length ? (currentTransferPage - 1) * TRANSFER_PAGE_SIZE + 1 : 0}
                    {' - '}{Math.min(currentTransferPage * TRANSFER_PAGE_SIZE, filteredTransfers.length)} of {filteredTransfers.length} transfers
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTransferPage(Math.max(1, currentTransferPage - 1))}
                      disabled={currentTransferPage <= 1}
                      className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                      aria-label="Previous transfers page"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="min-w-20 text-center text-xs text-slate-600">Page {currentTransferPage} of {transferTotalPages}</span>
                    <button
                      type="button"
                      onClick={() => setTransferPage(Math.min(transferTotalPages, currentTransferPage + 1))}
                      disabled={currentTransferPage >= transferTotalPages}
                      className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                      aria-label="Next transfers page"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {noteTransfer && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => !savingTransferNote && setNoteTransfer(null)}>
                    <section
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="transfer-note-dialog-title"
                      className="w-full max-w-md border border-slate-200 bg-white p-4 shadow-2xl"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <header className="mb-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 id="transfer-note-dialog-title" className="text-base font-bold text-slate-900">Transfer note</h2>
                          <p className="truncate text-sm text-slate-500">{noteTransfer.reference}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => !savingTransferNote && setNoteTransfer(null)}
                          aria-label="Close note dialog"
                          className="inline-flex h-8 w-8 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </header>
                      <form
                        onSubmit={async (event) => {
                          event.preventDefault()
                          if (!noteTransfer?.reference) return
                          if (transferNoteDraft.length > 5000) {
                            setError('Notes must be at most 5,000 characters.')
                            return
                          }
                          setSavingTransferNote(true)
                          try {
                            await handleSaveTransferNote(noteTransfer.reference, transferNoteDraft)
                            setNoteTransfer(null)
                          } catch (err) {
                            setError(err.message || 'Unable to save transfer note')
                          } finally {
                            setSavingTransferNote(false)
                          }
                        }}
                        className="space-y-3"
                      >
                        <label className="block text-sm font-medium text-slate-700">
                          Note
                          <textarea
                            autoFocus
                            value={transferNoteDraft}
                            onChange={(event) => setTransferNoteDraft(event.target.value)}
                            rows={5}
                            maxLength={5000}
                            placeholder="Write a note for this transfer..."
                            className="mt-1 w-full resize-y rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-600"
                          />
                        </label>
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span>{transferNoteDraft.length}/5000</span>
                          <div className="flex gap-2">
                            <button type="button" onClick={() => !savingTransferNote && setNoteTransfer(null)} className="border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700">Cancel</button>
                            <button type="submit" disabled={savingTransferNote} className="bg-sky-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50">
                              {savingTransferNote ? 'Saving...' : 'Save note'}
                              </button>
                            </div>
                          </div>
                      </form>
                    </section>
                  </div>
                )}

                {transferToView && (
                  <OrderDetailsDialog
                    key={transferToView.reference || transferToView.id}
                    order={{
                      ...transferToView,
                      orderNumber: transferToView.reference,
                      warehouseName: transferToView.sourceWarehouse,
                      wilaya: transferToView.destinationWarehouse,
                      createdAt: transferToView.transferDate || transferToView.createdAt,
                    }}
                    onClose={() => setTransferToView(null)}
                    onFetchOrderDetails={handleFetchTransferDetails}
                    onSavePhysicalQuantities={async (doc, physicalQuantities, controlQuantities, employeePrepared, controllerEmployeeId) => {
                      await handleSaveTransferPhysicalQuantities(
                        doc,
                        physicalQuantities,
                        controlQuantities,
                        employeePrepared,
                        controllerEmployeeId,
                      )
                    }}
                    authenticatedEmployeeId={authenticatedEmployeeId}
                    selectedWarehouse={selectedWarehouse || currentUser?.workingWarehouse || ''}
                    warehouses={warehouses}
                    enableDemandTransfer={false}
                    onPrintTicket={handlePrintTransferTicket}
                    warehouseFooter={`${transferToView.sourceWarehouse || 'Source'} → ${transferToView.destinationWarehouse || 'Destination'}`}
                  />
                )}
              </section>
            ) : activeView === 'inventory' ? (
              <>
                <div className="summary-grid grid gap-3 md:grid-cols-3">
                  <div className="summary-card accent-blue rounded-xl border border-slate-200 bg-white p-4 shadow-none">
                    <span className="summary-label">Total items</span>
                    <strong>{inventorySummary.totalItems}</strong>
                    <small>{selectedWarehouse || 'Selected warehouse'}</small>
                  </div>
                  <div className="summary-card accent-amber summary-card-metric rounded-xl border border-slate-200 bg-white p-4 shadow-none">
                    <span className="summary-label">Not matching</span>
                    {isAdmin ? (
                      <button
                        type="button"
                        onClick={toggleRecountList}
                        disabled={!selectedWarehouse}
                        aria-pressed={recountListEnabled}
                        title={recountListEnabled ? 'Recount list is visible on QR scan' : 'Allow recount list'}
                        aria-label={recountListEnabled ? 'Recount list is visible on QR scan' : 'Allow recount list'}
                        className={`absolute right-3 top-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-xl border disabled:cursor-not-allowed disabled:opacity-60 ${
                          recountListEnabled
                            ? 'border-amber-600 bg-amber-500 text-white hover:bg-amber-400'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <ListChecks className="h-4 w-4" />
                      </button>
                    ) : null}
                    <div className="summary-metric-body">
                      <SummaryPercentRing
                        percent={inventorySummary.mismatchedPercent}
                        color="#f59e0b"
                        trackColor="#fef3c7"
                        label="Not matching"
                      />
                      <small>{inventorySummary.mismatchedItems} of {inventorySummary.totalItems} items</small>
                  </div>
                  </div>
                  <div className="summary-card accent-emerald summary-card-metric rounded-xl border border-slate-200 bg-white p-4 shadow-none">
                    <span className="summary-label">Counted</span>
                    {isAdmin ? (
                      <div className="absolute right-3 top-3 z-10 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleCountList('uncounted')}
                          disabled={!selectedWarehouse}
                          aria-pressed={countListUncountedEnabled}
                          title={countListUncountedEnabled ? 'Not counted list is visible on QR scan' : 'Allow not counted list'}
                          aria-label={countListUncountedEnabled ? 'Not counted list is visible on QR scan' : 'Allow not counted list'}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border disabled:cursor-not-allowed disabled:opacity-60 ${
                            countListUncountedEnabled
                              ? 'border-slate-700 bg-slate-800 text-white hover:bg-slate-700'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <CircleOff className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleCountList('employeeUncounted')}
                          disabled={!selectedWarehouse}
                          aria-pressed={countListEmployeeUncountedEnabled}
                          title={countListEmployeeUncountedEnabled ? 'Not counted by me list is visible on QR scan' : 'Allow not counted by me list'}
                          aria-label={countListEmployeeUncountedEnabled ? 'Not counted by me list is visible on QR scan' : 'Allow not counted by me list'}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border disabled:cursor-not-allowed disabled:opacity-60 ${
                            countListEmployeeUncountedEnabled
                              ? 'border-sky-600 bg-sky-600 text-white hover:bg-sky-500'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <UserRound className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleCountList('counted')}
                          disabled={!selectedWarehouse}
                          aria-pressed={countListCountedEnabled}
                          title={countListCountedEnabled ? 'Counted list is visible on QR scan' : 'Allow counted list'}
                          aria-label={countListCountedEnabled ? 'Counted list is visible on QR scan' : 'Allow counted list'}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border disabled:cursor-not-allowed disabled:opacity-60 ${
                            countListCountedEnabled
                              ? 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <ListChecks className="h-4 w-4" />
                        </button>
                      </div>
                    ) : null}
                    <div className="summary-metric-body">
                      <SummaryPercentRing
                        percent={inventorySummary.countedPercent}
                        color="#10b981"
                        trackColor="#d1fae5"
                        label="Counted"
                      />
                      <small>{inventorySummary.countedItems} of {inventorySummary.totalItems} items</small>
                </div>
                      </div>
                    </div>

                <main className="grid gap-4">
                  <section className="w-full border border-slate-200 bg-white p-4 shadow-none">
                    <div className="flex flex-col gap-3 md:flex-row md:items-center">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
                        <input
                          value={query}
                          onChange={(e) => {
                            const nextValue = e.target.value
                            setQuery(nextValue)
                            if (nextValue.trim() || nextValue === '') {
                              searchItems(nextValue)
                            }
                          }}
                          placeholder="Search by SKU, barcode, or item name"
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-11 pr-4 text-base text-slate-900 outline-none ring-0 transition focus:border-sky-500 focus:bg-white"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => searchItems()}
                        disabled={loading}
                          title="Search"
                          aria-label="Search"
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-sky-600 text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {loading ? <RefreshCcw className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setItemFilter((current) => (current === 'mismatched' ? 'all' : 'mismatched'))}
                          title={itemFilter === 'mismatched' ? 'Showing not matching items' : 'Show not matching items'}
                          aria-label={itemFilter === 'mismatched' ? 'Showing not matching items' : 'Show not matching items'}
                          aria-pressed={itemFilter === 'mismatched'}
                          className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border transition ${
                            itemFilter === 'mismatched'
                              ? 'border-red-600 bg-red-600 text-white hover:bg-red-500'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <AlertTriangle className="h-5 w-5" />
                        </button>
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setCountFilterOpen((current) => !current)}
                            title="Filter counted items"
                            aria-label="Filter counted items"
                            aria-expanded={countFilterOpen}
                            aria-pressed={Boolean(countStatus || countedTimesInput.trim())}
                            className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border transition ${
                              countStatus || countedTimesInput.trim()
                                ? 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <ListFilter className="h-5 w-5" />
                          </button>
                          {countFilterOpen ? (
                            <div className="absolute right-0 z-20 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
                              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Counted filter</p>
                              <div className="mt-2 grid gap-1">
                                {[
                                  { value: '', label: 'All items' },
                                  { value: 'counted', label: 'Counted' },
                                  { value: 'uncounted', label: 'Not counted' },
                                ].map((option) => (
                                  <button
                                    key={option.label}
                                    type="button"
                                    onClick={() => {
                                      setCountStatus(option.value)
                                      setCountedTimesInput('')
                                    }}
                                    className={`rounded-lg px-2 py-1.5 text-left text-sm ${
                                      !countedTimesInput.trim() && countStatus === option.value
                                        ? 'bg-emerald-50 font-semibold text-emerald-700'
                                        : 'text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    {option.label}
                                  </button>
                                ))}
                              </div>
                              <label className="mt-3 block text-sm font-medium text-slate-700">
                                Counted times
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  inputMode="numeric"
                                  value={countedTimesInput}
                                  onChange={(event) => {
                                    const nextValue = event.target.value
                                    if (nextValue === '' || /^\d+$/.test(nextValue)) {
                                      setCountedTimesInput(nextValue)
                                      if (nextValue !== '') setCountStatus('')
                                    }
                                  }}
                                  placeholder="Example: 1"
                                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
                                />
                              </label>
                            </div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={handlePrintWarehouseQrLabels}
                          disabled={printingWarehouseQrs || !selectedWarehouse}
                          title={
                            selectedItemIds.size
                              ? `Print QR codes for ${selectedItemIds.size} selected item${selectedItemIds.size === 1 ? '' : 's'}`
                              : (itemFilter === 'mismatched' ? 'Print QR codes for not matching items' : 'Print warehouse QR codes')
                          }
                          aria-label={
                            selectedItemIds.size
                              ? `Print QR codes for ${selectedItemIds.size} selected items`
                              : (itemFilter === 'mismatched' ? 'Print QR codes for not matching items' : 'Print warehouse QR codes')
                          }
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {printingWarehouseQrs ? <RefreshCcw className="h-5 w-5 animate-spin" /> : <QrCode className="h-5 w-5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => systemQuantityImportInputRef.current?.click()}
                          disabled={importingSystemQuantities || !selectedWarehouse}
                          title="Import system quantities from Excel"
                          aria-label="Import system quantities from Excel"
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {importingSystemQuantities ? <RefreshCcw className="h-5 w-5 animate-spin" /> : <FileUp className="h-5 w-5" />}
                        </button>
                        <input
                          ref={systemQuantityImportInputRef}
                          type="file"
                          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                          onChange={handleImportSystemQuantities}
                          className="hidden"
                          aria-label="Choose Excel file for system quantity import"
                        />
                        <button
                          type="button"
                          onClick={handleExportInventoryItems}
                          disabled={exportingItems || !selectedWarehouse}
                          title={
                            selectedItemIds.size
                              ? `Export ${selectedItemIds.size} selected item${selectedItemIds.size === 1 ? '' : 's'}`
                              : (itemFilter === 'mismatched' ? 'Export not matching items' : 'Export all items')
                          }
                          aria-label={
                            selectedItemIds.size
                              ? `Export ${selectedItemIds.size} selected items`
                              : (itemFilter === 'mismatched' ? 'Export not matching items' : 'Export all items')
                          }
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {exportingItems ? <RefreshCcw className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
                      </button>
                    </div>
                      </div>

                    <div
                      ref={inventoryScrollRef}
                      onScroll={handleInventoryScroll}
                      className="mt-5 max-h-[50vh] min-h-[260px] overflow-auto border border-slate-200 sm:max-h-[52vh] lg:max-h-[70vh]"
                    >
                      <table
                        className="inventory-reconciliation-table table-fixed border-collapse text-[14px]"
                        style={{ width: Object.values(inventoryColumnWidths).reduce((sum, width) => sum + width, 0) }}
                      >
                        <colgroup>
                          {Object.entries(inventoryColumnWidths).map(([key, width]) => (
                            <col key={key} style={{ width }} />
                          ))}
                        </colgroup>
                        <thead className="sticky top-0 z-10 bg-slate-100">
                          <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                            <ResizableHeader width={inventoryColumnWidths.select} label="Select" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('select', event)}>
                              <input
                                type="checkbox"
                                checked={items.length > 0 && items.every((item) => selectedItemIds.has(item.id))}
                                ref={(element) => {
                                  if (!element) return
                                  const selectedCount = items.filter((item) => selectedItemIds.has(item.id)).length
                                  element.indeterminate = selectedCount > 0 && selectedCount < items.length
                                }}
                                onChange={toggleSelectAllLoaded}
                                disabled={!items.length}
                                aria-label="Select all loaded items"
                                title="Select all loaded items"
                                className="h-4 w-4 accent-sky-600"
                              />
                            </ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.sku} label="SKU" className="px-3 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('sku', event)}>SKU</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.item} label="Item" className="px-3 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('item', event)}>Item</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.colisage} label="Colisage" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('colisage', event)}>Colisage</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.system} label="System" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('system', event)}>System</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.showroom} label="Showroom" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('showroom', event)}>Showroom</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.depot} label="Depot" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('depot', event)}>Depot</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.total} label="Total" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('total', event)}>Total</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.diff} label="Diff" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('diff', event)}>Diff</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.counted} label="Counted" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('counted', event)}>Counted</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.employee} label="Employee" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('employee', event)}>Employee</ResizableHeader>
                            <ResizableHeader width={inventoryColumnWidths.act} label="Act" className="px-2 py-3 text-left" onResizeStart={(event) => startInventoryColumnResize('act', event)}>Act</ResizableHeader>
                          </tr>
                        </thead>
                        <tbody>
                        {items.length ? items.map((item) => {
                          const savedParts = physicalQuantities[item.id]
                          const fallbackShowroom = Number(item.last_showroom_qty ?? 0)
                          const fallbackDepot = Number(item.last_depot_qty ?? 0)
                          const fallbackTotal = Number(item.last_counted_qty ?? 0)
                          const defaultDepot = fallbackShowroom === 0 && fallbackDepot === 0 && fallbackTotal !== 0
                            ? fallbackTotal
                            : fallbackDepot
                          const showroomValue = (savedParts && typeof savedParts === 'object' ? savedParts.showroom : null) ?? String(fallbackShowroom)
                          const depotValue = (savedParts && typeof savedParts === 'object' ? savedParts.depot : null) ?? String(defaultDepot)
                          const physical = (Number(showroomValue) || 0) + (Number(depotValue) || 0)
                          const systemQty = Number(item.system_qty ?? 0)
                          const diff = physical - systemQty
                          const diffClass = diff !== 0 ? 'px-2 py-1 text-left tabular-nums font-bold text-red-600' : 'px-2 py-1 text-left tabular-nums text-slate-700'

                          return (
                            <tr
                              key={item.id}
                              onClick={() => {
                                setSelectedItem(item)
                                setResult(null)
                                setItemDetailsOpen(true)
                              }}
                              onKeyDown={(event) => {
                                if (event.target === event.currentTarget && event.key === 'Enter') {
                                  event.preventDefault()
                                  setSelectedItem(item)
                                  setResult(null)
                                  setItemDetailsOpen(true)
                                }
                              }}
                              tabIndex={0}
                              aria-label={`View audit log and QR code for ${item.name}`}
                              className={`cursor-pointer border-t border-slate-200 bg-white hover:bg-sky-50 ${selectedItem?.id === item.id ? 'bg-sky-50' : ''} ${selectedItemIds.has(item.id) ? 'bg-sky-50/70' : ''}`}
                            >
                              <td className="px-2 py-1 text-left" onClick={(event) => event.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={selectedItemIds.has(item.id)}
                                  onChange={() => toggleItemSelection(item.id)}
                                  aria-label={`Select ${item.name}`}
                                  className="h-4 w-4 accent-sky-600"
                                />
                              </td>
                              <td className="px-3 py-1 text-slate-600">{displaySku(item)}</td>
                              <td className="truncate px-3 py-1 font-medium leading-snug text-slate-800" title={item.name}>{item.name}</td>
                              <td className="truncate px-2 py-1 text-left tabular-nums whitespace-nowrap text-slate-700">{inventoryColisageLabel(item, systemQty)}</td>
                              <td className="px-2 py-1 text-left tabular-nums text-slate-700">{systemQty}</td>
                              <td className="px-2 py-1" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                  value={showroomValue}
                                  onChange={(e) => setPhysicalQuantities((current) => ({
                                    ...current,
                                    [item.id]: { showroom: e.target.value, depot: depotValue },
                                  }))}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    setSelectedItem(item)
                                      handleReconcile(item, e.currentTarget.value, depotValue)
                                    }
                                  }}
                                  className="h-7 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-left tabular-nums text-slate-900 outline-none focus:border-sky-500 focus:bg-white"
                                  aria-label={`Showroom quantity for ${item.name}`}
                                />
                              </td>
                              <td className="px-2 py-1" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={depotValue}
                                  onChange={(e) => setPhysicalQuantities((current) => ({
                                    ...current,
                                    [item.id]: { showroom: showroomValue, depot: e.target.value },
                                  }))}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault()
                                      setSelectedItem(item)
                                      handleReconcile(item, showroomValue, e.currentTarget.value)
                                    }
                                  }}
                                  className="h-7 w-full rounded-md border border-slate-200 bg-slate-50 px-2 text-left tabular-nums text-slate-900 outline-none focus:border-sky-500 focus:bg-white"
                                  aria-label={`Depot quantity for ${item.name}`}
                                />
                              </td>
                              <td className="px-2 py-1 text-left tabular-nums font-semibold text-slate-900">{physical}</td>
                              <td className={diffClass}>{diff !== 0 ? `${diff > 0 ? '+' : '-'}${Math.abs(diff)}` : '0'}</td>
                              <td className="px-2 py-1 text-left tabular-nums text-slate-700">{Number(item.counted_times ?? 0)}</td>
                              <td className="truncate px-2 py-1 text-slate-700" title={item.last_counted_employee || 'Not counted'}>{item.last_counted_employee || '—'}</td>
                              <td className="px-2 py-1 text-left">
                                <div className="flex items-center gap-1">
                                  {item.recounted ? (
                                    <Check className="h-4 w-4 text-emerald-600" aria-label="Recounted" />
                                  ) : (
                                    <X className="h-4 w-4 text-rose-500" aria-label="Not recounted" />
                                  )}
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      setSelectedItem(item)
                                      handleReconcile(item, showroomValue, depotValue)
                                    }}
                                    disabled={loading || !authenticatedEmployeeId}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sky-600 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
                                    title="Reconcile physical quantity"
                                  >
                                    <PackageSearch className="h-4 w-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )
                        }) : (
                          <tr>
                            <td colSpan={12} className="px-4 py-12 text-center text-sm text-slate-500">No items match your search.</td>
                              </tr>
                        )}
                        {items.length > 0 && (loadingMoreItems || itemsHasMore) && (
                          <tr>
                            <td colSpan={12} className="px-4 py-3 text-center text-sm text-slate-500">
                              {loadingMoreItems ? (
                                <span className="inline-flex items-center gap-2">
                                  <RefreshCcw className="h-4 w-4 animate-spin" />
                                  Loading more items...
                                </span>
                              ) : (
                                'Scroll to load more items'
                              )}
                                  </td>
                                </tr>
                        )}
                            </tbody>
                          </table>
                  </div>
                </section>
                </main>

                {itemDetailsOpen && selectedItem && (
                  <InventoryItemDetailsDialog
                    item={selectedItem}
                    qrValue={qrValue}
                    auditHistory={auditHistory}
                    auditHistoryLoading={auditHistoryLoading}
                    auditHistoryError={auditHistoryError}
                    result={result}
                    onClose={() => setItemDetailsOpen(false)}
                    onPrintLabel={handlePrintLabel}
                  />
                )}
              </>
            ) : (
              <LogisticsOrders
                orderForm={orderForm}
                setOrderForm={setOrderForm}
                orderSearch={orderSearch}
                setOrderSearch={setOrderSearch}
                orderStatusFilter={orderStatusFilter}
                setOrderStatusFilter={setOrderStatusFilter}
                orderWilayaFilter={orderWilayaFilter}
                setOrderWilayaFilter={setOrderWilayaFilter}
                orderWilayaOptions={orderWilayaOptions}
                orderDeliveryFilter={orderDeliveryFilter}
                setOrderDeliveryFilter={setOrderDeliveryFilter}
                deliverySchedule={deliverySchedule}
                filteredOrders={filteredOrders}
                totalPendingOrders={totalPendingOrders}
                totalReadyOrders={totalReadyOrders}
                logisticsStatuses={orderStatuses}
                getStatusClasses={getStatusClasses}
                onStatusChange={handleOrderStatusChange}
                onPrintOrderTicket={handlePrintOrderTicket}
                onSaveOrderNote={handleSaveOrderNote}
                onFetchOrderDetails={handleFetchOrderDetails}
                onSaveOrderPhysicalQuantities={handleSaveOrderPhysicalQuantities}
                authenticatedEmployeeId={authenticatedEmployeeId}
                selectedWarehouse={selectedWarehouse || currentUser?.workingWarehouse || ''}
                warehouses={warehouses}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export default App
