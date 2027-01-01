const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');

test('finds common coins by symbol, id or name', () => {
  assert.equal(C.commonCoin(' btc ').id, 'bitcoin');
  assert.equal(C.commonCoin('Solana').symbol, 'SOL');
  assert.equal(C.commonCoin('nope'), null);
});

test('picks only an exact match from search results', () => {
  const coins = [{ id: 'pepe', symbol: 'PEPE', name: 'Pepe' }, { id: 'pepe-2', symbol: 'PEPE2', name: 'Pepe 2' }];
  assert.equal(C.pickCoin('pepe', coins).id, 'pepe');
  assert.equal(C.pickCoin('pep', coins), null);
  assert.equal(C.pickCoin('pepe', undefined), null);
});

test('treats a zero stock price as unknown', () => {
  assert.equal(C.parseStockQuote({ c: 0, d: null, dp: null }), null);
  assert.deepEqual(C.parseStockQuote({ c: 190.5, dp: -1.2 }), { price: 190.5, change: -1.2 });
});

test('reads coin prices and skips bad rows', () => {
  assert.deepEqual(C.parseCoinPrices({ bitcoin: { usd: 5, usd_24h_change: null }, gone: {} }),
    { bitcoin: { price: 5, change: null } });
});

test('stays within 40 stock calls a minute', () => {
  for (const n of [1, 20, 21, 100]) assert.ok((n * 60_000) / C.stockInterval(n) <= 40);
});

test('backs off after failures, up to a limit', () => {
  assert.equal(C.withBackoff(60_000, 0), 60_000);
  assert.equal(C.withBackoff(60_000, 1), 120_000);
  assert.equal(C.withBackoff(60_000, 50), C.MAX_BACKOFF_MS);
});

test('fires each alert once, at the target or past it', () => {
  const alerts = [
    { key: 'a', direction: 'above', target: 100, firedAt: null },
    { key: 'a', direction: 'below', target: 99, firedAt: null },
    { key: 'a', direction: 'above', target: 50, firedAt: 1 },
    { key: 'unpriced', direction: 'below', target: 50, firedAt: null },
  ];
  assert.deepEqual(C.dueAlerts(alerts, { a: { price: 100 } }), [alerts[0]]);
  assert.deepEqual(C.dueAlerts(alerts, { a: { price: 99 } }), [alerts[1]]);
});

test('formats prices and changes', () => {
  assert.equal(C.formatPrice(1234.5), '$1,234.50');
  assert.equal(C.formatPrice(0.00001234), '$0.00001234');
  assert.equal(C.formatPrice(undefined), '—');
  assert.equal(C.formatChange(1.234), '+1.23%');
  assert.equal(C.formatChange(-1), '−1.00%');
  assert.equal(C.formatChange(null), '');
});
