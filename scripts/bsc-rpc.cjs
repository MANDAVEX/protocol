const { keccak256 } = require('ethers');
const { AGENT_ID_BSC } = require('../packages/sdk/index.cjs');

const INDEPENDENT_BSC_ENDPOINTS = Object.freeze([
  // Prefer this endpoint for fork execution: public BNB dataseeds serve the
  // current head but may not retain the historical trie needed by Hardhat.
  'https://bsc-rpc.publicnode.com',
  'https://bsc-dataseed-public.bnbchain.org',
]);
const ARCHIVE_BSC_ENDPOINT = 'https://bsc-rpc.blockreq.com/v1/rpc/public';

const PUBLIC_BSC_ENDPOINTS = [
  ...INDEPENDENT_BSC_ENDPOINTS,
  'https://bsc-dataseed.bnbchain.org',
];

const FORK_PROBE_ACCOUNT = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc';
const FORK_PROBE_HOLDER = '0x9cfbb2cc07cdf46c2b789926b6adcc905a749b07';
const BALANCE_OF_SELECTOR = '0x70a08231';

function rpcUrlLabel(value) {
  try {
    const url = new URL(value);
    const path = url.pathname.split('/').filter(Boolean).map((part) => part.length >= 24 ? '<redacted>' : part).join('/');
    return `${url.origin}${path ? `/${path}` : ''}`;
  } catch { return '<invalid RPC URL>'; }
}

async function rpc(url, method, params = [], timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    if (body.error) throw new Error(`${body.error.code ?? 'RPC'}: ${body.error.message ?? 'request failed'}`);
    if (!Object.hasOwn(body, 'result')) throw new Error('RPC response omitted result');
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

async function inspectEndpoint(url) {
  const chainId = await rpc(url, 'eth_chainId');
  if (BigInt(chainId) !== 56n) throw new Error(`wrong chain ID ${chainId}`);
  const latest = await rpc(url, 'eth_getBlockByNumber', ['latest', false]);
  if (!latest?.number || !/^0x[0-9a-f]+$/i.test(latest.number) || !/^0x[0-9a-f]{64}$/i.test(latest.hash ?? '')) {
    throw new Error('invalid latest block header');
  }
  return { url, height: BigInt(latest.number) };
}

async function verifyEndpointAt(url, blockNumber) {
  const tag = `0x${blockNumber.toString(16)}`;
  const [chainId, block, registryCode] = await Promise.all([
    rpc(url, 'eth_chainId'),
    rpc(url, 'eth_getBlockByNumber', [tag, false]),
    rpc(url, 'eth_getCode', [AGENT_ID_BSC, tag]),
  ]);
  if (BigInt(chainId) !== 56n) throw new Error(`wrong chain ID ${chainId}`);
  if (!block || BigInt(block.number) !== blockNumber || !/^0x[0-9a-f]{64}$/i.test(block.hash ?? '')) {
    throw new Error(`invalid canonical header at ${tag}`);
  }
  if (typeof registryCode !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(registryCode)) {
    throw new Error('official Agent ID registry has no bytecode at the agreed block');
  }
  return { url, blockHash: block.hash.toLowerCase(), registryCodeHash: keccak256(registryCode).toLowerCase() };
}

async function verifyForkState(url, blockNumber) {
  const tag = `0x${blockNumber.toString(16)}`;
  const holderWord = FORK_PROBE_HOLDER.slice(2).toLowerCase().padStart(64, '0');
  const [accountBalance, holderBalance] = await Promise.all([
    rpc(url, 'eth_getBalance', [FORK_PROBE_ACCOUNT, tag]),
    rpc(url, 'eth_call', [{ to: AGENT_ID_BSC, data: `${BALANCE_OF_SELECTOR}${holderWord}` }, tag]),
  ]);
  if (typeof accountBalance !== 'string' || !/^0x[0-9a-f]+$/i.test(accountBalance)) {
    throw new Error('fork account balance probe returned invalid data');
  }
  if (typeof holderBalance !== 'string' || !/^0x[0-9a-f]{64}$/i.test(holderBalance) || BigInt(holderBalance) === 0n) {
    throw new Error('historical Agent ID holder balance probe returned invalid or zero data');
  }
  return { url, holderBalance: BigInt(holderBalance).toString() };
}

async function resolveBscRpc({ env = process.env, endpoints = PUBLIC_BSC_ENDPOINTS, requiredAgreement = 2 } = {}) {
  const candidates = [...new Set([env.BSC_RPC_URL, ...endpoints].filter(Boolean))];
  if (candidates.length < requiredAgreement) throw new Error('At least two independent BSC RPC endpoints are required for verification');
  const inspected = await Promise.all(candidates.map(async (url) => {
    try { return { ok: true, ...(await inspectEndpoint(url)) }; }
    catch (error) { return { ok: false, url, error: error.message }; }
  }));
  const healthy = inspected.filter((entry) => entry.ok);
  if (healthy.length < requiredAgreement) {
    throw new Error(`Only ${healthy.length} BSC endpoint(s) passed chain/head checks; need ${requiredAgreement}. ${inspected.filter((entry) => !entry.ok).map(({ url, error }) => `${url}: ${error}`).join('; ')}`);
  }

  const commonBlock = healthy.reduce((min, entry) => entry.height < min ? entry.height : min, healthy[0].height);
  const checked = await Promise.all(healthy.map(async ({ url }) => {
    try { return { ok: true, ...(await verifyEndpointAt(url, commonBlock)) }; }
    catch (error) { return { ok: false, url, error: error.message }; }
  }));
  const groups = new Map();
  for (const item of checked.filter((entry) => entry.ok)) {
    const key = `${item.blockHash}:${item.registryCodeHash}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const majority = [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  if (majority.length < requiredAgreement) {
    throw new Error(`No BSC endpoint quorum agrees on the canonical block and Agent ID registry code at ${commonBlock}. ${checked.filter((entry) => !entry.ok).map(({ url, error }) => `${url}: ${error}`).join('; ')}`);
  }
  const { blockHash, registryCodeHash } = majority[0];
  const forkStateChecks = await Promise.all(majority.map(async (entry) => {
    try { return { ok: true, ...(await verifyForkState(entry.url, commonBlock)) }; }
    catch (error) { return { ok: false, url: entry.url, error: error.message }; }
  }));
  const forkReady = forkStateChecks.filter((entry) => entry.ok);
  if (forkReady.length === 0) {
    throw new Error(`No quorum-verified BSC endpoint can serve the pinned fork state at ${commonBlock}. ${forkStateChecks.map(({ url, error }) => `${rpcUrlLabel(url)}: ${error}`).join('; ')}`);
  }
  const holderBalances = new Set(forkReady.map((entry) => entry.holderBalance));
  if (holderBalances.size !== 1) {
    throw new Error(`Fork-ready endpoints disagree on historical Agent ID balance at ${commonBlock}`);
  }
  const preferred = forkReady.find((entry) => entry.url === env.BSC_RPC_URL) ?? forkReady[0];
  return {
    rpcUrl: preferred.url,
    checkedAtBlock: Number(commonBlock),
    blockHash,
    registryCodeHash,
    agreeingEndpoints: majority.map((entry) => rpcUrlLabel(entry.url)),
    rejectedEndpoints: [...inspected, ...checked].filter((entry) => !entry.ok).map(({ url, error }) => ({ url: rpcUrlLabel(url), error })),
    forkReadyEndpoints: forkReady.map((entry) => rpcUrlLabel(entry.url)),
    rejectedForkEndpoints: forkStateChecks.filter((entry) => !entry.ok).map(({ url, error }) => ({ url: rpcUrlLabel(url), error })),
    forkProbeHolderBalance: forkReady[0].holderBalance,
    rpcUrlLabel: rpcUrlLabel(preferred.url),
  };
}

module.exports = { INDEPENDENT_BSC_ENDPOINTS, ARCHIVE_BSC_ENDPOINT, PUBLIC_BSC_ENDPOINTS, resolveBscRpc, rpcUrlLabel };
