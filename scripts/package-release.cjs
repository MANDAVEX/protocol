const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const solc = require('solc');
const { candidateBuild, sha256 } = require('./guard-candidate.cjs');

const root = path.resolve(__dirname, '..');
const releaseDir = path.join(root, 'releases/mandavex-guard-rc2');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const json = (value) => JSON.stringify(value, null, 2) + '\n';

function packageRelease() {
  const build = candidateBuild();
  const sourceCommit = git('rev-parse', 'HEAD');
  const sourceTreeCleanBeforePackaging = git('status', '--porcelain') === '';

  // Recompile the exact Guard-only input that will be submitted to BscScan.
  const recompilation = JSON.parse(solc.compile(JSON.stringify(build.standardInput)));
  const reproduced = recompilation.contracts?.['MandavexGuard.sol']?.MandavexGuard;
  if (!reproduced || `0x${reproduced.evm.bytecode.object}` !== build.creationBytecode ||
      sha256(Buffer.from(JSON.stringify(reproduced.abi))) !== build.abiSha256) {
    throw new Error('BscScan Standard JSON Input does not reproduce the pinned RC2 build');
  }
  const verificationInput = structuredClone(build.standardInput);
  verificationInput.settings.outputSelection = { '*': { '*': ['abi', 'metadata', 'evm.bytecode', 'evm.deployedBytecode'] } };
  const verificationOutput = JSON.parse(solc.compile(JSON.stringify(verificationInput))).contracts?.['MandavexGuard.sol']?.MandavexGuard;
  if (verificationOutput?.evm.bytecode.object !== reproduced.evm.bytecode.object ||
      verificationOutput.evm.deployedBytecode.object !== reproduced.evm.deployedBytecode.object) {
    throw new Error('Expanded explorer output selection changed the pinned RC2 bytecode.');
  }
  const files = {
    'MandavexGuard.sol': build.standardInput.sources['MandavexGuard.sol'].content,
    'MandavexGuard.abi.json': json(build.abi),
    'MandavexGuard.creation-bytecode.txt': build.creationBytecode + '\n',
    'deployment-init-code.txt': build.initCode + '\n',
    'constructor-data.txt': build.constructorData + '\n',
    'MandavexGuard.runtime-bsc.txt': build.runtime + '\n',
    'standard-input.json': json(build.standardInput),
    'bscscan-exact-standard-input.json': json(verificationInput),
    'immutable-references.json': json(reproduced.evm.deployedBytecode.immutableReferences),
  };
  const release = {
    releaseStatus: 'RC2 · PINNED BUILD',
    evidenceStatus: 'VERIFIED',
    scope: 'Build and artifact integrity',
    sourceCommit,
    sourceTreeCleanBeforePackaging,
    sourcePath: 'contracts/src/MandavexGuard.sol',
    sourceSha256: build.sourceSha256,
    compiler: build.compiler,
    compilerSettings: build.standardInput.settings,
    contractName: 'MandavexGuard.sol:MandavexGuard',
    chainId: build.chainId,
    constructorArguments: [build.registry],
    constructorData: build.constructorData,
    registryCodeHash: build.registryCodeHash,
    abiSha256: build.abiSha256,
    creationBytecodeBytes: (build.creationBytecode.length - 2) / 2,
    creationBytecodeSha256: build.creationBytecodeSha256,
    deploymentInitCodeBytes: (build.initCode.length - 2) / 2,
    deploymentInitCodeSha256: build.deploymentInitCodeSha256,
    expectedRuntimeCodeHash: build.runtimeCodeHash,
    expectedRuntimeCodeBytes: (build.runtime.length - 2) / 2,
    files: Object.entries(files).map(([file, contents]) => ({
      file, bytes: Buffer.byteLength(contents), sha256: sha256(Buffer.from(contents)),
    })),
  };
  fs.mkdirSync(releaseDir, { recursive: true });
  for (const [file, contents] of Object.entries(files)) fs.writeFileSync(path.join(releaseDir, file), contents);
  fs.writeFileSync(path.join(releaseDir, 'release.json'), json(release));
  console.log(json({
    sourceCommit, sourceTreeCleanBeforePackaging, sourceSha256: build.sourceSha256,
    creationBytecodeSha256: build.creationBytecodeSha256, expectedRuntimeCodeHash: build.runtimeCodeHash,
    releaseDir: path.relative(root, releaseDir),
  }).trim());
}

try {
  packageRelease();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
