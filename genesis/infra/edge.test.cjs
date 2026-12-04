const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { generateKeyPairSync, randomBytes, sign } = require('node:crypto');
const { test } = require('node:test');
const { Interface, Wallet, keccak256, toQuantity } = require('ethers');
const { Miniflare } = require('miniflare');
const signing = require('../gateway/signing.cjs');
const manifest = require('../deployments/verified-mainnet.json');

const origin = 'https://api.mandavex.dev';
const id = () => '0x' + randomBytes(32).toString('hex');
const rpcAbi = new Interface([
  'function agentId() view returns(address)', 'function balanceOf(address) view returns(uint256)',
  'function releaseState(bytes32) view returns(address,address,bytes32,uint32,uint8,uint8)',
]);

test('workerd SQLite gateway denies release without SLH-DSA and commits exact bytes only once', async (t) => {
  const compilation = spawnSync(process.execPath, [join(__dirname, 'build-edge.cjs')], { encoding: 'utf8' });
  assert.equal(compilation.status, 0, compilation.stderr);
  const authorityCode = '0x60016000';
  const registryCode = '0x60026000';
  const module = readFileSync(join(__dirname, '../var/edge-gateway.mjs'), 'utf8')
    .replaceAll(manifest.runtimeCodeHash, keccak256(authorityCode))
    .replaceAll(manifest.registryCodeHash, keccak256(registryCode));
  const wallet = Wallet.createRandom();
  const contributor = Wallet.createRandom();
  const key = generateKeyPairSync('slh-dsa-sha2-128s');
  const publicKey = key.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const fingerprint = signing.fingerprintPublicKey(publicKey);
  const stager = randomBytes(32).toString('hex');
  const taskId = id();
  const input = Buffer.from('Private Genesis artifact; isolated fixture only.');
  const commitment = signing.sha256(input);
  const name = 'genesis-edge-test';
  const now = () => Math.floor(Date.now() / 1000);
  const anchor = { number: toQuantity(manifest.deploymentBlock + 500), hash: id(), timestamp: toQuantity(now()) };
  const fakeRpc = async (request) => {
    const { id, method, params } = await request.json();
    const address = params?.[0]?.to?.toLowerCase();
    let result;
    switch (method) {
      case 'eth_chainId': result = '0x38'; break;
      case 'eth_getBlockByNumber': result = anchor; break;
      case 'eth_getCode':
        result = params[0].toLowerCase() === manifest.contractAddress.toLowerCase() ? authorityCode : registryCode;
        break;
      case 'eth_call': {
        const name = rpcAbi.getFunction(params[0].data.slice(0, 10)).name;
        const outputs = {
          agentId: [manifest.registryAddress], balanceOf: [1n],
          releaseState: [wallet.address, contributor.address, commitment, 1, 3, 6],
        };
        assert.ok([manifest.registryAddress.toLowerCase(), manifest.contractAddress.toLowerCase()].includes(address));
        result = rpcAbi.encodeFunctionResult(name, outputs[name]);
        break;
      }
      default: throw new Error('Unexpected fixture method ' + method);
    }
    return Response.json({ jsonrpc: '2.0', id, result });
  };
  const workload = { workers: [{
    config: {
      name, compatibilityDate: '2026-11-30', compatibilityFlags: ['nodejs_compat'],
      domains: ['api.mandavex.dev'],
      manifest: { mainModule: 'worker.mjs', modules: { 'worker.mjs': { type: 'esm', contents: module } } },
      exports: { GenesisGateway: { type: 'durable-object', storage: 'sqlite' } },
      env: {
        GENESIS_GATEWAY: { type: 'durable-object', worker: name, exportName: 'GenesisGateway' },
        GENESIS_GATEWAY_ID: { type: 'text', value: id() },
        GENESIS_ENROLLMENT_PINS: { type: 'text', value: JSON.stringify({ [wallet.address]: fingerprint }) },
        GENESIS_STAGER_TOKEN: { type: 'text', value: stager },
      },
    },
    dev: { outboundService: { type: 'fetcher', handler: fakeRpc } },
  }] };
  const mf = new Miniflare(workload);
  t.after(() => mf.dispose());
  const get = (path) => mf.dispatchFetch(origin + path);
  const write = (path, body) => mf.dispatchFetch(origin + '/api/gateway/' + path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const config = await get('/api/gateway');
  assert.equal(config.status, 200, await config.clone().text());
  const { domain } = await config.json();
  const authorize = async (kind, message) => ({
    message, classicalSignature: await wallet.signTypedData(domain, { [kind]: signing.types[kind] }, message),
    pqSignature: sign(null, signing.pqMessage(kind, domain, message), key.privateKey).toString('base64'),
  });
  const enrollment = await authorize('EnrollKey', {
    principal: wallet.address, fingerprint, epoch: 1, nonce: id(), validUntil: now() + 120, suite: signing.SUITE,
  });
  const enrolled = await write('enroll', { ...enrollment, publicKey, proofOfPossession: enrollment.pqSignature });
  assert.equal(enrolled.status, 200, await enrolled.clone().text());
  const stage = '/operator/stage/' + taskId + '/1/' + commitment;
  const put = (token) => mf.dispatchFetch(origin + stage, {
    method: 'PUT', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' }, body: input,
  });
  assert.equal((await put('0'.repeat(64))).status, 403);
  const staged = await put(stager);
  assert.equal(staged.status, 200, await staged.clone().text());
  assert.equal((await get(stage)).status, 404);
  const download = '/release/' + taskId + '/1';
  assert.equal((await get(download)).status, 404);
  const release = await authorize('Release', {
    principal: wallet.address, taskId, artifact: commitment, revision: 1, keyEpoch: 1, keyFingerprint: fingerprint,
    nonce: id(), validAfter: now() - 1, validUntil: now() + 120, profile: 3, suite: signing.SUITE,
  });
  const denied = await write('release', { ...release, pqSignature: undefined });
  assert.equal(denied.status, 400);
  assert.equal((await denied.json()).error, 'INVALID_PQ_SIGNATURE');
  assert.equal((await get(download)).status, 404);
  const responses = await Promise.all([write('release', release), write('release', release)]);
  for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
  const receipts = await Promise.all(responses.map((response) => response.json()));
  assert.deepEqual(receipts.map((response) => response.alreadyPublished).sort(), [false, true]);
  assert.deepEqual(Buffer.from(await (await get(download)).arrayBuffer()), input);
  await mf.setOptions(workload);
  const persisted = await get(download);
  assert.equal(persisted.status, 200, await persisted.clone().text());
  assert.deepEqual(Buffer.from(await persisted.arrayBuffer()), input);
  const retried = await write('release', release);
  assert.equal(retried.status, 200, await retried.clone().text());
  assert.equal((await retried.json()).alreadyPublished, true);
  const verified = require('../gateway/policy.cjs').verifyReleasePassport(receipts[0].passport, {
    domain, pinnedFingerprint: fingerprint, artifactBytes: input,
  });
  assert.equal(verified.artifactEvidence, 'BYTES_MATCH_SIGNED_ARTIFACT');
});
