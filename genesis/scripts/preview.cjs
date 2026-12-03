const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { AbiCoder, concat, formatEther, getAddress, getCreateAddress, keccak256, toQuantity } = require('ethers');
const { BSC_RPC, rpc, agreement } = require('../chain.cjs');

const blob = (path) => JSON.parse(readFileSync(resolve(__dirname, '..', path), 'utf8').replace(/^\uFEFF/, ''));
const from = getAddress(process.argv[2] ?? '0x6768dad9043a778E3a6fd3131bf52e37c1B02022');
const maxUsd = 10;

function assertTemplate(runtime, artifact) {
  if (runtime.length !== artifact.runtimeTemplate.length) throw new Error('Runtime length differs from compiler template');
  const normalized = Buffer.from(runtime.slice(2), 'hex');
  for (const references of Object.values(artifact.immutableReferences)) {
    for (const reference of references) normalized.fill(0, reference.start, reference.start + reference.length);
  }
  if ('0x' + normalized.toString('hex') !== artifact.runtimeTemplate) throw new Error('Runtime differs outside constructor immutables');
}

async function price() {
  const url = 'https://api.coingecko.com/api/v3/simple/price?ids=binancecoin&vs_currencies=usd&include_last_updated_at=true';
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new Error('Current BNB/USD quote unavailable');
  const { binancecoin: quote } = await response.json();
  if (!Number.isFinite(quote?.usd) || quote.usd <= 0 || !Number.isSafeInteger(quote.last_updated_at) ||
      Math.abs(Date.now() / 1000 - quote.last_updated_at) > 300) throw new Error('Invalid or stale BNB/USD quote');
  return { usd: quote.usd, observedAt: new Date(quote.last_updated_at * 1000).toISOString(), url };
}

async function main() {
  const artifact = blob('build/authority.json');
  const manifest = blob('deployments/manifest.json');
  if (manifest.chainId !== 56 || manifest.status !== 'CANDIDATE' || manifest.contractAddress || keccak256(artifact.creation) !== artifact.creationHash) throw new Error('Expected a frozen, undeployed Genesis V2 candidate');
  const constructor = AbiCoder.defaultAbiCoder().encode(['address', 'uint256', 'bytes32'], [manifest.registryAddress, 56, manifest.registryCodeHash]);
  const data = concat([artifact.creation, constructor]);
  const results = await Promise.all(BSC_RPC.map(async (url) => {
    const tx = { from, data, value: '0x0' };
    const [chain, code, nonce, balance, estimated, gasPrice, runtime] = await Promise.all([
      rpc(url, 'eth_chainId'), rpc(url, 'eth_getCode', [manifest.registryAddress, 'latest']),
      rpc(url, 'eth_getTransactionCount', [from, 'pending']), rpc(url, 'eth_getBalance', [from, 'pending']),
      rpc(url, 'eth_estimateGas', [tx]), rpc(url, 'eth_gasPrice'), rpc(url, 'eth_call', [tx, 'latest']),
    ]);
    if (Number(chain) !== 56 || keccak256(code) !== manifest.registryCodeHash) throw new Error('Official BSC registry verification failed');
    assertTemplate(runtime, artifact);
    return { url, nonce, balance, estimated, gasPrice, runtime };
  }));
  const nonce = BigInt(agreement(results.map((item) => item.nonce), 'pending nonce'));
  const runtime = agreement(results.map((item) => item.runtime), 'constructor runtime');
  const sorted = (key) => results.map((item) => BigInt(item[key])).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const gas = (sorted('estimated').at(-1) * 120n + 99n) / 100n;
  const gasPrice = (sorted('gasPrice').at(-1) * 120n + 99n) / 100n;
  const maxCost = gas * gasPrice;
  if (sorted('balance')[0] < maxCost) throw new Error('Deployment account cannot cover the maximum fee');
  const quote = await price();
  const conservativeUsd = Number(formatEther(maxCost)) * quote.usd * 1.1;
  if (conservativeUsd > maxUsd) throw new Error('Deployment exceeds the USD 10 ceiling');
  const now = Date.now();
  const output = { status: 'UNSIGNED_PREVIEW', generatedAt: new Date(now).toISOString(), expiresAt: new Date(now + 300000).toISOString(),
    quote, conservativeUsd, maxUsd, maxCostBnb: formatEther(maxCost), balancesBnb: sorted('balance').map(formatEther),
    estimatedGas: sorted('estimated').map(String), expectedAddress: getCreateAddress({ from, nonce }),
    verification: { compiler: artifact.compiler, fullyQualifiedName: artifact.fullyQualifiedName, constructor,
      initCodeHash: keccak256(data), runtimeCodeHash: keccak256(runtime), endpoints: BSC_RPC },
    transaction: { from, chainId: '0x38', data, value: '0x0', nonce: toQuantity(nonce), gas: toQuantity(gas), gasPrice: toQuantity(gasPrice) },
  };
  const directory = resolve(__dirname, '../var');
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, 'unsigned-deployment.json'), JSON.stringify(output, null, 2) + '\n', { mode: 0o600 });
  writeFileSync(resolve(directory, 'expected-mainnet-runtime.hex'), runtime + '\n');
  console.log(JSON.stringify({ ...output, transaction: { ...output.transaction, data: output.verification.initCodeHash } }, null, 2));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });