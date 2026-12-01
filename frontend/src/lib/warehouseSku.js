function normalizeWarehouseName(warehouseName) {
  return String(warehouseName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
}

export function warehouseCode(warehouseName) {
  const name = normalizeWarehouseName(warehouseName)
  if (!name) return ''
  if (/(BENZARGA|BENZERGA)/.test(name)) return 'BC'
  if (/EULMA/.test(name)) return 'EUL'
  if (/GHARDA/.test(name)) return 'GH'
  if (/(HASSI|HAOUD)/.test(name)) return 'HA'
  if (/ORAN/.test(name)) return 'OR'

  const words = name.split(/\s+/).filter((word) => word && word !== 'EL' && word !== 'AL')
  if (words.length >= 2) {
    return words.map((word) => word[0]).join('').slice(0, 3)
  }
  return name.slice(0, 3)
}

export function warehouseSkuFor(sku, warehouseName) {
  const code = String(sku ?? '').trim()
  const suffix = warehouseCode(warehouseName)
  if (!code) return suffix
  if (!suffix) return code
  return `${code}-${suffix}`
}
