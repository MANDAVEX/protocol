'use strict';

const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { parseArgs } = require('node:util');
const { Interface, getAddress, keccak256, toQuantity } = require('ethers');
const { BSC_RPC, rpc, equal, validHash } = require('../chain.cjs');

const AGENT_ID = '0x60b9262456de011f7d15a54cdd8c48baaa8b022f';
const WINDOW_START = Date.parse('2026-11-18T08:00:00Z') / 1000;
const WINDOW_END = Date.parse('2026-12-09T08:00:00Z') / 1000;
const MAX_BLOCKS = 100_000;
const WORKFLOW = new Interface([
  'event TaskCreated(bytes32 indexed taskId,address indexed owner,bytes32 specification,bytes32 policyId,uint8 profile,uint64 deadline)',
  'event TaskTransition(bytes32 indexed taskId,uint8 indexed state,uint32 revision,bytes32 artifact,address indexed actor,address executor,bytes32 authorizationDigest)',
  'event TaskReview(bytes32 indexed taskId,address indexed reviewer,uint32 revision,bytes32 artifact,uint8 decision,uint8 approvals)',
  'event ReleaseTicketIssued(bytes32 indexed taskId,bytes32 indexed requestId,address indexed executor,uint32 revision,bytes32 artifact,bytes32 authorizationDigest)',
]);
const TOPICS = WORKFLOW.fragments.map((event) => event.topicHash);
const AUTHORITY = new Interface(['function agentId() view returns(address)']);
const REGISTRY = new Interface(['function balanceOf(address) view returns(uint256)']);
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

function quantity(value) {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value)) {
    throw new Error('Malformed RPC quantity');
  }
  const number = Number(BigInt(value));
  if (!Number.isSafeInteger(number)) throw new Error('RPC quantity outside safe range');
  return number;
}

function hash(value) {
  if (!validHash(value)) throw new Error('Malformed RPC hash');
  return value.toLowerCase();
}

function blockInfo(value) {
  return { number: quantity(value?.number), timestamp: quantity(value?.timestamp), hash: hash(value?.hash) };
}

function shared(values, description) {
  const expected = JSON.stringify(values[0]);
  if (values.some((value) => JSON.stringify(value) !== expected)) {
    throw new Error('RPC providers disagree on ' + description);
  }
  return values[0];
}

function pinManifest(manifest) {
  if (manifest.chainId !== 56 || manifest.protocolVersion !== 2 ||
      !Number.isSafeInteger(manifest.deploymentBlock) || manifest.deploymentBlock < 1 ||
      !equal(manifest.registryAddress, AGENT_ID) || getAddress(manifest.contractAddress) === ZERO_ADDRESS) {
    throw new Error('A deployed Genesis V2 mainnet manifest is required');
  }
  return {
    contractAddress: getAddress(manifest.contractAddress),
    registryAddress: getAddress(manifest.registryAddress),
    deploymentBlock: manifest.deploymentBlock,
    deploymentBlockHash: hash(manifest.deploymentBlockHash),
    deploymentTransaction: hash(manifest.deploymentTransaction),
    runtimeCodeHash: hash(manifest.runtimeCodeHash),
    registryCodeHash: hash(manifest.registryCodeHash),
  };
}

function matchingWorkflowLog(log, address) {
  if (!equal(log?.address, address) || log.removed === true || !TOPICS.includes(log.topics?.[0]?.toLowerCase())) {
    return null;
  }
  if (!Array.isArray(log.topics) || !log.topics.every(validHash)) throw new Error('Malformed workflow log topics');
  const normalized = {
    transactionHash: hash(log.transactionHash), blockHash: hash(log.blockHash),
    blockNumber: quantity(log.blockNumber), logIndex: quantity(log.logIndex),
    topics: log.topics.map(hash), data: log.data.toLowerCase(),
  };
  const parsed = WORKFLOW.parseLog(normalized);
  const taskId = hash(parsed.args.taskId);
  if (parsed.name === 'TaskTransition' && Number(parsed.args.state) >= 8) return null;
  return { ...normalized, event: parsed.name, taskId };
}

async function verifyReceipt({ endpoints, rpcCall, pins, candidate, discoveredLogs }) {
  try {
    const observations = await Promise.all(endpoints.map(async (endpoint) => {
      const receipt = await rpcCall(endpoint, 'eth_getTransactionReceipt', [candidate.transactionHash]);
      if (hash(receipt?.transactionHash) !== candidate.transactionHash ||
          hash(receipt.blockHash) !== candidate.blockHash ||
          quantity(receipt.blockNumber) !== candidate.blockNumber) {
        throw new Error('Receipt disagrees with discovered log location');
      }
      const block = blockInfo(await rpcCall(endpoint, 'eth_getBlockByNumber', [receipt.blockNumber, false]));
      if (block.number !== candidate.blockNumber || block.hash !== candidate.blockHash) {
        throw new Error('Receipt block is not canonical');
      }
      const logs = receipt.logs.map((log) => matchingWorkflowLog(log, pins.contractAddress))
        .filter(Boolean).sort((a, b) => a.logIndex - b.logIndex);
      const canonicalLogs = new Map(logs.map((log) => [log.logIndex, JSON.stringify(log)]));
      if (discoveredLogs.some((log) => canonicalLogs.get(log.logIndex) !== JSON.stringify(log))) {
        throw new Error('Discovered logs do not match receipt');
      }
      return { block, status: quantity(receipt.status), from: getAddress(receipt.from), to: receipt.to && getAddress(receipt.to), logs };
    }));
    const receipt = shared(observations, 'receipt and workflow events');
    const item = {
      transactionHash: candidate.transactionHash, blockNumber: receipt.block.number,
      blockHash: receipt.block.hash, timestamp: new Date(receipt.block.timestamp * 1000).toISOString(),
      sender: receipt.from,
      events: receipt.logs.map(({ logIndex, event, taskId }) => ({ logIndex, event, taskId })),
    };
    if (receipt.status !== 1 || receipt.to !== pins.contractAddress || receipt.from === ZERO_ADDRESS) {
      return { ...item, evidence: 'excluded', reason: 'not-a-successful-direct-workflow-transaction' };
    }

    try {
      const balances = await Promise.all(endpoints.map(async (endpoint) => {
        const at = toQuantity(receipt.block.number);
        const [result, code] = await Promise.all([
          rpcCall(endpoint, 'eth_call', [{ to: pins.registryAddress, data: REGISTRY.encodeFunctionData('balanceOf', [receipt.from]) }, at]),
          rpcCall(endpoint, 'eth_getCode', [pins.registryAddress, at]),
        ]);
        if (keccak256(code) !== pins.registryCodeHash || !validHash(result)) throw new Error('Historical registry pin failed');
        return BigInt(result).toString();
      }));
      const balance = shared(balances, 'historical Agent ID balance');
      if (BigInt(balance) === 0n) return { ...item, evidence: 'excluded', reason: 'sender-held-no-agent-id' };
      return {
        ...item, evidence: 'confirmed-mainnet-holder-interaction', agentIdBalanceAtReceiptBlock: balance,
        competitionCandidate: receipt.block.timestamp >= WINDOW_START && receipt.block.timestamp < WINDOW_END,
      };
    } catch {
      return { ...item, evidence: 'unresolved', reason: 'historical-agent-id-could-not-be-corroborated' };
    }
  } catch {
    return {
      transactionHash: candidate.transactionHash, blockNumber: candidate.blockNumber,
      blockHash: candidate.blockHash, evidence: 'unresolved', reason: 'receipt-or-canonical-block-could-not-be-corroborated',
    };
  }
}

async function scanGenesis({
  manifest, fromBlock, toBlock, chunkSize = 2_000, endpoints = BSC_RPC, rpcCall = rpc,
}) {
  const pins = pinManifest(manifest);
  if (new Set(endpoints.map((value) => new URL(value).hostname)).size < 2) {
    throw new Error('Two distinct RPC hosts are required');
  }
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 5_000) throw new Error('Invalid RPC chunk size');
  const heads = await Promise.all(endpoints.map(async (endpoint) => {
    const [chain, head] = await Promise.all([
      rpcCall(endpoint, 'eth_chainId'), rpcCall(endpoint, 'eth_getBlockByNumber', ['finalized', false]),
    ]);
    if (quantity(chain) !== 56) throw new Error('RPC endpoint is not BNB Smart Chain mainnet');
    return blockInfo(head);
  }));
  const finalityLimit = Math.min(...heads.map((value) => value.number));
  const from = fromBlock ?? pins.deploymentBlock;
  const to = toBlock ?? finalityLimit;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) ||
      from < pins.deploymentBlock || to < from || to > finalityLimit || to - from + 1 > MAX_BLOCKS) {
    throw new Error('Select a finalized range from deployment with at most ' + MAX_BLOCKS + ' blocks');
  }
  const anchorTag = toQuantity(to);
  const anchors = await Promise.all(endpoints.map(async (endpoint) => {
    const [anchor, deployment, runtime, registryCode, registryAddress] = await Promise.all([
      rpcCall(endpoint, 'eth_getBlockByNumber', [anchorTag, false]),
      rpcCall(endpoint, 'eth_getTransactionReceipt', [pins.deploymentTransaction]),
      rpcCall(endpoint, 'eth_getCode', [pins.contractAddress, anchorTag]),
      rpcCall(endpoint, 'eth_getCode', [pins.registryAddress, anchorTag]),
      rpcCall(endpoint, 'eth_call', [{ to: pins.contractAddress, data: AUTHORITY.encodeFunctionData('agentId') }, anchorTag]),
    ]);
    if (quantity(anchor?.number) !== to ||
        !equal(deployment?.transactionHash, pins.deploymentTransaction) || !equal(deployment?.blockHash, pins.deploymentBlockHash) ||
        quantity(deployment.blockNumber) !== pins.deploymentBlock || deployment.to !== null || quantity(deployment.status) !== 1 ||
        !equal(deployment.contractAddress, pins.contractAddress) ||
        keccak256(runtime) !== pins.runtimeCodeHash || keccak256(registryCode) !== pins.registryCodeHash ||
        !equal(AUTHORITY.decodeFunctionResult('agentId', registryAddress)[0], pins.registryAddress)) {
      throw new Error('Genesis deployment, runtime or Agent ID pin failed');
    }
    return blockInfo(anchor);
  }));
  const anchor = shared(anchors, 'finalized scan anchor');

  const discoveryEndpoint = endpoints[0];
  const byHash = new Map();
  let scannedPages = 0;
  for (let start = from; start <= to; start += chunkSize) {
    const end = Math.min(start + chunkSize - 1, to);
    const response = await rpcCall(discoveryEndpoint, 'eth_getLogs', [{
      address: pins.contractAddress, fromBlock: toQuantity(start), toBlock: toQuantity(end), topics: [TOPICS],
    }]);
    if (!Array.isArray(response)) throw new Error('RPC returned no log page');
    for (const item of response) {
      const log = matchingWorkflowLog(item, pins.contractAddress);
      if (!log) continue;
      if (log.blockNumber < start || log.blockNumber > end) throw new Error('Log outside requested scan page');
      const entries = byHash.get(log.transactionHash) ?? [];
      const first = entries[0];
      if (first && (first.blockNumber !== log.blockNumber || first.blockHash !== log.blockHash)) {
        throw new Error('Discovery provider returned conflicting transaction log locations');
      }
      const previous = entries.find((entry) => entry.logIndex === log.logIndex);
      if (previous && JSON.stringify(previous) !== JSON.stringify(log)) throw new Error('Conflicting discovery log data');
      if (!previous) entries.push(log);
      byHash.set(log.transactionHash, entries);
    }
    scannedPages += 1;
  }

  const transactions = [];
  for (const discoveredLogs of byHash.values()) {
    transactions.push(await verifyReceipt({ endpoints, rpcCall, pins, candidate: discoveredLogs[0], discoveredLogs }));
  }
  const endAnchors = await Promise.all(endpoints.map(async (endpoint) =>
    blockInfo(await rpcCall(endpoint, 'eth_getBlockByNumber', [anchorTag, false]))));
  shared([anchor, ...endAnchors], 'finalized scan anchor after receipt verification');

  transactions.sort((a, b) => a.blockNumber - b.blockNumber || a.transactionHash.localeCompare(b.transactionHash));
  const confirmed = transactions.filter(({ evidence }) => evidence === 'confirmed-mainnet-holder-interaction');
  const candidateAddresses = [...new Set(confirmed.filter(({ competitionCandidate }) => competitionCandidate)
    .map(({ sender }) => sender))].sort();
  return {
    schemaVersion: 1,
    chainId: 56,
    contractAddress: pins.contractAddress,
    deploymentTransaction: pins.deploymentTransaction,
    runtimeCodeHash: pins.runtimeCodeHash,
    registryAddress: pins.registryAddress,
    fromBlock: from,
    toBlock: to,
    finalizedBlockHash: anchor.hash,
    finalizedBlockTime: new Date(anchor.timestamp * 1000).toISOString(),
    scannedPages,
    sources: {
      logDiscovery: new URL(discoveryEndpoint).hostname,
      canonicalAndIdentityChecks: endpoints.map((endpoint) => new URL(endpoint).hostname),
    },
    discoveryScope: 'One RPC supplies the candidate logs. Independent RPCs corroborate the finalized anchor and each counted receipt, block and Agent ID balance.',
    discoveredWorkflowTransactions: transactions.length,
    confirmedHolderTransactions: confirmed.length,
    confirmedUniqueHolderAddresses: new Set(confirmed.map(({ sender }) => sender)).size,
    unresolvedTransactions: transactions.filter(({ evidence }) => evidence === 'unresolved').length,
    competition: {
      windowStart: new Date(WINDOW_START * 1000).toISOString(),
      windowEndExclusive: new Date(WINDOW_END * 1000).toISOString(),
      candidateAddresses,
      status: 'organizer-qualification-unverified',
    },
    transactions,
  };
}

async function main() {
  const { values } = parseArgs({
    options: { 'from-block': { type: 'string' }, 'to-block': { type: 'string' } },
  });
  const readBlock = (value) => {
    if (value === undefined) return undefined;
    if (!/^[1-9][0-9]*$/.test(value)) throw new Error('Block arguments must be positive decimal integers');
    return Number(value);
  };
  const manifest = JSON.parse(await readFile(join(__dirname, '..', 'deployments', 'manifest.json'), 'utf8'));
  const report = await scanGenesis({ manifest, fromBlock: readBlock(values['from-block']), toBlock: readBlock(values['to-block']) });
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { scanGenesis };
