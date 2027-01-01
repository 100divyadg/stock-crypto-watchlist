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
  assert.deepEqual(C.parseStockQuote({ c: 190.5, d: -2, dp: -1.2, h: 195, l: 190, o: 194, pc: 192.5 }),
    { price: 190.5, change: -1.2, diff: -2, high: 195, low: 190, open: 194, prev: 192.5 });
});

test('reads coin prices and skips bad rows', () => {
  const out = C.parseCoinMarkets([
    { id: 'bitcoin', current_price: 5, price_change_percentage_24h: null, high_24h: 6, low_24h: 4, sparkline_in_7d: { price: [4, null, 5] } },
    { id: 'gone', current_price: null },
  ]);
  assert.deepEqual(Object.keys(out), ['bitcoin']);
  assert.equal(out.bitcoin.change, null);
  assert.deepEqual(out.bitcoin.week, [4, 5]);
  assert.deepEqual(C.parseCoinMarkets({ error: 'x' }), {});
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

test('suggests known names first, then a lookup', () => {
  assert.equal(C.suggest('sol')[0].id, 'solana');
  assert.equal(C.suggest('tes')[0].symbol, 'TSLA');
  assert.equal(C.suggest('aapl').some((k) => k.type === 'stock' && k.lookup), false);
  assert.deepEqual(C.suggest('ibm').map((k) => [k.type, k.lookup]), [['stock', true], ['crypto', true]]);
  assert.deepEqual(C.suggest('  '), []);
});

test('places the price within its range', () => {
  assert.equal(C.rangePosition({ price: 5, low: 4, high: 6 }), 0.5);
  assert.equal(C.rangePosition({ price: 9, low: 4, high: 6 }), 1);
  assert.equal(C.rangePosition({ price: 5, low: 5, high: 5 }), null);
});

test('sorts by change with unpriced items last', () => {
  const items = ['a', 'b', 'c'].map((key) => ({ key, symbol: key }));
  const prices = { b: { change: -1 }, c: { change: 2 } };
  const order = (by) => C.sortItems(items, prices, by).map((i) => i.key).join('');
  assert.equal(order('gain'), 'cba');
  assert.equal(order('loss'), 'bca');
  assert.equal(order('added'), 'abc');
});

test('formats differences', () => {
  assert.equal(C.formatDiff(1234.5), '+1,234.50');
  assert.equal(C.formatDiff(-0.5), '−0.50');
  assert.equal(C.formatDiff(0), '0.00');
});
