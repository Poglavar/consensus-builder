// A local anvil chain with the agreement contracts deployed as blockchain/scripts/deploy-agreement.sh
// deploys them: SchemaRegistry and EAS from blockchain/lib/eas-contracts, the Agreement contract with
// its AgreementDecision-v1 schema registered (the contract as resolver), a TestUSDC whose tokens go
// to `fundedAccounts`, and the ParcelAnchor registry; with `markets`, also the agreement markets as
// blockchain/scripts/deploy-agreement-markets.sh deploys them (Gnosis ConditionalTokens and LMSR maker
// factory from blockchain/solidity-deps, AgreementOutcomeReporter, AgreementMarkets on the TestUSDC).
// Needs `anvil` and the forge build (blockchain/forge-out, `forge build` in blockchain/);
// `anvilSkipReason` says why a suite must skip without them, `marketsSkipReason` why market suites must.
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../blockchain/forge-out');
export const artifact = (file, name) => JSON.parse(fs.readFileSync(path.join(OUT, file, `${name}.json`), 'utf8'));
const hasAnvil = spawnSync('anvil', ['--version'], { stdio: 'ignore' }).status === 0;
const hasArtifacts = ['Agreement.sol/Agreement.json', 'ParcelAnchor.sol/ParcelAnchor.json', 'EAS.sol/EAS.json', 'SchemaRegistry.sol/SchemaRegistry.json', 'TestUSDC.sol/TestUSDC.json'].every(file => fs.existsSync(path.join(OUT, file)));
export const anvilSkipReason = !hasAnvil ? 'anvil is not installed' : (!hasArtifacts ? 'blockchain/forge-out is missing: run forge build in blockchain/' : null);
const GNOSIS = path.join(OUT, '../solidity-deps/node_modules/@gnosis.pm');
const gnosisArtifact = (pkg, name) => JSON.parse(fs.readFileSync(path.join(GNOSIS, pkg, 'build/contracts', `${name}.json`), 'utf8'));
const hasMarkets = fs.existsSync(path.join(OUT, 'AgreementMarkets.sol/AgreementMarkets.json')) && fs.existsSync(path.join(GNOSIS, 'conditional-tokens-market-makers/build/contracts/LMSRMarketMakerFactory.json'));
export const marketsSkipReason = anvilSkipReason || (hasMarkets ? null : 'the agreement market contracts are missing: pnpm install in blockchain/solidity-deps, then forge build');

async function deploy(signer, file, name, ...args) {
    const { abi, bytecode } = artifact(file, name);
    const contract = await new ethers.ContractFactory(abi, bytecode.object, signer).deploy(...args);
    await contract.waitForDeployment();
    return contract.getAddress();
}

// A Gnosis contract from its published truffle build, the Fixed192x64Math library linked in.
async function deployGnosis(signer, pkg, name, library = null) {
    const { abi, bytecode } = gnosisArtifact(pkg, name);
    const code = library ? bytecode.split('__Fixed192x64Math_______________________').join(library.slice(2).toLowerCase()) : bytecode;
    const contract = await new ethers.ContractFactory(abi, code, signer).deploy();
    await contract.waitForDeployment();
    return contract.getAddress();
}

/**
 * Starts anvil on a port of this process (`portOffset` apart for a second chain) and deploys the
 * contracts. → { rpcUrl, rpc(method, params), provider, accounts, addresses: { Agreement, ParcelAnchor, EAS,
 * AgreementDecisionSchema, USDC, and with `markets` ConditionalTokens, LMSRMarketMakerFactory,
 * AgreementOutcomeReporter, AgreementMarkets }, stop() }
 */
export async function startAgreementChain({ portOffset = 0, fundedAccounts = () => [], markets = false } = {}) {
    const port = 18545 + ((process.pid + portOffset) % 1000);
    const rpcUrl = `http://127.0.0.1:${port}`;
    const anvil = spawn('anvil', ['--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
        let seen = '';
        anvil.stdout.on('data', chunk => { seen += chunk; if (seen.includes('Listening on')) resolve(); });
        anvil.once('exit', code => reject(new Error(`anvil exited with ${code}: ${seen}`)));
    });
    async function rpc(method, params = []) {
        const response = await fetch(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
        const body = await response.json();
        if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code, data: body.error.data });
        return body.result;
    }
    const provider = new ethers.JsonRpcProvider(rpcUrl, 31337, { staticNetwork: true });
    const accounts = await provider.send('eth_accounts', []);
    const deployer = await provider.getSigner(accounts[0]);
    const registry = await deploy(deployer, 'SchemaRegistry.sol', 'SchemaRegistry');
    const eas = await deploy(deployer, 'EAS.sol', 'EAS', registry);
    const agreement = await deploy(deployer, 'Agreement.sol', 'Agreement', eas);
    const contract = new ethers.Contract(agreement, artifact('Agreement.sol', 'Agreement').abi, provider);
    const schema = await contract.DECISION_SCHEMA();
    const uid = await contract.decisionSchema();
    const registryContract = new ethers.Contract(registry, ['function register(string schema, address resolver, bool revocable) returns (bytes32)'], deployer);
    await (await registryContract.register(schema, agreement, false)).wait();
    const usdc = await deploy(deployer, 'TestUSDC.sol', 'TestUSDC');
    const token = new ethers.Contract(usdc, ['function mint(address to, uint256 amount)'], deployer);
    for (const holder of fundedAccounts(accounts)) await (await token.mint(holder, 1_000_000_000n)).wait();
    const anchors = await deploy(deployer, 'ParcelAnchor.sol', 'ParcelAnchor');
    const addresses = { Agreement: agreement, EAS: eas, AgreementDecisionSchema: uid, USDC: usdc, ParcelAnchor: anchors };
    if (markets) {
        const conditionalTokens = await deployGnosis(deployer, 'conditional-tokens-contracts', 'ConditionalTokens');
        const math = await deployGnosis(deployer, 'conditional-tokens-market-makers', 'Fixed192x64Math');
        const factory = await deployGnosis(deployer, 'conditional-tokens-market-makers', 'LMSRMarketMakerFactory', math);
        const reporter = await deploy(deployer, 'AgreementOutcomeReporter.sol', 'AgreementOutcomeReporter', agreement, conditionalTokens);
        const registry = await deploy(deployer, 'AgreementMarkets.sol', 'AgreementMarkets', agreement, reporter, conditionalTokens, factory, usdc);
        Object.assign(addresses, { ConditionalTokens: conditionalTokens, LMSRMarketMakerFactory: factory, AgreementOutcomeReporter: reporter, AgreementMarkets: registry });
    }
    return {
        rpcUrl, rpc, provider, accounts, addresses,
        stop: () => anvil.kill()
    };
}
