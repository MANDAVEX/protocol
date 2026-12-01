const crypto = require('node:crypto');
const { AbiCoder, getAddress, keccak256 } = require('ethers');
const { source, contract, input } = require('./compile-contract.cjs');
const pins = require('../releases/rc2-pins.json');
const solc = require('solc');

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function expectedRuntime(registry, chainId) {
  let code = contract.evm.deployedBytecode.object;
  const groups = Object.values(contract.evm.deployedBytecode.immutableReferences);
  // These reference counts belong to the pinned RC2 bytecode layout.
  const registryGroup = groups.find((locations) => locations.length === 2);
  const chainGroup = groups.find((locations) => locations.length === 3);
  if (!registryGroup || !chainGroup || groups.length !== 2 || !/^[a-f0-9]+$/i.test(code)) {
    throw new Error('Unexpected RC2 runtime template or immutable references');
  }
  for (const [locations, word] of [
    [registryGroup, getAddress(registry).slice(2).toLowerCase().padStart(64, '0')],
    [chainGroup, BigInt(chainId).toString(16).padStart(64, '0')],
  ]) {
    for (const { start, length } of locations) {
      const offset = start * 2;
      if (length !== 32 || code.slice(offset, offset + 64) !== '0'.repeat(64)) {
        throw new Error('Unexpected RC2 immutable patch location');
      }
      code = code.slice(0, offset) + word + code.slice(offset + 64);
    }
  }
  return `0x${code}`;
}

function candidateBuild() {
  const creationBytecode = `0x${contract.evm.bytecode.object}`;
  const constructorData = AbiCoder.defaultAbiCoder().encode(['address'], [pins.registry]);
  const initCode = creationBytecode + constructorData.slice(2);
  const sourceSha256 = sha256(Buffer.from(source));
  const creationBytecodeSha256 = sha256(Buffer.from(creationBytecode.slice(2), 'hex'));
  const deploymentInitCodeSha256 = sha256(Buffer.from(initCode.slice(2), 'hex'));
  const compiler = solc.version();
  for (const [key, value] of Object.entries({ compiler, sourceSha256, creationBytecodeSha256, deploymentInitCodeSha256 })) {
    if (pins[key] !== value) throw new Error(`RC2 ${key} does not match the pinned candidate: ${value}`);
  }
  const runtime = expectedRuntime(pins.registry, pins.chainId);
  return {
    ...pins, sourceSha256, creationBytecodeSha256, deploymentInitCodeSha256,
    compiler, creationBytecode, constructorData, initCode, runtime,
    runtimeCodeHash: keccak256(runtime),
    abi: contract.abi,
    abiSha256: sha256(Buffer.from(JSON.stringify(contract.abi))),
    standardInput: { ...input, sources: { 'MandavexGuard.sol': input.sources['MandavexGuard.sol'] } },
  };
}

module.exports = { candidateBuild, expectedRuntime, sha256 };
