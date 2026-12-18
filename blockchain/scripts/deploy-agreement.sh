#!/usr/bin/env bash
# Deploys the Agreement contract (docs/blockchain-flows.md, EVM) to one EVM network with forge, then
# registers its AgreementDecision-v1 schema in the chain's EAS SchemaRegistry with the new contract as
# resolver, not revocable (the uid is keccak256(schema, resolver, false), which the contract computes as
# decisionSchema()), and records Agreement, EAS, the schema uid, the chain's USDC (what crowdfunding
# contributions are paid in) and ParcelAnchor (the ownerless parcel anchors every input parcel needs before
# a mint) in frontend/contracts/addresses.json under the chain id. A redeploy is a new Agreement contract
# with a new schema registration; the listed ParcelAnchor is reused while it is deployed, since its anchors
# are permanent.
# USDC: Circle's on Base Sepolia; on localhost contracts/test/TestUSDC.sol, reused while it is deployed.
# Usage: scripts/deploy-agreement.sh <localhost|baseSepolia>
# localhost (anvil) has no EAS: the real SchemaRegistry and EAS from lib/eas-contracts are deployed first.
# The deployer key is DEPLOYER_PRIVATE_KEY in blockchain/.env (localhost uses anvil's first account);
# nothing here prints it.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK="${1:-}"
# .env first: it holds the deployer key, and its own RPC_URL must not be mistaken for the target.
if [ -f .env ]; then set -a; . ./.env; set +a; fi
case "$NETWORK" in
    localhost)   CHAIN_ID=31337; DEPLOY_RPC_URL="${HARDHAT_RPC_URL:-http://127.0.0.1:8545}"; EAS=""; REGISTRY=""; USDC="" ;;
    # Base's EAS predeploys (docs.attest.org/docs/quick--start/contracts) and Circle's testnet USDC
    # (developers.circle.com/stablecoins/usdc-contract-addresses; 6 decimals).
    baseSepolia) CHAIN_ID=84532; DEPLOY_RPC_URL="${BASE_SEPOLIA_RPC_URL:-https://sepolia.base.org}"; EAS=0x4200000000000000000000000000000000000021; REGISTRY=0x4200000000000000000000000000000000000020; USDC=0x036CbD53842c5426634e7929541eC2318f3dCF7e ;;
    *) echo "usage: $0 <localhost|baseSepolia>" >&2; exit 2 ;;
esac
if [ "$NETWORK" = localhost ]; then
    # anvil's and hardhat's first funded account; a public test key, not a secret.
    KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
else
    KEY="${DEPLOYER_PRIVATE_KEY:-}"
    [ -n "$KEY" ] || { echo "DEPLOYER_PRIVATE_KEY is not set in blockchain/.env" >&2; exit 1; }
fi
[ "$(cast chain-id --rpc-url "$DEPLOY_RPC_URL")" = "$CHAIN_ID" ] || { echo "$DEPLOY_RPC_URL is not chain $CHAIN_ID" >&2; exit 1; }
LOG=$(mktemp)
trap 'rm -f "$LOG"' EXIT
stamp() { date -u +%FT%TZ; }

# forge create of one contract; prints the address, shows the forge output on failure, waits for the receipt.
deploy() {
    local source="$1" address=""
    shift
    if forge create "$source" --rpc-url "$DEPLOY_RPC_URL" --private-key "$KEY" --broadcast --json "$@" >"$LOG" 2>&1; then
        address=$(grep -o '"deployedTo": *"0x[0-9a-fA-F]\{40\}"' "$LOG" | head -1 | grep -o '0x[0-9a-fA-F]\{40\}')
        local tx
        tx=$(grep -o '"transactionHash": *"0x[0-9a-fA-F]\{64\}"' "$LOG" | head -1 | grep -o '0x[0-9a-fA-F]\{64\}')
        [ -z "$tx" ] || cast receipt "$tx" --rpc-url "$DEPLOY_RPC_URL" --confirmations 1 >/dev/null 2>&1 || true
    fi
    if [ -z "$address" ]; then
        echo "[$(stamp)] $source did not deploy on chain $CHAIN_ID:" >&2
        cat "$LOG" >&2
        return 1
    fi
    echo "[$(stamp)] $source deployed to $address on chain $CHAIN_ID" >&2
    printf '%s' "$address"
}

if [ -z "$EAS" ]; then
    REGISTRY=$(deploy lib/eas-contracts/contracts/SchemaRegistry.sol:SchemaRegistry) || exit 1
    EAS=$(deploy lib/eas-contracts/contracts/EAS.sol:EAS --constructor-args "$REGISTRY") || exit 1
fi

if [ -z "$USDC" ]; then
    USDC=$(node -e 'process.stdout.write((require(process.argv[1])[process.argv[2]] || {}).USDC || "")' "$(pwd)/../frontend/contracts/addresses.json" "$CHAIN_ID")
    if [ -n "$USDC" ] && [ "$(cast code "$USDC" --rpc-url "$DEPLOY_RPC_URL")" != 0x ] && [ "$(cast call "$USDC" 'decimals()(uint8)' --rpc-url "$DEPLOY_RPC_URL")" = 6 ]; then
        echo "[$(stamp)] reusing TestUSDC $USDC" >&2
    else
        USDC=$(deploy contracts/test/TestUSDC.sol:TestUSDC) || exit 1
    fi
fi

ANCHOR=$(node -e 'process.stdout.write((require(process.argv[1])[process.argv[2]] || {}).ParcelAnchor || "")' "$(pwd)/../frontend/contracts/addresses.json" "$CHAIN_ID")
if [ -n "$ANCHOR" ] && [ "$(cast code "$ANCHOR" --rpc-url "$DEPLOY_RPC_URL")" != 0x ] && cast call "$ANCHOR" 'count()(uint256)' --rpc-url "$DEPLOY_RPC_URL" >/dev/null 2>&1; then
    echo "[$(stamp)] reusing ParcelAnchor $ANCHOR" >&2
else
    ANCHOR=$(deploy contracts/ParcelAnchor.sol:ParcelAnchor) || exit 1
fi

AGREEMENT=$(deploy contracts/Agreement.sol:Agreement --constructor-args "$EAS") || exit 1
SCHEMA=$(cast call "$AGREEMENT" 'DECISION_SCHEMA()(string)' --rpc-url "$DEPLOY_RPC_URL" | sed 's/^"//; s/"$//')
SCHEMA_UID=$(cast call "$AGREEMENT" 'decisionSchema()(bytes32)' --rpc-url "$DEPLOY_RPC_URL")
echo "[$(stamp)] registering AgreementDecision-v1 in $REGISTRY with resolver $AGREEMENT" >&2
cast send "$REGISTRY" 'register(string,address,bool)(bytes32)' "$SCHEMA" "$AGREEMENT" false --rpc-url "$DEPLOY_RPC_URL" --private-key "$KEY" >"$LOG" 2>&1 || { cat "$LOG" >&2; exit 1; }
REGISTERED=$(cast call "$REGISTRY" 'getSchema(bytes32)((bytes32,address,bool,string))' "$SCHEMA_UID" --rpc-url "$DEPLOY_RPC_URL")
printf '%s' "$REGISTERED" | grep -qi "$(printf '%s' "$AGREEMENT" | cut -c3-)" || { echo "[$(stamp)] schema $SCHEMA_UID is not registered with resolver $AGREEMENT: $REGISTERED" >&2; exit 1; }
echo "[$(stamp)] AgreementDecision-v1 schema uid $SCHEMA_UID on chain $CHAIN_ID" >&2

# Merge, never overwrite: other chains' and the Solana entries stay as they are.
node -e '
const fs = require("fs");
const [file, chainId, agreement, eas, schemaUid, usdc, anchor] = process.argv.slice(1);
const addresses = JSON.parse(fs.readFileSync(file, "utf8"));
addresses[chainId] = { ...(addresses[chainId] || {}), Agreement: agreement, EAS: eas, AgreementDecisionSchema: schemaUid, USDC: usdc, ParcelAnchor: anchor };
fs.writeFileSync(file, JSON.stringify(addresses, null, 2) + "\n");
console.error(`[${new Date().toISOString()}] ${file}: chain ${chainId} now lists Agreement ${agreement}, EAS ${eas}, schema ${schemaUid}, USDC ${usdc}, ParcelAnchor ${anchor}`);
' ../frontend/contracts/addresses.json "$CHAIN_ID" "$AGREEMENT" "$EAS" "$SCHEMA_UID" "$USDC" "$ANCHOR"
