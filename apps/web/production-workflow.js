import {
  BrowserProvider,
  Contract,
  Interface,
  formatEther,
  getAddress,
  isAddress,
  keccak256,
  randomBytes,
  verifyTypedData,
} from 'ethers';
import sdk from '../../packages/sdk/index.cjs';
import { fillEvidenceFields, hashArtifactFile, proofUrl } from './proof-reader.js';
export { mountProofExplorer } from './proof-reader.js';

const { AGENT_ID_BSC, ACTION_TASK_SUBMIT, ACTION_TASK_OWNER_ACCEPT, ACTION_TASK_REVIEW, encodeExecute, encodeRevoke, encodeTaskPayload, typedMandate, verifyTaskReceipt } = sdk;
const TASK_ABI = [
  'function execute((address issuer,address executor,bytes32 action,bytes32 payloadHash,uint64 validAfter,uint64 expiry,uint256 nonce,uint32 maxUses) mandate,bytes payload,bytes signature) returns(bytes32)',
  'function tasks(bytes32 taskId) view returns(address owner,address contributor,address reviewer,bytes32 artifactHash,uint8 status,uint8 reviewMode)',
  'function agentId() view returns(address)',
  'function deploymentChainId() view returns(uint256)',
  'function mandateId((address issuer,address executor,bytes32 action,bytes32 payloadHash,uint64 validAfter,uint64 expiry,uint256 nonce,uint32 maxUses)) view returns(bytes32)',
  'event MandateRevoked(bytes32 indexed mandateId,address indexed issuer)',
];
const REGISTRY_ABI = ['function balanceOf(address) view returns(uint256)'];
const taskInterface = new Interface(TASK_ABI);
const NONZERO_BYTES32 = /^0x(?!0{64}$)[0-9a-fA-F]{64}$/;

function actionHash(action) {
  if (action === 'submit') return ACTION_TASK_SUBMIT;
  if (action === 'owner-accept') return ACTION_TASK_OWNER_ACCEPT;
  if (action === 'independent-review') return ACTION_TASK_REVIEW;
  throw new TypeError('Task action must be submit, owner-accept or independent-review.');
}

function requireWorkflowConfig(config) {
  const isolatedTest = config?.environment === 'isolated-test' && Number(config.chainId) === 31337;
  if (!config || config.enabled !== true || (!isolatedTest && Number(config.chainId) !== 56) ||
      !isAddress(config.guardAddress || '') || (!isolatedTest && getAddress(config.registryAddress || '') !== getAddress(AGENT_ID_BSC)) ||
      !/^0x[0-9a-f]{64}$/i.test(config.runtimeCodeHash || '') ||
      !/^0x[0-9a-f]{64}$/i.test(config.registryCodeHash || '')) {
    throw new Error('Production task workflow is disabled until a reviewed, verified Guard deployment is explicitly activated.');
  }
  return { ...config, guardAddress: getAddress(config.guardAddress), registryAddress: getAddress(config.registryAddress) };
}

function makeTaskMandate({ issuer, executor, taskId, artifactHash, action, now = Math.floor(Date.now() / 1000), nonce = BigInt(`0x${BufferlessHex(randomBytes(32))}`), guardAddress, chainId = 56 }) {
  if (!isAddress(issuer || '') || !isAddress(executor || '')) throw new TypeError('Issuer and executor must be wallet addresses.');
  if (!NONZERO_BYTES32.test(taskId || '') || !NONZERO_BYTES32.test(artifactHash || '')) throw new TypeError('Task ID and artifact hash must be nonzero bytes32 values.');
  const actionValue = actionHash(action);
  if (action === 'owner-accept' && getAddress(issuer) !== getAddress(executor)) {
    throw new Error('Owner acceptance requires the task owner to be both issuer and executor.');
  }
  const payload = encodeTaskPayload(taskId, artifactHash);
  const mandate = {
    issuer: getAddress(issuer),
    executor: getAddress(executor),
    action: actionValue,
    payloadHash: keccak256(payload),
    validAfter: BigInt(now - 5),
    expiry: BigInt(now + 595),
    nonce: BigInt(nonce),
    maxUses: 1,
  };
  if (mandate.expiry - mandate.validAfter > 86400n) throw new Error('Mandate lifetime exceeds the Guard’s one-day limit.');
  const typed = typedMandate(mandate, chainId, getAddress(guardAddress));
  return { action, chainId, guardAddress: getAddress(guardAddress), taskId, artifactHash, payload, mandate, typedData: typed };
}

function BufferlessHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function createSignedTaskPackage({ signer, executor, taskId, artifactHash, action, now, nonce, guardAddress, chainId = 56, onPreview }) {
  const issuer = await signer.getAddress();
  const prepared = makeTaskMandate({ issuer, executor, taskId, artifactHash, action, now, nonce, guardAddress, chainId });
  if (chainId === 56 && !onPreview) throw new Error('A production mandate needs an explicit preview.');
  if (onPreview) {
    const approved = await onPreview({ ...prepared.mandate, chainId, guardAddress: prepared.guardAddress, taskId, artifactHash, operation: action });
    if (!approved) throw new Error('Mandate preview cancelled.');
    if (BigInt(Math.floor(Date.now() / 1000)) >= prepared.mandate.expiry) throw new Error('Mandate preview expired. Generate a fresh preview.');
  }
  const signature = await signer.signTypedData(prepared.typedData.domain, prepared.typedData.types, prepared.typedData.message);
  const recovered = verifyTypedData(prepared.typedData.domain, prepared.typedData.types, prepared.typedData.message, signature);
  if (getAddress(recovered) !== getAddress(issuer)) throw new Error('Wallet signature does not recover to the mandate issuer.');
  return {
    version: 1,
    action,
    chainId,
    guardAddress: getAddress(guardAddress),
    taskId,
    artifactHash,
    payload: prepared.payload,
    mandate: Object.fromEntries(Object.entries(prepared.mandate).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value])),
    signature,
  };
}

function generateTaskId() {
  return keccak256(randomBytes(32));
}

function validateSignedTaskPackage(taskPackage, config) {
  const verifiedConfig = requireWorkflowConfig(config);
  if (!taskPackage || taskPackage.version !== 1 || !['submit', 'owner-accept', 'independent-review'].includes(taskPackage.action) ||
      Number(taskPackage.chainId) !== Number(verifiedConfig.chainId) || getAddress(taskPackage.guardAddress || '') !== verifiedConfig.guardAddress) {
    throw new Error('Signed package chain, Guard address or version does not match the activated release.');
  }
  if (!NONZERO_BYTES32.test(taskPackage.taskId || '') || !NONZERO_BYTES32.test(taskPackage.artifactHash || '') ||
      typeof taskPackage.payload !== 'string' || typeof taskPackage.signature !== 'string') throw new Error('Signed package fields are malformed.');
  if (taskPackage.payload.toLowerCase() !== encodeTaskPayload(taskPackage.taskId, taskPackage.artifactHash).toLowerCase()) {
    throw new Error('Payload task ID or artifact hash differs from the package fields.');
  }
  const m = taskPackage.mandate;
  if (!m || !isAddress(m.issuer || '') || !isAddress(m.executor || '') ||
      m.action?.toLowerCase() !== actionHash(taskPackage.action).toLowerCase() ||
      m.payloadHash?.toLowerCase() !== keccak256(taskPackage.payload).toLowerCase() || BigInt(m.maxUses) !== 1n ||
      BigInt(m.expiry) <= BigInt(m.validAfter) || BigInt(m.expiry) - BigInt(m.validAfter) > 86400n) {
    throw new Error('Mandate action, payload scope, use limit or time window is invalid.');
  }
  if (taskPackage.action === 'submit' && getAddress(m.issuer) === getAddress(m.executor)) throw new Error('Submission owner and contributor must be different addresses.');
  if (taskPackage.action === 'owner-accept' && getAddress(m.issuer) !== getAddress(m.executor)) throw new Error('Owner acceptance requires the task owner to be both issuer and executor.');
  const typed = typedMandate(m, taskPackage.chainId, taskPackage.guardAddress);
  const recovered = verifyTypedData(typed.domain, typed.types, typed.message, taskPackage.signature);
  if (getAddress(recovered) !== getAddress(m.issuer)) throw new Error('Mandate signature does not match its issuer.');
  return { config: verifiedConfig, typed, mandate: m };
}

async function preflightWalletContext({ config, provider, issuer, executor, action, taskId, artifactHash }) {
  const checked = requireWorkflowConfig(config);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(checked.chainId)) throw new Error('Switch wallet to BNB Smart Chain (56).');
  const [guardCode, registryCode] = await Promise.all([provider.getCode(checked.guardAddress), provider.getCode(checked.registryAddress)]);
  if (keccak256(guardCode).toLowerCase() !== checked.runtimeCodeHash.toLowerCase()) throw new Error('Live Guard bytecode does not match the verified activation manifest.');
  if (keccak256(registryCode).toLowerCase() !== checked.registryCodeHash.toLowerCase()) throw new Error('Agent ID registry bytecode does not match the verified activation manifest.');
  const guard = new Contract(checked.guardAddress, TASK_ABI, provider);
  const registry = new Contract(checked.registryAddress, REGISTRY_ABI, provider);
  const [configuredRegistry, deployedChainId, issuerBalance, executorBalance, task] = await Promise.all([
    guard.agentId(), guard.deploymentChainId(), registry.balanceOf(issuer), registry.balanceOf(executor), guard.tasks(taskId),
  ]);
  if (getAddress(configuredRegistry) !== checked.registryAddress || deployedChainId !== BigInt(checked.chainId)) throw new Error('Guard registry or deployment chain does not match the activation manifest.');
  if (issuerBalance === 0n || executorBalance === 0n) throw new Error('Issuer or executor currently has no Agent ID; signing is blocked.');
  if (action === 'submit' && getAddress(issuer) === getAddress(executor)) throw new Error('Choose a contributor address distinct from the owner.');
  if (action === 'submit' && Number(task.status) !== 0) throw new Error('This task ID is already in use. The owner can generate a fresh ID and sign a new submission mandate for the same artifact.');
  if (action !== 'submit' && (Number(task.status) !== 1 || getAddress(task.owner) !== getAddress(issuer) ||
      task.artifactHash.toLowerCase() !== artifactHash.toLowerCase())) {
    throw new Error('Acceptance requires the owner’s submitted task and the exact artifact hash.');
  }
  if (action === 'owner-accept' && getAddress(issuer) !== getAddress(executor)) {
    throw new Error('Owner acceptance must be signed and executed by the task owner.');
  }
  if (action === 'independent-review' && (getAddress(issuer) === getAddress(executor) ||
      getAddress(task.contributor) === getAddress(executor))) {
    throw new Error('Independent review requires a reviewer distinct from both owner and contributor.');
  }
  return { checked, task };
}

async function executeSignedTaskPackage({ taskPackage, config, provider, signer, onPreview, onSubmitted, waitTimeoutMs = 120000 }) {
  const checked = validateSignedTaskPackage(taskPackage, config);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(checked.config.chainId)) throw new Error('Connected wallet/provider is on the wrong chain.');
  const executor = getAddress(await signer.getAddress());
  if (executor !== getAddress(checked.mandate.executor)) throw new Error('Connected wallet is not the mandate’s named executor.');
  const latestBlock = await provider.getBlock('latest');
  if (!latestBlock || BigInt(latestBlock.timestamp) < BigInt(checked.mandate.validAfter) || BigInt(latestBlock.timestamp) >= BigInt(checked.mandate.expiry)) {
    throw new Error('Mandate is not currently inside its signed time window.');
  }
  const { task } = await preflightWalletContext({
    config, provider, issuer: checked.mandate.issuer, executor, action: taskPackage.action,
    taskId: taskPackage.taskId, artifactHash: taskPackage.artifactHash,
  });
  const data = encodeExecute(checked.mandate, taskPackage.payload, taskPackage.signature);
  const { receipt, block, maxFeeWei } = await sendWalletWrite({
    provider, signer, chainId: network.chainId, from: executor, to: checked.config.guardAddress,
    data, onPreview, onSubmitted, waitTimeoutMs, expiry: checked.mandate.expiry,
  });
  const expectedTask = {
    taskId: taskPackage.taskId,
    artifactHash: taskPackage.artifactHash,
    status: taskPackage.action === 'submit' ? 'Submitted' : 'Accepted',
    reviewMode: taskPackage.action === 'submit' ? 'None' : taskPackage.action === 'owner-accept' ? 'OwnerAcceptance' : 'IndependentReview',
    owner: checked.mandate.issuer,
    ...(taskPackage.action === 'submit' ? { contributor: executor }
      : { contributor: getAddress(task.contributor), reviewer: taskPackage.action === 'owner-accept' ? '0x0000000000000000000000000000000000000000' : executor }),
  };
  const evidence = verifyTaskReceipt(receipt, expectedTask, checked.config.guardAddress);
  if (!evidence.verified) throw new Error(`Receipt failed task verification: ${evidence.reason}`);
  return {
    verified: true,
    action: taskPackage.action,
    transactionHash: receipt.hash,
    blockNumber: receipt.blockNumber,
    blockHash: block.hash,
    guardAddress: checked.config.guardAddress,
    chainId: Number(network.chainId),
    gasUsed: receipt.gasUsed.toString(),
    estimatedMaxFeeWei: maxFeeWei.toString(),
    task: evidence.task,
  };
}

async function sendWalletWrite({ provider, signer, chainId, from, to, data, onPreview, onSubmitted, waitTimeoutMs, expiry }) {
  const [estimatedGas, { gasPrice }] = await Promise.all([
    provider.estimateGas({ from, to, data, value: 0n }),
    provider.getFeeData(),
  ]);
  if (!gasPrice) throw new Error('Could not estimate the current wallet fee.');
  const gasLimit = (estimatedGas * 120n + 99n) / 100n;
  const maxFeeWei = gasLimit * gasPrice;
  if (chainId === 56n && !onPreview) throw new Error('A production wallet request needs an explicit preview.');
  if (onPreview && await onPreview({ chainId, from, to, data, estimatedGas, gasLimit, gasPrice, maxFeeWei }) !== true) {
    throw new Error('Transaction preview cancelled.');
  }
  if ((await provider.getNetwork()).chainId !== chainId) throw new Error('The wallet network changed during preview.');
  if (expiry !== undefined) {
    const block = await provider.getBlock('latest');
    if (!block || BigInt(block.timestamp) >= BigInt(expiry)) throw new Error('The signed time window ended during preview.');
  }
  const tx = await signer.sendTransaction({ to, data, value: 0n, chainId, type: 0, gasLimit, gasPrice });
  onSubmitted?.(tx.hash);
  if (!tx.to || getAddress(tx.to) !== to || getAddress(tx.from) !== from ||
      tx.data.toLowerCase() !== data.toLowerCase() || tx.value !== 0n || tx.chainId !== chainId ||
      tx.gasLimit !== gasLimit || tx.gasPrice !== gasPrice) {
    throw new Error(`Wallet returned a different transaction than previewed. Check ${tx.hash} in your wallet before retrying.`);
  }
  const receipt = await tx.wait(1, waitTimeoutMs);
  if (!receipt || receipt.status !== 1 || receipt.hash !== tx.hash) throw new Error('Transaction did not produce the expected successful receipt.');
  const block = await provider.getBlock(receipt.blockNumber);
  if (!block || block.hash?.toLowerCase() !== receipt.blockHash?.toLowerCase()) throw new Error('Receipt block is not canonical at verification time.');
  return { receipt, block, maxFeeWei };
}

async function revokeSignedTaskPackage({ taskPackage, config, provider, signer, onPreview, onSubmitted }) {
  const checked = validateSignedTaskPackage(taskPackage, config);
  const signerAddress = getAddress(await signer.getAddress());
  const network = await provider.getNetwork();
  const to = checked.config.guardAddress;
  if (signerAddress !== getAddress(checked.mandate.issuer) || network.chainId !== BigInt(checked.config.chainId)) {
    throw new Error('Use the mandate issuer account on the Guard chain to revoke.');
  }
  if (keccak256(await provider.getCode(to)).toLowerCase() !== checked.config.runtimeCodeHash.toLowerCase()) {
    throw new Error('Live Guard bytecode does not match the reviewed deployment.');
  }
  const guard = new Contract(to, TASK_ABI, provider);
  const mandateId = await guard.mandateId(checked.mandate);
  const data = encodeRevoke(checked.mandate);
  const { receipt } = await sendWalletWrite({
    provider, signer, chainId: network.chainId, from: signerAddress, to, data,
    onPreview: onPreview && ((fields) => onPreview({ ...fields, mandateId })),
    onSubmitted, waitTimeoutMs: 120000,
  });
  const event = receipt.logs.some((log) => {
    if (log.address.toLowerCase() !== to.toLowerCase()) return false;
    try {
      const parsed = taskInterface.parseLog(log);
      return parsed?.name === 'MandateRevoked' && parsed.args.mandateId === mandateId && getAddress(parsed.args.issuer) === signerAddress;
    } catch { return false; }
  });
  if (!event) throw new Error('The receipt did not contain the expected revocation.');
  return { transactionHash: receipt.hash, mandateId, blockNumber: receipt.blockNumber };
}

const operations = {
  submit: 'Submit artifact',
  'owner-accept': 'Owner acceptance',
  'independent-review': 'Independent review',
};

function showApprovalPreview(title, fields) {
  const dialog = document.querySelector('#wallet-preview');
  if (dialog.open) throw new Error('Finish the current wallet preview first.');
  document.querySelector('#preview-title').textContent = title;
  fillEvidenceFields(document.querySelector('#preview-fields'), fields);
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'continue'), { once: true });
  });
}

function transactionPreview(title, fields, scope) {
  return showApprovalPreview(title, [
    ...scope,
    ['Chain', 'BNB Smart Chain · ' + fields.chainId],
    ['Sender', fields.from],
    ['Guard', fields.to],
    ['Value', '0 BNB'],
    ['Gas limit', fields.gasLimit],
    ['Gas price (wei)', fields.gasPrice],
    ['Maximum network fee', formatEther(fields.maxFeeWei) + ' BNB'],
    ['Calldata hash', keccak256(fields.data)],
    ['Calldata', fields.data],
  ]);
}

function mountProductionWorkflow(config) {
  const $ = (selector) => document.querySelector(selector);
  const output = $('#production-status');
  const mission = $('#mission-status');
  const formChecks = ['#production-prepare', '#production-execute', '#production-revoke'].map($);
  $('#production-new-task').addEventListener('click', () => {
    $('#production-task-id').value = generateTaskId();
  });
  $('#production-artifact-file').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    const target = $('#production-artifact-hash');
    target.setCustomValidity('');
    if (!file) return;
    try {
      const hash = await hashArtifactFile(file);
      if (input.files?.[0] === file) target.value = hash;
    } catch {
      target.setCustomValidity('Could not hash this file. Try another file or enter the hash.');
      target.reportValidity();
    }
  });

  const packageOutput = $('#production-package');
  $('#production-copy').addEventListener('click', async () => {
    if (!packageOutput.value.trim()) return;
    try {
      await navigator.clipboard.writeText(packageOutput.value);
      output.textContent = 'Package copied. Share it with the named executor.';
    } catch {
      output.textContent = 'Clipboard unavailable. Select and copy the package text.';
      packageOutput.select();
    }
  });

  let checked;
  try {
    checked = requireWorkflowConfig(config);
  } catch {
    output.textContent = 'BLOCKED · Signing and execution open after a verified Guard is activated.';
    $('#guard-state').textContent = 'Guard verification pending';
    mission.textContent = 'Production tasks open after the Guard is deployed and verified.';
    if (config?.proofDeployments?.length) {
      $('#guard-state').textContent = 'Verified Guard · read only';
      mission.textContent = 'Existing receipts are available in Proof Explorer.';
    }
    return;
  }

  $('#guard-state').textContent = 'Verified Guard active';
  mission.textContent = 'BNB Smart Chain · ' + checked.guardAddress +
    (config.independentHumanReview === false ? ' · Public artifacts only. Independent human review pending.' : '');
  const guardLink = $('#guard-link');
  guardLink.href = 'https://bscscan.com/address/' + checked.guardAddress + '#code';
  guardLink.hidden = false;
  output.textContent = 'READY · BNB Chain 56 · Review the scope and fee before approving in your wallet.';
  for (const button of formChecks) button.disabled = false;

  const runWalletAction = (action) => async () => {
    for (const button of formChecks) button.disabled = true;
    try {
      if (!window.ethereum) throw new Error('Connect a browser wallet to continue.');
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      await action(provider, signer);
    } catch (error) {
      output.textContent = error.message || 'The wallet action could not be completed.';
    } finally {
      for (const button of formChecks) button.disabled = false;
    }
  };

  $('#production-prepare').addEventListener('click', runWalletAction(async (provider, signer) => {
    const action = $('#production-action').value;
    const issuer = await signer.getAddress();
    const enteredExecutor = $('#production-executor').value.trim();
    const executor = getAddress(enteredExecutor || (action === 'owner-accept' ? issuer : ''));
    const taskId = $('#production-task-id').value.trim();
    let artifactHash = $('#production-artifact-hash').value.trim();
    const artifactFile = $('#production-artifact-file').files?.[0];
    if (artifactFile) artifactHash = await hashArtifactFile(artifactFile);
    await preflightWalletContext({ config, provider, issuer, executor, action, taskId, artifactHash });
    const signed = await createSignedTaskPackage({
      signer, executor, taskId, artifactHash, action, guardAddress: checked.guardAddress, chainId: checked.chainId,
      onPreview: async (m) => {
        const approved = await showApprovalPreview('Review EIP-712 mandate', [
          ['Domain', 'MANDAVEX · version 1'],
          ['Chain', 'BNB Smart Chain · ' + m.chainId],
          ['Guard', m.guardAddress],
          ['Operation', operations[m.operation]],
          ['Action selector', m.action],
          ['Owner', m.issuer],
          ['Executor', m.executor],
          ['Task ID', m.taskId],
          ['Artifact hash', m.artifactHash],
          ['Signed payload hash', m.payloadHash],
          ['Valid after', new Date(Number(m.validAfter) * 1000).toISOString()],
          ['Expires at', new Date(Number(m.expiry) * 1000).toISOString()],
          ['Nonce', m.nonce],
          ['Maximum uses', m.maxUses],
        ]);
        if (approved && (await provider.getNetwork()).chainId !== BigInt(checked.chainId)) {
          throw new Error('The wallet network changed during preview.');
        }
        return approved;
      },
    });
    packageOutput.value = JSON.stringify(signed, null, 2);
    output.textContent = 'Mandate signed. Give the package to the named executor. The executor approves a separate transaction.';
  }));

  function runPackageAction(action) {
    return runWalletAction(async (provider, signer) => {
      const taskPackage = JSON.parse(packageOutput.value);
      let submittedHash;
      try {
        const result = await action({
          taskPackage, config, provider, signer,
          onPreview: (fields) => transactionPreview(
            fields.mandateId ? 'Review mandate revocation' : 'Review task execution',
            fields,
            [
              ['Operation', fields.mandateId ? 'Revoke mandate' : operations[taskPackage.action]],
              ['Task ID', taskPackage.taskId],
              ['Artifact hash', taskPackage.artifactHash],
              ...(fields.mandateId ? [['Mandate ID', fields.mandateId]] : []),
            ],
          ),
          onSubmitted: (hash) => {
            submittedHash = hash;
            output.textContent = 'Wallet returned ' + hash + '. Checking the receipt…';
          },
        });
        const link = document.createElement('a');
        link.className = 'textlink';
        if (result.task) {
          link.href = proofUrl(result.transactionHash);
          link.textContent = 'Verify and share the finalized task receipt ↗';
          output.replaceChildren('Task receipt observed at block ' + result.blockNumber + '. ', link);
        } else {
          link.href = 'https://bscscan.com/tx/' + result.transactionHash;
          link.textContent = 'View revocation receipt ↗';
          output.replaceChildren('Mandate revocation observed at block ' + result.blockNumber + '. ', link);
        }
      } catch (error) {
        if (!submittedHash) throw error;
        output.textContent = 'Check transaction ' + submittedHash + ' before retrying. ' + error.message;
      }
    });
  }

  $('#production-execute').addEventListener('click', runPackageAction(executeSignedTaskPackage));
  $('#production-revoke').addEventListener('click', runPackageAction(revokeSignedTaskPackage));
}


export {
  createSignedTaskPackage,
  executeSignedTaskPackage,
  generateTaskId,
  hashArtifactFile,
  makeTaskMandate,
  mountProductionWorkflow,
  preflightWalletContext,
  requireWorkflowConfig,
  revokeSignedTaskPackage,
  validateSignedTaskPackage,
};
