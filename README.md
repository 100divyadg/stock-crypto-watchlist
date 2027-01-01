# Stock and Crypto Watchlist

Track the stocks and coins you choose, see live prices, and get an alert when a price reaches your target.

## Use it

1. Download the project and open `index.html` in your browser. There is nothing to install.
2. Crypto prices load straight away.
3. For stocks, get a free key at [finnhub.io/register](https://finnhub.io/register) and paste it into **Settings**.

Your list, alerts and keys are saved only in your browser.

## Find your way around

- Search at the top left to add a stock or coin. Press `/` to jump there and Enter to add the first match.
- Click a row for its details, and hover over it for quick Alert and Remove buttons.
- Set an alert by typing a price or tapping −10%, −5%, +5% or +10%. **Alerts** at the top right lists them all.
- Coins show a 7-day chart. Stocks show today's range only, because the app has no free source for stock history.

## Good to know

- Crypto refreshes every 60 seconds. Stocks refresh every 30 seconds, or more slowly with more than 20 stocks, to stay within Finnhub's free limit.
- Alerts are checked only while the page is open. Each one fires once, and you can turn it back on.
- Alerts always show on the page. Desktop notifications also show if you allow them, but some browsers block them for a page opened as a file. To get them, run `npx serve` in this folder and open the address it prints.
- Stocks use US tickers, and all prices are in US dollars.

## Code

- `js/core.js`: price parsing, refresh timing and alert rules
- `js/app.js`: fetching prices and drawing the page
- Run the tests with `node --test` (Node 20 or newer)
