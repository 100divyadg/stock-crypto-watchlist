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

  // Finnhub answers an unknown symbol with a price of 0, not an error.
  function parseStockQuote(json) {
    if (!json || !isPrice(json.c)) return null;
    return { price: json.c, change: Number.isFinite(json.dp) ? json.dp : null };
  }

  function parseCoinPrices(json) {
    const out = {};
    for (const [id, row] of Object.entries(json || {})) {
      if (!row || !isPrice(row.usd)) continue;
      out[id] = { price: row.usd, change: Number.isFinite(row.usd_24h_change) ? row.usd_24h_change : null };
    }
    return out;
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

  function formatChange(n) {
    if (n === null || n === undefined) return '';
    const sign = n > 0 ? '+' : n < 0 ? '−' : '';
    return `${sign}${Math.abs(n).toFixed(2)}%`;
  }

  const api = {
    COMMON_COINS, CRYPTO_BASE_MS, MAX_BACKOFF_MS, commonCoin, pickCoin, parseStockQuote, parseCoinPrices,
    stockInterval, withBackoff, isHit, dueAlerts, formatPrice, formatChange,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window === 'undefined' ? globalThis : window);
