(function () {
  'use strict';
  const C = window.Core;
  const $ = (id) => document.getElementById(id);
  const STORE = 'watchlist-v1';

  const DEFAULTS = {
    items: [
      { key: 'crypto:bitcoin', type: 'crypto', id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
      { key: 'crypto:ethereum', type: 'crypto', id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
      { key: 'stock:AAPL', type: 'stock', id: 'AAPL', symbol: 'AAPL', name: 'Stock' },
      { key: 'stock:MSFT', type: 'stock', id: 'MSFT', symbol: 'MSFT', name: 'Stock' },
    ],
    alerts: [],
    finnhubKey: '',
    coingeckoKey: '',
  };

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE));
      if (saved && Array.isArray(saved.items) && Array.isArray(saved.alerts)) return { ...DEFAULTS, ...saved };
    } catch { /* unreadable or blocked storage: start fresh */ }
    return structuredClone(DEFAULTS);
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); }
    catch { toast('Your browser blocked saving, so changes will be lost when you close this page.', 'bad'); }
  }

  const state = load();
  const prices = {}; // key -> { price, change, at }
  const missing = new Set(); // keys the source answered without a price
  const feeds = {
    stock: { failures: 0, error: '', timer: 0, busy: false, again: false },
    crypto: { failures: 0, error: '', timer: 0, busy: false, again: false },
  };

  // ---- Price sources ----

  class ApiError extends Error {}

  async function getJson(url, headers) {
    let res;
    try { res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) }); }
    catch { throw new ApiError('could not be reached. Check your internet connection.'); }
    if (res.status === 429) throw new ApiError('is limiting requests. Trying again more slowly.');
    if (res.status === 401 || res.status === 403) throw new ApiError('refused the request. Check the key in Settings.');
    if (!res.ok) throw new ApiError(`returned an error (${res.status}).`);
    try { return await res.json(); } catch { throw new ApiError('sent an unreadable answer.'); }
  }

  const stockQuote = async (symbol) => C.parseStockQuote(await getJson(
    `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(state.finnhubKey)}`));

  const coingecko = (path) => getJson(`https://api.coingecko.com/api/v3${path}`,
    state.coingeckoKey ? { 'x-cg-demo-api-key': state.coingeckoKey } : {});

  async function fetchStocks(items) {
    const results = await Promise.allSettled(items.map((i) => stockQuote(i.id)));
    const out = {};
    let error = null;
    results.forEach((r, n) => {
      if (r.status === 'fulfilled') out[items[n].key] = r.value;
      else error = r.reason;
    });
    return { out, error };
  }

  async function fetchCoins(items) {
    const ids = items.map((i) => encodeURIComponent(i.id)).join(',');
    try {
      const parsed = C.parseCoinPrices(
        await coingecko(`/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true&precision=full`));
      return { out: Object.fromEntries(items.map((i) => [i.key, parsed[i.id] || null])), error: null };
    } catch (error) { return { out: {}, error }; }
  }

  async function refresh(type) {
    const feed = feeds[type];
    if (feed.busy) { feed.again = true; return; }
    clearTimeout(feed.timer);
    const items = state.items.filter((i) => i.type === type);
    if (!items.length || (type === 'stock' && !state.finnhubKey)) {
      Object.assign(feed, { failures: 0, error: '' });
      return render();
    }
    feed.busy = true;
    const { out, error } = await (type === 'stock' ? fetchStocks(items) : fetchCoins(items));
    feed.busy = false;
    for (const [key, quote] of Object.entries(out)) {
      if (quote) { prices[key] = { ...quote, at: Date.now() }; missing.delete(key); }
      else missing.add(key);
    }
    feed.failures = error ? feed.failures + 1 : 0;
    feed.error = error ? `${type === 'stock' ? 'Finnhub' : 'CoinGecko'} ${error.message}` : '';
    fireAlerts();
    render();
    if (feed.again) { feed.again = false; return refresh(type); }
    const base = type === 'stock' ? C.stockInterval(items.length) : C.CRYPTO_BASE_MS;
    feed.timer = setTimeout(() => refresh(type), C.withBackoff(base, feed.failures));
  }

  // ---- Alerts ----

  const itemFor = (key) => state.items.find((i) => i.key === key);
  const describe = (a) => `${a.direction === 'above' ? 'At or above' : 'At or below'} ${C.formatPrice(a.target)}`;

  function fireAlerts() {
    const due = C.dueAlerts(state.alerts, prices);
    for (const alert of due) {
      alert.firedAt = Date.now();
      const item = itemFor(alert.key);
      const text = `${item.symbol} is ${C.formatPrice(prices[alert.key].price)} (alert: ${describe(alert).toLowerCase()})`;
      toast(text, 'alert');
      if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification('Price alert', { body: text, tag: alert.id }); } catch { /* the banner still shows */ }
      }
    }
    if (due.length) save();
  }

  // ---- Page ----

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function toast(text, kind = '') {
    const close = el('button', { type: 'button', className: 'icon', textContent: '✕', ariaLabel: 'Dismiss' });
    const box = el('div', { className: `toast ${kind}` }, el('span', { textContent: text }), close);
    close.onclick = () => box.remove();
    $('toasts').append(box);
    if (kind !== 'alert') setTimeout(() => box.remove(), 8000); // alerts stay until dismissed
  }

  function priceNote(item) {
    if (item.type === 'stock' && !state.finnhubKey) return 'Needs a key';
    if (missing.has(item.key)) return 'No price found';
    if (!prices[item.key]) return feeds[item.type].error ? 'Unavailable' : 'Loading…';
    return feeds[item.type].error ? 'Out of date' : '';
  }

  function row(item) {
    const p = prices[item.key];
    const change = p ? C.formatChange(p.change) : '';
    const dir = p && p.change > 0 ? 'up' : p && p.change < 0 ? 'down' : '';
    const note = priceNote(item);
    const active = state.alerts.filter((a) => a.key === item.key && !a.firedAt).length;
    const bell = el('button', {
      type: 'button', textContent: active ? `Alerts (${active})` : 'Set alert',
      ariaLabel: `Alerts for ${item.symbol}`, onclick: () => openAlerts(item.key),
    });
    const remove = el('button', {
      type: 'button', className: 'icon', textContent: '✕', ariaLabel: `Remove ${item.symbol}`,
      onclick: () => removeItem(item),
    });
    const value = el('div', { className: 'value' }, el('strong', { textContent: p ? C.formatPrice(p.price) : '—' }));
    if (change) value.append(el('span', { className: `change ${dir}`, textContent: change }));
    if (note) value.append(el('span', { className: 'note', textContent: note }));
    if (p) value.title = `Updated ${new Date(p.at).toLocaleTimeString()}`;
    return el('li', {},
      el('div', { className: 'who' }, el('strong', { textContent: item.symbol }), el('span', { textContent: item.name })),
      value, el('div', { className: 'actions' }, bell, remove));
  }

  function render() {
    for (const type of ['stock', 'crypto']) {
      const items = state.items.filter((i) => i.type === type);
      $(`${type}-list`).replaceChildren(...items.map(row));
      $(`${type}-empty`).hidden = items.length > 0;
      const last = Math.max(0, ...items.map((i) => prices[i.key]?.at || 0));
      $(`${type}-status`).textContent = feeds[type].error
        || (last ? `Updated ${new Date(last).toLocaleTimeString()}` : '');
      $(`${type}-status`).classList.toggle('bad', Boolean(feeds[type].error));
    }
    $('key-banner').hidden = Boolean(state.finnhubKey) || !state.items.some((i) => i.type === 'stock');
    if ($('alert-dialog').open) renderAlerts();
  }

  function removeItem(item) {
    const n = state.alerts.filter((a) => a.key === item.key).length;
    if (n && !window.confirm(`Remove ${item.symbol} and its ${n} alert${n > 1 ? 's' : ''}?`)) return;
    state.items = state.items.filter((i) => i.key !== item.key);
    state.alerts = state.alerts.filter((a) => a.key !== item.key);
    delete prices[item.key];
    missing.delete(item.key);
    save();
    render();
  }

  async function findStock(text) {
    const symbol = text.toUpperCase();
    const quote = await stockQuote(symbol);
    if (!quote) throw new ApiError(`No stock found for “${symbol}”. Use its US ticker, such as TSLA.`);
    return { key: `stock:${symbol}`, type: 'stock', id: symbol, symbol, name: 'Stock' };
  }

  async function findCoin(text) {
    const coin = C.commonCoin(text)
      || C.pickCoin(text, (await coingecko(`/search?query=${encodeURIComponent(text)}`)).coins);
    if (!coin) throw new ApiError(`No coin found for “${text}”. Use its symbol or full name.`);
    return { key: `crypto:${coin.id}`, type: 'crypto', ...coin };
  }

  $('add-form').onsubmit = async (e) => {
    e.preventDefault();
    const text = $('add-input').value.trim();
    const type = $('add-type').value;
    if (!text) return;
    if (type === 'stock' && !state.finnhubKey) return openSettings();
    const button = $('add-button');
    button.disabled = true;
    $('add-error').textContent = '';
    try {
      const item = await (type === 'stock' ? findStock(text) : findCoin(text));
      if (itemFor(item.key)) throw new ApiError(`${item.symbol} is already on your list.`);
      state.items.push(item);
      save();
      $('add-input').value = '';
      render();
      refresh(type);
    } catch (err) {
      const source = type === 'stock' ? 'Finnhub' : 'CoinGecko';
      $('add-error').textContent = /^[a-z]/.test(err.message) ? `${source} ${err.message}` : err.message;
    } finally { button.disabled = false; }
  };
  $('add-type').onchange = () => {
    $('add-input').placeholder = $('add-type').value === 'stock' ? 'Ticker, such as TSLA' : 'Coin, such as SOL or Solana';
    $('add-error').textContent = '';
  };

  let alertKey = null;
  function openAlerts(key) {
    alertKey = key;
    $('alert-title').textContent = `Alerts for ${itemFor(key).symbol}`;
    $('alert-target').value = '';
    renderAlerts();
    $('alert-dialog').showModal();
  }

  function renderAlerts() {
    const now = prices[alertKey];
    $('alert-now').textContent = now ? `Price now: ${C.formatPrice(now.price)}` : 'No price yet.';
    $('alert-list').replaceChildren(...state.alerts.filter((a) => a.key === alertKey).map((a) => {
      const actions = el('div', { className: 'actions' });
      if (a.firedAt) {
        actions.append(el('button', {
          type: 'button', textContent: 'Turn back on',
          onclick: () => { a.firedAt = null; fireAlerts(); save(); render(); },
        }));
      }
      actions.append(el('button', {
        type: 'button', className: 'icon', textContent: '✕', ariaLabel: `Delete alert: ${describe(a)}`,
        onclick: () => { state.alerts = state.alerts.filter((x) => x !== a); save(); render(); },
      }));
      const label = el('div', { className: 'who' }, el('strong', { textContent: describe(a) }), el('span', {
        textContent: a.firedAt ? `Reached ${new Date(a.firedAt).toLocaleString()}` : 'Waiting',
      }));
      return el('li', {}, label, actions);
    }));
  }

  $('alert-form').onsubmit = (e) => {
    e.preventDefault();
    const target = Number($('alert-target').value);
    if (!(target > 0)) return;
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    state.alerts.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      key: alertKey, direction: $('alert-direction').value, target, firedAt: null,
    });
    $('alert-target').value = '';
    fireAlerts();
    save();
    render();
  };

  function openSettings() {
    $('finnhub-key').value = state.finnhubKey;
    $('coingecko-key').value = state.coingeckoKey;
    $('settings-dialog').showModal();
  }
  $('settings-form').onsubmit = () => {
    state.finnhubKey = $('finnhub-key').value.trim();
    state.coingeckoKey = $('coingecko-key').value.trim();
    save();
    render();
    refresh('stock');
    refresh('crypto');
  };
  $('settings-button').onclick = openSettings;
  $('banner-button').onclick = openSettings;
  for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

  render();
  refresh('stock');
  refresh('crypto');
})();
