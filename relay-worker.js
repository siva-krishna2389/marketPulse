/**
 * Market Pulse relay — a free Cloudflare Worker (no credit card).
 *
 * Why you need it: browsers refuse cross-origin reads, and broker/Yahoo APIs only
 * allow their own origins. This worker fetches server-side and adds the header.
 *
 * Two modes:
 *   1. Yahoo passthrough (default, no account needed beyond Cloudflare):
 *        GET /?url=<url-encoded yahoo url>
 *   2. Groww live data (only if GROWW_API_KEY + GROWW_API_SECRET are set as
 *      Worker secrets, and your Groww account has an active Trading API plan):
 *        GET /groww/ltp?symbols=NSE_RELIANCE,NSE_TCS
 *        GET /groww/quote?exchange=NSE&symbol=RELIANCE
 *
 * Deploy: dash.cloudflare.com → Workers & Pages → Create → Worker → paste → Deploy.
 * Then in the app: System → Use my own relay → https://<your-worker>.workers.dev/?url={url}
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const ALLOWED_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
const GROWW = "https://api.groww.in";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,OPTIONS",
  "cache-control": "public, max-age=5",
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });

/* ------------------------------------------------------------------ */
/* Yahoo passthrough                                                   */
/* ------------------------------------------------------------------ */
async function yahoo(url) {
  const target = new URL(url);
  if (!ALLOWED_HOSTS.includes(target.hostname)) {
    return json({ ok: false, error: "host not allowed" }, 403);
  }
  const upstream = await fetch(target.toString(), {
    headers: { "User-Agent": UA, Accept: "application/json" },
    cf: { cacheTtl: 3, cacheEverything: true },
  });
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: { ...CORS, "content-type": "application/json" },
  });
}

/* ------------------------------------------------------------------ */
/* Groww live data                                                     */
/* ------------------------------------------------------------------ */
let tokenCache = { token: null, exp: 0 };

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function growwToken(env) {
  const now = Date.now();
  if (tokenCache.token && tokenCache.exp > now + 60_000) return tokenCache.token;

  const timestamp = Math.floor(now / 1000).toString();
  const checksum = await sha256Hex(env.GROWW_API_SECRET + timestamp);

  const res = await fetch(`${GROWW}/v1/token/api/access`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GROWW_API_KEY}`,
      "Content-Type": "application/json",
      "X-API-VERSION": "1.0",
    },
    body: JSON.stringify({ key_type: "approval", checksum, timestamp }),
  });
  const data = await res.json().catch(() => ({}));
  if (!data || !data.token) {
    throw new Error("token generation failed: " + JSON.stringify(data).slice(0, 180));
  }
  const exp = Date.parse(data.expiry || "");
  tokenCache = { token: data.token, exp: Number.isFinite(exp) ? exp : now + 6 * 3600_000 };
  return data.token;
}

async function growwGet(env, path) {
  const token = await growwToken(env);
  const res = await fetch(GROWW + path, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "X-API-VERSION": "1.0",
    },
  });
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function growwRoute(url, env) {
  if (!env.GROWW_API_KEY || !env.GROWW_API_SECRET) {
    return json({
      ok: false,
      error: "Groww keys not configured. Add GROWW_API_KEY and GROWW_API_SECRET " +
        "as Worker secrets (Settings → Variables), then redeploy.",
    }, 501);
  }
  const p = url.pathname;

  if (p === "/groww/ltp") {
    const symbols = url.searchParams.get("symbols");
    const segment = url.searchParams.get("segment") || "CASH";
    if (!symbols) return json({ ok: false, error: "pass ?symbols=NSE_RELIANCE,NSE_TCS" }, 400);
    return growwGet(env, `/v1/live-data/ltp?segment=${segment}&exchange_symbols=${encodeURIComponent(symbols)}`);
  }

  if (p === "/groww/quote") {
    const exchange = url.searchParams.get("exchange") || "NSE";
    const segment = url.searchParams.get("segment") || "CASH";
    const symbol = url.searchParams.get("symbol");
    if (!symbol) return json({ ok: false, error: "pass ?symbol=RELIANCE" }, 400);
    return growwGet(env,
      `/v1/live-data/quote?exchange=${exchange}&segment=${segment}&trading_symbol=${encodeURIComponent(symbol)}`);
  }

  if (p === "/groww/ohlc") {
    const symbols = url.searchParams.get("symbols");
    const segment = url.searchParams.get("segment") || "CASH";
    if (!symbols) return json({ ok: false, error: "pass ?symbols=NSE_RELIANCE" }, 400);
    return growwGet(env, `/v1/live-data/ohlc?segment=${segment}&exchange_symbols=${encodeURIComponent(symbols)}`);
  }

  if (p === "/groww/candles") {
    const exchange = url.searchParams.get("exchange") || "NSE";
    const segment = url.searchParams.get("segment") || "CASH";
    const symbol = url.searchParams.get("symbol");
    const minutes = url.searchParams.get("interval") || "1440";
    const days = parseInt(url.searchParams.get("days") || "365", 10);
    if (!symbol) return json({ ok: false, error: "pass ?symbol=RELIANCE" }, 400);
    const end = new Date();
    const start = new Date(end.getTime() - days * 86400_000);
    const fmt = (d) => d.toISOString().slice(0, 19).replace("T", " ");
    return growwGet(env,
      `/v1/historical/candle/range?exchange=${exchange}&segment=${segment}` +
      `&trading_symbol=${encodeURIComponent(symbol)}` +
      `&start_time=${encodeURIComponent(fmt(start))}&end_time=${encodeURIComponent(fmt(end))}` +
      `&interval_in_minutes=${minutes}`);
  }

  return json({ ok: false, error: "unknown groww route" }, 404);
}

/* ------------------------------------------------------------------ */
export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/groww/")) return await growwRoute(url, env);

      // Optional: let the worker stand in for the whole app API.
      const target = url.searchParams.get("url");
      if (target) return await yahoo(target);

      return json({
        ok: true,
        service: "market-pulse-relay",
        usage: {
          yahoo: "/?url=<url-encoded yahoo url>",
          groww_ltp: "/groww/ltp?symbols=NSE_RELIANCE,NSE_TCS",
          groww_quote: "/groww/quote?exchange=NSE&symbol=RELIANCE",
          groww_candles: "/groww/candles?symbol=RELIANCE&interval=1440&days=365",
        },
        growwConfigured: Boolean(env.GROWW_API_KEY && env.GROWW_API_SECRET),
      });
    } catch (e) {
      return json({ ok: false, error: String((e && e.message) || e) }, 502);
    }
  },
};
