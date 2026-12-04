# Market Pulse — single-file HTML app

**`market-pulse.html`** — one file, no install, no build step. Double-click it, or drop it
on any static host (GitHub Pages, Netlify, nginx). Live prices, candlestick charts with
indicators, a screener and a signal feed for NSE/BSE and US stocks.

---

## What changed in this version

The previous build could sit on loading skeletons forever when the public relays were
slow or down. Now:

- **Relays are raced in parallel** with a 5–7 s timeout each, so a request resolves in
  seconds instead of minutes.
- **A visible error bar** appears within ~10 s if nothing arrives, with the exact reason
  and three buttons: Retry, Run diagnosis, Fix this permanently.
- **Run diagnosis** tests every relay individually and prints `relay: OK 412 ms` or
  `relay: HTTP 500` so you can see precisely what your network can reach.
- **`r.jina.ai` added** as a relay — it was working when the others were down.

---

## Data sources

| Source | Covers | Needs | Notes |
|---|---|---|---|
| Yahoo (via relay) | NSE, BSE, US, indices | nothing | Free, unofficial, ~real-time |
| Your own Cloudflare Worker | same as Yahoo | free CF account, 2 min | No third party, no rate limits — **recommended** |
| Groww Trade API | NSE/BSE only | **paid Trading API subscription** + key/secret | Official live data; see below |

### Why Groww can't be called straight from this page

Groww's API is the right *idea* — official, real-time NSE/BSE data. Three things stop a
static HTML page from using it directly:

1. **It needs credentials.** Either a bearer token that expires daily at 6 AM, or an API
   key + secret with a SHA-256 checksum and a daily approval. A public GitHub Pages file
   is readable by anyone — putting those there would hand over your account.
2. **The token can trade, not just read.** Groww's API covers order placement too, so a
   leaked token is a financial risk, not just a privacy one.
3. **No browser CORS.** Broker APIs don't allow cross-origin reads from arbitrary sites.

So Groww works here **through the Worker**, which keeps the secret server-side:

```
browser  →  your Worker (holds key+secret, mints token)  →  api.groww.in
```

The Worker code is in `relay-worker.js`, and the same code is embedded in the app under
**System → Fix this permanently** with a copy button.

---

## Setup: your own relay (2 minutes, free, no card)

1. `dash.cloudflare.com` → sign up → **Workers & Pages** → **Create** → **Worker**.
2. Delete the sample, paste `relay-worker.js`, **Deploy**.
3. Copy the URL, e.g. `https://market-relay.you.workers.dev`.
4. In the app: **System → Use my own relay** → paste
   `https://market-relay.you.workers.dev/?url={url}` → reload.

That removes the public relays entirely — data goes browser → your worker → Yahoo.

### Adding Groww live data to the same worker

Only if your Groww account has an active **Trading API subscription**:

1. In Cloudflare: your Worker → **Settings → Variables and Secrets** → add
   `GROWW_API_KEY` and `GROWW_API_SECRET` as **secrets** → redeploy.
2. Test it (these are the worker's own routes, not Yahoo):
   - `/groww/ltp?symbols=NSE_RELIANCE,NSE_TCS` → last traded prices, up to 50 symbols
   - `/groww/quote?exchange=NSE&symbol=RELIANCE` → full snapshot with depth and 52-week range
   - `/groww/candles?symbol=RELIANCE&interval=1440&days=365` → OHLCV candles
3. If those return `SUCCESS`, tell me and I'll point the app's Indian charts and
   watchlist at Groww, keeping Yahoo for US symbols.

Notes from Groww's docs (checked 4 Dec 2026): token endpoint is
`POST /v1/token/api/access` with `checksum = sha256(secret + timestamp)`; live data is
rate-limited to 10 req/sec and 300/min; the token endpoint allows 150 calls per 24 h
(the worker caches the token, so it uses one or two a day). Groww is India-only — US
symbols still come from Yahoo.

---

## Using it

| How | Result |
|---|---|
| Double-click the file | Full app, data via relay |
| GitHub Pages / any static host | Same |
| Served by the earlier `server.py` | Same app + fundamentals + 2 s streaming |

Tickers: `RELIANCE.NS`, `INFY.BO`, `AAPL`, `^NSEI`. The search box resolves names.

**Dashboard** — six index cards, live watchlist with day-range bars, top movers.
**Chart** — candlesticks 1D–MAX, SMA 20/50/200, Bollinger, VWAP, volume/RSI/MACD panes,
crosshair tooltip, technical read, key stats.
**Screener** — scored 0–100, sortable, click a row to chart it.
**Signals** — breakouts, RSI extremes, trend, volume surges.
**System** — data source, relay health, latency, cache size, relay test and setup.

---

## Limits

- Free relays are shared and get rate-limited; that is why the app now says so instead of
  hanging. Your own worker removes the problem.
- Quotes are seconds-fresh during market hours, not exchange-grade tick data. No SLA.
- Analysis only — no order placement, not investment advice. Verify against your broker.
