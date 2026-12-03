'use strict';

const $ = (id) => document.getElementById(id);
const NETWORKS = { 56: 'BNB Smart Chain', 97: 'BSC Testnet', 31337: 'Local validation' };
const PROFILES = ['Owner acceptance', 'Designated reviewer', 'Two designated reviewers', 'Hybrid release'];
const STATES = ['Unavailable', 'Created', 'Assigned', 'Active', 'Submitted', 'Revision requested', 'Accepted', 'Rejected', 'Cancelled', 'Expired'];
const DECISIONS = ['', 'Accept artifact', 'Request a revision', 'Reject artifact'];
const OPERATIONS = ['', 'Activate task', 'Submit artifact', 'Issue release ticket'];
const WALLET_BUTTONS = ['task-preview', 'grant-preview'];
const ZERO_HASH = '0x' + '0'.repeat(64);
const ZERO_ADDRESS = '0x' + '0'.repeat(40);
const PUBLIC_RPC = ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed-public.bnbchain.org'];
const BLOCK_EVENTS = new Set(['TaskCreated', 'ContributorAssigned', 'TaskTransition', 'TaskReview', 'AuthorizationConsumed', 'AuthorizationRevoked', 'AuthorizationEpochChanged', 'ReleaseTicketIssued']);
const model = { config: null, api: null, wallet: null, task: null, proof: null, gateway: null, pending: false };

function notice(target, message, variant = '') {
  const node = $(target);
  node.textContent = message;
  node.toggleAttribute('data-error', variant === 'error');
  node.toggleAttribute('data-success', variant === 'success');
}

function shorten(input) {
  return input ? input.slice(0, 8) + '…' + input.slice(-6) : '—';
}

function rpcError(error) {
  const reason = error?.shortMessage ?? error?.reason ?? error?.message ?? String(error);
  if ([4001, 'ACTION_REJECTED'].includes(error?.code)) return 'The wallet request was declined.';
  if (error?.code === 'INSUFFICIENT_FUNDS') return 'The connected wallet has insufficient native currency for this transaction.';
  const reasons = {
    ACTIVE_KEY_EPOCH_REQUIRED: 'The signed request does not match the active enrolled key.',
    ACCEPTED_HYBRID_TASK_REQUIRED: 'The linked task has not cleared the required hybrid review.',
    STAGED_ARTIFACT_UNAVAILABLE: 'The release artifact has not been staged or is unavailable.',
    STAGED_ARTIFACT_COMMITMENT_MISMATCH: 'The staged artifact does not match the approved SHA-256 commitment.',
    LIVE_AGENT_ID_REQUIRED: 'Current Agent ID verification failed for this action.',
    IDENTITY_UNAVAILABLE: 'Finalized registry data is temporarily unavailable.',
    RATE_LIMIT: 'Too many requests. Try again in a minute.',
    NO_PUBLICATION: 'No artifact is published for this task and revision.',
    REQUEST_REJECTED: 'The service rejected the request. Check the signed message and try again.',
  };
  if (Object.hasOwn(reasons, reason)) return reasons[reason];
  const revertData = error?.data ?? error?.info?.error?.data;
  if (typeof revertData === 'string' && model.api) {
    try {
      const details = model.api.parseError(revertData);
      if (details) return 'The authority declined the action (' + details.name + '). Check the wallet role, task lifecycle, and Agent ID.';
    } catch { /* An undecodable error falls back to the plain message. */ }
  }
  return String(reason).replace(/\s+/g, ' ').slice(0, 270);
}

async function request(path, body) {
  const options = { cache: 'no-store' };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch('./' + path, options);
  const content = response.headers.get('content-type') ?? '';
  if (!content.includes('application/json')) throw new Error('Service unavailable (' + response.status + ').');
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error ?? data?.message ?? 'Request rejected (' + response.status + ').');
  return data;
}

function records(node, pairs) {
  const list = document.createDocumentFragment();
  for (const [name, value] of pairs) {
    const title = document.createElement('dt');
    title.textContent = name;
    const detail = document.createElement('dd');
    detail.textContent = String(value ?? '—');
    list.append(title, detail);
  }
  node.replaceChildren(list);
}

function exportJson(filename, body) {
  const blob = new Blob([JSON.stringify(body, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function functionExists(name) {
  try { return Boolean(model.api?.getFunction(name)); } catch { return false; }
}

async function review({ title, description, pairs, action = 'Continue to wallet' }) {
  const dialog = $('review-dialog');
  if (dialog.open) return false;
  $('review-heading').textContent = title;
  $('review-notice').textContent = description;
  $('review-confirm').textContent = action;
  records($('review-fields'), pairs);
  dialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal();
  });
}

function configured() {
  return Boolean(model.config?.deployed && model.config.contractAddress && model.api);
}

async function chainProvider(needSigner = false) {
  if (!configured()) throw new Error('A verified V2 deployment is required for this action.');
  if (!needSigner && model.config.staticHosting) {
    for (const url of PUBLIC_RPC) {
      const provider = publicProvider(url);
      try {
        const [chain, code] = await Promise.all([
          provider.send('eth_chainId', []), provider.getCode(model.config.contractAddress),
        ]);
        if (Number(chain) === 56 && ethers.keccak256(code) === model.config.runtimeCodeHash) {
          return { provider, contract: new ethers.Contract(model.config.contractAddress, model.config.abi, provider) };
        }
      } catch { /* Try the other pinned endpoint. */ }
    }
    throw new Error('No public provider could confirm the deployed authority.');
  }
  if (!window.ethereum || !window.ethers) throw new Error('Open this workspace in a browser with an EVM wallet.');
  const chain = Number(BigInt(await window.ethereum.request({ method: 'eth_chainId' })));
  if (chain !== model.config.chainId) throw new Error('Select ' + model.config.networkName + ' (chain ' + model.config.chainId + ') in your wallet.');
  const provider = new ethers.BrowserProvider(window.ethereum);
  const code = await provider.getCode(model.config.contractAddress);
  if (code === '0x') throw new Error('The authority contract has no bytecode on this network.');
  if (model.config.chainId === 56 && !ethers.isHexString(model.config.runtimeCodeHash, 32)) throw new Error('Production requires a pinned runtime bytecode hash.');
  if (model.config.runtimeCodeHash && ethers.keccak256(code).toLowerCase() !== model.config.runtimeCodeHash.toLowerCase()) {
    throw new Error('The deployed bytecode differs from the release manifest.');
  }
  const contract = new ethers.Contract(model.config.contractAddress, model.config.abi, provider);
  if (!needSigner) return { provider, contract };
  const [active] = await window.ethereum.request({ method: 'eth_accounts' });
  if (!active || !model.wallet || ethers.getAddress(active) !== model.wallet) {
    throw new Error('The active wallet changed. Reconnect and review the action again.');
  }
  return { provider, contract, signer: await provider.getSigner(active), actor: ethers.getAddress(active) };
}

function publicProvider(url) {
  const request = new ethers.FetchRequest(url);
  request.timeout = 9000;
  return new ethers.JsonRpcProvider(request, 56, { staticNetwork: true, batchMaxCount: 1 });
}

async function publicIdentity(address) {
  const providers = PUBLIC_RPC.map(publicProvider);
  try {
    const heads = await Promise.all(providers.map(async (provider) => {
      const [chain, head] = await Promise.all([
        provider.send('eth_chainId', []), provider.send('eth_getBlockByNumber', ['finalized', false]),
      ]);
      if (Number(chain) !== 56 || !head?.number) throw new Error('Finalized BNB Chain unavailable.');
      return Number(head.number);
    }));
    const block = Math.min(...heads);
    const tag = ethers.toQuantity(block);
    const observed = await Promise.all(providers.map(async (provider) => {
      const registry = new ethers.Contract(model.config.registryAddress, ['function balanceOf(address) view returns (uint256)'], provider);
      const [anchor, code, balance] = await Promise.all([
        provider.send('eth_getBlockByNumber', [tag, false]), provider.getCode(registry.target, tag),
        registry.balanceOf(address, { blockTag: tag }),
      ]);
      if (!ethers.isHexString(anchor?.hash, 32) || ethers.keccak256(code) !== model.config.registryCodeHash ||
          Math.abs(Date.now() / 1000 - Number(anchor.timestamp)) > 120) throw new Error('Registry or finalized block verification failed.');
      return { hash: anchor.hash, balance };
    }));
    if (observed[0].hash !== observed[1].hash || observed[0].balance !== observed[1].balance) {
      throw new Error('Public providers disagreed on Agent ID.');
    }
    return { agentId: observed[0].balance > 0n, block };
  } finally { for (const provider of providers) provider.destroy(); }
}

function applyWalletState() {
  const capable = configured() && Boolean(window.ethereum);
  const readable = configured() && (capable || model.config.staticHosting);
  $('wallet-connect').disabled = !capable || model.pending;
  $('inspect-task').disabled = !readable || !functionExists('inspectTask');
  $('proof-check').disabled = !readable;
  $('identity-check').disabled = !window.ethers || !model.config;
  $('task-action').disabled = !model.api;
  $('wallet-connect').firstChild.textContent = model.wallet ? shorten(model.wallet) + ' ' : 'Connect wallet ';
  $('wallet-status').textContent = model.wallet ? shorten(model.wallet) : 'Disconnected';
  for (const id of WALLET_BUTTONS) $(id).disabled = !capable || !model.wallet || model.pending;
  for (const id of ['grant-submit-form', 'grant-manage-form']) {
    $(id).querySelector('button').disabled = !capable || !model.wallet || model.pending;
  }
}

async function connectWallet() {
  if (!configured() || !window.ethereum) return;
  try {
    const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    model.wallet = accounts[0] ? ethers.getAddress(accounts[0]) : null;
    if (model.wallet) $('identity-address').value = model.wallet;
    const chain = Number(BigInt(await window.ethereum.request({ method: 'eth_chainId' })));
    if (chain !== model.config.chainId) {
      notice('task-feedback', 'Wallet connected. Select ' + model.config.networkName + ' to continue.', 'error');
    } else {
      notice('task-feedback', model.wallet ? 'Wallet connected.' : 'No wallet account is available.');
    }
  } catch (error) {
    notice('task-feedback', rpcError(error), 'error');
  }
  applyWalletState();
}

function updateAccount(accounts) {
  const previous = model.wallet;
  model.wallet = accounts[0] && window.ethers ? ethers.getAddress(accounts[0]) : null;
  if (model.wallet && $('identity-address').value === previous) $('identity-address').value = model.wallet;
  applyWalletState();
}
$('wallet-connect').addEventListener('click', connectWallet);
if (window.ethereum?.on) {
  window.ethereum.on('accountsChanged', updateAccount);
  window.ethereum.on('chainChanged', () => {
    model.task = null;
    $('task-record').hidden = true;
    $('proof-record').hidden = true;
    applyWalletState();
    if (model.wallet) notice('task-feedback', 'The wallet network changed. Verify the network before continuing.');
  });
}

async function work(feedback, action) {
  if (model.pending) return;
  model.pending = true;
  applyWalletState();
  try { await action(); }
  catch (error) { notice(feedback, rpcError(error), 'error'); }
  finally {
    model.pending = false;
    applyWalletState();
  }
}

function dateInput(minutesAhead) {
  const now = new Date(Date.now() + minutesAhead * 60_000);
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function hash(value, label = 'Value') {
  const trimmed = value.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(trimmed)) throw new Error(label + ' must be a 32-byte hex value beginning with 0x.');
  return trimmed.toLowerCase();
}

function uint(value, label) {
  if (!/^\d+$/.test(value)) throw new Error(label + ' must be a whole non-negative number.');
  return BigInt(value);
}

function timestamp(value) {
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) throw new Error('Choose a valid deadline.');
  return BigInt(Math.floor(ms / 1000));
}

function addressed(value, label) {
  try { return ethers.getAddress(value.trim()); }
  catch { throw new Error(label + ' must be a valid EVM address.'); }
}

function makeField(container, prefix, desc) {
  const id = prefix + '-' + desc.name;
  const wrapper = document.createElement('div');
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = desc.label;
  const input = document.createElement(desc.options ? 'select' : 'input');
  input.id = id;
  input.name = desc.name;
  input.required = !desc.optional;
  if (desc.options) {
    for (const [value, text] of desc.options) input.add(new Option(text, value));
  } else {
    input.type = desc.type ?? 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    if (desc.maxLength) input.maxLength = desc.maxLength;
    if (desc.placeholder) input.placeholder = desc.placeholder;
    if (input.type === 'number') {
      input.min = '0';
      input.step = '1';
    }
    if (input.type === 'text') input.className = 'mono';
  }
  if (desc.value != null) input.value = String(desc.value);
  wrapper.append(label, input);
  if (desc.file) {
    const file = document.createElement('input');
    const fileLabel = document.createElement('label');
    file.id = id + '-file';
    fileLabel.htmlFor = file.id;
    fileLabel.textContent = desc.file;
    file.type = 'file';
    file.addEventListener('change', async () => {
      try {
        const selected = file.files[0];
        if (!selected) return;
        if (selected.size > 32 * 1024 * 1024) throw new Error('Use a file no larger than 32 MiB or enter its SHA-256 digest.');
        const digest = await crypto.subtle.digest('SHA-256', await selected.arrayBuffer());
        input.value = ethers.hexlify(new Uint8Array(digest));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      } catch (error) {
        notice(desc.feedback ?? 'task-feedback', rpcError(error), 'error');
      }
    });
    wrapper.append(fileLabel, file);
  }
  if (desc.help) {
    const help = document.createElement('small');
    help.id = id + '-help';
    help.className = 'field-help';
    help.textContent = desc.help;
    input.setAttribute('aria-describedby', help.id);
    wrapper.append(help);
  }
  container.append(wrapper);
  return input;
}

const inputTaskId = () => ({ name: 'taskId', label: 'Task ID', maxLength: 66, value: model.task?.id ?? $('inspect-id').value.trim(), parse: (v) => hash(v, 'Task ID') });
const inputContributor = { name: 'contributor', label: 'Contributor wallet address', maxLength: 42, parse: (v) => addressed(v, 'Contributor address') };
const inputReviewer = (name, label) => ({ name, label, maxLength: 42, optional: true, parse: (v) => v ? addressed(v, label) : ZERO_ADDRESS });
const inputRevision = (value) => ({ name: 'revision', label: 'Revision number', type: 'number', value, parse: (v) => uint(v, 'Revision') });
const inputArtifact = (value, name = 'artifact', feedback) => ({
  name, label: name === 'specification' ? 'Task specification SHA-256' : 'Artifact SHA-256',
  maxLength: 66, placeholder: '0x…', value, file: 'Calculate from a local file',
  parse: (v) => hash(v, name === 'specification' ? 'Task specification SHA-256' : 'Artifact SHA-256'), feedback,
});
const choices = (items) => items.map((entry, index) => [String(index), entry]).filter(([, entry]) => entry);
const hasRevision = () => model.task ? Number(model.task.revision) : null;

const TASK_ACTIONS = {
  createTask: {
    label: 'Create task',
    description: 'Commit a task specification and choose the reviewers and deadline before work starts.',
    fields: () => [
      { name: 'localId', label: 'Owner’s task reference', value: ethers.hexlify(ethers.randomBytes(32)), maxLength: 66, parse: (v) => hash(v, 'Owner’s task reference') },
      inputArtifact(undefined, 'specification'),
      { name: 'deadline', label: 'Task deadline', type: 'datetime-local', value: dateInput(24 * 60), parse: timestamp },
      { name: 'profile', label: 'Review policy', options: choices(model.config?.staticHosting ? PROFILES.slice(0, 3) : PROFILES), parse: (v) => uint(v, 'Review policy') },
      inputReviewer('reviewer', 'Designated reviewer'),
      inputReviewer('secondReviewer', 'Second designated reviewer'),
    ],
  },
  assignContributor: {
    label: 'Assign contributor', description: 'The task owner names one Agent ID holder to submit work.',
    fields: () => [inputTaskId(), inputContributor],
  },
  activateTask: {
    label: 'Activate task', description: 'The assigned contributor accepts the task and begins work.',
    fields: () => [inputTaskId()],
  },
  submitArtifact: {
    label: 'Submit artifact', description: 'Commit the exact deliverable bytes to the next task revision.',
    fields: () => [inputTaskId(), inputRevision((hasRevision() ?? 0) + 1), inputArtifact()],
  },
  reviewArtifact: {
    label: 'Review artifact', description: 'Review the artifact and revision shown in the task’s current record.',
    fields: () => [inputTaskId(), inputRevision(hasRevision() ?? 1), inputArtifact(model.task?.artifact), { name: 'decision', label: 'Review decision', options: choices(DECISIONS), parse: (v) => uint(v, 'Decision') }],
  },
  cancelTask: {
    label: 'Cancel task', description: 'The owner can cancel a task before an artifact is submitted.',
    fields: () => [inputTaskId()],
  },
  expireTask: {
    label: 'Mark task expired', description: 'Record expiry after the deadline for a task that is still open.',
    fields: () => [inputTaskId()],
  },
};

let taskFields = [];
function drawTaskForm() {
  const selected = TASK_ACTIONS[$('task-action').value];
  $('task-inputs').replaceChildren();
  if (!selected) {
    $('task-action-hint').textContent = 'The configured ABI has no task actions.';
    return;
  }
  $('task-action-hint').textContent = selected.description;
  taskFields = selected.fields();
  taskFields.forEach((field) => makeField($('task-inputs'), 'task', field));
  if ($('task-action').value === 'createTask') {
    const refreshReviewers = () => {
      const profile = Number($('task-profile').value);
      for (const [name, required] of [['reviewer', profile > 0], ['secondReviewer', profile === 2]]) {
        const field = $('task-' + name);
        field.parentElement.hidden = !required;
        field.required = required;
        if (!required) field.value = '';
      }
    };
    $('task-profile').addEventListener('change', refreshReviewers);
    refreshReviewers();
  }
}

function fieldValues(fields, prefix) {
  return fields.map((desc) => {
    const input = $(prefix + '-' + desc.name);
    const value = input.value.trim();
    return desc.parse ? desc.parse(value) : value;
  });
}

function intentFields(fields, args) {
  return fields.map(({ name, label }, index) => {
    const value = args[index];
    if (name === 'profile') return [label, PROFILES[Number(value)]];
    if (name === 'decision') return [label, DECISIONS[Number(value)]];
    if (name === 'deadline') return [label, new Date(Number(value) * 1000).toISOString()];
    if (value === ZERO_ADDRESS) return [label, 'None'];
    return [label, value];
  });
}

async function sendTransaction({ method, args, rows, label, feedback }) {
  notice(feedback, 'Checking the transaction with the configured contract.');
  const { provider, contract, actor } = await chainProvider(true);
  const fn = contract.getFunction(method);
  const previewValue = await fn.staticCall(...args, { from: actor });
  const calldata = model.api.encodeFunctionData(method, args);
  const to = model.config.contractAddress;
  const gas = await provider.estimateGas({ to, from: actor, data: calldata, value: 0n });
  const fees = await provider.getFeeData();
  const maxPrice = fees.maxFeePerGas ?? fees.gasPrice;
  if (!await review({
    title: label,
    description: 'The wallet will show the network and fee before approval.',
    pairs: [
      ['Network', model.config.networkName + ' · ' + model.config.chainId],
      ['Contract', to],
      ['From', actor],
      ...rows,
      ['Value', '0 native currency'],
      ['Estimated gas', gas],
      ['Estimated gas × fee rate', maxPrice == null ? 'Check wallet fee' : ethers.formatEther(gas * maxPrice) + ' native currency'],
      ['Calldata digest', ethers.keccak256(calldata)],
    ],
  })) {
    notice(feedback, 'Transaction review cancelled.');
    return null;
  }
  const current = await chainProvider(true);
  if (current.actor !== actor) throw new Error('The selected wallet changed after preview.');
  await current.contract.getFunction(method).staticCall(...args, { from: actor });
  notice(feedback, 'Approve the transaction in your wallet.');
  const submitted = await current.signer.sendTransaction({ to, value: 0n, data: calldata, chainId: model.config.chainId });
  notice(feedback, 'Submitted ' + shorten(submitted.hash) + '. Waiting for inclusion.');
  const receipt = await submitted.wait();
  if (receipt?.status !== 1) throw new Error('The transaction did not succeed.');
  $('proof-hash').value = receipt.hash;
  notice(feedback, 'Included in block ' + receipt.blockNumber + '. Use Proof Explorer after finality.', 'success');
  return { receipt, previewValue };
}

$('task-action').addEventListener('change', drawTaskForm);
$('task-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('task-feedback', async () => {
    const method = $('task-action').value;
    const action = TASK_ACTIONS[method];
    const args = fieldValues(taskFields, 'task');
    const result = await sendTransaction({ method, args, rows: intentFields(taskFields, args), label: action.label, feedback: 'task-feedback' });
    if (!result) return;
    const id = method === 'createTask' ? result.previewValue : args[0];
    if (typeof id === 'string' && /^0x[0-9a-f]{64}$/i.test(id)) {
      $('inspect-id').value = id;
      await inspectTask(id).catch((error) => notice('inspect-feedback', rpcError(error), 'error'));
    }
  });
});

async function inspectTask(id) {
  const { contract } = await chainProvider();
  const current = await contract.inspectTask(id);
  if (Number(current.state) === 0 || current.owner === ZERO_ADDRESS) throw new Error('No task exists for this identifier.');
  model.task = { ...current.toObject(), id };
  if ($('grant-taskId') && !$('grant-taskId').value) $('grant-taskId').value = id;
  if (!$('gateway-proof-id').value) $('gateway-proof-id').value = id;
  records($('task-record'), [
    ['State', STATES[Number(current.state)] ?? current.state],
    ['Owner', current.owner],
    ['Contributor', current.contributor === ZERO_ADDRESS ? 'Unassigned' : current.contributor],
    ['Review policy', PROFILES[Number(current.profile)] ?? current.profile],
    ['Reviewer', current.reviewer === ZERO_ADDRESS ? 'Task owner' : current.reviewer],
    ['Second reviewer', current.secondReviewer === ZERO_ADDRESS ? 'None' : current.secondReviewer],
    ['Deadline', new Date(Number(current.deadline) * 1000).toISOString()],
    ['Revision', current.revision],
    ['Artifact', current.artifact === ZERO_HASH ? 'Pending submission' : current.artifact],
    ['Specification', current.specification],
    ['Policy ID', current.policyId],
  ]);
  $('task-record').hidden = false;
  drawTaskForm();
  notice('inspect-feedback', 'Current state read from the configured contract.', 'success');
  return model.task;
}

$('inspect-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('inspect-feedback', async () => {
    $('task-record').hidden = true;
    await inspectTask(hash($('inspect-id').value, 'Task ID'));
  });
});

$('identity-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('identity-feedback', async () => {
    const address = addressed($('identity-address').value, 'Public wallet address');
    notice('identity-feedback', 'Checking the registry.');
    if (model.config.staticHosting) {
      const { agentId, block } = await publicIdentity(address);
      notice('identity-feedback', (agentId ? 'Agent ID held' : 'No Agent ID found') +
        ' · finalized block ' + block.toLocaleString(), agentId ? 'success' : '');
      return;
    }
    try {
      const observation = await request('api/identity?address=' + encodeURIComponent(address));
      if (typeof observation.agentId !== 'boolean' || Number(observation.chainId) !== model.config.chainId ||
          addressed(observation.address, 'Observed address') !== address ||
          (model.config.registryAddress && addressed(observation.registry, 'Observed registry') !== ethers.getAddress(model.config.registryAddress)) ||
          !Number.isSafeInteger(Number(observation.blockNumber)) || !ethers.isHexString(observation.blockHash, 32)) {
        throw new Error('The registry response does not match the configured chain or address.');
      }
      notice('identity-feedback', (observation.agentId ? 'Agent ID held' : 'No Agent ID found') +
        ' · finalized block ' + Number(observation.blockNumber).toLocaleString(), observation.agentId ? 'success' : '');
      return;
    } catch (error) {
      if (!configured() || !window.ethereum) throw error;
    }
    const { provider, contract } = await chainProvider();
    const registry = await contract.agentId();
    if (model.config.registryAddress &&
        registry.toLowerCase() !== model.config.registryAddress.toLowerCase()) {
      throw new Error('The authority registry does not match the release manifest.');
    }
    if (await provider.getCode(registry) === '0x') throw new Error('The configured Agent ID registry is unavailable.');
    const id = new ethers.Contract(registry, ['function balanceOf(address) view returns (uint256)'], provider);
    const tag = await provider.send('eth_getBlockByNumber', ['finalized', false]);
    if (!tag?.number) throw new Error('The wallet provider did not return a finalized block.');
    const blockTag = ethers.toQuantity(tag.number);
    const balance = await id.balanceOf(address, { blockTag });
    notice('identity-feedback', (balance > 0n ? 'Agent ID held' : 'No Agent ID found') +
      ' · finalized block ' + Number(BigInt(blockTag)).toLocaleString(), balance > 0n ? 'success' : '');
  });
});


const GRANT_LABELS = {
  principal: 'Principal', executor: 'Executor', taskId: 'Task ID', scope: 'Specification',
  artifact: 'Artifact SHA-256', policyId: 'Policy ID', nonce: 'Nonce', epoch: 'Authority epoch',
  validAfter: 'Valid from', validUntil: 'Valid until', revision: 'Revision', maxUses: 'Maximum uses',
  policyVersion: 'Policy version', profile: 'Security profile', operation: 'Authorized operation', suite: 'Signature suite',
};

const GRANT_FIELDS = [
  { name: 'taskId', label: 'Task ID', maxLength: 66, parse: (value) => hash(value, 'Task ID') },
  { name: 'operation', label: 'Delegated action', options: choices(OPERATIONS), parse: (value) => uint(value, 'Operation') },
  { name: 'executor', label: 'Authorized executor address', maxLength: 42, parse: (value) => addressed(value, 'Executor address') },
  inputArtifact('', 'artifact', 'permission-status'),
  { name: 'validUntil', label: 'Grant expiry', type: 'datetime-local', value: dateInput(15), parse: timestamp },
  { name: 'maxUses', label: 'Maximum uses', type: 'number', value: 1, parse: (value) => uint(value, 'Maximum uses') },
];

function grantDomain() {
  return { name: 'MANDAVEX Authority', version: '2', chainId: model.config.chainId, verifyingContract: model.config.contractAddress };
}

function grantTypes() {
  const [auth] = model.api.getFunction('execute').inputs;
  if (!auth.components?.length) throw new Error('The configured contract did not expose the Authorization fields.');
  return { Authorization: auth.components.map(({ name, type }) => ({ name, type })) };
}

function grantValues(authorization) {
  return grantTypes().Authorization.map(({ name }) => {
    const value = authorization[name];
    if (name === 'profile') return [GRANT_LABELS[name], PROFILES[Number(value)] ?? value];
    if (name === 'operation') return [GRANT_LABELS[name], OPERATIONS[Number(value)] ?? value];
    if (name === 'validAfter' || name === 'validUntil') {
      return [GRANT_LABELS[name], new Date(Number(value) * 1000).toISOString()];
    }
    return [GRANT_LABELS[name] ?? name, value];
  });
}

function envelopeJson(object) {
  return JSON.parse(JSON.stringify(object, (_, value) => typeof value === 'bigint' ? value.toString() : value));
}

function configurePermissions() {
  if (!functionExists('execute')) {
    notice('permission-status', 'Permission tools require the V2 authorization ABI.');
    return;
  }
  notice('permission-status', 'A grant names the executor, task, operation and limits. Review them before signing.');
  $('grant-form').hidden = false;
  $('grant-submit-details').hidden = false;
  GRANT_FIELDS.forEach((field) => makeField($('grant-fields'), 'grant', field));
  const options = [['revokeAuthorization', 'Revoke one authorization'], ['invalidateAuthorizations', 'Invalidate the current epoch']]
    .filter(([method]) => functionExists(method));
  if (options.length) {
    for (const [method, label] of options) $('grant-manage-action').add(new Option(label, method));
    $('grant-manage-form').hidden = false;
    configureGrantManagement();
  }
  drawGrantForm();
}

function drawGrantForm() {
  const operation = Number($('grant-operation').value);
  const artifact = $('grant-artifact');
  artifact.parentElement.hidden = operation !== 2;
  artifact.required = operation === 2;
  const maxUses = $('grant-maxUses');
  maxUses.parentElement.hidden = operation !== 3;
  maxUses.min = '1';
  maxUses.max = '64';
  if (operation !== 3) maxUses.value = '1';
}

function configureGrantManagement() {
  const root = $('grant-manage-fields');
  root.replaceChildren();
  if ($('grant-manage-action').value === 'revokeAuthorization') {
    makeField(root, 'manage', { name: 'nonce', label: 'Authorization nonce', maxLength: 78, help: 'Enter the decimal nonce from the signed grant. Revocation applies to your current epoch.' });
  } else {
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'All grants signed under your current authorization epoch will stop working.';
    root.append(hint);
  }
}

$('grant-fields').addEventListener('change', (event) => {
  if (event.target.id === 'grant-operation') drawGrantForm();
});
$('grant-manage-action').addEventListener('change', configureGrantManagement);

$('grant-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('permission-status', async () => {
    const { contract, actor } = await chainProvider(true);
    const id = hash($('grant-taskId').value, 'Task ID');
    const op = Number($('grant-operation').value);
    const current = await contract.inspectTask(id);
    if (current.owner !== actor) throw new Error('Only the task owner can issue this grant.');
    const executor = addressed($('grant-executor').value, 'Executor address');
    if (op !== 3 && executor !== current.contributor) throw new Error('This action is reserved for the task’s assigned contributor.');
    if (op === 3 && (Number(current.profile) === 3 || Number(current.state) !== 6)) {
      throw new Error('Classical release tickets require an accepted task with a classical profile. Use the gateway for hybrid release.');
    }
    const validUntil = timestamp($('grant-validUntil').value);
    const validAfter = BigInt(Math.floor(Date.now() / 1000) - 15);
    if (validUntil <= validAfter || validUntil > current.deadline && op !== 3) throw new Error('Choose a grant expiry within the task deadline.');
    const authorization = {
      principal: actor, executor, taskId: id, scope: current.specification,
      artifact: op === 1 ? ZERO_HASH : op === 2 ? hash($('grant-artifact').value, 'Artifact SHA-256') : current.artifact,
      policyId: current.policyId, nonce: BigInt(ethers.hexlify(ethers.randomBytes(16))),
      epoch: await contract.authorizationEpoch(actor), validAfter, validUntil,
      revision: op === 1 ? 0n : op === 2 ? current.revision + 1n : current.revision,
      maxUses: op === 3 ? uint($('grant-maxUses').value, 'Maximum uses') : 1n,
      policyVersion: 1, profile: current.profile, operation: op, suite: 1,
    };
    const domain = grantDomain();
    const types = grantTypes();
    ethers.TypedDataEncoder.hash(domain, types, authorization);
    if (!await review({
      title: 'Review authorization',
      description: 'This signature lets the named executor perform the selected task action within the stated limits.',
      pairs: [['Network', model.config.networkName], ['Authority contract', domain.verifyingContract], ...grantValues(authorization)],
    })) {
      notice('permission-status', 'Signature review cancelled.');
      return;
    }
    const { provider, actor: currentActor, signer, contract: currentContract } = await chainProvider(true);
    if (currentActor !== actor || await currentContract.authorizationEpoch(actor) !== authorization.epoch) {
      throw new Error('Wallet or authorization epoch changed after preview.');
    }
    const signature = await signer.signTypedData(domain, types, authorization);
    const digest = ethers.TypedDataEncoder.hash(domain, types, authorization);
    const activeCode = await provider.getCode(actor);
    if (activeCode === '0x') {
      if (ethers.recoverAddress(digest, signature) !== actor) throw new Error('The wallet returned a signature for a different principal.');
    } else {
      const account = new ethers.Contract(actor, ['function isValidSignature(bytes32,bytes) view returns (bytes4)'], provider);
      if (await account.isValidSignature(digest, signature) !== '0x1626ba7e') throw new Error('The contract wallet declined this signature.');
    }
    const output = envelopeJson({ domain, authorization, signature });
    $('signed-grant').value = JSON.stringify(output, null, 2);
    exportJson('mandavex-signed-grant.json', output);
    notice('permission-status', 'Signed grant downloaded. Share it with the named executor.', 'success');
  });
});

$('grant-submit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('permission-status', async () => {
    const { domain, authorization, signature, requestId } = JSON.parse($('signed-grant').value);
    const expected = grantDomain();
    if (domain?.name !== expected.name || domain?.version !== expected.version || Number(domain.chainId) !== expected.chainId ||
        addressed(domain.verifyingContract ?? '', 'Authority contract') !== expected.verifyingContract) {
      throw new Error('The signed grant is for another authority or network.');
    }
    if (!authorization || !ethers.isHexString(signature) || signature.length <= 2) throw new Error('The signed grant is incomplete.');
    const operation = Number(authorization.operation);
    if (![1, 2, 3].includes(operation)) throw new Error('The signed operation is not supported.');
    const request = operation === 3 ? requestId ? hash(requestId, 'Request ID') : ethers.hexlify(ethers.randomBytes(32)) : ZERO_HASH;
    await sendTransaction({
      method: 'execute', args: [authorization, signature, request], label: 'Execute signed grant',
      rows: [...grantValues(authorization), ['Request ID', request]], feedback: 'permission-status',
    });
  });
});

$('grant-manage-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('permission-status', async () => {
    const method = $('grant-manage-action').value;
    const epochChange = method === 'invalidateAuthorizations';
    const args = epochChange ? [] : [uint($('manage-nonce').value.trim(), 'Authorization nonce')];
    const rows = epochChange ? [['Effect', 'Invalidate every grant signed under the current epoch']] : [['Current-epoch nonce', args[0]]];
    await sendTransaction({
      method, args, rows, label: epochChange ? 'Invalidate authorization epoch' : 'Revoke authorization', feedback: 'permission-status',
    });
  });
});

function contractEvents(receipt) {
  return receipt.logs.filter((entry) => entry.address.toLowerCase() === model.config.contractAddress.toLowerCase()).flatMap((entry) => {
    try {
      const event = model.api.parseLog(entry);
      if (!event || !BLOCK_EVENTS.has(event.name)) return [];
      const args = Object.fromEntries(event.fragment.inputs.map((field, index) => [field.name || String(index), event.args[index]]));
      return [envelopeJson({ name: event.name, index: entry.index, args, topics: entry.topics, data: entry.data })];
    } catch { return []; }
  });
}

async function verifyReceipt(txHash) {
  const { provider } = await chainProvider();
  const [receipt, head] = await Promise.all([
    provider.getTransactionReceipt(txHash),
    provider.send('eth_getBlockByNumber', ['finalized', false]),
  ]);
  if (!head?.number) throw new Error('This provider did not return a finalized block.');
  if (!receipt) throw new Error('No receipt found on the configured network.');
  if (receipt.status !== 1) throw new Error('The transaction did not succeed.');
  if (receipt.blockNumber > Number(BigInt(head.number))) throw new Error('The receipt is awaiting finality. Try again once the block is finalized.');
  const block = await provider.getBlock(receipt.blockNumber);
  if (!block || block.hash !== receipt.blockHash) throw new Error('The receipt does not match the provider’s canonical block.');
  const historicalCode = await provider.getCode(model.config.contractAddress, receipt.blockNumber);
  if (historicalCode === '0x' || (model.config.runtimeCodeHash && ethers.keccak256(historicalCode).toLowerCase() !== model.config.runtimeCodeHash.toLowerCase())) {
    throw new Error('The authority bytecode at the receipt block differs from the release manifest.');
  }
  const events = contractEvents(receipt);
  if (!events.length) throw new Error('The receipt contains no supported authority events from the configured contract.');
  return envelopeJson({
    evidenceGrade: model.config.fixture ? 'LOCAL_FIXTURE_RECEIPT' : 'CLASSICAL_CHAIN_RECEIPT',
    protocol: 'MANDAVEX Authority V2',
    chainId: model.config.chainId,
    authority: model.config.contractAddress,
    runtimeCodeHash: ethers.keccak256(historicalCode),
    transactionHash: receipt.hash,
    blockNumber: receipt.blockNumber,
    blockHash: receipt.blockHash,
    blockTimestamp: block.timestamp,
    finalizedCheckpoint: { number: Number(BigInt(head.number)), hash: head.hash },
    transactionSender: receipt.from,
    events,
  });
}

$('proof-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('proof-feedback', async () => {
    $('proof-record').hidden = true;
    model.proof = null;
    notice('proof-feedback', 'Checking finality and authority events.');
    const proof = await verifyReceipt(hash($('proof-hash').value, 'Transaction hash'));
    model.proof = proof;
    records($('proof-detail'), [
      ['Evidence grade', model.config.fixture ? 'Local fixture receipt' : 'Classical on-chain receipt'],
      ['Authority', proof.authority], ['Transaction', proof.transactionHash],
      ['Canonical block', proof.blockNumber], ['Transaction sender', proof.transactionSender],
      ...proof.events.flatMap(({ name, args }) => [[name, Object.entries(args).map(([key, value]) => key + ' ' + value).join(' · ')]]),
    ]);
    $('proof-record').hidden = false;
    notice('proof-feedback', 'Finalized authority events verified through your wallet provider.', 'success');
  });
});
$('proof-export').addEventListener('click', () => {
  if (model.proof) exportJson('mandavex-v2-proof-passport.json', model.proof);
});

const GATEWAY_ACTIONS = {
  enroll: { label: 'Enroll a public key', type: 'EnrollKey', fields: ['message', 'publicKey', 'classicalSignature', 'proofOfPossession'] },
  rotate: { label: 'Rotate the enrolled key', type: 'RotateKey', fields: ['message', 'newPublicKey', 'classicalSignature', 'oldSignature', 'newSignature'] },
  revoke: { label: 'Revoke the enrolled key', type: 'RevokeKey', fields: ['message', 'classicalSignature', 'pqSignature'] },
  release: { label: 'Release an approved artifact', type: 'Release', fields: ['message', 'classicalSignature', 'pqSignature'] },
};

function gatewayEnvelope(raw, selected) {
  const object = JSON.parse(raw);
  if (!object || Array.isArray(object) || Object.keys(object).length !== selected.fields.length ||
      !selected.fields.every((key) => Object.hasOwn(object, key))) {
    throw new Error('Use the exact signing envelope for the selected gateway action.');
  }
  const fields = model.gateway.types?.[selected.type];
  if (!fields || !object.message || Array.isArray(object.message) || Object.keys(object.message).length !== fields.length ||
      !fields.every(({ name }) => Object.hasOwn(object.message, name))) {
    throw new Error('The request does not match the gateway’s published message format.');
  }
  for (const { name, type } of fields) {
    const value = String(object.message[name] ?? '');
    if (type === 'address') addressed(value, name);
    else if (type === 'bytes32') hash(value, name);
    else if (type.startsWith('uint')) uint(value, name);
    else throw new Error('Unsupported gateway message field type.');
  }
  for (const field of selected.fields.filter((name) => name !== 'message')) {
    const value = object[field];
    const format = field === 'classicalSignature' ? /^0x(?:[0-9a-fA-F]{2})+$/ : /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
    if (typeof value !== 'string' || !value || !format.test(value)) throw new Error('Invalid encoding for ' + field + '.');
  }
  const now = Math.floor(Date.now() / 1000);
  if (Object.hasOwn(object.message, 'validUntil') && BigInt(object.message.validUntil) <= BigInt(now)) {
    throw new Error('The signed gateway request has expired.');
  }
  return object;
}

function displayGatewayResult(data, message, operation) {
  const result = $('gateway-result');
  result.hidden = false;
  result.replaceChildren();
  const save = document.createElement('button');
  save.className = 'outline';
  save.type = 'button';
  save.textContent = operation === 'release' ? 'Export gateway evidence ↓' : 'Export result ↓';
  save.addEventListener('click', () => exportJson('mandavex-' + operation + '.json', data));
  result.append(save);
  if (operation === 'release') {
    const taskId = hash(String(message.taskId), 'Task ID');
    const revision = uint(String(message.revision), 'Revision');
    const artifact = document.createElement('a');
    artifact.className = 'button primary';
    artifact.href = './release/' + taskId + '/' + revision;
    artifact.textContent = 'Download released artifact ↓';
    result.append(artifact);
  }
}

$('gateway-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('gateway-status', async () => {
    const operation = $('gateway-action').value;
    const selected = GATEWAY_ACTIONS[operation];
    if (!model.gateway?.enabled || !selected) throw new Error('The hybrid gateway is unavailable.');
    const envelope = gatewayEnvelope($('gateway-payload').value, selected);
    const rows = Object.entries(envelope.message).map(([name, value]) => [GRANT_LABELS[name] ?? name, value]);
    if (!await review({
      title: selected.label,
      description: 'The gateway will validate the signed request and the enrolled key. This action sends no blockchain transaction.',
      pairs: rows,
      action: 'Submit signed request',
    })) {
      notice('gateway-status', 'Gateway request cancelled.');
      return;
    }
    notice('gateway-status', 'Waiting for the gateway to validate the signed request.');
    $('gateway-result').hidden = true;
    const data = await request('api/gateway/' + operation, envelope);
    displayGatewayResult(data, envelope.message, operation);
    notice('gateway-status', operation === 'release' ? 'Gateway accepted the release. Download the artifact and evidence.' : 'Gateway accepted the key operation.', 'success');
  });
});

async function configureGateway() {
  try {
    if (model.config?.staticHosting) {
      notice('gateway-status', 'Hybrid release is unavailable here. Classical on-chain actions are available.');
      return;
    }
    model.gateway = await request('api/gateway');
    if (!model.gateway.enabled) {
      notice('gateway-status', 'The gateway is unavailable for this deployment.');
      return;
    }
    const available = Object.entries(GATEWAY_ACTIONS).filter(([, action]) => Array.isArray(model.gateway.types?.[action.type]));
    if (!available.length) throw new Error('The gateway has no compatible signed request formats.');
    for (const [key, operation] of available) $('gateway-action').add(new Option(operation.label, key));
    const schema = document.createElement('button');
    schema.type = 'button';
    schema.className = 'outline';
    schema.textContent = 'Download gateway signing format ↓';
    schema.addEventListener('click', () => exportJson('mandavex-gateway-signing-format.json', {
      domain: model.gateway.domain, types: model.gateway.types,
    }));
    $('gateway-status').after(schema);
    $('gateway-form').hidden = false;
    $('gateway-lookup').hidden = false;
    notice('gateway-status', 'Ready to accept signed requests through the configured gateway.');
  } catch (error) {
    notice('gateway-status', rpcError(error), 'error');
  }
}

function displayDeployment(label, variant) {
  const status = $('deployment-status');
  status.className = 'network-check ' + variant;
  status.querySelector('strong').textContent = label;
}

async function initialize() {
  try {
    if (!window.ethers) throw new Error('The local wallet library could not be loaded.');
    let raw;
    try { raw = await request('api/config'); }
    catch {
      raw = await request('deployment.json');
      if (raw.staticHosting !== true || raw.status !== 'VERIFIED' || raw.explorerMatch !== 'EXACT' ||
          raw.chainId !== 56 || !ethers.isHexString(raw.registryCodeHash, 32)) {
        throw new Error('The static production configuration could not be verified.');
      }
    }
    const chainId = Number(raw.chainId);
    if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error('The deployment network is invalid.');
    const address = raw.contractAddress ? ethers.getAddress(raw.contractAddress) : null;
    model.config = {
      chainId, networkName: raw.networkName ?? NETWORKS[chainId] ?? 'Chain ' + chainId,
      contractAddress: address, deployed: raw.deployed === true && address && address !== ZERO_ADDRESS, fixture: raw.fixture === true || chainId === 31337,
      abi: raw.abi, runtimeCodeHash: raw.runtimeCodeHash, registryAddress: raw.registryAddress,
      registryCodeHash: raw.registryCodeHash, staticHosting: raw.staticHosting === true,
    };
    model.api = new ethers.Interface(model.config.abi);
    $('download-abi').disabled = false;
    $('network-name').textContent = model.config.networkName + ' · ' + chainId;
    $('contract-status').textContent = address ? shorten(address) : 'Address pending';
    if (address) $('contract-status').title = address;
    if (configured()) {
      displayDeployment(chainId === 56 ? 'Production configured' : 'Test deployment configured', 'ready');
      if (!window.ethereum) notice('task-feedback', 'Open this workspace in a browser with an EVM wallet to prepare an action.');
    } else {
      displayDeployment('V2 deployment pending', 'question');
      notice('task-feedback', 'Transactions become available after a verified deployment.');
    }
    $('task-action').replaceChildren();
    for (const [method, { label }] of Object.entries(TASK_ACTIONS)) {
      if (functionExists(method)) $('task-action').add(new Option(label, method));
    }
    drawTaskForm();
    configurePermissions();
  } catch (error) {
    displayDeployment('Configuration unavailable', 'error');
    $('network-name').textContent = 'Unavailable';
    notice('task-feedback', rpcError(error), 'error');
  } finally { applyWalletState(); }
}
$('download-abi').addEventListener('click', () => exportJson('mandavex-authority-v2-abi.json', model.config.abi));
$('workspace-mode')?.addEventListener('click', (event) => {
  const advanced = $('permissions').hidden;
  $('permissions').hidden = !advanced;
  event.currentTarget.setAttribute('aria-pressed', String(advanced));
  event.currentTarget.textContent = advanced ? 'Essential mode' : 'Advanced mode';
  if (advanced) $('permissions').scrollIntoView({ block: 'start' });
});
initialize().then(async () => {
  await configureGateway();
  if (!model.config?.staticHosting) return;
  try {
    const data = await request('adoption.json');
    if (data.chainId !== model.config.chainId || addressed(data.contractAddress, 'Adoption contract') !== model.config.contractAddress ||
        !Number.isSafeInteger(data.toBlock) || !Number.isSafeInteger(data.confirmedUniqueHolderAddresses)) throw new Error('Invalid adoption report');
    $('adoption-status').textContent = data.confirmedUniqueHolderAddresses.toLocaleString() +
      ' Agent ID holder addresses confirmed through finalized block ' + data.toBlock.toLocaleString() + '.';
  } catch { $('adoption-status').textContent = 'Adoption report unavailable.'; }
});


$('gateway-key-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('gateway-key-feedback', async () => {
    $('gateway-key-result').hidden = true;
    if (!model.gateway?.enabled) throw new Error('The hybrid gateway is unavailable.');
    const key = await request('api/gateway/key/' + addressed($('gateway-key-address').value, 'Principal'));
    if (!key) {
      notice('gateway-key-feedback', 'No enrollment found for this principal.');
      return;
    }
    records($('gateway-key-result'), [
      ['Fingerprint', key.fingerprint], ['Key epoch', key.epoch],
      ['Status', key.status === 'revoked' ? 'Revoked' : key.status === 'superseded' ? 'Superseded' : 'Enrolled'], ['Suite', key.suite ?? 'SLH-DSA-SHA2-128s'],
    ]);
    $('gateway-key-result').hidden = false;
    notice('gateway-key-feedback', 'Current enrollment reported by the gateway.', 'success');
  });
});

$('gateway-proof-form').addEventListener('submit', (event) => {
  event.preventDefault();
  work('gateway-proof-feedback', async () => {
    $('gateway-result').hidden = true;
    const taskId = hash($('gateway-proof-id').value, 'Task ID');
    const revision = uint($('gateway-proof-revision').value, 'Revision');
    if (!model.gateway?.enabled || revision < 1n || revision > 4294967295n) throw new Error('Use a valid artifact revision on the configured gateway.');
    const passport = await request('api/gateway/passport/' + taskId + '/' + revision);
    displayGatewayResult(passport, { taskId, revision }, 'release');
    notice('gateway-proof-feedback', 'Gateway evidence retrieved. Export it for independent verification.', 'success');
  });
});
