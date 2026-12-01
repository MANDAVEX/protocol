const REGISTRY = '0x60b9262456de011f7d15a54cdd8c48baaa8b022f';
const RPC_URL = 'https://bsc-dataseed.binance.org';
const ADDRESS = /^0x[0-9a-f]{40}$/i;
const $ = (selector) => document.querySelector(selector);
const buildVersion = new URL(import.meta.url).searchParams.get('v') || 'local';
const params = new URLSearchParams(location.search);
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

function shareUrl(name, value, hash) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set(name, value);
  url.hash = hash;
  return url.href;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Resource unavailable');
  return response.json();
}

const releaseUrl = 'production-config.json?v=' + encodeURIComponent(buildVersion);
const productionWorkflow = import('./production-workflow.bundle.js?v=' + encodeURIComponent(buildVersion));
productionWorkflow
  .then(async ({ mountProductionWorkflow, mountProofExplorer }) => {
    const config = await fetchJson(releaseUrl).catch(() => null);
    mountProductionWorkflow(config);
    mountProofExplorer(config);
  }).catch(() => {
    $('#production-status').textContent = 'BLOCKED · Wallet workflow is unavailable.';
    $('#mission-status').textContent = 'The release configuration is unavailable.';
    $('#proof-status').textContent = 'The proof verifier is unavailable.';
  });

fetchJson('build-info.json?v=' + encodeURIComponent(buildVersion)).then((build) => {
  $('#build-id').textContent = build.commit.slice(0, 7) + ' · ' + build.builtAt;
}).catch(() => {});

fetchJson('adoption-status.json?v=' + encodeURIComponent(buildVersion)).then((snapshot) => {
  $('#adoption-status').textContent = snapshot.reason;
  $('#adoption-scan').textContent = snapshot.scanStatus;
  $('#adoption-scan-note').textContent = snapshot.scanRange
    ? 'BSC blocks ' + snapshot.scanRange.from.toLocaleString() + '–' + snapshot.scanRange.to.toLocaleString()
    : 'A confirmed deployment and indexed receipts are required.';
  $('#adoption-candidates').textContent = Number.isSafeInteger(snapshot.candidateCount) ? String(snapshot.candidateCount) : '—';
  $('#adoption-built-at').dateTime = snapshot.builtAt;
  $('#adoption-built-at').textContent = new Date(snapshot.builtAt).toISOString();
}).catch(() => {
  $('#adoption-status').textContent = 'The evidence snapshot is unavailable.';
  $('#adoption-scan').textContent = 'Unavailable';
});

const tasks = {
  'F50-01': 'Submit a memo with one claim, its specification link, and a reproducible check.',
  'F50-02': 'Submit a report with the public release link, checksum command, and observed digest.',
  'F50-03': 'Submit a short table that maps each technical claim to a public citation.',
  'F50-04': 'Submit a script, public input, reproduction command, and output digest.',
  'F50-05': 'Independently reproduce a previous public check and submit your notes.',
};
const taskButtons = document.querySelectorAll('[data-starter-task]');
const checksumTask = 'F50-02';
const checksumGuide = $('#checksum-guide');

const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

function prepareStarterTask(task, artifactHash = '') {
  $('#production-action').value = 'submit';
  $('#production-task-id').value = '0x' + hex(crypto.getRandomValues(new Uint8Array(32)));
  $('#production-executor').value = '';
  $('#production-artifact-hash').value = artifactHash;
  $('#production-artifact-file').value = '';
  $('#production-artifact-hash').setCustomValidity('');
  const status = $('#starter-task-status');
  status.hidden = false;
  status.textContent = artifactHash
    ? task + ' prepared · Report commitment set. Enter the contributor’s public address.'
    : task + ' selected · ' + tasks[task];
  $('#production').scrollIntoView({ block: 'start' });
  $('#production-executor').focus({ preventScroll: true });
}

for (const button of taskButtons) {
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    const task = button.dataset.starterTask;
    for (const choice of taskButtons) choice.setAttribute('aria-pressed', String(choice === button));
    checksumGuide.hidden = task !== checksumTask;
    if (task === checksumTask) {
      $('#checksum-url').focus();
      return;
    }
    prepareStarterTask(task);
  });
}

const checksumForm = $('#checksum-form');
const checksumStatus = $('#checksum-status');
const checksumActions = $('#checksum-actions');
const checksumDownload = $('#checksum-download');
let checksumReportUrl = '';
let checksumReportHash = '';
let checksumRevision = 0;

function clearChecksumReport() {
  checksumRevision += 1;
  if (checksumReportUrl) URL.revokeObjectURL(checksumReportUrl);
  checksumReportUrl = '';
  checksumReportHash = '';
  checksumDownload.removeAttribute('href');
  checksumActions.hidden = true;
  checksumStatus.hidden = true;
}

checksumForm.addEventListener('input', clearChecksumReport);
checksumForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearChecksumReport();
  const revision = checksumRevision;
  const releaseUrl = new URL($('#checksum-url').value);
  const expected = $('#checksum-expected').value.toLowerCase();
  const file = $('#checksum-file').files[0];
  checksumStatus.hidden = false;
  if (!['https:', 'http:'].includes(releaseUrl.protocol) || releaseUrl.username || releaseUrl.password) {
    checksumStatus.textContent = 'Use a public HTTP or HTTPS release URL without login details.';
    return;
  }
  checksumStatus.textContent = 'Checking the file locally…';
  try {
    const observed = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())));
    const matches = observed === expected;
    const report = new Blob([[
      'F50-02 Release checksum report', '',
      'Public release URL = ' + releaseUrl.href,
      'Artifact filename = ' + JSON.stringify(file.name),
      'Method = SHA-256 over the release file bytes',
      'Published SHA-256 as supplied = ' + expected,
      'Observed SHA-256 = ' + observed,
      'Result = ' + (matches ? 'Match' : 'Mismatch'), '',
    ].join('\n')], { type: 'text/plain;charset=utf-8' });
    const { hashArtifactFile } = await productionWorkflow;
    const commitment = await hashArtifactFile(report);
    if (revision !== checksumRevision) return;
    checksumReportUrl = URL.createObjectURL(report);
    checksumReportHash = commitment;
    checksumDownload.href = checksumReportUrl;
    checksumActions.hidden = false;
    checksumStatus.textContent = matches
      ? 'The file matches the supplied SHA-256 digest. Download the report to share its exact bytes.'
      : 'The file differs from the supplied SHA-256 digest. The report records the mismatch.';
  } catch {
    if (revision === checksumRevision) checksumStatus.textContent = 'Could not create the report. Check that the file is readable and reload if the problem continues.';
  }
});

$('#checksum-prepare').addEventListener('click', () => {
  if (checksumReportHash) prepareStarterTask(checksumTask, checksumReportHash);
});

async function rpc(method, params) {
  const response = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  if (!response.ok || data.error || typeof data.result !== 'string') throw new Error('Registry RPC unavailable');
  return data.result;
}

let identityLookup = 0;
async function lookupIdentity(input) {
  const lookup = ++identityLookup;
  const address = input.trim();
  const status = $('#result');
  const passport = $('#passport-identity');
  const share = $('#passport-share');
  share.hidden = true;
  $('#passport-address').textContent = ADDRESS.test(address) ? address : 'No address selected';
  if (!ADDRESS.test(address)) {
    status.textContent = passport.textContent = 'Enter a valid public BSC address.';
    return;
  }
  status.textContent = passport.textContent = 'Reading the official Agent ID registry…';
  const calldata = '0x70a08231' + address.slice(2).toLowerCase().padStart(64, '0');
  try {
    const [chainId, height] = await Promise.all([rpc('eth_chainId', []), rpc('eth_blockNumber', [])]);
    if (BigInt(chainId) !== 56n || BigInt(height) <= 0n) throw new Error('Wrong registry network');
    const value = await rpc('eth_call', [{ to: REGISTRY, data: calldata }, height]);
    if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error('Invalid balance result');
    const balance = BigInt(value);
    if (lookup !== identityLookup) return;
    const summary = balance > 0n ? 'Agent ID holder' : 'No Agent ID found';
    status.textContent = passport.textContent = summary + ' · BSC block ' + BigInt(height) + ' · ' + new Date().toISOString();
    share.href = shareUrl('passport', address, 'passport');
    share.hidden = false;
  } catch {
    if (lookup === identityLookup) status.textContent = passport.textContent = 'The registry could not be read. Identity is unknown.';
  }
}

$('#identity-form').addEventListener('submit', (event) => {
  event.preventDefault();
  lookupIdentity($('#identity-address').value);
});

let account = '';
const connectButton = $('#connect');
function showConnectedAccount(accounts) {
  account = ADDRESS.test(accounts?.[0]) ? accounts[0] : '';
  connectButton.textContent = account ? account.slice(0, 6) + '…' + account.slice(-4) : 'Connect wallet';
  if (account) $('#identity-address').value = account;
  if (account && !$('#genesis-agent-wallet').value) $('#genesis-agent-wallet').value = account;
}
connectButton.addEventListener('click', async () => {
  connectButton.disabled = true;
  try {
    if (!window.ethereum) throw new Error('No browser wallet available. You can check any public BSC address.');
    showConnectedAccount(await window.ethereum.request({ method: 'eth_requestAccounts' }));
    if (account) {
      $('#identity').scrollIntoView({ block: 'start' });
      await lookupIdentity(account);
    }
  } catch (error) {
    $('#result').textContent = error.message || 'Wallet connection did not finish.';
    $('#identity').scrollIntoView({ block: 'start' });
  } finally {
    connectButton.disabled = false;
  }
});
window.ethereum?.on?.('accountsChanged', showConnectedAccount);
const passport = params.get('passport');
if (passport !== null) {
  $('#identity-address').value = passport.slice(0, 42);
  lookupIdentity(passport);
}

function storageValue(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function saveStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const scenarioDefs = [
  ['collaboration', 'Permission-bound task handoff'],
  ['valid', 'Valid signed action'],
  ['unauthorized-executor', 'Unauthorized executor'],
  ['invalid-identity', 'Invalid identity'],
  ['expired', 'Expired mandate'],
  ['revoked', 'Revoked mandate'],
  ['payload-tampering', 'Payload tampering'],
  ['scope-violation', 'Scope violation'],
  ['replay', 'Replay attempt'],
  ['invalid-signature', 'Invalid signature'],
  ['cross-chain', 'Cross-chain replay'],
  ['cross-contract', 'Cross-contract replay'],
  ['concurrent-consumption', 'Same-block duplicate'],
  ['prompt-injection', 'Synthetic prompt injection'],
].map(([id, label]) => ({ id, label }));
const pendingArenaRequests = new Map();
const arenaStorage = 'mandavex-arena-results';
let savedArena = storageValue(arenaStorage, []);
if (!Array.isArray(savedArena)) savedArena = [];
let arenaWorker;
let arenaRequestId = 0;
let runScenario;
let compareScenarios;

function requestWorker(type, scenario) {
  const requestId = String(++arenaRequestId);
  return new Promise((resolve, reject) => {
    pendingArenaRequests.set(requestId, { resolve, reject });
    try {
      arenaWorker.postMessage({ requestId, type, scenario });
    } catch (error) {
      pendingArenaRequests.delete(requestId);
      reject(error);
    }
  });
}

function renderArenaReceipts() {
  const explorer = $('#proof-explorer');
  explorer.replaceChildren();
  $('#passport-evidence').textContent = savedArena.length
    ? savedArena.length + ' local Arena run' + (savedArena.length === 1 ? '' : 's')
    : 'No local Arena results saved.';
  for (const item of savedArena) {
    for (const receipt of item.receipts || []) {
      const entry = document.createElement('details');
      const heading = document.createElement('summary');
      heading.textContent = item.scenario + ' · ' + item.result + ' · local block ' + receipt.blockNumber;
      const hash = document.createElement('code');
      hash.textContent = receipt.transactionHash;
      const events = document.createElement('div');
      events.textContent = 'Events: ' + ((receipt.events || []).join(', ') || 'none');
      entry.append(heading, hash, events);
      explorer.append(entry);
    }
  }
}
renderArenaReceipts();

async function executeScenario(id, output) {
  if (!runScenario) return;
  output.textContent = 'Running in the isolated EVM…';
  try {
    const result = await runScenario(id);
    const receipts = result.receipts || (result.receipt ? [result.receipt] : []);
    const summary = receipts.map((receipt) => ({
      transactionHash: receipt.transactionHash,
      blockNumber: receipt.blockNumber,
      events: (receipt.logs || []).map((log) => log.name).filter(Boolean),
    }));
    savedArena = [{ scenario: result.scenario, result: result.result, receipts: summary, at: new Date().toISOString() }, ...savedArena].slice(0, 30);
    saveStorage(arenaStorage, savedArena);
    output.textContent = JSON.stringify(result, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2);
    renderArenaReceipts();
  } catch (error) {
    output.textContent = 'Simulation failed: ' + error.message;
  }
}

function showScenarios(scenarios) {
  const list = $('#scenarios');
  list.replaceChildren();
  for (const { id, label } of scenarios) {
    const button = document.createElement('button');
    button.className = 'scenario';
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      await executeScenario(id, $('#arena-result'));
      button.disabled = false;
    });
    list.append(button);
  }
  for (const button of document.querySelectorAll('[data-judge-run]')) {
    button.disabled = !scenarios.some(({ id }) => id === button.dataset.judgeRun);
  }
  $('#compare').disabled = false;
}

async function initializeArena() {
  $('#compare').disabled = true;
  try {
    await fetchJson('./arena-artifacts.json?v=' + encodeURIComponent(buildVersion));
    arenaWorker = new Worker(new URL('./arena-worker.js?v=' + encodeURIComponent(buildVersion), import.meta.url), { type: 'module' });
    arenaWorker.onmessage = ({ data }) => {
      const pending = pendingArenaRequests.get(data.requestId);
      if (!pending) return;
      pendingArenaRequests.delete(data.requestId);
      if (data.error) pending.reject(new Error(data.error));
      else pending.resolve(data.result);
    };
    arenaWorker.onerror = (error) => {
      for (const pending of pendingArenaRequests.values()) pending.reject(new Error(error.message || 'Browser worker stopped'));
      pendingArenaRequests.clear();
    };
    await requestWorker('init');
    runScenario = (scenario) => requestWorker('run', scenario);
    compareScenarios = () => requestWorker('compare');
    $('#arena-mode').textContent = 'Simulation · browser-side EVM · demo keys';
    showScenarios(scenarioDefs);
  } catch {
    if (local) {
      try {
        const { scenarios } = await fetchJson('/api/scenarios');
        const postLocal = async (path) => (await fetch(path, { method: 'POST' })).json();
        runScenario = (scenario) => postLocal('/api/run/' + encodeURIComponent(scenario));
        compareScenarios = () => postLocal('/api/compare');
        $('#arena-mode').textContent = 'Simulation · local Hardhat EVM · demo keys';
        showScenarios(scenarios);
        return;
      } catch { /* The browser build and optional local fallback are unavailable. */ }
    }
    $('#arena-mode').textContent = 'Simulation unavailable. Build the Arena to run scenarios.';
  }
}
$('#compare').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await compareScenarios();
    $('#arena-result').textContent = JSON.stringify(result, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2);
  } catch (error) {
    $('#arena-result').textContent = 'Comparison failed: ' + error.message;
  } finally {
    button.disabled = false;
  }
});

if (params.get('judge') === '1' || location.pathname.endsWith('/judge')) {
  const section = document.createElement('section');
  section.id = 'judge-route';
  section.className = 'judgeRoute';
  section.setAttribute('aria-label', 'Judge walkthrough');
  section.innerHTML = '<span class="sectionLabel">Judge walkthrough</span>'
    + '<h1>From mandate to proof</h1><p class="sub">See how the Guard confines a task to the authority its owner signed.</p>'
    + '<div class="judgeSteps">'
    + '<article class="card"><b>Identity</b><p>Both wallets pass checks at execution.</p></article>'
    + '<article class="card"><b>Scope</b><p>The signed operation, executor, and payload must match.</p></article>'
    + '<article class="card"><b>Evidence</b><p>The receipt binds the artifact and records who closed the task.</p></article>'
    + '</div><div class="judgeActions">'
    + '<button class="gold" data-judge-run="valid" type="button" disabled>Run authorized action</button>'
    + '<button class="outline" data-judge-run="scope-violation" type="button" disabled>Try unauthorized scope</button>'
    + '<button class="outline" data-judge-run="collaboration" type="button" disabled>Run task handoff</button>'
    + '<a class="textlink" href="./">Full product ↗</a></div>'
    + '<p class="judgeDisclosure">Browser-isolated EVM · simulation receipts only</p>'
    + '<pre id="judge-evidence" class="judgeEvidence" aria-live="polite">Choose a scenario.</pre>';
  $('#top').before(section);
  for (const button of section.querySelectorAll('[data-judge-run]')) {
    button.addEventListener('click', async () => {
      button.disabled = true;
      await executeScenario(button.dataset.judgeRun, $('#judge-evidence'));
      button.disabled = false;
    });
  }
}
initializeArena();

const genesisApi = $('meta[name="mandavex-genesis-api"]')?.content;
if (genesisApi || params.has('genesis')) {
  const endpoint = genesisApi || '/api/genesis';
  $('#genesis').hidden = false;
  const reference = params.get('genesis');
  if (reference && genesisApi) {
    const statusUrl = new URL(endpoint, location.href);
    statusUrl.searchParams.set('id', reference);
    $('#community-result').textContent = 'Looking up the registration…';
    fetchJson(statusUrl).then(({ registration }) => {
      $('#community-result').textContent = 'Review status: ' + registration.review_status + ' · recorded ' + registration.created_at;
    }).catch(() => { $('#community-result').textContent = 'Registration lookup unavailable.'; });
  } else if (reference) {
    $('#community-result').textContent = 'Shared registration is unavailable.';
  }
  for (const button of document.querySelectorAll('[data-register]')) {
    button.disabled = !genesisApi;
    button.addEventListener('click', async () => {
      const program = button.dataset.register;
      const output = $('#' + program + '-result');
      const payload = program === 'community'
        ? { program, handle: $('#genesis-handle').value.trim() || undefined }
        : { program, wallet: $('#genesis-agent-wallet').value.trim() };
      button.disabled = true;
      try {
        const response = await fetch(new URL(endpoint, location.href), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error('Registration could not be confirmed.');
        const result = await response.json();
        if (!result.registrationId) throw new Error('Registration reference unavailable.');
        const link = document.createElement('a');
        link.className = 'textlink';
        link.href = shareUrl('genesis', result.registrationId, 'genesis');
        link.textContent = 'Save status link ↗';
        output.replaceChildren('Registration received · ' + result.reviewStatus + ' ', link);
      } catch (error) {
        output.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }
  for (const button of document.querySelectorAll('[data-genesis]')) {
    button.addEventListener('click', () => {
      const program = button.dataset.genesis;
      const registrations = storageValue('mandavex-genesis-local', {});
      registrations[program] = { savedAt: new Date().toISOString(), wallet: account || null };
      const saved = saveStorage('mandavex-genesis-local', registrations);
      $('#' + program + '-result').textContent = saved ? 'Saved on this device.' : 'Device storage is unavailable.';
    });
  }
}
