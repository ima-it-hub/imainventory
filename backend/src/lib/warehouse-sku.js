function normalizeWarehouseName(warehouseName) {
  return String(warehouseName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function warehouseCode(warehouseName) {
  const name = normalizeWarehouseName(warehouseName);
  if (!name) return '';
  if (/(BENZARGA|BENZERGA)/.test(name)) return 'BC';
  if (/EULMA/.test(name)) return 'EUL';
  if (/GHARDA/.test(name)) return 'GH';
  if (/(HASSI|HAOUD)/.test(name)) return 'HA';
  if (/ORAN/.test(name)) return 'OR';

  const words = name.split(/\s+/).filter((word) => word && word !== 'EL' && word !== 'AL');
  if (words.length >= 2) {
    return words.map((word) => word[0]).join('').slice(0, 3);
  }
  return name.slice(0, 3);
}

function warehouseSkuFor(sku, warehouseName) {
  const code = String(sku ?? '').trim();
  const suffix = warehouseCode(warehouseName);
  if (!code) return suffix;
  if (!suffix) return code;
  return `${code}-${suffix}`;
}

const WAREHOUSE_CODE_SQL = `
  CASE
    WHEN UPPER(TRIM(i.warehouse_name)) ~* 'BENZARGA|BENZERGA' THEN 'BC'
    WHEN UPPER(TRIM(i.warehouse_name)) ~* 'EULMA' THEN 'EUL'
    WHEN UPPER(TRIM(i.warehouse_name)) ~* 'GHARDA' THEN 'GH'
    WHEN UPPER(TRIM(i.warehouse_name)) ~* 'HASSI|HAOUD' THEN 'HA'
    WHEN UPPER(TRIM(i.warehouse_name)) ~* 'ORAN' THEN 'OR'
    ELSE UPPER(LEFT(REGEXP_REPLACE(TRIM(i.warehouse_name), '[^A-Za-z]', '', 'g'), 3))
  END
`;

module.exports = {
  warehouseCode,
  warehouseSkuFor,
  WAREHOUSE_CODE_SQL,
};
