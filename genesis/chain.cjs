const { AbiCoder, Interface, getAddress, keccak256, toQuantity } = require('ethers');

const BSC_RPC = ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed-public.bnbchain.org'];
const registry = new Interface(['function balanceOf(address) view returns(uint256)']);
const gateAbi = new Interface([
  'function releaseState(bytes32) view returns (address owner,address contributor,bytes32 artifact,uint32 revision,uint8 profile,uint8 state)',
  'function agentId() view returns (address)',
]);
const validHash = (value) => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

async function rpc(endpoint, method, params = []) {
  const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  if (!response.ok) throw new Error('Chain provider unavailable');
  const body = await response.json();
  if (body.id !== 1 || body.error || !Object.hasOwn(body, 'result')) throw new Error('Chain provider could not complete ' + method);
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
function releaseObserver(manifest, endpoints = BSC_RPC) {
  return async ({ taskId, principal }) => {
    const owner = getAddress(principal);
    if (!validHash(taskId) || !validHash(manifest.runtimeCodeHash) || manifest.status !== 'VERIFIED' ||
        manifest.chainId !== 56 || !manifest.contractAddress) throw new Error('Unverified production Authority');
    const observed = await finalizedSnapshot(endpoints, manifest.chainId, async (url, tag) => {
      const [code, state, agentId, registryCode] = await Promise.all([
        rpc(url, 'eth_getCode', [manifest.contractAddress, tag]),
        rpc(url, 'eth_call', [{ to: manifest.contractAddress, data: gateAbi.encodeFunctionData('releaseState', [taskId]) }, tag]),
        rpc(url, 'eth_call', [{ to: manifest.contractAddress, data: gateAbi.encodeFunctionData('agentId') }, tag]),
        rpc(url, 'eth_getCode', [manifest.registryAddress, tag]),
      ]);
      if (keccak256(code) !== manifest.runtimeCodeHash || keccak256(registryCode) !== manifest.registryCodeHash ||
          !equal(gateAbi.decodeFunctionResult('agentId', agentId)[0], manifest.registryAddress)) throw new Error('Authority or registry pin failed');
      const result = gateAbi.decodeFunctionResult('releaseState', state);
      if (result.owner !== owner || Number(result.state) !== 6 || Number(result.profile) !== 3) throw new Error('Task has no accepted hybrid release');
      const balances = await Promise.all([owner, result.contributor].map((address) =>
        rpc(url, 'eth_call', [{ to: manifest.registryAddress, data: registry.encodeFunctionData('balanceOf', [address]) }, tag])));
      if (balances.some((balance) => !validHash(balance) || BigInt(balance) === 0n)) throw new Error('Current Agent ID required');
      return { owner, contributor: result.contributor, artifact: result.artifact, revision: Number(result.revision), profile: 3, state: 6,
        agentIdBalances: balances.map((balance) => BigInt(balance).toString()) };
    });
    return { taskId: taskId.toLowerCase(), chainId: 56, contract: getAddress(manifest.contractAddress), ...observed.value,
      blockNumber: observed.blockNumber, blockHash: observed.blockHash, blockTimestamp: observed.blockTimestamp, identityVerified: true };
  };
}
module.exports = { BSC_RPC, rpc, agreement, finalizedSnapshot, validHash, equal, checkIdentity, releaseObserver };