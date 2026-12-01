const REGISTRY = '0x60b9262456de011f7d15a54cdd8c48baaa8b022f';
const GENESIS_API_ENDPOINT = document.querySelector('meta[name="mandavex-genesis-api"]')?.content || '/api/genesis';
const ROOT = document.querySelector('#root');
ROOT.innerHTML = `<header><a class="brand" href="#top"><span class="mark">M</span><span>MANDAVEX<small>PROTOCOL</small></span></a><nav><a href="#protocol">Protocol</a><a href="#identity">Identity</a><a href="#arena">Arena</a><a href="#adoption">Adoption</a><a href="#genesis">Genesis</a><a href="#passport">Passport</a><a href="#developers">Developers</a></nav><button class="outline" id="connect">Connect wallet</button></header>
<section class="hero" id="top"><div class="eyebrow"><i></i> DEMO · BROWSER-ISOLATED EXECUTION · MAINNET AWAITING REVIEW</div><h1>The authority layer for<br><em>autonomous intelligence.</em></h1><p class="lead">Identity is not authority. Autonomy is not permission.</p><p class="sub">MANDAVEX binds an agent’s verified identity to a narrow, signed mandate—and checks that authority at the moment an action executes.</p><div class="actions"><a class="gold" href="#identity">Check my Agent ID <span>↗</span></a><a class="textlink" href="#protocol">Explore the protocol ↓</a></div><div class="heroFoot"><span>01&nbsp; VERIFY IDENTITY</span><span>02&nbsp; ENFORCE AUTHORITY</span><span>03&nbsp; PROVE EXECUTION</span></div></section>
<section class="statement" id="protocol"><div class="sectionLabel">THE PROTOCOL</div><div><h2>Permission that is<br>checked where it matters.</h2><p>A signed mandate defines who may act, on which operation, over what exact payload, and for how long. The guard verifies it at the execution boundary, consumes its nonce, and records the resulting state change on-chain.</p></div></section>
<section class="panel" id="identity"><div class="panelCopy"><div class="sectionLabel">01 / IDENTITY CHECK</div><h2>Start with the<br>connected agent.</h2><p>Read the official Agent ID registry directly on BNB Smart Chain. The registry confirms eligibility only; it does not imply trust or authorize an action.</p><div class="notice">Your address is read from your wallet and queried on-chain. MANDAVEX does not request names, login sessions, private keys, or QR pairing codes.</div></div><div class="card"><div class="cardTop"><span>AGENT ID REGISTRY</span><span class="live"><i></i> BSC · 56</span></div><div class="address" id="address">Connect a wallet you control</div><div class="registry">${REGISTRY}</div><button class="gold full" id="verify" disabled>Verify eligibility <span>→</span></button><div class="result" id="result" aria-live="polite">No read performed yet.</div></div></section>
<section class="arena" id="arena"><div class="sectionLabel">02 / SECURITY ARENA</div><h2>Run the guard.<br><em>Inspect the evidence.</em></h2><p class="arenaIntro">The public Arena runs the compiled Solidity Guard in a browser-side, in-memory EVM with ephemeral demonstration keys and mock identity fixtures. It makes no RPC request and sends no transaction to a public chain.</p><div class="demoBadge" id="arena-mode" role="status">Starting isolated demonstration runtime…</div><div class="arenaTools"><div><button class="gold" id="compare">Compare open vs protected</button><div class="scenarioList" id="scenarios"><p class="result">Loading the isolated demonstration runtime…</p></div></div><article class="resultCard" aria-live="polite"><div class="sectionLabel">RUNTIME RESULT</div><pre id="arena-result">No scenario run yet.</pre></article></div></section>
<section class="adoption" id="adoption"><div class="sectionLabel">03 / ADOPTION EVIDENCE</div><h2>Measured from public chain evidence.</h2><p>Only confirmed BNB Smart Chain Guard receipts with canonical blocks and block-pinned Agent ID reads can become candidate records. Local Arena runs never enter this report, and candidate counts are not an official award determination.</p><div class="adoptionStatus" id="adoption-status" role="status">Loading the evidence snapshot…</div><div class="adoptionGrid"><article><span class="sectionLabel">SCAN STATUS</span><strong id="adoption-scan">—</strong><small id="adoption-scan-note">Waiting for the build snapshot.</small></article><article><span class="sectionLabel">CANDIDATE SENDERS</span><strong id="adoption-candidates">—</strong><small>Direct senders only; historical identity is checked at the receipt block.</small></article><article><span class="sectionLabel">QUALIFYING COUNT</span><strong id="adoption-qualifying">—</strong><small>Organizer rules still determine competition eligibility.</small></article></div><p class="adoptionFoot">Snapshot <time id="adoption-built-at">—</time> · <a class="textlink" href="https://github.com/MANDAVEX/protocol/blob/main/docs/DEVELOPER_QUICKSTART.md#adoption-evidence-indexer-pre-deployment" rel="noreferrer">Indexer method and limitations ↗</a></p></section>
<section class="genesis" id="genesis"><div><div class="sectionLabel">04 / GENESIS PRE-LAUNCH</div><h2>Prepare to participate.</h2><p>Shared registration is not active on this preview. The form reports success only after a configured service confirms receipt. Device-only notes are not registrations, eligibility, credentials, or on-chain activity.</p></div><div class="genesisCards"><article class="card"><div class="sectionLabel">GENESIS 1000</div><h3>Founding community</h3><p>Optional public X handle. Founding membership and priority access require eligibility review.</p><label class="fieldLabel" for="genesis-handle">Public X handle (optional)</label><input class="field" id="genesis-handle" maxlength="16" autocomplete="off" placeholder="@handle"><button class="outline" data-register="community">Register interest</button><button class="quiet" data-genesis="community">Save a device-only note</button><div class="result" id="community-result" aria-live="polite"></div></article><article class="card"><div class="sectionLabel">GENESIS AGENT 100</div><h3>Agent ID holder pathway</h3><p>Voluntary public wallet address with a read-only Agent ID check. Registration does not create competition qualification.</p><label class="fieldLabel" for="genesis-agent-wallet">Public Agent ID wallet address</label><input class="field" id="genesis-agent-wallet" inputmode="text" autocomplete="off" placeholder="0x…"><button class="outline" data-register="agent">Check identity and register</button><button class="quiet" data-genesis="agent">Save a device-only note</button><div class="result" id="agent-result" aria-live="polite"></div></article></div></section>
<section class="passport" id="passport"><div><div class="sectionLabel">05 / AGENT PASSPORT</div><h2>Verify public identity.</h2><p>Share a read-only Agent ID check at a public URL. Results show the registry response at lookup time. They are not a credential, safety score, or production-interaction record.</p></div><div class="card"><div class="cardTop"><span>PUBLIC IDENTITY CHECK</span><span class="live">BNB CHAIN · 56</span></div><div class="address" id="passport-address">No wallet connected</div><div class="result" id="passport-identity" aria-live="polite">Connect a wallet or open a share link with a public address.</div><a id="passport-share" class="textlink" hidden>Open shareable verification URL ↗</a><div class="sectionLabel" style="margin-top:24px">LOCAL PROOF EXPLORER · SIMULATION RECEIPTS ONLY</div><div class="result" id="passport-evidence">No local Arena results.</div><div class="proofList" id="proof-explorer" aria-live="polite"></div></div></section>
<section class="developers" id="developers"><div><div class="sectionLabel">06 / DEVELOPER PORTAL</div><h2>Bind identity to a narrow permission.</h2><p>The local SDK prepares EIP-712 mandate data, encodes the Guard call and verifies task receipts. A wallet-backed production task interface is implemented but disabled until deployment, exact bytecode and independent source review are verified.</p><a class="textlink" href="https://github.com/MANDAVEX/protocol/blob/main/docs/DEVELOPER_QUICKSTART.md" rel="noreferrer">Developer quickstart ↗</a></div><pre class="developerCode"><code>const typed = typedMandate(mandate, 31337, guardAddress);\nconst callData = encodeExecute(mandate, payloadBytes, signature);\nconst evidence = verifyReceipt(receipt, expected, guardAddress);</code></pre></section>
<section class="metrics" id="status"><div><span class="sectionLabel">MAINNET</span><p>Awaiting reviewed deployment</p><small>No mainnet Guard or protocol interaction is available yet. Production controls stay disabled.</small></div><div><span class="sectionLabel">DEMO ACTIVITY</span><p>Session evidence only</p><small>Browser Arena runs use demonstration identities. They do not count as users, adoption, or competition participants.</small></div><div><span class="sectionLabel">COMPETITION WINDOW</span><p>Closes 09 Dec 2026 · 08:00 UTC</p><small>The Innovation Award requires a live product and at least 30 distinct Agent ID addresses interacting with submitted contracts during the official period. Organizers determine qualification.</small></div></section>
<footer><span>MANDAVEX <b>·</b> BUILD FIRST. PROVE EVERYTHING.</span><span>Experimental software · No user assets held · Not audited</span><span>Preview build <code id="build-id">development</code></span></footer>`;

const workflowLink = document.createElement('a'); workflowLink.href = '#production'; workflowLink.textContent = 'Task flow';
document.querySelector('nav').insertBefore(workflowLink, document.querySelector('nav a[href="#adoption"]'));
const mission = document.createElement('section');
mission.id = 'mission-control';
mission.className = 'missionControl';
mission.innerHTML = `<div><h2>Mission Control</h2><p id="mission-status" role="status">Checking release status…</p></div><div class="missionLinks"><a class="outline" href="#identity">Check Agent ID</a><a class="outline" href="#starter-tasks">Select a starter task</a><a class="outline" href="#production">Open task workflow</a><a class="outline" href="#passport">Inspect proofs</a><a class="textlink" href="?judge=1">Judge walkthrough ↗</a></div>`;
document.querySelector('#top').after(mission);
const entry = document.querySelector('#top .actions .textlink');
entry.href = '#mission-control';
entry.textContent = 'Open Mission Control ↓';
document.querySelector('#developers .textlink').after(document.createTextNode(' · '));
const walletInstructions = document.createElement('a');
walletInstructions.className = 'textlink';
walletInstructions.href = 'https://github.com/MANDAVEX/protocol/blob/main/docs/AGENTIC_WALLET_WORKFLOW.md';
walletInstructions.textContent = 'Binance Agentic Wallet guide ↗';
document.querySelector('#developers .textlink').nextSibling.after(walletInstructions);
const workflowSection = document.createElement('section');
workflowSection.className = 'production';
workflowSection.id = 'production';
workflowSection.innerHTML = `<div class="sectionLabel">03 / TASK WORKFLOW</div><h2>One task. Two holders.<br><em>One exact artifact.</em></h2><p class="productionIntro">When an independently reviewed deployment is enabled, this interface prepares a bounded owner mandate and submits the signed task package through your connected wallet. File hashing happens in this browser; artifact bytes are not uploaded. Every signature and transaction requires your own wallet approval.</p><div id="production-status" class="adoptionStatus" role="status">Checking reviewed deployment configuration…</div><div class="productionGrid"><article class="card"><div class="sectionLabel">OWNER · PREPARE AND SIGN</div><label class="fieldLabel" for="production-action">Task operation</label><select class="field" id="production-action"><option value="submit">Authorize task submission</option><option value="accept">Authorize task acceptance</option></select><label class="fieldLabel" for="production-executor">Named executor wallet</label><input class="field" id="production-executor" autocomplete="off" placeholder="0x…"><label class="fieldLabel" for="production-task-id">Task ID · bytes32</label><div class="productionInline"><input class="field" id="production-task-id" autocomplete="off" placeholder="0x…"><button class="outline" id="production-new-task" type="button">Generate</button></div><label class="fieldLabel" for="production-artifact-hash">Artifact hash · keccak256 bytes32</label><input class="field" id="production-artifact-hash" autocomplete="off" placeholder="0x…"><label class="fieldLabel" for="production-artifact-file">Or hash a local file in this browser</label><input class="field" id="production-artifact-file" type="file"><p class="productionNote">The reviewer must inspect the artifact independently. A hash commits to bytes; it does not prove their meaning or quality.</p><button class="gold full" id="production-prepare" type="button">Prepare and sign EIP-712 mandate</button></article><article class="card"><div class="sectionLabel">NAMED EXECUTOR · SUBMIT</div><label class="fieldLabel" for="production-package">Signed task package JSON</label><textarea class="field productionPackage" id="production-package" spellcheck="false" placeholder="Paste or create a signed task package"></textarea><div class="productionButtons"><button class="outline" id="production-copy" type="button">Copy signed package</button><button class="gold" id="production-execute" type="button">Execute with wallet</button></div><p class="productionNote">The executor wallet must match the package. Before execution, the interface checks chain 56, Guard bytecode, registry, Agent ID balances, task state and artifact hash. Your wallet shows the final transaction and fee prompt.</p></article></div></section>`;
workflowSection.querySelector('h2').innerHTML = 'One task. Two ways to close.<br><em>One exact artifact.</em>';
workflowSection.querySelector('.productionIntro').textContent = 'Choose owner acceptance or independent third-party review. Task artifacts are hashed in this browser; bytes are not uploaded. Confidential exchange is disabled until recipient key management is independently verified. Every signature and transaction requires wallet approval.';
workflowSection.querySelector('#production-action').innerHTML = '<option value="submit">Authorize contributor submission</option><option value="owner-accept">Owner acceptance · non-independent</option><option value="independent-review">Independent review · third party</option>';
workflowSection.querySelector('.productionNote').textContent = 'Independent review requires a reviewer other than both owner and contributor. Owner acceptance is recorded separately and is never labeled independent. A hash commits to bytes; it does not prove meaning or quality.';
workflowSection.querySelector('#production-prepare').disabled = true;
workflowSection.querySelector('#production-execute').disabled = true;
const starterTaskData = [
  { id: 'F50-01', title: 'Review a public protocol specification', artifact: 'A short memo naming one claim, its public source, and reproducible evidence.', close: 'Owner acceptance or a separate third-party review.' },
  { id: 'F50-02', title: 'Reproduce a release checksum', artifact: 'The upstream tag, checksum command, and observed digest.', close: 'Bind the exact report hash to an explicit close mode.' },
  { id: 'F50-03', title: 'Check a technical summary’s citations', artifact: 'A source-to-claim matrix with supported and unsupported claims.', close: 'Owner acceptance or a separate third-party review.' },
  { id: 'F50-04', title: 'Reproduce one public-data aggregate', artifact: 'A small script, public source URL, command, and output digest.', close: 'Bind the same task and artifact commitment on close.' },
  { id: 'F50-05', title: 'Independently reproduce a submitted check', artifact: 'Reproduction notes and evidence for one prior F50 result.', close: 'Third-party reviewer must differ from owner and contributor.' },
];
const starterTaskSection = document.createElement('section');
starterTaskSection.id = 'starter-tasks';
starterTaskSection.className = 'starterTasks';
starterTaskSection.innerHTML = `<div class="sectionLabel">FOUNDING 50 · PUBLIC STARTER TASKS</div><h2>Begin with work another person can verify.</h2><p class="starterTaskIntro">These templates prepare a task for an Agent ID holder. Selecting one creates a fresh task ID and fills the submission form. The description stays off chain and is not cryptographically bound by the Guard; the signed mandate binds the submitted artifact hash.</p><div class="starterTaskGrid">${starterTaskData.map((task) => `<article class="starterTask card"><div class="sectionLabel">${task.id}</div><h3>${task.title}</h3><p><b>Artifact</b>${task.artifact}</p><p><b>Close</b>${task.close}</p><button class="outline" type="button" data-starter-task="${task.id}">Prepare ${task.id}</button></article>`).join('')}</div><p class="starterTaskStatus" id="starter-task-status" role="status">Production signing stays disabled until a reviewed deployment is activated.</p>`;
document.querySelector('#arena').after(starterTaskSection);
starterTaskSection.after(workflowSection);
starterTaskSection.querySelectorAll('[data-starter-task]').forEach((button) => button.addEventListener('click', () => {
  const selected = starterTaskData.find((task) => task.id === button.dataset.starterTask);
  if (!selected) return;
  const randomId = crypto.getRandomValues(new Uint8Array(32));
  const taskId = `0x${Array.from(randomId, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  document.querySelector('#production-action').value = 'submit';
  document.querySelector('#production-task-id').value = taskId;
  document.querySelector('#production-executor').value = '';
  document.querySelector('#production-artifact-hash').value = '';
  document.querySelector('#production-artifact-file').value = '';
  const status = document.querySelector('#starter-task-status');
  status.textContent = `${selected.id} selected · fresh task ID generated · add the named contributor and artifact. The task description is off chain. No wallet action was requested.`;
  document.querySelector('#production').scrollIntoView({ block: 'start', behavior: 'smooth' });
  document.querySelector('#production-executor').focus({ preventScroll: true });
}));
import('./production-workflow.bundle.js').then(({ mountProductionWorkflow }) => mountProductionWorkflow()).catch(() => {
  const workflowStatus = document.querySelector('#production-status');
  workflowStatus.textContent = 'BLOCKED · Production workflow module is unavailable. No wallet request was made.';
  document.querySelector('#mission-status').textContent = 'Production task workflow unavailable. Try the isolated Arena.';
  document.querySelector('#production-prepare').disabled = true;
  document.querySelector('#production-execute').disabled = true;
});

const judgeMode = new URLSearchParams(location.search).get('judge') === '1' || location.pathname.endsWith('/judge');
if (judgeMode) {
  const route = document.createElement('main'); route.id = 'judge-route'; route.className = 'judgeRoute';
  route.innerHTML = `<div class="eyebrow"><i></i> MANDAVEX · JUDGE EXPERIENCE · ISOLATED DEMO</div><h1>Identity is not authority.</h1><p class="lead">Agent ID establishes identity. A mandate narrows authority. The Guard checks it when the action executes.</p><div class="judgeSteps"><article><b>01 · IDENTITY</b><p>Issuer and executor must pass registry balance checks.</p></article><article><b>02 · AUTHORITY</b><p>EIP-712 binds chain, Guard, operation, exact payload, expiry and use count.</p></article><article><b>03 · REVIEW</b><p>A distinct reviewer accepts only the submitted task and matching artifact commitment.</p></article><article><b>04 · PROOF</b><p>Local receipts are inspectable simulation evidence; production proof is unavailable.</p></article></div><div class="judgeActions"><button class="gold" data-judge-run="valid">Run authorized action</button><button class="outline" data-judge-run="scope-violation">Try unauthorized scope</button><button class="outline" data-judge-run="invalid-identity">Try ineligible executor</button><a class="textlink" href="./">Full product ↗</a></div><p class="judgeDisclosure">DEMO · Browser-isolated EVM · ephemeral demonstration identities · no RPC or public-chain transaction. Production Guard: not deployed. Independent review: pending. Qualifying adoption: 0 verified.</p><pre class="judgeEvidence" id="judge-evidence" aria-live="polite">Choose a demonstration to inspect actual local EVM evidence.</pre>`;
  document.querySelector('.hero').before(route);
  route.querySelector('.judgeSteps article:nth-child(3) p').textContent = 'Owner acceptance is explicitly non-independent; third-party review requires an address distinct from owner and contributor.';
  route.querySelector('.judgeSteps article:nth-child(4) p').textContent = 'Inspect the task event and artifact commitment in a local receipt.';
  route.querySelector('.judgeDisclosure').textContent = 'DEMO · Browser-isolated EVM · ephemeral demonstration identities · no RPC or public-chain transaction.';
  document.querySelectorAll('[data-judge-run]').forEach((button) => button.addEventListener('click', async () => {
    const id = button.dataset.judgeRun;
    const scenario = id === 'valid' ? 'valid signed action' : id.replaceAll('-', ' ');
    const target = [...document.querySelectorAll('.scenario')].find((item) => item.textContent.toLowerCase().includes(scenario));
    document.querySelector('#judge-evidence').textContent = 'Running in isolated EVM…';
    if (!target) { document.querySelector('#judge-evidence').textContent = 'Scenario unavailable. No production action was attempted.'; return; }
    const resultNode = document.querySelector('#arena-result');
    const completed = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (resultNode.textContent.includes('"result": "PASS"') || resultNode.textContent.includes('"rejection"')) { observer.disconnect(); resolve(); }
      });
      observer.observe(resultNode, { childList: true, characterData: true, subtree: true });
      setTimeout(() => { observer.disconnect(); resolve(); }, 30000);
    });
    target.click();
    await completed;
    document.querySelector('#judge-evidence').textContent = document.querySelector('#arena-result').textContent;
  }));
}

document.querySelector('nav a[href="#passport"]').textContent = 'Proofs / Passport';
const buildVersion = new URL(import.meta.url).searchParams.get('v') || 'local';
document.querySelector('#build-id').textContent = `${buildVersion} · local source`;
fetch(`build-info.json?v=${encodeURIComponent(buildVersion)}`).then((response) => {
  if (!response.ok) throw new Error('Build metadata unavailable');
  return response.json();
}).then((build) => {
  document.querySelector('#build-id').textContent = `${build.commit.slice(0, 7)} · ${build.builtAt}`;
}).catch(() => {});

fetch(`adoption-status.json?v=${encodeURIComponent(buildVersion)}`).then((response) => {
  if (!response.ok) throw new Error('Adoption snapshot unavailable');
  return response.json();
}).then((snapshot) => {
  document.querySelector('#adoption-status').textContent = `${snapshot.evidenceStatus} · ${snapshot.reason}`;
  document.querySelector('#adoption-scan').textContent = snapshot.scanStatus;
  document.querySelector('#adoption-scan-note').textContent = snapshot.scanRange
    ? `Confirmed BSC blocks ${snapshot.scanRange.from.toLocaleString()}–${snapshot.scanRange.to.toLocaleString()}.`
    : snapshot.guardAddress ? 'A deployment is recorded, but no matching scan is available.' : 'No deployed Guard is recorded; no chain scan was run.';
  document.querySelector('#adoption-candidates').textContent = Number.isSafeInteger(snapshot.candidateCount) ? String(snapshot.candidateCount) : '—';
  document.querySelector('#adoption-qualifying').textContent = Number.isSafeInteger(snapshot.qualifyingCount) ? String(snapshot.qualifyingCount) : '—';
  const timestamp = document.querySelector('#adoption-built-at');
  timestamp.dateTime = snapshot.builtAt;
  timestamp.textContent = new Date(snapshot.builtAt).toISOString();
}).catch(() => {
  document.querySelector('#adoption-status').textContent = 'BLOCKED · The public evidence snapshot could not be loaded.';
  document.querySelector('#adoption-scan').textContent = 'UNAVAILABLE';
  document.querySelector('#adoption-scan-note').textContent = 'No adoption count is displayed without its evidence snapshot.';
});

const connectButton = document.querySelector('#connect');
const verifyButton = document.querySelector('#verify');
const status = document.querySelector('#result');
let account = '';

function renderPassport() {
  document.querySelector('#passport-address').textContent = account || 'No wallet connected';
  const items = JSON.parse(localStorage.getItem('mandavex-arena-results') || '[]');
  document.querySelector('#passport-evidence').textContent = items.length ? `${items.length} local Arena run${items.length === 1 ? '' : 's'} saved on this device. These fixture hashes are not public-chain transactions.` : 'No local Arena results saved.';
  const explorer = document.querySelector('#proof-explorer'); explorer.replaceChildren();
  for (const item of items) for (const receipt of item.receipts || []) {
    const entry = document.createElement('details');
    const heading = document.createElement('summary'); heading.textContent = `${item.scenario} · ${item.result} · local block ${receipt.blockNumber}`;
    const hash = document.createElement('code'); hash.textContent = receipt.transactionHash;
    const events = document.createElement('div'); events.className = 'result'; events.textContent = `Events: ${(receipt.events || []).join(', ') || 'none'}`;
    entry.append(heading, hash, events); explorer.append(entry);
  }
  const share = document.querySelector('#passport-share');
  if (account) { share.href = `${location.origin}${location.pathname}?passport=${encodeURIComponent(account)}#passport`; share.hidden = false; }
}
renderPassport();

const genesisReference = new URLSearchParams(location.search).get('genesis');
if (genesisReference) {
  const output = document.querySelector('#community-result');
  output.textContent = 'Looking up the shared registration reference…';
  const statusUrl = new URL(GENESIS_API_ENDPOINT, location.href);
  statusUrl.searchParams.set('id', genesisReference);
  fetch(statusUrl).then(async (response) => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || `Status lookup returned ${response.status}`);
    const item = data.registration;
    document.querySelector(`#${item.program}-result`).textContent = `REGISTRATION STATUS · ${item.review_status} · Agent ID ${item.identity_status} · recorded ${item.created_at}. This is not a credential or competition qualification.`;
    document.querySelector('#genesis').scrollIntoView({ block: 'start' });
  }).catch((error) => { output.textContent = `Shared status unavailable: ${error.message}`; });
}

async function verifyPublicPassport(address) {
  const output = document.querySelector('#passport-identity');
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) { output.textContent = 'The share link does not contain a valid public address.'; return; }
  output.textContent = 'Reading the official Agent ID registry…';
  const calldata = `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}`;
  try {
    const rpc = (method, params) => fetch('https://bsc-dataseed.binance.org', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((response) => response.json());
    const chain = await rpc('eth_chainId', []);
    if (chain.error || BigInt(chain.result) !== 56n) throw new Error('Unexpected registry network');
    const height = await rpc('eth_blockNumber', []);
    if (height.error || !height.result) throw new Error('Registry height unavailable');
    const blockNumber = Number(BigInt(height.result));
    const response = await rpc('eth_call', [{ to: REGISTRY, data: calldata }, height.result]);
    if (response.error || !response.result) throw new Error('Registry unavailable');
    const balance = BigInt(response.result);
    const observedAt = new Date().toISOString();
    output.textContent = balance > 0n ? `VERIFIED AT LOOKUP · ${observedAt} · BNB Chain block ${blockNumber} · balanceOf returned ${balance}. Registry: ${REGISTRY}.` : `NO AGENT ID AT LOOKUP · ${observedAt} · BNB Chain block ${blockNumber} · balanceOf returned 0. Registry: ${REGISTRY}.`;
  } catch { output.textContent = 'Identity status unknown. The official registry could not be read; no eligibility claim is made.'; }
}
const passportAddress = new URLSearchParams(location.search).get('passport');
if (passportAddress) {
  document.querySelector('#passport-address').textContent = passportAddress;
  const share = document.querySelector('#passport-share'); share.href = `${location.origin}${location.pathname}?passport=${encodeURIComponent(passportAddress)}#passport`; share.hidden = false;
  verifyPublicPassport(passportAddress);
}

const scenarioDefs = [
  ['collaboration', 'Permission-bound task handoff'],
  ['valid', 'Valid signed action'], ['unauthorized-executor', 'Unauthorized executor'], ['invalid-identity', 'Invalid identity'],
  ['expired', 'Expired mandate'], ['revoked', 'Revoked mandate'], ['payload-tampering', 'Payload tampering'],
  ['scope-violation', 'Scope violation'], ['replay', 'Replay attempt'], ['invalid-signature', 'Invalid signature'],
  ['cross-chain', 'Cross-chain replay'], ['cross-contract', 'Cross-contract replay'], ['concurrent-consumption', 'Same-block duplicate'],
  ['prompt-injection', 'Synthetic prompt injection'],
].map(([id, label]) => ({ id, label }));
const pendingArenaRequests = new Map();
let arenaWorker = null;
let arenaRequestId = 0;
function requestWorker(type, scenario) {
  const requestId = String(++arenaRequestId);
  return new Promise((resolve, reject) => {
    pendingArenaRequests.set(requestId, { resolve, reject });
    arenaWorker.postMessage({ requestId, type, scenario });
  });
}
function showScenarios(scenarios, runner) {
  const list = document.querySelector('#scenarios'); list.replaceChildren();
  for (const scenario of scenarios) {
    const button = document.createElement('button'); button.className = 'scenario'; button.textContent = scenario.label;
    button.addEventListener('click', async () => {
      button.disabled = true; document.querySelector('#arena-result').textContent = `Running ${scenario.label} in isolated demo execution…`;
      try {
        const result = await runner(scenario.id);
        const saved = JSON.parse(localStorage.getItem('mandavex-arena-results') || '[]');
        const receipts = result.receipts || (result.receipt ? [result.receipt] : []);
        const receiptSummary = receipts.map((receipt) => ({ transactionHash: receipt.transactionHash, blockNumber: receipt.blockNumber, events: (receipt.logs || []).map((log) => log.name).filter(Boolean) }));
        saved.unshift({ scenario: result.scenario, result: result.result, receipts: receiptSummary, at: new Date().toISOString() });
        localStorage.setItem('mandavex-arena-results', JSON.stringify(saved.slice(0, 30)));
        document.querySelector('#arena-result').textContent = JSON.stringify(result, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2);
        renderPassport();
      } catch (error) { document.querySelector('#arena-result').textContent = `Demo execution failed: ${error.message}`; }
      finally { button.disabled = false; }
    });
    list.append(button);
  }
}
async function initializeArena() {
  const mode = document.querySelector('#arena-mode');
  try {
    const artifactsUrl = new URL(`./arena-artifacts.json?v=${encodeURIComponent(buildVersion)}`, import.meta.url);
    const artifactsResponse = await fetch(artifactsUrl);
    if (!artifactsResponse.ok) throw new Error('Browser EVM build is not present');
    arenaWorker = new Worker(new URL(`./arena-worker.js?v=${encodeURIComponent(buildVersion)}`, import.meta.url), { type: 'module' });
    arenaWorker.onmessage = ({ data }) => {
      const pending = pendingArenaRequests.get(data.requestId); if (!pending) return;
      pendingArenaRequests.delete(data.requestId);
      if (data.error) pending.reject(new Error(data.error)); else pending.resolve(data.result);
    };
    arenaWorker.onerror = (error) => { for (const pending of pendingArenaRequests.values()) pending.reject(new Error(error.message || 'Browser worker stopped')); pendingArenaRequests.clear(); };
    await requestWorker('init');
    mode.textContent = 'DEMO · browser-side EVM · ephemeral keys · no RPC';
    showScenarios(scenarioDefs, async (scenario) => requestWorker('run', scenario));
  } catch {
    try {
      const response = await fetch('/api/scenarios'); if (!response.ok) throw new Error('local Arena unavailable');
      const { scenarios } = await response.json();
      mode.textContent = 'DEMO · local Hardhat EVM · controlled test accounts';
      showScenarios(scenarios, async (scenario) => { const result = await fetch(`/api/run/${scenario}`, { method: 'POST' }); return result.json(); });
    } catch {
      mode.textContent = 'DEMO runtime unavailable · production transactions disabled';
      document.querySelector('#scenarios').innerHTML = '<p class="result">The demonstration runtime could not start. No production transaction was attempted.</p>';
    }
  }
}
initializeArena();

document.querySelector('#compare').addEventListener('click', async (event) => {
  const button = event.currentTarget; button.disabled = true;
  try {
    const result = arenaWorker ? await requestWorker('compare') : await (await fetch('/api/compare', { method: 'POST' })).json();
    document.querySelector('#arena-result').textContent = JSON.stringify(result, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2);
  } catch (error) { document.querySelector('#arena-result').textContent = `Comparison failed: ${error.message}`; }
  finally { button.disabled = false; }
});

document.querySelectorAll('[data-register]').forEach((button) => button.addEventListener('click', async () => {
  const program = button.dataset.register;
  const output = document.querySelector(`#${program}-result`);
  const payload = program === 'community'
    ? { program, handle: document.querySelector('#genesis-handle').value.trim() || undefined }
    : { program, wallet: document.querySelector('#genesis-agent-wallet').value.trim() };
  button.disabled = true;
  output.textContent = 'Submitting to the shared registration service…';
  try {
    const response = await fetch(new URL(GENESIS_API_ENDPOINT, location.href), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || `Service returned ${response.status}`);
    output.replaceChildren(document.createTextNode(`REGISTERED · ${result.registrationId} · review ${result.reviewStatus} · Agent ID ${result.identityStatus} · no credential issued. `));
    const statusLink = document.createElement('a'); statusLink.className = 'textlink'; statusLink.href = `${location.origin}${location.pathname}?genesis=${encodeURIComponent(result.registrationId)}#genesis`; statusLink.textContent = 'Save status link ↗';
    output.append(statusLink);
  } catch (error) {
    output.textContent = `Shared registration unavailable; nothing was submitted. ${error.message} You may save a device-only reminder below.`;
  } finally { button.disabled = false; }
}));
document.querySelectorAll('[data-genesis]').forEach((button) => button.addEventListener('click', () => {
  const program = button.dataset.genesis;
  const registrations = JSON.parse(localStorage.getItem('mandavex-genesis-local') || '{}');
  registrations[program] = { savedAt: new Date().toISOString(), wallet: account || null };
  localStorage.setItem('mandavex-genesis-local', JSON.stringify(registrations));
  document.querySelector(`#${program}-result`).textContent = 'Saved on this device only. Not submitted or counted as a participant.';
}));

connectButton.addEventListener('click', async () => {
  status.textContent = '';
  if (!window.ethereum) { status.textContent = 'No browser wallet found. Use a wallet you control; never share a seed phrase or pairing code.'; return; }
  try {
    [account] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    connectButton.textContent = `${account.slice(0, 6)}…${account.slice(-4)}`;
    document.querySelector('#address').textContent = account;
    renderPassport();
    const genesisWallet = document.querySelector('#genesis-agent-wallet'); if (genesisWallet && !genesisWallet.value) genesisWallet.value = account;
    verifyPublicPassport(account);
    verifyButton.disabled = false;
    if (await window.ethereum.request({ method: 'eth_chainId' }) !== '0x38') status.textContent = 'Connected. Switch your wallet to BNB Smart Chain (56) before an on-chain workflow.';
  } catch { status.textContent = 'Wallet connection was cancelled or unavailable.'; }
});

verifyButton.addEventListener('click', async () => {
  if (!account) return;
  verifyButton.disabled = true;
  status.textContent = 'Checking the official Agent ID registry on BNB Smart Chain…';
  const calldata = `0x70a08231${account.slice(2).toLowerCase().padStart(64, '0')}`;
  try {
    const response = await fetch('https://bsc-dataseed.binance.org', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: REGISTRY, data: calldata }, 'latest'] }) });
    const data = await response.json();
    if (!response.ok || data.error || !data.result) throw new Error('RPC unavailable');
    status.textContent = BigInt(data.result) > 0n ? 'Agent ID eligibility confirmed for this address at the time of this read. This does not grant action authority.' : 'No Agent ID found for this connected address. Eligibility is checked again at execution.';
  } catch { status.textContent = 'Registry read unavailable. Eligibility is unknown; authorization must fail closed.'; }
  finally { verifyButton.disabled = false; }
});
