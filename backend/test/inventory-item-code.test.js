const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeOdbcItem } = require('../src/services/db');

test('normalizeOdbcItem keeps the ODBC item code separate from the inventory SKU', () => {
  const item = normalizeOdbcItem({
    OidItem: 2101,
    ItemCode: '000211',
    Item: 'Bouchon 15*21',
    Depot: 'BENZARGA CENTRAL',
  });

  assert.equal(item.code, '000211');
  assert.equal(item.sku, '2101');
});
