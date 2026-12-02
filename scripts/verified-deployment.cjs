const pins = require('../releases/rc2-pins.json');
const { INDEPENDENT_BSC_ENDPOINTS, ARCHIVE_BSC_ENDPOINT } = require('./bsc-rpc.cjs');

const isAddress = (value) => typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value);
const isHash = (value) => typeof value === 'string' && /^0x(?!0{64}$)[0-9a-f]{64}$/i.test(value);
const isCommit = (value) => /^[0-9a-f]{40}$/i.test(value || '');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const LIMITED_RELEASE_COMMIT = 'ab9011e9aaa5ac754a8af3596a33a0707c31c037';

function matchesIndependentReview(review, sourceCommit) {
  return review?.status === 'VERIFIED' &&
    same(review.sourceSha256, pins.sourceSha256) && same(review.sourceCommit, sourceCommit) &&
    isCommit(sourceCommit) && typeof review.reviewer === 'string' && review.reviewer.trim().length > 0 &&
    review.materialFindingsResolved === true && typeof review.reportReference === 'string' &&
    review.reportReference.trim().length > 0;
}

function matchesLimitedRelease(authorization, sourceCommit) {
  return authorization?.status === 'FOUNDER_AUTHORIZED_LIMITED_RELEASE' &&
    same(sourceCommit, LIMITED_RELEASE_COMMIT) && same(authorization.sourceCommit, sourceCommit) &&
    same(authorization.sourceSha256, pins.sourceSha256) &&
    same(authorization.deploymentInitCodeSha256, pins.deploymentInitCodeSha256) &&
    authorization.chainId === pins.chainId && authorization.scope === 'PUBLIC_NON_CUSTODIAL_ARTIFACTS' &&
    authorization.independentHumanReview === 'NOT_OBTAINED' && authorization.unresolvedCriticalOrHigh === 0 &&
    authorization.reportReference === 'docs/RC2_TECHNICAL_REVIEW.md';
}

function matchesReleaseAuthorization(record, sourceCommit) {
  return matchesIndependentReview(record, sourceCommit) || matchesLimitedRelease(record, sourceCommit);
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
  const observations = evidence.rpcObservations;
  const endpoints = new Set(observations.map((entry) => entry?.endpoint));
  if (endpoints.size !== INDEPENDENT_BSC_ENDPOINTS.length ||
      [...endpoints].some((endpoint) => endpoint !== ARCHIVE_BSC_ENDPOINT && !INDEPENDENT_BSC_ENDPOINTS.includes(endpoint))) {
    return false;
  }
  if (!observations.every((observation) => Number.isSafeInteger(observation?.finalizedAtHeight) &&
      observation.finalizedAtHeight >= evidence.blockNumber && isHash(observation.finalizedBlockHash) &&
      (observation.finalizedAtHeight !== evidence.blockNumber || same(observation.finalizedBlockHash, evidence.blockHash)))) {
    return false;
  }
  const [first, second] = observations;
  return first.finalizedAtHeight !== second.finalizedAtHeight || same(first.finalizedBlockHash, second.finalizedBlockHash);
}

function isVerifiedDeployment(manifest) {
  const { network, securityReview, releaseAuthorization, bscScanVerification, guardSourceCommit } = manifest ?? {};
  if (manifest?.status !== 'DEPLOYED' || network?.chainId !== pins.chainId ||
      !same(network?.agentIdRegistry, pins.registry) || !same(network?.agentIdRegistryCodeHash, pins.registryCodeHash) ||
      !isAddress(network?.mandavexGuard) || /^0x0{40}$/i.test(network.mandavexGuard) ||
      !isHash(manifest.deploymentTransaction) || !isHash(manifest.deploymentBlockHash) ||
      !Number.isSafeInteger(manifest.deploymentBlock) || manifest.deploymentBlock < 1 ||
      !same(manifest.guardSourceHash, pins.sourceSha256) ||
      !(matchesIndependentReview(securityReview, guardSourceCommit) || matchesLimitedRelease(releaseAuthorization, guardSourceCommit)) ||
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
    ...(enabled && { independentHumanReview: matchesIndependentReview(manifest.securityReview, manifest.guardSourceCommit) }),
    proofDeployments,
  };
}

function prepareActivation({ base, verification, review, explorer }) {
  if (!base?.network || !verification || !review || !explorer) {
    throw new Error('Activation preparation requires the base manifest, finalized creation record, release authorization and BscScan verification.');
  }
  if (base.status === 'DEPLOYED' && !same(base.deploymentTransaction, verification.transactionHash)) {
    throw new Error('Preserve the current deployment in release history before activating a different Guard.');
  }

  const manifest = {
    ...base,
    status: 'DEPLOYED',
    productionTransactionsEnabled: true,
    guardSourceCommit: verification.sourceCommit,
    guardSourceHash: verification.sourceSha256,
    sourceCommit: verification.sourceCommit,
    runtimeCodeHash: verification.runtimeCodeHash,
    deploymentTransaction: verification.transactionHash,
    deploymentBlock: verification.blockNumber,
    deploymentBlockHash: verification.blockHash,
    deploymentVerification: verification,
    securityReview: matchesIndependentReview(review, verification.sourceCommit) ? review : null,
    releaseAuthorization: matchesLimitedRelease(review, verification.sourceCommit) ? review : null,
    bscScanVerification: explorer,
    network: {
      ...base.network,
      chainId: verification.chainId,
      agentIdRegistry: verification.registry,
      agentIdRegistryCodeHash: verification.registryCodeHash,
      agentIdRegistryCodeHashCheckedAtBlock: verification.blockNumber,
      mandavexGuard: verification.address,
    },
    adminPermissions: 'The verified RC2 Guard has no owner, upgrade, pause or withdrawal role. Agent ID registry administration is external.',
  };
  if (!isVerifiedDeployment(manifest)) {
    throw new Error('The finalized creation, release authorization and BscScan verification must match the same pinned RC2 deployment.');
  }
  return manifest;
}

if (require.main === module) {
  try {
    const [verification, review, explorer, ...extra] = process.argv.slice(2);
    if (!verification || !review || !explorer || extra.length) {
      throw new Error('Usage: node scripts/verified-deployment.cjs <finalized-creation.json> <release-authorization-or-review.json> <bscscan-verification.json>');
    }
    const { readFileSync } = require('node:fs');
    const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const result = prepareActivation({
      base: require('../deployments/manifest.json'), verification: read(verification), review: read(review), explorer: read(explorer),
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { isVerifiedDeployment, matchesIndependentReview, matchesLimitedRelease, matchesReleaseAuthorization, prepareActivation, productionConfig };
