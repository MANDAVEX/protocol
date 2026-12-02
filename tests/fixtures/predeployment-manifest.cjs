const filename = require.resolve('../../deployments/manifest.json');
require.cache[filename] = {
  id: filename,
  filename,
  loaded: true,
  exports: { status: 'PRE_DEPLOYMENT', productionTransactionsEnabled: false, network: { chainId: 56, mandavexGuard: null } },
};
