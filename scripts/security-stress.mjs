import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createCustomCommon, Hardfork, Mainnet } from '@ethereumjs/common';
import { createLegacyTx } from '@ethereumjs/tx';
import { createBlock } from '@ethereumjs/block';
import { createAccount, createAddressFromString, hexToBytes } from '@ethereumjs/util';
import { createVM, runTx } from '@ethereumjs/vm';
import { ContractFactory, Interface, Wallet, getBytes, keccak256, toUtf8Bytes } from 'ethers';
import compiled from './compile-contract.cjs';

const { contract, mock } = compiled;
const SOURCE_PATH = new URL('../contracts/src/MandavexGuard.sol', import.meta.url);
const sourceHash = createHash('sha256').update(fs.readFileSync(SOURCE_PATH)).digest('hex');
const release = JSON.parse(fs.readFileSync(new URL('../releases/mandavex-guard-rc2/release.json', import.meta.url), 'utf8'));
if (sourceHash !== release.sourceSha256) throw new Error(`Frozen Guard source mismatch: ${sourceHash}`);

const SEED = 0x4d445658;
let rngState = SEED;
let blockNumber = 0n;
let timestamp = 100n;
const randomByte = () => {
  rngState ^= rngState << 13;
  rngState ^= rngState >>> 17;
  rngState ^= rngState << 5;
  return rngState & 0xff;
};
const randomBytes = (length) => Uint8Array.from({ length }, randomByte);
const block = () => createBlock({ header: {
  number: blockNumber++,
  timestamp: timestamp++,
  gasLimit: 30_000_000n,
  baseFeePerGas: 0n,
} }, { common });

const common = createCustomCommon({ chainId: 31337, networkId: 31337 }, Mainnet, { hardfork: Hardfork.Paris });
const vm = await createVM({ common });
const issuer = Wallet.createRandom();
const executor = Wallet.createRandom();
const outsider = Wallet.createRandom();
for (const wallet of [issuer, executor, outsider]) {
  await vm.stateManager.putAccount(createAddressFromString(wallet.address), createAccount({ nonce: 0n, balance: 10n ** 26n }));
}
const senderNonces = new Map([issuer, executor, outsider].map((wallet) => [wallet.address.toLowerCase(), 0n]));

async function send(wallet, data, to) {
  const key = hexToBytes(wallet.privateKey);
  const transaction = createLegacyTx({
    nonce: senderNonces.get(wallet.address.toLowerCase()),
    gasLimit: 5_000_000n,
    gasPrice: 1_000_000_000n,
    value: 0n,
    ...(to ? { to: hexToBytes(to) } : {}),
    data: hexToBytes(data),
  }, { common }).sign(key);
  senderNonces.set(wallet.address.toLowerCase(), senderNonces.get(wallet.address.toLowerCase()) + 1n);
  const result = await runTx(vm, { tx: transaction, block: block() });
  if (result.execResult.exceptionError) {
    const reason = result.execResult.exceptionError.error ?? result.execResult.exceptionError.message;
    throw new Error(`Local stateful transaction reverted: ${reason}; data=0x${Buffer.from(result.execResult.returnValue).toString('hex')}`);
  }
  return result;
}

const MockFactory = new ContractFactory(mock.abi, `0x${mock.evm.bytecode.object}`);
const RegistryInterface = new Interface(mock.abi);
const registryInit = await MockFactory.getDeployTransaction();
const registryCreation = await send(issuer, registryInit.data, null);
const registryAddress = registryCreation.createdAddress.toString();
for (const wallet of [issuer, executor, outsider]) {
  await send(issuer, RegistryInterface.encodeFunctionData('setBalance', [wallet.address, 1]), registryAddress);
}

const GuardFactory = new ContractFactory(contract.abi, `0x${contract.evm.bytecode.object}`);
const guardInit = await GuardFactory.getDeployTransaction(registryAddress);
const guardCreation = await send(issuer, guardInit.data, null);
const guardAddress = guardCreation.createdAddress.toString();
const guard = new Interface(contract.abi);
const guardEvmAddress = createAddressFromString(guardAddress);
const issuerEvmAddress = createAddressFromString(issuer.address);
const executorEvmAddress = createAddressFromString(executor.address);
const outsiderEvmAddress = createAddressFromString(outsider.address);

const types = { Mandate: [
  { name: 'issuer', type: 'address' },
  { name: 'executor', type: 'address' },
  { name: 'action', type: 'bytes32' },
  { name: 'payloadHash', type: 'bytes32' },
  { name: 'validAfter', type: 'uint64' },
  { name: 'expiry', type: 'uint64' },
  { name: 'nonce', type: 'uint256' },
  { name: 'maxUses', type: 'uint32' },
] };
const action = keccak256(toUtf8Bytes('MANDAVEX_DEMO_INCREMENT_V1'));
const scopeSelector = keccak256(toUtf8Bytes('ScopeMismatch()')).slice(2, 10).toLowerCase();
const signatureSelector = keccak256(toUtf8Bytes('InvalidSignature()')).slice(2, 10).toLowerCase();
const unauthorizedSelector = keccak256(toUtf8Bytes('Unauthorized()')).slice(2, 10).toLowerCase();
const revokedSelector = keccak256(toUtf8Bytes('Revoked()')).slice(2, 10).toLowerCase();
const useLimitSelector = keccak256(toUtf8Bytes('UseLimit()')).slice(2, 10).toLowerCase();

async function signMandate(nonce, payload) {
  const mandate = {
    issuer: issuer.address,
    executor: executor.address,
    action,
    payloadHash: keccak256(payload),
    validAfter: 0n,
    expiry: 80_000n,
    nonce,
    maxUses: 1,
  };
  const signature = await issuer.signTypedData({
    name: 'MANDAVEX',
    version: '1',
    chainId: 31337,
    verifyingContract: guardAddress,
  }, types, mandate);
  return { mandate, signature, id: await mandateId(mandate) };
}

function callResult(targetAddress, data) {
  return vm.evm.runCall({
    to: targetAddress,
    caller: executorEvmAddress,
    origin: executorEvmAddress,
    data: getBytes(data),
    block: block(),
    gasLimit: 5_000_000n,
    skipBalance: true,
    skipNonceIncrement: true,
    isStatic: true,
  });
}

async function expectRevert(data, selector, caller = executorEvmAddress) {
  const result = await vm.evm.runCall({
    to: guardEvmAddress,
    caller,
    origin: caller,
    data: getBytes(data),
    block: block(),
    gasLimit: 5_000_000n,
    skipBalance: true,
    skipNonceIncrement: true,
    isStatic: true,
  });
  const output = Buffer.from(result.execResult.returnValue).toString('hex').toLowerCase();
  if (!result.execResult.exceptionError || !output.startsWith(selector)) {
    throw new Error(`Expected custom error 0x${selector}; got exception=${result.execResult.exceptionError?.error ?? 'none'} data=0x${output}`);
  }
}

async function read(name, args = []) {
  const encoded = guard.encodeFunctionData(name, args);
  const result = await callResult(guardEvmAddress, encoded);
  if (result.execResult.exceptionError) throw new Error(`Read ${name} reverted unexpectedly`);
  return guard.decodeFunctionResult(name, `0x${Buffer.from(result.execResult.returnValue).toString('hex')}`);
}

async function mandateId(mandate) {
  const encoded = guard.encodeFunctionData('mandateId', [mandate]);
  const result = await callResult(guardEvmAddress, encoded);
  if (result.execResult.exceptionError) throw new Error('mandateId reverted');
  return guard.decodeFunctionResult('mandateId', `0x${Buffer.from(result.execResult.returnValue).toString('hex')}`)[0];
}

async function assertUntouched({ mandate, id, beforeCounter }) {
  const [counter] = await read('demoCounter');
  const [uses] = await read('uses', [id]);
  const [boundId] = await read('nonceMandate', [mandate.issuer, mandate.nonce]);
  if (counter !== beforeCounter || uses !== 0n || boundId !== `0x${'00'.repeat(32)}`) {
    throw new Error(`Rejected operation changed state for nonce ${mandate.nonce}`);
  }
}

async function assertUsedUnchanged({ mandate, id, beforeCounter }) {
  const [counter] = await read('demoCounter');
  const [uses] = await read('uses', [id]);
  const [boundId] = await read('nonceMandate', [mandate.issuer, mandate.nonce]);
  if (counter !== beforeCounter || uses !== 1n || boundId !== id) {
    throw new Error(`Rejected replay changed state for nonce ${mandate.nonce}`);
  }
}

// 10,000 reproducible hostile inputs: half mutate payload bytes, half provide
// 65-byte malformed signatures with an invalid recovery byte. Every request
// exercises the compiled Guard and checks a precise revert selector.
const fuzzPermit = await signMandate(1n, toUtf8Bytes('stress fuzz baseline'));
const fuzzCall = (payload, signature) => guard.encodeFunctionData('execute', [fuzzPermit.mandate, payload, signature]);
const fuzzBefore = (await read('demoCounter'))[0];
const fuzzUsesBefore = (await read('uses', [fuzzPermit.id]))[0];
const fuzzNonceBefore = (await read('nonceMandate', [issuer.address, fuzzPermit.mandate.nonce]))[0];
const FUZZ_CASES = 10_000;
const HALF_FUZZ = FUZZ_CASES / 2;
const started = performance.now();
for (let i = 0; i < HALF_FUZZ; i++) {
  const bytes = randomBytes(i % 257);
  await expectRevert(fuzzCall(bytes, fuzzPermit.signature), scopeSelector);
}
for (let i = 0; i < HALF_FUZZ; i++) {
  const malformed = randomBytes(65);
  malformed[64] = 0;
  await expectRevert(fuzzCall(toUtf8Bytes('stress fuzz baseline'), `0x${Buffer.from(malformed).toString('hex')}`), signatureSelector);
}
await assertUntouched({ mandate: fuzzPermit.mandate, id: fuzzPermit.id, beforeCounter: fuzzBefore });
if (fuzzUsesBefore !== 0n || fuzzNonceBefore !== `0x${'00'.repeat(32)}`) throw new Error('Fuzz baseline was unexpectedly stateful');

// 1,000 seeded stateful sequences against one deployed-in-memory Guard. Each
// sequence mixes adversarial attempts with execution/replay or revocation,
// checks protected state after every rejection, and reconciles the global
// counter to the reference model.
const SEQUENCES = 1_000;
let validExecutions = 0;
let revokedSequences = 0;
let tamperThenExecuteSequences = 0;
let unauthorizedCallerSequences = 0;
for (let i = 0; i < SEQUENCES; i++) {
  const payload = toUtf8Bytes(`stateful-sequence-${i}-${randomByte()}`);
  const signed = await signMandate(BigInt(100_000 + i), payload);
  const executeData = guard.encodeFunctionData('execute', [signed.mandate, payload, signed.signature]);
  const beforeCounter = (await read('demoCounter'))[0];
  const branch = randomByte() % 4;

  if (branch === 0) {
    const mutated = Uint8Array.from([...payload, randomByte() ^ 0xff]);
    await expectRevert(guard.encodeFunctionData('execute', [signed.mandate, mutated, signed.signature]), scopeSelector);
    await assertUntouched({ mandate: signed.mandate, id: signed.id, beforeCounter });
    tamperThenExecuteSequences++;
  } else if (branch === 1) {
    await expectRevert(executeData, unauthorizedSelector, outsiderEvmAddress);
    await assertUntouched({ mandate: signed.mandate, id: signed.id, beforeCounter });
    unauthorizedCallerSequences++;
  } else if (branch === 2) {
    const revokeData = guard.encodeFunctionData('revoke', [signed.mandate]);
    const revokeResult = await send(issuer, revokeData, guardAddress);
    if (revokeResult.execResult.exceptionError) throw new Error('Issuer mandate revocation failed');
    await expectRevert(executeData, revokedSelector);
    await assertUntouched({ mandate: signed.mandate, id: signed.id, beforeCounter });
    if ((await read('revoked', [signed.id]))[0] !== true) throw new Error(`Revocation state missing for sequence ${i}`);
    revokedSequences++;
    continue;
  }

  const txResult = await send(executor, executeData, guardAddress);
  if (txResult.execResult.exceptionError) throw new Error(`Valid sequence ${i} unexpectedly reverted`);
  validExecutions++;
  const afterExecution = (await read('demoCounter'))[0];
  const [uses] = await read('uses', [signed.id]);
  const [boundId] = await read('nonceMandate', [issuer.address, signed.mandate.nonce]);
  if (afterExecution !== beforeCounter + 1n || uses !== 1n || boundId !== signed.id) {
    throw new Error(`Successful sequence ${i} violated counter/use/nonce invariants`);
  }
  await expectRevert(executeData, useLimitSelector);
  await assertUsedUnchanged({ mandate: signed.mandate, id: signed.id, beforeCounter: afterExecution });
}

const finalCounter = (await read('demoCounter'))[0];
if (finalCounter !== BigInt(validExecutions) || validExecutions + revokedSequences !== SEQUENCES) {
  throw new Error(`Reference model mismatch: counter=${finalCounter}, valid=${validExecutions}, revoked=${revokedSequences}`);
}

const report = {
  observedDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date()),
  command: 'npm run test:security-stress',
  evidenceStatus: 'VERIFIED · LOCAL SYNTHETIC VM ONLY',
  network: 'EthereumJS in-memory VM, chain ID 31337; compiled frozen Guard + MockAgentId',
  sourceCommit: release.sourceCommit,
  sourceTreeCleanAtPackaging: release.sourceTreeCleanBeforePackaging,
  sourceSha256: sourceHash,
  seed: `0x${SEED.toString(16)}`,
  fuzz: { total: FUZZ_CASES, payloadMutations: HALF_FUZZ, malformedSignatures: HALF_FUZZ, protectedStateChanged: false },
  stateful: {
    sequences: SEQUENCES,
    validExecutions,
    revokedSequences,
    tamperThenExecuteSequences,
    unauthorizedCallerSequences,
    finalCounter: finalCounter.toString(),
    counterMatchesReferenceModel: true,
    eachSuccessCheckedNonceAndUse: true,
    eachRejectedAttemptCheckedNoMutation: true,
  },
  elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)),
  limitations: [
    'Seeded finite test campaign, not formal verification or proof of absence of vulnerabilities.',
    'Local synthetic identities and EVM only; no BNB Chain/Testnet transaction, holder signature, or independent review.',
  ],
};
const reportText = JSON.stringify(report, null, 2) + '\n';
const evidenceDir = new URL('../out/ignition/', import.meta.url);
fs.mkdirSync(evidenceDir, { recursive: true });
fs.writeFileSync(new URL('security-stress.json', evidenceDir), reportText);
process.stdout.write(reportText);
