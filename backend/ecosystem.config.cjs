// Basemap tiles for server-rendered thumbnails and MCP previews (thumbnails/tile-stitch.js). Public
// key: the browser basemap (frontend/js/basemap.js) ships the same one. Both PM2 apps render them.
const MAPTILER_PUBLIC_KEY = 'kps68PDVgfwEhLNACcHe';

module.exports = {
  apps: [{
    name: 'consensus-builder-api',
    script: 'server.js',
    cwd: __dirname,
    // Cluster mode is required for PM2's zero-downtime reload. One steady-state
    // worker preserves the service's current memory and rate-limit behaviour;
    // PM2 only overlaps old/new workers while a release is being activated.
    exec_mode: 'cluster',
    instances: 1,
    autorestart: true,
    watch: false,
    kill_timeout: 15000,
    listen_timeout: 10000,
    // 2026-12-08: 1G -> 2G at the user's request. 1G dated from the old droplet (2025-10-27); prod-de
    // has 16 GB (about 7 GB available, with zagreb-api allowed 1800M).
    max_memory_restart: '2G',
    // V8's own heap limit, kept under max_memory_restart. On this 16 GB host V8 defaults to a ~4.2 GB
    // heap, so it felt no pressure to collect at the old 1 GB cap and pm2 killed the API instead: 134
    // memory kills in two weeks to 2026-12-08, one a 20-minute loop. Replaying 11-25's Alatau planning
    // requests locally peaked at 866-900 MB with the default and 544-547 MB with a 600-700 MB heap, the
    // garbage collected rather than held. RSS runs ~300 MB above the heap here (native memory,
    // external strings), so 1536 MB leaves ~500 MB of that headroom under the 2G cap. In node_args,
    // not NODE_OPTIONS, so the API's own child processes keep Node's default.
    node_args: ['--max-old-space-size=1536'],
    env: {
      NODE_ENV: 'production',
      API_PORT: 3000,
      // Injected by deploy-backend.sh from the checked-out revision. PM2 only forwards values
      // declared in this env block when restarting from the ecosystem file, so declaring it here
      // keeps the public hackathon proof manifest tied to the exact deployed commit.
      RELEASE_SHA: process.env.RELEASE_SHA || null,
      // The origin baked into stored image URLs (proposal thumbnails). Without it,
      // resolveThumbnailBaseUrl() falls back to the request's Host header — which the client
      // controls — so a spoofed Host on POST /proposals would permanently store an attacker's
      // origin as that proposal's screenshot_url. It is a public URL, not a secret, so it lives
      // here (versioned, deployed) rather than in a hand-edited .env.
      PUBLIC_API_BASE_URL: 'https://api.urbangametheory.xyz',
      // Planning funnel: browsers upload fixed-vocabulary step/error observations to the private
      // consensus.planning_diagnostic store (docs/planning-usage-and-diagnostics.md).
      UGT_DIAGNOSTICS_INGEST: 'true',
      // Zagreb plan plots: Permitted massing for a plot a plan made is solved by the shared API's
      // GUP engine (cadastre-data zagreb-api on this host; docs/permitted-plan-parcels.md).
      ZAGREB_PLOT_SOLVER: 'true',
      ZAGREB_PLOT_SOLVER_URL: 'http://127.0.0.1:3001/api/build-envelope/solve-geometry',
      // Upload provider and read gateway are independent. Retain Pinata credentials in .env
      // and select it explicitly when needed; failed uploads do not silently switch providers.
      IPFS_PINNING_PROVIDER: process.env.IPFS_PINNING_PROVIDER || 'filebase',
      FILEBASE_BUCKET: 'consensus-builder-publications',
      IPFS_READ_GATEWAY: process.env.IPFS_READ_GATEWAY || 'https://nursing-purple-dove.myfilebase.com/ipfs',
      // Accounts per getMultipleAccounts request. Public devnet (SOLANA_RPC_URL) takes the protocol's
      // 100; a smaller batch multiplies requests into its per-IP rate limit (429s, ~40 s World bets reads).
      SOLANA_RPC_MAX_ACCOUNTS: '100',
      // TEMPORARY (3 Dec 2026): no free-space floor for image/model uploads and stored map previews
      // (utils/upload-guards.js defaults to 10 GiB). The disk has ~6 GB free; remove this line to
      // restore the floor once space is freed.
      UPLOAD_MIN_FREE_BYTES: '0',
      MAPTILER_PUBLIC_KEY,
      // --- AI scene render (paid, per-image) ---
      // The model is pinned server-side: /ai-scene/render ignores whatever model the client sends
      // and always uses this one, and /ai-scene/models reports it so the UI greys out the picker.
      // Leaving it unset would let visitors pick any allowlisted model — including the expensive
      // ones — so it must stay set in production. Change it here (versioned, deployed), not by hand.
      AI_SCENE_FORCED_MODEL: 'gemini-2.5-flash-image',
      // The prompt is pinned server-side too: a prompt sent by the client is accepted and then
      // DISCARDED in favour of the canonical one, so calling the endpoint directly with a crafted
      // prompt cannot steer the paid model. The UI makes its textarea read-only to match, and the
      // response carries warning:"prompt_overridden" whenever a differing prompt was thrown away.
      AI_SCENE_FORCE_PROMPT: '1',
      // Hard lifetime ceiling on total spend, enforced from the ai_scene_spend ledger (survives
      // restarts). Once reached, /ai-scene/render returns 402 budget_exhausted and spends nothing.
      AI_SCENE_BUDGET_USD: 10,
      // Per-IP limits on the paid endpoint (keyed on CF-Connecting-IP, the true visitor behind
      // Cloudflare). Cooldown counts every attempt; the quota counts only successful renders.
      AI_SCENE_COOLDOWN_MS: 20000,        // at most one render per IP per 20s
      AI_SCENE_QUOTA_MAX: 10,             // at most 10 successful renders per IP...
      AI_SCENE_QUOTA_WINDOW_MS: 86400000, // ...per rolling 24h
      // Hosted chat: prices and caps are public config; credentials stay in the API environment.
      CHAT_PROVIDER: process.env.CHAT_PROVIDER || 'openai',
      CHAT_MODEL: process.env.CHAT_MODEL || (process.env.CHAT_PROVIDER === 'anthropic' ? 'claude-haiku-5-5' : 'gpt-6-luna'),
      CHAT_PRICE_USD_PER_MTOK_INPUT: 0.10,
      CHAT_PRICE_USD_PER_MTOK_OUTPUT: 0.50,
      CHAT_PRICE_USD_PER_MTOK_CACHE_READ: 0.01,
      CHAT_PRICE_USD_PER_MTOK_CACHE_WRITE: 0.125,
      CHAT_DAILY_CAP_USD: 5,
      CHAT_IP_DAILY_TURNS: 100,
      CHAT_MAX_TURNS: 25,
      MCP_INTERNAL_URL: 'http://127.0.0.1:3098/mcp',
      // --- Agents functionality for UGT: x402 paid proposal and verified-fact gates ---
      // These values are public (network id, facilitator, treasury pubkey, prices). The CDP
      // API key id + secret stay in the server-local .env. With any required value unset the route
      // answers 503 and nothing is charged. Devnet for the hackathon. The price is a commit, never
      // a hand edit.
      X402_NETWORK: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
      X402_FACILITATOR_URL: 'https://api.cdp.coinbase.com/platform/v2/x402',
      X402_PAY_TO: 'AMbsiP9F8YY2y8n9uFdqtw7yNZZHvTWFEWSQGHKtmkoQ',
      X402_PRICE_PROPOSAL: '$0.05',
      X402_PRICE_ORACLE_FACT: '$0.01'
    },
    error_file: `${__dirname}/logs/err.log`,
    out_file: `${__dirname}/logs/out.log`,
    log_file: `${__dirname}/logs/combined.log`,
    time: true
  }, {
    name: 'ugt-mcp',
    // Run the CLI directly: PM2's module loader does not satisfy its direct-entry guard.
    script: process.execPath,
    // The launcher replaces itself with the server (same pid), so the limits below apply to the server.
    // It holds about 370 MB (measured 2026-12-23): the heap limit makes it collect before PM2 restarts it.
    args: ['--max-old-space-size=640', 'agents/mcp-launch.mjs'],
    interpreter: 'none',
    cwd: __dirname,
    exec_mode: 'fork',
    instances: 1,
    autorestart: true,
    watch: false,
    kill_timeout: 15000,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      MCP_PORT: '3097',
      MCP_INTERNAL_PORT: '3098',
      MCP_PUBLIC_ORIGIN: 'https://urbangametheory.xyz',
      UGT_APP_ORIGIN: 'https://urbangametheory.xyz',
      UGT_API_BASE: 'https://api.urbangametheory.xyz',
      // ugt_render_preview stitches basemap tiles in this process.
      MAPTILER_PUBLIC_KEY
    },
    time: true
  }]
};
