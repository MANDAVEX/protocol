const test = require('node:test');
const assert = require('node:assert/strict');
const { AbiCoder, Interface, Wallet, keccak256, toUtf8Bytes, verifyTypedData } = require('ethers');
const { AGENT_ID_BSC, ACTION_INCREMENT, ACTION_TASK_SUBMIT, ACTION_TASK_OWNER_ACCEPT, ACTION_TASK_REVIEW, encodeTaskPayload, typedMandate, encodeExecute, encodeRevoke, normalizeAgenticWalletSignature, verifyReceipt, verifyTaskReceipt, verifyOnchainReceipt } = require('../packages/sdk/index.cjs');

test('SDK publishes official BSC identity and the exact demo action hash', () => {
  assert.equal(AGENT_ID_BSC, '0x60b9262456de011f7d15a54cdd8c48baaa8b022f');
  assert.equal(ACTION_INCREMENT.length, 66);
});

test('SDK builds a chain- and contract-bound typed mandate', () => {
  const data = typedMandate({ issuer: '0x0000000000000000000000000000000000000001' }, 56, '0x0000000000000000000000000000000000000002');
  assert.equal(data.domain.chainId, 56);
  assert.equal(data.domain.verifyingContract, '0x0000000000000000000000000000000000000002');
  assert.equal(data.primaryType, 'Mandate');
  assert.equal(data.types.Mandate.length, 8);
});

test('SDK encodes task handoff payloads and rejects zero identifiers', () => {
  const taskId = keccak256(toUtf8Bytes('task:one'));
  const artifactHash = keccak256(toUtf8Bytes('artifact:one'));
  const payload = encodeTaskPayload(taskId, artifactHash);
  assert.deepEqual(AbiCoder.defaultAbiCoder().decode(['bytes32', 'bytes32'], payload).map((value) => value.toLowerCase()), [taskId, artifactHash]);
  assert.notEqual(ACTION_TASK_SUBMIT, ACTION_TASK_OWNER_ACCEPT);
  assert.notEqual(ACTION_TASK_OWNER_ACCEPT, ACTION_TASK_REVIEW);
  assert.throws(() => encodeTaskPayload(`0x${'00'.repeat(32)}`, artifactHash), /non-zero bytes32/);
});

test('SDK verifies owner acceptance as distinct from independent review', () => {
  const iface = new Interface([
    'event ActionAuthorized(bytes32 indexed mandateId,address indexed issuer,address indexed executor,bytes32 action,bytes32 payloadHash,uint32 useNumber,uint256 counterAfter)',
    'event TaskTransition(bytes32 indexed taskId,uint8 status,uint8 reviewMode,address indexed owner,address contributor,address reviewer,bytes32 artifactHash,bytes32 indexed mandateId)',
  ]);
  const guard = '0x0000000000000000000000000000000000000011';
  const owner = '0x0000000000000000000000000000000000000022';
  const contributor = '0x0000000000000000000000000000000000000033';
  const zero = '0x0000000000000000000000000000000000000000';
  const taskId = `0x${'44'.repeat(32)}`;
  const artifactHash = `0x${'55'.repeat(32)}`;
  const mandateId = `0x${'66'.repeat(32)}`;
  const payloadHash = `0x${'77'.repeat(32)}`;
  const logs = [
    { address: guard, ...iface.encodeEventLog(iface.getEvent('ActionAuthorized'), [mandateId, owner, owner, ACTION_TASK_OWNER_ACCEPT, payloadHash, 1, 2]) },
    { address: guard, ...iface.encodeEventLog(iface.getEvent('TaskTransition'), [taskId, 2, 1, owner, contributor, zero, artifactHash, mandateId]) },
  ];
  const receipt = { status: 1, to: guard, logs, hash: `0x${'88'.repeat(32)}`, blockNumber: 9 };
  const proof = verifyTaskReceipt(receipt, { taskId, artifactHash, status: 'Accepted', reviewMode: 'OwnerAcceptance', owner, contributor, reviewer: zero }, guard);
  assert.equal(proof.verified, true);
  assert.equal(proof.task.reviewMode, 'OwnerAcceptance');
  assert.equal(proof.task.acceptedBy, owner);
  assert.equal(proof.task.reviewer, zero);
  const mismatched = verifyTaskReceipt(receipt, { taskId, artifactHash, status: 'Accepted', reviewMode: 'IndependentReview' }, guard);
  assert.deepEqual(mismatched, { verified: false, reason: 'event_action_mismatch' });
});

test('SDK converts Binance Agentic Wallet split recovery output and verifies its EIP-712 signer', async () => {
  const signer = new Wallet(`0x${'00'.repeat(31)}01`);
  const mandate = { issuer: signer.address, executor: signer.address, action: ACTION_TASK_OWNER_ACCEPT, payloadHash: `0x${'12'.repeat(32)}`, validAfter: 1, expiry: 2, nonce: 3, maxUses: 1 };
  const typed = typedMandate(mandate, 31337, '0x0000000000000000000000000000000000000002');
  const signature = await signer.signTypedData(typed.domain, typed.types, typed.message);
  const recovery = (parseInt(signature.slice(-2), 16) - 27).toString(16).padStart(2, '0');
  const normalized = normalizeAgenticWalletSignature(signature.slice(2, -2), recovery);
  assert.equal(verifyTypedData(typed.domain, typed.types, typed.message, normalized), signer.address);
  assert.throws(() => normalizeAgenticWalletSignature(signature.slice(2, -2)), /needs signatureRecovery/);
  assert.throws(() => normalizeAgenticWalletSignature(signature.slice(2, -2), '02'), /recovery value/);
});

test('SDK encodes an execute call and fails closed when its receipt lacks a successful authorization event', () => {
  const mandate = { issuer: '0x0000000000000000000000000000000000000001', executor: '0x0000000000000000000000000000000000000002', action: ACTION_INCREMENT, payloadHash: '0x' + '11'.repeat(32), validAfter: 1, expiry: 2, nonce: 3, maxUses: 1 };
  const calldata = encodeExecute(mandate, toUtf8Bytes('demo'), '0x1234');
  const iface = new Interface(['function execute((address issuer,address executor,bytes32 action,bytes32 payloadHash,uint64 validAfter,uint64 expiry,uint256 nonce,uint32 maxUses) mandate,bytes payload,bytes signature) returns (bytes32)']);
  assert.equal(iface.parseTransaction({ data: calldata }).name, 'execute');
  const revokeData = encodeRevoke(mandate);
  const revokeInterface = new Interface(['function revoke((address issuer,address executor,bytes32 action,bytes32 payloadHash,uint64 validAfter,uint64 expiry,uint256 nonce,uint32 maxUses) mandate)']);
  assert.equal(revokeInterface.parseTransaction({ data: revokeData }).name, 'revoke');
  assert.deepEqual(verifyReceipt({ status: 0, logs: [] }), { verified: false, reason: 'transaction_not_successful' });
});

test('SDK on-chain receipt verifier fails closed on invalid input and wrong chain', async () => {
  const invalid = await verifyOnchainReceipt({}, 'bad-hash', {});
  assert.deepEqual(invalid, { verified: false, reason: 'invalid_verification_input' });
  const wrongChain = await verifyOnchainReceipt({ getNetwork: async () => ({ chainId: 1n }) }, `0x${'11'.repeat(32)}`, {
    chainId: 56,
    guardAddress: '0x0000000000000000000000000000000000000003',
  });
  assert.deepEqual(wrongChain, { verified: false, reason: 'wrong_chain', actualChainId: '1' });
});
