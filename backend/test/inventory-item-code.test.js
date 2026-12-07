const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeOdbcItem,
  normalizeSystemQuantityImportRows,
} = require('../src/services/db');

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

test('normalizeSystemQuantityImportRows preserves item codes and validates whole quantities', () => {
  assert.deepEqual(normalizeSystemQuantityImportRows([
    { code: '000211', name: 'Bouchon 15*21', quantity: '12' },
  ]), [
    { code: '000211', name: 'Bouchon 15*21', quantity: 12 },
  ]);
});

test('normalizeSystemQuantityImportRows rejects duplicate codes and invalid quantities', () => {
  assert.throws(
    () => normalizeSystemQuantityImportRows([
      { code: 'ABC', quantity: 1 },
      { code: 'abc', quantity: 2 },
    ]),
    /appears more than once/,
  );
  assert.throws(
    () => normalizeSystemQuantityImportRows([{ code: 'ABC', quantity: 1.5 }]),
    /whole number/,
  );
});
