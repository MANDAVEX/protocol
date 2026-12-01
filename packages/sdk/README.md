# MANDAVEX SDK (early)

This early SDK exposes TypeScript declarations for EIP-712 mandate data, fixed task-payload encoding, execute-call encoding and receipt verification. It does not sign or submit transactions and does not imply a production deployment.

The Guard task workflow uses three distinct action hashes: `ACTION_TASK_SUBMIT`, `ACTION_TASK_OWNER_ACCEPT`, and `ACTION_TASK_REVIEW`. Owner acceptance requires the owner to sign and execute their own mandate; its receipt has `reviewMode: OwnerAcceptance` and no independent reviewer. Independent review requires a third address distinct from owner and contributor; its receipt has `reviewMode: IndependentReview`. `encodeTaskPayload(taskId, artifactHash)` returns the canonical ABI bytes. The owner signs the complete EIP-712 mandate; the SDK holds no signing material.

```js
const { typedMandate, encodeExecute, verifyReceipt, verifyTaskReceipt } = require('./packages/sdk');

const typedData = typedMandate({
  issuer, executor, action, payloadHash,
  validAfter, expiry, nonce, maxUses: 1,
}, 56, guardAddress);

// Sign typedData with an explicitly authorized wallet; display and review all fields first.
const calldata = encodeExecute(typedData.message, payloadBytes, signature);
const checked = verifyReceipt(receipt, { issuer, executor, action, payloadHash }, guardAddress);
const taskProof = verifyTaskReceipt(receipt, {
  taskId, artifactHash, status: 'Accepted', reviewMode: 'IndependentReview',
}, guardAddress);
```

`normalizeAgenticWalletSignature(signature, signatureRecovery)` combines Binance Agentic Wallet's documented signature and recovery fields into an EVM signature. Always validate the recovered EIP-712 issuer before preparing calldata. See `contracts/src/MandavexGuard.sol` for exact checks. The helper is locally tested with EOA fixtures; a live Binance wallet has not been connected.
