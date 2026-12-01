const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Wallet } = require('ethers');

const script = path.resolve('scripts/mandate-cli.cjs');
const identity = '0x0000000000000000000000000000000000000001';
function run(action, extra = []) {
  const expiry = String(Math.floor(Date.now() / 1000) + 3600);
  return spawnSync(process.execPath, [script, 'prepare', '--issuer', identity, '--executor', '0x0000000000000000000000000000000000000002', '--guard', '0x0000000000000000000000000000000000000003', '--chain', '31337', '--nonce', '12', '--expiry', expiry, '--action', action, ...extra], { encoding: 'utf8' });
}

test('mandate CLI prepares submission typed data and unsigned calldata without signing or sending', () => {
  const result = run('submit-task', ['--task-id', `0x${'11'.repeat(32)}`, '--artifact-hash', `0x${'22'.repeat(32)}`]);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 'PREPARATION ONLY · NOT SIGNED · NOT SENT');
  assert.equal(output.action, 'submit-task');
  assert.equal(output.typedData.message.action.length, 66);
  assert.equal(output.typedData.message.expiry.length > 0, true);
  assert.ok(output.unsignedExecuteCalldataTemplate.startsWith('0x'));
  assert.ok(output.unsignedRevokeCalldataTemplate.startsWith('0x'));
  assert.ok(output.payload.startsWith('0x'));
  const request = JSON.parse(output.agenticWalletSignRequestJson);
  assert.equal(request.method, 'eth_signTypedData_v4');
  assert.equal(request.params[0], identity);
  assert.deepEqual(JSON.parse(request.params[1]), output.typedData);
});

test('mandate CLI preserves uint64 times and uint256 nonces in nested Agentic Wallet JSON', () => {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const expiry = (now + 86_000n).toString();
  const nonce = ((1n << 200n) + 123456789012345678901234567890n).toString();
  const result = spawnSync(process.execPath, [script, 'prepare', '--issuer', identity, '--executor', identity, '--guard', '0x0000000000000000000000000000000000000003', '--chain', '31337', '--nonce', nonce, '--expiry', expiry], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  const request = JSON.parse(output.agenticWalletSignRequestJson);
  const typedData = JSON.parse(request.params[1]);

  assert.equal(typedData.message.validAfter, output.typedData.message.validAfter);
  assert.equal(typedData.message.expiry, expiry);
  assert.equal(typedData.message.nonce, nonce);
  assert.equal(BigInt(typedData.message.nonce), BigInt(nonce));
  assert.deepEqual(typedData, output.typedData);
});

test('mandate CLI rejects task preparation without non-zero bytes32 identifiers', () => {
  const result = run('review-task');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /non-zero bytes32/);
});

test('mandate CLI produces a distinct owner-acceptance action only for owner execution', () => {
  const owner = '0x0000000000000000000000000000000000000001';
  const result = spawnSync(process.execPath, [script, 'prepare', '--issuer', owner, '--executor', owner,
    '--guard', '0x0000000000000000000000000000000000000003', '--chain', '31337', '--nonce', '14',
    '--expiry', String(Math.floor(Date.now() / 1000) + 3600), '--action', 'owner-accept-task',
    '--task-id', `0x${'11'.repeat(32)}`, '--artifact-hash', `0x${'22'.repeat(32)}`], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).action, 'owner-accept-task');
  const wrongExecutor = run('owner-accept-task', ['--task-id', `0x${'11'.repeat(32)}`, '--artifact-hash', `0x${'22'.repeat(32)}`]);
  assert.notEqual(wrongExecutor.status, 0);
  assert.match(wrongExecutor.stderr, /owner to be both issuer and executor/);
});

test('mandate CLI turns an official split-recovery signature into a verified, unsigned task package', async () => {
  const signer = new Wallet(`0x${'00'.repeat(31)}01`);
  const preparation = spawnSync(process.execPath, [script, 'prepare', '--issuer', signer.address, '--executor', '0x0000000000000000000000000000000000000002',
    '--guard', '0x0000000000000000000000000000000000000003', '--chain', '31337', '--nonce', '19',
    '--expiry', String(Math.floor(Date.now() / 1000) + 3600), '--action', 'review-task',
    '--task-id', `0x${'31'.repeat(32)}`, '--artifact-hash', `0x${'42'.repeat(32)}`], { encoding: 'utf8' });
  assert.equal(preparation.status, 0, preparation.stderr);
  const prepared = JSON.parse(preparation.stdout);
  const signature = await signer.signTypedData(prepared.typedData.domain, prepared.typedData.types, prepared.typedData.message);
  const recovery = (parseInt(signature.slice(-2), 16) - 27).toString(16).padStart(2, '0');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mandavex-baw-'));
  try {
    const preparedPath = path.join(directory, 'prepared.json');
    fs.writeFileSync(preparedPath, JSON.stringify(prepared));
    const finalized = spawnSync(process.execPath, [script, 'finalize-baw', '--prepared', preparedPath,
      '--signature', signature.slice(2, -2), '--signature-recovery', recovery], { encoding: 'utf8' });
    assert.equal(finalized.status, 0, finalized.stderr);
    const output = JSON.parse(finalized.stdout);
    assert.equal(output.status, 'EIP-712 SIGNATURE VERIFIED · NOT SENT');
    assert.equal(output.taskPackage.action, 'independent-review');
    assert.equal(output.taskPackage.signature.toLowerCase(), signature.toLowerCase());
    const wrongRecovery = recovery === '00' ? '01' : '00';
    const rejected = spawnSync(process.execPath, [script, 'finalize-baw', '--prepared', preparedPath,
      '--signature', signature.slice(2, -2), '--signature-recovery', wrongRecovery], { encoding: 'utf8' });
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /does not recover to the prepared mandate issuer/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('mandate CLI blocks mainnet signing data until a Guard is recorded in the reviewed manifest', () => {
  const expiry = String(Math.floor(Date.now() / 1000) + 3600);
  const result = spawnSync(process.execPath, [script, 'prepare', '--issuer', identity, '--executor', identity, '--guard', '0x0000000000000000000000000000000000000003', '--chain', '56', '--nonce', '13', '--expiry', expiry], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /blocked until the requested Guard matches a deployed, reviewed manifest/);
});
