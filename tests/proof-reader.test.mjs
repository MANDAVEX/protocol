import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Interface, ZeroAddress, id, keccak256 } from 'ethers';
import sdk from '../packages/sdk/index.cjs';
import { verifyPublicTaskProof } from '../apps/web/proof-reader.js';

const guard = '0x0000000000000000000000000000000000000091';
const owner = '0x0000000000000000000000000000000000000001';
const contributor = '0x0000000000000000000000000000000000000002';
const reviewer = '0x0000000000000000000000000000000000000003';
const hash = id('Crown proof fixture transaction');
const taskId = id('Crown proof fixture task');
const artifactHash = id('Crown proof fixture artifact');
const mandateId = id('Crown proof fixture mandate');
const blockHash = id('Crown proof fixture block');
const deployment = {
  guardAddress: guard, version: 'guard-rc2', chainId: 56,
  runtimeCodeHash: keccak256('0x6000'), deploymentBlock: 99,
  deploymentBlockHash: id('deployment block'), sourceCommit: 'a'.repeat(40),
};
const events = new Interface([
  'event ActionAuthorized(bytes32 indexed mandateId,address indexed issuer,address indexed executor,bytes32 action,bytes32 payloadHash,uint32 useNumber,uint256 counterAfter)',
  'event TaskTransition(bytes32 indexed taskId,uint8 status,uint8 reviewMode,address indexed owner,address contributor,address reviewer,bytes32 artifactHash,bytes32 indexed mandateId)',
]);

function node({ mode = 2, finalized = 103, code = '0x6000', corruptBinding = false, target = guard } = {}) {
  const executor = mode === 2 ? reviewer : owner;
  const action = mode === 2 ? sdk.ACTION_TASK_REVIEW : sdk.ACTION_TASK_OWNER_ACCEPT;
  const auth = events.encodeEventLog('ActionAuthorized', [
    mandateId, owner, executor, action, corruptBinding ? id('wrong commitment') : keccak256(sdk.encodeTaskPayload(taskId, artifactHash)), 1, 2,
  ]);
  const transition = events.encodeEventLog('TaskTransition', [
    taskId, 2, mode, owner, contributor, mode === 2 ? reviewer : ZeroAddress, artifactHash, mandateId,
  ]);
  return {
    getNetwork: async () => ({ chainId: 56n }),
    getTransaction: async () => ({ hash, blockHash, from: executor, to: target, value: 0n, blockNumber: 102, chainId: 56n }),
    getTransactionReceipt: async () => ({
      hash, blockHash, from: executor, to: guard, blockNumber: 102, status: 1,
      logs: [{ address: guard, ...auth }, { address: guard, ...transition }],
    }),
    getCode: async () => code,
    getBlock: async (tag) => {
      if (tag === 'finalized') return { number: finalized, hash: id('finalized') };
      if (tag === 99) return { number: 99, hash: deployment.deploymentBlockHash };
      return { number: 102, hash: blockHash };
    },
  };
}

test('public proof independently agrees on the reviewed task and binds its artifact', async () => {
  const proof = await verifyPublicTaskProof(hash, [deployment], [node(), node()]);
  assert.equal(proof.task.taskId, taskId);
  assert.equal(proof.task.artifactHash, artifactHash);
  assert.equal(proof.task.reviewer, reviewer);
  assert.equal(proof.task.reviewMode, 'IndependentReview');
  const ownerProof = await verifyPublicTaskProof(hash, [deployment], [node({ mode: 1 }), node({ mode: 1 })]);
  assert.equal(ownerProof.task.reviewMode, 'OwnerAcceptance');
  assert.equal(ownerProof.task.reviewer, ZeroAddress);
});

test('public proof rejects unreviewed deployments, stale finality, wrong runtime, and inconsistent receipts', async () => {
  await assert.rejects(verifyPublicTaskProof(hash, [], []), /No reviewed Guard/);
  for (const mismatch of [
    node({ code: '0x6001' }), node({ finalized: 101 }), node({ corruptBinding: true }),
    node({ target: reviewer }), node({ mode: 1 }),
  ]) {
    await assert.rejects(verifyPublicTaskProof(hash, [deployment], [node(), mismatch]), /could not agree/);
  }
});
