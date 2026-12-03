const fs = require('node:fs');
const path = require('node:path');
const { isHexString } = require('ethers');

const root = path.resolve(__dirname, '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const manifest = read('deployments/verified-mainnet.json');
const artifact = read('build/authority.json');
if (manifest.status !== 'VERIFIED' || manifest.explorerMatch !== 'EXACT' || manifest.chainId !== 56 ||
    manifest.creationHash !== artifact.creationHash || !isHexString(manifest.runtimeCodeHash, 32) ||
    !isHexString(manifest.registryCodeHash, 32)) throw new Error('Static deployment requires the exact verified mainnet release');

const output = path.resolve(process.argv[2] ?? path.join(root, 'var', 'static'));
fs.mkdirSync(path.join(output, 'vendor'), { recursive: true });
fs.cpSync(path.join(root, 'web'), output, { recursive: true });
fs.copyFileSync(path.resolve(path.dirname(require.resolve('ethers')), '../dist/ethers.umd.min.js'),
  path.join(output, 'vendor', 'ethers.umd.min.js'));
fs.writeFileSync(path.join(output, 'deployment.json'), JSON.stringify({
  ...manifest, deployed: true, staticHosting: true, abi: artifact.abi,
}, null, 2) + '\n');
fs.copyFileSync(path.join(root, 'evidence', 'genesis-mainnet-activity.json'), path.join(output, 'adoption.json'));
