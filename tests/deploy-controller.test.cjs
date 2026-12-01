const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { JsonRpcProvider, keccak256 } = require('ethers');
const { assertCandidate, expectedRuntime, parseBnbCeiling, gasLimitWithHeadroom, deployLocal, prepare } = require('../scripts/deploy-controller.cjs');
const candidate = require('../releases/mandavex-guard-rc2/release.json');

const port = 18549;
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [path.resolve('node_modules/hardhat/dist/src/cli.js'), 'node', '--hostname', '127.0.0.1', '--port', String(port)], { stdio: 'ignore', windowsHide: true });
const provider = new JsonRpcProvider(url, 31337, { staticNetwork: true });

before(async () => {
  for (let i = 0; i < 100; i++) {
    try { await provider.send('eth_chainId', []); return; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  throw new Error('Local Hardhat node unavailable');
});
after(async () => { provider.destroy(); server.kill(); });

test('deployment controller matches source, bytecode and init code to the current RC2 manifest', () => {
  const result = assertCandidate();
  assert.equal(result.sourceHash, candidate.sourceSha256);
  assert.equal(result.bytecodeHash, candidate.creationBytecodeSha256);
  assert.equal(result.initCodeHash, candidate.deploymentInitCodeSha256);
});

test('local deployment executes only on chain 31337 and verifies receipt, runtime and registry', async () => {
  const result = await deployLocal(url);
  assert.equal(result.status, 'VERIFIED · LOCAL ONLY');
  assert.equal(result.chainId, 31337);
  assert.equal(result.runtimeBytes > 0, true);
  assert.match(result.transactionHash, /^0x[0-9a-f]{64}$/i);
  assert.equal(result.runtimeCodeHash.length, 66);
  assert.notEqual(expectedRuntime(result.registry, 31337), '0x');
  assert.notEqual(keccak256(expectedRuntime('0x0000000000000000000000000000000000000001', 31337)), result.runtimeCodeHash);
});

test('controller fails closed when asked for local deployment on the wrong chain', async () => {
  await assert.rejects(() => deployLocal('http://127.0.0.1:1'), /Local deployment mode requires chain ID 31337|connect/i);
});

test('production preparation refuses a missing BNB spending ceiling before RPC access', async () => {
  await assert.rejects(() => prepare({}), /BNB-denominated maximum/);
});

test('deployment spending ceiling parses exact wei amounts without floating-point rounding', () => {
  assert.equal(parseBnbCeiling('0.000000000000000001'), 1n);
  assert.equal(parseBnbCeiling('0.00008571495'), 85714950000000n);
  for (const value of ['0', '-1', '1e-3', '0.0000000000000000001']) {
    assert.throws(() => parseBnbCeiling(value), /BNB-denominated maximum|greater than zero/);
  }
});

test('deployment gas headroom rounds upward to a whole gas unit', () => {
  assert.equal(gasLimitWithHeadroom(1428582n), 1714299n);
});
