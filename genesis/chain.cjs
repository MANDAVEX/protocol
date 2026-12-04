const { Interface, getAddress, keccak256, toQuantity } = require('ethers');

const BSC_RPC = ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed-public.bnbchain.org'];
const registry = new Interface(['function balanceOf(address) view returns(uint256)']);
const gateAbi = new Interface([
  'function releaseState(bytes32) view returns (address owner,address contributor,bytes32 artifact,uint32 revision,uint8 profile,uint8 state)',
  'function agentId() view returns (address)',
]);
const validHash = (value) => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

async function rpc(endpoint, method, params = []) {
  const label = new URL(endpoint).hostname + ' ' + method;
  let response;
  try {
    response = await fetch(endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12000),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  } catch {
    throw new Error('Chain provider unavailable (' + label + ')');
  }
  if (!response.ok) throw new Error('Chain provider unavailable (' + label + ' HTTP ' + response.status + ')');
  const body = await response.json();
  if (body.id !== 1 || body.error || !Object.hasOwn(body, 'result')) {
    const code = Number.isInteger(body.error?.code) ? ' RPC ' + body.error.code : '';
    throw new Error('Chain provider could not complete ' + method + ' (' + label + code + ')');
  }
  return body.result;
}
function agreement(values, label) {
  if (values.length < 2 || values.some((value) => JSON.stringify(value) !== JSON.stringify(values[0]))) {
    throw new Error('Chain providers disagreed on ' + label);
  }
  return values[0];
}
async function finalizedSnapshot(endpoints, expectedChain, calls) {
  if (new Set(endpoints).size < 2) throw new Error('Two independent chain providers are required');
  const heads = await Promise.all(endpoints.map(async (url) => {
    const [chain, finalized] = await Promise.all([rpc(url, 'eth_chainId'), rpc(url, 'eth_getBlockByNumber', ['finalized', false])]);
    if (Number(chain) !== expectedChain || !finalized || !validHash(finalized.hash)) throw new Error('Finalized chain unavailable');
    return Number(BigInt(finalized.number));
  }));
  const height = Math.min(...heads);
  const tag = toQuantity(height);
  const observations = await Promise.all(endpoints.map(async (url) => {
    const before = await rpc(url, 'eth_getBlockByNumber', [tag, false]);
    if (!before || before.number !== tag || !validHash(before.hash)) throw new Error('Finalized block unavailable');
    const blockTimestamp = Number(BigInt(before.timestamp));
    const currentTime = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(blockTimestamp) || blockTimestamp < currentTime - 120 || blockTimestamp > currentTime + 10) {
      throw new Error('Finalized data is outside the freshness window');
    }
    const value = await calls(url, tag);
    const after = await rpc(url, 'eth_getBlockByNumber', [tag, false]);
    if (after?.hash !== before.hash) throw new Error('Chain observation changed while reading');
    return { blockNumber: height, blockHash: before.hash, blockTimestamp, value };
  }));
  return agreement(observations, 'canonical finalized state');
}
async function checkIdentity(manifest, address, endpoints = BSC_RPC) {
  const holder = getAddress(address);
  const observed = await finalizedSnapshot(endpoints, manifest.chainId, async (endpoint, tag) => {
    const [code, result] = await Promise.all([
      rpc(endpoint, 'eth_getCode', [manifest.registryAddress, tag]),
      rpc(endpoint, 'eth_call', [{ to: manifest.registryAddress, data: registry.encodeFunctionData('balanceOf', [holder]) }, tag]),
    ]);
    if (keccak256(code) !== manifest.registryCodeHash || !validHash(result)) throw new Error('Registry verification failed');
    return BigInt(result).toString();
  });
  return { address: holder, registry: manifest.registryAddress, chainId: manifest.chainId, balance: observed.value,
    blockNumber: observed.blockNumber, blockHash: observed.blockHash, agentId: BigInt(observed.value) > 0n };
}
function releaseTarget(manifest, taskId, principal) {
  const owner = getAddress(principal);
  if (!validHash(taskId) || !validHash(manifest.runtimeCodeHash) ||
      !['VERIFIED', 'DEPLOYED_PENDING_EXACT_SOURCE'].includes(manifest.status) ||
      manifest.chainId !== 56 || !manifest.contractAddress) throw new Error('Invalid Genesis deployment or task');
  return { owner, taskId: taskId.toLowerCase(), contract: getAddress(manifest.contractAddress) };
}

async function acceptedTaskAt(manifest, endpoint, tag, { owner, taskId, contract }) {
  const [code, state, agentId, registryCode] = await Promise.all([
    rpc(endpoint, 'eth_getCode', [contract, tag]),
    rpc(endpoint, 'eth_call', [{ to: contract, data: gateAbi.encodeFunctionData('releaseState', [taskId]) }, tag]),
    rpc(endpoint, 'eth_call', [{ to: contract, data: gateAbi.encodeFunctionData('agentId') }, tag]),
    rpc(endpoint, 'eth_getCode', [manifest.registryAddress, tag]),
  ]);
  if (keccak256(code) !== manifest.runtimeCodeHash || keccak256(registryCode) !== manifest.registryCodeHash ||
      !equal(gateAbi.decodeFunctionResult('agentId', agentId)[0], manifest.registryAddress)) throw new Error('Authority or registry pin failed');
  const result = gateAbi.decodeFunctionResult('releaseState', state);
  if (result.owner !== owner || Number(result.state) !== 6 || Number(result.profile) !== 3) throw new Error('Task has no accepted hybrid release');
  const balances = await Promise.all([owner, result.contributor].map((address) =>
    rpc(endpoint, 'eth_call', [{ to: manifest.registryAddress, data: registry.encodeFunctionData('balanceOf', [address]) }, tag])));
  if (balances.some((balance) => !validHash(balance) || BigInt(balance) === 0n)) throw new Error('Agent ID required at observation block');
  return { taskId, chainId: 56, contract, owner, contributor: result.contributor, artifact: result.artifact,
    revision: Number(result.revision), profile: 3, state: 6,
    agentIdBalances: balances.map((balance) => BigInt(balance).toString()), identityVerified: true };
}

function releaseObserver(manifest, endpoints = BSC_RPC) {
  return async ({ taskId, principal }) => {
    if (manifest.status !== 'VERIFIED' || manifest.explorerMatch !== 'EXACT') throw new Error('Unverified production Authority');
    const target = releaseTarget(manifest, taskId, principal);
    const { value, ...block } = await finalizedSnapshot(endpoints, 56, (url, tag) => acceptedTaskAt(manifest, url, tag, target));
    return { ...value, ...block };
  };
}

async function observeHistoricalRelease(manifest, passport, endpoints = BSC_RPC) {
  const target = releaseTarget(manifest, passport?.message?.taskId, passport?.message?.principal);
  const { blockNumber, blockHash } = passport?.finalized ?? {};
  if (passport?.domain?.chainId !== 56 || !equal(passport.domain.verifyingContract, target.contract) ||
      !Number.isSafeInteger(manifest.deploymentBlock) || !Number.isSafeInteger(blockNumber) ||
      blockNumber < manifest.deploymentBlock || !validHash(blockHash) || new Set(endpoints.map((url) => new URL(url).hostname)).size < 2) {
    throw new Error('Passport requires an exact historical block and two distinct provider hosts');
  }
  const tag = toQuantity(blockNumber);
  const evidence = await Promise.all(endpoints.map(async (endpoint) => {
    const [chain, finalized, block] = await Promise.all([
      rpc(endpoint, 'eth_chainId'), rpc(endpoint, 'eth_getBlockByNumber', ['finalized', false]),
      rpc(endpoint, 'eth_getBlockByNumber', [tag, false]),
    ]);
    if (Number(chain) !== 56 || !finalized || Number(finalized.number) < blockNumber ||
        Number(block?.number) !== blockNumber || !equal(block?.hash, blockHash)) throw new Error('Historical block is absent or not canonical and finalized');
    const state = await acceptedTaskAt(manifest, endpoint, tag, target);
    const recheck = await rpc(endpoint, 'eth_getBlockByNumber', [tag, false]);
    if (!equal(recheck?.hash, blockHash)) throw new Error('Historical observation changed while reading');
    return { ...state, blockNumber, blockHash: block.hash.toLowerCase(), blockTimestamp: Number(BigInt(block.timestamp)) };
  }));
  return agreement(evidence, 'accepted task and Agent IDs at the original release block');
}
async function verifyActivation(manifest, release, endpoints = BSC_RPC) {
  if (manifest.status !== 'VERIFIED' || manifest.chainId !== 56 || manifest.protocolVersion !== 2 ||
      manifest.creationHash !== release.creationHash || !validHash(manifest.runtimeCodeHash) ||
      manifest.explorerMatch !== 'EXACT' || !validHash(manifest.deploymentTransaction)) throw new Error('Production manifest is not verified');
  await finalizedSnapshot(endpoints, 56, async (endpoint, tag) => {
    const [runtime, registry, receipt] = await Promise.all([
      rpc(endpoint, 'eth_getCode', [manifest.contractAddress, tag]),
      rpc(endpoint, 'eth_getCode', [manifest.registryAddress, tag]),
      rpc(endpoint, 'eth_getTransactionReceipt', [manifest.deploymentTransaction]),
    ]);
    if (keccak256(runtime) !== manifest.runtimeCodeHash || keccak256(registry) !== manifest.registryCodeHash ||
        receipt?.status !== '0x1' || !equal(receipt.contractAddress, manifest.contractAddress) ||
        Number(receipt.blockNumber) !== manifest.deploymentBlock || Number(tag) < manifest.deploymentBlock ||
        !equal(receipt.blockHash, manifest.deploymentBlockHash)) throw new Error('Production activation verification failed');
    return { runtimeCodeHash: keccak256(runtime), block: receipt.blockHash };
  });
}

module.exports = { verifyActivation, BSC_RPC, rpc, agreement, finalizedSnapshot, validHash, equal, checkIdentity, releaseObserver, observeHistoricalRelease };
