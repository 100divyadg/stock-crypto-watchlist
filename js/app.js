(function () {
  'use strict';
  const C = window.Core;
  const $ = (id) => document.getElementById(id);
  const STORE = 'watchlist-v1';

  // Names saved by the first version were all "Stock".
  const stockName = (symbol) => C.COMMON_STOCKS[symbol] || 'US stock';

  const DEFAULTS = {
    items: [
      { key: 'crypto:bitcoin', type: 'crypto', id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
      { key: 'crypto:ethereum', type: 'crypto', id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
      { key: 'stock:AAPL', type: 'stock', id: 'AAPL', symbol: 'AAPL', name: 'Apple' },
      { key: 'stock:MSFT', type: 'stock', id: 'MSFT', symbol: 'MSFT', name: 'Microsoft' },
    ],
    alerts: [],
    finnhubKey: '',
    coingeckoKey: '',
    sort: 'added',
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
  for (const i of state.items) if (i.type === 'stock' && i.name === 'Stock') i.name = stockName(i.symbol);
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
      const parsed = C.parseCoinMarkets(
        await coingecko(`/coins/markets?vs_currency=usd&ids=${ids}&per_page=250&sparkline=true`));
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

  const view = { pane: 'item', key: state.items[0]?.key || null, filter: 'all', open: false };
  const isUp = (q) => q && q.change > 0;
  const isDown = (q) => q && q.change < 0;
  const tone = (q) => (isUp(q) ? 'up' : isDown(q) ? 'down' : '');
  const arrow = (q) => (isUp(q) ? '▲' : isDown(q) ? '▼' : '');
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const activeAlerts = (key) => state.alerts.filter((a) => !a.firedAt && (!key || a.key === key));

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

  function toast(text, kind = '', action = null) {
    const close = el('button', { type: 'button', className: 'icon', textContent: '✕', ariaLabel: 'Dismiss' });
    const box = el('div', { className: `toast ${kind}` }, el('span', { textContent: text }));
    if (action) {
      box.append(el('button', {
        type: 'button', className: 'link', textContent: action.label, onclick: () => { action.run(); box.remove(); },
      }));
    }
    box.append(close);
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

  // Rows are kept and updated in place, so focus and hover survive a price refresh.
  const rows = new Map();

  function makeRow(item) {
    const parts = Object.fromEntries(['symbol', 'name', 'bell', 'diff', 'change', 'price', 'note']
      .map((c) => [c, el('span', { className: c })]));
    const main = el('button', { type: 'button', className: 'row', onclick: () => select(item.key) },
      el('span', { className: 'who' }, parts.symbol, parts.name, parts.bell),
      parts.note, parts.diff, parts.change, parts.price);
    const tools = el('span', { className: 'tools' },
      el('button', { type: 'button', className: 'primary', textContent: 'Alert', ariaLabel: `Set an alert for ${item.symbol}`, onclick: () => { select(item.key); $('alert-target').focus(); } }),
      el('button', { type: 'button', textContent: 'Remove', ariaLabel: `Remove ${item.symbol}`, onclick: () => removeItem(item.key) }));
    parts.symbol.textContent = item.symbol;
    return { li: el('li', {}, main, tools), main, parts, price: null };
  }

  function updateRow(item) {
    if (!rows.has(item.key)) rows.set(item.key, makeRow(item));
    const r = rows.get(item.key);
    const q = prices[item.key];
    const n = activeAlerts(item.key).length;
    setText(r.parts.name, item.name);
    setText(r.parts.bell, n ? `${n} alert${n > 1 ? 's' : ''}` : '');
    setText(r.parts.note, priceNote(item));
    setText(r.parts.diff, q ? C.formatDiff(q.diff) : '');
    setText(r.parts.change, q ? `${C.formatChange(q.change)} ${arrow(q)}`.trim() : '');
    setText(r.parts.price, q ? C.formatPrice(q.price) : '');
    r.main.className = `row ${tone(q)}`;
    if (view.pane === 'item' && view.key === item.key) r.main.setAttribute('aria-current', 'true');
    else r.main.removeAttribute('aria-current');
    if (q && r.price && q.price !== r.price) {
      r.li.classList.remove('rose', 'fell');
      void r.li.offsetWidth; // restarts the highlight
      r.li.classList.add(q.price > r.price ? 'rose' : 'fell');
    }
    if (q) r.price = q.price;
    return r.li;
  }

  function renderList() {
    for (const key of [...rows.keys()]) if (!itemFor(key)) rows.delete(key);
    const shown = C.sortItems(state.items.filter((i) => view.filter === 'all' || i.type === view.filter), prices, state.sort);
    const nodes = shown.map(updateRow);
    const list = $('list');
    if (nodes.length !== list.children.length || nodes.some((n, i) => n !== list.children[i])) {
      const focused = document.activeElement;
      list.replaceChildren(...nodes);
      if (focused && focused !== document.activeElement && list.contains(focused)) focused.focus();
    }
    $('list-empty').hidden = nodes.length > 0;
    for (const b of document.querySelectorAll('[data-filter]')) {
      b.setAttribute('aria-pressed', String(b.dataset.filter === view.filter));
      const count = state.items.filter((i) => b.dataset.filter === 'all' || i.type === b.dataset.filter).length;
      setText(b.querySelector('span'), String(count));
    }
    for (const type of ['stock', 'crypto']) {
      const items = state.items.filter((i) => i.type === type);
      const last = Math.max(0, ...items.map((i) => prices[i.key]?.at || 0));
      const label = type === 'stock' ? 'Stocks' : 'Crypto';
      setText($(`${type}-status`), feeds[type].error || (last ? `${label} updated ${clock(last)}` : ''));
      $(`${type}-status`).classList.toggle('bad', Boolean(feeds[type].error));
    }
    $('key-banner').hidden = Boolean(state.finnhubKey) || !state.items.some((i) => i.type === 'stock');
    const total = activeAlerts().length;
    setText($('alerts-count'), total ? String(total) : '');
  }

  function select(key) {
    if (key !== view.key) {
      $('alert-form').reset();
      document.querySelector('.main').scrollTop = 0;
    }
    Object.assign(view, { pane: 'item', key, open: true });
    render();
  }

  // ---- Details ----

  function stats(item, q) {
    const list = item.type === 'stock'
      ? [['Open', C.formatPrice(q.open)], ['Previous close', C.formatPrice(q.prev)]]
      : [['Market value', C.formatLarge(q.cap)], ['24-hour volume', C.formatLarge(q.volume)]];
    return list.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v })));
  }

  function renderDetail() {
    const item = itemFor(view.key);
    $('detail-empty').hidden = Boolean(item);
    $('detail').hidden = !item;
    if (!item) return;
    const q = prices[item.key];
    setText($('d-symbol'), item.symbol);
    setText($('d-name'), `${item.name} · ${item.type === 'stock' ? 'Stock' : 'Crypto'}`);
    setText($('d-price'), q ? C.formatPrice(q.price) : '—');
    setText($('d-change'), q
      ? `${arrow(q)} ${C.formatDiff(q.diff)} (${C.formatChange(q.change)}) ${item.type === 'stock' ? 'since previous close' : 'in 24 hours'}`.trim()
      : priceNote(item));
    $('d-change').className = tone(q);
    const note = q ? priceNote(item) : '';
    setText($('d-note'), q ? `${note ? `${note}. Last updated` : 'Updated'} ${clock(q.at)}` : '');

    const pos = C.rangePosition(q);
    $('range').hidden = pos === null;
    if (pos !== null) {
      setText($('range-title'), item.type === 'stock' ? 'Today’s range' : '24-hour range');
      setText($('range-low'), C.formatPrice(q.low));
      setText($('range-high'), C.formatPrice(q.high));
      $('range-dot').style.left = `${pos * 100}%`;
    }
    $('stats').hidden = !q;
    if (q) $('stats').replaceChildren(...stats(item, q));
    $('week').hidden = !(q && q.week);
    drawWeek();

    setText($('alert-heading'), `Alerts for ${item.symbol}`);
    fillAlerts($('alert-list'), state.alerts.filter((a) => a.key === item.key), false);
    for (const b of document.querySelectorAll('[data-percent]')) b.disabled = !q;
  }

  const SVG = 'http://www.w3.org/2000/svg';
  let chart = null;
  function drawWeek() {
    const svg = $('week-chart');
    const points = prices[view.key]?.week;
    const w = svg.clientWidth;
    chart = null;
    if ($('week').hidden || !points || !w) return svg.replaceChildren();
    const h = svg.clientHeight, pad = 8;
    const min = Math.min(...points), max = Math.max(...points), span = max - min || 1;
    const x = (i) => pad + (i / (points.length - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / span) * (h - pad * 2);
    const make = (tag, attrs) => {
      const n = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };
    const line = points.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const cross = make('line', { class: 'cross', y1: 0, y2: h, visibility: 'hidden' });
    const dot = make('circle', { class: 'dot', r: 4, visibility: 'hidden' });
    svg.replaceChildren(
      make('line', { class: 'grid', x1: 0, x2: w, y1: y(max), y2: y(max) }),
      make('line', { class: 'grid', x1: 0, x2: w, y1: y(min), y2: y(min) }),
      make('polyline', { class: 'line', points: line }), cross, dot);
    setText($('week-high'), `High ${C.formatPrice(max)}`);
    setText($('week-low'), `Low ${C.formatPrice(min)}`);
    svg.setAttribute('aria-label', `Price over 7 days, from ${C.formatPrice(points[0])} to ${C.formatPrice(points.at(-1))}. Low ${C.formatPrice(min)}, high ${C.formatPrice(max)}.`);
    chart = { points, x, y, w, pad, cross, dot };
    showPoint(null);
  }

  function showPoint(clientX) {
    if (!chart) return;
    const { points, x, y, w, pad, cross, dot } = chart;
    const vis = clientX === null ? 'hidden' : 'visible';
    cross.setAttribute('visibility', vis);
    dot.setAttribute('visibility', vis);
    if (clientX === null) return setText($('week-read'), '');
    const left = $('week-chart').getBoundingClientRect().left;
    const t = Math.min(1, Math.max(0, (clientX - left - pad) / (w - pad * 2)));
    const i = Math.round(t * (points.length - 1));
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i));
    dot.setAttribute('cy', y(points[i]));
    const days = 7 * (1 - i / (points.length - 1)); // points are evenly spaced over the week
    const when = days < 1 ? `about ${Math.round(days * 24)} hours ago` : `about ${days.toFixed(1)} days ago`;
    setText($('week-read'), `${C.formatPrice(points[i])}, ${when}`);
  }
  $('week-chart').onpointermove = (e) => showPoint(e.clientX);
  $('week-chart').onpointerdown = (e) => showPoint(e.clientX);
  $('week-chart').onpointerleave = () => showPoint(null);
  const resize = new ResizeObserver(drawWeek);
  resize.observe($('week-chart'));

  // ---- Alert lists and form ----

  function fillAlerts(list, alerts, withSymbol) {
    const signature = JSON.stringify(alerts) + withSymbol;
    if (list.dataset.signature === signature) return; // unchanged: keep focus where it is
    list.dataset.signature = signature;
    list.replaceChildren(...alerts.map((a) => {
      const text = withSymbol ? `${itemFor(a.key).symbol} ${describe(a).toLowerCase()}` : describe(a);
      const actions = el('span', { className: 'actions' });
      if (a.firedAt) {
        actions.append(el('button', {
          type: 'button', textContent: 'Turn back on', ariaLabel: `Turn back on: ${text}`,
          onclick: () => { a.firedAt = null; fireAlerts(); save(); render(); },
        }));
      }
      actions.append(el('button', {
        type: 'button', textContent: 'Delete', ariaLabel: `Delete alert: ${text}`,
        onclick: () => { state.alerts = state.alerts.filter((x) => x !== a); save(); render(); },
      }));
      return el('li', {}, el('span', { className: 'alert-text' }, el('strong', { textContent: text }), el('span', {
        className: a.firedAt ? 'reached' : 'waiting',
        textContent: a.firedAt ? `Reached ${new Date(a.firedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Waiting',
      })), actions);
    }));
  }

  function render() {
    if (!itemFor(view.key)) view.key = state.items[0]?.key || null;
    renderList();
    const all = view.pane === 'alerts';
    $('item-pane').hidden = all;
    $('alerts-pane').hidden = !all;
    $('alerts-button').setAttribute('aria-pressed', String(all));
    document.body.classList.toggle('pane-open', view.open); // on a phone the details cover the list
    if (all) {
      const sorted = [...state.alerts].sort((a, b) => Boolean(a.firedAt) - Boolean(b.firedAt));
      fillAlerts($('all-alerts'), sorted, true);
      $('all-empty').hidden = sorted.length > 0;
    } else renderDetail();
  }

  function removeItem(key) {
    const index = state.items.findIndex((i) => i.key === key);
    const [item] = state.items.splice(index, 1);
    const alerts = state.alerts.filter((a) => a.key === key);
    state.alerts = state.alerts.filter((a) => a.key !== key);
    if (view.key === key) view.open = false;
    save();
    render();
    toast(`${item.symbol} removed.`, '', {
      label: 'Undo',
      run: () => {
        if (itemFor(key)) return;
        state.items.splice(index, 0, item);
        state.alerts.push(...alerts);
        save();
        select(key);
        refresh(item.type);
      },
    });
  }

  $('alert-target').oninput = () => {
    const now = prices[view.key]?.price;
    const target = Number($('alert-target').value);
    if (now && target > 0) $('alert-direction').value = target >= now ? 'above' : 'below';
  };
  for (const b of document.querySelectorAll('[data-percent]')) {
    b.onclick = () => {
      const now = prices[view.key]?.price;
      if (!now) return;
      $('alert-target').value = Number((now * (1 + Number(b.dataset.percent) / 100)).toPrecision(6));
      $('alert-target').oninput();
    };
  }
  $('alert-form').onsubmit = (e) => {
    e.preventDefault();
    const target = Number($('alert-target').value);
    if (!(target > 0) || !itemFor(view.key)) return;
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    state.alerts.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      key: view.key, direction: $('alert-direction').value, target, firedAt: null,
    });
    $('alert-target').value = '';
    fireAlerts();
    save();
    render();
  };

  // ---- Search and add ----

  async function findStock(symbol) {
    const quote = await stockQuote(symbol);
    if (!quote) throw new ApiError(`No stock found for “${symbol}”. Use its US ticker, such as TSLA.`);
    return { key: `stock:${symbol}`, type: 'stock', id: symbol, symbol, name: stockName(symbol) };
  }

  async function findCoin(text) {
    const coin = C.pickCoin(text, (await coingecko(`/search?query=${encodeURIComponent(text)}`)).coins);
    if (!coin) throw new ApiError(`No coin found for “${text}”. Use its symbol or full name.`);
    return { key: `crypto:${coin.id}`, type: 'crypto', ...coin };
  }

  // Nice to have: a stock that isn't in the built-in list gets its company name when Finnhub has one.
  async function nameStock(item) {
    if (item.type !== 'stock' || C.COMMON_STOCKS[item.symbol]) return;
    try {
      const profile = await getJson(
        `https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(item.symbol)}&token=${encodeURIComponent(state.finnhubKey)}`);
      if (typeof profile.name !== 'string' || !profile.name) return;
      item.name = profile.name;
      save();
      render();
    } catch { /* the stock works without it */ }
  }

  let adding = false;
  async function add(choice) {
    if (adding) return;
    const key = `${choice.type}:${choice.id || choice.symbol}`;
    if (!choice.lookup && itemFor(key)) { clearSearch(); return select(key); }
    if (choice.type === 'stock' && choice.lookup && !state.finnhubKey) return openSettings();
    adding = true;
    $('add-error').textContent = '';
    $('search').setAttribute('aria-busy', 'true');
    try {
      const item = !choice.lookup ? { key, ...choice }
        : await (choice.type === 'stock' ? findStock(choice.symbol) : findCoin(choice.symbol));
      if (!itemFor(item.key)) {
        state.items.push(item);
        save();
        refresh(item.type);
        nameStock(item);
      }
      if (view.filter !== 'all') view.filter = item.type;
      clearSearch();
      select(item.key);
    } catch (err) {
      const source = choice.type === 'stock' ? 'Finnhub' : 'CoinGecko';
      $('add-error').textContent = /^[a-z]/.test(err.message) ? `${source} ${err.message}` : err.message;
    } finally {
      adding = false;
      $('search').removeAttribute('aria-busy');
    }
  }

  function clearSearch() { $('search').value = ''; renderSuggestions(); }

  function renderSuggestions() {
    const choices = C.suggest($('search').value);
    $('suggestions').hidden = !choices.length;
    $('suggestions').replaceChildren(...choices.map((c) => {
      const kind = c.type === 'stock' ? 'Stock' : 'Crypto';
      const listed = !c.lookup && itemFor(`${c.type}:${c.id}`);
      const name = c.lookup ? `Look up in ${c.type === 'stock' ? 'US stocks' : 'crypto'}` : c.name;
      return el('li', {}, el('button', { type: 'button', onclick: () => add(c) },
        el('strong', { textContent: c.symbol }), el('span', { className: 'name', textContent: name }),
        el('span', { className: 'kind', textContent: listed ? 'On your list' : kind })));
    }));
  }

  $('search').oninput = () => { $('add-error').textContent = ''; renderSuggestions(); };
  $('search-form').onsubmit = (e) => {
    e.preventDefault();
    const [first] = C.suggest($('search').value);
    if (first) add(first);
  };
  $('search-form').onkeydown = (e) => {
    if (e.key === 'Escape') { clearSearch(); return $('search').focus(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const stops = [$('search'), ...$('suggestions').querySelectorAll('button')];
    const next = stops[stops.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { e.preventDefault(); next.focus(); }
  };
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.target.closest('input, select, dialog')) return;
    e.preventDefault();
    $('search').focus();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#search-form')) $('suggestions').hidden = true;
  });
  $('search').onfocus = renderSuggestions;

  // ---- Everything else ----

  for (const b of document.querySelectorAll('[data-filter]')) {
    b.onclick = () => { view.filter = b.dataset.filter; render(); };
  }
  $('sort').value = state.sort;
  $('sort').onchange = () => { state.sort = $('sort').value; save(); render(); };
  $('alerts-button').onclick = () => {
    const showing = view.pane === 'alerts';
    Object.assign(view, { pane: showing ? 'item' : 'alerts', open: !showing });
    render();
  };
  for (const b of document.querySelectorAll('[data-back]')) {
    b.onclick = () => { Object.assign(view, { pane: 'item', open: false }); render(); };
  }
  $('d-remove').onclick = () => removeItem(view.key);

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
  $('settings-close').onclick = () => $('settings-dialog').close();

  render();
  refresh('stock');
  refresh('crypto');
})();
