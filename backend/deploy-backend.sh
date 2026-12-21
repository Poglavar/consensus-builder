#!/usr/bin/env bash
# Deploy the consensus-builder backend to the `prod-de` server: the server syncs the
# selected branch (main by default), reinstalls
# deps, and reloads the API and ugt-mcp PM2 processes, then a public smoke test confirms the
# API is healthy and the public proof manifest must report the deployed commit. (Migrated
# from the old rsync-based flow to Git sync; the repo is cloned at $DEPLOY_DIR on the server.)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SSH_HOST="${SSH_HOST:-prod-de}"
DEPLOY_DIR="${DEPLOY_DIR:-/root/code/consensus-builder/backend}"   # server-side path; override per host
PM2_APP="${PM2_APP:-consensus-builder-api}"
BRANCH="${BRANCH:-main}"   # production runs main
PUBLIC_API_BASE="${PUBLIC_API_BASE:-https://api.urbangametheory.xyz}"   # where the release check reads
DEPLOY_SMOKE_RETRIES="${DEPLOY_SMOKE_RETRIES:-5}"
DEPLOY_SMOKE_RETRY_DELAY_SECONDS="${DEPLOY_SMOKE_RETRY_DELAY_SECONDS:-5}"

# Guard: a git-pull deploy only ships committed-and-pushed work. Scoped to the
# backend dir so unrelated uncommitted frontend work doesn't block API deploys.
if ! git -C "$SCRIPT_DIR" diff --quiet -- "$SCRIPT_DIR" \
   || ! git -C "$SCRIPT_DIR" diff --cached --quiet -- "$SCRIPT_DIR"; then
    echo "⚠️  Uncommitted backend changes — commit and push before deploying." >&2
    exit 1
fi

# Guard: the server deploys origin/$BRANCH, so the local HEAD must BE origin/$BRANCH. Otherwise the
# deploy silently ships something other than what was tested here (unpushed commits are left
# behind; a stale checkout ships someone else's newer push).
git -C "$SCRIPT_DIR" fetch --quiet origin "${BRANCH}"
LOCAL_HEAD="$(git -C "$SCRIPT_DIR" rev-parse HEAD)"
REMOTE_HEAD="$(git -C "$SCRIPT_DIR" rev-parse "origin/${BRANCH}")"
if [[ "${LOCAL_HEAD}" != "${REMOTE_HEAD}" ]]; then
    if git -C "$SCRIPT_DIR" merge-base --is-ancestor "${LOCAL_HEAD}" "${REMOTE_HEAD}"; then
        echo "❌ Local HEAD ${LOCAL_HEAD:0:9} is behind origin/${BRANCH} (${REMOTE_HEAD:0:9}) — pull first, so you deploy what you tested." >&2
    else
        echo "❌ Local HEAD ${LOCAL_HEAD:0:9} is not on origin/${BRANCH} (${REMOTE_HEAD:0:9}) — push it (or set BRANCH=<the branch you are on>)." >&2
    fi
    exit 1
fi

echo "Deploying ${PM2_APP} to ${SSH_HOST} (${DEPLOY_DIR}) at ${LOCAL_HEAD:0:9}..."
ssh "${SSH_HOST}" \
  "DEPLOY_DIR='${DEPLOY_DIR}' PM2_APP='${PM2_APP}' BRANCH='${BRANCH}' EXPECTED_SHA='${LOCAL_HEAD}' \
   DEPLOY_SMOKE_RETRIES='${DEPLOY_SMOKE_RETRIES}' \
   DEPLOY_SMOKE_RETRY_DELAY_SECONDS='${DEPLOY_SMOKE_RETRY_DELAY_SECONDS}' bash -s" << 'EOF'
set -euo pipefail

cd "${DEPLOY_DIR}"

echo "Syncing to origin/${BRANCH}..."
git fetch --prune origin
git reset --hard "origin/${BRANCH}"
git checkout -B "${BRANCH}" "origin/${BRANCH}"

SERVER_HEAD="$(git rev-parse HEAD)"
echo "Server HEAD: ${SERVER_HEAD}"
echo "Local HEAD:  ${EXPECTED_SHA}"
if [[ "${SERVER_HEAD}" != "${EXPECTED_SHA}" ]]; then
    echo "❌ Server HEAD does not match local HEAD (a push landed between the local check and the sync?) — aborting before install/restart." >&2
    exit 1
fi

echo "Installing dependencies (corepack pnpm install --frozen-lockfile)..."
corepack pnpm install --frozen-lockfile

# Apply schema DDL BEFORE the reload, so new code never runs against an old schema. psql -1 runs
# every file in ONE transaction with ON_ERROR_STOP: any error rolls all of it back and, via set -e,
# aborts the deploy with the old process still serving. SET ROLE geo_user because DDL needs
# ownership and every geodata object is owned by geo_user (same rule as cadastre-data's
# api/scripts/apply_ddl.js). Connection comes from DATABASE_URL in this dir's .env.
#
# Explicit list, NOT a glob: every file here was checked to be idempotent and to resolve to the
# schema the live table is in. Deliberately excluded:
#   routes/proposals-ddl.sql, routes/ai-scene-ddl.sql — unqualified CREATE TABLE for tables that
#     live in `consensus`; the connection's search_path starts with `public`, so running them would
#     CREATE an empty public.proposal / public.ai_scene that shadows the real table for every query.
#     Schema-qualify them (consensus.) before adding them here.
DDL_FILES=(
    routes/area-monitor-ddl.sql
    routes/land-events-ddl.sql
    routes/state-land-ddl.sql
    routes/lenses-ddl.sql
    routes/lens-member-ddl.sql
    routes/city-requests-ddl.sql
    routes/bets-events-ddl.sql
    db/planning-diagnostics.sql
    sql/points-ledger.sql
    sql/city-token.sql
    routes/feedback-ddl.sql
    routes/parcels-ddl.sql
    routes/transactions-ddl.sql
    routes/proposal-site-ddl.sql
    routes/proposal-thumbnail-ddl.sql
    db/agents-ddl.sql
    db/proposal-owner-decision-ddl.sql
    db/design-ddl.sql
    db/plan-ddl.sql
    db/shared-plan-session-ddl.sql
    db/chat-ddl.sql
    db/agreement-ddl.sql
    db/ipfs-pin-ddl.sql
    db/property-offer-ddl.sql
    db/agreement-decision-ddl.sql
    db/community-report-ddl.sql
    db/community-voting-ddl.sql
    db/publication-immutability.sql
    ens/parcel-ens-ddl.sql
)
echo "Applying DDL (${#DDL_FILES[@]} files, one transaction, as geo_user)..."
PSQL_ARGS=(-X -q -v ON_ERROR_STOP=1 --single-transaction -c 'SET ROLE geo_user')
for f in "${DDL_FILES[@]}"; do
    [[ -f "$f" ]] || { echo "❌ DDL file missing: $f" >&2; exit 1; }
    PSQL_ARGS+=(-f "$f")
done
(
    set -a
    # shellcheck disable=SC1091
    . ./.env
    set +a
    psql "${DATABASE_URL:?DATABASE_URL is not set in backend/.env}" "${PSQL_ARGS[@]}"
)
echo "DDL applied."

echo "Reloading PM2 process without dropping connections..."
mkdir -p logs
export RELEASE_SHA="$(git rev-parse HEAD)"
# Reload FROM THE ECOSYSTEM FILE, not by process name. `pm2 reload <name>` reuses the config PM2
# saved when the app was first started, so a change to `env:` in ecosystem.config.cjs is silently
# ignored — the deploy reports success and the process keeps the old environment. (That is exactly
# how PUBLIC_API_BASE_URL stayed unset after being added: deploy "succeeded", env unchanged.)
# Passing the file makes PM2 re-read it, and --update-env applies the result.
# PM2 cannot change an already-registered process from fork to cluster mode via
# reload alone. Do that migration once; every later deploy takes the rolling
# reload path. This deliberately causes one brief restart during the migration
# instead of silently remaining in fork mode forever.
CURRENT_EXEC_MODE="$(pm2 jlist | node -e '
let input = "";
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", () => {
  const name = process.argv[1];
  const app = JSON.parse(input).find(item => item.name === name);
  process.stdout.write(app?.pm2_env?.exec_mode || "missing");
});
' "${PM2_APP}")"

if [[ "${CURRENT_EXEC_MODE}" == "fork_mode" ]]; then
    echo "Migrating ${PM2_APP} from fork mode to cluster mode (one-time restart)..."
    pm2 delete "${PM2_APP}"
    pm2 start ecosystem.config.cjs --only "${PM2_APP}" --update-env
else
    # Idempotent: starts a missing app and uses a zero-downtime reload for a
    # registered cluster-mode app.
    pm2 startOrReload ecosystem.config.cjs --only "${PM2_APP}" --update-env
fi
# ugt-mcp (the public MCP at urbangametheory.xyz/mcp) runs from this same checkout and ecosystem
# file. Without this step it kept serving whatever code it last started with while the API moved
# on. Same pattern as the API: re-read the file, apply its env. Fork mode, so a brief restart.
pm2 startOrReload ecosystem.config.cjs --only ugt-mcp --update-env
pm2 save
pm2 status

echo "Running production smoke test..."
smoke_attempt=1
smoke_passed=0
while [ "${smoke_attempt}" -le "${DEPLOY_SMOKE_RETRIES}" ]; do
    if corepack pnpm run smoke:prod:parcels; then
        smoke_passed=1
        break
    fi

    if [ "${smoke_attempt}" -lt "${DEPLOY_SMOKE_RETRIES}" ]; then
        echo "Smoke test attempt ${smoke_attempt}/${DEPLOY_SMOKE_RETRIES} failed; retrying in ${DEPLOY_SMOKE_RETRY_DELAY_SECONDS}s..."
        sleep "${DEPLOY_SMOKE_RETRY_DELAY_SECONDS}"
    fi

    smoke_attempt=$((smoke_attempt + 1))
done

if [ "${smoke_passed}" -ne 1 ]; then
    echo "Production smoke test failed after ${DEPLOY_SMOKE_RETRIES} attempts." >&2
    exit 1
fi

echo "Production smoke test passed."
EOF

# Release verification: the running API must report the commit we deployed. RELEASE_SHA reaches
# the process only through ecosystem.config.cjs, and a cluster reload can briefly leave the old
# worker answering, so retry before failing. The manifest is no-store; the query busts any cache.
PROOF_URL="${PUBLIC_API_BASE}/hackathon/proof.json"
echo "Verifying the running release at ${PROOF_URL}..."
verify_attempt=1
LIVE_SHA=""
while [ "${verify_attempt}" -le "${DEPLOY_SMOKE_RETRIES}" ]; do
    LIVE_SHA="$(curl -fsS --max-time 30 "${PROOF_URL}?verify=${LOCAL_HEAD:0:9}-${verify_attempt}-$(date +%s)" \
        | python3 -c 'import sys,json; print(((json.load(sys.stdin).get("releaseArtifacts") or {}).get("backend") or {}).get("commit") or "")' \
        2>/dev/null || true)"
    if [[ "${LIVE_SHA}" == "${LOCAL_HEAD}" ]]; then
        break
    fi
    if [ "${verify_attempt}" -lt "${DEPLOY_SMOKE_RETRIES}" ]; then
        echo "Release check ${verify_attempt}/${DEPLOY_SMOKE_RETRIES}: API reports '${LIVE_SHA:-<unreadable>}'; retrying in ${DEPLOY_SMOKE_RETRY_DELAY_SECONDS}s..."
        sleep "${DEPLOY_SMOKE_RETRY_DELAY_SECONDS}"
    fi
    verify_attempt=$((verify_attempt + 1))
done
if [[ "${LIVE_SHA}" != "${LOCAL_HEAD}" ]]; then
    echo "❌ The running API reports commit '${LIVE_SHA:-<unreadable>}', expected ${LOCAL_HEAD} — deploy NOT verified." >&2
    exit 1
fi
echo "✅ The running API reports ${LIVE_SHA:0:9}."

# Cloudflare purge of the API's planning answers: routes/planning.js lets the edge keep them for up
# to a day (s-maxage), so without this a changed answer reaches visitors only when the copy expires.
# The keys live in the sibling frontend/.env (the frontend deploy purges its own host the same way).
PLANNING_PREFIX="${PUBLIC_API_BASE#https://}/planning/"
echo "Purging Cloudflare cache for ${PLANNING_PREFIX} ..."
CF_ZONE_ID="$( (grep -E '^CF_ZONE_ID=' "$SCRIPT_DIR/../frontend/.env" 2>/dev/null || true) | head -1 | cut -d= -f2- | tr -d "\"'" )"
CF_API_KEY="$( (grep -E '^CF_API_KEY=' "$SCRIPT_DIR/../frontend/.env" 2>/dev/null || true) | head -1 | cut -d= -f2- | tr -d "\"'" )"
if [[ -z "${CF_ZONE_ID}" || -z "${CF_API_KEY}" ]]; then
    echo "❌ CF_ZONE_ID / CF_API_KEY not set in frontend/.env — planning answers NOT purged; deploy NOT complete." >&2
    exit 1
fi
cf_result="$(curl -s -X POST "https://api.cloudflare.com/client/v4/zones/${CF_ZONE_ID}/purge_cache" \
    -H "Authorization: Bearer ${CF_API_KEY}" -H "Content-Type: application/json" \
    --data "{\"prefixes\":[\"${PLANNING_PREFIX}\"]}" || true)"
if ! grep -q '"success":true' <<<"${cf_result}"; then
    echo "❌ Cloudflare purge of ${PLANNING_PREFIX} failed: ${cf_result}" >&2
    echo "❌ The API is deployed, but cached planning answers were not purged — deploy NOT complete." >&2
    exit 1
fi
echo "✅ Cloudflare cache purged for ${PLANNING_PREFIX}"

echo "Deployment complete!"
