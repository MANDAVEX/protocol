const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { keccak256 } = require('ethers');
const solc = require('solc');

const root = path.resolve(__dirname, '..');
const outputs = path.join(root, 'build');
const compiler = '0.8.39+commit.ce47f2c8';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = (filename, data) => fs.writeFileSync(filename, JSON.stringify(data, null, 2) + '\n');

function collect(roots) {
  const modules = new Map();
  function read(name) {
    if (modules.has(name)) return;
    const location = name.startsWith('@openzeppelin/contracts/') ? path.join(root, 'node_modules', name) : path.join(root, name);
    const content = fs.readFileSync(location, 'utf8');
    modules.set(name, { content });
    for (const statement of content.matchAll(/\bimport\s+[^;]*?["']([^"']+)["']\s*;/g)) {
      const spec = statement[1];
      const imported = spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(name), spec)) : spec;
      if (!imported.startsWith('contracts/') && !imported.startsWith('@openzeppelin/contracts/')) throw new Error('Unrecognized source unit ' + imported);
      read(imported);
    }
  }
  roots.forEach(read);
  return Object.fromEntries([...modules.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')));
}

function compile(roots) {
  if (solc.version().split('.Emscripten')[0] !== compiler) throw new Error('Unexpected compiler: ' + solc.version());
  const input = {
    language: 'Solidity',
    sources: collect(roots),
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'cancun',
      viaIR: true,
      metadata: { bytecodeHash: 'ipfs', appendCBOR: true, useLiteralContent: true },
      outputSelection: { '*': { '*': ['abi', 'metadata', 'evm.bytecode', 'evm.deployedBytecode', 'storageLayout'], '': ['ast'] } },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const failures = (output.errors ?? []).filter((error) => error.severity === 'error');
  if (failures.length) throw new Error(failures.map((error) => error.formattedMessage).join('\n'));
  return { input, output };
}

function solidityFiles(directory) {
  if (!fs.existsSync(path.join(root, directory))) return [];
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.posix.join(directory, entry.name);
    return entry.isDirectory() ? solidityFiles(rel) : entry.name.endsWith('.sol') ? [rel] : [];
  });
}
function build() {
  const production = solidityFiles('contracts').filter((file) => !file.startsWith('contracts/test/'));
  const primary = production.find((name) => name.endsWith('/MandavexAuthorityV2.sol'));
  if (!primary) throw new Error('Missing Authority V2 source');
  const { input, output } = compile(production);
  fs.mkdirSync(outputs, { recursive: true });
  const contract = output.contracts[primary].MandavexAuthorityV2;
  const creation = '0x' + contract.evm.bytecode.object;
  const runtimeTemplate = '0x' + contract.evm.deployedBytecode.object;
  const artifact = {
    protocolVersion: '2', compiler, fullyQualifiedName: primary + ':MandavexAuthorityV2',
    settings: input.settings, abi: contract.abi, creation, runtimeTemplate,
    immutableReferences: contract.evm.deployedBytecode.immutableReferences,
    creationHash: keccak256(creation), templateHash: keccak256(runtimeTemplate),
    creationBytes: (creation.length - 2) / 2, runtimeBytes: (runtimeTemplate.length - 2) / 2,
    sourceSha256: Object.fromEntries(Object.entries(input.sources).map(([name, source]) => [name, sha(source.content)])),
  };
  if (artifact.creationBytes > 49152 || artifact.runtimeBytes > 24576) throw new Error('EVM bytecode size limit exceeded');
  json(path.join(outputs, 'standard-input.json'), input);
  json(path.join(outputs, 'authority.json'), artifact);
  json(path.join(outputs, 'authority-abi.json'), artifact.abi);
  json(path.join(outputs, 'compiler-warnings.json'), output.errors ?? []);
  fs.writeFileSync(path.join(outputs, 'creation.hex'), creation + '\n');
  fs.writeFileSync(path.join(outputs, 'runtime-template.hex'), runtimeTemplate + '\n');
  if (solidityFiles('contracts/test').length) {
    const fixture = compile([...production, ...solidityFiles('contracts/test')]);
    const compiled = Object.fromEntries(Object.entries(fixture.output.contracts)
      .filter(([name]) => name.startsWith('contracts/test/'))
      .flatMap(([, entries]) => Object.entries(entries).map(([name, value]) => [name, { abi: value.abi, creation: '0x' + value.evm.bytecode.object }])));
    json(path.join(outputs, 'test-contracts.json'), compiled);
  }
  console.log(JSON.stringify({ contract: artifact.fullyQualifiedName, compiler, creationBytes: artifact.creationBytes,
    runtimeBytes: artifact.runtimeBytes, creationHash: artifact.creationHash, warnings: (output.errors ?? []).length }));
  return artifact;
}
if (require.main === module) build();
module.exports = { build, compile };