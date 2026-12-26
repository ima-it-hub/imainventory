import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Boxes, Calendar, Check, ChevronDown, Image, MapPin, PackagePlus, Pencil, Plus, Printer, Search, StickyNote, Trash2, X } from 'lucide-react'
import { useToast } from './ToastProvider'

const ASSET_COLUMN_WIDTHS_KEY = 'asset-column-widths'
const DEFAULT_ASSET_COLUMN_WIDTHS = {
  name: 280,
  category: 150,
  quantity: 90,
  place: 170,
  purchase: 150,
  depreciation: 230,
  addition: 190,
  purchaseTotal: 150,
  currentTotal: 150,
  qr: 72,
  status: 160,
  actions: 190,
}

function loadAssetColumnWidths() {
  try {
    const saved = JSON.parse(localStorage.getItem(ASSET_COLUMN_WIDTHS_KEY) || '{}')
    const widths = { ...DEFAULT_ASSET_COLUMN_WIDTHS }
    for (const key of Object.keys(DEFAULT_ASSET_COLUMN_WIDTHS)) {
      const width = Number(saved?.[key])
      if (Number.isFinite(width)) widths[key] = Math.min(800, Math.max(48, Math.round(width)))
    }
    return widths
  } catch {
    return { ...DEFAULT_ASSET_COLUMN_WIDTHS }
  }
}

function AssetResizableHeader({ width, label, className = '', onResizeStart, children }) {
  return (
    <th className={`relative whitespace-nowrap border-b border-slate-200 px-3 py-2 font-semibold ${className}`} style={{ width, minWidth: width, maxWidth: width }}>
      {children || label}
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

const ASSET_FIRST_YEAR = 2025
const ASSET_BASE_YEAR = 2026

function buildAssetYears(maxYear = ASSET_BASE_YEAR) {
  const currentYear = new Date().getFullYear()
  const lastYear = Math.max(ASSET_BASE_YEAR, currentYear + 15, Number(maxYear) || ASSET_BASE_YEAR)
  const years = []
  for (let year = ASSET_FIRST_YEAR; year <= lastYear; year += 1) years.push(year)
  return years
}

function assetCode(asset) {
  return `AST-${String(asset.lineageId || asset.id).padStart(6, '0')}`
}

const currencyFormatter = new Intl.NumberFormat('fr-DZ', {
  style: 'currency',
  currency: 'DZD',
  maximumFractionDigits: 2,
})

function formatCurrency(value) {
  return currencyFormatter.format(Number(value) || 0)
}

function getAssetValue(asset) {
  return (Number(asset.quantity) || 0) * (Number(asset.purchaseValue) || 0)
}

function getAssetCurrentValue(asset, additionAmount = asset.additionAmount) {
  return ((Number(asset.quantity) || 0) * (Number(asset.currentValue) || 0)) + (Number(additionAmount) || 0)
}

function calculateCurrentValue(purchaseValue, depreciationPercentage) {
  const purchase = Number(purchaseValue) || 0
  const percentage = Number(depreciationPercentage) || 0
  return Math.round((purchase - (purchase * percentage) / 100) * 100) / 100
}

function getDepreciationPercentage(purchaseValue, currentValue) {
  const purchase = Number(purchaseValue) || 0
  if (!purchase) return '0'
  return String(Number((((purchase - (Number(currentValue) || 0)) / purchase) * 100).toFixed(2)))
}

function getAssetDepreciationPercentage(asset) {
  if (asset?.depreciationPercentage !== undefined && asset?.depreciationPercentage !== null && asset?.depreciationPercentage !== '') {
    return String(Number(asset.depreciationPercentage))
  }
  return getDepreciationPercentage(asset?.purchaseValue, asset?.currentValue ?? asset?.purchaseValue)
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

const ASSET_STATUS_OPTIONS = [
  'En service',
  'En panne',
  'En maintenance',
  'Hors service',
  'Vendu',
]

const ZERO_VALUE_ASSET_STATUSES = new Set(['Hors service', 'Vendu'])

function getAssetStatusClasses(status) {
  switch (status) {
    case 'En panne':
      return 'border-rose-300 bg-rose-100 text-rose-800'
    case 'En maintenance':
      return 'border-orange-300 bg-orange-100 text-orange-800'
    case 'Hors service':
      return 'border-slate-300 bg-slate-100 text-slate-700'
    case 'Vendu':
      return 'border-violet-300 bg-violet-100 text-violet-800'
    case 'En service':
    default:
      return 'border-emerald-300 bg-emerald-100 text-emerald-800'
  }
}

export default function AssetManagement({ apiUrl }) {
  const toast = useToast()
  const [assetColumnWidths, setAssetColumnWidths] = useState(loadAssetColumnWidths)
  const assetColumnWidthsRef = useRef(loadAssetColumnWidths())
  const [assets, setAssets] = useState([])
  const [categories, setCategories] = useState([])
  const [places, setPlaces] = useState([])
  const [search, setSearch] = useState('')
  const [selectedYear, setSelectedYear] = useState(ASSET_BASE_YEAR)
  const [availableYears, setAvailableYears] = useState(() => buildAssetYears())
  const [selectedCategoryIds, setSelectedCategoryIds] = useState([])
  const [selectedPlaceIds, setSelectedPlaceIds] = useState([])
  const [selectedSubplaceIds, setSelectedSubplaceIds] = useState([])
  const [expandedPlaceIds, setExpandedPlaceIds] = useState([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [activeDialog, setActiveDialog] = useState(null)
  const [categoryName, setCategoryName] = useState('')
  const [placeName, setPlaceName] = useState('')
  const [subplaceDrafts, setSubplaceDrafts] = useState({})
  const [currentValueDrafts, setCurrentValueDrafts] = useState({})
  const [savingCurrentValueId, setSavingCurrentValueId] = useState(null)
  const [additionDrafts, setAdditionDrafts] = useState({})
  const [savingAdditionId, setSavingAdditionId] = useState(null)
  const [noteAsset, setNoteAsset] = useState(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [pictureAsset, setPictureAsset] = useState(null)
  const [pictures, setPictures] = useState([])
  const [picturesLoading, setPicturesLoading] = useState(false)
  const [uploadingPictures, setUploadingPictures] = useState(false)
  const [previewPicture, setPreviewPicture] = useState(null)
  const [form, setForm] = useState({
    name: '',
    categoryId: '',
    quantity: '1',
    placeId: '',
    subplaceId: '',
    purchaseValue: '',
    depreciationPercentage: '0',
    repairStatus: 'En service',
  })

  useEffect(() => {
    if (!error) return undefined
    toast.error(error)
    const timer = setTimeout(() => setError(''), 0)
    return () => clearTimeout(timer)
  }, [error, toast])

  function printAssetQr(asset) {
    const printWindow = window.open('', '_blank', 'width=600,height=760')
    if (!printWindow) {
      setError('Your browser blocked the print window. Please allow pop-ups and try again.')
      return
    }

    const code = assetCode(asset)
    const assetName = escapeHtml(asset.name)
    const payload = JSON.stringify({ type: 'asset', id: asset.id, code })
    const qrImage = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(payload)}`
    printWindow.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>Asset QR - ${code}</title>
          <style>
            * { box-sizing: border-box; }
            body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: Arial, sans-serif; color: #111827; }
            .label { width: 320px; padding: 22px; border: 1px solid #cbd5e1; text-align: center; }
            .code { margin: 0 0 8px; color: #475569; font-size: 13px; font-weight: 700; }
            .name { margin: 0 0 16px; font-size: 19px; overflow-wrap: anywhere; }
            .qr { width: 190px; height: 190px; }
            @media print { body { min-height: initial; } .label { border: 0; } }
          </style>
        </head>
        <body>
          <main class="label">
            <p class="code">${code}</p>
            <h1 class="name">${assetName}</h1>
            <img class="qr" src="${qrImage}" alt="Asset QR code" />
          </main>
          <script>window.onload = function () { window.print(); setTimeout(function () { window.close(); }, 800); };</script>
        </body>
      </html>
    `)
    printWindow.document.close()
  }

  async function request(path, options) {
    const response = await fetch(`${apiUrl}${path}`, options)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Request failed')
    return data
  }

  async function loadData({ silent = false } = {}) {
    if (!silent) setError('')
    try {
      const [assetData, categoryData, placeData] = await Promise.all([
        request(`/api/assets?year=${selectedYear}`),
        request('/api/asset-categories'),
        request('/api/asset-places'),
      ])
      setAssets(assetData.assets || [])
      if (Array.isArray(assetData.years) && assetData.years.length) {
        setAvailableYears(buildAssetYears(Math.max(...assetData.years)))
      }
      setCategories(categoryData.categories || [])
      setPlaces(placeData.places || [])
    } catch (loadError) {
      if (!silent) setError(loadError.message || 'Unable to load asset data')
    }
  }

  useEffect(() => {
    loadData()

    let refreshInProgress = false
    async function refreshData() {
      if (document.hidden || refreshInProgress) return
      refreshInProgress = true
      try {
        await loadData({ silent: true })
      } finally {
        refreshInProgress = false
      }
    }

    function handleVisibilityChange() {
      if (!document.hidden) refreshData()
    }

    const intervalId = window.setInterval(refreshData, 60000)
    window.addEventListener('focus', refreshData)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refreshData)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [selectedYear])

  const filteredAssets = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    const categoryIdSet = new Set(selectedCategoryIds.map(Number))
    const placeIdSet = new Set(selectedPlaceIds.map(Number))
    const subplaceIdSet = new Set(selectedSubplaceIds.map(Number))
    return assets.filter((asset) => {
      if (categoryIdSet.size && !categoryIdSet.has(Number(asset.categoryId))) return false
      if (placeIdSet.size || subplaceIdSet.size) {
        const matchesPlace = placeIdSet.has(Number(asset.placeId))
        const matchesSubplace = asset.subplaceId != null && subplaceIdSet.has(Number(asset.subplaceId))
        if (!matchesPlace && !matchesSubplace) return false
      }
      if (!term) return true
      return [asset.name, asset.categoryName, asset.placeName, asset.subplaceName, assetCode(asset)]
        .some((value) => String(value || '').toLocaleLowerCase().includes(term))
    })
  }, [assets, search, selectedCategoryIds, selectedPlaceIds, selectedSubplaceIds])

  const selectedPlaceSubplaces = useMemo(() => {
    const place = places.find((item) => Number(item.id) === Number(form.placeId))
    return place?.subplaces || []
  }, [places, form.placeId])

  const totalValue = filteredAssets.reduce((sum, asset) => sum + getAssetValue(asset), 0)
  const totalCurrentValue = filteredAssets.reduce((sum, asset) => sum + getAssetCurrentValue(asset), 0)
  const totalDepreciationAmount = filteredAssets.reduce((sum, asset) => (
    sum + getAssetValue(asset) - ((Number(asset.quantity) || 0) * (Number(asset.currentValue) || 0))
  ), 0)
  const totalAdditionAmount = filteredAssets.reduce((sum, asset) => sum + (Number(asset.additionAmount) || 0), 0)
  const hasRowFilters = selectedCategoryIds.length > 0 || selectedPlaceIds.length > 0 || selectedSubplaceIds.length > 0
  const selectedFilterLabel = [
    selectedCategoryIds.length
      ? `${selectedCategoryIds.length} categor${selectedCategoryIds.length === 1 ? 'y' : 'ies'}`
      : null,
    selectedPlaceIds.length
      ? `${selectedPlaceIds.length} place${selectedPlaceIds.length === 1 ? '' : 's'}`
      : null,
    selectedSubplaceIds.length
      ? `${selectedSubplaceIds.length} subplace${selectedSubplaceIds.length === 1 ? '' : 's'}`
      : null,
  ].filter(Boolean).join(' · ')

  function startAssetColumnResize(columnKey, event) {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = assetColumnWidthsRef.current[columnKey] || DEFAULT_ASSET_COLUMN_WIDTHS[columnKey] || 80
    let latestWidth = startWidth
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    function onMove(moveEvent) {
      latestWidth = Math.min(800, Math.max(48, Math.round(startWidth + (moveEvent.clientX - startX))))
      setAssetColumnWidths((current) => {
        const next = { ...current, [columnKey]: latestWidth }
        assetColumnWidthsRef.current = next
        return next
      })
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      const next = { ...assetColumnWidthsRef.current, [columnKey]: latestWidth }
      assetColumnWidthsRef.current = next
      localStorage.setItem(ASSET_COLUMN_WIDTHS_KEY, JSON.stringify(next))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function toggleCategoryFilter(categoryId) {
    const numericId = Number(categoryId)
    setSelectedCategoryIds((current) => (
      current.some((id) => Number(id) === numericId)
        ? current.filter((id) => Number(id) !== numericId)
        : [...current, categoryId]
    ))
  }

  function togglePlaceFilter(placeId) {
    const numericId = Number(placeId)
    const place = places.find((item) => Number(item.id) === numericId)
    const subplaceIds = (place?.subplaces || []).map((subplace) => Number(subplace.id))

    setSelectedPlaceIds((current) => (
      current.some((id) => Number(id) === numericId)
        ? current.filter((id) => Number(id) !== numericId)
        : [...current, placeId]
    ))
    if (subplaceIds.length) {
      setSelectedSubplaceIds((current) => current.filter((id) => !subplaceIds.includes(Number(id))))
    }
  }

  function toggleSubplaceFilter(placeId, subplaceId) {
    const numericPlaceId = Number(placeId)
    const numericSubplaceId = Number(subplaceId)
    setSelectedPlaceIds((current) => current.filter((id) => Number(id) !== numericPlaceId))
    setSelectedSubplaceIds((current) => (
      current.some((id) => Number(id) === numericSubplaceId)
        ? current.filter((id) => Number(id) !== numericSubplaceId)
        : [...current, subplaceId]
    ))
  }

  function handlePlaceRowClick(placeId) {
    const numericId = Number(placeId)
    const place = places.find((item) => Number(item.id) === numericId)
    const hasSubplaces = (place?.subplaces || []).length > 0

    if (hasSubplaces) {
      setExpandedPlaceIds((current) => (
        current.some((id) => Number(id) === numericId)
          ? current.filter((id) => Number(id) !== numericId)
          : [...current, placeId]
      ))
      return
    }

    togglePlaceFilter(placeId)
  }

  function clearPlaceFilters() {
    setSelectedPlaceIds([])
    setSelectedSubplaceIds([])
    setExpandedPlaceIds([])
  }

  function summarizeBy(idKey, nameKey, source) {
    const totals = new Map()
    for (const asset of assets) {
      const id = asset[idKey]
      if (id == null) continue
      const current = totals.get(id) || {
        id,
        name: asset[nameKey],
        assetCount: 0,
        quantity: 0,
        value: 0,
        currentValue: 0,
      }
      current.assetCount += 1
      current.quantity += Number(asset.quantity) || 0
      current.value += getAssetValue(asset)
      current.currentValue += getAssetCurrentValue(asset)
      totals.set(id, current)
    }
    return source.map((item) => totals.get(item.id) || {
      id: item.id,
      name: item.name,
      assetCount: 0,
      quantity: 0,
      value: 0,
      currentValue: 0,
    })
  }

  const categoryTotals = summarizeBy('categoryId', 'categoryName', categories)
  const placeTotals = useMemo(() => {
    const totals = summarizeBy('placeId', 'placeName', places)
    return totals.map((placeTotal) => {
      const place = places.find((item) => Number(item.id) === Number(placeTotal.id))
      const subplaces = summarizeBy('subplaceId', 'subplaceName', place?.subplaces || [])
      return { ...placeTotal, subplaces }
    })
  }, [assets, places])

  function resetForm() {
    setForm({ name: '', categoryId: '', quantity: '1', placeId: '', subplaceId: '', purchaseValue: '', depreciationPercentage: '0', repairStatus: 'En service' })
    setEditingId(null)
    setActiveDialog(null)
  }

  function startEdit(asset) {
    setEditingId(asset.id)
    setForm({
      name: asset.name,
      categoryId: String(asset.categoryId),
      quantity: String(asset.quantity),
      placeId: String(asset.placeId),
      subplaceId: asset.subplaceId ? String(asset.subplaceId) : '',
      purchaseValue: String(asset.purchaseValue),
      depreciationPercentage: getAssetDepreciationPercentage(asset),
      repairStatus: asset.repairStatus || 'En service',
    })
    setError('')
    setActiveDialog('asset')
  }

  async function saveAsset(event) {
    event.preventDefault()
    if (!form.name.trim() || !form.categoryId || !form.placeId) {
      setError('Enter an asset name and select a category and place.')
      return
    }

    const { depreciationPercentage: enteredPercentage, ...assetFields } = form
    const depreciationPercentage = enteredPercentage === '' ? NaN : Number(enteredPercentage)
    const payload = {
      ...assetFields,
      categoryId: Number(form.categoryId),
      placeId: Number(form.placeId),
      subplaceId: form.subplaceId ? Number(form.subplaceId) : null,
      quantity: Number(form.quantity),
      purchaseValue: Number(form.purchaseValue),
      currentValue: calculateCurrentValue(form.purchaseValue, depreciationPercentage),
      depreciationPercentage,
      repairStatus: form.repairStatus,
    }
    if (!Number.isFinite(payload.quantity) || payload.quantity < 0
      || !Number.isFinite(payload.purchaseValue) || payload.purchaseValue < 0
      || !Number.isFinite(depreciationPercentage)
      || depreciationPercentage < 0 || depreciationPercentage > 100) {
      setError('Quantity and purchase value must be non-negative, and depreciation must be between 0% and 100%.')
      return
    }

    setSaving(true)
    setError('')
    try {
      const path = editingId ? `/api/assets/${editingId}` : '/api/assets'
      await request(path, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, year: selectedYear }),
      })
      resetForm()
      await loadData()
    } catch (saveError) {
      setError(saveError.message || 'Unable to save asset')
    } finally {
      setSaving(false)
    }
  }

  async function deleteAsset(asset) {
    if (!window.confirm(`Delete ${asset.name}?`)) return
    setError('')
    try {
      await request(`/api/assets/${asset.id}`, { method: 'DELETE' })
      await loadData()
    } catch (deleteError) {
      setError(deleteError.message || 'Unable to delete asset')
    }
  }

  async function saveAddition(asset) {
    const enteredAmount = additionDrafts[asset.id] ?? String(asset.additionAmount ?? 0)
    const additionAmount = enteredAmount === '' ? NaN : Number(enteredAmount)
    if (!Number.isFinite(additionAmount) || additionAmount < 0) {
      setError('Addition amount must be a non-negative number.')
      return
    }

    setSavingAdditionId(asset.id)
    setError('')
    try {
      const data = await request(`/api/assets/${asset.id}/addition`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ additionAmount }),
      })
      setAssets((current) => current.map((item) => (
        item.id === asset.id ? { ...item, ...data.asset } : item
      )))
      setAdditionDrafts((current) => {
        const next = { ...current }
        delete next[asset.id]
        return next
      })
    } catch (saveError) {
      setError(saveError.message || 'Unable to save addition amount')
    } finally {
      setSavingAdditionId(null)
    }
  }

  async function saveCurrentValue(asset) {
    const enteredPercentage = currentValueDrafts[asset.id]
      ?? getAssetDepreciationPercentage(asset)
    const depreciationPercentage = enteredPercentage === '' ? NaN : Number(enteredPercentage)
    if (!Number.isFinite(depreciationPercentage) || depreciationPercentage < 0 || depreciationPercentage > 100) {
      setError('Depreciation must be between 0% and 100%.')
      return
    }
    const currentValue = calculateCurrentValue(asset.purchaseValue, depreciationPercentage)

    setSavingCurrentValueId(asset.id)
    setError('')
    try {
      const data = await request(`/api/assets/${asset.id}/current-value`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentValue, depreciationPercentage }),
      })
      setAssets((current) => current.map((item) => (
        item.id === asset.id ? { ...item, ...data.asset } : item
      )))
      setCurrentValueDrafts((current) => {
        const next = { ...current }
        delete next[asset.id]
        return next
      })
    } catch (saveError) {
      setError(saveError.message || 'Unable to save current value')
    } finally {
      setSavingCurrentValueId(null)
    }
  }

  function openNoteDialog(asset) {
    setNoteAsset(asset)
    setNoteDraft(String(asset.notes || ''))
    setError('')
  }

  function closeNoteDialog() {
    setNoteAsset(null)
    setNoteDraft('')
    setSavingNote(false)
  }

  async function saveAssetNote(event) {
    event.preventDefault()
    if (!noteAsset) return
    if (noteDraft.length > 5000) {
      setError('Notes must be at most 5,000 characters.')
      return
    }

    setSavingNote(true)
    setError('')
    try {
      const data = await request(`/api/assets/${noteAsset.id}/notes`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: noteDraft }),
      })
      setAssets((current) => current.map((item) => (
        item.id === noteAsset.id ? { ...item, notes: data.asset.notes } : item
      )))
      closeNoteDialog()
    } catch (saveError) {
      setError(saveError.message || 'Unable to save asset note')
    } finally {
      setSavingNote(false)
    }
  }

  async function openPictureDialog(asset) {
    setPictureAsset(asset)
    setPreviewPicture(null)
    setPictures([])
    setPicturesLoading(true)
    setError('')
    try {
      const data = await request(`/api/assets/${asset.id}/pictures`)
      setPictures(data.pictures || [])
    } catch (loadError) {
      setError(loadError.message || 'Unable to load asset pictures')
    } finally {
      setPicturesLoading(false)
    }
  }

  function closePictureDialog() {
    setPictureAsset(null)
    setPictures([])
    setPreviewPicture(null)
    setUploadingPictures(false)
  }

  async function uploadAssetPictures(event) {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!pictureAsset || !files.length) return
    setUploadingPictures(true)
    setError('')
    try {
      const formData = new FormData()
      files.forEach((file) => formData.append('pictures', file))
      const data = await request(`/api/assets/${pictureAsset.id}/pictures`, {
        method: 'POST',
        body: formData,
      })
      const uploaded = data.pictures || []
      setPictures((current) => [...uploaded, ...current])
      setAssets((current) => current.map((item) => (
        Number(item.lineageId || item.id) === Number(pictureAsset.lineageId || pictureAsset.id)
          ? { ...item, pictureCount: (Number(item.pictureCount) || 0) + uploaded.length }
          : item
      )))
    } catch (uploadError) {
      setError(uploadError.message || 'Unable to upload pictures')
    } finally {
      setUploadingPictures(false)
    }
  }

  async function deleteAssetPicture(picture) {
    if (!window.confirm('Delete this picture?')) return
    setError('')
    try {
      await request(`/api/asset-pictures/${picture.id}`, { method: 'DELETE' })
      setPictures((current) => current.filter((item) => item.id !== picture.id))
      if (previewPicture?.id === picture.id) setPreviewPicture(null)
      setAssets((current) => current.map((item) => (
        Number(item.lineageId || item.id) === Number(pictureAsset.lineageId || pictureAsset.id)
          ? { ...item, pictureCount: Math.max(0, (Number(item.pictureCount) || 0) - 1) }
          : item
      )))
    } catch (deleteError) {
      setError(deleteError.message || 'Unable to delete picture')
    }
  }

  async function saveRepairStatus(asset, repairStatus) {
    setError('')
    try {
      const data = await request(`/api/assets/${asset.id}/repair-status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repairStatus }),
      })
      setAssets((current) => current.map((item) => (
        item.id === asset.id ? { ...item, ...data.asset } : item
      )))
      setCurrentValueDrafts((current) => {
        const next = { ...current }
        delete next[asset.id]
        return next
      })
    } catch (statusError) {
      setError(statusError.message || 'Unable to update asset status')
    }
  }

  async function addLookup(kind, event) {
    event.preventDefault()
    const isCategory = kind === 'category'
    const value = isCategory ? categoryName : placeName
    if (!value.trim()) return
    setError('')
    try {
      await request(`/api/asset-${isCategory ? 'categories' : 'places'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: value.trim() }),
      })
      if (isCategory) setCategoryName('')
      else setPlaceName('')
      await loadData()
    } catch (addError) {
      setError(addError.message || `Unable to add ${kind}`)
    }
  }

  async function addSubplace(place, event) {
    event.preventDefault()
    const value = String(subplaceDrafts[place.id] || '').trim()
    if (!value) return
    setError('')
    try {
      await request(`/api/asset-places/${place.id}/subplaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: value }),
      })
      setSubplaceDrafts((current) => ({ ...current, [place.id]: '' }))
      await loadData()
    } catch (addError) {
      setError(addError.message || 'Unable to add subplace')
    }
  }

  async function deleteLookup(kind, item) {
    const isCategory = kind === 'category'
    setError('')
    try {
      await request(`/api/asset-${isCategory ? 'categories' : 'places'}/${item.id}`, { method: 'DELETE' })
      await loadData()
    } catch (deleteError) {
      setError(deleteError.message || `Unable to delete ${kind}`)
    }
  }

  async function deleteSubplace(subplace) {
    setError('')
    try {
      await request(`/api/asset-subplaces/${subplace.id}`, { method: 'DELETE' })
      await loadData()
    } catch (deleteError) {
      setError(deleteError.message || 'Unable to delete subplace')
    }
  }

  return (
    <section className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <div className="summary-card accent-blue border border-slate-200 bg-white p-4">
          <span className="summary-label">Assets</span>
          <strong>{filteredAssets.length}</strong>
          <small>
            {hasRowFilters ? selectedFilterLabel || 'Filtered selection' : 'Registered asset records'}
          </small>
        </div>
        <div className="summary-card accent-emerald border border-slate-200 bg-white p-4">
          <span className="summary-label">Total purchase value</span>
          <strong className="text-lg">{formatCurrency(totalValue)}</strong>
          <small>Quantity × purchase value</small>
        </div>
        <div className="summary-card accent-amber border border-slate-200 bg-white p-4">
          <span className="summary-label">Total depreciation</span>
          <strong className="text-lg">{formatCurrency(totalDepreciationAmount)}</strong>
          <small>Purchase value minus current value</small>
        </div>
        <div className="summary-card accent-amber border border-slate-200 bg-white p-4">
          <span className="summary-label">Total addition</span>
          <strong className="text-lg">{formatCurrency(totalAdditionAmount)}</strong>
          <small>Added amounts for this year</small>
        </div>
        <div className="summary-card accent-sky border border-slate-200 bg-white p-4">
          <span className="summary-label">Total current value</span>
          <strong className="text-lg">{formatCurrency(totalCurrentValue)}</strong>
          <small>Quantity × current value</small>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Calendar className="h-4 w-4 text-slate-500" />
          Year
          <select
            value={selectedYear}
            onChange={(event) => {
              setSelectedYear(Number(event.target.value))
              setCurrentValueDrafts({})
            }}
            aria-label="Asset year"
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-sky-600"
          >
            {availableYears.map((year) => (
              <option key={year} value={year}>{year}</option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => { resetForm(); setActiveDialog('asset') }} disabled={!categories.length || !places.length} className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50">
          <PackagePlus className="h-4 w-4" />Add asset
        </button>
        <button type="button" onClick={() => { setCategoryName(''); setError(''); setActiveDialog('categories') }} className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          <Plus className="h-4 w-4" />Manage categories
        </button>
        <button type="button" onClick={() => { setPlaceName(''); setSubplaceDrafts({}); setError(''); setActiveDialog('places') }} className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          <Plus className="h-4 w-4" />Manage places
        </button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Boxes className="h-4 w-4 text-sky-700" />
              <h2 className="text-sm font-bold text-slate-900">Value by category</h2>
            </div>
            {selectedCategoryIds.length > 0 && (
              <button type="button" onClick={() => setSelectedCategoryIds([])} className="text-xs font-semibold text-sky-700 hover:underline">
                Clear
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Category</th><th>Assets</th><th className="text-right">Purchase value</th><th className="text-right">Current value</th></tr></thead>
              <tbody>
                {categoryTotals.map((item) => {
                  const isSelected = selectedCategoryIds.some((id) => Number(id) === Number(item.id))
                  return (
                    <tr
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      onClick={() => toggleCategoryFilter(item.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          toggleCategoryFilter(item.id)
                        }
                      }}
                      className={`cursor-pointer border-t border-slate-100 transition-colors ${isSelected ? 'bg-sky-50' : 'hover:bg-slate-50'}`}
                    >
                      <td className={`py-2 font-medium ${isSelected ? 'text-sky-800' : 'text-slate-800'}`}>{item.name}</td>
                      <td className="text-slate-600">{item.assetCount}</td>
                      <td className="text-right text-slate-700">{formatCurrency(item.value)}</td>
                      <td className="text-right text-slate-700">{formatCurrency(item.currentValue)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!categoryTotals.length && <p className="py-4 text-sm text-slate-500">No categories yet.</p>}
          </div>
        </section>

        <section className="border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-emerald-700" />
              <h2 className="text-sm font-bold text-slate-900">Value by place</h2>
            </div>
            {(selectedPlaceIds.length > 0 || selectedSubplaceIds.length > 0) && (
              <button type="button" onClick={clearPlaceFilters} className="text-xs font-semibold text-emerald-700 hover:underline">
                Clear
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Place</th><th>Assets</th><th className="text-right">Purchase value</th><th className="text-right">Current value</th></tr></thead>
              <tbody>
                {placeTotals.map((item) => {
                  const hasSubplaces = (item.subplaces || []).length > 0
                  const isExpanded = expandedPlaceIds.some((id) => Number(id) === Number(item.id))
                  const isPlaceSelected = selectedPlaceIds.some((id) => Number(id) === Number(item.id))
                  const selectedSubplaceCount = (item.subplaces || []).filter((subplace) => (
                    selectedSubplaceIds.some((id) => Number(id) === Number(subplace.id))
                  )).length
                  const isSelected = isPlaceSelected || selectedSubplaceCount > 0

                  return (
                    <Fragment key={item.id}>
                      <tr
                        role="button"
                        tabIndex={0}
                        aria-expanded={hasSubplaces ? isExpanded : undefined}
                        aria-pressed={isSelected}
                        onClick={() => handlePlaceRowClick(item.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            handlePlaceRowClick(item.id)
                          }
                        }}
                        className={`cursor-pointer border-t border-slate-100 transition-colors ${isSelected ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}
                      >
                        <td className={`py-2 font-medium ${isSelected ? 'text-emerald-800' : 'text-slate-800'}`}>
                          <span className="inline-flex items-center gap-1.5">
                            {hasSubplaces ? (
                              <ChevronDown className={`h-3.5 w-3.5 flex-shrink-0 text-slate-500 transition-transform ${isExpanded ? '' : '-rotate-90'}`} />
                            ) : (
                              <span className="inline-block w-3.5" />
                            )}
                            <span>
                              {item.name}
                              {selectedSubplaceCount > 0 ? (
                                <span className="ml-1 text-xs font-normal text-emerald-700">({selectedSubplaceCount} subplace{selectedSubplaceCount === 1 ? '' : 's'})</span>
                              ) : null}
                            </span>
                          </span>
                        </td>
                        <td className="text-slate-600">{item.assetCount}</td>
                        <td className="text-right text-slate-700">{formatCurrency(item.value)}</td>
                        <td className="text-right text-slate-700">{formatCurrency(item.currentValue)}</td>
                      </tr>
                      {hasSubplaces && isExpanded ? (
                        <>
                          <tr
                            role="button"
                            tabIndex={0}
                            aria-pressed={isPlaceSelected}
                            onClick={() => togglePlaceFilter(item.id)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault()
                                togglePlaceFilter(item.id)
                              }
                            }}
                            className={`cursor-pointer border-t border-slate-50 transition-colors ${isPlaceSelected ? 'bg-emerald-50/80' : 'bg-slate-50/70 hover:bg-slate-100'}`}
                          >
                            <td className={`py-2 pl-8 text-sm ${isPlaceSelected ? 'font-semibold text-emerald-800' : 'text-slate-600'}`}>All at {item.name}</td>
                            <td className="text-slate-500">{item.assetCount}</td>
                            <td className="text-right text-slate-600">{formatCurrency(item.value)}</td>
                            <td className="text-right text-slate-600">{formatCurrency(item.currentValue)}</td>
                          </tr>
                          {item.subplaces.map((subplace) => {
                            const isSubplaceSelected = selectedSubplaceIds.some((id) => Number(id) === Number(subplace.id))
                            return (
                              <tr
                                key={subplace.id}
                                role="button"
                                tabIndex={0}
                                aria-pressed={isSubplaceSelected}
                                onClick={() => toggleSubplaceFilter(item.id, subplace.id)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault()
                                    toggleSubplaceFilter(item.id, subplace.id)
                                  }
                                }}
                                className={`cursor-pointer border-t border-slate-50 transition-colors ${isSubplaceSelected ? 'bg-emerald-50/80' : 'bg-slate-50/70 hover:bg-slate-100'}`}
                              >
                                <td className={`py-2 pl-8 text-sm ${isSubplaceSelected ? 'font-semibold text-emerald-800' : 'text-slate-600'}`}>{subplace.name}</td>
                                <td className="text-slate-500">{subplace.assetCount}</td>
                                <td className="text-right text-slate-600">{formatCurrency(subplace.value)}</td>
                                <td className="text-right text-slate-600">{formatCurrency(subplace.currentValue)}</td>
                              </tr>
                            )
                          })}
                        </>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {!placeTotals.length && <p className="py-4 text-sm text-slate-500">No places yet.</p>}
          </div>
        </section>
      </div>

      <section className="border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-bold text-slate-900">Assets {selectedYear}</h2>
          <div className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search assets, categories, places" className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm" />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table
            className="table-fixed border-collapse text-left text-sm"
            style={{ width: Object.values(assetColumnWidths).reduce((sum, width) => sum + width, 0) }}
          >
            <colgroup>
              {Object.entries(assetColumnWidths).map(([key, width]) => (
                <col key={key} style={{ width }} />
              ))}
            </colgroup>
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <AssetResizableHeader width={assetColumnWidths.name} label="Asset" onResizeStart={(event) => startAssetColumnResize('name', event)} />
                <AssetResizableHeader width={assetColumnWidths.category} label="Category" onResizeStart={(event) => startAssetColumnResize('category', event)} />
                <AssetResizableHeader width={assetColumnWidths.quantity} label="Quantity" onResizeStart={(event) => startAssetColumnResize('quantity', event)} />
                <AssetResizableHeader width={assetColumnWidths.place} label="Place" onResizeStart={(event) => startAssetColumnResize('place', event)} />
                <AssetResizableHeader width={assetColumnWidths.purchase} label="Unit purchase value" onResizeStart={(event) => startAssetColumnResize('purchase', event)} />
                <AssetResizableHeader width={assetColumnWidths.depreciation} label="Depreciation (%)" onResizeStart={(event) => startAssetColumnResize('depreciation', event)} />
                <AssetResizableHeader width={assetColumnWidths.addition} label="Addition" onResizeStart={(event) => startAssetColumnResize('addition', event)} />
                <AssetResizableHeader width={assetColumnWidths.purchaseTotal} label="Purchase total" onResizeStart={(event) => startAssetColumnResize('purchaseTotal', event)} />
                <AssetResizableHeader width={assetColumnWidths.currentTotal} label="Current total" onResizeStart={(event) => startAssetColumnResize('currentTotal', event)} />
                <AssetResizableHeader width={assetColumnWidths.qr} label="QR" onResizeStart={(event) => startAssetColumnResize('qr', event)} />
                <AssetResizableHeader width={assetColumnWidths.status} label="Status" onResizeStart={(event) => startAssetColumnResize('status', event)} />
                <AssetResizableHeader width={assetColumnWidths.actions} label="Actions" onResizeStart={(event) => startAssetColumnResize('actions', event)} />
              </tr>
            </thead>
            <tbody>
              {filteredAssets.map((asset) => (
                <tr key={asset.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="overflow-hidden px-3 py-3">
                    <div className="truncate whitespace-nowrap font-semibold text-slate-900" title={asset.name}>{asset.name}</div>
                    <div className="truncate whitespace-nowrap text-xs text-slate-500" title={assetCode(asset)}>{assetCode(asset)}</div>
                  </td>
                  <td className="truncate whitespace-nowrap px-3 py-3 text-slate-700" title={asset.categoryName}>{asset.categoryName}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-slate-700">{Number(asset.quantity).toLocaleString()}</td>
                  <td className="px-3 py-3 text-slate-700">
                    <div className="truncate whitespace-nowrap" title={asset.placeName}>{asset.placeName}</div>
                    {asset.subplaceName ? <div className="truncate whitespace-nowrap text-xs text-slate-500" title={asset.subplaceName}>{asset.subplaceName}</div> : null}
                  </td>
                  <td className="px-3 py-3 text-slate-700">{formatCurrency(asset.purchaseValue)}</td>
                  <td className="px-3 py-2">
                    <div className="flex min-w-36 items-center gap-1">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        disabled={ZERO_VALUE_ASSET_STATUSES.has(asset.repairStatus)}
                        value={currentValueDrafts[asset.id] ?? getAssetDepreciationPercentage(asset)}
                        onChange={(event) => setCurrentValueDrafts((current) => ({ ...current, [asset.id]: event.target.value }))}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            saveCurrentValue(asset)
                          }
                        }}
                        aria-label={`Depreciation percentage for ${asset.name}`}
                        className="w-28 min-w-0 rounded-md border border-slate-300 px-2 py-2 text-sm text-slate-900 outline-none focus:border-sky-600 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                      />
                      <span className="text-xs text-slate-500">%</span>
                      <button
                        type="button"
                        onClick={() => saveCurrentValue(asset)}
                        disabled={savingCurrentValueId === asset.id || currentValueDrafts[asset.id] === undefined || ZERO_VALUE_ASSET_STATUSES.has(asset.repairStatus)}
                        title="Save depreciation percentage"
                        aria-label={`Save depreciation percentage for ${asset.name}`}
                        className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center border border-sky-200 text-sky-700 hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">Current: {formatCurrency(calculateCurrentValue(asset.purchaseValue, currentValueDrafts[asset.id] ?? getAssetDepreciationPercentage(asset)))}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex min-w-36 items-center gap-1">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={additionDrafts[asset.id] ?? String(asset.additionAmount ?? 0)}
                        onChange={(event) => setAdditionDrafts((current) => ({ ...current, [asset.id]: event.target.value }))}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            saveAddition(asset)
                          }
                        }}
                        aria-label={`Addition amount for ${asset.name}`}
                        className="w-28 min-w-0 rounded-md border border-slate-300 px-2 py-2 text-sm text-slate-900 outline-none focus:border-sky-600"
                      />
                      <button
                        type="button"
                        onClick={() => saveAddition(asset)}
                        disabled={savingAdditionId === asset.id || additionDrafts[asset.id] === undefined}
                        title="Save addition amount"
                        aria-label={`Save addition amount for ${asset.name}`}
                        className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center border border-sky-200 text-sky-700 hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-medium text-slate-900">{formatCurrency(getAssetValue(asset))}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-medium text-slate-900">{formatCurrency(getAssetCurrentValue(asset, additionDrafts[asset.id] ?? asset.additionAmount))}</td>
                  <td className="px-3 py-3"><button type="button" onClick={() => printAssetQr(asset)} title={`Print QR for ${asset.name}`} aria-label={`Print QR for ${asset.name}`} className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 text-slate-700 hover:bg-slate-100"><Printer className="h-4 w-4" /></button></td>
                  <td className="px-3 py-3">
                    <select
                      value={asset.repairStatus || 'En service'}
                      onChange={(event) => saveRepairStatus(asset, event.target.value)}
                      aria-label={`Status for ${asset.name}`}
                      className={`rounded-md border px-2 py-1.5 text-sm font-semibold outline-none focus:ring-2 focus:ring-slate-400 ${getAssetStatusClasses(asset.repairStatus)}`}
                    >
                      {ASSET_STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => openPictureDialog(asset)}
                        title="View pictures"
                        aria-label={`View pictures for ${asset.name}`}
                        className={`relative inline-flex h-9 w-9 items-center justify-center border hover:bg-sky-50 ${asset.pictureCount ? 'border-sky-300 text-sky-700' : 'border-slate-200 text-slate-700 hover:bg-slate-100'}`}
                      >
                        <Image className="h-4 w-4" />
                        {Number(asset.pictureCount) > 0 ? (
                          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-sky-600 px-1 text-center text-[9px] font-bold leading-4 text-white">
                            {asset.pictureCount > 9 ? '9+' : asset.pictureCount}
                          </span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => openNoteDialog(asset)}
                        title={asset.notes ? 'Edit note' : 'Add note'}
                        aria-label={`${asset.notes ? 'Edit' : 'Add'} note for ${asset.name}`}
                        className={`relative inline-flex h-9 w-9 items-center justify-center border hover:bg-amber-50 ${asset.notes ? 'border-amber-300 text-amber-700' : 'border-slate-200 text-slate-700 hover:bg-slate-100'}`}
                      >
                        <StickyNote className="h-4 w-4" />
                        {Boolean(asset.notes) && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />}
                      </button>
                      <button type="button" onClick={() => startEdit(asset)} aria-label={`Edit ${asset.name}`} className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 text-slate-700 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                      <button type="button" onClick={() => deleteAsset(asset)} aria-label={`Delete ${asset.name}`} className="inline-flex h-9 w-9 items-center justify-center border border-rose-200 text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {!filteredAssets.length && (
                <tr>
                  <td colSpan="12" className="px-3 py-10 text-center text-slate-500 whitespace-nowrap">
                    {assets.length
                      ? (hasRowFilters || search.trim()
                        ? 'No assets match the current filters.'
                        : 'No assets match your search.')
                      : 'No assets have been added yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {pictureAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={closePictureDialog}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="asset-pictures-dialog-title"
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden border border-slate-200 bg-white p-4 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="asset-pictures-dialog-title" className="text-base font-bold text-slate-900">Asset pictures</h2>
                <p className="truncate text-sm text-slate-500">{pictureAsset.name}</p>
              </div>
              <button
                type="button"
                onClick={closePictureDialog}
                aria-label="Close pictures dialog"
                className="inline-flex h-8 w-8 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-sky-700 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-800">
                <Plus className="h-4 w-4" />
                {uploadingPictures ? 'Uploading...' : 'Add pictures'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  disabled={uploadingPictures}
                  onChange={uploadAssetPictures}
                  className="hidden"
                />
              </label>
              <p className="text-xs text-slate-500">{pictures.length} picture{pictures.length === 1 ? '' : 's'}</p>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {picturesLoading ? (
                <p className="py-10 text-center text-sm text-slate-500">Loading pictures...</p>
              ) : pictures.length ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {pictures.map((picture) => (
                    <figure key={picture.id} className="group relative overflow-hidden border border-slate-200 bg-slate-50">
                      <button type="button" onClick={() => setPreviewPicture(picture)} className="block w-full">
                        <img src={picture.url} alt={picture.originalName || pictureAsset.name} className="h-36 w-full object-cover" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAssetPicture(picture)}
                        aria-label={`Delete picture ${picture.originalName || picture.id}`}
                        className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center border border-rose-200 bg-white/90 text-rose-700 opacity-0 hover:bg-rose-50 group-hover:opacity-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </figure>
                  ))}
                </div>
              ) : (
                <p className="py-10 text-center text-sm text-slate-500">No pictures yet. Add one to start.</p>
              )}
            </div>
          </section>
        </div>
      )}

      {previewPicture && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-4" onClick={() => setPreviewPicture(null)}>
          <img
            src={previewPicture.url}
            alt={previewPicture.originalName || 'Asset picture'}
            className="max-h-[90vh] max-w-full object-contain"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      )}

      {noteAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={closeNoteDialog}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="asset-note-dialog-title"
            className="w-full max-w-md border border-slate-200 bg-white p-4 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="asset-note-dialog-title" className="text-base font-bold text-slate-900">Asset note</h2>
                <p className="truncate text-sm text-slate-500">{noteAsset.name}</p>
              </div>
              <button
                type="button"
                onClick={closeNoteDialog}
                aria-label="Close note dialog"
                className="inline-flex h-8 w-8 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </header>
            <form onSubmit={saveAssetNote} className="space-y-3">
              <label className="block text-sm font-medium text-slate-700">
                Note
                <textarea
                  autoFocus
                  value={noteDraft}
                  onChange={(event) => setNoteDraft(event.target.value)}
                  rows={5}
                  maxLength={5000}
                  placeholder="Write a note for this asset..."
                  className="mt-1 w-full resize-y rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-600"
                />
              </label>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>{noteDraft.length}/5000</span>
                <div className="flex gap-2">
                  <button type="button" onClick={closeNoteDialog} className="border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700">Cancel</button>
                  <button type="submit" disabled={savingNote} className="bg-sky-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50">
                    {savingNote ? 'Saving...' : 'Save note'}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}

      {activeDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => {
          if (activeDialog !== 'asset') setActiveDialog(null)
        }}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="asset-form-dialog-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="mb-5 flex items-start justify-between gap-3">
              <div>
                <h2 id="asset-form-dialog-title" className="text-lg font-bold text-slate-900">
                  {activeDialog === 'asset'
                    ? (editingId ? 'Edit asset' : 'Add asset')
                    : activeDialog === 'categories' ? 'Category management' : 'Place management'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => activeDialog === 'asset' ? resetForm() : setActiveDialog(null)}
                aria-label="Close dialog"
                className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            {activeDialog === 'asset' ? (
              <form onSubmit={saveAsset} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                    Asset name
                    <input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-sky-600" placeholder="Laptop, desk, vehicle..." />
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    Category
                    <select value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })} required className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-sky-600">
                      <option value="">Select category</option>
                      {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    Place
                    <select
                      value={form.placeId}
                      onChange={(event) => setForm({ ...form, placeId: event.target.value, subplaceId: '' })}
                      required
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-sky-600"
                    >
                      <option value="">Select place</option>
                      {places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    Subplace
                    <select
                      value={form.subplaceId}
                      onChange={(event) => setForm({ ...form, subplaceId: event.target.value })}
                      disabled={!form.placeId || !selectedPlaceSubplaces.length}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-sky-600 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="">{selectedPlaceSubplaces.length ? 'No subplace' : (form.placeId ? 'No subplaces for this place' : 'Select a place first')}</option>
                      {selectedPlaceSubplaces.map((subplace) => (
                        <option key={subplace.id} value={subplace.id}>{subplace.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    Quantity
                    <input type="number" min="0" step="0.01" value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-sky-600" />
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    Unit purchase value
                    <input type="number" min="0" step="0.01" value={form.purchaseValue} onChange={(event) => setForm({ ...form, purchaseValue: event.target.value })} required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-sky-600" placeholder="0.00" />
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    Depreciation percentage
                    <input type="number" min="0" max="100" step="0.01" value={form.depreciationPercentage} onChange={(event) => setForm({ ...form, depreciationPercentage: event.target.value })} required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-sky-600" placeholder="0" />
                    <span className="mt-1 block text-xs text-slate-500">Calculated unit current value: {formatCurrency(calculateCurrentValue(form.purchaseValue, form.depreciationPercentage))}</span>
                  </label>
                </div>
                <footer className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                  <button type="button" onClick={resetForm} className="border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button>
                  <button type="submit" disabled={saving} className="inline-flex items-center gap-2 bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50">
                    <Plus className="h-4 w-4" />{saving ? 'Saving...' : editingId ? 'Save changes' : 'Add asset'}
                  </button>
                </footer>
              </form>
            ) : activeDialog === 'categories' ? (
              <div className="space-y-5">
              <form onSubmit={(event) => addLookup('category', event)} className="space-y-4">
                <label className="block text-sm font-medium text-slate-700">
                  Category name
                  <input
                    autoFocus
                    value={categoryName}
                    onChange={(event) => setCategoryName(event.target.value)}
                    required
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-sky-600"
                    placeholder="e.g. IT equipment"
                  />
                </label>
                <footer className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                  <button type="submit" className="inline-flex items-center gap-2 bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"><Plus className="h-4 w-4" />Add category</button>
                </footer>
              </form>
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto border-y border-slate-100">
                {categories.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0 truncate text-slate-800">
                      {item.name} <span className="text-xs text-slate-500">({item.assetCount} assets)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => deleteLookup('category', item)}
                      disabled={item.assetCount > 0}
                      title={item.assetCount > 0 ? 'Move or delete assigned assets first' : 'Delete'}
                      aria-label={`Delete ${item.name}`}
                      className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center border border-slate-200 text-rose-700 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
                {!categories.length && (
                  <li className="py-5 text-center text-sm text-slate-500">No categories yet.</li>
                )}
              </ul>
              <footer className="flex justify-end">
                <button type="button" onClick={() => setActiveDialog(null)} className="border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Close</button>
              </footer>
              </div>
            ) : (
              <div className="space-y-5">
                <form onSubmit={(event) => addLookup('place', event)} className="space-y-4">
                  <label className="block text-sm font-medium text-slate-700">
                    Place name
                    <input
                      autoFocus
                      value={placeName}
                      onChange={(event) => setPlaceName(event.target.value)}
                      required
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 outline-none focus:border-sky-600"
                      placeholder="e.g. Main office"
                    />
                  </label>
                  <footer className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                    <button type="submit" className="inline-flex items-center gap-2 bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"><Plus className="h-4 w-4" />Add place</button>
                  </footer>
                </form>
                <ul className="max-h-80 space-y-3 overflow-y-auto border-y border-slate-100 py-3">
                  {places.map((place) => (
                    <li key={place.id} className="rounded-md border border-slate-200 p-3">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate font-semibold text-slate-800">
                          {place.name} <span className="font-normal text-xs text-slate-500">({place.assetCount} assets)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => deleteLookup('place', place)}
                          disabled={place.assetCount > 0}
                          title={place.assetCount > 0 ? 'Move or delete assigned assets first' : 'Delete'}
                          aria-label={`Delete ${place.name}`}
                          className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center border border-slate-200 text-rose-700 disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Subplaces</p>
                        <ul className="space-y-1">
                          {(place.subplaces || []).map((subplace) => (
                            <li key={subplace.id} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2 py-1.5 text-sm">
                              <span className="min-w-0 truncate text-slate-700">
                                {subplace.name} <span className="text-xs text-slate-500">({subplace.assetCount} assets)</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => deleteSubplace(subplace)}
                                disabled={subplace.assetCount > 0}
                                title={subplace.assetCount > 0 ? 'Move or delete assigned assets first' : 'Delete subplace'}
                                aria-label={`Delete subplace ${subplace.name}`}
                                className="inline-flex h-7 w-7 flex-shrink-0 items-center justify-center border border-slate-200 text-rose-700 disabled:cursor-not-allowed disabled:opacity-30"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </li>
                          ))}
                          {!(place.subplaces || []).length && (
                            <li className="px-1 py-1 text-xs text-slate-500">No subplaces yet.</li>
                          )}
                        </ul>
                        <form onSubmit={(event) => addSubplace(place, event)} className="flex gap-2">
                          <input
                            value={subplaceDrafts[place.id] || ''}
                            onChange={(event) => setSubplaceDrafts((current) => ({ ...current, [place.id]: event.target.value }))}
                            placeholder="Add subplace"
                            className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-sky-600"
                          />
                          <button
                            type="submit"
                            disabled={!String(subplaceDrafts[place.id] || '').trim()}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Plus className="h-3.5 w-3.5" />Add
                          </button>
                        </form>
                      </div>
                    </li>
                  ))}
                  {!places.length && (
                    <li className="py-5 text-center text-sm text-slate-500">No places yet.</li>
                  )}
                </ul>
                <footer className="flex justify-end">
                  <button type="button" onClick={() => setActiveDialog(null)} className="border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Close</button>
                </footer>
              </div>
            )}
          </section>
        </div>
      )}

    </section>
  )
}
