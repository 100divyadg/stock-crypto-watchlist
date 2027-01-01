// Pure logic with no page or network access, so it can be tested in Node.
(function (root) {
  'use strict';

  const COMMON_COINS = {
    BTC: ['bitcoin', 'Bitcoin'], ETH: ['ethereum', 'Ethereum'], SOL: ['solana', 'Solana'],
    XRP: ['ripple', 'XRP'], BNB: ['binancecoin', 'BNB'], DOGE: ['dogecoin', 'Dogecoin'],
    ADA: ['cardano', 'Cardano'], TRX: ['tron', 'TRON'], LINK: ['chainlink', 'Chainlink'],
    AVAX: ['avalanche-2', 'Avalanche'], LTC: ['litecoin', 'Litecoin'], DOT: ['polkadot', 'Polkadot'],
    BCH: ['bitcoin-cash', 'Bitcoin Cash'], XLM: ['stellar', 'Stellar'], SHIB: ['shiba-inu', 'Shiba Inu'],
    USDT: ['tether', 'Tether'], USDC: ['usd-coin', 'USDC'],
  };

  const COMMON_STOCKS = {
    AAPL: 'Apple', MSFT: 'Microsoft', NVDA: 'NVIDIA', GOOGL: 'Alphabet', AMZN: 'Amazon', META: 'Meta Platforms',
    TSLA: 'Tesla', AVGO: 'Broadcom', NFLX: 'Netflix', AMD: 'AMD', INTC: 'Intel', ORCL: 'Oracle', CRM: 'Salesforce',
    ADBE: 'Adobe', JPM: 'JPMorgan Chase', V: 'Visa', MA: 'Mastercard', WMT: 'Walmart', COST: 'Costco',
    KO: 'Coca-Cola', DIS: 'Walt Disney', NKE: 'Nike', UBER: 'Uber', COIN: 'Coinbase', PLTR: 'Palantir',
  };

  const STOCK_BASE_MS = 30_000;
  const CRYPTO_BASE_MS = 60_000;
  const MAX_BACKOFF_MS = 10 * 60_000;

  const isPrice = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;

  function commonCoin(input) {
    const text = input.trim().toLowerCase();
    for (const [symbol, [id, name]] of Object.entries(COMMON_COINS)) {
      if ([symbol.toLowerCase(), id, name.toLowerCase()].includes(text)) return { id, symbol, name };
    }
    return null;
  }

  // Prefers an exact symbol, id or name match; results arrive ranked by market cap.
  function pickCoin(input, coins) {
    const text = input.trim().toLowerCase();
    const hit = (coins || []).find((c) =>
      [c.symbol, c.id, c.name].some((v) => String(v || '').toLowerCase() === text));
    return hit ? { id: hit.id, symbol: hit.symbol.toUpperCase(), name: hit.name } : null;
  }

  // What to offer while someone types. Known names come first, then a lookup by exact text.
  function suggest(input) {
    const text = input.trim().toLowerCase();
    if (!text) return [];
    const known = [
      ...Object.entries(COMMON_STOCKS).map(([symbol, name]) => ({ type: 'stock', id: symbol, symbol, name })),
      ...Object.entries(COMMON_COINS).map(([symbol, [id, name]]) => ({ type: 'crypto', id, symbol, name })),
    ];
    const rank = (k) => {
      const symbol = k.symbol.toLowerCase();
      const name = k.name.toLowerCase();
      if (symbol === text || name === text) return 0;
      if (symbol.startsWith(text)) return 1;
      if (name.startsWith(text)) return 2;
      return 9;
    };
    const found = known.map((k) => ({ ...k, rank: rank(k) })).filter((k) => k.rank < 9)
      .sort((x, y) => x.rank - y.rank).slice(0, 6).map(({ rank: _, ...k }) => k);
    const symbol = text.toUpperCase();
    const exact = (type) => found.some((k) => k.type === type && k.symbol === symbol);
    if (/^[a-z][a-z.\-]{0,9}$/.test(text) && !exact('stock')) found.push({ type: 'stock', symbol, lookup: true });
    if (!exact('crypto')) found.push({ type: 'crypto', symbol: input.trim(), lookup: true });
    return found;
  }

  const number = (n) => (Number.isFinite(n) ? n : null);
  const positive = (n) => (isPrice(n) ? n : null);

  // Finnhub answers an unknown symbol with a price of 0, not an error.
  function parseStockQuote(json) {
    if (!json || !isPrice(json.c)) return null;
    return {
      price: json.c, change: number(json.dp), diff: number(json.d),
      high: positive(json.h), low: positive(json.l), open: positive(json.o), prev: positive(json.pc),
    };
  }

  function parseCoinMarkets(json) {
    const out = {};
    for (const c of Array.isArray(json) ? json : []) {
      if (!c || !isPrice(c.current_price)) continue;
      const week = (c.sparkline_in_7d?.price || []).filter(isPrice);
      out[c.id] = {
        price: c.current_price, change: number(c.price_change_percentage_24h), diff: number(c.price_change_24h),
        high: positive(c.high_24h), low: positive(c.low_24h), cap: positive(c.market_cap), volume: positive(c.total_volume),
        week: week.length > 1 ? week : null,
      };
    }
    return out;
  }

  // Where the price sits between the low and the high, from 0 to 1.
  function rangePosition(q) {
    if (!q || !q.high || !q.low || q.high <= q.low) return null;
    return Math.min(1, Math.max(0, (q.price - q.low) / (q.high - q.low)));
  }

  function sortItems(items, prices, order) {
    if (order === 'name') return [...items].sort((a, b) => a.symbol.localeCompare(b.symbol));
    if (order !== 'gain' && order !== 'loss') return items;
    const sign = order === 'gain' ? -1 : 1;
    const change = (i) => prices[i.key]?.change ?? null;
    return [...items].sort((a, b) => {
      const x = change(a), y = change(b);
      if (x === null || y === null) return (x === null) - (y === null); // unpriced items go last
      return sign * (x - y);
    });
  }

  // Finnhub's free plan allows 60 calls a minute and each stock is one call.
  // Aim for at most 40 a minute, to leave room for adding stocks.
  function stockInterval(count) {
    return Math.max(STOCK_BASE_MS, Math.ceil((count / 40) * 60_000));
  }

  function withBackoff(baseMs, failures) {
    return failures ? Math.max(baseMs, Math.min(baseMs * 2 ** failures, MAX_BACKOFF_MS)) : baseMs;
  }

  function isHit(alert, price) {
    if (!isPrice(price)) return false;
    return alert.direction === 'above' ? price >= alert.target : price <= alert.target;
  }

  // Alerts that should fire now. Each one fires once, until it is turned back on.
  function dueAlerts(alerts, prices) {
    return alerts.filter((a) => !a.firedAt && prices[a.key] && isHit(a, prices[a.key].price));
  }

  function formatPrice(n) {
    if (!isPrice(n)) return '—';
    const digits = n >= 1
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { minimumSignificantDigits: 2, maximumSignificantDigits: 4 };
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', ...digits }).format(n);
  }

  function formatDiff(n) {
    if (n === null || n === undefined) return '';
    const text = n ? formatPrice(Math.abs(n)).replace('$', '') : '0.00';
    return `${n > 0 ? '+' : n < 0 ? '−' : ''}${text}`;
  }

  function formatLarge(n) {
    if (!isPrice(n)) return '—';
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
    }).format(n);
  }

  function formatChange(n) {
    if (n === null || n === undefined) return '';
    const sign = n > 0 ? '+' : n < 0 ? '−' : '';
    return `${sign}${Math.abs(n).toFixed(2)}%`;
  }

  const api = {
    COMMON_COINS, COMMON_STOCKS, CRYPTO_BASE_MS, MAX_BACKOFF_MS, commonCoin, pickCoin, suggest, parseStockQuote, parseCoinMarkets, rangePosition, sortItems,
    stockInterval, withBackoff, isHit, dueAlerts, formatPrice, formatDiff, formatLarge, formatChange,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window === 'undefined' ? globalThis : window);
