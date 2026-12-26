const { query } = require('./db');

async function initializeDatabase() {
  const inventoryTable = `
    CREATE TABLE IF NOT EXISTS inventory_items (
      id SERIAL PRIMARY KEY,
      source_item_oid VARCHAR(255),
      code VARCHAR(100),
      sku VARCHAR(100),
      name VARCHAR(255) NOT NULL,
      description TEXT,
      barcode VARCHAR(100),
      current_quantity INTEGER NOT NULL DEFAULT 0,
      unit_price NUMERIC(12,2) DEFAULT 0,
      warehouse_name VARCHAR(255),
      last_synced_at TIMESTAMP DEFAULT NOW(),
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const employeesTable = `
    CREATE TABLE IF NOT EXISTS employees (
      id SERIAL PRIMARY KEY,
      employee_id VARCHAR(100) NOT NULL UNIQUE,
      name VARCHAR(255),
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const auditTable = `
    CREATE TABLE IF NOT EXISTS audit_history (
      id SERIAL PRIMARY KEY,
      item_id INTEGER NOT NULL,
      employee_id VARCHAR(100),
      notes TEXT,
      expected_qty INTEGER NOT NULL,
      counted_qty INTEGER NOT NULL,
      delta_qty INTEGER NOT NULL,
      status VARCHAR(30) NOT NULL,
      warehouse_name VARCHAR(255) NOT NULL,
      direction VARCHAR(30),
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const physicalCountsTable = `
    CREATE TABLE IF NOT EXISTS physical_counts (
      id SERIAL PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
      employee_id VARCHAR(100),
      notes TEXT,
      physical_quantity INTEGER NOT NULL,
      showroom_quantity INTEGER NOT NULL DEFAULT 0,
      depot_quantity INTEGER NOT NULL DEFAULT 0,
      expected_quantity INTEGER NOT NULL,
      difference_quantity INTEGER NOT NULL,
      status VARCHAR(30) NOT NULL,
      warehouse_name VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const driversTable = `
    CREATE TABLE IF NOT EXISTS drivers (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      phone VARCHAR(100) NOT NULL UNIQUE,
      region VARCHAR(255) NOT NULL,
      vehicle VARCHAR(255) NOT NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const rentsTable = `
    CREATE TABLE IF NOT EXISTS rents (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      place VARCHAR(255) NOT NULL,
      monthly_price NUMERIC(12,2) NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const rentMonthAmountsTable = `
    CREATE TABLE IF NOT EXISTS rent_month_amounts (
      id SERIAL PRIMARY KEY,
      rent_id INTEGER NOT NULL REFERENCES rents(id) ON DELETE CASCADE,
      month_start DATE NOT NULL,
      amount NUMERIC(12,2) NOT NULL,
      UNIQUE (rent_id, month_start)
    );
  `;

  const rentPaymentsTable = `
    CREATE TABLE IF NOT EXISTS rent_payments (
      id SERIAL PRIMARY KEY,
      rent_id INTEGER NOT NULL REFERENCES rents(id) ON DELETE CASCADE,
      paid_on DATE NOT NULL,
      coverage_start DATE NOT NULL,
      months_covered INTEGER NOT NULL CHECK (months_covered > 0),
      payment_type VARCHAR(20) NOT NULL DEFAULT 'advance',
      amount NUMERIC(12,2) NOT NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const deliveryScheduleTable = `
    CREATE TABLE IF NOT EXISTS delivery_schedule (
      id SERIAL PRIMARY KEY,
      wilaya VARCHAR(100) NOT NULL,
      day VARCHAR(20) NOT NULL CHECK (day IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')),
      warehouse_name VARCHAR(255),
      driver_id INTEGER REFERENCES drivers(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const usersTable = `
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(100) NOT NULL UNIQUE,
      password VARCHAR(255) NOT NULL,
      full_name VARCHAR(255),
      role VARCHAR(50) NOT NULL DEFAULT 'user',
      allowed_pages TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      working_warehouse VARCHAR(255),
      working_warehouses TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const teamTasksTable = `
    CREATE TABLE IF NOT EXISTS team_tasks (
      id SERIAL PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      assignee_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const teamTaskCommentsTable = `
    CREATE TABLE IF NOT EXISTS team_task_comments (
      id SERIAL PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES team_tasks(id) ON DELETE CASCADE,
      author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      comment TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const teamTaskReadsTable = `
    CREATE TABLE IF NOT EXISTS team_task_reads (
      task_id INTEGER NOT NULL REFERENCES team_tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (task_id, user_id)
    );
  `;

  const appSessionsTable = `
    CREATE TABLE IF NOT EXISTS app_sessions (
      session_token VARCHAR(128) PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const logisticsOrdersTable = `
    CREATE TABLE IF NOT EXISTS logistics_orders (
      id SERIAL PRIMARY KEY,
      order_number VARCHAR(100) NOT NULL UNIQUE,
      customer_name VARCHAR(255) NOT NULL,
      wilaya VARCHAR(255) NOT NULL,
      warehouse_name VARCHAR(255),
      warehouse_id INTEGER,
      association_reference VARCHAR(255),
      status VARCHAR(50) NOT NULL DEFAULT 'Pending',
      employee_prepared VARCHAR(100),
      driver_id INTEGER REFERENCES drivers(id) ON DELETE SET NULL,
      ready_at TIMESTAMP,
      delivered_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `;

  const logisticsOrderPhysicalCountsTable = `
    CREATE TABLE IF NOT EXISTS logistics_order_physical_counts (
      order_number VARCHAR(100) PRIMARY KEY,
      physical_quantities JSONB NOT NULL DEFAULT '{}'::jsonb,
      control_quantities JSONB NOT NULL DEFAULT '{}'::jsonb,
      employee_prepared_id VARCHAR(100),
      controller_employee_id VARCHAR(100),
      quantities_match BOOLEAN NOT NULL DEFAULT false,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const logisticsOrderDetailsTable = `
    CREATE TABLE IF NOT EXISTS logistics_order_details (
      order_number VARCHAR(100) PRIMARY KEY,
      details JSONB NOT NULL DEFAULT '[]'::jsonb,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const logisticsTransferStatusesTable = `
    CREATE TABLE IF NOT EXISTS logistics_transfer_statuses (
      transfer_reference VARCHAR(100) PRIMARY KEY,
      status VARCHAR(50) NOT NULL DEFAULT 'Pending',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const logisticsTransfersTable = `
    CREATE TABLE IF NOT EXISTS logistics_transfers (
      transfer_reference VARCHAR(100) PRIMARY KEY,
      document_oid VARCHAR(100),
      document_date TIMESTAMPTZ,
      warehouse_source_id VARCHAR(100),
      warehouse_source_name VARCHAR(255),
      warehouse_destination_id VARCHAR(100),
      warehouse_destination_name VARCHAR(255),
      customer_name VARCHAR(255),
      document_category4 INTEGER,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const logisticsTransferDetailsTable = `
    CREATE TABLE IF NOT EXISTS logistics_transfer_details (
      transfer_reference VARCHAR(100) PRIMARY KEY,
      details JSONB NOT NULL DEFAULT '[]'::jsonb,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const demandTransfersTable = `
    CREATE TABLE IF NOT EXISTS demand_transfers (
      id SERIAL PRIMARY KEY,
      order_number VARCHAR(100) NOT NULL,
      detail_key TEXT NOT NULL,
      product_label VARCHAR(255) NOT NULL DEFAULT '',
      customer_name VARCHAR(255) NOT NULL DEFAULT '',
      system_quantity NUMERIC(14,4) NOT NULL DEFAULT 0,
      physical_quantity NUMERIC(14,4) NOT NULL DEFAULT 0,
      difference_quantity NUMERIC(14,4) NOT NULL DEFAULT 0,
      requesting_warehouse VARCHAR(255) NOT NULL,
      source_warehouse VARCHAR(255) NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'doesnt_have', 'transferred')),
      requested_by VARCHAR(100),
      updated_by VARCHAR(100),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (order_number, detail_key)
    );
  `;

  const assetCategoriesTable = `
    CREATE TABLE IF NOT EXISTS asset_categories (
      id SERIAL PRIMARY KEY,
      name VARCHAR(150) NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const assetPlacesTable = `
    CREATE TABLE IF NOT EXISTS asset_places (
      id SERIAL PRIMARY KEY,
      name VARCHAR(150) NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const assetSubplacesTable = `
    CREATE TABLE IF NOT EXISTS asset_subplaces (
      id SERIAL PRIMARY KEY,
      place_id INTEGER NOT NULL REFERENCES asset_places(id) ON DELETE CASCADE,
      name VARCHAR(150) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (place_id, name)
    );
  `;

  const assetsTable = `
    CREATE TABLE IF NOT EXISTS assets (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      category_id INTEGER NOT NULL REFERENCES asset_categories(id) ON DELETE RESTRICT,
      quantity NUMERIC(12,2) NOT NULL DEFAULT 1 CHECK (quantity >= 0),
      place_id INTEGER NOT NULL REFERENCES asset_places(id) ON DELETE RESTRICT,
      subplace_id INTEGER REFERENCES asset_subplaces(id) ON DELETE RESTRICT,
      purchase_value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (purchase_value >= 0),
      current_value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (current_value >= 0),
      repair_status VARCHAR(30) NOT NULL DEFAULT 'En service' CHECK (repair_status IN ('En service', 'En panne', 'En maintenance', 'Hors service', 'Vendu')),
      year INTEGER NOT NULL DEFAULT 2026,
      lineage_id INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;

  const sampleSeed = `
    INSERT INTO inventory_items (source_item_oid, sku, name, description, barcode, current_quantity, unit_price, warehouse_name)
    VALUES
      ('demo-1001', 'SKU-1001', 'Packing Tape Roll', 'Industrial tape for shipping', '9781001', 42, 8.75, 'Main warehouse'),
      ('demo-1002', 'SKU-1002', 'Safety Gloves', 'Large-size work gloves', '9781002', 18, 12.50, 'Main warehouse'),
      ('demo-1003', 'SKU-1003', 'Pallet Wrap', 'Stretch film - 500mm', '9781003', 31, 19.90, 'Main warehouse')
    ON CONFLICT (source_item_oid, warehouse_name) DO NOTHING;
  `;

  const sampleDrivers = `
    INSERT INTO drivers (name, phone, region, vehicle, notes)
    VALUES
      ('Samir Benali', '+213 555 0101', 'Algiers', 'Truck 12', 'Primary city deliveries'),
      ('Nadia Khelifi', '+213 555 0102', 'Oran', 'Van 04', 'Cold chain support'),
      ('Yacine Merabet', '+213 555 0103', 'Constantine', 'Truck 09', 'Weekend route coverage')
    ON CONFLICT (phone) DO NOTHING;
  `;

  const sampleUsers = `
    INSERT INTO users (username, password, full_name, role, allowed_pages, working_warehouse)
    VALUES
      ('admin', '20199@Ima', 'System Administrator', 'admin', ARRAY['inventory', 'logistics', 'drivers', 'schedule'], 'ORAN'),
      ('warehouse', 'warehouse123', 'Warehouse Operator', 'user', ARRAY['inventory', 'logistics'], 'BENZARGA CENTRAL'),
      ('dispatch', 'dispatch123', 'Dispatch Agent', 'user', ARRAY['logistics', 'drivers', 'schedule'], 'ORAN')
    ON CONFLICT (username) DO NOTHING;
  `;

  const sampleLogisticsOrders = `
    INSERT INTO logistics_orders (order_number, customer_name, wilaya, status, employee_prepared, created_at)
    VALUES
      ('ORD-1001', 'Northstar Retail', 'Algiers', 'Pending', 'E-204', '2026-09-19T08:30:00'),
      ('ORD-1002', 'Metro Supplies', 'Oran', 'Ready', 'E-118', '2026-09-19T10:15:00'),
      ('ORD-1003', 'Blue Horizon', 'Constantine', 'Packing', 'E-301', '2026-09-19T12:05:00'),
      ('ORD-1004', 'Al Atlas Group', 'Tlemcen', 'Delivered', 'E-407', '2026-09-19T14:40:00')
    ON CONFLICT (order_number) DO NOTHING;
  `;

  await query(inventoryTable);
  await query(`
    ALTER TABLE inventory_items
    ADD COLUMN IF NOT EXISTS code VARCHAR(100),
    ADD COLUMN IF NOT EXISTS colisage NUMERIC,
    ADD COLUMN IF NOT EXISTS packing_label TEXT;
  `);
  await query(employeesTable);
  await query('ALTER TABLE inventory_items DROP CONSTRAINT IF EXISTS inventory_items_source_item_oid_key;');
  await query('DROP INDEX IF EXISTS inventory_items_source_item_oid_key;');
  await query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_items_source_warehouse
    ON inventory_items(source_item_oid, warehouse_name);
  `);
  await query(auditTable);
  await query(physicalCountsTable);
  await query(`
    ALTER TABLE physical_counts
    ADD COLUMN IF NOT EXISTS showroom_quantity INTEGER NOT NULL DEFAULT 0;
  `);
  await query(`
    ALTER TABLE physical_counts
    ADD COLUMN IF NOT EXISTS depot_quantity INTEGER NOT NULL DEFAULT 0;
  `);
  await query(`
    UPDATE physical_counts
    SET depot_quantity = physical_quantity
    WHERE COALESCE(showroom_quantity, 0) = 0
      AND COALESCE(depot_quantity, 0) = 0
      AND COALESCE(physical_quantity, 0) <> 0;
  `);
  await query(driversTable);
  const tcrSalesObjectivesTable = `
    CREATE TABLE IF NOT EXISTS tcr_sales_objectives (
      year INTEGER NOT NULL,
      month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
      amount NUMERIC(14,2) NOT NULL DEFAULT 0,
      PRIMARY KEY (year, month)
    );
  `;

  await query(rentsTable);
  await query(rentMonthAmountsTable);
  await query(tcrSalesObjectivesTable);
  await query(`
    CREATE TABLE IF NOT EXISTS tcr_reports (
      year INTEGER PRIMARY KEY,
      payload JSONB NOT NULL,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS tcr_total_objectives (
      year INTEGER NOT NULL,
      line_key VARCHAR(40) NOT NULL,
      percent NUMERIC(16,2),
      PRIMARY KEY (year, line_key)
    );
  `);
  await query(`
    ALTER TABLE tcr_total_objectives
    ALTER COLUMN percent TYPE NUMERIC(16,2);
  `);
  await query(rentPaymentsTable);
  await query(`
    ALTER TABLE rent_payments
    ADD COLUMN IF NOT EXISTS payment_type VARCHAR(20) NOT NULL DEFAULT 'advance';
  `);
  await query(deliveryScheduleTable);
  await query('ALTER TABLE delivery_schedule ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(255);');
  await query(usersTable);
  await query(appSessionsTable);
  await query(teamTasksTable);
  await query(teamTaskCommentsTable);
  await query(teamTaskReadsTable);
  await query('ALTER TABLE users ADD COLUMN IF NOT EXISTS working_warehouse VARCHAR(255);');
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS working_warehouses TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];");
  await query(`
    UPDATE users
    SET working_warehouses = ARRAY[working_warehouse]
    WHERE working_warehouse IS NOT NULL
      AND TRIM(working_warehouse) <> ''
      AND (working_warehouses IS NULL OR cardinality(working_warehouses) = 0);
  `);
  await query(logisticsOrdersTable);
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(255);');
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS warehouse_id INTEGER;');
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS ready_at TIMESTAMP;');
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP;');
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS packing_started_at TIMESTAMPTZ;');
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(500);');
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS association_reference VARCHAR(255);');
  await query(`
    DO $$ BEGIN
      ALTER TABLE logistics_orders
      ALTER COLUMN packing_started_at TYPE TIMESTAMPTZ
      USING packing_started_at AT TIME ZONE COALESCE(current_setting('TIMEZONE', true), 'UTC');
    EXCEPTION WHEN others THEN NULL;
    END $$;
  `);
  await query(logisticsOrderPhysicalCountsTable);
  await query(logisticsOrderDetailsTable);
  await query(logisticsTransferStatusesTable);
  await query(logisticsTransfersTable);
  await query(logisticsTransferDetailsTable);
  await query(demandTransfersTable);
  await query(`
    ALTER TABLE demand_transfers
    ADD COLUMN IF NOT EXISTS customer_name VARCHAR(255) NOT NULL DEFAULT '';
  `);
  await query(`
    CREATE INDEX IF NOT EXISTS idx_demand_transfers_source_status
    ON demand_transfers (LOWER(TRIM(source_warehouse)), status);
  `);
  await query(`
    CREATE INDEX IF NOT EXISTS idx_demand_transfers_order_number
    ON demand_transfers (order_number);
  `);
  await query(`
    UPDATE demand_transfers dt
    SET customer_name = TRIM(lo.customer_name)
    FROM logistics_orders lo
    WHERE dt.order_number = lo.order_number
      AND TRIM(COALESCE(dt.customer_name, '')) = ''
      AND TRIM(COALESCE(lo.customer_name, '')) <> '';
  `);
  await query(assetCategoriesTable);
  await query(assetPlacesTable);
  await query(assetSubplacesTable);
  await query(assetsTable);
  await query('ALTER TABLE assets ADD COLUMN IF NOT EXISTS current_value NUMERIC(14,2);');
  await query('UPDATE assets SET current_value = purchase_value WHERE current_value IS NULL;');
  await query('ALTER TABLE assets ALTER COLUMN current_value SET DEFAULT 0;');
  await query('ALTER TABLE assets ALTER COLUMN current_value SET NOT NULL;');
  await query(`
    ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS subplace_id INTEGER REFERENCES asset_subplaces(id) ON DELETE RESTRICT;
  `);
  await query(`
    ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS repair_status VARCHAR(30) NOT NULL DEFAULT 'En service';
  `);
  await query('ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_repair_status_check;');
  await query('ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_irreparable_value_check;');
  await query('ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_zero_value_status_check;');
  await query(`
    UPDATE assets
    SET repair_status = CASE repair_status
      WHEN 'Réparable' THEN 'En service'
      WHEN 'Irréparable' THEN 'Hors service'
      WHEN 'Sent to maintenance' THEN 'En maintenance'
      ELSE repair_status
    END
    WHERE repair_status IN ('Réparable', 'Irréparable', 'Sent to maintenance');
  `);
  await query(`
    ALTER TABLE assets
    ALTER COLUMN repair_status SET DEFAULT 'En service';
  `);
  await query(`
    ALTER TABLE assets
    ADD CONSTRAINT assets_repair_status_check
    CHECK (repair_status IN ('En service', 'En panne', 'En maintenance', 'Hors service', 'Vendu'));
  `);
  await query(`
    DO $$ BEGIN
      ALTER TABLE assets ADD CONSTRAINT assets_zero_value_status_check
      CHECK (repair_status NOT IN ('Hors service', 'Vendu') OR current_value = 0);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
  await query(`
    ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
  `);
  await query(`
    ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS addition_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
  `);
  await query(`
    ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS depreciation_percentage NUMERIC(9,6);
  `);
  await query(`
    UPDATE assets
    SET depreciation_percentage = CASE
      WHEN purchase_value > 0 THEN ROUND(((purchase_value - current_value) / purchase_value) * 100, 2)
      ELSE 0
    END
    WHERE depreciation_percentage IS NULL;
  `);
  await query(`
    ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS year INTEGER NOT NULL DEFAULT 2026;
  `);
  await query(`
    ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS lineage_id INTEGER;
  `);
  await query(`
    ALTER TABLE assets
    ALTER COLUMN lineage_id DROP NOT NULL;
  `);
  await query(`
    UPDATE assets
    SET lineage_id = id
    WHERE lineage_id IS NULL;
  `);
  await query('DROP INDEX IF EXISTS idx_assets_lineage_year;');
  await query('CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_lineage_year ON assets(lineage_id, year) WHERE lineage_id IS NOT NULL;');
  await query('CREATE INDEX IF NOT EXISTS idx_assets_year ON assets(year);');
  await query(`
    ALTER TABLE logistics_orders
    ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
  `);
  await query(`
    ALTER TABLE logistics_transfers
    ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
  `);
  await query('CREATE INDEX IF NOT EXISTS idx_assets_category_id ON assets(category_id);');
  await query('CREATE INDEX IF NOT EXISTS idx_assets_place_id ON assets(place_id);');
  await query('CREATE INDEX IF NOT EXISTS idx_assets_subplace_id ON assets(subplace_id);');
  await query('CREATE INDEX IF NOT EXISTS idx_asset_subplaces_place_id ON asset_subplaces(place_id);');
  await query(`
    CREATE TABLE IF NOT EXISTS asset_pictures (
      id SERIAL PRIMARY KEY,
      lineage_id INTEGER NOT NULL,
      url TEXT NOT NULL,
      public_id TEXT NOT NULL,
      original_name VARCHAR(255) NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await query('CREATE INDEX IF NOT EXISTS idx_asset_pictures_lineage_id ON asset_pictures(lineage_id);');
  await query(`
    ALTER TABLE logistics_order_physical_counts
    ADD COLUMN IF NOT EXISTS control_quantities JSONB NOT NULL DEFAULT '{}'::jsonb;
  `);
  await query(`
    ALTER TABLE logistics_order_physical_counts
    ADD COLUMN IF NOT EXISTS employee_prepared_id VARCHAR(100);
  `);
  await query(`
    ALTER TABLE logistics_order_physical_counts
    ADD COLUMN IF NOT EXISTS controller_employee_id VARCHAR(100);
  `);
  await query(`
    ALTER TABLE logistics_order_physical_counts
    ADD COLUMN IF NOT EXISTS quantities_match BOOLEAN NOT NULL DEFAULT false;
  `);
  // One-time backfill so list queries can avoid shipping order-detail JSONB.
  await query(`
    UPDATE logistics_order_physical_counts counts
    SET quantities_match = COALESCE((
      SELECT
        jsonb_array_length(COALESCE(d.details, '[]'::jsonb)) > 0
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(COALESCE(d.details, '[]'::jsonb)) AS elem(value)
          CROSS JOIN LATERAL (
            SELECT (
              '[' || concat_ws(',',
                to_jsonb(COALESCE(elem.value->>'Document', elem.value->>'document', ''))::text,
                to_jsonb(COALESCE(elem.value->>'Batch', elem.value->>'batch', ''))::text,
                to_jsonb(COALESCE(elem.value->>'Label1', elem.value->>'label1', ''))::text,
                to_jsonb(COALESCE(elem.value->>'Quantity', elem.value->>'quantity', ''))::text
              ) || ']'
            ) AS detail_key,
            NULLIF(COALESCE(elem.value->>'Quantity', elem.value->>'quantity', ''), '')::numeric AS system_qty
          ) AS line
          WHERE counts.physical_quantities ->> line.detail_key IS NULL
            OR NULLIF(counts.physical_quantities ->> line.detail_key, '')::numeric IS DISTINCT FROM line.system_qty
        )
      FROM logistics_order_details d
      WHERE d.order_number = counts.order_number
    ), false)
    WHERE counts.quantities_match = false;
  `);
  await query('ALTER TABLE logistics_orders ADD COLUMN IF NOT EXISTS driver_id INTEGER REFERENCES drivers(id) ON DELETE SET NULL;');
  await query(sampleDrivers);
  await query(sampleUsers);
  await query(sampleLogisticsOrders);
  await query('ALTER TABLE audit_history ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(255);');
  await query('ALTER TABLE physical_counts ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(255);');
  await query('CREATE INDEX IF NOT EXISTS idx_physical_counts_item_created ON physical_counts (item_id, created_at DESC);');
  await query('CREATE INDEX IF NOT EXISTS idx_inventory_items_sku ON inventory_items (sku);');
  await query('CREATE INDEX IF NOT EXISTS idx_inventory_items_warehouse_sku ON inventory_items (warehouse_name, sku);');
  await query(`
    CREATE TABLE IF NOT EXISTS warehouse_recount_lists (
      warehouse_name VARCHAR(255) PRIMARY KEY,
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS warehouse_count_lists (
      warehouse_name VARCHAR(255) PRIMARY KEY,
      counted_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      uncounted_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);
  await query(`
    ALTER TABLE warehouse_count_lists
    ADD COLUMN IF NOT EXISTS employee_uncounted_enabled BOOLEAN NOT NULL DEFAULT FALSE;
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS item_recounts (
      item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
      warehouse_name VARCHAR(255) NOT NULL,
      recounted BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (item_id, warehouse_name)
    );
  `);
  await query(`
    UPDATE audit_history ah
    SET warehouse_name = TRIM(ii.warehouse_name)
    FROM inventory_items ii
    WHERE ah.item_id = ii.id AND ah.warehouse_name IS NULL;
  `);
  await query(`
    UPDATE physical_counts pc
    SET warehouse_name = TRIM(ii.warehouse_name)
    FROM inventory_items ii
    WHERE pc.item_id = ii.id AND pc.warehouse_name IS NULL;
  `);
  await query(sampleSeed);
}

module.exports = { initializeDatabase };
