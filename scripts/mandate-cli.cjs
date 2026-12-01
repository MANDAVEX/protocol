const fs = require('node:fs');
const path = require('node:path');
const { getAddress, keccak256, toUtf8Bytes, verifyTypedData } = require('ethers');
const { ACTION_INCREMENT, ACTION_TASK_SUBMIT, ACTION_TASK_OWNER_ACCEPT, ACTION_TASK_REVIEW, encodeTaskPayload, typedMandate, encodeExecute, encodeRevoke, normalizeAgenticWalletSignature } = require('../packages/sdk/index.cjs');
const { isVerifiedDeployment } = require('./verified-deployment.cjs');

function requireTaskTarget(chainId, guard) {
  if (chainId === 31337) return;
  const manifest = require('../deployments/manifest.json');
  if (chainId !== 56 || !isVerifiedDeployment(manifest) ||
      getAddress(manifest.network.mandavexGuard) !== getAddress(guard)) {
    throw new Error('Mainnet mandate preparation is blocked until the requested Guard matches a deployed, reviewed manifest');
  }
}

function parseArgs(args) {
  const out = { command: args[0] };
  for (let i = 1; i < args.length; i++) {
    if (!args[i].startsWith('--') || !args[i + 1]) throw new Error(`Expected --name value near ${args[i]}`);
    out[args[i].slice(2)] = args[++i];
  }
  return out;
}

function run(args = process.argv.slice(2)) {
  const opts = parseArgs(args);
  if (opts.command === 'finalize-baw') {
    if (!opts.prepared || !opts.signature || opts['signature-recovery'] === undefined) {
      throw new Error('Usage: node scripts/mandate-cli.cjs finalize-baw --prepared PREPARATION.json --signature HEX --signature-recovery 00|01');
    }
    const prepared = JSON.parse(fs.readFileSync(path.resolve(opts.prepared), 'utf8'));
    const draft = prepared.taskPackageDraft;
    const typed = prepared.typedData;
    const expectedAction = { submit: ACTION_TASK_SUBMIT, 'owner-accept': ACTION_TASK_OWNER_ACCEPT, 'independent-review': ACTION_TASK_REVIEW }[draft?.action];
    const taskPayload = draft ? encodeTaskPayload(draft.taskId || '', draft.artifactHash || '') : '';
    if (!draft || !typed || typed.domain?.chainId !== draft.chainId ||
        getAddress(typed.domain?.verifyingContract || '') !== getAddress(draft.guardAddress || '') ||
        !expectedAction || typed.message?.action?.toLowerCase() !== expectedAction.toLowerCase() ||
        typed.message?.issuer?.toLowerCase() !== draft.mandate?.issuer?.toLowerCase() ||
        typed.message?.executor?.toLowerCase() !== draft.mandate?.executor?.toLowerCase() ||
        Object.keys(draft.mandate).some((key) => String(typed.message?.[key]).toLowerCase() !== String(draft.mandate[key]).toLowerCase()) ||
        taskPayload.toLowerCase() !== String(draft.payload).toLowerCase() ||
        typed.message?.payloadHash?.toLowerCase() !== keccak256(draft.payload).toLowerCase()) {
      throw new Error('Prepared task package and EIP-712 mandate are inconsistent.');
    }
    requireTaskTarget(draft.chainId, draft.guardAddress);
    const canonical = typedMandate(draft.mandate, draft.chainId, draft.guardAddress);
    const signature = normalizeAgenticWalletSignature(opts.signature, opts['signature-recovery']);
    const recovered = getAddress(verifyTypedData(canonical.domain, canonical.types, canonical.message, signature));
    if (recovered !== getAddress(draft.mandate.issuer)) throw new Error('Agentic Wallet signature does not recover to the prepared mandate issuer.');
    const calldata = encodeExecute(typed.message, draft.payload, signature);
    process.stdout.write(`${JSON.stringify({
      status: 'EIP-712 SIGNATURE VERIFIED · NOT SENT',
      taskPackage: { ...draft, mandate: typed.message, signature },
      bawContractCall: { binanceChainId: String(draft.chainId), from: typed.message.executor, to: draft.guardAddress, value: '0', inputData: calldata },
      revokeCalldata: encodeRevoke(typed.message),
    }, null, 2)}\n`);
    return;
  }
  if (opts.command !== 'prepare') throw new Error('Usage: node scripts/mandate-cli.cjs prepare ... | finalize-baw --prepared PREPARATION.json --signature HEX --signature-recovery 00|01');
  const chainId = Number(opts.chain);
  if (![56, 31337].includes(chainId)) throw new Error('Only BNB Chain (56) or isolated local demo (31337) typed data can be prepared');
  const issuer = getAddress(opts.issuer || '');
  const executor = getAddress(opts.executor || '');
  const guard = getAddress(opts.guard || '');
  requireTaskTarget(chainId, guard);
  const now = Math.floor(Date.now() / 1000);
  const expiry = BigInt(opts.expiry || 0);
  const nonce = BigInt(opts.nonce || -1);
  if (expiry <= BigInt(now) || expiry > BigInt(now + 86400)) throw new Error('Expiry must be in the next 24 hours');
  if (nonce < 0n) throw new Error('A fresh non-negative nonce is required');
  const selectedAction = opts.action || 'increment';
  let action;
  let payload;
  if (selectedAction === 'increment') {
    action = ACTION_INCREMENT;
    payload = toUtf8Bytes(opts.payload || 'add one to my test counter');
  } else if (['submit-task', 'owner-accept-task', 'review-task'].includes(selectedAction)) {
    action = selectedAction === 'submit-task' ? ACTION_TASK_SUBMIT
      : selectedAction === 'owner-accept-task' ? ACTION_TASK_OWNER_ACCEPT : ACTION_TASK_REVIEW;
    if (selectedAction === 'submit-task' && issuer === executor) {
      throw new Error('Task owner and contributor must use distinct addresses.');
    }
    if (selectedAction === 'owner-accept-task' && issuer.toLowerCase() !== executor.toLowerCase()) {
      throw new Error('Owner acceptance requires the task owner to be both issuer and executor.');
    }
    if (selectedAction === 'review-task' && issuer.toLowerCase() === executor.toLowerCase()) {
      throw new Error('Independent review requires a reviewer distinct from the task owner.');
    }
    payload = Buffer.from(encodeTaskPayload(opts['task-id'] || '', opts['artifact-hash'] || '').slice(2), 'hex');
  } else throw new Error('action must be increment, submit-task, owner-accept-task, or review-task');
  const mandate = { issuer, executor, action, payloadHash: keccak256(payload), validAfter: BigInt(now), expiry, nonce, maxUses: 1 };
  const message = typedMandate(mandate, chainId, guard);
  const agenticWalletSignRequestJson = JSON.stringify({
    method: 'eth_signTypedData_v4',
    params: [issuer, JSON.stringify(message, (_, value) => typeof value === 'bigint' ? value.toString() : value)],
  });
  const calldata = encodeExecute(mandate, payload, '0x');
  const taskAction = selectedAction === 'submit-task' ? 'submit' : selectedAction === 'owner-accept-task' ? 'owner-accept' : selectedAction === 'review-task' ? 'independent-review' : null;
  const taskPackageDraft = taskAction ? {
    version: 1, action: taskAction, chainId, guardAddress: guard,
    taskId: opts['task-id'], artifactHash: opts['artifact-hash'], payload: `0x${Buffer.from(payload).toString('hex')}`,
    mandate: Object.fromEntries(Object.entries(mandate).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value])),
  } : null;
  process.stdout.write(`${JSON.stringify({ status: 'PREPARATION ONLY · NOT SIGNED · NOT SENT', chainId, guard, action: selectedAction, payload: `0x${Buffer.from(payload).toString('hex')}`, typedData: message, agenticWalletSignRequestJson, taskPackageDraft, unsignedExecuteCalldataTemplate: calldata, unsignedRevokeCalldataTemplate: encodeRevoke(mandate) }, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2)}\n`);
}

if (require.main === module) {
  try { run(); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
module.exports = { run };
