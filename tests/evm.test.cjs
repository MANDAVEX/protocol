const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { JsonRpcProvider, Contract, ContractFactory, Signature, AbiCoder, concat, hexlify, keccak256, toBeHex, toUtf8Bytes } = require('ethers');
const { contract, mock } = require('../scripts/compile-contract.cjs');
const { AGENT_ID_BSC, verifyReceipt, verifyTaskReceipt, verifyOnchainReceipt } = require('../packages/sdk/index.cjs');
const { verifyInteraction } = require('../scripts/index-activity.cjs');
const productionWorkflow = import('../apps/web/production-workflow.js');

const port = 18545;
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  path.resolve('node_modules/hardhat/dist/src/cli.js'), 'node', '--hostname', '127.0.0.1', '--port', String(port),
], { stdio: 'ignore', windowsHide: true });
const provider = new JsonRpcProvider(url, 31337, { staticNetwork: true });

before(async () => {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Hardhat node exited with ${server.exitCode}`);
    try { await provider.send('eth_chainId', []); ready = true; break; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  if (!ready) throw new Error('Hardhat node did not start');
});

after(async () => {
  provider.destroy();
  server.kill();
});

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
const payload = toUtf8Bytes('add one to my test counter');
const TASK_SUBMIT = keccak256(toUtf8Bytes('MANDAVEX_TASK_SUBMIT_V1'));
const TASK_OWNER_ACCEPT = keccak256(toUtf8Bytes('MANDAVEX_TASK_OWNER_ACCEPT_V1'));
const TASK_REVIEW = keccak256(toUtf8Bytes('MANDAVEX_TASK_REVIEW_V1'));
let nonceSequence = 1n;

async function expectCustomError(promise, signature) {
  const selector = keccak256(toUtf8Bytes(signature)).slice(0, 10).toLowerCase();
  let caught;
  try { await promise; } catch (error) { caught = error; }
  assert.ok(caught, `expected ${signature} to revert`);
  const serialized = JSON.stringify(caught, Object.getOwnPropertyNames(caught)).toLowerCase();
  assert.ok(serialized.includes(selector), `expected ${signature} selector ${selector}; got ${serialized.slice(0, 900)}`);
}

async function fixture() {
  const issuer = await provider.getSigner(0);
  const executor = await provider.getSigner(1);
  const outsider = await provider.getSigner(2);
  const registry = await new ContractFactory(mock.abi, mock.evm.bytecode.object, issuer).deploy();
  await registry.waitForDeployment();
  await (await registry.setBalance(await issuer.getAddress(), 1)).wait();
  await (await registry.setBalance(await executor.getAddress(), 1)).wait();
  await (await registry.setBalance(await outsider.getAddress(), 1)).wait();
  const guard = await new ContractFactory(contract.abi, contract.evm.bytecode.object, issuer).deploy(await registry.getAddress());
  await guard.waitForDeployment();
  return { issuer, executor, outsider, registry, guard };
}

async function signedMandate({ issuer, executor, guard }, overrides = {}) {
  const block = await provider.getBlock('latest');
  const mandate = {
    issuer: await issuer.getAddress(),
    executor: await executor.getAddress(),
    action,
    payloadHash: keccak256(payload),
    validAfter: BigInt(block.timestamp - 1),
    expiry: BigInt(block.timestamp + 3600),
    nonce: nonceSequence++,
    maxUses: 1,
    ...overrides,
  };
  const network = await provider.getNetwork();
  const signature = await issuer.signTypedData({ name: 'MANDAVEX', version: '1', chainId: network.chainId, verifyingContract: await guard.getAddress() }, types, mandate);
  return { mandate, signature };
}

async function productionTestConfig({ guard, registry }) {
  const runtimeCode = await provider.getCode(guard.target);
  const registryCode = await provider.getCode(registry.target);
  return {
    enabled: true,
    environment: 'isolated-test',
    chainId: 31337,
    guardAddress: guard.target,
    registryAddress: registry.target,
    runtimeCodeHash: keccak256(runtimeCode),
    registryCodeHash: keccak256(registryCode),
  };
}

test('valid EIP-712 mandate executes, consumes bounded use, emits proof, and revokes', async () => {
  const ctx = await fixture();
  const { mandate, signature } = await signedMandate(ctx);
  const tx = await ctx.guard.connect(ctx.executor).execute(mandate, payload, signature);
  const receipt = await tx.wait();
  assert.equal(await ctx.guard.demoCounter(), 1n);
  assert.equal(await ctx.guard.uses(await ctx.guard.mandateId(mandate)), 1n);
  assert.equal(await ctx.guard.nonceMandate(mandate.issuer, mandate.nonce), await ctx.guard.mandateId(mandate));
  const parsed = receipt.logs.map((log) => { try { return ctx.guard.interface.parseLog(log); } catch { return null; } }).find((log) => log?.name === 'ActionAuthorized');
  assert.ok(parsed, 'ActionAuthorized receipt event missing');
  assert.equal(parsed.args.counterAfter, 1n);
  const sdkReceipt = verifyReceipt(receipt, { issuer: mandate.issuer, executor: mandate.executor, action: mandate.action, payloadHash: mandate.payloadHash, mandateId: await ctx.guard.mandateId(mandate), counterAfter: 1 }, await ctx.guard.getAddress());
  assert.equal(sdkReceipt.verified, true, 'SDK receipt verifier must accept the real local Guard event');
  const chainReceipt = await verifyOnchainReceipt(provider, receipt.hash, {
    chainId: 31337,
    guardAddress: await ctx.guard.getAddress(),
    expected: { issuer: mandate.issuer, executor: mandate.executor, action: mandate.action, payloadHash: mandate.payloadHash, mandateId: await ctx.guard.mandateId(mandate), counterAfter: 1 },
  });
  assert.equal(chainReceipt.verified, true, 'SDK must confirm the receipt, Guard target, chain and canonical block');
  assert.equal(chainReceipt.chainId, 31337);
  const localInteraction = await verifyInteraction(provider, receipt, {
    guardAddress: await ctx.guard.getAddress(), registryAddress: await ctx.registry.getAddress(), chainId: 31337,
    windowStart: 0, windowEnd: Number.MAX_SAFE_INTEGER,
  });
  assert.equal(localInteraction.verified, true, 'indexer verifies the canonical local Guard receipt');
  assert.equal(localInteraction.counted, false, 'local fixture interaction never qualifies as mainnet activity');
  assert.equal(localInteraction.reason, 'no_verified_task_transition');
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(mandate, payload, signature), 'UseLimit()');
  await (await ctx.guard.revoke(mandate)).wait();
  assert.equal(await ctx.guard.revoked(await ctx.guard.mandateId(mandate)), true);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(mandate, payload, signature), 'Revoked()');
});

test('permission-bound task handoff stores submission and accepts the exact artifact by a distinct reviewer', async () => {
  const ctx = await fixture();
  const abi = AbiCoder.defaultAbiCoder();
  const taskId = keccak256(toUtf8Bytes('task:market-research-brief'));
  const artifactHash = keccak256(toUtf8Bytes('sha256:reviewed-research-artifact-v1'));
  const taskPayload = abi.encode(['bytes32', 'bytes32'], [taskId, artifactHash]);
  const submit = await signedMandate(ctx, { action: TASK_SUBMIT, payloadHash: keccak256(taskPayload) });
  const submittedReceipt = await (await ctx.guard.connect(ctx.executor).execute(submit.mandate, taskPayload, submit.signature)).wait();
  const submitted = await ctx.guard.tasks(taskId);
  const guardAddress = await ctx.guard.getAddress();
  const submissionProof = verifyTaskReceipt(submittedReceipt, {
    taskId, artifactHash, status: 'Submitted', owner: submit.mandate.issuer,
    contributor: submit.mandate.executor, reviewer: '0x0000000000000000000000000000000000000000',
  }, guardAddress);
  assert.equal(submissionProof.verified, true);
  assert.equal(submissionProof.task.status, 'Submitted');
  const localTaskActivity = await verifyInteraction(provider, submittedReceipt, {
    guardAddress, registryAddress: await ctx.registry.getAddress(), chainId: 31337,
    windowStart: 0, windowEnd: Number.MAX_SAFE_INTEGER,
  });
  assert.equal(localTaskActivity.task.artifactHash, artifactHash);
  assert.equal(localTaskActivity.counted, false);
  assert.equal(localTaskActivity.reason, 'fixture_or_non_mainnet_activity');
  assert.equal(verifyTaskReceipt(submittedReceipt, { taskId, artifactHash: keccak256(toUtf8Bytes('wrong')), status: 'Submitted' }, guardAddress).reason, 'task_artifactHash_mismatch');
  assert.equal(submitted.status, 1n);
  assert.equal(submitted.owner, submit.mandate.issuer);
  assert.equal(submitted.contributor, submit.mandate.executor);
  assert.equal(submitted.artifactHash, artifactHash);
  assert.ok(submittedReceipt.logs.some((log) => { try { return ctx.guard.interface.parseLog(log)?.name === 'TaskTransition'; } catch { return false; } }));

  const domain = { name: 'MANDAVEX', version: '1', chainId: 31337, verifyingContract: await ctx.guard.getAddress() };
  const reviewMandate = { ...submit.mandate, executor: await ctx.outsider.getAddress(), action: TASK_REVIEW,
    payloadHash: keccak256(taskPayload), nonce: nonceSequence++ };
  const contributorReview = { ...reviewMandate, executor: submit.mandate.executor, nonce: nonceSequence++ };
  const contributorSignature = await ctx.issuer.signTypedData(domain, types, contributorReview);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(contributorReview, taskPayload, contributorSignature), 'ScopeMismatch()');
  const ownerAsReviewer = { ...reviewMandate, executor: submit.mandate.issuer, nonce: nonceSequence++ };
  const ownerReviewSignature = await ctx.issuer.signTypedData(domain, types, ownerAsReviewer);
  await expectCustomError(ctx.guard.connect(ctx.issuer).execute.staticCall(ownerAsReviewer, taskPayload, ownerReviewSignature), 'ScopeMismatch()');
  const alteredArtifact = abi.encode(['bytes32', 'bytes32'], [taskId, keccak256(toUtf8Bytes('different artifact'))]);
  const altered = { ...reviewMandate, nonce: nonceSequence++, payloadHash: keccak256(alteredArtifact) };
  const alteredSignature = await ctx.issuer.signTypedData(domain, types, altered);
  await expectCustomError(ctx.guard.connect(ctx.outsider).execute.staticCall(altered, alteredArtifact, alteredSignature), 'ScopeMismatch()');
  const wrongOwner = { ...reviewMandate, issuer: await ctx.executor.getAddress(), nonce: nonceSequence++ };
  const wrongOwnerSignature = await ctx.executor.signTypedData(domain, types, wrongOwner);
  await expectCustomError(ctx.guard.connect(ctx.outsider).execute.staticCall(wrongOwner, taskPayload, wrongOwnerSignature), 'ScopeMismatch()');
  const duplicate = await signedMandate(ctx, { action: TASK_SUBMIT, payloadHash: keccak256(taskPayload) });
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(duplicate.mandate, taskPayload, duplicate.signature), 'ScopeMismatch()');
  const truncatedPayload = taskPayload.slice(0, -2);
  const truncated = await signedMandate(ctx, { action: TASK_SUBMIT, payloadHash: keccak256(truncatedPayload) });
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(truncated.mandate, truncatedPayload, truncated.signature), 'ScopeMismatch()');

  const reviewSignature = await ctx.issuer.signTypedData(domain, types, reviewMandate);
  const acceptedReceipt = await (await ctx.guard.connect(ctx.outsider).execute(reviewMandate, taskPayload, reviewSignature)).wait();
  const accepted = await ctx.guard.tasks(taskId);
  const acceptanceProof = verifyTaskReceipt(acceptedReceipt, {
    taskId, artifactHash, status: 'Accepted', reviewMode: 'IndependentReview', owner: reviewMandate.issuer,
    contributor: submit.mandate.executor, reviewer: reviewMandate.executor,
  }, guardAddress);
  assert.equal(acceptanceProof.verified, true);
  assert.equal(acceptanceProof.task.status, 'Accepted');
  assert.equal(accepted.status, 2n);
  assert.equal(accepted.reviewer, reviewMandate.executor);
  assert.equal(accepted.reviewMode, 2n);
  assert.equal(accepted.artifactHash, artifactHash);
  assert.ok(acceptedReceipt.logs.some((log) => { try { return ctx.guard.interface.parseLog(log)?.args.status === 2n; } catch { return false; } }));
  assert.equal((await ctx.guard.tasks(taskId)).artifactHash, artifactHash);
  console.log(JSON.stringify({ evidenceStatus: 'LOCAL FIXTURE GAS MEASUREMENT', network: 'Hardhat EVM 31337', note: 'MockAgentId registry and local block gas price; not a BNB Chain fee quote', taskSubmitGasUsed: submittedReceipt.gasUsed.toString(), taskAcceptGasUsed: acceptedReceipt.gasUsed.toString() }));
});

test('unknown Agent ID executor fails closed and leaves state unchanged', async () => {
  const ctx = await fixture();
  const noId = await provider.getSigner(3);
  const { mandate, signature } = await signedMandate(ctx, { executor: await noId.getAddress() });
  await expectCustomError(ctx.guard.connect(noId).execute(mandate, payload, signature), 'InvalidIdentity()');
  assert.equal(await ctx.guard.demoCounter(), 0n);
});

test('issuer Agent ID is rechecked at execution, not trusted from mandate creation', async () => {
  const ctx = await fixture();
  const { mandate, signature } = await signedMandate(ctx);
  await (await ctx.registry.setBalance(mandate.issuer, 0)).wait();
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(mandate, payload, signature), 'InvalidIdentity()');
  assert.equal(await ctx.guard.demoCounter(), 0n);
});

test('wrong caller, altered payload, altered action, and wrong issuer signature are rejected', async () => {
  const ctx = await fixture();
  const signed = await signedMandate(ctx);
  await expectCustomError(ctx.guard.connect(ctx.outsider).execute(signed.mandate, payload, signed.signature), 'Unauthorized()');
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(signed.mandate, toUtf8Bytes('tampered'), signed.signature), 'ScopeMismatch()');
  const otherAction = { ...signed.mandate, action: keccak256(toUtf8Bytes('ADMIN_WITHDRAW')) };
  const badSig = await ctx.executor.signTypedData({ name: 'MANDAVEX', version: '1', chainId: 31337, verifyingContract: await ctx.guard.getAddress() }, types, signed.mandate);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(otherAction, payload, signed.signature), 'ScopeMismatch()');
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(signed.mandate, payload, badSig), 'InvalidSignature()');
  const parsed = Signature.from(signed.signature);
  const curveOrder = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const highS = curveOrder - BigInt(parsed.s);
  const highV = parsed.v === 27 ? 28 : 27;
  const malleableSig = concat([parsed.r, toBeHex(highS, 32), toBeHex(highV, 1)]);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(signed.mandate, payload, malleableSig), 'InvalidSignature()');
  assert.equal(await ctx.guard.demoCounter(), 0n);
});

test('expired mandate is rejected at the execution boundary', async () => {
  const ctx = await fixture();
  const block = await provider.getBlock('latest');
  const { mandate, signature } = await signedMandate(ctx, { validAfter: BigInt(block.timestamp - 2), expiry: BigInt(block.timestamp + 2) });
  await provider.send('evm_increaseTime', [5]);
  await provider.send('evm_mine', []);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(mandate, payload, signature), 'InvalidTime()');
  assert.equal(await ctx.guard.demoCounter(), 0n);
});

test('identity registry failure remains fail-closed before any state change', async () => {
  const ctx = await fixture();
  const signed = await signedMandate(ctx);
  await (await ctx.registry.setShouldRevert(true)).wait();
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(signed.mandate, payload, signed.signature), 'InvalidIdentity()');
  assert.equal(await ctx.guard.demoCounter(), 0n);
  assert.equal(await ctx.guard.uses(await ctx.guard.mandateId(signed.mandate)), 0n);
  assert.equal(await ctx.guard.nonceMandate(signed.mandate.issuer, signed.mandate.nonce), `0x${'00'.repeat(32)}`);
});

test('mandate validity is capped at one day and the expiry boundary is exclusive', async () => {
  const ctx = await fixture();
  const block = await provider.getBlock('latest');
  const tooLong = await signedMandate(ctx, {
    validAfter: BigInt(block.timestamp - 1),
    expiry: BigInt(block.timestamp + 86400),
  });
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(tooLong.mandate, payload, tooLong.signature), 'InvalidMandate()');

  const boundary = await signedMandate(ctx, {
    validAfter: BigInt(block.timestamp - 1),
    expiry: BigInt(block.timestamp + 30),
  });
  await provider.send('evm_setNextBlockTimestamp', [Number(boundary.mandate.expiry)]);
  await provider.send('evm_mine', []);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(boundary.mandate, payload, boundary.signature), 'InvalidTime()');
  assert.equal(await ctx.guard.demoCounter(), 0n);
});

test('future mandate, malformed signature, and cross-contract typed-data replay are rejected', async () => {
  const ctx = await fixture();
  const block = await provider.getBlock('latest');
  const future = await signedMandate(ctx, { validAfter: BigInt(block.timestamp + 100), expiry: BigInt(block.timestamp + 1000) });
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(future.mandate, payload, future.signature), 'InvalidTime()');
  const valid = await signedMandate(ctx);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(valid.mandate, payload, '0x1234'), 'InvalidSignature()');
  const wrongDomainSig = await ctx.issuer.signTypedData({ name: 'MANDAVEX', version: '1', chainId: 31337, verifyingContract: await ctx.outsider.getAddress() }, types, valid.mandate);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(valid.mandate, payload, wrongDomainSig), 'InvalidSignature()');
  const crossChainSig = await ctx.issuer.signTypedData({ name: 'MANDAVEX', version: '1', chainId: 56, verifyingContract: await ctx.guard.getAddress() }, types, valid.mandate);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(valid.mandate, payload, crossChainSig), 'InvalidSignature()');
});

test('mandate maximum uses are enforced while the same mandate remains bound to one nonce', async () => {
  const ctx = await fixture();
  const { mandate, signature } = await signedMandate(ctx, { maxUses: 2 });
  await (await ctx.guard.connect(ctx.executor).execute(mandate, payload, signature)).wait();
  await (await ctx.guard.connect(ctx.executor).execute(mandate, payload, signature)).wait();
  assert.equal(await ctx.guard.demoCounter(), 2n);
  assert.equal(await ctx.guard.uses(await ctx.guard.mandateId(mandate)), 2n);
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(mandate, payload, signature), 'UseLimit()');
});

test('issuer nonce cannot be rebound to a different mandate', async () => {
  const ctx = await fixture();
  const nonce = 909090n;
  const first = await signedMandate(ctx, { nonce });
  await (await ctx.guard.connect(ctx.executor).execute(first.mandate, payload, first.signature)).wait();
  const second = await signedMandate(ctx, { nonce, maxUses: 2 });
  await expectCustomError(ctx.guard.connect(ctx.executor).execute(second.mandate, payload, second.signature), 'Replay()');
  assert.equal(await ctx.guard.demoCounter(), 1n);
});

test('seeded payload fuzz rejects malformed requests without changing invariants', async () => {
  const ctx = await fixture();
  const signed = await signedMandate(ctx);
  // xorshift32 makes this fuzz sample reproducible; the seed is recorded in the test title/output.
  let state = 0x4d445658;
  const nextByte = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state & 0xff;
  };
  for (let i = 0; i < 128; i++) {
    const length = i % 65;
    const bytes = Uint8Array.from({ length }, nextByte);
    await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(signed.mandate, bytes, signed.signature), 'ScopeMismatch()');
  }
  for (let i = 0; i < 64; i++) {
    const malformedSignature = hexlify(Uint8Array.from({ length: 65 }, nextByte));
    await expectCustomError(ctx.guard.connect(ctx.executor).execute.staticCall(signed.mandate, payload, malformedSignature), 'InvalidSignature()');
  }
  assert.equal(await ctx.guard.demoCounter(), 0n);
  assert.equal(await ctx.guard.uses(await ctx.guard.mandateId(signed.mandate)), 0n);
  assert.equal(await ctx.guard.nonceMandate(signed.mandate.issuer, signed.mandate.nonce), `0x${'00'.repeat(32)}`);
});

test('deployment rejects a registry address without contract code', async () => {
  const signer = await provider.getSigner(0);
  const factory = new ContractFactory(contract.abi, contract.evm.bytecode.object, signer);
  await expectCustomError(factory.deploy(await signer.getAddress()), 'InvalidIdentity()');
});

test('EIP-1193 JSON-RPC contract creation with omitted to deploys the exact init code locally', async () => {
  const deployer = await provider.getSigner(0);
  const fixtureRegistry = await new ContractFactory(mock.abi, mock.evm.bytecode.object, deployer).deploy();
  await fixtureRegistry.waitForDeployment();
  const fixtureRuntime = await provider.getCode(await fixtureRegistry.getAddress());
  await provider.send('hardhat_setCode', [AGENT_ID_BSC, fixtureRuntime]);
  const initCode = fs.readFileSync(path.resolve('releases/mandavex-guard-rc2/deployment-init-code.txt'), 'utf8').trim();
  assert.match(initCode, /^0x[0-9a-f]+$/i);
  const transactionHash = await provider.send('eth_sendTransaction', [{
    from: await deployer.getAddress(),
    value: '0x0',
    gas: '0x200000',
    data: initCode,
  }]);
  const receipt = await provider.getTransactionReceipt(transactionHash);
  assert.equal(receipt.status, 1);
  assert.equal(receipt.to, null);
  assert.ok(receipt.contractAddress, 'contract-creation receipt must expose the deployed address');
  assert.notEqual(await provider.getCode(receipt.contractAddress), '0x');
  const deployed = new Contract(receipt.contractAddress, contract.abi, provider);
  assert.equal((await deployed.agentId()).toLowerCase(), AGENT_ID_BSC.toLowerCase());
});

test('production interface fails closed while deployment config is disabled or incomplete', async () => {
  const { requireWorkflowConfig } = await productionWorkflow;
  assert.throws(() => requireWorkflowConfig({ enabled: false, chainId: 56 }), /disabled until a reviewed/);
  assert.throws(() => requireWorkflowConfig({ enabled: true, chainId: 56, guardAddress: '0x0000000000000000000000000000000000000001', registryAddress: '0x0000000000000000000000000000000000000002', runtimeCodeHash: `0x${'00'.repeat(32)}` }), /disabled until a reviewed/);
});

test('isolated wallet interface submits and accepts the exact owner-bound artifact', async () => {
  const { createSignedTaskPackage, executeSignedTaskPackage } = await productionWorkflow;
  const ctx = await fixture();
  const config = await productionTestConfig(ctx);
  const now = Number((await provider.getBlock('latest')).timestamp);
  const taskId = `0x${'11'.repeat(32)}`;
  const artifactHash = `0x${'22'.repeat(32)}`;
  const submission = await createSignedTaskPackage({
    signer: ctx.issuer, executor: await ctx.executor.getAddress(), taskId, artifactHash,
    action: 'submit', guardAddress: ctx.guard.target, chainId: 31337, now, nonce: 1n,
  });
  const submissionEvidence = await executeSignedTaskPackage({ taskPackage: submission, config, provider, signer: ctx.executor });
  assert.equal(submissionEvidence.verified, true);
  assert.equal(submissionEvidence.task.status, 'Submitted');
  assert.equal(submissionEvidence.task.contributor, await ctx.executor.getAddress());

  const acceptance = await createSignedTaskPackage({
    signer: ctx.issuer, executor: await ctx.issuer.getAddress(), taskId, artifactHash,
    action: 'owner-accept', guardAddress: ctx.guard.target, chainId: 31337, now, nonce: 2n,
  });
  const acceptanceEvidence = await executeSignedTaskPackage({ taskPackage: acceptance, config, provider, signer: ctx.issuer });
  assert.equal(acceptanceEvidence.verified, true);
  assert.equal(acceptanceEvidence.task.status, 'Accepted');
  assert.equal(acceptanceEvidence.task.reviewMode, 'OwnerAcceptance');
  assert.equal(acceptanceEvidence.task.reviewer, '0x0000000000000000000000000000000000000000');
  assert.equal(acceptanceEvidence.task.acceptedBy, await ctx.issuer.getAddress());
});

test('isolated interface rejects executor substitution and altered task payload before sending', async () => {
  const { createSignedTaskPackage, executeSignedTaskPackage, validateSignedTaskPackage } = await productionWorkflow;
  const ctx = await fixture();
  const config = await productionTestConfig(ctx);
  const now = Number((await provider.getBlock('latest')).timestamp);
  const taskPackage = await createSignedTaskPackage({
    signer: ctx.issuer, executor: await ctx.executor.getAddress(), taskId: `0x${'33'.repeat(32)}`,
    artifactHash: `0x${'44'.repeat(32)}`, action: 'submit', guardAddress: ctx.guard.target,
    chainId: 31337, now, nonce: 3n,
  });
  await assert.rejects(executeSignedTaskPackage({ taskPackage, config, provider, signer: ctx.outsider }), /not the mandate’s named executor/);
  const altered = { ...taskPackage, payload: `0x${'00'.repeat(64)}` };
  assert.throws(() => validateSignedTaskPackage(altered, config), /Payload task ID or artifact hash differs/);
});

test('isolated interface rejects a Guard bytecode mismatch before the wallet send', async () => {
  const { createSignedTaskPackage, executeSignedTaskPackage } = await productionWorkflow;
  const ctx = await fixture();
  const config = await productionTestConfig(ctx);
  const now = Number((await provider.getBlock('latest')).timestamp);
  const taskPackage = await createSignedTaskPackage({
    signer: ctx.issuer, executor: await ctx.executor.getAddress(), taskId: `0x${'55'.repeat(32)}`,
    artifactHash: `0x${'66'.repeat(32)}`, action: 'submit', guardAddress: ctx.guard.target,
    chainId: 31337, now, nonce: 4n,
  });
  const wrongConfig = { ...config, runtimeCodeHash: `0x${'99'.repeat(32)}` };
  await assert.rejects(executeSignedTaskPackage({ taskPackage, config: wrongConfig, provider, signer: ctx.executor }), /Live Guard bytecode does not match/);
});

test('the wallet preview can be cancelled before signing or sending, and only the issuer can revoke', async () => {
  const { createSignedTaskPackage, revokeSignedTaskPackage } = await productionWorkflow;
  const ctx = await fixture();
  const config = await productionTestConfig(ctx);
  const now = Number((await provider.getBlock('latest')).timestamp);
  const issuer = await ctx.issuer.getAddress();
  const options = {
    signer: ctx.issuer, executor: await ctx.executor.getAddress(), taskId: `0x${'77'.repeat(32)}`,
    artifactHash: `0x${'88'.repeat(32)}`, action: 'submit', guardAddress: ctx.guard.target,
    chainId: 31337, now, nonce: 5n,
  };
  let signCalls = 0;
  await assert.rejects(createSignedTaskPackage({
    ...options,
    signer: { getAddress: async () => issuer, signTypedData: async () => { signCalls++; } },
    onPreview: async (fields) => {
      assert.equal(fields.issuer, issuer);
      assert.equal(fields.taskId, options.taskId);
      return false;
    },
  }), /preview cancelled/);
  assert.equal(signCalls, 0);
  const taskPackage = await createSignedTaskPackage(options);
  const revoke = { taskPackage, config, provider, signer: ctx.issuer };
  await assert.rejects(revokeSignedTaskPackage({ ...revoke, signer: ctx.executor }), /issuer account/);
  const mandateId = await ctx.guard.mandateId(taskPackage.mandate);
  await assert.rejects(revokeSignedTaskPackage({ ...revoke, onPreview: async () => false }), /preview cancelled/);
  assert.equal(await ctx.guard.revoked(mandateId), false);
  const receipt = await revokeSignedTaskPackage({
    ...revoke,
    onPreview: async (fields) => {
      assert.equal(fields.mandateId, mandateId);
      assert.equal(fields.maxFeeWei, fields.gasLimit * fields.gasPrice);
      assert.equal(fields.from, issuer);
      return true;
    },
  });
  assert.equal(receipt.mandateId, mandateId);
  assert.equal(await ctx.guard.revoked(mandateId), true);
});
