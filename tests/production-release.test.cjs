const assert = require('node:assert/strict');
const { test } = require('node:test');
const { getAddress, getCreateAddress } = require('ethers');
const { candidateBuild } = require('../scripts/guard-candidate.cjs');
const { assertCreation, checkedBudget } = require('../scripts/deploy-controller.cjs');
const { isVerifiedDeployment, productionConfig } = require('../scripts/verified-deployment.cjs');

test('only the reviewed RC2 deployment manifest unlocks site configuration', () => {
  const build = candidateBuild();
  const commit = '1'.repeat(40);
  const guard = '0x' + '12'.repeat(20);
  const manifest = {
    status: 'DEPLOYED', productionTransactionsEnabled: true,
    guardSourceCommit: commit, guardSourceHash: build.sourceSha256,
    deploymentTransaction: '0x' + '11'.repeat(32), deploymentBlock: 1, deploymentBlockHash: '0x' + '22'.repeat(32),
    network: { chainId: 56, agentIdRegistry: build.registry, agentIdRegistryCodeHash: build.registryCodeHash, mandavexGuard: guard },
    runtimeCodeHash: build.runtimeCodeHash,
    securityReview: { status: 'VERIFIED', sourceCommit: commit, sourceSha256: build.sourceSha256, reviewer: 'Test fixture', reportReference: 'fixture', materialFindingsResolved: true },
    bscScanVerification: { status: 'VERIFIED', address: guard, sourceSha256: build.sourceSha256, runtimeCodeHash: build.runtimeCodeHash },
  };
  assert.equal(isVerifiedDeployment(manifest), true);
  assert.equal(productionConfig(manifest).guardAddress, guard);
  assert.equal(productionConfig(manifest).proofDeployments[0].guardAddress, guard);
  const retired = { ...manifest, productionTransactionsEnabled: false };
  assert.equal(productionConfig(retired).proofDeployments[0].sourceCommit, commit);
  assert.equal(productionConfig({ historicalDeployments: [retired, retired] }).proofDeployments.length, 1);
  assert.equal(productionConfig({ historicalDeployments: [{ ...retired, securityReview: null }] }).proofDeployments.length, 0);
  for (const bad of [
    { ...manifest, status: 'VERIFIED' },
    { ...manifest, guardSourceHash: '72455f719e52e49f9343e61ff3056ed1795a4417fea910004c8a710bd609c106' },
    { ...manifest, productionTransactionsEnabled: false },
    { ...manifest, securityReview: { ...manifest.securityReview, materialFindingsResolved: false } },
    { ...manifest, securityReview: { ...manifest.securityReview, sourceCommit: '2'.repeat(40) } },
    { ...manifest, bscScanVerification: { ...manifest.bscScanVerification, address: '0x' + '34'.repeat(20) } },
    { ...manifest, network: { ...manifest.network, agentIdRegistryCodeHash: '0x' + '00'.repeat(32) } },
  ]) {
    assert.equal(productionConfig(bad).enabled, false);
    assert.equal(productionConfig(bad).guardAddress, null);
  }
});

test('deployment budget uses exact arithmetic and refuses more than ten dollars at the supplied quote', () => {
  assert.doesNotThrow(() => checkedBudget('0.02', '500'));
  assert.throws(() => checkedBudget('0.020000000000000001', '500'), /exceeds \$10/);
  assert.throws(() => checkedBudget('0.02', '0'), /must be greater than zero/);
});

test('receipt verification binds the zero-value creation to the preview account, nonce, input and fee', () => {
  const build = candidateBuild();
  const from = getAddress('0x' + '12'.repeat(20));
  const address = getCreateAddress({ from, nonce: 7 });
  const tx = { chainId: 56n, to: null, from, nonce: 7, type: 0, value: 0n,
    data: build.initCode, gasLimit: 2000000n, gasPrice: 50000000n };
  const receipt = { status: 1, contractAddress: address, gasUsed: 1400000n, gasPrice: 50000000n };
  const preview = { expectedContractAddress: address, maxCostWei: '100000000000000', walletRequest: { from, nonce: '0x7', gas: '0x1e8480', gasPrice: '0x2faf080' } };
  assert.doesNotThrow(() => assertCreation(tx, receipt, build, preview));
  for (const mismatch of [{ data: '0x' }, { value: 1n }, { nonce: 8 }, { gasPrice: tx.gasPrice + 1n }]) {
    assert.throws(() => assertCreation({ ...tx, ...mismatch }, receipt, build, preview), /does not match|differs/);
  }
});

test('wallet preflight makes only reads and rejects account, chain, nonce or expired preview mismatches', async () => {
  const { checkWallet } = await import('../scripts/deployment-wallet.mjs');
  const from = '0x' + '12'.repeat(20);
  const intent = { expiresAtUtc: new Date(Date.now() + 60000).toISOString(),
    walletRequest: { from, chainId: '0x38', nonce: '0x7' } };
  const replies = { eth_chainId: '0x38', eth_accounts: [from], eth_getTransactionCount: '0x7' };
  const wallet = (results) => ({ request: async ({ method }) => {
    assert.ok(Object.hasOwn(results, method), `unexpected wallet method ${method}`);
    return results[method];
  } });
  await checkWallet(wallet(replies), intent);
  await assert.rejects(checkWallet(wallet({ ...replies, eth_chainId: '0x1' }), intent), /BNB Smart Chain/);
  await assert.rejects(checkWallet(wallet({ ...replies, eth_accounts: [] }), intent), /designated/);
  await assert.rejects(checkWallet(wallet({ ...replies, eth_getTransactionCount: '0x8' }), intent), /nonce changed/);
  await assert.rejects(checkWallet(wallet({}), { ...intent, expiresAtUtc: '1970-01-01T00:00:00Z' }), /Quote expired/);
});
