const pins = require('../releases/rc2-pins.json');

const isAddress = (value) => /^0x[0-9a-f]{40}$/i.test(value || '');
const isHash = (value) => /^0x[0-9a-f]{64}$/i.test(value || '');
const isCommit = (value) => /^[0-9a-f]{40}$/i.test(value || '');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

function matchesIndependentReview(review, sourceCommit) {
  return review?.status === 'VERIFIED' &&
    same(review.sourceSha256, pins.sourceSha256) && same(review.sourceCommit, sourceCommit) &&
    isCommit(sourceCommit) && typeof review.reviewer === 'string' && review.reviewer.trim().length > 0 &&
    review.materialFindingsResolved === true && typeof review.reportReference === 'string' &&
    review.reportReference.trim().length > 0;
}

function isVerifiedDeployment(manifest) {
  const { network, securityReview, bscScanVerification, guardSourceCommit } = manifest ?? {};
  if (manifest?.status !== 'DEPLOYED' || network?.chainId !== pins.chainId ||
      !same(network?.agentIdRegistry, pins.registry) || !same(network?.agentIdRegistryCodeHash, pins.registryCodeHash) ||
      !isAddress(network?.mandavexGuard) || /^0x0{40}$/i.test(network.mandavexGuard) ||
      !isHash(manifest.deploymentTransaction) || !isHash(manifest.deploymentBlockHash) ||
      !Number.isSafeInteger(manifest.deploymentBlock) || manifest.deploymentBlock < 1 ||
      !same(manifest.guardSourceHash, pins.sourceSha256) ||
      !matchesIndependentReview(securityReview, guardSourceCommit) ||
      bscScanVerification?.status !== 'VERIFIED' || !same(bscScanVerification.sourceSha256, pins.sourceSha256) ||
      !isHash(manifest.runtimeCodeHash) || !same(bscScanVerification.runtimeCodeHash, manifest.runtimeCodeHash) ||
      !same(bscScanVerification.address, network.mandavexGuard)) {
    return false;
  }
  const { candidateBuild } = require('./guard-candidate.cjs');
  return same(manifest.runtimeCodeHash, candidateBuild().runtimeCodeHash);
}

function productionConfig(manifest) {
  const verified = isVerifiedDeployment(manifest);
  const enabled = manifest?.productionTransactionsEnabled === true && verified;
  const history = Array.isArray(manifest?.historicalDeployments) ? manifest.historicalDeployments : [];
  const proofDeployments = [];
  for (const record of [...(verified ? [manifest] : []), ...history.filter(isVerifiedDeployment)]) {
    const guardAddress = record.network.mandavexGuard.toLowerCase();
    if (proofDeployments.some((entry) => entry.guardAddress === guardAddress)) continue;
    proofDeployments.push({
      guardAddress,
      chainId: record.network.chainId,
      version: 'guard-rc2',
      runtimeCodeHash: record.runtimeCodeHash,
      deploymentBlock: record.deploymentBlock,
      deploymentBlockHash: record.deploymentBlockHash,
      sourceCommit: record.guardSourceCommit,
    });
  }
  return {
    enabled,
    chainId: pins.chainId,
    registryAddress: pins.registry,
    registryCodeHash: pins.registryCodeHash,
    guardAddress: enabled ? manifest.network.mandavexGuard : null,
    runtimeCodeHash: enabled ? manifest.runtimeCodeHash : null,
    status: enabled ? 'VERIFIED_AND_ENABLED' : 'BLOCKED',
    proofDeployments,
  };
}

module.exports = { isVerifiedDeployment, matchesIndependentReview, productionConfig };
