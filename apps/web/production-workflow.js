import {
  AbiCoder,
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

const { AGENT_ID_BSC, ACTION_TASK_SUBMIT, ACTION_TASK_OWNER_ACCEPT, ACTION_TASK_REVIEW, encodeExecute, encodeTaskPayload, typedMandate, verifyTaskReceipt } = sdk;
const TASK_ABI = [
  'function execute((address issuer,address executor,bytes32 action,bytes32 payloadHash,uint64 validAfter,uint64 expiry,uint256 nonce,uint32 maxUses) mandate,bytes payload,bytes signature) returns(bytes32)',
  'function tasks(bytes32 taskId) view returns(address owner,address contributor,address reviewer,bytes32 artifactHash,uint8 status,uint8 reviewMode)',
  'function agentId() view returns(address)',
  'function deploymentChainId() view returns(uint256)',
];
const REGISTRY_ABI = ['function balanceOf(address) view returns(uint256)'];
const taskInterface = new Interface(TASK_ABI);
const abi = AbiCoder.defaultAbiCoder();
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

async function createSignedTaskPackage({ signer, executor, taskId, artifactHash, action, now, nonce, guardAddress, chainId = 56 }) {
  const issuer = await signer.getAddress();
  const prepared = makeTaskMandate({ issuer, executor, taskId, artifactHash, action, now, nonce, guardAddress, chainId });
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

async function hashArtifactFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new TypeError('Choose an artifact file to hash locally.');
  return keccak256(new Uint8Array(await file.arrayBuffer()));
}

function validateSignedTaskPackage(taskPackage, config) {
  const verifiedConfig = requireWorkflowConfig(config);
  if (!taskPackage || taskPackage.version !== 1 || !['submit', 'owner-accept', 'independent-review'].includes(taskPackage.action) ||
      Number(taskPackage.chainId) !== Number(verifiedConfig.chainId) || getAddress(taskPackage.guardAddress || '') !== verifiedConfig.guardAddress) {
    throw new Error('Signed package chain, Guard address or version does not match the activated release.');
  }
  if (!NONZERO_BYTES32.test(taskPackage.taskId || '') || !NONZERO_BYTES32.test(taskPackage.artifactHash || '') ||
      typeof taskPackage.payload !== 'string' || typeof taskPackage.signature !== 'string') throw new Error('Signed package fields are malformed.');
  const [decodedTaskId, decodedArtifactHash] = abi.decode(['bytes32', 'bytes32'], taskPackage.payload);
  if (decodedTaskId.toLowerCase() !== taskPackage.taskId.toLowerCase() || decodedArtifactHash.toLowerCase() !== taskPackage.artifactHash.toLowerCase()) {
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
  if (action === 'submit' && (getAddress(issuer) === getAddress(executor) || Number(task.status) !== 0)) throw new Error('Submission needs distinct owner/contributor addresses and a new task ID.');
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
  const [guardCode, registryCode] = await Promise.all([
    provider.getCode(checked.config.guardAddress),
    provider.getCode(checked.config.registryAddress),
  ]);
  if (keccak256(guardCode).toLowerCase() !== checked.config.runtimeCodeHash.toLowerCase()) throw new Error('Live Guard bytecode does not match the verified activation manifest.');
  if (registryCode === '0x') throw new Error('Agent ID registry has no code; identity check fails closed.');
  if (keccak256(registryCode).toLowerCase() !== checked.config.registryCodeHash.toLowerCase()) throw new Error('Agent ID registry bytecode does not match the verified activation manifest.');
  const guard = new Contract(checked.config.guardAddress, TASK_ABI, provider);
  const [configuredRegistry, deployedChainId, issuerBalance, executorBalance, task] = await Promise.all([
    guard.agentId(),
    guard.deploymentChainId(),
    new Contract(checked.config.registryAddress, REGISTRY_ABI, provider).balanceOf(checked.mandate.issuer),
    new Contract(checked.config.registryAddress, REGISTRY_ABI, provider).balanceOf(executor),
    guard.tasks(taskPackage.taskId),
  ]);
  if (getAddress(configuredRegistry) !== checked.config.registryAddress || deployedChainId !== BigInt(checked.config.chainId)) throw new Error('Guard registry or deployment chain does not match the activation manifest.');
  if (issuerBalance === 0n || executorBalance === 0n) throw new Error('Issuer or executor currently has no Agent ID; execution is blocked.');
  const status = Number(task.status);
  if (taskPackage.action === 'submit' && status !== 0) throw new Error('Task ID already exists; submission is blocked.');
  if (taskPackage.action !== 'submit' && (status !== 1 || getAddress(task.owner) !== getAddress(checked.mandate.issuer) ||
      task.artifactHash.toLowerCase() !== taskPackage.artifactHash.toLowerCase())) {
    throw new Error('Current task state, owner or artifact does not match acceptance authority.');
  }
  if (taskPackage.action === 'owner-accept' && executor !== getAddress(task.owner)) {
    throw new Error('Owner acceptance must be executed by the task owner.');
  }
  if (taskPackage.action === 'independent-review' && (executor === getAddress(task.owner) || executor === getAddress(task.contributor))) {
    throw new Error('Independent reviewer must be distinct from both task owner and contributor.');
  }
  const data = encodeExecute(checked.mandate, taskPackage.payload, taskPackage.signature);
  const estimatedGas = await provider.estimateGas({ from: executor, to: checked.config.guardAddress, data, value: 0n });
  const { gasPrice } = await provider.getFeeData();
  if (!gasPrice) throw new Error('Could not estimate the current wallet fee.');
  const gasLimit = (estimatedGas * 120n + 99n) / 100n;
  const maxFeeWei = gasLimit * gasPrice;
  // Use the same parameters presented to the user in the wallet request.
  await onPreview?.({ estimatedGas, gasLimit, gasPrice, maxFeeWei });
  const tx = await signer.sendTransaction({
    to: checked.config.guardAddress, data, value: 0n, chainId: network.chainId, type: 0, gasLimit, gasPrice,
  });
  onSubmitted?.(tx.hash);
  if (getAddress(tx.to) !== checked.config.guardAddress || getAddress(tx.from) !== executor ||
      tx.data.toLowerCase() !== data.toLowerCase() || tx.value !== 0n || tx.chainId !== network.chainId ||
      tx.gasLimit !== gasLimit || tx.gasPrice !== gasPrice) {
    throw new Error(`Wallet returned a different transaction than previewed. Check ${tx.hash} in your wallet before retrying.`);
  }
  const receipt = await tx.wait(1, waitTimeoutMs);
  if (!receipt || receipt.status !== 1) throw new Error('Transaction did not produce a successful receipt.');
  const block = await provider.getBlock(receipt.blockNumber);
  if (!block || block.hash?.toLowerCase() !== receipt.blockHash?.toLowerCase()) throw new Error('Receipt block is not canonical at verification time.');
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

async function mountProductionWorkflow() {
  const output = document.querySelector('#production-status');
  if (!output) return;
  const missionStatus = document.querySelector('#mission-status');
  const prepareButton = document.querySelector('#production-prepare');
  const executeButton = document.querySelector('#production-execute');
  document.querySelector('#production-new-task').addEventListener('click', () => {
    document.querySelector('#production-task-id').value = generateTaskId();
  });
  document.querySelector('#production-artifact-file').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    const target = document.querySelector('#production-artifact-hash');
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
  let config;
  try {
    const response = await fetch(`production-config.json?v=${Date.now()}`);
    if (!response.ok) throw new Error('Release configuration unavailable.');
    config = await response.json();
    requireWorkflowConfig(config);
  } catch (error) {
    output.textContent = 'BLOCKED · No independently reviewed and verified Guard is enabled for production transactions. This interface will not ask your wallet to sign or send.';
    if (missionStatus) missionStatus.textContent = 'Production tasks await a reviewed deployment. Explore the isolated Arena or prepare a starter task.';
    return;
  }
  output.textContent = `READY · BNB Chain 56 · Guard ${config.guardAddress} · verify the exact wallet prompts before approval.`;
  if (missionStatus) missionStatus.textContent = 'Reviewed Guard active on BNB Smart Chain. Check Agent ID before signing a task.';
  document.querySelector('#top .eyebrow').textContent = 'BNB SMART CHAIN · VERIFIED GUARD ACTIVE';
  const networkStatus = document.querySelector('#status > div:first-child');
  networkStatus.querySelector('p').textContent = 'Reviewed Guard active';
  networkStatus.querySelector('small').textContent = `BNB Smart Chain 56 · ${config.guardAddress}`;
  prepareButton.disabled = false;
  executeButton.disabled = false;
  const packageOutput = document.querySelector('#production-package');
  document.querySelector('#production-prepare').addEventListener('click', async () => {
    const button = document.querySelector('#production-prepare');
    button.disabled = true;
    try {
      if (!window.ethereum) throw new Error('No EIP-1193 wallet is available.');
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const action = document.querySelector('#production-action').value;
      const executor = getAddress(document.querySelector('#production-executor').value.trim());
      const taskId = document.querySelector('#production-task-id').value.trim();
      let artifactHash = document.querySelector('#production-artifact-hash').value.trim();
      const artifactFile = document.querySelector('#production-artifact-file').files?.[0];
      if (artifactFile) artifactHash = await hashArtifactFile(artifactFile);
      const currentChainId = Number((await provider.getNetwork()).chainId);
      if (currentChainId !== 56) throw new Error('Switch wallet to BNB Smart Chain (56).');
      await preflightWalletContext({ config, provider, issuer: await signer.getAddress(), executor, action, taskId, artifactHash });
      const signed = await createSignedTaskPackage({ signer, executor, taskId, artifactHash, action, guardAddress: config.guardAddress, chainId: 56 });
      packageOutput.value = JSON.stringify(signed, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2);
      output.textContent = 'Mandate signed. Copy the package to its named executor. The signature is not a transaction and does not guarantee execution.';
    } catch (error) { output.textContent = `Mandate not prepared: ${error.message}`; }
    finally { button.disabled = false; }
  });
  document.querySelector('#production-copy').addEventListener('click', async () => {
    if (!packageOutput.value) return;
    await navigator.clipboard.writeText(packageOutput.value);
    output.textContent = 'Signed package copied. Share it only with its named executor; do not share wallet secrets.';
  });
  document.querySelector('#production-execute').addEventListener('click', async () => {
    const button = document.querySelector('#production-execute');
    button.disabled = true;
    let submittedHash = null;
    try {
      if (!window.ethereum) throw new Error('No EIP-1193 wallet is available.');
      const taskPackage = JSON.parse(packageOutput.value);
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const result = await executeSignedTaskPackage({
        taskPackage, config, provider, signer,
        onPreview: async ({ gasLimit, maxFeeWei }) => {
          output.textContent = `Review the wallet prompt · BSC 56 · ${taskPackage.action} · Guard ${config.guardAddress} · task ${taskPackage.taskId} · artifact ${taskPackage.artifactHash} · gas limit ${gasLimit} · maximum fee ${formatEther(maxFeeWei)} BNB · value 0 BNB.`;
          await new Promise((resolve) => requestAnimationFrame(resolve));
        },
        onSubmitted: (hash) => {
          submittedHash = hash;
          output.textContent = `Wallet returned ${hash}. Waiting for a verified task receipt…`;
        },
      });
      const receiptLink = document.createElement('a');
      receiptLink.className = 'textlink';
      receiptLink.href = `https://bscscan.com/tx/${result.transactionHash}`;
      receiptLink.textContent = 'Open shareable BscScan receipt ↗';
      output.replaceChildren(`VERIFIED ${result.action.toUpperCase()} · block ${result.blockNumber} · ${result.gasUsed} gas. The event binds the task and artifact hash. `, receiptLink);
    } catch (error) {
      output.textContent = submittedHash
        ? `Receipt unverified for ${submittedHash}. ${error.message} Check your wallet before retrying.`
        : `No verified task receipt: ${error.message}`;
    }
    finally { button.disabled = false; }
  });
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
  validateSignedTaskPackage,
};
