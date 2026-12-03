'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Interface, keccak256, toQuantity, zeroPadValue } = require('ethers');
const { scanGenesis } = require('../scripts/adoption.cjs');

const DISCOVERY = 'https://discovery.example';
const WITNESS = 'https://witness.example';
const endpoints = [DISCOVERY, WITNESS];
const DEPLOYMENT_BLOCK = 10;
const ACCOUNT = '0x1000000000000000000000000000000000000001';
const OTHER_ACCOUNT = '0x2000000000000000000000000000000000000002';
const AUTHORITY = '0x3000000000000000000000000000000000000003';
const REGISTRY = '0x60b9262456de011f7d15a54cdd8c48baaa8b022f';
const START = Date.parse('2026-11-18T08:00:00Z') / 1000;
const END = Date.parse('2026-12-09T08:00:00Z') / 1000;
const word = (value) => zeroPadValue(toQuantity(value).length % 2 === 0 ? toQuantity(value) : '0x0' + toQuantity(value).slice(2), 32);
const blockHash = (height) => word(height + 100);
const txHash = (index) => word(index + 1000);

const abi = new Interface([
  'event TaskCreated(bytes32 indexed taskId,address indexed owner,bytes32 specification,bytes32 policyId,uint8 profile,uint64 deadline)',
  'event TaskTransition(bytes32 indexed taskId,uint8 indexed state,uint32 revision,bytes32 artifact,address indexed actor,address executor,bytes32 authorizationDigest)',
]);

function fixture() {
  const manifest = {
    chainId: 56, protocolVersion: 2, contractAddress: AUTHORITY,
    deploymentBlock: DEPLOYMENT_BLOCK, deploymentBlockHash: blockHash(DEPLOYMENT_BLOCK),
    deploymentTransaction: txHash(0), runtimeCodeHash: keccak256('0x6001'),
    registryAddress: REGISTRY, registryCodeHash: keccak256('0x6002'),
  };
  const receipts = new Map();
  const logs = [];
  const timestamps = new Map([[10, START - 1], [13, END]]);
  const overrides = { providerRules: new Map(), balances: new Map(), requests: [] };
  function block(number) {
    return { number: toQuantity(number), hash: blockHash(number), timestamp: toQuantity(timestamps.get(number) ?? START + number) };
  }
  function add(index, height, options = {}) {
    const { from = ACCOUNT, to = AUTHORITY, status = 1, phase, duplicate = false } = options;
    const name = phase === undefined ? 'TaskCreated' : 'TaskTransition';
    const args = phase === undefined
      ? [word(index), from, word(index + 10), word(index + 20), 3, END]
      : [word(index), phase, 1, word(index + 10), from, from, word(index + 20)];
    const event = abi.encodeEventLog(abi.getEvent(name), args);
    const log = {
      ...event, address: AUTHORITY, transactionHash: txHash(index), blockHash: blockHash(height),
      blockNumber: toQuantity(height), logIndex: toQuantity(index), removed: false,
    };
    logs.push(log);
    if (duplicate) logs.push({ ...log });
    receipts.set(txHash(index), {
      transactionHash: txHash(index), blockNumber: toQuantity(height), blockHash: blockHash(height),
      to, status: toQuantity(status), from, logs: [log],
    });
  }
  const rpcCall = async (url, method, params = []) => {
    overrides.requests.push({ url, method, params });
    const rule = overrides.providerRules.get(url);
    if (rule) {
      const result = rule(method, params);
      if (result !== undefined) return result;
    }
    if (method === 'eth_chainId') return '0x38';
    if (method === 'eth_getBlockByNumber') return block(params[0] === 'finalized' ? 13 : Number(params[0]));
    if (method === 'eth_getTransactionReceipt') {
      if (params[0] === manifest.deploymentTransaction) {
        return { transactionHash: params[0], blockNumber: toQuantity(10), blockHash: blockHash(10),
          status: '0x1', to: null, contractAddress: AUTHORITY };
      }
      return receipts.get(params[0]);
    }
    if (method === 'eth_getCode') return params[0].toLowerCase() === REGISTRY ? '0x6002' : '0x6001';
    if (method === 'eth_call') {
      if (params[0].to === AUTHORITY) return zeroPadValue(REGISTRY, 32);
      const address = '0x' + params[0].data.slice(-40);
      return word(overrides.balances.get(address) ?? 1);
    }
    if (method === 'eth_getLogs') {
      assert.equal(url, DISCOVERY);
      const { fromBlock, toBlock } = params[0];
      return logs.filter((log) => Number(log.blockNumber) >= Number(fromBlock) && Number(log.blockNumber) <= Number(toBlock));
    }
    throw new Error('Unexpected mock request ' + method);
  };
  return { add, timestamps, overrides, manifest, rpcCall, receipts, scan: (options = {}) =>
    scanGenesis({ manifest, rpcCall, endpoints, chunkSize: 2, ...options }) };
}

test('mainnet proof counts each receipt and holder once with paged discovery', async () => {
  const f = fixture();
  f.add(1, 11, { duplicate: true });
  f.add(2, 12, { phase: 4 });
  f.add(3, 13, { from: OTHER_ACCOUNT });
  const proof = await f.scan();
  assert.equal(proof.fromBlock, 10);
  assert.equal(proof.toBlock, 13);
  assert.equal(proof.confirmedHolderTransactions, 3);
  assert.equal(proof.confirmedUniqueHolderAddresses, 2);
  assert.equal(proof.scannedPages, 2);
  assert.deepEqual(proof.competition.candidateAddresses, [ACCOUNT]);
  assert.equal(proof.competition.status, 'organizer-qualification-unverified');
});

test('cancellation, expiry, indirect calls and non-holder senders cannot inflate adoption', async () => {
  const f = fixture();
  f.add(1, 11, { phase: 8 });
  f.add(2, 11, { phase: 9 });
  f.add(3, 12, { to: OTHER_ACCOUNT });
  f.add(4, 12, { status: 0 });
  f.add(5, 12, { from: OTHER_ACCOUNT });
  f.overrides.balances.set(OTHER_ACCOUNT, 0);
  const proof = await f.scan();
  assert.equal(proof.discoveredWorkflowTransactions, 3);
  assert.equal(proof.confirmedHolderTransactions, 0);
  assert.equal(proof.unresolvedTransactions, 0);
  assert.equal(proof.transactions[2].reason, 'sender-held-no-agent-id');
});

test('an unavailable historical identity read yields unresolved evidence without increasing counts', async () => {
  const f = fixture();
  f.add(1, 11);
  f.overrides.providerRules.set(WITNESS, (method, params) => {
    if (method === 'eth_call' && Number(params[1]) === 11) throw new Error('historical state unavailable');
  });
  const proof = await f.scan();
  assert.equal(proof.confirmedHolderTransactions, 0);
  assert.equal(proof.unresolvedTransactions, 1);
  assert.equal(proof.transactions[0].reason, 'historical-agent-id-could-not-be-corroborated');
});

test('contradictory receipt logs are recorded as unresolved', async () => {
  const f = fixture();
  f.add(1, 11);
  f.overrides.providerRules.set(WITNESS, (method, params) => {
    if (method === 'eth_getTransactionReceipt' && params[0] === txHash(1)) {
      return { ...f.receipts.get(txHash(1)), logs: [] };
    }
  });
  const proof = await f.scan();
  assert.equal(proof.unresolvedTransactions, 1);
  assert.equal(proof.confirmedHolderTransactions, 0);
});

test('wrong chain, premature range, and conflicting finalized anchors fail closed', async () => {
  const f = fixture();
  await assert.rejects(f.scan({ toBlock: 14 }), /Select a finalized range/);
  await assert.rejects(f.scan({ manifest: { ...f.manifest, chainId: 31337 } }), /mainnet manifest/);
  f.overrides.providerRules.set(WITNESS, (method, params) => {
    if (method === 'eth_getBlockByNumber' && Number(params[0]) === 13) {
      return { number: toQuantity(13), hash: blockHash(999), timestamp: toQuantity(END) };
    }
  });
  await assert.rejects(f.scan(), /disagree on finalized scan anchor/);
});
