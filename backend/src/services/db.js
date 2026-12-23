const { Pool } = require('pg');
const config = require('../config');
const { getStockSnapshot } = require('./odbc');
const { warehouseSkuFor, WAREHOUSE_CODE_SQL } = require('../lib/warehouse-sku');

const SYNC_BATCH_SIZE = 500;

const pool = new Pool({
  connectionString: config.database.postgres.connectionString,
  ssl: { rejectUnauthorized: false },
  max: 4,
  idleTimeoutMillis: 5000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (error) => {
  console.error('Unexpected idle PostgreSQL connection error:', error.message);
});

async function query(sql, params = []) {
  const client = await pool.connect();
  try {
    const result = await client.query(sql, params);
    return result.rows;
  } finally {
    client.release();
  }
}

async function closePool() {
  await pool.end();
}

function attachWarehouseSku(row) {
  if (!row) return row;
  return {
    ...row,
    source_sku: row.source_sku || row.sku,
    warehouse_sku: warehouseSkuFor(row.sku, row.warehouse_name),
  };
}

function attachWarehouseSkuRows(rows) {
  return (rows || []).map(attachWarehouseSku);
}

const INVENTORY_ITEM_SELECT = `
      i.id,
      i.source_item_oid,
      i.code,
      i.sku,
      i.name,
      i.description,
      i.barcode,
      i.current_quantity AS system_qty,
      i.unit_price,
      i.colisage,
      i.packing_label,
      i.warehouse_name,
      COALESCE(count_stats.counted_times, 0) AS counted_times,
      COALESCE(latest_count.last_counted_qty, 0) AS last_counted_qty,
      COALESCE(latest_count.last_showroom_qty, 0) AS last_showroom_qty,
      COALESCE(latest_count.last_depot_qty, 0) AS last_depot_qty,
      COALESCE(latest_count.last_delta_qty, 0) AS last_delta_qty,
      COALESCE(latest_count.last_counted_employee, '') AS last_counted_employee,
      COALESCE(item_recount.recounted, FALSE) AS recounted
`;

const INVENTORY_COUNT_JOIN = `
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS counted_times
    FROM physical_counts pc
    WHERE pc.item_id = i.id
      AND TRIM(COALESCE(pc.warehouse_name, '')) = TRIM(COALESCE(i.warehouse_name, ''))
  ) count_stats ON TRUE
  LEFT JOIN LATERAL (
    SELECT
      pc.physical_quantity AS last_counted_qty,
      pc.showroom_quantity AS last_showroom_qty,
      pc.depot_quantity AS last_depot_qty,
      pc.difference_quantity AS last_delta_qty,
      pc.employee_id AS last_counted_employee
    FROM physical_counts pc
    WHERE pc.item_id = i.id
      AND TRIM(COALESCE(pc.warehouse_name, '')) = TRIM(COALESCE(i.warehouse_name, ''))
    ORDER BY pc.created_at DESC, pc.id DESC
    LIMIT 1
  ) latest_count ON TRUE
  LEFT JOIN item_recounts item_recount
    ON item_recount.item_id = i.id
   AND LOWER(TRIM(item_recount.warehouse_name)) = LOWER(TRIM(i.warehouse_name))
`;

function normalizeOdbcItem(row) {
  const sourceId = row?.OidItem ?? row?.oiditem ?? row?.id ?? null;
  const name = row?.Item ?? row?.item ?? 'Unknown item';
  const sku = row?.Code ?? row?.code ?? String(sourceId || 'ITEM');
  const barcode = row?.codelot ?? row?.barcode ?? String(sourceId || 'ITEM');
  const quantity = Number(row?.Quantitedepot ?? row?.quantity ?? row?.system_qty ?? 0);
  const warehouseName = String(row?.Depot ?? row?.depot ?? 'Main').trim();

  const unitPrice = Number(row?.PMP ?? row?.price ?? 0);
  const colisage = Number(row?.Colisage ?? row?.colisage);
  const packingLabel = String(row?.PackingLabel ?? row?.packinglabel ?? '').trim();

  return {
    source_item_oid: String(sourceId ?? 'unknown'),
    code: String(row?.ItemCode ?? row?.itemcode ?? row?.item_code ?? '').trim(),
    sku: String(sku),
    name: String(name),
    description: `${name} synced from ODBC`,
    barcode: String(barcode),
    current_quantity: Number.isFinite(quantity) ? quantity : 0,
    unit_price: Number.isFinite(unitPrice) ? unitPrice : 0,
    colisage: Number.isFinite(colisage) && colisage > 0 ? colisage : null,
    packing_label: packingLabel,
    warehouse_name: warehouseName || 'Main',
  };
}

function normalizeSystemQuantityImportRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 5000) {
    throw new Error('The import must contain between 1 and 5,000 item rows.');
  }

  const seenCodes = new Set();
  return rows.map((row, index) => {
    const code = String(row?.code ?? '').trim();
    const name = String(row?.name ?? '').trim();
    const rawQuantity = row?.quantity;
    const quantity = typeof rawQuantity === 'string' && !rawQuantity.trim()
      ? NaN
      : Number(rawQuantity);

    if (!code) throw new Error(`Item code is missing on import row ${index + 1}.`);
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new Error(`Quantity must be a whole number greater than or equal to zero on import row ${index + 1}.`);
    }

    const normalizedCode = code.toLocaleLowerCase();
    if (seenCodes.has(normalizedCode)) {
      throw new Error(`The item code "${code}" appears more than once in the import file.`);
    }
    seenCodes.add(normalizedCode);
    return { code, name, quantity };
  });
}

async function syncOdbcToSupabase(warehouseFilter = null) {
  const rows = await getStockSnapshot(warehouseFilter);
  const itemsByKey = new Map();

  for (const row of rows || []) {
    const item = normalizeOdbcItem(row);
    itemsByKey.set(JSON.stringify([item.source_item_oid, item.warehouse_name]), item);
  }

  const items = Array.from(itemsByKey.values());
  const sql = `
    INSERT INTO inventory_items (
      source_item_oid, code, sku, name, description, barcode, current_quantity, unit_price, colisage, packing_label, warehouse_name, last_synced_at
    )
    SELECT source_item_oid, code, sku, name, description, barcode, current_quantity, unit_price, colisage, packing_label, warehouse_name, NOW()
    FROM jsonb_to_recordset($1::jsonb) AS incoming(
      source_item_oid TEXT,
      code TEXT,
      sku TEXT,
      name TEXT,
      description TEXT,
      barcode TEXT,
      current_quantity INTEGER,
      unit_price NUMERIC,
      colisage NUMERIC,
      packing_label TEXT,
      warehouse_name TEXT
    )
    ON CONFLICT (source_item_oid, warehouse_name)
    DO UPDATE SET
      code = EXCLUDED.code,
      sku = EXCLUDED.sku,
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      barcode = EXCLUDED.barcode,
      current_quantity = EXCLUDED.current_quantity,
      unit_price = EXCLUDED.unit_price,
      colisage = EXCLUDED.colisage,
      packing_label = EXCLUDED.packing_label,
      warehouse_name = EXCLUDED.warehouse_name,
      last_synced_at = NOW();
  `;

  for (let offset = 0; offset < items.length; offset += SYNC_BATCH_SIZE) {
    const batch = items.slice(offset, offset + SYNC_BATCH_SIZE);
    await query(sql, [JSON.stringify(batch)]);
  }

  return (rows || []).length;
}

async function importSystemQuantities(warehouseName, entries) {
  const warehouse = String(warehouseName || '').trim();
  if (!warehouse) throw new Error('Select a warehouse before importing quantities.');

  const sql = `
    WITH imported AS (
      SELECT code, quantity
      FROM jsonb_to_recordset($2::jsonb) AS row_data(code TEXT, quantity INTEGER)
    )
    UPDATE inventory_items AS i
    SET current_quantity = imported.quantity,
        last_synced_at = NOW()
    FROM imported
    WHERE LOWER(TRIM(i.warehouse_name)) = LOWER(TRIM($1))
      AND LOWER(TRIM(i.code)) = LOWER(TRIM(imported.code))
    RETURNING i.code;
  `;
  const updatedRows = await query(sql, [warehouse, JSON.stringify(entries)]);
  const matchedCodes = new Set(updatedRows.map((row) => String(row.code || '').trim().toLocaleLowerCase()));
  const unmatched = entries
    .filter((entry) => !matchedCodes.has(entry.code.toLocaleLowerCase()))
    .map(({ code, name }) => ({ code, name }));

  return { updated: updatedRows.length, unmatched };
}

function resolveSearchLimit(limit, fallback = 30) {
  const parsed = Number(limit);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), 1), 20000);
}

function resolveSearchOffset(offset) {
  const parsed = Number(offset);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.trunc(parsed);
}

function countedTimesSql() {
  return `COALESCE((
        SELECT COUNT(*)
        FROM physical_counts pc
        WHERE pc.item_id = i.id AND TRIM(pc.warehouse_name) = TRIM(i.warehouse_name)
      ), 0)`;
}

function countFilterClause(countFilter, params) {
  const times = Number(countFilter?.times);
  if (countFilter && countFilter.times !== '' && countFilter.times != null && Number.isInteger(times) && times >= 0) {
    params.push(times);
    return `AND ${countedTimesSql()} = $${params.length}`;
  }

  const status = String(countFilter?.status || '').trim();
  if (status === 'counted') return `AND ${countedTimesSql()} > 0`;
  if (status === 'uncounted') return `AND ${countedTimesSql()} = 0`;
  return '';
}

function itemSearchClause(queryText, params) {
  const rawQuery = String(queryText || '').trim();
  if (!rawQuery) return 'TRUE';

  params.push(`%${rawQuery}%`);
  const rawParam = `$${params.length}`;
  const rawClause = `(
      i.sku ILIKE ${rawParam}
      OR i.barcode ILIKE ${rawParam}
      OR i.name ILIKE ${rawParam}
      OR i.source_item_oid::text ILIKE ${rawParam}
      OR CAST(i.id AS TEXT) ILIKE ${rawParam}
      OR CONCAT(i.sku, '-', (${WAREHOUSE_CODE_SQL})) ILIKE ${rawParam}
    )`;

  const tokens = rawQuery.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!tokens.length) return rawClause;

  const normalizedField = (expression) => `(' ' || regexp_replace(lower(COALESCE(${expression}, '')), '[^a-z0-9]+', ' ', 'g') || ' ')`;
  const fields = [
    normalizedField('i.name'),
    normalizedField('i.sku'),
    normalizedField('i.barcode'),
    normalizedField('i.source_item_oid::text'),
    normalizedField('CAST(i.id AS TEXT)'),
    normalizedField(`CONCAT(i.sku, '-', (${WAREHOUSE_CODE_SQL}))`),
  ];
  const tokenClauses = tokens.map((token) => {
    params.push(`% ${token}%`);
    const tokenParam = `$${params.length}`;
    return `(${fields.map((field) => `${field} LIKE ${tokenParam}`).join(' OR ')})`;
  });

  return `(${rawClause} OR (${tokenClauses.join(' AND ')}))`;
}

async function getItemBySearch(queryText, warehouseName = null, mismatchOnly = false, limit = 30, offset = 0, countFilter = null) {
  const params = [];
  const searchClause = itemSearchClause(queryText, params);
  let warehouseClause = '';
  const mismatchClause = mismatchOnly
    ? `AND i.current_quantity <> COALESCE((
        SELECT pc.physical_quantity
        FROM physical_counts pc
        WHERE pc.item_id = i.id AND TRIM(pc.warehouse_name) = TRIM(i.warehouse_name)
        ORDER BY pc.created_at DESC
        LIMIT 1
      ), 0)`
    : '';

  if (warehouseName && String(warehouseName).trim()) {
    const trimmedWarehouse = String(warehouseName).trim();
    params.push(trimmedWarehouse);
    warehouseClause = `AND LOWER(TRIM(i.warehouse_name)) = LOWER(TRIM($${params.length}))`;
  }

  const countClause = countFilterClause(countFilter, params);
  const safeLimit = resolveSearchLimit(limit);
  const safeOffset = resolveSearchOffset(offset);

  const sql = `
    SELECT
      ${INVENTORY_ITEM_SELECT}
    FROM inventory_items i
    ${INVENTORY_COUNT_JOIN}
    WHERE ${searchClause}
    ${warehouseClause}
      ${mismatchClause}
      ${countClause}
    ORDER BY ${mismatchOnly
      ? 'ABS(COALESCE(latest_count.last_counted_qty, 0) - i.current_quantity) DESC, i.name ASC'
      : 'i.name ASC'}
    LIMIT ${safeLimit}
    OFFSET ${safeOffset};
  `;

  return attachWarehouseSkuRows(await query(sql, params));
}

async function getWarehouseLabelItems(warehouseName, mismatchOnly = false, countFilter = null) {
  const trimmedWarehouse = String(warehouseName || '').trim();
  if (!trimmedWarehouse) return [];

  const params = [trimmedWarehouse];
  const mismatchClause = mismatchOnly
    ? `AND i.current_quantity <> COALESCE((
        SELECT pc.physical_quantity
        FROM physical_counts pc
        WHERE pc.item_id = i.id AND TRIM(pc.warehouse_name) = TRIM(i.warehouse_name)
        ORDER BY pc.created_at DESC
        LIMIT 1
      ), 0)`
    : '';

  const sql = `
    SELECT i.id, i.sku, i.name, i.warehouse_name
    FROM inventory_items i
    WHERE TRIM(i.warehouse_name) = $1
      ${mismatchClause}
      ${countFilterClause(countFilter, params)}
    ORDER BY i.name ASC, i.sku ASC;
  `;

  return attachWarehouseSkuRows(await query(sql, params));
}

async function getMismatchedItemsForWarehouse(warehouseName, mismatchOnly = true, countFilter = null) {
  const trimmedWarehouse = String(warehouseName || '').trim();
  if (!trimmedWarehouse) return [];

  const params = [trimmedWarehouse];
  const mismatchClause = mismatchOnly
    ? `AND i.current_quantity <> COALESCE((
        SELECT pc.physical_quantity
        FROM physical_counts pc
        WHERE pc.item_id = i.id AND TRIM(pc.warehouse_name) = TRIM(i.warehouse_name)
        ORDER BY pc.created_at DESC
        LIMIT 1
      ), 0)`
    : '';

  const sql = `
    SELECT
      ${INVENTORY_ITEM_SELECT}
    FROM inventory_items i
    ${INVENTORY_COUNT_JOIN}
    WHERE TRIM(i.warehouse_name) = $1
      ${mismatchClause}
      ${countFilterClause(countFilter, params)}
    ORDER BY ${mismatchOnly
      ? 'ABS(COALESCE(latest_count.last_counted_qty, 0) - i.current_quantity) DESC, i.name ASC'
      : 'i.name ASC'};
  `;

  return attachWarehouseSkuRows(await query(sql, params));
}

async function getItemBySkuAndWarehouse(sku, warehouseName) {
  const code = String(sku || '').trim();
  const warehouse = String(warehouseName || '').trim();
  if (!code || !warehouse) return null;

  const sql = `
    SELECT
      ${INVENTORY_ITEM_SELECT}
    FROM inventory_items i
    ${INVENTORY_COUNT_JOIN}
    WHERE LOWER(TRIM(i.sku)) = LOWER(TRIM($1))
      AND LOWER(TRIM(i.warehouse_name)) = LOWER(TRIM($2))
    LIMIT 1;
  `;

  const rows = attachWarehouseSkuRows(await query(sql, [code, warehouse]));
  return rows[0] || null;
}

async function getItemById(itemId) {
  const sql = `
    SELECT
      ${INVENTORY_ITEM_SELECT}
    FROM inventory_items i
    ${INVENTORY_COUNT_JOIN}
    WHERE i.id = $1;
  `;

  return attachWarehouseSkuRows(await query(sql, [itemId]));
}

async function lookupInventoryItem({ id, sku, warehouse, code } = {}) {
  const itemId = Number(id);
  const wantedSku = String(sku || '').trim();
  const wantedWarehouse = String(warehouse || '').trim();
  const wantedCode = String(code || '').trim();

  if (Number.isInteger(itemId) && itemId > 0) {
    const rows = await getItemById(itemId);
    const item = rows[0] || null;
    if (item && (!wantedWarehouse || String(item.warehouse_name || '').trim().toLowerCase() === wantedWarehouse.toLowerCase())) {
      return item;
    }
    if (item && wantedWarehouse) {
      const warehouseItem = await getItemBySkuAndWarehouse(item.sku, wantedWarehouse);
      if (warehouseItem) return warehouseItem;
    }
  }

  if (wantedSku && wantedWarehouse) {
    const item = await getItemBySkuAndWarehouse(wantedSku, wantedWarehouse);
    if (item) return item;
  }

  const lookupCode = wantedSku || wantedCode;
  if (!lookupCode) return null;

  const params = [lookupCode];
  let warehouseClause = '';
  if (wantedWarehouse) {
    params.push(wantedWarehouse);
    warehouseClause = 'AND LOWER(TRIM(i.warehouse_name)) = LOWER(TRIM($2))';
  }

  const sql = `
    SELECT
      ${INVENTORY_ITEM_SELECT}
    FROM inventory_items i
    ${INVENTORY_COUNT_JOIN}
    WHERE (
      LOWER(TRIM(i.sku)) = LOWER(TRIM($1))
      OR LOWER(TRIM(COALESCE(i.barcode, ''))) = LOWER(TRIM($1))
      OR LOWER(CONCAT(i.sku, '-', (${WAREHOUSE_CODE_SQL}))) = LOWER(TRIM($1))
    )
    ${warehouseClause}
    ORDER BY i.name ASC
    LIMIT 1;
  `;

  const rows = attachWarehouseSkuRows(await query(sql, params));
  return rows[0] || null;
}

async function getSystemQuantityForItem(itemId) {
  const rows = await getItemById(itemId);
  return rows.length ? Number(rows[0].system_qty) : 0;
}

async function getMismatchedItemNames(warehouseName) {
  const trimmedWarehouse = String(warehouseName || '').trim();
  if (!trimmedWarehouse) return [];

  const sql = `
    SELECT
      i.id,
      i.name,
      i.sku,
      i.warehouse_name,
      i.current_quantity AS system_qty,
      COALESCE(latest_count.last_counted_qty, 0) AS last_counted_qty,
      COALESCE(latest_count.last_counted_qty, 0) - i.current_quantity AS difference_quantity,
      COALESCE(item_recount.recounted, FALSE) AS recounted
    FROM inventory_items i
    ${INVENTORY_COUNT_JOIN}
    WHERE TRIM(i.warehouse_name) = $1
      AND i.current_quantity <> COALESCE(latest_count.last_counted_qty, 0)
    ORDER BY ABS(COALESCE(latest_count.last_counted_qty, 0) - i.current_quantity) DESC, i.name ASC;
  `;

  return attachWarehouseSkuRows(await query(sql, [trimmedWarehouse]));
}

async function getCountListItemNames(warehouseName, countFilter = null, employeeId = '') {
  const trimmedWarehouse = String(warehouseName || '').trim();
  if (!trimmedWarehouse) return [];

  const params = [trimmedWarehouse];
  const employeeUncounted = countFilter?.status === 'employeeUncounted';
  const positiveQuantityClause = countFilter?.status === 'uncounted' || employeeUncounted
    ? 'AND i.current_quantity > 0'
    : '';
  let employeeClause = '';
  if (employeeUncounted) {
    params.push(String(employeeId || '').trim());
    employeeClause = `
      AND NOT EXISTS (
        SELECT 1
        FROM physical_counts pc
        WHERE pc.item_id = i.id
          AND TRIM(COALESCE(pc.warehouse_name, '')) = TRIM(COALESCE(i.warehouse_name, ''))
          AND LOWER(TRIM(COALESCE(pc.employee_id, ''))) = LOWER(TRIM($${params.length}))
      )
    `;
  }
  const sql = `
    SELECT i.id, i.name, i.sku, i.warehouse_name, i.current_quantity AS system_qty, COALESCE(count_stats.counted_times, 0) AS counted_times
    FROM inventory_items i
    ${INVENTORY_COUNT_JOIN}
    WHERE TRIM(i.warehouse_name) = $1
      ${employeeUncounted ? '' : countFilterClause(countFilter, params)}
      ${positiveQuantityClause}
      ${employeeClause}
    ORDER BY i.name ASC;
  `;

  return attachWarehouseSkuRows(await query(sql, params));
}

async function getWarehouseInventorySummary(warehouseName) {
  const trimmedWarehouse = String(warehouseName || '').trim();
  if (!trimmedWarehouse) {
    return {
      warehouse: '',
      totalItems: 0,
      mismatchedItems: 0,
      countedItems: 0,
      mismatchedPercent: 0,
      countedPercent: 0,
    };
  }

  const sql = `
    SELECT
      COUNT(*)::int AS total_items,
      COUNT(*) FILTER (
        WHERE i.current_quantity <> COALESCE((
          SELECT pc.physical_quantity
          FROM physical_counts pc
          WHERE pc.item_id = i.id AND TRIM(pc.warehouse_name) = TRIM(i.warehouse_name)
          ORDER BY pc.created_at DESC
          LIMIT 1
        ), 0)
      )::int AS mismatched_items,
      COUNT(*) FILTER (
        WHERE EXISTS (
          SELECT 1
          FROM physical_counts pc
          WHERE pc.item_id = i.id AND TRIM(pc.warehouse_name) = TRIM(i.warehouse_name)
        )
      )::int AS counted_items
    FROM inventory_items i
    WHERE TRIM(i.warehouse_name) = $1;
  `;

  const rows = await query(sql, [trimmedWarehouse]);
  const row = rows[0] || {};
  const totalItems = Number(row.total_items || 0);
  const mismatchedItems = Number(row.mismatched_items || 0);
  const countedItems = Number(row.counted_items || 0);
  const percent = (part) => (totalItems > 0 ? Math.round((part / totalItems) * 1000) / 10 : 0);

  return {
    warehouse: trimmedWarehouse,
    totalItems,
    mismatchedItems,
    countedItems,
    mismatchedPercent: percent(mismatchedItems),
    countedPercent: percent(countedItems),
  };
}

module.exports = {
  pool,
  query,
  closePool,
  syncOdbcToSupabase,
  getItemBySearch,
  getWarehouseLabelItems,
  getMismatchedItemsForWarehouse,
  getWarehouseInventorySummary,
  getMismatchedItemNames,
  getCountListItemNames,
  getItemById,
  getItemBySkuAndWarehouse,
  lookupInventoryItem,
  getSystemQuantityForItem,
  attachWarehouseSku,
  attachWarehouseSkuRows,
  normalizeOdbcItem,
  normalizeSystemQuantityImportRows,
  importSystemQuantities,
};
