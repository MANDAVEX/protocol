const assert = require('node:assert/strict');
const { test } = require('node:test');
const { getAddress, getCreateAddress, id, Interface, keccak256, toQuantity } = require('ethers');
const { candidateBuild } = require('../scripts/guard-candidate.cjs');
const { assertCreation, assertApprovedPreview, corroborateCreation, checkedBudget, verify } = require('../scripts/deploy-controller.cjs');
const { INDEPENDENT_BSC_ENDPOINTS, ARCHIVE_BSC_ENDPOINT } = require('../scripts/bsc-rpc.cjs');
const { isVerifiedDeployment, prepareActivation, productionConfig } = require('../scripts/verified-deployment.cjs');
const { reviewedDeploymentFixture } = require('./fixtures/reviewed-deployment.cjs');

test('only the reviewed RC2 deployment manifest unlocks site configuration', () => {
  const build = candidateBuild();
  const commit = '1'.repeat(40);
  const guard = '0x' + '12'.repeat(20);
  const manifest = reviewedDeploymentFixture({ build, guard, sourceCommit: commit, blockNumber: 1, blockHash: id('block'), transactionHash: id('transaction') });
  const evidence = manifest.deploymentVerification;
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
    { ...manifest, bscScanVerification: { ...manifest.bscScanVerification, url: 'https://other.example/#code' } },
    { ...manifest, network: { ...manifest.network, agentIdRegistryCodeHash: '0x' + '00'.repeat(32) } },
    { ...manifest, deploymentVerification: null },
    { ...manifest, deploymentVerification: { ...evidence, previewMatched: false } },
    { ...manifest, deploymentVerification: { ...evidence, transactionHash: id('other transaction') } },
    { ...manifest, deploymentVerification: { ...evidence, rpcObservations: [evidence.rpcObservations[0], evidence.rpcObservations[0]] } },
    { ...manifest, deploymentVerification: { ...evidence, rpcObservations: [evidence.rpcObservations[0], { ...evidence.rpcObservations[1], finalizedAtHeight: 0 }] } },
  ]) {
    assert.equal(productionConfig(bad).enabled, false);
    assert.equal(productionConfig(bad).guardAddress, null);
  }
});

test('limited RC2 release records founder authority separately and keeps the evidence gates', () => {
  const build = candidateBuild();
  const base = { status: 'PRE_DEPLOYMENT', network: { chainId: 56 } };
  const sourceCommit = 'ab9011e9aaa5ac754a8af3596a33a0707c31c037';
  const release = reviewedDeploymentFixture({ build, guard: '0x' + '12'.repeat(20), sourceCommit,
    blockNumber: 42, blockHash: id('limited block'), transactionHash: id('limited transaction') });
  const review = { status: 'FOUNDER_AUTHORIZED_LIMITED_RELEASE', sourceCommit, sourceSha256: build.sourceSha256,
    deploymentInitCodeSha256: build.deploymentInitCodeSha256, chainId: 56, scope: 'PUBLIC_NON_CUSTODIAL_ARTIFACTS',
    independentHumanReview: 'NOT_OBTAINED', unresolvedCriticalOrHigh: 0, reportReference: 'docs/RC2_TECHNICAL_REVIEW.md' };
  const inputs = { base, verification: release.deploymentVerification, review, explorer: release.bscScanVerification };
  const active = prepareActivation(inputs);
  assert.equal(active.securityReview, null);
  assert.deepEqual(active.releaseAuthorization, review);
  assert.equal(productionConfig(active).enabled, true);
  assert.equal(productionConfig(active).independentHumanReview, false);
  const [first, second] = inputs.verification.rpcObservations;
  const withArchive = { ...inputs.verification, rpcObservations: [first, { ...second, endpoint: ARCHIVE_BSC_ENDPOINT }] };
  assert.equal(productionConfig(prepareActivation({ ...inputs, verification: withArchive })).enabled, true);
  for (const mismatch of [
    { review: { ...review, sourceCommit: '1'.repeat(40) } },
    { review: { ...review, deploymentInitCodeSha256: '1'.repeat(64) } },
    { review: { ...review, unresolvedCriticalOrHigh: 1 } },
    { review: { ...review, independentHumanReview: 'VERIFIED' } },
    { verification: { ...inputs.verification, rpcObservations: [] } },
    { verification: { ...inputs.verification, rpcObservations: [first, { ...second, endpoint: 'https://untrusted.example' }] } },
    { explorer: { ...inputs.explorer, status: 'UNVERIFIED' } },
  ]) {
    assert.throws(() => prepareActivation({ ...inputs, ...mismatch }), /must match/);
  }
});

test('deployment budget uses exact arithmetic and refuses more than ten dollars at the supplied quote', () => {
  assert.doesNotThrow(() => checkedBudget('0.02', '500'));
  assert.throws(() => checkedBudget('0.020000000000000001', '500'), /exceeds \$10/);
  assert.throws(() => checkedBudget('0.02', '0'), /must be greater than zero/);
});

test('activation preparation builds from the corroborated creation without mutating the predeployment manifest', () => {
  const build = candidateBuild();
  const base = { status: 'PRE_DEPLOYMENT', network: { chainId: 56 } };
  const release = reviewedDeploymentFixture({ build, guard: '0x' + '12'.repeat(20), sourceCommit: '1'.repeat(40),
    blockNumber: 42, blockHash: id('activation block'), transactionHash: id('activation transaction') });
  const inputs = { base, verification: release.deploymentVerification, review: release.securityReview, explorer: release.bscScanVerification };
  const original = structuredClone(base);
  const prepared = prepareActivation(inputs);
  assert.deepEqual(base, original);
  assert.equal(prepared.deploymentVerification, release.deploymentVerification);
  assert.equal(prepared.deploymentTransaction, release.deploymentTransaction);
  assert.equal(prepared.network.agentIdRegistryCodeHashCheckedAtBlock, 42);
  assert.equal(productionConfig(prepared).status, 'VERIFIED_AND_ENABLED');
  assert.deepEqual(prepareActivation({ ...inputs, base: prepared }), prepared);

  for (const mismatch of [
    { review: null },
    { review: { ...inputs.review, materialFindingsResolved: false } },
    { verification: { ...inputs.verification, previewMatched: false } },
    { explorer: { ...inputs.explorer, status: 'UNVERIFIED' } },
    { explorer: { ...inputs.explorer, url: 'https://bscscan.com/address/0x' + '33'.repeat(20) + '#code' } },
  ]) {
    assert.throws(() => prepareActivation({ ...inputs, ...mismatch }), /activation preparation requires|must match/i);
  }
  assert.throws(() => prepareActivation({ ...inputs, base: { ...prepared, deploymentTransaction: id('previous deployment') } }), /release history/);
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

function approvalFixture(build) {
  const sourceCommit = '1'.repeat(40);
  const deployer = getAddress('0x' + '12'.repeat(20));
  const nonce = 7;
  const gasLimit = '2000000';
  const gasPriceWei = '50000000';
  const preview = {
    stage: 'UNSIGNED DEPLOYMENT PREVIEW', sourceCommit, chainId: 56, deployer, nonce, gasLimit, gasPriceWei,
    registry: build.registry, registryCodeHash: build.registryCodeHash, constructorArguments: [build.registry],
    expectedContractAddress: getCreateAddress({ from: deployer, nonce }),
    hashes: { sourceHash: build.sourceSha256, bytecodeHash: build.creationBytecodeSha256, initCodeHash: build.deploymentInitCodeSha256, runtimeCodeHash: build.runtimeCodeHash, compiler: build.compiler },
    maxCostWei: '100000000000000', maxFeeBnb: '0.0001', maxFeeUsdAtQuote: '0.05', bnbUsdQuote: '500', maximumBnbBudget: '0.001',
    walletRequest: { from: deployer, chainId: '0x38', type: '0x0', nonce: toQuantity(nonce), data: build.initCode,
      value: '0x0', gas: toQuantity(gasLimit), gasPrice: toQuantity(gasPriceWei) },
  };
  const review = { status: 'VERIFIED', sourceCommit, sourceSha256: build.sourceSha256, reviewer: 'Test fixture', reportReference: 'fixture', materialFindingsResolved: true };
  return { preview, review };
}

test('activation verification rejects missing review and altered saved creation parameters before querying RPC', async () => {
  const build = candidateBuild();
  const { preview, review } = approvalFixture(build);
  assert.match(assertApprovedPreview(preview, review, build), /^[0-9a-f]{64}$/);
  await assert.rejects(verify(id('unreviewed'), preview, null), /requires the saved wallet preview and release authorization/);
  for (const updated of [
    { registry: preview.deployer }, { maxFeeUsdAtQuote: '0.04' }, { nonce: 8 },
    ...[{ chainId: '0x1' }, { to: preview.deployer }, { value: '0x1' }, { data: '0x' }].map((request) => ({ walletRequest: { ...preview.walletRequest, ...request } })),
  ]) {
    assert.throws(() => assertApprovedPreview({ ...preview, ...updated }, review, build), /does not match|differs/);
  }
});

test('two independent receipt observations must agree on the creation, finalized block, runtime and registry', async () => {
  const registryCode = '0x6000';
  const build = { ...candidateBuild(), registryCodeHash: keccak256(registryCode) };
  const { preview } = approvalFixture(build);
  const abi = new Interface(build.abi);
  const blockNumber = 42;
  const hash = id('deployment verification fixture tx');
  const blockHash = id('deployment verification fixture block');
  const tx = { hash, blockNumber, blockHash, from: preview.deployer, nonce: preview.nonce,
    to: null, type: 0, chainId: 56n, value: 0n, data: build.initCode, gasLimit: BigInt(preview.gasLimit), gasPrice: BigInt(preview.gasPriceWei) };
  function node({ finalizedHeight = 44, finalizedHash = id('finalized fixture'), gasUsed = 1400000n, runtime = build.runtime } = {}) {
    return {
      getNetwork: async () => ({ chainId: 56n }),
      getTransaction: async () => tx,
      getTransactionReceipt: async () => ({ hash, blockHash, blockNumber, from: preview.deployer, to: null,
        contractAddress: preview.expectedContractAddress, status: 1, gasUsed, gasPrice: tx.gasPrice }),
      getBlock: async (tag) => tag === 'finalized' ? { number: finalizedHeight, hash: finalizedHash } : { number: blockNumber, hash: blockHash },
      getCode: async (address, number) => {
        assert.equal(number, blockNumber);
        return address === build.registry ? registryCode : runtime;
      },
      call: async (request) => {
        assert.equal(request.to, preview.expectedContractAddress);
        if (request.data === abi.getFunction('agentId').selector) return abi.encodeFunctionResult('agentId', [build.registry]);
        return abi.encodeFunctionResult('deploymentChainId', [build.chainId]);
      },
      destroy() {},
    };
  }
  const observations = (second) => corroborateCreation(hash, build, preview, (endpoint) => endpoint === INDEPENDENT_BSC_ENDPOINTS[0] ? node() : second);
  const receipt = await observations(node({ finalizedHeight: 45 }));
  assert.equal(receipt.address, preview.expectedContractAddress);
  assert.deepEqual(receipt.rpcObservations.map((entry) => entry.endpoint), INDEPENDENT_BSC_ENDPOINTS);
  await assert.rejects(observations(node({ finalizedHeight: 41 })), /has not reported the deployment block finalized/);
  await assert.rejects(observations(node({ runtime: '0x6001' })), /runtime/);
  await assert.rejects(observations(node({ gasUsed: 1400001n })), /disagree on the finalized deployment/);
  await assert.rejects(observations(node({ finalizedHash: id('another finalized block') })), /disagree on the finalized deployment/);
  const pruned = { ...node(), getCode: async () => { throw new Error('historical state is not available'); } };
  const withArchive = (archive) => corroborateCreation(hash, build, preview, (endpoint) => {
    if (endpoint === ARCHIVE_BSC_ENDPOINT) return archive;
    return endpoint === INDEPENDENT_BSC_ENDPOINTS[0] ? node() : pruned;
  });
  const archivedReceipt = await withArchive(node());
  assert.deepEqual(archivedReceipt.rpcObservations.map((entry) => entry.endpoint), [INDEPENDENT_BSC_ENDPOINTS[0], ARCHIVE_BSC_ENDPOINT]);
  await assert.rejects(withArchive(node({ runtime: '0x6001' })), /runtime/);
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
