const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createHash, generateKeyPairSync, randomBytes, sign } = require('node:crypto');
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { ContractFactory, JsonRpcProvider, ZeroAddress, ZeroHash, id, keccak256 } = require('ethers');
const { authorization, authorizationTypes } = require('../sdk/index.cjs');
const { createHybridGateway, fingerprintPublicKey, pqMessage, SUITE, verifyReleasePassport } = require('../gateway/hybrid.cjs');
const { createApplication } = require('../server.cjs');
const artifact = require('../build/authority.json');
const fixtures = require('../build/test-contracts.json');

const port = 19546;
const provider = new JsonRpcProvider('http://127.0.0.1:' + port, 31337, { staticNetwork: true, cacheTimeout: -1 });
const now = () => Math.floor(Date.now() / 1000);
const hash = (bytes) => '0x' + createHash('sha256').update(bytes).digest('hex');
const randomId = () => '0x' + randomBytes(32).toString('hex');

let node, started = false, owner, contributor, reviewer, second, outsider, guard, registry, codePin;
const gas = {};
async function mined(signer, name, ...args) {
  const receipt = await (await guard.connect(signer)[name](...args)).wait();
  gas[name] = Math.max(Number(receipt.gasUsed), gas[name] ?? 0);
  return receipt;
}
before(async () => {
  node = spawn(process.execPath, ['node_modules/hardhat/dist/src/cli.js', 'node', '--hostname', '127.0.0.1', '--port', String(port)],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let spill = '';
  for (const stream of [node.stdout, node.stderr]) stream.on('data', (chunk) => { spill = (spill + chunk).slice(-1800); });
  for (let attempt = 0; attempt < 60; attempt++) {
    if (node.exitCode != null) throw new Error('EVM start failed: ' + spill);
    try { await provider.send('eth_chainId', []); started = true; break; } catch { await new Promise((resolve) => setTimeout(resolve, 150)); }
  }
  if (!started) throw new Error('Local EVM did not start: ' + spill);
  [owner, contributor, reviewer, second, outsider] = await Promise.all([0,1,2,3,4].map((index) => provider.getSigner(index)));
  const record = fixtures.MockAgentIdV2;
  registry = await new ContractFactory(record.abi, record.creation, owner).deploy();
  await registry.waitForDeployment();
  codePin = keccak256(await provider.getCode(registry.target));
  for (const account of [owner, contributor, reviewer, second]) await (await registry.setBalance(account.address, 1)).wait();
  guard = await new ContractFactory(artifact.abi, artifact.creation, owner).deploy(registry.target, 31337, codePin);
  const deploy = await guard.deploymentTransaction().wait();
  gas.deploy = Number(deploy.gasUsed);
});
after(() => {
  provider.destroy();
  node?.kill();
  if (started) console.log('GENESIS_FIXTURE_GAS ' + JSON.stringify(gas));
});

async function assigned(profile, account = owner) {
  const seed = randomId();
  const taskId = await guard.taskIdFor(account.address, seed);
  const spec = id('Reproduce the exact release checksum');
  const deadline = (await provider.getBlock('latest')).timestamp + 7200;
  await mined(account, 'createTask', seed, spec, deadline, profile,
    profile ? reviewer.address : ZeroAddress, profile === 2 ? second.address : ZeroAddress);
  await mined(account, 'assignContributor', taskId, contributor.address);
  return { taskId, seed, spec, deadline, profile };
}
async function signed({ taskId, profile, spec, deadline }, overrides = {}, signer = owner, domainOverrides = {}) {
  const task = await guard.inspectTask(taskId);
  const message = { principal: owner.address, executor: contributor.address, taskId, scope: spec, artifact: ZeroHash,
    policyId: task.policyId, nonce: BigInt(randomId()), epoch: await guard.authorizationEpoch(owner.address), validAfter: 1,
    validUntil: deadline - 10, revision: 0, maxUses: 1, policyVersion: 1, profile, operation: 1, suite: 1, ...overrides };
  const domain = { name: 'MANDAVEX Authority', version: '2', chainId: 31337, verifyingContract: guard.target, ...domainOverrides };
  return { message, signature: await signer.signTypedData(domain, authorizationTypes, message) };
}
const denied = (contract, method, args, pattern) => assert.rejects(contract[method].staticCall(...args), pattern);

test('identity pins, wrong chain, holder loss, registry revert and malformed return fail closed', async () => {
  const deployer = new ContractFactory(artifact.abi, artifact.creation, owner);
  await assert.rejects(deployer.deploy(registry.target, 56, codePin));
  await assert.rejects(deployer.deploy(registry.target, 31337, ZeroHash));
  const { taskId } = await assigned(0);
  await denied(guard.connect(outsider), 'activateTask', [taskId]);
  await (await registry.setBalance(contributor.address, 0)).wait();
  await denied(guard.connect(contributor), 'activateTask', [taskId]);
  await (await registry.setBalance(contributor.address, 1)).wait();
  for (const mode of [1,2]) {
    await (await registry.setMode(mode)).wait();
    assert.equal(await guard.hasAgentId(owner.address), false);
    await denied(guard.connect(contributor), 'activateTask', [taskId]);
  }
  await (await registry.setMode(0)).wait();
  await mined(contributor, 'activateTask', taskId);
});
test('namespace, EIP-712 scopes, time windows and all nonce invalidation paths', async () => {
  const current = await assigned(1);
  const { taskId, seed } = current;
  assert.notEqual(await guard.taskIdFor(contributor.address, seed), taskId);
  await denied(guard.connect(contributor), 'assignContributor', [taskId, second.address]);
  const prepared = await signed(current);
  const built = authorization({ chainId: 31337, verifyingContract: guard.target, message: prepared.message });
  assert.equal(await guard.authorizationDigest(prepared.message), built.digest);
  await denied(guard.connect(reviewer), 'execute', [prepared.message, prepared.signature, ZeroHash]);
  for (const options of [
    { overrides: { principal: reviewer.address }, signer: reviewer },
    { overrides: { profile: 0 } }, { overrides: { policyId: ZeroHash } }, { overrides: { scope: ZeroHash } },
    { overrides: { validUntil: 2 } }, { overrides: { maxUses: 2 } }, { signer: reviewer },
    { domain: { chainId: 56 } }, { domain: { verifyingContract: registry.target } },
  ]) {
    const envelope = await signed(current, options.overrides, options.signer, options.domain);
    await denied(guard.connect(contributor), 'execute', [envelope.message, envelope.signature, ZeroHash]);
  }
  await mined(owner, 'revokeAuthorization', prepared.message.nonce);
  await denied(guard.connect(contributor), 'execute', [prepared.message, prepared.signature, ZeroHash]);
  const older = await signed(current);
  await mined(owner, 'invalidateAuthorizations');
  await denied(guard.connect(contributor), 'execute', [older.message, older.signature, ZeroHash]);
  const fresh = await signed(current);
  await mined(contributor, 'execute', fresh.message, fresh.signature, ZeroHash);
  assert.equal((await guard.inspectNonce(owner.address, fresh.message.epoch, fresh.message.nonce)).used, 1n);
  await denied(guard.connect(contributor), 'execute', [fresh.message, fresh.signature, ZeroHash]);
});
test('bound ERC-1271 works and malformed magic/no return are rejected', async () => {
  const walletBuild = fixtures.MockERC1271V2;
  const contractWallet = await new ContractFactory(walletBuild.abi, walletBuild.creation, owner).deploy(owner.address);
  await contractWallet.waitForDeployment();
  await (await registry.setBalance(contractWallet.target, 1)).wait();
  const seed = randomId(), spec = id('wallet scoped task'), deadline = (await provider.getBlock('latest')).timestamp + 3600;
  const taskId = await guard.taskIdFor(contractWallet.target, seed);
  for (const [method, args] of [
    ['createTask', [seed,spec,deadline,0,ZeroAddress,ZeroAddress]],
    ['assignContributor', [taskId,contributor.address]],
  ]) await (await contractWallet.callAsWallet(guard.target, guard.interface.encodeFunctionData(method,args))).wait();
  const envelope = await signed({ taskId, profile: 0, spec, deadline }, { principal: contractWallet.target, epoch: 0 });
  for (const mode of [1,2]) {
    await (await contractWallet.setMode(mode)).wait();
    await denied(guard.connect(contributor), 'execute', [envelope.message,envelope.signature,ZeroHash]);
  }
  await (await contractWallet.setMode(0)).wait();
  await mined(contributor, 'execute', envelope.message,envelope.signature,ZeroHash);
  assert.equal((await guard.inspectTask(taskId)).state, 3n);
});
test('two distinct reviewers enforce exact revisions and preserve terminal states', async () => {
  const { taskId } = await assigned(2);
  const v1 = id('artifact 1'), v2 = id('artifact 2');
  await mined(contributor,'activateTask',taskId);
  await mined(contributor,'submitArtifact',taskId,1,v1);
  for (const wrongReviewer of [owner, contributor, outsider]) await denied(guard.connect(wrongReviewer),'reviewArtifact',[taskId,1,v1,1]);
  await mined(reviewer,'reviewArtifact',taskId,1,v1,1);
  await denied(guard.connect(reviewer),'reviewArtifact',[taskId,1,v1,1]);
  assert.equal((await guard.inspectTask(taskId)).state,4n);
  await mined(second,'reviewArtifact',taskId,1,v1,2);
  await mined(contributor,'submitArtifact',taskId,2,v2);
  await denied(guard.connect(reviewer),'reviewArtifact',[taskId,1,v1,1]);
  await denied(guard.connect(reviewer),'reviewArtifact',[taskId,2,v1,1]);
  await mined(reviewer,'reviewArtifact',taskId,2,v2,1);
  await mined(second,'reviewArtifact',taskId,2,v2,1);
  assert.equal((await guard.inspectTask(taskId)).state,6n);
  await denied(guard.connect(owner),'cancelTask',[taskId]);
  await denied(guard.connect(contributor),'submitArtifact',[taskId,3,v1]);
});
test('classical release tickets enforce two-use budget and unique operation IDs', async () => {
  const context = await assigned(0);
  const { taskId } = context;
  const artifactDigest = id('reviewed bytes');
  await mined(contributor,'activateTask',taskId);
  await mined(contributor,'submitArtifact',taskId,1,artifactDigest);
  await mined(owner,'reviewArtifact',taskId,1,artifactDigest,1);
  const { message, signature } = await signed(context,{ operation:3,revision:1,artifact:artifactDigest,maxUses:2 });
  const first = randomId();
  await mined(contributor,'execute',message,signature,first);
  await denied(guard.connect(contributor),'execute',[message,signature,first]);
  await mined(contributor,'execute',message,signature,randomId());
  await denied(guard.connect(contributor),'execute',[message,signature,randomId()]);
});
test('hybrid task reaches reviewed state via real EVM and requires both signatures for actual HTTP artifact access', async () => {
  const context = await assigned(3);
  const { taskId } = context;
  const bytes = Buffer.from('MANDAVEX Genesis protected non-sensitive artifact, local test.\n');
  const digest = hash(bytes);
  const keyPair = generateKeyPairSync('slh-dsa-sha2-128s');
  const spki = keyPair.publicKey.export({ format:'der', type:'spki' }).toString('base64');
  const fingerprint = fingerprintPublicKey(spki);
  const directory = mkdtempSync(join(tmpdir(),'mandavex-genesis-e2e-'));
  const staged = join(directory, taskId.slice(2).toLowerCase());
  mkdirSync(staged);
  writeFileSync(join(staged, '1-' + digest.slice(2) + '.bin'), bytes);
  await mined(contributor,'activateTask',taskId);
  await mined(contributor,'submitArtifact',taskId,1,digest);
  let fixtureClock = now();
  const observe = async ({ taskId: requested }) => {
    const block = await provider.getBlock('latest');
    fixtureClock = Math.max(fixtureClock, block.timestamp);
    const read = await guard.releaseState(requested,{blockTag:block.number});
    const [ownerId, contributorId] = await Promise.all([guard.hasAgentId(read.owner,{blockTag:block.number}),guard.hasAgentId(read.contributor,{blockTag:block.number})]);
    return { taskId:requested,chainId:31337,contract:guard.target,owner:read.owner,contributor:read.contributor,artifact:read.artifact,
      revision:Number(read.revision),profile:Number(read.profile),state:Number(read.state),blockNumber:block.number,blockHash:block.hash,
      blockTimestamp:block.timestamp,identityVerified:ownerId && contributorId };
  };
  const gateway = createHybridGateway({ databasePath: join(directory,'releases.sqlite'), chainId:31337,verifyingContract:guard.target,
    gatewayId:randomId(),stageDir:directory,lookupReleaseState:observe,now:() => fixtureClock,
    authorizeEnrollment: async (pin) => pin.principal === owner.address && pin.fingerprint === fingerprint });
  const server = createApplication({ config:{ chainId:31337, contractAddress:guard.target, fixture:true, deployed:true, abi:artifact.abi },
    gateway, port:0 });
  await once(server,'listening');
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const getBytes = () => fetch(origin + '/release/' + taskId + '/1');
    const post = async (route, data, source = origin) => fetch(origin + '/api/gateway/' + route, { method:'POST',
      headers:{'content-type':'application/json',origin:source},body:JSON.stringify(data) });
    const envelope = async (kind,message) => ({ message, classicalSignature:await owner.signTypedData(gateway.domain,{[kind]:gateway.types[kind]},message),
      pqSignature:sign(null,pqMessage(kind,gateway.domain,message),keyPair.privateKey).toString('base64') });
    const enrollment = await envelope('EnrollKey',{principal:owner.address,fingerprint,epoch:1,nonce:randomId(),validUntil:now()+400,suite:SUITE});
    const enrollBody = {message:enrollment.message,publicKey:spki,classicalSignature:enrollment.classicalSignature,proofOfPossession:enrollment.pqSignature};
    const enroll = await post('enroll',enrollBody);
    assert.equal(enroll.status,200,await enroll.text());
    const auth = await envelope('Release',{principal:owner.address,taskId,artifact:digest,revision:1,keyEpoch:1,keyFingerprint:fingerprint,
      nonce:randomId(),validAfter:now()-5,validUntil:now()+400,profile:3,suite:SUITE});
    assert.equal((await getBytes()).status,404);
    assert.equal((await post('release',auth)).status,400);
    await denied(guard.connect(owner),'reviewArtifact',[taskId,1,digest,1]);
    await mined(reviewer,'reviewArtifact',taskId,1,digest,1);
    const down = await signed(context,{operation:3,artifact:digest,revision:1});
    await denied(guard.connect(contributor),'execute',[down.message,down.signature,randomId()]);
    assert.equal((await post('release',auth,'https://foreign.example')).status,403);
    assert.equal((await post('release',{...auth,pqSignature:undefined})).status,400);
    assert.equal((await getBytes()).status,404);
    const results = await Promise.all([post('release',auth),post('release',auth)]);
    const details = await Promise.all(results.map((result) => result.clone().text()));
    assert.deepEqual(results.map((result)=>result.status),[200,200],details.join(' | '));
    const receipts = await Promise.all(results.map((result)=>result.json()));
    assert.deepEqual(receipts.map((result)=>result.alreadyPublished).sort(),[false,true]);
    const download = await getBytes();
    assert.equal(download.status,200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
    const passport = receipts[0].passport;
    const result = verifyReleasePassport(passport,{domain:gateway.domain,pinnedFingerprint:fingerprint,
      canonicalObservation:await observe({taskId}),artifactBytes:bytes});
    assert.equal(result.chainEvidence,'INDEPENDENTLY_COMPARED');
    assert.equal(result.artifactEvidence,'BYTES_MATCH_SIGNED_ARTIFACT');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});