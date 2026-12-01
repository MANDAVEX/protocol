const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { contract, mock } = require('./compile-contract.cjs');
const { generate: generateAdoptionStatus } = require('./build-adoption-status.cjs');
const { productionConfig } = require('./verified-deployment.cjs');

const root = path.resolve(__dirname, '..');
const web = path.join(root, 'apps/web');
const deployment = JSON.parse(fs.readFileSync(path.join(root, 'deployments/manifest.json'), 'utf8'));
fs.writeFileSync(path.join(web, 'production-config.json'), JSON.stringify(productionConfig(deployment), null, 2));
const artifacts = {
  guard: { abi: contract.abi, bytecode: contract.evm.bytecode.object },
  mock: { abi: mock.abi, bytecode: mock.evm.bytecode.object },
};
fs.writeFileSync(path.join(web, 'arena-artifacts.json'), JSON.stringify(artifacts));
generateAdoptionStatus();
esbuild.buildSync({
  entryPoints: [path.join(web, 'arena-worker.mjs')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  outfile: path.join(web, 'arena-worker.js'),
});
const size = fs.statSync(path.join(web, 'arena-worker.js')).size;
esbuild.buildSync({
  entryPoints: [path.join(web, 'production-workflow.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  outfile: path.join(web, 'production-workflow.bundle.js'),
});
console.log(`Browser Arena built from MandavexGuard (${contract.evm.bytecode.object.length / 2} byte creation code); worker ${Math.round(size / 1024)} KiB`);
