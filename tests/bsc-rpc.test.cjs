const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveBscRpc } = require('../scripts/bsc-rpc.cjs');

const header = (height, hashChar = 'a') => ({ number: `0x${height.toString(16)}`, hash: `0x${hashChar.repeat(64)}` });

function installRpcMock(config) {
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    const endpoint = new URL(url).hostname;
    const { method, params } = JSON.parse(options.body);
    const current = config[endpoint];
    if (!current) throw new Error('unexpected endpoint');
    let result;
    if (method === 'eth_chainId') result = current.chainId ?? '0x38';
    else if (method === 'eth_getBlockByNumber' && params[0] === 'latest') result = header(current.head ?? 100, current.latestHash ?? 'b');
    else if (method === 'eth_getBlockByNumber') result = header(Number(BigInt(params[0])), current.blockHash ?? 'a');
    else if (method === 'eth_getCode') result = current.registryCode ?? '0x6001';
    else if (method === 'eth_getBalance') {
      if (current.forkStateError) throw new Error(current.forkStateError);
      result = current.accountBalance ?? '0x0';
    }
    else if (method === 'eth_call') {
      if (current.forkStateError) throw new Error(current.forkStateError);
      result = current.holderBalance ?? `0x${'0'.repeat(63)}1`;
    }
    else throw new Error(`unexpected method ${method}`);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return () => { global.fetch = originalFetch; };
}

test('BSC RPC fallback selects a majority agreeing on chain, canonical block and registry code', async () => {
  const restore = installRpcMock({
    'one.test': { head: 100 },
    'two.test': { head: 102 },
    'three.test': { head: 101 },
  });
  try {
    const result = await resolveBscRpc({ endpoints: ['https://one.test', 'https://two.test', 'https://three.test'], env: {}, requiredAgreement: 2 });
    assert.equal(result.checkedAtBlock, 100);
    assert.equal(result.blockHash, `0x${'a'.repeat(64)}`);
    assert.equal(result.registryCodeHash, '0x309c67890bde4c575dc23d2cc3b5c3a3d599e312e980e9b61b5bc8f3cd87c8bb');
    assert.equal(result.agreeingEndpoints.length, 3);
    assert.equal(result.forkReadyEndpoints.length, 3);
    assert.equal(result.forkProbeHolderBalance, '1');
  } finally { restore(); }
});

test('BSC RPC fallback selects only an endpoint with verified historical fork state', async () => {
  const restore = installRpcMock({
    'head-only.test': { forkStateError: 'missing trie node' },
    'archive.test': {},
  });
  try {
    const result = await resolveBscRpc({ endpoints: ['https://head-only.test', 'https://archive.test'], env: {}, requiredAgreement: 2 });
    assert.equal(result.rpcUrl, 'https://archive.test');
    assert.deepEqual(result.forkReadyEndpoints, ['https://archive.test']);
    assert.equal(result.rejectedForkEndpoints[0].url, 'https://head-only.test');
  } finally { restore(); }
});

test('BSC RPC fallback fails closed if the quorum has no historical fork state', async () => {
  const restore = installRpcMock({
    'one.test': { forkStateError: 'historical state unavailable' },
    'two.test': { forkStateError: 'historical state unavailable' },
  });
  try {
    await assert.rejects(
      resolveBscRpc({ endpoints: ['https://one.test', 'https://two.test'], env: {}, requiredAgreement: 2 }),
      /No quorum-verified BSC endpoint can serve the pinned fork state/,
    );
  } finally { restore(); }
});

test('BSC RPC fallback rejects wrong-chain endpoints and can use the two valid endpoints', async () => {
  const restore = installRpcMock({ 'one.test': {}, 'two.test': {}, 'wrong.test': { chainId: '0x1' } });
  try {
    const result = await resolveBscRpc({ endpoints: ['https://one.test', 'https://two.test', 'https://wrong.test'], env: {}, requiredAgreement: 2 });
    assert.deepEqual(result.agreeingEndpoints, ['https://one.test', 'https://two.test']);
    assert.ok(result.rejectedEndpoints.some((entry) => entry.url === 'https://wrong.test'));
  } finally { restore(); }
});

test('BSC RPC fallback fails closed when endpoints disagree on the block or registry', async () => {
  const restore = installRpcMock({
    'one.test': {},
    'two.test': { blockHash: 'c'.repeat(64) },
    'three.test': { registryCode: '0x6002' },
  });
  try {
    await assert.rejects(
      resolveBscRpc({ endpoints: ['https://one.test', 'https://two.test', 'https://three.test'], env: {}, requiredAgreement: 2 }),
      /No BSC endpoint quorum agrees/,
    );
  } finally { restore(); }
});
