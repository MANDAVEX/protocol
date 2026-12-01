const pins = require('../releases/rc2-pins.json');
const { INDEPENDENT_BSC_ENDPOINTS } = require('./bsc-rpc.cjs');

const isAddress = (value) => /^0x[0-9a-f]{40}$/i.test(value || '');
const isHash = (value) => typeof value === 'string' && /^0x(?!0{64}$)[0-9a-f]{64}$/i.test(value);
const isCommit = (value) => /^[0-9a-f]{40}$/i.test(value || '');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

function matchesIndependentReview(review, sourceCommit) {
  return review?.status === 'VERIFIED' &&
    same(review.sourceSha256, pins.sourceSha256) && same(review.sourceCommit, sourceCommit) &&
    isCommit(sourceCommit) && typeof review.reviewer === 'string' && review.reviewer.trim().length > 0 &&
    review.materialFindingsResolved === true && typeof review.reportReference === 'string' &&
    review.reportReference.trim().length > 0;
}

function matchesFinalizedCreation(manifest) {
  const { network, deploymentVerification: evidence } = manifest;
  if (evidence?.status !== 'VERIFIED' || evidence.previewMatched !== true || evidence.chainId !== pins.chainId ||
      typeof evidence.previewRequestSha256 !== 'string' || !/^(?!0{64}$)[0-9a-f]{64}$/i.test(evidence.previewRequestSha256) ||
      !same(evidence.sourceCommit, manifest.guardSourceCommit) || !same(evidence.sourceSha256, pins.sourceSha256) ||
      !same(evidence.initCodeSha256, pins.deploymentInitCodeSha256) ||
      !same(evidence.address, network.mandavexGuard) || !same(evidence.transactionHash, manifest.deploymentTransaction) ||
      evidence.blockNumber !== manifest.deploymentBlock || !same(evidence.blockHash, manifest.deploymentBlockHash) ||
      !same(evidence.runtimeCodeHash, manifest.runtimeCodeHash) || !same(evidence.registry, pins.registry) ||
      !same(evidence.registryCodeHash, pins.registryCodeHash) ||
      !Array.isArray(evidence.rpcObservations) || evidence.rpcObservations.length !== INDEPENDENT_BSC_ENDPOINTS.length) {
    return false;
  }
  const observations = INDEPENDENT_BSC_ENDPOINTS.map((endpoint) => evidence.rpcObservations.find((entry) => entry?.endpoint === endpoint));
  if (!observations.every((observation) => Number.isSafeInteger(observation?.finalizedAtHeight) &&
      observation.finalizedAtHeight >= evidence.blockNumber && isHash(observation.finalizedBlockHash) &&
      (observation.finalizedAtHeight !== evidence.blockNumber || same(observation.finalizedBlockHash, evidence.blockHash)))) {
    return false;
  }
  const [first, second] = observations;
  return first.finalizedAtHeight !== second.finalizedAtHeight || same(first.finalizedBlockHash, second.finalizedBlockHash);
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
      !same(bscScanVerification.address, network.mandavexGuard) ||
      !same(bscScanVerification.url, `https://bscscan.com/address/${network.mandavexGuard}#code`) ||
      !matchesFinalizedCreation(manifest)) {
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
