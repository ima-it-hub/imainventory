const express = require('express');
const cors = require('cors');
const crypto = require('node:crypto');
const multer = require('multer');
const { v2: cloudinary } = require('cloudinary');
const {
  query,
  closePool,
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
  syncOdbcToSupabase,
  attachWarehouseSkuRows,
  normalizeSystemQuantityImportRows,
  importSystemQuantities,
} = require('./src/services/db');
const {
  getStockSnapshot,
  getLogisticsOrdersFromOdbc,
  getTransferSyncRowsFromOdbc,
  getLogisticsOrderDetailsForSyncFromOdbc,
  getDetailItemOid,
  getItemStockQuantitiesFromOdbc,
  normalizeWarehouseFilter,
} = require('./src/services/odbc');
const { computeReconciliation } = require('./src/lib/reconciliation');
const {
  buildOrderDetailSnapshots,
  attachSavedOrderQuantities,
  orderQuantitiesMatch,
  serializeOrderDetailSnapshots,
} = require('./src/lib/logistics-order-details');
const { initializeDatabase } = require('./src/services/init-db');
const { getSavedTcrReport, syncTcrReport } = require('./src/services/tcr');
const {
  ADMIN_CREDENTIALS,
  sanitizeAllowedPages,
  sanitizeWorkingWarehouses,
  warehousesFromUserRow,
  VALID_PAGES,
  canViewTeamTask,
  canCommentOnTeamTask,
} = require('./src/lib/access');
const config = require('./src/config');

const app = express();
const VENTE_RATEE_SOURCE = 'Vente ratée';
// app.use(cors({
//   origin(origin, callback) {
//     const isRenderFrontend = /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin || '');
//     callback(null, !origin || origin === config.app.corsOrigin || isRenderFrontend);
//   },
//   credentials: true,
// }));
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '1mb' }));

cloudinary.config({
  cloud_name: config.cloudinary.cloudName,
  api_key: config.cloudinary.apiKey,
  api_secret: config.cloudinary.apiSecret,
});

const pictureUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 8 },
  fileFilter(_req, file, callback) {
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(file.mimetype || '')) {
      callback(new Error('Only JPEG, PNG, WebP, and GIF images are allowed.'));
      return;
    }
    callback(null, true);
  },
});

function uploadImageToCloudinary(file) {
  if (!config.cloudinary.apiSecret) {
    return Promise.reject(Object.assign(new Error('Add CLOUDINARY_API_SECRET to the backend .env file.'), { status: 500 }));
  }
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: 'inventory/assets',
      resource_type: 'image',
      use_filename: true,
      unique_filename: true,
    }, (error, result) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(result);
    });
    stream.end(file.buffer);
  });
}

function isVenteRateeSource(value) {
  return String(value || '').trim().toLowerCase() === VENTE_RATEE_SOURCE.toLowerCase();
}

function normalizeJsonValue(value) {
  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((entry) => normalizeJsonValue(entry));
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, normalizeJsonValue(nestedValue)]),
    );
  }

  return value;
}

async function getTaskSessionUser(req) {
  const token = String(req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) return null;

  const rows = await query(`
    SELECT users.id, users.role, users.allowed_pages AS "allowedPages"
    FROM app_sessions sessions
    INNER JOIN users ON users.id = sessions.user_id
    WHERE sessions.session_token = $1 AND sessions.expires_at > NOW()
    LIMIT 1;
  `, [token]);
  return rows[0] || null;
}

function publicUser(user) {
  const workingWarehouses = warehousesFromUserRow(user);
  return {
    id: user.id,
    username: user.username,
    fullName: user.full_name || user.username,
    role: user.role || 'user',
    allowedPages: Array.isArray(user.allowed_pages) ? sanitizeAllowedPages(user.allowed_pages) : [],
    workingWarehouses,
    workingWarehouse: workingWarehouses[0] || '',
  };
}

function requestedWorkingWarehouses(body = {}) {
  if (Object.prototype.hasOwnProperty.call(body, 'workingWarehouses')) {
    return sanitizeWorkingWarehouses(body.workingWarehouses);
  }
  return sanitizeWorkingWarehouses(body.workingWarehouse);
}

function parseCountFilter(queryParams = {}) {
  const rawTimes = String(queryParams.countedTimes ?? '').trim();
  if (rawTimes !== '') {
    const times = Number(rawTimes);
    if (Number.isInteger(times) && times >= 0) return { times };
  }

  const status = String(queryParams.countStatus || '').trim();
  if (status === 'counted' || status === 'uncounted') return { status };
  return null;
}

function canUseTeamTasks(user) {
  return user?.role === 'admin' || (Array.isArray(user?.allowedPages) && user.allowedPages.includes('team-tasks'));
}

async function getTeamTaskForViewer(taskId, viewer) {
  const rows = await query(`
    SELECT id, assignee_user_id AS "assigneeUserId", created_by_user_id AS "createdByUserId"
    FROM team_tasks WHERE id = $1 LIMIT 1;
  `, [taskId]);
  if (!rows.length) return { error: 'Task not found.', status: 404 };

  const task = rows[0];
  const isAssignee = Number(task.assigneeUserId) === Number(viewer.id);
  if (!canViewTeamTask(viewer, task)) {
    return { error: 'You do not have access to this task.', status: 403 };
  }

  return { task, isAssignee };
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'inventory-reconciliation-api', timestamp: new Date().toISOString() });
});

app.get('/api/items', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const warehouse = String(req.query.warehouse || '').trim();
    const mismatchOnly = String(req.query.mismatchOnly || '') === 'true';
    const countFilter = parseCountFilter(req.query);
    const limit = Number(req.query.limit || 50);
    const offset = Number(req.query.offset || 0);

    if (!q && !warehouse) {
      const rows = attachWarehouseSkuRows(await query('SELECT * FROM inventory_items ORDER BY name ASC LIMIT 50;'));
      return res.json({
        items: rows,
        count: rows.length,
        limit: 50,
        offset: 0,
        hasMore: false,
        warehouse: warehouse || null,
        query: q || '',
      });
    }

    const pageSize = Number.isFinite(limit) && limit > 0 ? Math.min(Math.trunc(limit), 20000) : 50;
    const items = await getItemBySearch(q || '', warehouse || null, mismatchOnly, pageSize + 1, offset, countFilter);
    const hasMore = items.length > pageSize;
    const pageItems = hasMore ? items.slice(0, pageSize) : items;
    res.json({
      items: pageItems,
      count: pageItems.length,
      limit: pageSize,
      offset: Number.isFinite(offset) && offset > 0 ? Math.trunc(offset) : 0,
      hasMore,
      warehouse: warehouse || null,
      query: q || '',
    });
  } catch (error) {
    console.error('Items fetch error:', error);
    res.status(500).json({ error: 'Unable to fetch inventory items', details: error.message });
  }
});

app.get('/api/items/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const warehouse = String(req.query.warehouse || '').trim();
    const mismatchOnly = String(req.query.mismatchOnly || '') === 'true';
    const countFilter = parseCountFilter(req.query);
    const limit = Number(req.query.limit || 50);
    const offset = Number(req.query.offset || 0);

    if (!q && !warehouse) {
      const rows = attachWarehouseSkuRows(await query('SELECT * FROM inventory_items ORDER BY name ASC LIMIT 50;'));
      return res.json({
        items: rows,
        count: rows.length,
        limit: 50,
        offset: 0,
        hasMore: false,
        query: q,
        warehouse,
      });
    }

    const pageSize = Number.isFinite(limit) && limit > 0 ? Math.min(Math.trunc(limit), 20000) : 50;
    const items = await getItemBySearch(q || '', warehouse || null, mismatchOnly, pageSize + 1, offset, countFilter);
    const hasMore = items.length > pageSize;
    const pageItems = hasMore ? items.slice(0, pageSize) : items;
    res.json({
      items: pageItems,
      count: pageItems.length,
      limit: pageSize,
      offset: Number.isFinite(offset) && offset > 0 ? Math.trunc(offset) : 0,
      hasMore,
      query: q,
      warehouse,
    });
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Unable to search inventory items', details: error.message });
  }
});

app.get('/api/items/labels', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required to print item QR codes.' });
    }

    const mismatchOnly = String(req.query.mismatchOnly || '') === 'true';
    const items = await getWarehouseLabelItems(warehouse, mismatchOnly, parseCountFilter(req.query));
    res.json({ items, count: items.length, warehouse, mismatchOnly });
  } catch (error) {
    console.error('Warehouse label items fetch error:', error);
    res.status(500).json({ error: 'Unable to fetch warehouse items for QR printing', details: error.message });
  }
});

app.get('/api/items/mismatched', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required to export inventory items.' });
    }

    const mismatchOnly = String(req.query.mismatchOnly || 'true') !== 'false';
    const items = await getMismatchedItemsForWarehouse(warehouse, mismatchOnly, parseCountFilter(req.query));
    res.json({ items, count: items.length, warehouse, mismatchOnly });
  } catch (error) {
    console.error('Inventory export items fetch error:', error);
    res.status(500).json({ error: 'Unable to fetch inventory items for export', details: error.message });
  }
});

app.get('/api/inventory/recount-list', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required.' });
    }

    const rows = await query(
      'SELECT enabled FROM warehouse_recount_lists WHERE LOWER(TRIM(warehouse_name)) = LOWER(TRIM($1)) LIMIT 1;',
      [warehouse],
    );
    res.json({ warehouse, enabled: Boolean(rows[0]?.enabled) });
  } catch (error) {
    console.error('Recount list setting fetch failed:', error);
    res.status(500).json({ error: 'Unable to load the recount list setting', details: error.message });
  }
});

app.put('/api/inventory/recount-list', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (viewer?.role !== 'admin') {
      return res.status(403).json({ error: 'Only an administrator can change the recount list.' });
    }

    const warehouse = String(req.body?.warehouse || '').trim();
    const enabled = Boolean(req.body?.enabled);
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required.' });
    }

    await query(`
      INSERT INTO warehouse_recount_lists (warehouse_name, enabled, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (warehouse_name)
      DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW();
    `, [warehouse, enabled]);
    if (enabled) {
      await query(
        'DELETE FROM item_recounts WHERE LOWER(TRIM(warehouse_name)) = LOWER(TRIM($1));',
        [warehouse],
      );
    }
    res.json({ warehouse, enabled });
  } catch (error) {
    console.error('Recount list setting update failed:', error);
    res.status(500).json({ error: 'Unable to update the recount list setting', details: error.message });
  }
});

app.put('/api/inventory/recount-mark', async (req, res) => {
  try {
    const itemId = Number(req.body?.itemId);
    const warehouse = String(req.body?.warehouse || '').trim();
    const recounted = Boolean(req.body?.recounted);
    if (!Number.isInteger(itemId) || itemId <= 0 || !warehouse) {
      return res.status(400).json({ error: 'Item and warehouse are required.' });
    }

    await query(`
      INSERT INTO item_recounts (item_id, warehouse_name, recounted, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (item_id, warehouse_name)
      DO UPDATE SET recounted = EXCLUDED.recounted, updated_at = NOW();
    `, [itemId, warehouse, recounted]);
    res.json({ itemId, warehouse, recounted });
  } catch (error) {
    console.error('Recount mark update failed:', error);
    res.status(500).json({ error: 'Unable to update the recount mark', details: error.message });
  }
});

app.get('/api/inventory/recount-items', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required.' });
    }

    const setting = await query(
      'SELECT enabled FROM warehouse_recount_lists WHERE LOWER(TRIM(warehouse_name)) = LOWER(TRIM($1)) LIMIT 1;',
      [warehouse],
    );
    if (!setting[0]?.enabled) {
      return res.json({ warehouse, enabled: false, items: [], count: 0 });
    }

    const items = await getMismatchedItemNames(warehouse);
    res.json({ warehouse, enabled: true, items, count: items.length });
  } catch (error) {
    console.error('Recount items fetch failed:', error);
    res.status(500).json({ error: 'Unable to load not matching items', details: error.message });
  }
});

async function readCountListSetting(warehouse) {
  const rows = await query(
    `SELECT counted_enabled, uncounted_enabled, employee_uncounted_enabled
     FROM warehouse_count_lists
     WHERE LOWER(TRIM(warehouse_name)) = LOWER(TRIM($1))
     LIMIT 1;`,
    [warehouse],
  );
  return {
    countedEnabled: Boolean(rows[0]?.counted_enabled),
    uncountedEnabled: Boolean(rows[0]?.uncounted_enabled),
    employeeUncountedEnabled: Boolean(rows[0]?.employee_uncounted_enabled),
  };
}

app.get('/api/inventory/count-list', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required.' });
    }

    const setting = await readCountListSetting(warehouse);
    res.json({ warehouse, ...setting });
  } catch (error) {
    console.error('Count list setting fetch failed:', error);
    res.status(500).json({ error: 'Unable to load the count list setting', details: error.message });
  }
});

app.put('/api/inventory/count-list', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (viewer?.role !== 'admin') {
      return res.status(403).json({ error: 'Only an administrator can change the count lists.' });
    }

    const warehouse = String(req.body?.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required.' });
    }

    const current = await readCountListSetting(warehouse);
    const countedEnabled = req.body?.countedEnabled === undefined ? current.countedEnabled : Boolean(req.body.countedEnabled);
    const uncountedEnabled = req.body?.uncountedEnabled === undefined ? current.uncountedEnabled : Boolean(req.body.uncountedEnabled);
    const employeeUncountedEnabled = req.body?.employeeUncountedEnabled === undefined
      ? current.employeeUncountedEnabled
      : Boolean(req.body.employeeUncountedEnabled);

    await query(`
      INSERT INTO warehouse_count_lists (warehouse_name, counted_enabled, uncounted_enabled, employee_uncounted_enabled, updated_at)
      VALUES ($1, $2, $3, $4, NOW())
      ON CONFLICT (warehouse_name)
      DO UPDATE SET
        counted_enabled = EXCLUDED.counted_enabled,
        uncounted_enabled = EXCLUDED.uncounted_enabled,
        employee_uncounted_enabled = EXCLUDED.employee_uncounted_enabled,
        updated_at = NOW();
    `, [warehouse, countedEnabled, uncountedEnabled, employeeUncountedEnabled]);
    res.json({ warehouse, countedEnabled, uncountedEnabled, employeeUncountedEnabled });
  } catch (error) {
    console.error('Count list setting update failed:', error);
    res.status(500).json({ error: 'Unable to update the count list setting', details: error.message });
  }
});

app.get('/api/inventory/count-items', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required.' });
    }

    const setting = await readCountListSetting(warehouse);
    const wantsEmployeeUncounted = String(req.query.countStatus || '').trim() === 'employeeUncounted';
    const employeeId = String(req.query.employeeId || '').trim();
    if (wantsEmployeeUncounted && !employeeId) {
      return res.status(400).json({ error: 'An employee is required.' });
    }
    const countFilter = wantsEmployeeUncounted ? { status: 'employeeUncounted' } : parseCountFilter(req.query);
    const wantsUncounted = countFilter?.status === 'uncounted' || countFilter?.times === 0;
    const allowed = wantsEmployeeUncounted
      ? setting.employeeUncountedEnabled
      : wantsUncounted
        ? setting.uncountedEnabled
        : setting.countedEnabled;
    if (!allowed) {
      return res.json({ warehouse, ...setting, items: [], count: 0 });
    }

    const items = await getCountListItemNames(warehouse, countFilter || { status: 'counted' }, employeeId);
    res.json({ warehouse, ...setting, items, count: items.length });
  } catch (error) {
    console.error('Count list items fetch failed:', error);
    res.status(500).json({ error: 'Unable to load count list items', details: error.message });
  }
});

app.get('/api/items/summary', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required to load inventory summary.' });
    }

    const summary = await getWarehouseInventorySummary(warehouse);
    res.json(summary);
  } catch (error) {
    console.error('Inventory summary fetch error:', error);
    res.status(500).json({ error: 'Unable to fetch inventory summary', details: error.message });
  }
});

app.get('/api/items/lookup', async (req, res) => {
  try {
    const item = await lookupInventoryItem({
      id: req.query.id,
      sku: req.query.sku,
      warehouse: req.query.warehouse,
      code: req.query.q,
    });
    if (!item) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json({ item });
  } catch (error) {
    console.error('Item lookup error:', error);
    res.status(500).json({ error: 'Unable to look up inventory item', details: error.message });
  }
});

app.get('/api/items/:id', async (req, res) => {
  try {
    const itemId = Number(req.params.id);
    const rows = await getItemById(itemId);
    if (!rows.length) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json(rows[0]);
  } catch (error) {
    console.error('Get item error:', error);
    res.status(500).json({ error: 'Unable to fetch item details', details: error.message });
  }
});

app.get('/api/odbc/stock', async (req, res) => {
  try {
    const data = await getStockSnapshot();
    res.json({ count: data.length, rows: data });
  } catch (error) {
    console.error('ODBC fetch error:', error);
    res.status(500).json({ error: 'Unable to read ODBC stock snapshot', details: error.message });
  }
});

app.get('/api/warehouses', async (req, res) => {
  try {
    const rows = await query(`
      SELECT DISTINCT TRIM(warehouse_name) AS warehouse_name
      FROM inventory_items
      WHERE warehouse_name IS NOT NULL
        AND TRIM(warehouse_name) <> ''
        AND LOWER(TRIM(warehouse_name)) <> 'main warehouse'
      ORDER BY TRIM(warehouse_name) ASC;
    `);
    const warehouses = rows.map((row) => row.warehouse_name).filter(Boolean);
    res.json({ warehouses, count: warehouses.length });
  } catch (error) {
    console.error('Warehouses fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch warehouses', details: error.message });
  }
});

app.get('/api/asset-categories', async (_req, res) => {
  try {
    const categories = await query('SELECT id, name FROM asset_categories ORDER BY name ASC;');
    res.json({ categories, count: categories.length });
  } catch (error) {
    console.error('Asset categories fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch asset categories', details: error.message });
  }
});

app.post('/api/asset-categories', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Category name is required.' });
    const rows = await query(
      'INSERT INTO asset_categories (name) VALUES ($1) RETURNING id, name;',
      [name],
    );
    res.status(201).json({ category: rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That category already exists.' });
    console.error('Asset category creation failed:', error);
    res.status(500).json({ error: 'Unable to create asset category', details: error.message });
  }
});

app.delete('/api/asset-categories/:id', async (req, res) => {
  try {
    const rows = await query('DELETE FROM asset_categories WHERE id = $1 RETURNING id;', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).json({ error: 'Category not found.' });
    res.json({ ok: true });
  } catch (error) {
    if (error.code === '23503') return res.status(409).json({ error: 'Move or delete assets in this category before deleting it.' });
    console.error('Asset category deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete asset category', details: error.message });
  }
});

async function resolveAssetSubplaceId(placeId, subplaceId) {
  if (subplaceId === undefined || subplaceId === null || subplaceId === '') return null;
  const numericSubplaceId = Number(subplaceId);
  if (!Number.isInteger(numericSubplaceId) || numericSubplaceId <= 0) {
    throw Object.assign(new Error('Select a valid subplace.'), { status: 400 });
  }

  const rows = await query(
    'SELECT id FROM asset_subplaces WHERE id = $1 AND place_id = $2;',
    [numericSubplaceId, placeId],
  );
  if (!rows.length) {
    throw Object.assign(new Error('That subplace does not belong to the selected place.'), { status: 400 });
  }
  return numericSubplaceId;
}

app.get('/api/asset-places', async (_req, res) => {
  try {
    const [places, subplaces] = await Promise.all([
      query(`
        SELECT p.id, p.name, COUNT(a.id)::integer AS "assetCount"
        FROM asset_places p
        LEFT JOIN assets a ON a.place_id = p.id
        GROUP BY p.id
        ORDER BY p.name ASC;
      `),
      query(`
        SELECT
          sp.id,
          sp.place_id AS "placeId",
          sp.name,
          COUNT(a.id)::integer AS "assetCount"
        FROM asset_subplaces sp
        LEFT JOIN assets a ON a.subplace_id = sp.id
        GROUP BY sp.id
        ORDER BY sp.name ASC;
      `),
    ]);

    const subplacesByPlace = new Map();
    for (const subplace of subplaces) {
      const list = subplacesByPlace.get(subplace.placeId) || [];
      list.push({
        id: subplace.id,
        name: subplace.name,
        assetCount: subplace.assetCount,
      });
      subplacesByPlace.set(subplace.placeId, list);
    }

    const placesWithSubplaces = places.map((place) => ({
      ...place,
      subplaces: subplacesByPlace.get(place.id) || [],
    }));

    res.json({ places: placesWithSubplaces, count: placesWithSubplaces.length });
  } catch (error) {
    console.error('Asset places fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch asset places', details: error.message });
  }
});

app.post('/api/asset-places', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Place name is required.' });
    const rows = await query('INSERT INTO asset_places (name) VALUES ($1) RETURNING id, name;', [name]);
    res.status(201).json({ place: { ...rows[0], subplaces: [] } });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That place already exists.' });
    console.error('Asset place creation failed:', error);
    res.status(500).json({ error: 'Unable to create asset place', details: error.message });
  }
});

app.post('/api/asset-places/:id/subplaces', async (req, res) => {
  try {
    const placeId = Number(req.params.id);
    const name = String(req.body?.name || '').trim();
    if (!Number.isInteger(placeId) || placeId <= 0) {
      return res.status(400).json({ error: 'Place id is required.' });
    }
    if (!name) return res.status(400).json({ error: 'Subplace name is required.' });

    const placeRows = await query('SELECT id FROM asset_places WHERE id = $1;', [placeId]);
    if (!placeRows.length) return res.status(404).json({ error: 'Place not found.' });

    const rows = await query(`
      INSERT INTO asset_subplaces (place_id, name)
      VALUES ($1, $2)
      RETURNING id, place_id AS "placeId", name;
    `, [placeId, name]);
    res.status(201).json({ subplace: { ...rows[0], assetCount: 0 } });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That subplace already exists for this place.' });
    console.error('Asset subplace creation failed:', error);
    res.status(500).json({ error: 'Unable to create asset subplace', details: error.message });
  }
});

app.delete('/api/asset-subplaces/:id', async (req, res) => {
  try {
    const rows = await query('DELETE FROM asset_subplaces WHERE id = $1 RETURNING id;', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).json({ error: 'Subplace not found.' });
    res.json({ ok: true });
  } catch (error) {
    if (error.code === '23503') {
      return res.status(409).json({ error: 'Move or delete assets in this subplace before deleting it.' });
    }
    console.error('Asset subplace deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete asset subplace', details: error.message });
  }
});

app.delete('/api/asset-places/:id', async (req, res) => {
  try {
    const rows = await query('DELETE FROM asset_places WHERE id = $1 RETURNING id;', [Number(req.params.id)]);
    if (!rows.length) return res.status(404).json({ error: 'Place not found.' });
    res.json({ ok: true });
  } catch (error) {
    if (error.code === '23503') return res.status(409).json({ error: 'Move or delete assets at this place before deleting it.' });
    console.error('Asset place deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete asset place', details: error.message });
  }
});

const ASSET_FIRST_YEAR = 2025;
const ASSET_BASE_YEAR = 2026;
const ASSET_YEAR_HORIZON = 50;

function parseAssetYear(value, fallback = ASSET_BASE_YEAR) {
  const year = Number(value === undefined || value === null || value === '' ? fallback : value);
  if (!Number.isInteger(year) || year < ASSET_FIRST_YEAR || year > ASSET_BASE_YEAR + ASSET_YEAR_HORIZON) {
    throw Object.assign(new Error('Choose a valid asset year.'), { status: 400 });
  }
  return year;
}

function buildAssetYearList(maxYear = ASSET_BASE_YEAR) {
  const currentYear = new Date().getFullYear();
  const lastYear = Math.min(
    ASSET_BASE_YEAR + ASSET_YEAR_HORIZON,
    Math.max(ASSET_BASE_YEAR, currentYear + 15, Number(maxYear) || ASSET_BASE_YEAR),
  );
  const years = [];
  for (let year = ASSET_FIRST_YEAR; year <= lastYear; year += 1) years.push(year);
  return years;
}

async function listAssetYears() {
  const rows = await query('SELECT COALESCE(MAX(year), $1)::integer AS "maxYear" FROM assets;', [ASSET_BASE_YEAR]);
  return buildAssetYearList(rows[0]?.maxYear);
}

async function copyAssetsToYear(fromYear, toYear) {
  await query(`
    INSERT INTO assets (
      name, category_id, quantity, place_id, subplace_id,
      purchase_value, current_value, repair_status, notes, addition_amount, depreciation_percentage, year, lineage_id
    )
    SELECT
      src.name, src.category_id, src.quantity, src.place_id, src.subplace_id,
      CASE WHEN $1::int > $2::int THEN (src.quantity * src.current_value) + COALESCE(src.addition_amount, 0) ELSE src.purchase_value END,
      src.current_value, src.repair_status, src.notes, 0, src.depreciation_percentage, $1::int, src.lineage_id
    FROM assets src
    WHERE src.year = $2::int
      AND NOT EXISTS (
        SELECT 1 FROM assets dest
        WHERE dest.lineage_id = src.lineage_id AND dest.year = $1::int
      );
  `, [toYear, fromYear]);
}

async function ensureAssetYear(year) {
  const targetYear = parseAssetYear(year);
  await copyAssetsToYear(ASSET_BASE_YEAR, ASSET_FIRST_YEAR);
  for (let nextYear = ASSET_BASE_YEAR + 1; nextYear <= targetYear; nextYear += 1) {
    await copyAssetsToYear(nextYear - 1, nextYear);
  }
  await syncFollowingPurchaseValues();
  return targetYear;
}

async function syncFollowingPurchaseValues(lineageId = null, fromYear = null) {
  const params = [];
  const filters = [];
  if (lineageId != null) {
    params.push(lineageId);
    filters.push(`prev.lineage_id = $${params.length}`);
  }
  if (fromYear != null) {
    params.push(fromYear);
    filters.push(`prev.year >= $${params.length}`);
  }
  await query(`
    UPDATE assets AS next
    SET purchase_value = (prev.quantity * prev.current_value) + COALESCE(prev.addition_amount, 0),
        updated_at = NOW()
    FROM assets AS prev
    WHERE next.lineage_id = prev.lineage_id
      AND next.year = prev.year + 1
      ${filters.length ? `AND ${filters.join(' AND ')}` : ''}
      AND next.purchase_value IS DISTINCT FROM ((prev.quantity * prev.current_value) + COALESCE(prev.addition_amount, 0));
  `, params);
}

async function copyAssetForward(sourceId, sourceYear, lineageId) {
  const futureYears = await query(
    'SELECT DISTINCT year FROM assets WHERE year > $1 ORDER BY year ASC;',
    [sourceYear],
  );
  for (const row of futureYears) {
    await query(`
      INSERT INTO assets (
        name, category_id, quantity, place_id, subplace_id,
        purchase_value, current_value, repair_status, notes, addition_amount, depreciation_percentage, year, lineage_id
      )
      SELECT
        src.name, src.category_id, src.quantity, src.place_id, src.subplace_id,
        (src.quantity * src.current_value) + COALESCE(src.addition_amount, 0), src.current_value, src.repair_status, src.notes, 0, src.depreciation_percentage, $1, src.lineage_id
      FROM assets src
      WHERE src.id = $2
        AND NOT EXISTS (
          SELECT 1 FROM assets dest
          WHERE dest.lineage_id = $3 AND dest.year = $1
        );
    `, [row.year, sourceId, lineageId]);
  }
  await syncFollowingPurchaseValues(lineageId, sourceYear);
}

async function getAssetYearIdentity(id) {
  const rows = await query(
    'SELECT id, year, lineage_id AS "lineageId" FROM assets WHERE id = $1;',
    [Number(id)],
  );
  return rows[0] || null;
}

async function updateAssetsFromYear(id, setSql, params, returningSql) {
  const asset = await getAssetYearIdentity(id);
  if (!asset) return [];
  const lineageIndex = params.length + 1;
  const yearIndex = params.length + 2;
  return query(`
    UPDATE assets
    SET ${setSql}
    WHERE lineage_id = $${lineageIndex} AND year >= $${yearIndex}
    RETURNING ${returningSql};
  `, [...params, asset.lineageId, asset.year]);
}

function pickAssetForId(rows, id) {
  return (rows || []).find((row) => Number(row.id) === Number(id)) || rows?.[0] || null;
}

app.get('/api/assets', async (req, res) => {
  try {
    const year = await ensureAssetYear(parseAssetYear(req.query.year));
    const years = await listAssetYears();
    const assets = await query(`
      SELECT
        asset.id,
        asset.name,
        asset.category_id AS "categoryId",
        category.name AS "categoryName",
        asset.quantity,
        asset.place_id AS "placeId",
        place.name AS "placeName",
        asset.subplace_id AS "subplaceId",
        subplace.name AS "subplaceName",
        asset.purchase_value AS "purchaseValue",
        asset.current_value AS "currentValue",
        asset.depreciation_percentage AS "depreciationPercentage",
        COALESCE(asset.addition_amount, 0) AS "additionAmount",
        asset.repair_status AS "repairStatus",
        COALESCE(asset.notes, '') AS "notes",
        asset.year,
        asset.lineage_id AS "lineageId",
        (
          SELECT COUNT(*)::integer
          FROM asset_pictures pictures
          WHERE pictures.lineage_id = COALESCE(asset.lineage_id, asset.id)
        ) AS "pictureCount"
      FROM assets AS asset
      INNER JOIN asset_categories AS category ON category.id = asset.category_id
      INNER JOIN asset_places AS place ON place.id = asset.place_id
      LEFT JOIN asset_subplaces AS subplace ON subplace.id = asset.subplace_id
      WHERE asset.year = $1
      ORDER BY asset.name ASC, asset.id ASC;
    `, [year]);
    res.json({ assets, count: assets.length, year, years });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Assets fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch assets', details: error.message });
  }
});

app.post('/api/assets', async (req, res) => {
  try {
    const { name, categoryId, quantity, placeId, subplaceId, purchaseValue, currentValue, depreciationPercentage, repairStatus, year } = req.body || {};
    const cleanName = String(name || '').trim();
    const numericQuantity = Number(quantity);
    const numericPurchaseValue = Number(purchaseValue);
    const numericCurrentValue = currentValue === undefined || currentValue === ''
      ? numericPurchaseValue
      : Number(currentValue);
    const numericCategoryId = Number(categoryId);
    const numericPlaceId = Number(placeId);
    const assetYear = await ensureAssetYear(parseAssetYear(year));
    const normalizedRepairStatus = repairStatus || 'En service';
    const savedCurrentValue = ['Hors service', 'Vendu'].includes(normalizedRepairStatus) ? 0 : numericCurrentValue;
    const numericDepreciation = depreciationPercentage === undefined || depreciationPercentage === ''
      ? (numericPurchaseValue > 0 ? Number((((numericPurchaseValue - savedCurrentValue) / numericPurchaseValue) * 100).toFixed(2)) : 0)
      : Number(depreciationPercentage);

    if (!cleanName || !Number.isInteger(numericCategoryId) || numericCategoryId <= 0
      || !Number.isInteger(numericPlaceId) || numericPlaceId <= 0
      || !Number.isFinite(numericQuantity) || numericQuantity < 0
      || !Number.isFinite(numericPurchaseValue) || numericPurchaseValue < 0
      || !Number.isFinite(numericCurrentValue) || numericCurrentValue < 0
      || !Number.isFinite(numericDepreciation) || numericDepreciation < 0 || numericDepreciation > 100
      || !['En service', 'En panne', 'En maintenance', 'Hors service', 'Vendu'].includes(normalizedRepairStatus)) {
      return res.status(400).json({ error: 'Enter a name, category, place, and valid non-negative quantity and values.' });
    }

    const numericSubplaceId = await resolveAssetSubplaceId(numericPlaceId, subplaceId);

    const rows = await query(`
      INSERT INTO assets (name, category_id, quantity, place_id, subplace_id, purchase_value, current_value, depreciation_percentage, repair_status, year)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING id;
    `, [cleanName, numericCategoryId, numericQuantity, numericPlaceId, numericSubplaceId, numericPurchaseValue, savedCurrentValue, numericDepreciation, normalizedRepairStatus, assetYear]);
    const withLineage = await query(`
      UPDATE assets SET lineage_id = id
      WHERE id = $1
      RETURNING id, name, category_id AS "categoryId", quantity, place_id AS "placeId", subplace_id AS "subplaceId", purchase_value AS "purchaseValue", current_value AS "currentValue", repair_status AS "repairStatus", year, lineage_id AS "lineageId";
    `, [rows[0].id]);
    const asset = withLineage[0];
    await copyAssetForward(asset.id, asset.year, asset.lineageId);
    res.status(201).json({ asset });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.code === '23503') return res.status(400).json({ error: 'Select an existing category, place, and subplace.' });
    console.error('Asset creation failed:', error);
    res.status(500).json({ error: 'Unable to create asset', details: error.message });
  }
});

app.put('/api/assets/:id', async (req, res) => {
  try {
    const { name, categoryId, quantity, placeId, subplaceId, purchaseValue, currentValue, depreciationPercentage, repairStatus } = req.body || {};
    const cleanName = String(name || '').trim();
    const numericQuantity = Number(quantity);
    const numericPurchaseValue = Number(purchaseValue);
    const numericCurrentValue = currentValue === undefined || currentValue === ''
      ? numericPurchaseValue
      : Number(currentValue);
    const numericCategoryId = Number(categoryId);
    const numericPlaceId = Number(placeId);
    const normalizedRepairStatus = repairStatus || 'En service';
    const savedCurrentValue = ['Hors service', 'Vendu'].includes(normalizedRepairStatus) ? 0 : numericCurrentValue;
    const numericDepreciation = depreciationPercentage === undefined || depreciationPercentage === ''
      ? (numericPurchaseValue > 0 ? Number((((numericPurchaseValue - savedCurrentValue) / numericPurchaseValue) * 100).toFixed(2)) : 0)
      : Number(depreciationPercentage);

    if (!cleanName || !Number.isInteger(numericCategoryId) || numericCategoryId <= 0
      || !Number.isInteger(numericPlaceId) || numericPlaceId <= 0
      || !Number.isFinite(numericQuantity) || numericQuantity < 0
      || !Number.isFinite(numericPurchaseValue) || numericPurchaseValue < 0
      || !Number.isFinite(numericCurrentValue) || numericCurrentValue < 0
      || !Number.isFinite(numericDepreciation) || numericDepreciation < 0 || numericDepreciation > 100
      || !['En service', 'En panne', 'En maintenance', 'Hors service', 'Vendu'].includes(normalizedRepairStatus)) {
      return res.status(400).json({ error: 'Enter a name, category, place, and valid non-negative quantity and values.' });
    }

    const numericSubplaceId = await resolveAssetSubplaceId(numericPlaceId, subplaceId);
    const existing = await query(
      'SELECT purchase_value AS "purchaseValue", year, lineage_id AS "lineageId" FROM assets WHERE id = $1;',
      [Number(req.params.id)],
    );
    if (!existing[0]) return res.status(404).json({ error: 'Asset not found.' });
    const rows = await updateAssetsFromYear(
      req.params.id,
      `name = $1, category_id = $2, quantity = $3, place_id = $4, subplace_id = $5,
       purchase_value = CASE WHEN year = $9 THEN $6 ELSE purchase_value END,
       current_value = $7, repair_status = $8, depreciation_percentage = $10, updated_at = NOW()`,
      [cleanName, numericCategoryId, numericQuantity, numericPlaceId, numericSubplaceId, numericPurchaseValue, savedCurrentValue, normalizedRepairStatus, existing[0].year, numericDepreciation],
      'id, name, category_id AS "categoryId", quantity, place_id AS "placeId", subplace_id AS "subplaceId", purchase_value AS "purchaseValue", current_value AS "currentValue", depreciation_percentage AS "depreciationPercentage", repair_status AS "repairStatus", year, lineage_id AS "lineageId"',
    );
    const asset = pickAssetForId(rows, req.params.id);
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    await syncFollowingPurchaseValues(existing[0].lineageId, existing[0].year);
    res.json({ asset });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.code === '23503') return res.status(400).json({ error: 'Select an existing category, place, and subplace.' });
    console.error('Asset update failed:', error);
    res.status(500).json({ error: 'Unable to update asset', details: error.message });
  }
});

app.patch('/api/assets/:id/repair-status', async (req, res) => {
  try {
    const repairStatus = String(req.body?.repairStatus || '').trim();
    if (!['En service', 'En panne', 'En maintenance', 'Hors service', 'Vendu'].includes(repairStatus)) {
      return res.status(400).json({ error: 'Choose a valid asset status.' });
    }

    const forcesZeroValue = ['Hors service', 'Vendu'].includes(repairStatus);
    const rows = await updateAssetsFromYear(
      req.params.id,
      `repair_status = $1,
       current_value = ${forcesZeroValue ? '0' : 'current_value'},
       updated_at = NOW()`,
      [repairStatus],
      'id, repair_status AS "repairStatus", current_value AS "currentValue", year, lineage_id AS "lineageId"',
    );
    const asset = pickAssetForId(rows, req.params.id);
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    await syncFollowingPurchaseValues(asset.lineageId, asset.year);
    res.json({ asset });
  } catch (error) {
    console.error('Asset repair status update failed:', error);
    res.status(500).json({ error: 'Unable to update repair status', details: error.message });
  }
});

app.patch('/api/assets/:id/current-value', async (req, res) => {
  try {
    const currentValue = Number(req.body?.currentValue);
    const depreciationPercentage = Number(req.body?.depreciationPercentage);
    if (!Number.isFinite(currentValue) || currentValue < 0) {
      return res.status(400).json({ error: 'Current value must be a non-negative number.' });
    }
    if (!Number.isFinite(depreciationPercentage) || depreciationPercentage < 0 || depreciationPercentage > 100) {
      return res.status(400).json({ error: 'Depreciation must be between 0% and 100%.' });
    }

    const rows = await updateAssetsFromYear(
      req.params.id,
      `current_value = CASE WHEN repair_status IN ('Hors service', 'Vendu') THEN 0::numeric ELSE $1::numeric END,
       depreciation_percentage = $2::numeric,
       updated_at = NOW()`,
      [currentValue, depreciationPercentage],
      'id, current_value AS "currentValue", depreciation_percentage AS "depreciationPercentage", repair_status AS "repairStatus", year, lineage_id AS "lineageId"',
    );
    const asset = pickAssetForId(rows, req.params.id);
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    await syncFollowingPurchaseValues(asset.lineageId, asset.year);
    res.json({ asset });
  } catch (error) {
    console.error('Asset current value update failed:', error);
    res.status(500).json({ error: 'Unable to update current value', details: error.message });
  }
});

app.patch('/api/assets/:id/addition', async (req, res) => {
  try {
    const additionAmount = Number(req.body?.additionAmount);
    if (!Number.isFinite(additionAmount) || additionAmount < 0) {
      return res.status(400).json({ error: 'Addition amount must be a non-negative number.' });
    }

    const existing = await query(
      `SELECT id, year, lineage_id AS "lineageId", COALESCE(addition_amount, 0) AS "additionAmount"
       FROM assets WHERE id = $1;`,
      [Number(req.params.id)],
    );
    if (!existing[0]) return res.status(404).json({ error: 'Asset not found.' });

    await query(
      'UPDATE assets SET addition_amount = $1, updated_at = NOW() WHERE id = $2;',
      [additionAmount, existing[0].id],
    );
    await syncFollowingPurchaseValues(existing[0].lineageId, existing[0].year);

    const rows = await query(
      `SELECT id, purchase_value AS "purchaseValue", current_value AS "currentValue",
              COALESCE(addition_amount, 0) AS "additionAmount", year, lineage_id AS "lineageId"
       FROM assets WHERE id = $1;`,
      [existing[0].id],
    );
    res.json({ asset: rows[0] });
  } catch (error) {
    console.error('Asset addition update failed:', error);
    res.status(500).json({ error: 'Unable to update addition amount', details: error.message });
  }
});

app.patch('/api/assets/:id/notes', async (req, res) => {
  try {
    const notes = String(req.body?.notes ?? '');
    if (notes.length > 5000) {
      return res.status(400).json({ error: 'Notes must be at most 5,000 characters.' });
    }

    const rows = await updateAssetsFromYear(
      req.params.id,
      'notes = $1, updated_at = NOW()',
      [notes],
      'id, COALESCE(notes, \'\') AS "notes", year, lineage_id AS "lineageId"',
    );
    const asset = pickAssetForId(rows, req.params.id);
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    res.json({ asset });
  } catch (error) {
    console.error('Asset notes update failed:', error);
    res.status(500).json({ error: 'Unable to update asset notes', details: error.message });
  }
});

app.delete('/api/assets/:id', async (req, res) => {
  try {
    const asset = await getAssetYearIdentity(req.params.id);
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    await query('DELETE FROM assets WHERE lineage_id = $1 AND year >= $2;', [asset.lineageId, asset.year]);
    res.json({ ok: true });
  } catch (error) {
    console.error('Asset deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete asset', details: error.message });
  }
});

app.get('/api/assets/:id/pictures', async (req, res) => {
  try {
    const asset = await getAssetYearIdentity(req.params.id);
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    const pictures = await query(`
      SELECT id, url, public_id AS "publicId", original_name AS "originalName", created_at AS "createdAt"
      FROM asset_pictures
      WHERE lineage_id = $1
      ORDER BY created_at DESC, id DESC;
    `, [asset.lineageId]);
    res.json({ pictures, count: pictures.length });
  } catch (error) {
    console.error('Asset pictures fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch asset pictures', details: error.message });
  }
});

app.post('/api/assets/:id/pictures', (req, res) => {
  pictureUpload.array('pictures', 8)(req, res, async (uploadError) => {
    try {
      if (uploadError) {
        return res.status(400).json({ error: uploadError.message || 'Unable to read the selected images.' });
      }
      const asset = await getAssetYearIdentity(req.params.id);
      if (!asset) return res.status(404).json({ error: 'Asset not found.' });
      const files = req.files || [];
      if (!files.length) return res.status(400).json({ error: 'Select at least one image to upload.' });

      const saved = [];
      for (const file of files) {
        const uploaded = await uploadImageToCloudinary(file);
        const rows = await query(`
          INSERT INTO asset_pictures (lineage_id, url, public_id, original_name)
          VALUES ($1, $2, $3, $4)
          RETURNING id, url, public_id AS "publicId", original_name AS "originalName", created_at AS "createdAt";
        `, [asset.lineageId, uploaded.secure_url || uploaded.url, uploaded.public_id, file.originalname || '']);
        saved.push(rows[0]);
      }
      res.status(201).json({ pictures: saved, count: saved.length });
    } catch (error) {
      console.error('Asset picture upload failed:', error);
      res.status(error.status || 500).json({ error: error.message || 'Unable to upload asset pictures', details: error.message });
    }
  });
});

app.delete('/api/asset-pictures/:id', async (req, res) => {
  try {
    const rows = await query(
      'DELETE FROM asset_pictures WHERE id = $1 RETURNING id, public_id AS "publicId";',
      [Number(req.params.id)],
    );
    if (!rows.length) return res.status(404).json({ error: 'Picture not found.' });
    if (rows[0].publicId && config.cloudinary.apiSecret) {
      try {
        await cloudinary.uploader.destroy(rows[0].publicId);
      } catch (cloudinaryError) {
        console.warn('Cloudinary picture delete skipped:', cloudinaryError.message);
      }
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Asset picture deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete asset picture', details: error.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    const normalizedUsername = String(username || '').trim();
    const normalizedPassword = String(password || '').trim();

    if (!normalizedUsername || !normalizedPassword) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const rows = await query(
      'SELECT id, username, password, full_name, role, allowed_pages, working_warehouse, working_warehouses FROM users WHERE LOWER(username) = LOWER($1) ORDER BY (username = $1) DESC, id ASC LIMIT 1;',
      [normalizedUsername],
    );

    if (!rows.length) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const user = rows[0];
    const isAdminLogin = String(user.username).toLowerCase() === ADMIN_CREDENTIALS.username.toLowerCase()
      && String(user.role).toLowerCase() === 'admin'
      && normalizedPassword === ADMIN_CREDENTIALS.password;
    const matchesPassword = normalizedPassword === user.password;

    if (!isAdminLogin && !matchesPassword) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const safeUser = publicUser(user);
    const sessionToken = crypto.randomBytes(32).toString('hex');
    await query(`
      INSERT INTO app_sessions (session_token, user_id, expires_at)
      VALUES ($1, $2, NOW() + INTERVAL '30 days');
    `, [sessionToken, user.id]);
    safeUser.sessionToken = sessionToken;

    res.json({ user: safeUser, message: 'Login successful.' });
  } catch (error) {
    console.error('Login failed:', error);
    res.status(500).json({ error: 'Unable to authenticate user', details: error.message });
  }
});

app.get('/api/users', async (req, res) => {
  try {
    const rows = await query('SELECT id, username, full_name, role, allowed_pages, working_warehouse, working_warehouses FROM users ORDER BY username ASC;');
    const users = rows.map((user) => publicUser(user));

    res.json({ users, count: users.length });
  } catch (error) {
    console.error('Users fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch users', details: error.message });
  }
});

app.delete('/api/auth/session', async (req, res) => {
  try {
    const token = String(req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (token) await query('DELETE FROM app_sessions WHERE session_token = $1;', [token]);
    res.json({ ok: true });
  } catch (error) {
    console.error('Session revocation failed:', error);
    res.status(500).json({ error: 'Unable to revoke session', details: error.message });
  }
});

app.get('/api/team-tasks', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (!viewer) return res.status(401).json({ error: 'Sign in to access team tasks.' });
    if (!canUseTeamTasks(viewer)) return res.status(403).json({ error: 'You do not have access to team tasks.' });
    const visibilityClause = viewer.role === 'admin'
      ? ''
      : 'WHERE task.assignee_user_id = $1 OR task.created_by_user_id = $1';
    const params = [viewer.id];
    const tasks = await query(`
      SELECT
        task.id,
        task.title,
        task.description,
        task.status,
        task.assignee_user_id AS "assigneeUserId",
        COALESCE(assignee.full_name, assignee.username) AS "assigneeName",
        task.created_by_user_id AS "createdByUserId",
        COALESCE(creator.full_name, creator.username, 'Unknown user') AS "createdByName",
        EXISTS (
          SELECT 1
          FROM team_task_comments unread_comment
          LEFT JOIN team_task_reads task_read
            ON task_read.task_id = task.id AND task_read.user_id = $1
          WHERE unread_comment.task_id = task.id
            AND unread_comment.author_user_id IS DISTINCT FROM $1
            AND unread_comment.created_at > COALESCE(task_read.last_viewed_at, '-infinity'::timestamptz)
        ) AS "hasUnreadComments",
        task.created_at AS "createdAt",
        task.updated_at AS "updatedAt"
      FROM team_tasks task
      LEFT JOIN users assignee ON assignee.id = task.assignee_user_id
      LEFT JOIN users creator ON creator.id = task.created_by_user_id
      ${visibilityClause}
      ORDER BY task.updated_at DESC, task.id DESC;
    `, params);

    res.json({ tasks, count: tasks.length });
  } catch (error) {
    console.error('Team tasks fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch team tasks', details: error.message });
  }
});

app.get('/api/team-tasks/summary', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (!viewer) return res.status(401).json({ error: 'Sign in to view team task counts.' });
    if (!canUseTeamTasks(viewer)) return res.status(403).json({ error: 'You do not have access to team tasks.' });

    const assigneeClause = viewer.role === 'admin' ? '' : 'AND assignee_user_id = $1';
    const rows = await query(`
      SELECT COUNT(*)::integer AS "todoCount"
      FROM team_tasks
      WHERE status = 'todo' ${assigneeClause};
    `, viewer.role === 'admin' ? [] : [viewer.id]);
    res.json({ todoCount: rows[0]?.todoCount || 0 });
  } catch (error) {
    console.error('Team task summary fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch team task summary', details: error.message });
  }
});

app.post('/api/team-tasks', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (!viewer) return res.status(401).json({ error: 'Sign in to create team tasks.' });
    if (!canUseTeamTasks(viewer)) return res.status(403).json({ error: 'You do not have access to team tasks.' });

    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const assigneeUserId = Number(req.body?.assigneeUserId);
    const createdByUserId = Number(viewer.id);

    if (!title || title.length > 255) {
      return res.status(400).json({ error: 'Enter a task title of at most 255 characters.' });
    }
    if (!Number.isInteger(assigneeUserId) || assigneeUserId <= 0) {
      return res.status(400).json({ error: 'Choose a valid assignee.' });
    }

    const users = await query('SELECT id FROM users WHERE id = ANY($1::integer[]);', [[assigneeUserId, createdByUserId]]);
    if (!users.some((user) => Number(user.id) === assigneeUserId)
      || !users.some((user) => Number(user.id) === createdByUserId)) {
      return res.status(400).json({ error: 'The creator or assignee account was not found.' });
    }

    const inserted = await query(`
      INSERT INTO team_tasks (title, description, assignee_user_id, created_by_user_id)
      VALUES ($1, $2, $3, $4)
      RETURNING id;
    `, [title, description, assigneeUserId, createdByUserId]);
    const rows = await query(`
      SELECT
        task.id, task.title, task.description, task.status,
        task.assignee_user_id AS "assigneeUserId",
        COALESCE(assignee.full_name, assignee.username) AS "assigneeName",
        task.created_by_user_id AS "createdByUserId",
        COALESCE(creator.full_name, creator.username, 'Unknown user') AS "createdByName",
        task.created_at AS "createdAt", task.updated_at AS "updatedAt"
      FROM team_tasks task
      LEFT JOIN users assignee ON assignee.id = task.assignee_user_id
      LEFT JOIN users creator ON creator.id = task.created_by_user_id
      WHERE task.id = $1;
    `, [inserted[0].id]);

    res.status(201).json({ task: rows[0] });
  } catch (error) {
    console.error('Team task creation failed:', error);
    res.status(500).json({ error: 'Unable to create team task', details: error.message });
  }
});

app.patch('/api/team-tasks/:id/status', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (!viewer) return res.status(401).json({ error: 'Sign in to update team tasks.' });
    if (!canUseTeamTasks(viewer)) return res.status(403).json({ error: 'You do not have access to team tasks.' });

    const taskId = Number(req.params.id);
    const status = String(req.body?.status || '').trim();
    const validStatuses = ['todo', 'in_progress', 'done'];

    if (!Number.isInteger(taskId) || taskId <= 0
      || !validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Provide a valid task and status.' });
    }

    const taskRows = await query('SELECT id, assignee_user_id FROM team_tasks WHERE id = $1 LIMIT 1;', [taskId]);
    if (!taskRows.length) return res.status(404).json({ error: 'Task not found.' });
    if (viewer.role !== 'admin' && Number(taskRows[0].assignee_user_id) !== Number(viewer.id)) {
      return res.status(403).json({ error: 'Only the assignee or an admin can change this task status.' });
    }

    const updatedRows = await query(`
      UPDATE team_tasks
      SET status = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING id, title, description, status,
        assignee_user_id AS "assigneeUserId",
        created_by_user_id AS "createdByUserId",
        created_at AS "createdAt", updated_at AS "updatedAt";
    `, [status, taskId]);
    res.json({ task: updatedRows[0] });
  } catch (error) {
    console.error('Team task status update failed:', error);
    res.status(500).json({ error: 'Unable to update team task status', details: error.message });
  }
});

app.get('/api/team-tasks/:id/comments', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (!viewer) return res.status(401).json({ error: 'Sign in to access task comments.' });
    if (!canUseTeamTasks(viewer)) return res.status(403).json({ error: 'You do not have access to team tasks.' });

    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) return res.status(400).json({ error: 'Invalid task ID.' });
    const access = await getTeamTaskForViewer(taskId, viewer);
    if (access.error) return res.status(access.status).json({ error: access.error });

    const comments = await query(`
      SELECT
        comment.id,
        comment.comment,
        comment.author_user_id AS "authorUserId",
        COALESCE(author.full_name, author.username, 'Former user') AS "authorName",
        comment.created_at AS "createdAt"
      FROM team_task_comments comment
      LEFT JOIN users author ON author.id = comment.author_user_id
      WHERE comment.task_id = $1
      ORDER BY comment.created_at ASC, comment.id ASC;
    `, [taskId]);
    await query(`
      INSERT INTO team_task_reads (task_id, user_id, last_viewed_at)
      VALUES ($1, $2, COALESCE($3, NOW()))
      ON CONFLICT (task_id, user_id) DO UPDATE
      SET last_viewed_at = EXCLUDED.last_viewed_at;
    `, [taskId, viewer.id, comments.at(-1)?.createdAt || null]);
    res.json({ comments, count: comments.length });
  } catch (error) {
    console.error('Team task comments fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch task comments', details: error.message });
  }
});

app.post('/api/team-tasks/:id/comments', async (req, res) => {
  try {
    const viewer = await getTaskSessionUser(req);
    if (!viewer) return res.status(401).json({ error: 'Sign in to comment on tasks.' });
    if (!canUseTeamTasks(viewer)) return res.status(403).json({ error: 'You do not have access to team tasks.' });

    const taskId = Number(req.params.id);
    const body = String(req.body?.comment || '').trim();
    if (!Number.isInteger(taskId) || taskId <= 0 || !body || body.length > 5000) {
      return res.status(400).json({ error: 'Enter a comment of at most 5,000 characters.' });
    }

    const access = await getTeamTaskForViewer(taskId, viewer);
    if (access.error) return res.status(access.status).json({ error: access.error });
    if (!canCommentOnTeamTask(viewer, access.task)) {
      return res.status(403).json({ error: 'Only the assignee, creator, or an admin can comment on this task.' });
    }

    const inserted = await query(`
      INSERT INTO team_task_comments (task_id, author_user_id, comment)
      VALUES ($1, $2, $3)
      RETURNING id;
    `, [taskId, viewer.id, body]);
    await query('UPDATE team_tasks SET updated_at = NOW() WHERE id = $1;', [taskId]);
    const rows = await query(`
      SELECT
        task_comment.id,
        task_comment.comment,
        task_comment.author_user_id AS "authorUserId",
        COALESCE(author.full_name, author.username, 'Former user') AS "authorName",
        task_comment.created_at AS "createdAt"
      FROM team_task_comments task_comment
      LEFT JOIN users author ON author.id = task_comment.author_user_id
      WHERE task_comment.id = $1;
    `, [inserted[0].id]);
    res.status(201).json({ comment: rows[0] });
  } catch (error) {
    console.error('Team task comment creation failed:', error);
    res.status(500).json({ error: 'Unable to add task comment', details: error.message });
  }
});

app.post('/api/users', async (req, res) => {
  try {
    const { username, password, fullName, role, allowedPages } = req.body || {};
    const cleanUsername = String(username || '').trim();
    const cleanPassword = String(password || '').trim();

    if (!cleanUsername || !cleanPassword) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const safeAllowedPages = sanitizeAllowedPages(allowedPages || []);
    const safeWorkingWarehouses = requestedWorkingWarehouses(req.body || {});
    const row = await query(`
      INSERT INTO users (username, password, full_name, role, allowed_pages, working_warehouse, working_warehouses)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, username, full_name, role, allowed_pages, working_warehouse, working_warehouses;
    `, [cleanUsername, cleanPassword, String(fullName || '').trim() || cleanUsername, String(role || 'user').trim() || 'user', safeAllowedPages, safeWorkingWarehouses[0] || null, safeWorkingWarehouses]);

    const user = row[0];
    res.status(201).json({
      user: publicUser(user),
      message: 'User created successfully.',
    });
  } catch (error) {
    console.error('User creation failed:', error);
    res.status(500).json({ error: 'Unable to create user', details: error.message });
  }
});

app.put('/api/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { username, fullName, role, allowedPages, password } = req.body || {};
    const cleanUsername = String(username || '').trim();
    const safeAllowedPages = sanitizeAllowedPages(allowedPages || []);

    if (!cleanUsername) {
      return res.status(400).json({ error: 'Username is required.' });
    }

    const currentUser = await query('SELECT id, username FROM users WHERE id = $1 LIMIT 1;', [Number(id)]);
    if (!currentUser.length) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const updates = [];
    const params = [];
    updates.push('username = $' + (params.length + 1)); params.push(cleanUsername);
    updates.push('full_name = $' + (params.length + 1)); params.push(String(fullName || '').trim() || cleanUsername);
    updates.push('role = $' + (params.length + 1)); params.push(String(role || 'user').trim() || 'user');
    updates.push('allowed_pages = $' + (params.length + 1)); params.push(safeAllowedPages);
    if (
      Object.prototype.hasOwnProperty.call(req.body || {}, 'workingWarehouses')
      || Object.prototype.hasOwnProperty.call(req.body || {}, 'workingWarehouse')
    ) {
      const safeWorkingWarehouses = requestedWorkingWarehouses(req.body || {});
      updates.push('working_warehouse = $' + (params.length + 1)); params.push(safeWorkingWarehouses[0] || null);
      updates.push('working_warehouses = $' + (params.length + 1)); params.push(safeWorkingWarehouses);
    }

    if (password && String(password).trim()) {
      updates.push('password = $' + (params.length + 1));
      params.push(String(password).trim());
    }

    const row = await query(`
      UPDATE users
      SET ${updates.join(', ')}
      WHERE id = $${params.length + 1}
      RETURNING id, username, full_name, role, allowed_pages, working_warehouse, working_warehouses;
    `, [...params, Number(id)]);

    const user = row[0];
    res.json({
      user: publicUser(user),
      message: 'User updated successfully.',
    });
  } catch (error) {
    console.error('User update failed:', error);
    res.status(500).json({ error: 'Unable to update user', details: error.message });
  }
});

app.delete('/api/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const numericId = Number(id);

    if (!Number.isFinite(numericId)) {
      return res.status(400).json({ error: 'User id is invalid.' });
    }

    const rows = await query('DELETE FROM users WHERE id = $1 AND username <> $2 RETURNING id, username;', [numericId, ADMIN_CREDENTIALS.username]);

    if (!rows.length) {
      return res.status(400).json({ error: 'The admin account cannot be deleted.' });
    }

    res.json({ deleted: rows[0], message: 'User deleted successfully.' });
  } catch (error) {
    console.error('User deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete user', details: error.message });
  }
});

app.get('/api/employees', async (req, res) => {
  try {
    const employees = await query('SELECT employee_id, name FROM employees ORDER BY employee_id ASC;');
    res.json({ employees, count: employees.length });
  } catch (error) {
    console.error('Employees fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch employee list', details: error.message });
  }
});

app.get('/api/delivery-schedule', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) return res.json({ routes: [], count: 0, warehouse: null });

    const routes = await query(`
      SELECT id, wilaya, day, warehouse_name AS "warehouseName", COALESCE(driver_id::text, '') AS "driverId"
      FROM delivery_schedule
      WHERE LOWER(TRIM(warehouse_name)) = LOWER(TRIM($1))
      ORDER BY ARRAY_POSITION(ARRAY['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], day), wilaya, id;
    `, [warehouse]);
    res.json({ routes, count: routes.length, warehouse });
  } catch (error) {
    console.error('Delivery schedule fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch delivery schedule', details: error.message });
  }
});

app.post('/api/delivery-schedule', async (req, res) => {
  try {
    const wilaya = String(req.body?.wilaya || '').trim();
    const day = String(req.body?.day || '').trim();
    const warehouse = String(req.body?.warehouse || '').trim();
    const driverValue = String(req.body?.driverId || '').trim();
    const driverId = driverValue ? Number(driverValue) : null;
    const validDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

    if (!wilaya || !warehouse || !validDays.includes(day)) {
      return res.status(400).json({ error: 'Select a warehouse, wilaya, and valid day for the delivery route.' });
    }
    if (driverId !== null && (!Number.isInteger(driverId) || driverId <= 0)) {
      return res.status(400).json({ error: 'Select a valid driver.' });
    }

    const rows = await query(`
      INSERT INTO delivery_schedule (wilaya, day, warehouse_name, driver_id)
      VALUES ($1, $2, $3, $4)
      RETURNING id, wilaya, day, warehouse_name AS "warehouseName", COALESCE(driver_id::text, '') AS "driverId";
    `, [wilaya, day, warehouse, driverId]);
    res.status(201).json({ route: rows[0] });
  } catch (error) {
    if (error.code === '23503') return res.status(400).json({ error: 'Select an existing driver.' });
    console.error('Delivery route creation failed:', error);
    res.status(500).json({ error: 'Unable to save delivery route', details: error.message });
  }
});

app.delete('/api/delivery-schedule/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const warehouse = String(req.query.warehouse || '').trim();
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Delivery route id must be a positive integer.' });
    }
    if (!warehouse) return res.status(400).json({ error: 'A warehouse is required to delete a delivery route.' });
    const rows = await query(`
      DELETE FROM delivery_schedule
      WHERE id = $1 AND LOWER(TRIM(warehouse_name)) = LOWER(TRIM($2))
      RETURNING id;
    `, [id, warehouse]);
    if (!rows.length) return res.status(404).json({ error: 'Delivery route not found.' });
    res.json({ deleted: rows[0] });
  } catch (error) {
    console.error('Delivery route deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete delivery route', details: error.message });
  }
});

app.get('/api/drivers', async (req, res) => {
  try {
    const drivers = await query('SELECT id, name, phone, region, vehicle, notes, created_at AS "createdAt" FROM drivers ORDER BY name ASC;');
    res.json({ drivers, count: drivers.length });
  } catch (error) {
    console.error('Drivers fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch driver list', details: error.message });
  }
});

app.post('/api/drivers', async (req, res) => {
  try {
    const { name, phone, region, vehicle, notes } = req.body || {};

    if (!name || !phone || !region || !vehicle) {
      return res.status(400).json({ error: 'Driver name, phone, region, and vehicle are required.' });
    }

    const row = await query(`
      INSERT INTO drivers (name, phone, region, vehicle, notes)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, name, phone, region, vehicle, notes, created_at AS "createdAt";
    `, [String(name).trim(), String(phone).trim(), String(region).trim(), String(vehicle).trim(), String(notes || '').trim()]);

    res.status(201).json({ driver: row[0], message: 'Driver created successfully.' });
  } catch (error) {
    console.error('Driver creation failed:', error);
    res.status(500).json({ error: 'Unable to create driver', details: error.message });
  }
});

app.delete('/api/drivers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const rows = await query('DELETE FROM drivers WHERE id = $1 RETURNING id, name, phone, region, vehicle, notes;', [Number(id)]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Driver not found.' });
    }

    res.json({ deleted: rows[0], message: 'Driver deleted successfully.' });
  } catch (error) {
    console.error('Driver deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete driver', details: error.message });
  }
});

const RENT_SELECT = `
  id,
  name,
  place,
  monthly_price AS "monthlyPrice",
  to_char(start_date, 'YYYY-MM-DD') AS "startDate",
  to_char(end_date, 'YYYY-MM-DD') AS "endDate",
  notes,
  created_at AS "createdAt"
`;

function parseRentPayload(body) {
  const name = String(body?.name || '').trim();
  const place = String(body?.place || '').trim();
  const monthlyPrice = Number(body?.monthlyPrice);
  const startDate = String(body?.startDate || '').trim();
  const endDate = String(body?.endDate || '').trim();
  const notes = String(body?.notes || '').trim();

  if (!name || !place || !startDate) {
    return { error: 'Name, place, and start date are required.' };
  }
  if (!Number.isFinite(monthlyPrice) || monthlyPrice < 0) {
    return { error: 'Monthly price must be a number greater than or equal to zero.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate))) {
    return { error: 'Dates must use the YYYY-MM-DD format.' };
  }
  if (endDate && endDate < startDate) {
    return { error: 'End date cannot be before the start date.' };
  }

  return {
    name,
    place,
    monthlyPrice,
    startDate,
    endDate: endDate || null,
    notes,
  };
}

const RENT_PAYMENT_SELECT = `
  id,
  rent_id AS "rentId",
  to_char(paid_on, 'YYYY-MM-DD') AS "paidOn",
  to_char(coverage_start, 'YYYY-MM-DD') AS "coverageStart",
  months_covered AS "monthsCovered",
  payment_type AS "paymentType",
  amount,
  notes,
  created_at AS "createdAt"
`;

async function attachRentPayments(rents) {
  if (!rents.length) return rents;
  const payments = await query(`SELECT ${RENT_PAYMENT_SELECT} FROM rent_payments ORDER BY coverage_start ASC, id ASC;`);
  const byRent = new Map();
  for (const payment of payments) {
    const list = byRent.get(payment.rentId) || [];
    list.push(payment);
    byRent.set(payment.rentId, list);
  }
  const amounts = await query(`
    SELECT rent_id AS "rentId", to_char(month_start, 'YYYY-MM-DD') AS month, amount
    FROM rent_month_amounts
    ORDER BY month_start ASC;
  `);
  const amountsByRent = new Map();
  for (const row of amounts) {
    const list = amountsByRent.get(row.rentId) || [];
    list.push({ month: row.month, amount: Number(row.amount) });
    amountsByRent.set(row.rentId, list);
  }
  return rents.map((rent) => ({
    ...rent,
    payments: byRent.get(rent.id) || [],
    monthAmounts: amountsByRent.get(rent.id) || [],
  }));
}

app.put('/api/tcr/objectives', async (req, res) => {
  try {
    const year = Number(req.body?.year);
    const month = Number(req.body?.month);
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ error: 'Year must be between 2000 and 2100.' });
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ error: 'Month must be from 1 to 12.' });
    }
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ error: 'Objective must be a number greater than or equal to zero.' });
    }
    const rows = await query(`
      INSERT INTO tcr_sales_objectives (year, month, amount)
      VALUES ($1, $2, $3)
      ON CONFLICT (year, month)
      DO UPDATE SET amount = EXCLUDED.amount
      RETURNING year, month, amount;
    `, [year, month, amount]);
    res.json({ objective: { year: rows[0].year, month: rows[0].month, amount: Number(rows[0].amount) } });
  } catch (error) {
    console.error('TCR objective update failed:', error);
    res.status(500).json({ error: 'Unable to save the sales objective', details: error.message });
  }
});

app.put('/api/tcr/total-objectives', async (req, res) => {
  try {
    const year = Number(req.body?.year);
    const key = String(req.body?.key || '');
    const rawPercent = req.body?.percent;
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ error: 'Year must be between 2000 and 2100.' });
    }
    if (!['sales', 'consumption', 'otherVariable', 'fixed'].includes(key)) {
      return res.status(400).json({ error: 'Total objective must be for sales, consumption, other variable charges, or fixed charges.' });
    }
    const clearing = rawPercent === null || rawPercent === '';
    const percent = clearing ? null : Number(rawPercent);
    if (!clearing && (!Number.isFinite(percent) || percent < 0)) {
      return res.status(400).json({ error: 'Percentage must be zero or more.' });
    }
    if (clearing) {
      await query('DELETE FROM tcr_total_objectives WHERE year = $1 AND line_key = $2', [year, key]);
    } else {
      await query(`
        INSERT INTO tcr_total_objectives (year, line_key, percent)
        VALUES ($1, $2, $3)
        ON CONFLICT (year, line_key)
        DO UPDATE SET percent = EXCLUDED.percent
      `, [year, key, percent]);
    }
    res.json({ year, key, percent });
  } catch (error) {
    console.error('TCR total objective update failed:', error);
    res.status(500).json({ error: 'Unable to save the total objective', details: error.message });
  }
});

app.post('/api/tcr/sync', async (req, res) => {
  try {
    const year = Number(req.body?.year || req.query.year || new Date().getFullYear());
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ error: 'Year must be between 2000 and 2100.' });
    }
    const report = await syncTcrReport(year);
    res.json({ ...report, synced: true });
  } catch (error) {
    console.error('TCR sync failed:', error);
    res.status(500).json({ error: 'Unable to synchronize the TCR report', details: error.message });
  }
});

app.get('/api/tcr', async (req, res) => {
  try {
    const year = Number(req.query.year || new Date().getFullYear());
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ error: 'Year must be between 2000 and 2100.' });
    }
    const report = await getSavedTcrReport(year);
    if (!report) {
      return res.json({ year, synced: false, syncedAt: null });
    }
    res.json({ ...report, synced: true });
  } catch (error) {
    console.error('TCR report failed:', error);
    res.status(500).json({ error: 'Unable to load the TCR report', details: error.message });
  }
});

app.get('/api/rents', async (_req, res) => {
  try {
    const rents = await attachRentPayments(await query(`SELECT ${RENT_SELECT} FROM rents ORDER BY start_date DESC, name ASC;`));
    res.json({ rents, count: rents.length });
  } catch (error) {
    console.error('Rents fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch rents', details: error.message });
  }
});

app.post('/api/rents/:id/payments', async (req, res) => {
  try {
    const rentId = Number(req.params.id);
    if (!Number.isInteger(rentId) || rentId <= 0) {
      return res.status(400).json({ error: 'Rent id must be a positive integer.' });
    }

    const paidOn = String(req.body?.paidOn || '').trim();
    const coverageStart = String(req.body?.coverageStart || '').trim();
    const paymentType = String(req.body?.paymentType || 'advance').trim() === 'past' ? 'past' : 'advance';
    const monthsCovered = Number(req.body?.monthsCovered);
    const amount = Number(req.body?.amount);
    const notes = String(req.body?.notes || '').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || !/^\d{4}-\d{2}-\d{2}$/.test(coverageStart)) {
      return res.status(400).json({ error: 'Payment and coverage dates must use the YYYY-MM-DD format.' });
    }
    if (!Number.isInteger(monthsCovered) || monthsCovered < 1 || monthsCovered > 60) {
      return res.status(400).json({ error: 'Months covered must be a whole number from 1 to 60.' });
    }
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ error: 'Payment amount must be a number greater than or equal to zero.' });
    }
    if (paymentType === 'past') {
      const covered = new Date(`${coverageStart}T00:00:00`);
      const now = new Date();
      const coveredIndex = covered.getFullYear() * 12 + covered.getMonth();
      const currentIndex = now.getFullYear() * 12 + now.getMonth();
      if (!Number.isFinite(covered.getTime()) || coveredIndex >= currentIndex) {
        return res.status(400).json({ error: 'A past-month payment must cover a month that has already passed.' });
      }
    }

    const rent = await query('SELECT id FROM rents WHERE id = $1;', [rentId]);
    if (!rent.length) return res.status(404).json({ error: 'Rent not found.' });

    const rows = await query(`
      INSERT INTO rent_payments (rent_id, paid_on, coverage_start, months_covered, amount, notes, payment_type)
      VALUES ($1, $2, date_trunc('month', $3::date)::date, $4, $5, $6, $7)
      RETURNING ${RENT_PAYMENT_SELECT};
    `, [rentId, paidOn, coverageStart, monthsCovered, amount, notes, paymentType]);

    res.status(201).json({ payment: rows[0], message: 'Payment recorded.' });
  } catch (error) {
    console.error('Rent payment creation failed:', error);
    res.status(500).json({ error: 'Unable to record rent payment', details: error.message });
  }
});

app.delete('/api/rent-payments/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const rows = await query(`DELETE FROM rent_payments WHERE id = $1 RETURNING ${RENT_PAYMENT_SELECT};`, [id]);
    if (!rows.length) return res.status(404).json({ error: 'Payment not found.' });
    res.json({ deleted: rows[0], message: 'Payment deleted.' });
  } catch (error) {
    console.error('Rent payment deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete rent payment', details: error.message });
  }
});

app.put('/api/rents/:id/month-amount', async (req, res) => {
  try {
    const rentId = Number(req.params.id);
    const month = String(req.body?.month || '').trim();
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(rentId) || rentId <= 0) {
      return res.status(400).json({ error: 'Rent id must be a positive integer.' });
    }
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'Month must use the YYYY-MM format.' });
    }
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ error: 'Amount must be a number greater than or equal to zero.' });
    }

    const rent = await query('SELECT id FROM rents WHERE id = $1;', [rentId]);
    if (!rent.length) return res.status(404).json({ error: 'Rent not found.' });

    const rows = await query(`
      INSERT INTO rent_month_amounts (rent_id, month_start, amount)
      VALUES ($1, ($2 || '-01')::date, $3)
      ON CONFLICT (rent_id, month_start)
      DO UPDATE SET amount = EXCLUDED.amount
      RETURNING to_char(month_start, 'YYYY-MM-DD') AS month, amount;
    `, [rentId, month, amount]);

    res.json({ monthAmount: { month: rows[0].month, amount: Number(rows[0].amount) }, message: 'Month amount updated.' });
  } catch (error) {
    console.error('Rent month amount update failed:', error);
    res.status(500).json({ error: 'Unable to update month amount', details: error.message });
  }
});

app.post('/api/rents', async (req, res) => {
  try {
    const payload = parseRentPayload(req.body);
    if (payload.error) return res.status(400).json({ error: payload.error });

    const rows = await query(`
      INSERT INTO rents (name, place, monthly_price, start_date, end_date, notes)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING ${RENT_SELECT};
    `, [payload.name, payload.place, payload.monthlyPrice, payload.startDate, payload.endDate, payload.notes]);

    res.status(201).json({ rent: rows[0], message: 'Rent created successfully.' });
  } catch (error) {
    console.error('Rent creation failed:', error);
    res.status(500).json({ error: 'Unable to create rent', details: error.message });
  }
});

app.put('/api/rents/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Rent id must be a positive integer.' });
    }

    const payload = parseRentPayload(req.body);
    if (payload.error) return res.status(400).json({ error: payload.error });

    const rows = await query(`
      UPDATE rents
      SET name = $1, place = $2, monthly_price = $3, start_date = $4, end_date = $5, notes = $6
      WHERE id = $7
      RETURNING ${RENT_SELECT};
    `, [payload.name, payload.place, payload.monthlyPrice, payload.startDate, payload.endDate, payload.notes, id]);

    if (!rows.length) return res.status(404).json({ error: 'Rent not found.' });
    res.json({ rent: rows[0], message: 'Rent updated successfully.' });
  } catch (error) {
    console.error('Rent update failed:', error);
    res.status(500).json({ error: 'Unable to update rent', details: error.message });
  }
});

app.delete('/api/rents/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const rows = await query(`DELETE FROM rents WHERE id = $1 RETURNING ${RENT_SELECT};`, [id]);
    if (!rows.length) return res.status(404).json({ error: 'Rent not found.' });
    res.json({ deleted: rows[0], message: 'Rent deleted successfully.' });
  } catch (error) {
    console.error('Rent deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete rent', details: error.message });
  }
});

app.get('/api/logistics/orders', async (req, res) => {
  try {
    const warehouseFilter = String(req.query.warehouse || '').trim();
    const params = [];
    let warehouseClause = '';

    if (warehouseFilter) {
      const normalized = normalizeWarehouseFilter(warehouseFilter);
      const warehouseName = String(warehouseFilter).trim();

      if (normalized && normalized.id !== null) {
        warehouseClause = `WHERE (
          LOWER(COALESCE(lo.warehouse_name, '')) = LOWER($1)
          OR lo.warehouse_id = $2
          OR CAST(lo.warehouse_id AS TEXT) = $3
        )`;
        params.push(warehouseName, Number(normalized.id), String(normalized.id));
      } else {
        warehouseClause = `WHERE (
          LOWER(COALESCE(lo.warehouse_name, '')) = LOWER($1)
          OR LOWER(COALESCE(CAST(lo.warehouse_id AS TEXT), '')) = LOWER($2)
        )`;
        params.push(warehouseName, warehouseName.toLowerCase());
      }
    }

    // List payload stays lean: never ship order-detail / physical-count JSONB (major egress sink).
    const rows = await query(`
      SELECT
        lo.id,
        lo.order_number AS "orderNumber",
        lo.association_reference AS "associationReference",
        lo.customer_name AS "customerName",
        lo.customer_phone AS "customerPhone",
        lo.wilaya,
        lo.warehouse_name AS "warehouseName",
        lo.warehouse_id AS "warehouseId",
        lo.status,
        lo.employee_prepared AS "employeePrepared",
        CASE
          WHEN lo.ready_at IS NOT NULL THEN EXTRACT(EPOCH FROM (lo.ready_at - lo.created_at))
          ELSE NULL
        END AS "pendingToReadySeconds",
        CASE
          WHEN lo.delivered_at IS NOT NULL THEN EXTRACT(EPOCH FROM (lo.delivered_at - lo.created_at))
          ELSE NULL
        END AS "pendingToDeliveredSeconds",
        lo.packing_started_at AS "packingStartedAt",
        CASE
          WHEN lo.packing_started_at IS NOT NULL
          THEN EXTRACT(EPOCH FROM lo.packing_started_at)::bigint
          ELSE NULL
        END AS "packingStartedAtEpoch",
        CASE
          WHEN lo.packing_started_at IS NOT NULL AND lo.ready_at IS NOT NULL
          THEN EXTRACT(EPOCH FROM (lo.ready_at - lo.packing_started_at))
          ELSE NULL
        END AS "packingDurationSeconds",
        lo.ready_at AS "readyAt",
        COALESCE(prepared_employee.name, lo.employee_prepared) AS "preparedBy",
        counts.controller_employee_id AS "controllerEmployeeId",
        COALESCE(controller_employee.name, counts.controller_employee_id) AS "controlledBy",
        COALESCE(counts.quantities_match, false) AS "quantitiesMatch",
        lo.driver_id AS "driverId",
        d.name AS "driverName",
        COALESCE(lo.notes, '') AS "notes",
        lo.created_at AS "createdAt"
      FROM logistics_orders lo
      LEFT JOIN drivers d ON d.id = lo.driver_id
      LEFT JOIN employees prepared_employee ON prepared_employee.employee_id = lo.employee_prepared
      LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
      LEFT JOIN employees controller_employee ON controller_employee.employee_id = counts.controller_employee_id
      ${warehouseClause}
      ORDER BY lo.created_at DESC;
    `, params);

    res.json({ orders: rows, count: rows.length, warehouse: warehouseFilter || null });
  } catch (error) {
    console.error('Logistics orders fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch logistics orders', details: error.message });
  }
});

app.get('/api/logistics/statistics', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    const employee = String(req.query.employee || '').trim();
    const fromText = String(req.query.from || '').trim();
    const toText = String(req.query.to || '').trim();
    const fromDate = fromText ? new Date(`${fromText}T00:00:00`) : null;
    const toDate = toText ? new Date(`${toText}T23:59:59.999`) : null;
    const fromIso = fromDate && Number.isFinite(fromDate.getTime()) ? fromDate.toISOString() : null;
    const toIso = toDate && Number.isFinite(toDate.getTime()) ? toDate.toISOString() : null;

    const orderParams = [fromIso, toIso, warehouse || null, employee || null];
    const orderWhere = `
      ($1::timestamptz IS NULL OR lo.created_at >= $1)
      AND ($2::timestamptz IS NULL OR lo.created_at <= $2)
      AND ($3::text IS NULL OR LOWER(TRIM(COALESCE(lo.warehouse_name, ''))) = LOWER(TRIM($3)))
      AND (
        $4::text IS NULL
        OR lo.employee_prepared = $4
        OR counts.employee_prepared_id = $4
        OR counts.controller_employee_id = $4
      )
    `;
    const demandWhere = `
      ($1::timestamptz IS NULL OR dt.created_at >= $1)
      AND ($2::timestamptz IS NULL OR dt.created_at <= $2)
      AND (
        $3::text IS NULL
        OR LOWER(TRIM(COALESCE(dt.requesting_warehouse, ''))) = LOWER(TRIM($3))
        OR LOWER(TRIM(COALESCE(dt.source_warehouse, ''))) = LOWER(TRIM($3))
        OR LOWER(TRIM(COALESCE(lo.warehouse_name, ''))) = LOWER(TRIM($3))
      )
      AND (
        $4::text IS NULL
        OR lo.employee_prepared = $4
        OR counts.employee_prepared_id = $4
        OR counts.controller_employee_id = $4
        OR dt.requested_by = $4
        OR dt.updated_by = $4
      )
    `;

    const [
      summaryRows,
      statusRows,
      dailyRows,
      warehouseRows,
      wilayaRows,
      preparedRows,
      controlledRows,
      packingByEmpRows,
      deliveryByEmpRows,
      hourRows,
      weekdayRows,
      demandStatusRows,
      demandSourceRows,
      demandRequestRows,
      demandDailyRows,
      transferStatusRows,
      transferDailyRows,
      transferSourceRows,
      transferDestRows,
    ] = await Promise.all([
      query(`
        SELECT
          COUNT(*)::integer AS "totalOrders",
          COUNT(*) FILTER (WHERE lo.status = 'Pending')::integer AS pending,
          COUNT(*) FILTER (WHERE lo.status = 'Packing')::integer AS packing,
          COUNT(*) FILTER (WHERE lo.status = 'Ready')::integer AS ready,
          COUNT(*) FILTER (WHERE lo.status = 'Delivered')::integer AS delivered,
          COUNT(*) FILTER (WHERE lo.status IN ('Cancelled', 'Failed', 'Annulled'))::integer AS cancelled,
          COUNT(*) FILTER (WHERE COALESCE(counts.quantities_match, false) = true)::integer AS "matchedOrders",
          COUNT(DISTINCT NULLIF(COALESCE(lo.employee_prepared, counts.employee_prepared_id), ''))::integer AS "prepEmployees",
          COUNT(DISTINCT NULLIF(counts.controller_employee_id, ''))::integer AS "controlEmployees",
          AVG(EXTRACT(EPOCH FROM (lo.ready_at - lo.packing_started_at))) FILTER (
            WHERE lo.packing_started_at IS NOT NULL AND lo.ready_at IS NOT NULL
          ) AS "avgPackingSeconds",
          AVG(EXTRACT(EPOCH FROM (lo.ready_at - lo.created_at))) FILTER (
            WHERE lo.ready_at IS NOT NULL
          ) AS "avgReadySeconds",
          AVG(EXTRACT(EPOCH FROM (lo.delivered_at - lo.ready_at))) FILTER (
            WHERE lo.delivered_at IS NOT NULL AND lo.ready_at IS NOT NULL
          ) AS "avgDeliverySeconds",
          AVG(EXTRACT(EPOCH FROM (lo.delivered_at - lo.created_at))) FILTER (
            WHERE lo.delivered_at IS NOT NULL
          ) AS "avgCreatedToDeliveredSeconds"
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        WHERE ${orderWhere};
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(lo.status), ''), 'Unknown') AS name, COUNT(*)::integer AS value
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        WHERE ${orderWhere}
        GROUP BY 1
        ORDER BY value DESC;
      `, orderParams),
      query(`
        SELECT TO_CHAR(DATE(lo.created_at), 'YYYY-MM-DD') AS date,
          COUNT(*)::integer AS orders,
          COUNT(*) FILTER (WHERE lo.status = 'Ready')::integer AS ready,
          COUNT(*) FILTER (WHERE lo.status = 'Delivered')::integer AS delivered,
          COUNT(*) FILTER (WHERE lo.status = 'Packing')::integer AS packing
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        WHERE ${orderWhere}
        GROUP BY DATE(lo.created_at)
        ORDER BY DATE(lo.created_at) ASC;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(lo.warehouse_name), ''), 'Unknown') AS name, COUNT(*)::integer AS value
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        WHERE ${orderWhere}
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 12;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(lo.wilaya), ''), 'Unknown') AS name, COUNT(*)::integer AS value
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        WHERE ${orderWhere}
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 12;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(COALESCE(prep.name, lo.employee_prepared, counts.employee_prepared_id)), ''), 'Unassigned') AS name,
          COUNT(*)::integer AS value
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        LEFT JOIN employees prep ON prep.employee_id = lo.employee_prepared
        WHERE ${orderWhere}
          AND COALESCE(lo.employee_prepared, counts.employee_prepared_id, '') <> ''
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 15;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(COALESCE(ctrl.name, counts.controller_employee_id)), ''), 'Unassigned') AS name,
          COUNT(*)::integer AS value
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        LEFT JOIN employees ctrl ON ctrl.employee_id = counts.controller_employee_id
        WHERE ${orderWhere}
          AND COALESCE(counts.controller_employee_id, '') <> ''
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 15;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(COALESCE(prep.name, lo.employee_prepared, counts.employee_prepared_id)), ''), 'Unassigned') AS name,
          ROUND(AVG(EXTRACT(EPOCH FROM (lo.ready_at - lo.packing_started_at))) FILTER (
            WHERE lo.packing_started_at IS NOT NULL AND lo.ready_at IS NOT NULL
          ) / 60.0, 1) AS minutes
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        LEFT JOIN employees prep ON prep.employee_id = lo.employee_prepared
        WHERE ${orderWhere}
          AND lo.packing_started_at IS NOT NULL AND lo.ready_at IS NOT NULL
        GROUP BY 1
        ORDER BY minutes ASC NULLS LAST
        LIMIT 15;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(COALESCE(prep.name, lo.employee_prepared)), ''), 'Unassigned') AS name,
          ROUND(AVG(EXTRACT(EPOCH FROM (lo.delivered_at - lo.ready_at))) FILTER (
            WHERE lo.delivered_at IS NOT NULL AND lo.ready_at IS NOT NULL
          ) / 60.0, 1) AS minutes
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        LEFT JOIN employees prep ON prep.employee_id = lo.employee_prepared
        WHERE ${orderWhere}
          AND lo.delivered_at IS NOT NULL AND lo.ready_at IS NOT NULL
        GROUP BY 1
        ORDER BY minutes ASC NULLS LAST
        LIMIT 15;
      `, orderParams),
      query(`
        SELECT EXTRACT(HOUR FROM lo.created_at)::integer AS hour, COUNT(*)::integer AS value
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        WHERE ${orderWhere}
        GROUP BY 1
        ORDER BY 1 ASC;
      `, orderParams),
      query(`
        SELECT TO_CHAR(lo.created_at, 'Dy') AS name,
          EXTRACT(DOW FROM lo.created_at)::integer AS dow,
          COUNT(*)::integer AS value
        FROM logistics_orders lo
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = lo.order_number
        WHERE ${orderWhere}
        GROUP BY 1, 2
        ORDER BY 2 ASC;
      `, orderParams),
      query(`
        SELECT COALESCE(dt.status, 'unknown') AS name, COUNT(*)::integer AS value
        FROM demand_transfers dt
        LEFT JOIN logistics_orders lo ON lo.order_number = dt.order_number
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = dt.order_number
        WHERE ${demandWhere}
        GROUP BY 1
        ORDER BY value DESC;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(dt.source_warehouse), ''), 'Unknown') AS name, COUNT(*)::integer AS value
        FROM demand_transfers dt
        LEFT JOIN logistics_orders lo ON lo.order_number = dt.order_number
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = dt.order_number
        WHERE ${demandWhere}
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 12;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(dt.requesting_warehouse), ''), 'Unknown') AS name, COUNT(*)::integer AS value
        FROM demand_transfers dt
        LEFT JOIN logistics_orders lo ON lo.order_number = dt.order_number
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = dt.order_number
        WHERE ${demandWhere}
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 12;
      `, orderParams),
      query(`
        SELECT TO_CHAR(DATE(dt.created_at), 'YYYY-MM-DD') AS date, COUNT(*)::integer AS demands
        FROM demand_transfers dt
        LEFT JOIN logistics_orders lo ON lo.order_number = dt.order_number
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = dt.order_number
        WHERE ${demandWhere}
        GROUP BY DATE(dt.created_at)
        ORDER BY DATE(dt.created_at) ASC;
      `, orderParams),
      query(`
        SELECT COALESCE(status.status, 'Pending') AS name, COUNT(*)::integer AS value
        FROM logistics_transfers transfer
        LEFT JOIN logistics_transfer_statuses status ON status.transfer_reference = transfer.transfer_reference
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = transfer.transfer_reference
        WHERE ($1::timestamptz IS NULL OR transfer.document_date >= $1)
          AND ($2::timestamptz IS NULL OR transfer.document_date <= $2)
          AND (
            $3::text IS NULL
            OR LOWER(TRIM(COALESCE(transfer.warehouse_source_name, ''))) = LOWER(TRIM($3))
            OR LOWER(TRIM(COALESCE(transfer.warehouse_destination_name, ''))) = LOWER(TRIM($3))
          )
          AND (
            $4::text IS NULL
            OR counts.employee_prepared_id = $4
            OR counts.controller_employee_id = $4
          )
        GROUP BY 1
        ORDER BY value DESC;
      `, orderParams),
      query(`
        SELECT TO_CHAR(DATE(transfer.document_date), 'YYYY-MM-DD') AS date, COUNT(*)::integer AS transfers
        FROM logistics_transfers transfer
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = transfer.transfer_reference
        WHERE ($1::timestamptz IS NULL OR transfer.document_date >= $1)
          AND ($2::timestamptz IS NULL OR transfer.document_date <= $2)
          AND (
            $3::text IS NULL
            OR LOWER(TRIM(COALESCE(transfer.warehouse_source_name, ''))) = LOWER(TRIM($3))
            OR LOWER(TRIM(COALESCE(transfer.warehouse_destination_name, ''))) = LOWER(TRIM($3))
          )
          AND (
            $4::text IS NULL
            OR counts.employee_prepared_id = $4
            OR counts.controller_employee_id = $4
          )
          AND transfer.document_date IS NOT NULL
        GROUP BY DATE(transfer.document_date)
        ORDER BY DATE(transfer.document_date) ASC;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(transfer.warehouse_source_name), ''), 'Unknown') AS name, COUNT(*)::integer AS value
        FROM logistics_transfers transfer
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = transfer.transfer_reference
        WHERE ($1::timestamptz IS NULL OR transfer.document_date >= $1)
          AND ($2::timestamptz IS NULL OR transfer.document_date <= $2)
          AND (
            $3::text IS NULL
            OR LOWER(TRIM(COALESCE(transfer.warehouse_source_name, ''))) = LOWER(TRIM($3))
            OR LOWER(TRIM(COALESCE(transfer.warehouse_destination_name, ''))) = LOWER(TRIM($3))
          )
          AND (
            $4::text IS NULL
            OR counts.employee_prepared_id = $4
            OR counts.controller_employee_id = $4
          )
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 12;
      `, orderParams),
      query(`
        SELECT COALESCE(NULLIF(TRIM(transfer.warehouse_destination_name), ''), 'Unknown') AS name, COUNT(*)::integer AS value
        FROM logistics_transfers transfer
        LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = transfer.transfer_reference
        WHERE ($1::timestamptz IS NULL OR transfer.document_date >= $1)
          AND ($2::timestamptz IS NULL OR transfer.document_date <= $2)
          AND (
            $3::text IS NULL
            OR LOWER(TRIM(COALESCE(transfer.warehouse_source_name, ''))) = LOWER(TRIM($3))
            OR LOWER(TRIM(COALESCE(transfer.warehouse_destination_name, ''))) = LOWER(TRIM($3))
          )
          AND (
            $4::text IS NULL
            OR counts.employee_prepared_id = $4
            OR counts.controller_employee_id = $4
          )
        GROUP BY 1
        ORDER BY value DESC
        LIMIT 12;
      `, orderParams),
    ]);

    const summary = summaryRows[0] || {};
    const demandTotal = (demandStatusRows || []).reduce((sum, row) => sum + Number(row.value || 0), 0);
    const transferTotal = (transferStatusRows || []).reduce((sum, row) => sum + Number(row.value || 0), 0);
    const hours = Array.from({ length: 24 }, (_, hour) => {
      const found = (hourRows || []).find((row) => Number(row.hour) === hour);
      return { hour: `${String(hour).padStart(2, '0')}h`, value: found ? Number(found.value) : 0 };
    });

    res.json({
      cards: {
        totalOrders: Number(summary.totalOrders || 0),
        pending: Number(summary.pending || 0),
        packing: Number(summary.packing || 0),
        ready: Number(summary.ready || 0),
        delivered: Number(summary.delivered || 0),
        cancelled: Number(summary.cancelled || 0),
        matchedOrders: Number(summary.matchedOrders || 0),
        prepEmployees: Number(summary.prepEmployees || 0),
        controlEmployees: Number(summary.controlEmployees || 0),
        avgPackingSeconds: Number(summary.avgPackingSeconds) || null,
        avgReadySeconds: Number(summary.avgReadySeconds) || null,
        avgDeliverySeconds: Number(summary.avgDeliverySeconds) || null,
        avgCreatedToDeliveredSeconds: Number(summary.avgCreatedToDeliveredSeconds) || null,
        demandTransfers: demandTotal,
        transfers: transferTotal,
      },
      charts: {
        ordersByStatus: statusRows,
        ordersByDay: dailyRows,
        ordersByWarehouse: warehouseRows,
        ordersByWilaya: wilayaRows,
        preparedByEmployee: preparedRows,
        controlledByEmployee: controlledRows,
        packingTimeByEmployee: packingByEmpRows,
        deliveryTimeByEmployee: deliveryByEmpRows,
        ordersByHour: hours,
        ordersByWeekday: weekdayRows,
        demandByStatus: demandStatusRows,
        demandBySource: demandSourceRows,
        demandByRequesting: demandRequestRows,
        demandByDay: demandDailyRows,
        transfersByStatus: transferStatusRows,
        transfersByDay: transferDailyRows,
        transfersBySource: transferSourceRows,
        transfersByDestination: transferDestRows,
      },
    });
  } catch (error) {
    console.error('Logistics statistics fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch logistics statistics', details: error.message });
  }
});

app.get('/api/logistics/transfers', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    const rows = await query(`
      SELECT
        transfer.transfer_reference AS "reference",
        transfer.document_oid AS "id",
        transfer.document_date AS "date",
        transfer.warehouse_source_id AS "warehouseSource",
        transfer.warehouse_source_name AS "warehouseSourceName",
        transfer.warehouse_destination_id AS "warehouseDestination",
        transfer.warehouse_destination_name AS "warehouseDestinationName",
        transfer.customer_name AS "customerName",
        transfer.document_category4 AS "documentCategory4",
        COALESCE(status.status, 'Pending') AS "status",
        COALESCE(prepared_employee.name, counts.employee_prepared_id) AS "preparedBy",
        COALESCE(controller_employee.name, counts.controller_employee_id) AS "controlledBy",
        COALESCE(transfer.notes, '') AS "notes"
      FROM logistics_transfers transfer
      LEFT JOIN logistics_transfer_statuses status ON status.transfer_reference = transfer.transfer_reference
      LEFT JOIN logistics_order_physical_counts counts ON counts.order_number = transfer.transfer_reference
      LEFT JOIN employees prepared_employee ON prepared_employee.employee_id = counts.employee_prepared_id
      LEFT JOIN employees controller_employee ON controller_employee.employee_id = counts.controller_employee_id
      WHERE ($1::text IS NULL
        OR LOWER(TRIM(COALESCE(transfer.warehouse_source_name, ''))) = LOWER(TRIM($1))
        OR COALESCE(transfer.warehouse_source_id, '') = $1
        OR LOWER(TRIM(COALESCE(transfer.warehouse_destination_name, ''))) = LOWER(TRIM($1))
        OR COALESCE(transfer.warehouse_destination_id, '') = $1)
      ORDER BY transfer.document_date DESC NULLS LAST, transfer.transfer_reference DESC;
    `, [warehouse || null]);

    const transfers = rows.map((row) => ({
      ...row,
      sourceWarehouse: row.warehouseSourceName || row.warehouseSource || '—',
      destinationWarehouse: row.warehouseDestinationName || row.warehouseDestination || '—',
    }));

    const payload = normalizeJsonValue({ transfers, count: transfers.length, warehouse: warehouse || null });
    res.json(payload);
  } catch (error) {
    console.error('Logistics transfers fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch transfer records', details: error.message });
  }
});

app.post('/api/logistics/transfers/sync-odbc', async (req, res) => {
  try {
    const warehouse = String(req.body?.warehouse || req.query?.warehouse || '').trim();
    const rows = await getTransferSyncRowsFromOdbc(warehouse || null);
    const detailRows = rows.filter((row) => row.Document !== null && row.Document !== undefined);
    const transfersByReference = new Map();

    for (const row of rows || []) {
      const documentOid = String(row.id ?? row.oid ?? row.Oid ?? '').trim();
      const reference = String(row.reference ?? row.Reference ?? documentOid).trim();
      if (!reference) continue;

      const rawDate = row.date ?? row.Date ?? null;
      const documentDate = rawDate ? new Date(rawDate) : null;
      const documentCategory4 = Number(row.documentCategory4 ?? row.DocumentCategory4 ?? 19);
      transfersByReference.set(reference, {
        transfer_reference: reference,
        document_oid: documentOid || null,
        document_date: documentDate && Number.isFinite(documentDate.getTime()) ? documentDate.toISOString() : null,
        warehouse_source_id: String(row.warehouseSource ?? row.WarehouseSource ?? '').trim() || null,
        warehouse_source_name: String(row.warehouseSourceName ?? row.WarehouseSourceName ?? '').trim() || null,
        warehouse_destination_id: String(row.warehouseDestination ?? row.WarehouseDestination ?? '').trim() || null,
        warehouse_destination_name: String(row.warehouseDestinationName ?? row.WarehouseDestinationName ?? '').trim() || null,
        customer_name: String(row.customerName ?? row.CustomerName ?? row.Label1 ?? row.label1 ?? '').trim() || null,
        document_category4: Number.isFinite(documentCategory4) ? documentCategory4 : null,
      });
    }

    const transferRecords = Array.from(transfersByReference.values());
    const transferBatchSize = 500;
    for (let offset = 0; offset < transferRecords.length; offset += transferBatchSize) {
      const batch = transferRecords.slice(offset, offset + transferBatchSize);
      await query(`
        INSERT INTO logistics_transfers (
          transfer_reference, document_oid, document_date,
          warehouse_source_id, warehouse_source_name,
          warehouse_destination_id, warehouse_destination_name,
          customer_name, document_category4, synced_at
        )
        SELECT
          transfer_reference, document_oid, document_date,
          warehouse_source_id, warehouse_source_name,
          warehouse_destination_id, warehouse_destination_name,
          customer_name, document_category4, NOW()
        FROM jsonb_to_recordset($1::jsonb) AS incoming(
          transfer_reference TEXT, document_oid TEXT, document_date TIMESTAMPTZ,
          warehouse_source_id TEXT, warehouse_source_name TEXT,
          warehouse_destination_id TEXT, warehouse_destination_name TEXT,
          customer_name TEXT, document_category4 INTEGER
        )
        ON CONFLICT (transfer_reference) DO UPDATE SET
          document_oid = EXCLUDED.document_oid,
          document_date = EXCLUDED.document_date,
          warehouse_source_id = EXCLUDED.warehouse_source_id,
          warehouse_source_name = EXCLUDED.warehouse_source_name,
          warehouse_destination_id = EXCLUDED.warehouse_destination_id,
          warehouse_destination_name = EXCLUDED.warehouse_destination_name,
          customer_name = EXCLUDED.customer_name,
          document_category4 = EXCLUDED.document_category4,
          synced_at = NOW()
        WHERE logistics_transfers.document_oid IS DISTINCT FROM EXCLUDED.document_oid
          OR logistics_transfers.document_date IS DISTINCT FROM EXCLUDED.document_date
          OR logistics_transfers.warehouse_source_id IS DISTINCT FROM EXCLUDED.warehouse_source_id
          OR logistics_transfers.warehouse_source_name IS DISTINCT FROM EXCLUDED.warehouse_source_name
          OR logistics_transfers.warehouse_destination_id IS DISTINCT FROM EXCLUDED.warehouse_destination_id
          OR logistics_transfers.warehouse_destination_name IS DISTINCT FROM EXCLUDED.warehouse_destination_name
          OR logistics_transfers.customer_name IS DISTINCT FROM EXCLUDED.customer_name
          OR logistics_transfers.document_category4 IS DISTINCT FROM EXCLUDED.document_category4;
      `, [JSON.stringify(batch)]);
    }

    const detailSnapshots = buildOrderDetailSnapshots(detailRows);
    const detailBatchSize = 200;
    for (let offset = 0; offset < detailSnapshots.length; offset += detailBatchSize) {
      const batch = detailSnapshots.slice(offset, offset + detailBatchSize);
      const serializedSnapshots = JSON.stringify(
        batch.map(({ orderNumber, details }) => ({ transfer_reference: orderNumber, details })),
        (_key, value) => typeof value === 'bigint' ? value.toString() : value,
      );
      await query(`
        INSERT INTO logistics_transfer_details (transfer_reference, details, synced_at)
        SELECT transfer_reference, details, NOW()
        FROM jsonb_to_recordset($1::jsonb) AS snapshots(transfer_reference TEXT, details JSONB)
        ON CONFLICT (transfer_reference) DO UPDATE
        SET details = EXCLUDED.details, synced_at = EXCLUDED.synced_at
        WHERE logistics_transfer_details.details IS DISTINCT FROM EXCLUDED.details;
      `, [serializedSnapshots]);
    }

    res.json({
      ok: true,
      synced: transferRecords.length,
      detailsSynced: detailSnapshots.length,
      warehouse: warehouse || null,
    });
  } catch (error) {
    console.error('Logistics transfer sync failed:', error);
    res.status(500).json({ error: 'Unable to sync transfers from ODBC', details: error.message });
  }
});

app.put('/api/logistics/transfers/:reference/status', async (req, res) => {
  try {
    const reference = String(req.params.reference || '').trim();
    const status = String(req.body?.status || '').trim();
    if (!reference || !['Pending', 'Packing', 'Ready', 'Delivered'].includes(status)) {
      return res.status(400).json({ error: 'Choose a valid transfer reference and status.' });
    }

    const rows = await query(`
      INSERT INTO logistics_transfer_statuses (transfer_reference, status, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (transfer_reference) DO UPDATE
      SET status = EXCLUDED.status, updated_at = NOW()
      RETURNING transfer_reference AS "transferReference", status;
    `, [reference, status]);

    res.json({ ok: true, transfer: rows[0] });
  } catch (error) {
    console.error('Transfer status update failed:', error);
    res.status(500).json({ error: 'Unable to update transfer status', details: error.message });
  }
});

app.patch('/api/logistics/orders/:id/notes', async (req, res) => {
  try {
    const notes = String(req.body?.notes ?? '');
    if (notes.length > 5000) {
      return res.status(400).json({ error: 'Notes must be at most 5,000 characters.' });
    }

    const rows = await query(`
      UPDATE logistics_orders
      SET notes = $1
      WHERE id = $2
      RETURNING id, COALESCE(notes, '') AS "notes";
    `, [notes, Number(req.params.id)]);
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });
    res.json({ order: rows[0] });
  } catch (error) {
    console.error('Logistics order notes update failed:', error);
    res.status(500).json({ error: 'Unable to update order notes', details: error.message });
  }
});

app.patch('/api/logistics/transfers/:reference/notes', async (req, res) => {
  try {
    const reference = String(req.params.reference || '').trim();
    const notes = String(req.body?.notes ?? '');
    if (!reference) return res.status(400).json({ error: 'Transfer reference is required.' });
    if (notes.length > 5000) {
      return res.status(400).json({ error: 'Notes must be at most 5,000 characters.' });
    }

    const rows = await query(`
      UPDATE logistics_transfers
      SET notes = $1
      WHERE transfer_reference = $2
      RETURNING transfer_reference AS "reference", COALESCE(notes, '') AS "notes";
    `, [notes, reference]);
    if (!rows.length) return res.status(404).json({ error: 'Transfer not found.' });
    res.json({ transfer: rows[0] });
  } catch (error) {
    console.error('Transfer notes update failed:', error);
    res.status(500).json({ error: 'Unable to update transfer notes', details: error.message });
  }
});

async function attachOdbcSystemQuantities(details, warehouseName, { requireOdbc = false } = {}) {
  const itemOids = (details || []).map((detail) => getDetailItemOid(detail)).filter(Boolean);
  let stockByItem = new Map();

  try {
    stockByItem = await getItemStockQuantitiesFromOdbc(itemOids, warehouseName);
  } catch (error) {
    if (requireOdbc) {
      throw new Error(`Unable to read system quantities from ODBC for ${warehouseName || 'the order warehouse'}.`, {
        cause: error,
      });
    }
    console.warn('ODBC system quantity lookup failed, using inventory snapshot:', error.message);
    if (itemOids.length) {
      const params = [itemOids];
      let warehouseClause = '';
      if (String(warehouseName || '').trim()) {
        warehouseClause = 'AND TRIM(warehouse_name) ILIKE $2';
        params.push(`%${String(warehouseName).trim()}%`);
      }
      const rows = await query(`
        SELECT source_item_oid AS "sourceItemOid", SUM(current_quantity)::float AS "quantity"
        FROM inventory_items
        WHERE source_item_oid = ANY($1)
          ${warehouseClause}
        GROUP BY source_item_oid;
      `, params);
      stockByItem = new Map(
        (rows || []).map((row) => [String(row.sourceItemOid), Number(row.quantity) || 0]),
      );
    }
  }

  return (details || []).map((detail) => {
    const itemOid = getDetailItemOid(detail);
    return {
      ...detail,
      systemQuantity: itemOid && stockByItem.has(itemOid) ? stockByItem.get(itemOid) : 0,
    };
  });
}

app.get('/api/logistics/orders/:orderNumber/details', async (req, res) => {
  try {
    const orderNumber = String(req.params.orderNumber);
    const [detailRows, savedRows] = await Promise.all([
      query('SELECT details FROM logistics_order_details WHERE order_number = $1', [orderNumber]),
      query('SELECT physical_quantities, control_quantities FROM logistics_order_physical_counts WHERE order_number = $1', [orderNumber]),
    ]);
    let demandRows = [];
    try {
      demandRows = await query(`
        SELECT detail_key AS "detailKey", source_warehouse AS "sourceWarehouse", status
        FROM demand_transfers
        WHERE order_number = $1
          AND status IN ('pending', 'accepted')
      `, [orderNumber]);
    } catch (demandError) {
      console.warn('Demand transfers lookup skipped:', demandError.message);
    }
    const savedQuantities = savedRows[0]?.physical_quantities || {};
    const savedControlQuantities = savedRows[0]?.control_quantities || {};
    const demandByKey = Object.fromEntries(
      (demandRows || []).map((row) => [row.detailKey, row.sourceWarehouse]),
    );
    const details = attachSavedOrderQuantities(
      detailRows[0]?.details || [],
      savedQuantities,
      savedControlQuantities,
    ).map((detail) => ({
      ...detail,
      demandSourceWarehouse: demandByKey[detail.detailKey] || '',
    }));
    const orderWarehouseRows = await query(
      'SELECT warehouse_name AS "warehouseName" FROM logistics_orders WHERE order_number = $1',
      [orderNumber],
    );
    const hasSavedSystemQuantity = (detail) => (
      Object.prototype.hasOwnProperty.call(detail, 'systemQuantity')
      || Object.prototype.hasOwnProperty.call(detail, 'odbcSystemQuantity')
    );
    const legacyDetails = details.filter((detail) => !hasSavedSystemQuantity(detail));
    const legacyDetailsWithStock = legacyDetails.length
      ? await attachOdbcSystemQuantities(
        legacyDetails,
        orderWarehouseRows[0]?.warehouseName || req.query.warehouse || '',
        { requireOdbc: true },
      )
      : [];
    let legacyDetailIndex = 0;
    const detailsWithStock = details.map((detail) => {
      if (Object.prototype.hasOwnProperty.call(detail, 'systemQuantity')) return detail;
      if (Object.prototype.hasOwnProperty.call(detail, 'odbcSystemQuantity')) {
        return { ...detail, systemQuantity: detail.odbcSystemQuantity };
      }
      return { ...detail, systemQuantity: legacyDetailsWithStock[legacyDetailIndex++].systemQuantity };
    });
    const payload = JSON.stringify(
      { details: detailsWithStock, count: detailsWithStock.length },
      (_key, value) => typeof value === 'bigint' ? value.toString() : value,
    );
    res.type('json').send(payload);
  } catch (error) {
    console.error('Logistics order details fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch logistics order details', details: error.message });
  }
});

app.get('/api/logistics/transfers/:reference/details', async (req, res) => {
  try {
    const transferReference = String(req.params.reference);
    const [detailRows, savedRows] = await Promise.all([
      query('SELECT details FROM logistics_transfer_details WHERE transfer_reference = $1', [transferReference]),
      query('SELECT physical_quantities, control_quantities FROM logistics_order_physical_counts WHERE order_number = $1', [transferReference]),
    ]);

    const savedQuantities = savedRows[0]?.physical_quantities || {};
    const savedControlQuantities = savedRows[0]?.control_quantities || {};
    const details = attachSavedOrderQuantities(
      detailRows[0]?.details || [],
      savedQuantities,
      savedControlQuantities,
    );
    const transferWarehouseRows = await query(
      'SELECT warehouse_source_name AS "warehouseName" FROM logistics_transfers WHERE transfer_reference = $1',
      [transferReference],
    );
    const detailsWithStock = await attachOdbcSystemQuantities(
      details,
      transferWarehouseRows[0]?.warehouseName || req.query.warehouse || '',
    );

    const payload = JSON.stringify(
      { details: detailsWithStock, count: detailsWithStock.length },
      (_key, value) => typeof value === 'bigint' ? value.toString() : value,
    );
    res.type('json').send(payload);
  } catch (error) {
    console.error('Transfer details fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch transfer details', details: error.message });
  }
});

app.put('/api/logistics/orders/:orderNumber/physical-counts', async (req, res) => {
  try {
    const orderNumber = String(req.params.orderNumber);
    const input = req.body?.physicalQuantities;
    const controlInput = req.body?.controlQuantities || {};
    const demandTransferInput = req.body?.demandTransfers || {};
    const employeePrepared = String(req.body?.employeePrepared || '').trim();
    const controllerEmployeeId = String(req.body?.controllerEmployeeId || '').trim();
    const requestingWarehouse = String(req.body?.requestingWarehouse || '').trim();

    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return res.status(400).json({ error: 'Physical quantities must be provided as an object.' });
    }
    if (typeof controlInput !== 'object' || Array.isArray(controlInput)) {
      return res.status(400).json({ error: 'Control quantities must be provided as an object.' });
    }
    if (typeof demandTransferInput !== 'object' || Array.isArray(demandTransferInput)) {
      return res.status(400).json({ error: 'Demand transfers must be provided as an object.' });
    }

    const physicalQuantities = {};
    const controlQuantities = {};
    for (const [quantities, target, label] of [
      [input, physicalQuantities, 'Physical'],
      [controlInput, controlQuantities, 'Control'],
    ]) {
      for (const [detailKey, rawQuantity] of Object.entries(quantities)) {
        if (rawQuantity === '' || rawQuantity === null || rawQuantity === undefined) continue;
        const quantity = Number(rawQuantity);
        if (!Number.isFinite(quantity) || quantity < 0) {
          return res.status(400).json({ error: `${label} quantities must be non-negative numbers.` });
        }
        target[detailKey] = String(rawQuantity);
      }
    }

    const hasPhysicalQuantity = Object.keys(physicalQuantities).length > 0;
    const hasControlQuantity = Object.keys(controlQuantities).length > 0;
    const employeeRows = hasPhysicalQuantity && employeePrepared
      ? await query('SELECT employee_id FROM employees WHERE employee_id = $1 LIMIT 1', [employeePrepared])
      : [];
    const controllerRows = hasControlQuantity && controllerEmployeeId
      ? await query('SELECT employee_id FROM employees WHERE employee_id = $1 LIMIT 1', [controllerEmployeeId])
      : [];
    const assignedEmployee = employeeRows.length ? employeePrepared : '';
    const assignedController = controllerRows.length ? controllerEmployeeId : '';
    const detailRows = await query('SELECT details FROM logistics_order_details WHERE order_number = $1', [orderNumber]);
    const systemDetails = detailRows[0]?.details || [];
    const quantitiesMatch = orderQuantitiesMatch(systemDetails, physicalQuantities);
    const rows = await query(`
      WITH updated_order AS (
        UPDATE logistics_orders
        SET employee_prepared = CASE
          WHEN $3 <> '' THEN $3
          ELSE employee_prepared
        END
        WHERE order_number = $1
        RETURNING
          employee_prepared AS "employeePrepared",
          warehouse_name AS "warehouseName",
          customer_name AS "customerName"
      ), saved_counts AS (
        INSERT INTO logistics_order_physical_counts (order_number, physical_quantities, control_quantities, controller_employee_id, quantities_match, updated_at)
        SELECT $1, $2::jsonb, $4::jsonb, NULLIF($5, ''), $6, NOW()
        WHERE EXISTS (SELECT 1 FROM updated_order)
        ON CONFLICT (order_number) DO UPDATE
        SET physical_quantities = EXCLUDED.physical_quantities,
            control_quantities = EXCLUDED.control_quantities,
            controller_employee_id = COALESCE(EXCLUDED.controller_employee_id, logistics_order_physical_counts.controller_employee_id),
            quantities_match = EXCLUDED.quantities_match,
            updated_at = NOW()
        RETURNING
          updated_at AS "updatedAt",
          controller_employee_id AS "controllerEmployeeId"
      )
      SELECT
        saved_counts."updatedAt",
        saved_counts."controllerEmployeeId",
        updated_order."employeePrepared",
        updated_order."warehouseName",
        updated_order."customerName"
      FROM saved_counts
      CROSS JOIN updated_order;
    `, [orderNumber, JSON.stringify(physicalQuantities), assignedEmployee, JSON.stringify(controlQuantities), assignedController, quantitiesMatch]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    const orderWarehouse = requestingWarehouse || String(rows[0].warehouseName || '').trim();
    const customerName = String(rows[0].customerName || '').trim();
    const orderDetails = attachSavedOrderQuantities(
      systemDetails,
      physicalQuantities,
      controlQuantities,
    );

    const activeDemandKeys = [];
    for (const detail of orderDetails) {
      const systemQuantity = Number(detail.Quantity);
      const physicalQuantity = Number(physicalQuantities[detail.detailKey]);
      const sourceWarehouse = String(demandTransferInput[detail.detailKey] || '').trim();
      if (
        !sourceWarehouse
        || !Number.isFinite(systemQuantity)
        || !Number.isFinite(physicalQuantity)
        || physicalQuantity >= systemQuantity
      ) {
        continue;
      }

      const differenceQuantity = systemQuantity - physicalQuantity;
      if (differenceQuantity <= 0) continue;
      if (!orderWarehouse) {
        return res.status(400).json({ error: 'A requesting warehouse is required to create demand transfers.' });
      }
      const venteRatee = isVenteRateeSource(sourceWarehouse);
      if (!venteRatee && sourceWarehouse.toLowerCase() === orderWarehouse.toLowerCase()) {
        return res.status(400).json({ error: 'Demand transfer source warehouse must be different from the requesting warehouse.' });
      }

      activeDemandKeys.push(detail.detailKey);
      await query(`
        INSERT INTO demand_transfers (
          order_number, detail_key, product_label, customer_name, system_quantity, physical_quantity,
          difference_quantity, requesting_warehouse, source_warehouse, status, requested_by, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', NULLIF($10, ''), NOW())
        ON CONFLICT (order_number, detail_key) DO UPDATE
        SET product_label = EXCLUDED.product_label,
            customer_name = EXCLUDED.customer_name,
            system_quantity = EXCLUDED.system_quantity,
            physical_quantity = EXCLUDED.physical_quantity,
            difference_quantity = EXCLUDED.difference_quantity,
            requesting_warehouse = EXCLUDED.requesting_warehouse,
            source_warehouse = EXCLUDED.source_warehouse,
            status = CASE
              WHEN demand_transfers.status IN ('doesnt_have', 'transferred') THEN 'pending'
              ELSE demand_transfers.status
            END,
            requested_by = COALESCE(EXCLUDED.requested_by, demand_transfers.requested_by),
            updated_at = NOW()
      `, [
        orderNumber,
        detail.detailKey,
        String(detail.Label1 || '').trim() || 'Item',
        customerName,
        systemQuantity,
        physicalQuantity,
        differenceQuantity,
        orderWarehouse,
        venteRatee ? VENTE_RATEE_SOURCE : sourceWarehouse,
        assignedEmployee,
      ]);
    }

    if (activeDemandKeys.length) {
      await query(`
        DELETE FROM demand_transfers
        WHERE order_number = $1
          AND status IN ('pending', 'accepted')
          AND NOT (detail_key = ANY($2::text[]))
      `, [orderNumber, activeDemandKeys]);
    } else {
      await query(`
        DELETE FROM demand_transfers
        WHERE order_number = $1
          AND status IN ('pending', 'accepted')
      `, [orderNumber]);
    }

    res.json({
      ok: true,
      updatedAt: rows[0].updatedAt,
      employeePrepared: rows[0].employeePrepared,
      controllerEmployeeId: rows[0].controllerEmployeeId,
      demandTransferCount: activeDemandKeys.length,
    });
  } catch (error) {
    console.error('Logistics order physical quantities save failed:', error);
    res.status(500).json({ error: 'Unable to save physical quantities', details: error.message });
  }
});

function mapDemandTransferRow(row, warehouse = '') {
  const selected = String(warehouse || '').trim().toLowerCase();
  const source = String(row.sourceWarehouse || '').trim().toLowerCase();
  const requesting = String(row.requestingWarehouse || '').trim().toLowerCase();
  let direction = 'incoming';
  if (selected && requesting === selected && source !== selected) {
    direction = 'outgoing';
  } else if (selected && source === selected) {
    direction = 'incoming';
  }

  return {
    ...row,
    direction,
  };
}

app.get('/api/demand-transfers', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    if (!warehouse) {
      return res.json({ demands: [], count: 0, warehouse: null });
    }

    const rows = await query(`
      SELECT
        id,
        order_number AS "orderNumber",
        detail_key AS "detailKey",
        product_label AS "productLabel",
        system_quantity AS "systemQuantity",
        physical_quantity AS "physicalQuantity",
        difference_quantity AS "differenceQuantity",
        requesting_warehouse AS "requestingWarehouse",
        source_warehouse AS "sourceWarehouse",
        status,
        requested_by AS "requestedBy",
        updated_by AS "updatedBy",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM demand_transfers
      WHERE status IN ('pending', 'accepted')
        AND LOWER(TRIM(source_warehouse)) <> LOWER(TRIM($2))
        AND (
          LOWER(TRIM(source_warehouse)) = LOWER(TRIM($1))
          OR LOWER(TRIM(requesting_warehouse)) = LOWER(TRIM($1))
        )
      ORDER BY created_at DESC, id DESC;
    `, [warehouse, VENTE_RATEE_SOURCE]);

    const demands = rows.map((row) => mapDemandTransferRow(row, warehouse));
    res.json({ demands, count: demands.length, warehouse });
  } catch (error) {
    console.error('Demand transfers fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch demand transfers', details: error.message });
  }
});

app.get('/api/vente-ratee', async (req, res) => {
  try {
    const warehouse = String(req.query.warehouse || '').trim();
    const params = [VENTE_RATEE_SOURCE];
    let warehouseClause = '';
    if (warehouse) {
      warehouseClause = 'AND LOWER(TRIM(dt.requesting_warehouse)) = LOWER(TRIM($2))';
      params.push(warehouse);
    }

    const rows = await query(`
      SELECT
        dt.id,
        dt.order_number AS "orderNumber",
        dt.detail_key AS "detailKey",
        dt.product_label AS "productLabel",
        COALESCE(NULLIF(TRIM(dt.customer_name), ''), lo.customer_name, '') AS "customerName",
        dt.system_quantity AS "systemQuantity",
        dt.physical_quantity AS "physicalQuantity",
        dt.difference_quantity AS "differenceQuantity",
        dt.requesting_warehouse AS "requestingWarehouse",
        dt.source_warehouse AS "sourceWarehouse",
        dt.status,
        dt.requested_by AS "requestedBy",
        dt.updated_by AS "updatedBy",
        dt.created_at AS "createdAt",
        dt.updated_at AS "updatedAt"
      FROM demand_transfers dt
      LEFT JOIN logistics_orders lo ON lo.order_number = dt.order_number
      WHERE dt.status IN ('pending', 'accepted')
        AND LOWER(TRIM(dt.source_warehouse)) = LOWER(TRIM($1))
        ${warehouseClause}
      ORDER BY dt.created_at DESC, dt.id DESC;
    `, params);

    res.json({ items: rows, count: rows.length, warehouse: warehouse || null });
  } catch (error) {
    console.error('Vente ratée fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch vente ratée items', details: error.message });
  }
});

app.put('/api/vente-ratee/:id/resolve', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const updatedBy = String(req.body?.updatedBy || '').trim();
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'A valid vente ratée id is required.' });
    }

    const rows = await query(`
      UPDATE demand_transfers
      SET status = 'transferred',
          updated_by = NULLIF($2, ''),
          updated_at = NOW()
      WHERE id = $1
        AND status IN ('pending', 'accepted')
        AND LOWER(TRIM(source_warehouse)) = LOWER(TRIM($3))
      RETURNING id;
    `, [id, updatedBy, VENTE_RATEE_SOURCE]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Vente ratée item not found or already resolved.' });
    }

    res.json({ ok: true, id: rows[0].id });
  } catch (error) {
    console.error('Vente ratée resolve failed:', error);
    res.status(500).json({ error: 'Unable to resolve vente ratée item', details: error.message });
  }
});

app.put('/api/demand-transfers/bulk-status', async (req, res) => {
  try {
    const warehouse = String(req.body?.warehouse || '').trim();
    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    const updatedBy = String(req.body?.updatedBy || '').trim();
    const allowedStatuses = ['accepted', 'transferred'];

    if (!warehouse) {
      return res.status(400).json({ error: 'A warehouse is required for bulk status updates.' });
    }
    if (!allowedStatuses.includes(nextStatus)) {
      return res.status(400).json({ error: 'Bulk status must be accepted or transferred.' });
    }

    const rows = await query(`
      UPDATE demand_transfers
      SET status = $2,
          updated_by = NULLIF($3, ''),
          updated_at = NOW()
      WHERE status IN ('pending', 'accepted')
        AND LOWER(TRIM(source_warehouse)) <> LOWER(TRIM($4))
        AND (
          LOWER(TRIM(source_warehouse)) = LOWER(TRIM($1))
          OR LOWER(TRIM(requesting_warehouse)) = LOWER(TRIM($1))
        )
      RETURNING id;
    `, [warehouse, nextStatus, updatedBy, VENTE_RATEE_SOURCE]);

    res.json({ ok: true, updatedCount: rows.length, status: nextStatus });
  } catch (error) {
    console.error('Demand transfer bulk status update failed:', error);
    res.status(500).json({ error: 'Unable to update demand transfers', details: error.message });
  }
});

app.put('/api/demand-transfers/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const updatedBy = String(req.body?.updatedBy || '').trim();
    const hasStatus = Object.prototype.hasOwnProperty.call(req.body || {}, 'status');
    const hasQuantity = Object.prototype.hasOwnProperty.call(req.body || {}, 'differenceQuantity');
    const nextStatus = hasStatus ? String(req.body?.status || '').trim().toLowerCase() : null;
    const allowedStatuses = ['pending', 'accepted', 'doesnt_have', 'transferred'];

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'A valid demand transfer id is required.' });
    }
    if (!hasStatus && !hasQuantity) {
      return res.status(400).json({ error: 'Provide a status and/or difference quantity to update.' });
    }
    if (hasStatus && !allowedStatuses.includes(nextStatus)) {
      return res.status(400).json({ error: 'Status must be pending, accepted, doesnt_have, or transferred.' });
    }

    let differenceQuantity = null;
    if (hasQuantity) {
      differenceQuantity = Number(req.body?.differenceQuantity);
      if (!Number.isFinite(differenceQuantity) || differenceQuantity <= 0) {
        return res.status(400).json({ error: 'Difference quantity must be a positive number.' });
      }
    }

    const rows = await query(`
      UPDATE demand_transfers
      SET status = CASE WHEN $2::boolean THEN $3 ELSE status END,
          difference_quantity = CASE WHEN $4::boolean THEN $5 ELSE difference_quantity END,
          updated_by = NULLIF($6, ''),
          updated_at = NOW()
      WHERE id = $1
        AND status IN ('pending', 'accepted')
      RETURNING
        id,
        order_number AS "orderNumber",
        detail_key AS "detailKey",
        product_label AS "productLabel",
        system_quantity AS "systemQuantity",
        physical_quantity AS "physicalQuantity",
        difference_quantity AS "differenceQuantity",
        requesting_warehouse AS "requestingWarehouse",
        source_warehouse AS "sourceWarehouse",
        status,
        requested_by AS "requestedBy",
        updated_by AS "updatedBy",
        created_at AS "createdAt",
        updated_at AS "updatedAt";
    `, [id, hasStatus, nextStatus, hasQuantity, differenceQuantity, updatedBy]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Demand transfer not found or already closed.' });
    }

    res.json({ ok: true, demand: rows[0] });
  } catch (error) {
    console.error('Demand transfer update failed:', error);
    res.status(500).json({ error: 'Unable to update demand transfer', details: error.message });
  }
});

app.put('/api/demand-transfers/:id/status', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    const updatedBy = String(req.body?.updatedBy || '').trim();
    const allowedStatuses = ['pending', 'accepted', 'doesnt_have', 'transferred'];

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'A valid demand transfer id is required.' });
    }
    if (!allowedStatuses.includes(nextStatus)) {
      return res.status(400).json({ error: 'Status must be pending, accepted, doesnt_have, or transferred.' });
    }

    const rows = await query(`
      UPDATE demand_transfers
      SET status = $2,
          updated_by = NULLIF($3, ''),
          updated_at = NOW()
      WHERE id = $1
        AND status IN ('pending', 'accepted')
      RETURNING
        id,
        order_number AS "orderNumber",
        detail_key AS "detailKey",
        product_label AS "productLabel",
        system_quantity AS "systemQuantity",
        physical_quantity AS "physicalQuantity",
        difference_quantity AS "differenceQuantity",
        requesting_warehouse AS "requestingWarehouse",
        source_warehouse AS "sourceWarehouse",
        status,
        requested_by AS "requestedBy",
        updated_by AS "updatedBy",
        created_at AS "createdAt",
        updated_at AS "updatedAt";
    `, [id, nextStatus, updatedBy]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Demand transfer not found or already closed.' });
    }

    res.json({ ok: true, demand: rows[0] });
  } catch (error) {
    console.error('Demand transfer status update failed:', error);
    res.status(500).json({ error: 'Unable to update demand transfer status', details: error.message });
  }
});

app.put('/api/logistics/transfers/:reference/physical-counts', async (req, res) => {
  try {
    const reference = String(req.params.reference);
    const input = req.body?.physicalQuantities;
    const controlInput = req.body?.controlQuantities || {};
    const employeePrepared = String(req.body?.employeePrepared || '').trim();
    const controllerEmployeeId = String(req.body?.controllerEmployeeId || '').trim();

    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return res.status(400).json({ error: 'Physical quantities must be provided as an object.' });
    }
    if (typeof controlInput !== 'object' || Array.isArray(controlInput)) {
      return res.status(400).json({ error: 'Control quantities must be provided as an object.' });
    }

    const physicalQuantities = {};
    const controlQuantities = {};
    for (const [quantities, target, label] of [
      [input, physicalQuantities, 'Physical'],
      [controlInput, controlQuantities, 'Control'],
    ]) {
      for (const [detailKey, rawQuantity] of Object.entries(quantities)) {
        if (rawQuantity === '' || rawQuantity === null || rawQuantity === undefined) continue;
        const quantity = Number(rawQuantity);
        if (!Number.isFinite(quantity) || quantity < 0) {
          return res.status(400).json({ error: `${label} quantities must be non-negative numbers.` });
        }
        target[detailKey] = String(rawQuantity);
      }
    }

    const hasPhysicalQuantity = Object.keys(physicalQuantities).length > 0;
    const hasControlQuantity = Object.keys(controlQuantities).length > 0;
    const employeeRows = hasPhysicalQuantity && employeePrepared
      ? await query('SELECT employee_id FROM employees WHERE employee_id = $1 LIMIT 1', [employeePrepared])
      : [];
    const controllerRows = hasControlQuantity && controllerEmployeeId
      ? await query('SELECT employee_id FROM employees WHERE employee_id = $1 LIMIT 1', [controllerEmployeeId])
      : [];

    const assignedEmployee = employeeRows.length ? employeePrepared : '';
    const assignedController = controllerRows.length ? controllerEmployeeId : '';
    const detailRows = await query('SELECT details FROM logistics_transfer_details WHERE transfer_reference = $1', [reference]);
    const quantitiesMatch = orderQuantitiesMatch(detailRows[0]?.details || [], physicalQuantities);
    const rows = await query(`
      INSERT INTO logistics_order_physical_counts (order_number, physical_quantities, control_quantities, employee_prepared_id, controller_employee_id, quantities_match, updated_at)
      VALUES ($1, $2::jsonb, $3::jsonb, NULLIF($4, ''), NULLIF($5, ''), $6, NOW())
      ON CONFLICT (order_number) DO UPDATE
      SET physical_quantities = EXCLUDED.physical_quantities,
          control_quantities = EXCLUDED.control_quantities,
          employee_prepared_id = COALESCE(EXCLUDED.employee_prepared_id, logistics_order_physical_counts.employee_prepared_id),
          controller_employee_id = COALESCE(EXCLUDED.controller_employee_id, logistics_order_physical_counts.controller_employee_id),
          quantities_match = EXCLUDED.quantities_match,
          updated_at = NOW()
      RETURNING order_number, updated_at AS "updatedAt", employee_prepared_id AS "employeePrepared", controller_employee_id AS "controllerEmployeeId";
    `, [reference, JSON.stringify(physicalQuantities), JSON.stringify(controlQuantities), assignedEmployee, assignedController, quantitiesMatch]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Transfer not found.' });
    }

    res.json({
      ok: true,
      orderNumber: reference,
      updatedAt: rows[0].updatedAt,
      employeePrepared: rows[0].employeePrepared,
      controllerEmployeeId: rows[0].controllerEmployeeId,
    });
  } catch (error) {
    console.error('Transfer physical quantities save failed:', error);
    res.status(500).json({ error: 'Unable to save transfer quantities', details: error.message });
  }
});

app.post('/api/logistics/orders', async (req, res) => {
  try {
    const { orderNumber, customerName, wilaya, status, employeePrepared, createdAt, driverId, warehouseName, warehouseId } = req.body || {};

    if (!orderNumber || !customerName || !wilaya || !employeePrepared) {
      return res.status(400).json({ error: 'Order number, customer, wilaya, and employee are required.' });
    }

    const created = createdAt || new Date().toISOString();
    const insertion = await query(`
      INSERT INTO logistics_orders (order_number, customer_name, wilaya, warehouse_name, warehouse_id, status, employee_prepared, driver_id, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING
        id,
        order_number AS "orderNumber",
        customer_name AS "customerName",
        wilaya,
        warehouse_name AS "warehouseName",
        warehouse_id AS "warehouseId",
        status,
        employee_prepared AS "employeePrepared",
        driver_id AS "driverId",
        created_at AS "createdAt";
    `, [String(orderNumber).trim(), String(customerName).trim(), String(wilaya).trim(), String(warehouseName || '').trim() || null, warehouseId !== undefined && warehouseId !== null && warehouseId !== '' ? Number(warehouseId) : null, String(status || 'Pending').trim(), String(employeePrepared).trim(), driverId ? Number(driverId) : null, created]);

    const order = insertion[0];
    if (order && order.driverId) {
      const driverRows = await query('SELECT name FROM drivers WHERE id = $1', [order.driverId]);
      if (driverRows.length) {
        order.driverName = driverRows[0].name;
      }
    }

    res.status(201).json({ order, message: 'Order created successfully.' });
  } catch (error) {
    console.error('Logistics order creation failed:', error);
    if (String(error.message).includes('duplicate key')) {
      return res.status(409).json({ error: 'An order with this number already exists.' });
    }
    res.status(500).json({ error: 'Unable to create logistics order', details: error.message });
  }
});

app.post('/api/logistics/orders/sync-odbc', async (req, res) => {
  try {
    const warehouse = String(req.body?.warehouse || req.query?.warehouse || '').trim();
    const rows = await getLogisticsOrdersFromOdbc(warehouse || null);
    const detailRows = await getLogisticsOrderDetailsForSyncFromOdbc(warehouse || null);
    const ordersByNumber = new Map();

    for (const row of rows || []) {
      const orderNumber = String(row.Reference || row.reference || row.Oid || row.oid || '').trim();
      const customerName = String(
        row['Label1'] || row.label1 || row['ThirdPartyLabel'] || row.thirdPartyLabel || row['Customer'] || row.customer || 'Unknown customer'
      ).trim();
      const wilaya = String(row['Wilaya'] || row.wilaya || 'Unknown').trim();
      const warehouseId = row.WarehouseSource ?? row['WarehouseSource'] ?? null;
      const warehouseNameFromRow = String(row['WarehouseName'] || row.warehouseName || row['Depot'] || row.depot || '').trim();
      const warehouseName = warehouseNameFromRow || (warehouse ? String(warehouse).trim() : '') || (warehouseId !== null && warehouseId !== undefined ? String(warehouseId) : '');
      const customerPhone = [row.Tel1, row.Tel2, row.tel1, row.tel2]
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .filter((value, index, list) => list.indexOf(value) === index)
        .join(' / ');
      const associationReference = String(
        row.AssociationReference ?? row.associationReference ?? row.association_reference ?? '',
      ).trim() || null;

      if (!orderNumber || !customerName || !wilaya) continue;

      const createdValue = row.Date || row.date || row['Date'];
      const createdAt = createdValue ? new Date(createdValue).toISOString() : new Date().toISOString();
      const nextOrder = {
        order_number: orderNumber,
        customer_name: customerName,
        customer_phone: customerPhone || null,
        wilaya,
        warehouse_name: warehouseName,
        warehouse_id: warehouseId ? Number(warehouseId) : null,
        association_reference: associationReference,
        created_at: createdAt,
      };
      const existing = ordersByNumber.get(orderNumber);

      if (existing) {
        existing.customer_name = nextOrder.customer_name;
        existing.customer_phone = nextOrder.customer_phone;
        existing.wilaya = nextOrder.wilaya;
        existing.warehouse_name = nextOrder.warehouse_name;
        existing.warehouse_id = nextOrder.warehouse_id;
        existing.association_reference = nextOrder.association_reference;
        existing.created_at = nextOrder.created_at;
      } else {
        ordersByNumber.set(orderNumber, nextOrder);
      }
    }

    const ordersToSync = Array.from(ordersByNumber.values());
    let upsertedOrders = 0;

    const orderBatchSize = 500;
    const orderUpsertSql = `
      INSERT INTO logistics_orders (
        order_number, customer_name, customer_phone, wilaya, warehouse_name, warehouse_id,
        association_reference, status, employee_prepared, driver_id, created_at
      )
      SELECT
        order_number, customer_name, customer_phone, wilaya, warehouse_name, warehouse_id,
        association_reference, 'Pending', NULL, NULL, created_at
      FROM jsonb_to_recordset($1::jsonb) AS incoming(
        order_number TEXT,
        customer_name TEXT,
        customer_phone TEXT,
        wilaya TEXT,
        warehouse_name TEXT,
        warehouse_id INTEGER,
        association_reference TEXT,
        created_at TIMESTAMPTZ
      )
      ON CONFLICT (order_number) DO UPDATE
      SET customer_name = EXCLUDED.customer_name,
          customer_phone = EXCLUDED.customer_phone,
          wilaya = EXCLUDED.wilaya,
          warehouse_name = EXCLUDED.warehouse_name,
          warehouse_id = EXCLUDED.warehouse_id,
          association_reference = EXCLUDED.association_reference,
          created_at = EXCLUDED.created_at
      WHERE logistics_orders.customer_name IS DISTINCT FROM EXCLUDED.customer_name
         OR logistics_orders.customer_phone IS DISTINCT FROM EXCLUDED.customer_phone
         OR logistics_orders.wilaya IS DISTINCT FROM EXCLUDED.wilaya
         OR logistics_orders.warehouse_name IS DISTINCT FROM EXCLUDED.warehouse_name
         OR logistics_orders.warehouse_id IS DISTINCT FROM EXCLUDED.warehouse_id
         OR logistics_orders.association_reference IS DISTINCT FROM EXCLUDED.association_reference
         OR logistics_orders.created_at IS DISTINCT FROM EXCLUDED.created_at
      RETURNING id;
    `;

    for (let offset = 0; offset < ordersToSync.length; offset += orderBatchSize) {
      const batch = ordersToSync.slice(offset, offset + orderBatchSize);
      const result = await query(orderUpsertSql, [JSON.stringify(batch)]);
      upsertedOrders += result.length;
    }

    const detailSnapshots = buildOrderDetailSnapshots(detailRows);
    const warehouseByOrder = new Map(
      ordersToSync.map((order) => [order.order_number, order.warehouse_name || warehouse || '']),
    );
    const detailsByWarehouse = new Map();
    for (const snapshot of detailSnapshots) {
      const warehouseName = String(warehouseByOrder.get(snapshot.orderNumber) || '').trim();
      const groupKey = warehouseName.toLowerCase();
      if (!detailsByWarehouse.has(groupKey)) {
        detailsByWarehouse.set(groupKey, { warehouseName, snapshots: [] });
      }
      detailsByWarehouse.get(groupKey).snapshots.push(snapshot);
    }

    for (const { warehouseName, snapshots } of detailsByWarehouse.values()) {
      const details = snapshots.flatMap((snapshot) => snapshot.details);
      const detailsWithStock = await attachOdbcSystemQuantities(details, warehouseName, { requireOdbc: true });
      let detailIndex = 0;
      for (const snapshot of snapshots) {
        snapshot.details = snapshot.details.map(() => detailsWithStock[detailIndex++]);
      }
    }

    let upsertedDetails = 0;
    if (detailSnapshots.length) {
      const detailBatchSize = 200;
      const serializedSnapshots = JSON.parse(serializeOrderDetailSnapshots(detailSnapshots));
      for (let offset = 0; offset < serializedSnapshots.length; offset += detailBatchSize) {
        const batch = serializedSnapshots.slice(offset, offset + detailBatchSize);
        const result = await query(`
          INSERT INTO logistics_order_details (order_number, details, synced_at)
          SELECT order_number, details, NOW()
          FROM jsonb_to_recordset($1::jsonb) AS snapshots(order_number TEXT, details JSONB)
          ON CONFLICT (order_number) DO UPDATE
          SET details = EXCLUDED.details,
              synced_at = NOW()
          RETURNING order_number;
        `, [JSON.stringify(batch)]);
        upsertedDetails += result.length;
      }
    }

    const count = Math.max(upsertedOrders, upsertedDetails, ordersToSync.length);
    const savedSystemQuantities = detailSnapshots.reduce(
      (total, snapshot) => total + snapshot.details.filter((detail) => Number.isFinite(Number(detail.systemQuantity))).length,
      0,
    );
    res.json({
      ok: true,
      count,
      upsertedOrders,
      upsertedDetails,
      savedSystemQuantities,
      warehouse,
      message: warehouse
        ? `Synced ${ordersToSync.length} orders for ${warehouse} (${upsertedOrders} headers and ${upsertedDetails} detail sets updated; ${savedSystemQuantities} system quantities saved).`
        : `Synced ${ordersToSync.length} logistics orders from ODBC (${upsertedOrders} headers and ${upsertedDetails} detail sets updated; ${savedSystemQuantities} system quantities saved).`,
    });
  } catch (error) {
    console.error('ODBC logistics sync failed:', error);
    res.status(500).json({ error: 'Unable to sync logistics orders from ODBC', details: error.message });
  }
});

app.put('/api/logistics/orders/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, employeePrepared, driverId } = req.body || {};

    const updates = [];
    const params = [];

    if (status) {
      const normalizedStatus = String(status).trim();
      updates.push('status = $' + (params.length + 1));
      params.push(normalizedStatus);
      if (normalizedStatus === 'Packing') {
        updates.push('packing_started_at = NOW()');
      }
      if (normalizedStatus === 'Pending') {
        updates.push('packing_started_at = NULL');
      }
      if (normalizedStatus === 'Ready') {
        updates.push('ready_at = COALESCE(ready_at, NOW())');
        updates.push('packing_started_at = COALESCE(packing_started_at, NOW())');
      }
      if (normalizedStatus === 'Delivered') {
        updates.push('delivered_at = COALESCE(delivered_at, NOW())');
      }
    }

    if (employeePrepared !== undefined) {
      updates.push('employee_prepared = $' + (params.length + 1));
      params.push(String(employeePrepared).trim());
    }

    if (driverId !== undefined) {
      updates.push('driver_id = $' + (params.length + 1));
      params.push(driverId === '' || driverId === null ? null : Number(driverId));
    }

    if (!updates.length) {
      return res.status(400).json({ error: 'No order fields were provided for update.' });
    }

    const rows = await query(`
      UPDATE logistics_orders
      SET ${updates.join(', ')}
      WHERE id = $${params.length + 1}
      RETURNING
        id,
        order_number AS "orderNumber",
        customer_name AS "customerName",
        wilaya,
        status,
        employee_prepared AS "employeePrepared",
        driver_id AS "driverId",
        packing_started_at AS "packingStartedAt",
        CASE
          WHEN packing_started_at IS NOT NULL
          THEN EXTRACT(EPOCH FROM packing_started_at)::bigint
          ELSE NULL
        END AS "packingStartedAtEpoch",
        CASE
          WHEN packing_started_at IS NOT NULL AND ready_at IS NOT NULL
          THEN EXTRACT(EPOCH FROM (ready_at - packing_started_at))
          ELSE NULL
        END AS "packingDurationSeconds",
        ready_at AS "readyAt",
        CASE
          WHEN ready_at IS NOT NULL THEN EXTRACT(EPOCH FROM (ready_at - created_at))
          ELSE NULL
        END AS "pendingToReadySeconds",
        CASE
          WHEN delivered_at IS NOT NULL THEN EXTRACT(EPOCH FROM (delivered_at - created_at))
          ELSE NULL
        END AS "pendingToDeliveredSeconds",
        created_at AS "createdAt";
    `, [...params, Number(id)]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    const order = rows[0];
    if (order.driverId) {
      const driverRows = await query('SELECT name FROM drivers WHERE id = $1', [order.driverId]);
      if (driverRows.length) {
        order.driverName = driverRows[0].name;
      }
    }

    res.json({ order, message: 'Order updated successfully.' });
  } catch (error) {
    console.error('Logistics order update failed:', error);
    res.status(500).json({ error: 'Unable to update logistics order', details: error.message });
  }
});

app.delete('/api/logistics/orders/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const rows = await query(`
      DELETE FROM logistics_orders
      WHERE id = $1
      RETURNING
        id,
        order_number AS "orderNumber",
        customer_name AS "customerName",
        wilaya,
        status,
        employee_prepared AS "employeePrepared",
        driver_id AS "driverId",
        created_at AS "createdAt";
    `, [Number(id)]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    res.json({ deleted: rows[0], message: 'Order deleted successfully.' });
  } catch (error) {
    console.error('Logistics order deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete logistics order', details: error.message });
  }
});

app.post('/api/sync/odbc-to-supabase', async (req, res) => {
  try {
    const warehouse = req.body?.warehouse || req.query?.warehouse || null;
    const synced = await syncOdbcToSupabase(warehouse);
    res.json({ ok: true, synced, warehouse, message: warehouse ? `ODBC inventory rows for ${warehouse} synced to Supabase.` : 'ODBC inventory rows synced to Supabase.' });
  } catch (error) {
    console.error('ODBC-to-Supabase sync failed:', error);
    res.status(500).json({ error: 'Unable to sync ODBC stock to Supabase', details: error.message });
  }
});

app.post('/api/inventory/import-system-quantities', async (req, res) => {
  const warehouse = String(req.body?.warehouse || '').trim();
  if (!warehouse) {
    return res.status(400).json({ error: 'Select a warehouse before importing quantities.' });
  }

  let entries;
  try {
    entries = normalizeSystemQuantityImportRows(req.body?.items);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  try {
    const result = await importSystemQuantities(warehouse, entries);
    res.json({ ...result, warehouse });
  } catch (error) {
    console.error('System quantity import failed:', error);
    res.status(500).json({ error: 'Unable to import system quantities', details: error.message });
  }
});

app.post('/api/inventory/reconcile', async (req, res) => {
  try {
    const { item_id, physical_qty, showroom_qty, depot_qty, employee_id, notes } = req.body || {};

    if (!item_id) {
      return res.status(400).json({ error: 'item_id is required.' });
    }

    const hasParts = showroom_qty !== undefined || depot_qty !== undefined;
    const showroomQuantity = Number(showroom_qty ?? 0);
    const depotQuantity = Number(depot_qty ?? (hasParts ? 0 : physical_qty));
    const physicalQuantity = hasParts
      ? showroomQuantity + depotQuantity
      : Number(physical_qty);

    if (!Number.isInteger(showroomQuantity) || showroomQuantity < 0
      || !Number.isInteger(depotQuantity) || depotQuantity < 0
      || !Number.isInteger(physicalQuantity) || physicalQuantity < 0
      || (!hasParts && typeof physical_qty === 'undefined')) {
      return res.status(400).json({ error: 'Showroom and depot quantities must be whole numbers greater than or equal to zero.' });
    }

    const itemRows = await getItemById(item_id);
    if (!itemRows.length) {
      return res.status(404).json({ error: 'Item not found.' });
    }
    let item = itemRows[0];
    const requestedWarehouse = String(req.body?.warehouse_name || '').trim();
    if (
      requestedWarehouse
      && requestedWarehouse.toLowerCase() !== String(item.warehouse_name || '').trim().toLowerCase()
    ) {
      const scannedItem = await getItemBySkuAndWarehouse(item.sku, requestedWarehouse);
      if (!scannedItem) {
        return res.status(404).json({ error: 'Item was not found in the scanned warehouse.' });
      }
      item = scannedItem;
    }
    const savedItemId = Number(item.id);
    const warehouseName = String(item.warehouse_name || '').trim();
    const system_qty = Number(item.system_qty ?? 0);
    const result = computeReconciliation({
      item_id: savedItemId,
      physical_qty: physicalQuantity,
      system_qty,
      employee_id: employee_id || 'unknown',
      notes: notes || `Showroom ${showroomQuantity} + Depot ${depotQuantity}`,
    });

    const auditInsert = `
      INSERT INTO audit_history (item_id, employee_id, notes, expected_qty, counted_qty, delta_qty, status, warehouse_name, direction, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW());
    `;

    await query(auditInsert, [
      savedItemId,
      result.employee_id,
      result.notes,
      result.expected,
      result.counted,
      result.delta,
      result.status,
      warehouseName,
      result.direction,
    ]);

    await query(
      `INSERT INTO physical_counts
        (item_id, employee_id, notes, physical_quantity, showroom_quantity, depot_quantity, expected_quantity, difference_quantity, status, warehouse_name, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW());`,
      [
        savedItemId,
        result.employee_id,
        result.notes,
        result.counted,
        showroomQuantity,
        depotQuantity,
        result.expected,
        result.delta,
        result.status,
        warehouseName,
      ],
    );

    res.json({
      success: true,
      showroom_qty: showroomQuantity,
      depot_qty: depotQuantity,
      ...result,
    });
  } catch (error) {
    console.error('Reconciliation error:', error);
    res.status(500).json({ error: 'Unable to reconcile inventory', details: error.message });
  }
});

app.get('/api/inventory/items/:itemId/audit-history', async (req, res) => {
  try {
    const itemId = Number(req.params.itemId);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      return res.status(400).json({ error: 'Item id must be a positive integer.' });
    }

    const history = await query(`
      SELECT
        pc.id,
        pc.expected_quantity AS "systemQuantity",
        pc.physical_quantity AS "enteredQuantity",
        COALESCE(pc.showroom_quantity, 0) AS "showroomQuantity",
        CASE
          WHEN COALESCE(pc.showroom_quantity, 0) = 0 AND COALESCE(pc.depot_quantity, 0) = 0
            THEN COALESCE(pc.physical_quantity, 0)
          ELSE COALESCE(pc.depot_quantity, 0)
        END AS "depotQuantity",
        pc.difference_quantity AS "differenceQuantity",
        pc.status,
        pc.employee_id AS "employeeId",
        COALESCE(NULLIF(BTRIM(employee.name), ''), pc.employee_id, '—') AS "employeeName",
        pc.created_at AS "createdAt"
      FROM physical_counts AS pc
      LEFT JOIN employees AS employee ON employee.employee_id = pc.employee_id
      WHERE pc.item_id = $1
      ORDER BY pc.created_at DESC
      LIMIT 50;
    `, [itemId]);

    res.json({ history, count: history.length });
  } catch (error) {
    console.error('Inventory audit history fetch failed:', error);
    res.status(500).json({ error: 'Unable to fetch item audit history', details: error.message });
  }
});

async function bootstrap() {
  try {
    await initializeDatabase();
    app.listen(config.app.port, () => {
      console.log(`Inventory API running on http://localhost:${config.app.port}`);
    });
  } catch (error) {
    console.warn('Database boot warning:', error.message);
    app.listen(config.app.port, () => {
      console.log(`Inventory API running on http://localhost:${config.app.port} (degraded mode)`);
    });
  }
}

process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection:', error);
});

module.exports = app;

if (require.main === module) {
  bootstrap();

  const shutdown = () => {
    closePool().finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
