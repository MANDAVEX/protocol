const { INDEPENDENT_BSC_ENDPOINTS } = require('../../scripts/bsc-rpc.cjs');

function reviewedDeploymentFixture({ build, guard, sourceCommit, blockNumber, blockHash, transactionHash }) {
  const runtimeCodeHash = build.runtimeCodeHash;
  return {
    status: 'DEPLOYED',
    productionTransactionsEnabled: true,
    guardSourceCommit: sourceCommit,
    guardSourceHash: build.sourceSha256,
    deploymentBlock: blockNumber,
    deploymentBlockHash: blockHash,
    deploymentTransaction: transactionHash,
    runtimeCodeHash,
    network: { chainId: 56, mandavexGuard: guard, agentIdRegistry: build.registry, agentIdRegistryCodeHash: build.registryCodeHash },
    securityReview: { status: 'VERIFIED', sourceCommit, sourceSha256: build.sourceSha256, reviewer: 'Test fixture', reportReference: 'fixture', materialFindingsResolved: true },
    bscScanVerification: { status: 'VERIFIED', address: guard, sourceSha256: build.sourceSha256, runtimeCodeHash, url: `https://bscscan.com/address/${guard}#code` },
    deploymentVerification: {
      status: 'VERIFIED', chainId: 56, address: guard, blockNumber, blockHash, transactionHash,
      sourceCommit, sourceSha256: build.sourceSha256, initCodeSha256: build.deploymentInitCodeSha256,
      runtimeCodeHash, registry: build.registry, registryCodeHash: build.registryCodeHash,
      previewMatched: true, previewRequestSha256: '7'.repeat(64),
      rpcObservations: INDEPENDENT_BSC_ENDPOINTS.map((endpoint) => ({ endpoint, finalizedAtHeight: blockNumber, finalizedBlockHash: blockHash })),
    },
  };
}

module.exports = { reviewedDeploymentFixture };
