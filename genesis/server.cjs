const { createServer } = require('node:http');
const { readFileSync, mkdirSync, realpathSync, statSync } = require('node:fs');
const { dirname, resolve, sep } = require('node:path');
const { getAddress, keccak256 } = require('ethers');
const { BSC_RPC, checkIdentity, finalizedSnapshot, releaseObserver, rpc, validHash, equal } = require('./chain.cjs');
const { createHybridGateway, SUITE } = require('./gateway/hybrid.cjs');

const loadJson = (filename) => JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
const web = resolve(__dirname, 'web');
const assets = new Map([
  ['/', [resolve(web, 'index.html'), 'text/html']],
  ['/index.html', [resolve(web, 'index.html'), 'text/html']],
  ['/app.js', [resolve(web, 'app.js'), 'text/javascript']],
  ['/style.css', [resolve(web, 'style.css'), 'text/css']],
  ['/styles.css', [resolve(web, 'styles.css'), 'text/css']],
  ['/vendor/ethers.umd.min.js', [resolve(dirname(require.resolve('ethers')), '../dist/ethers.umd.min.js'), 'text/javascript']],
]);
const operations = new Map([['/api/gateway/enroll', 'enroll'], ['/api/gateway/rotate', 'rotate'],
  ['/api/gateway/revoke', 'revoke'], ['/api/gateway/release', 'release']]);
const BODY_LIMIT = 36 * 1024;

async function readRequest(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw new Error('EXPECTED_JSON');
  if (Number(request.headers['content-length'] ?? 0) > BODY_LIMIT) throw new Error('BODY_LIMIT');
  let size = 0;
  const buffers = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > BODY_LIMIT) {
      request.resume();
      throw new Error('BODY_LIMIT');
    }
    buffers.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(buffers).toString('utf8'));
  if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('EXPECTED_OBJECT');
  return body;
}

function createApplication({ config, gateway, lookupIdentity, publicOrigin, port = 4182 }) {
  const originUrl = publicOrigin && new URL(publicOrigin);
  if (originUrl && (originUrl.protocol !== 'https:' || originUrl.href !== originUrl.origin + '/')) {
    throw new Error('Public origin must be an HTTPS origin without a path');
  }
  let resetsAt = 0;
  let operationsUsed = 0;
  let identityUsed = 0;
  const limited = (kind) => {
    const now = Date.now();
    if (now >= resetsAt) {
      resetsAt = now + 60000;
      operationsUsed = 0;
      identityUsed = 0;
    }
    return kind === 'write' ? ++operationsUsed > 60 : ++identityUsed > 120;
  };
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 8192 }, async (req, res) => {
    const origin = originUrl?.origin ?? 'http://127.0.0.1:' + server.address().port;
    const hostname = new URL(origin).host;
    const json = (status, data) => res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
    res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    res.setHeader('content-security-policy', "default-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    if (originUrl) res.setHeader('strict-transport-security', 'max-age=31536000');
    if (req.headers.host !== hostname || !req.url.startsWith('/') || req.url.startsWith('//')) return json(403, { error: 'UNEXPECTED_HOST' });
    const url = new URL(req.url, origin);
    try {
      if (req.method === 'POST') {
        if (req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site') return json(403, { error: 'FOREIGN_ORIGIN' });
        const operation = operations.get(url.pathname);
        if (!gateway || !operation) return json(404, { error: 'OPERATION_UNAVAILABLE' });
        if (limited('write')) return json(429, { error: 'RATE_LIMIT' });
        const body = await readRequest(req);
        return json(200, await gateway[operation](body));
      }
      if (req.method !== 'GET') return json(405, { error: 'METHOD_UNSUPPORTED' });
      if (url.pathname === '/api/config') return json(200, config);
      if (url.pathname === '/api/gateway') return json(200, gateway ? { enabled: true, domain: gateway.domain, types: gateway.types, suite: SUITE } : { enabled: false });
      if (url.pathname === '/api/identity') {
        if (!lookupIdentity) return json(503, { error: 'IDENTITY_UNAVAILABLE' });
        if (limited('identity')) return json(429, { error: 'RATE_LIMIT' });
        return json(200, await lookupIdentity(getAddress(url.searchParams.get('address'))));
      }
      const key = /^\/api\/gateway\/key\/(0x[0-9a-f]{40})$/i.exec(url.pathname);
      if (key && gateway) return json(200, gateway.getKey(getAddress(key[1])) ?? null);
      const history = /^\/api\/gateway\/history\/(0x[0-9a-f]{40})$/i.exec(url.pathname);
      if (history && gateway) return json(200, gateway.getKeyHistory(getAddress(history[1])));
      const item = /^(\/api\/gateway\/passport|\/release)\/(0x[0-9a-f]{64})\/([0-9]{1,10})$/i.exec(url.pathname);
      if (item && gateway) {
        const publication = gateway.readPublished(item[2].toLowerCase(), Number(item[3]));
        if (!publication) return json(404, { error: 'NO_PUBLICATION' });
        if (item[1] === '/api/gateway/passport') return json(200, publication.passport);
        return res.writeHead(200, { 'content-type': 'application/octet-stream',
          'content-length': publication.bytes.length, 'content-disposition': 'attachment; filename="mandavex-artifact.bin"' }).end(publication.bytes);
      }
      const asset = assets.get(url.pathname);
      if (asset) {
        const bytes = readFileSync(asset[0]);
        return res.writeHead(200, { 'content-type': asset[1] + '; charset=utf-8' }).end(bytes);
      }
      return json(404, { error: 'NOT_FOUND' });
    } catch (error) {
      const reason = typeof error.message === 'string' && /^[A-Z][A-Z0-9_]{2,70}$/.test(error.message)
        ? error.message : 'REQUEST_REJECTED';
      return json(reason === 'BODY_LIMIT' ? 413 : 400, { error: reason });
    }
  });
  server.on('close', () => gateway?.close());
  server.listen(port, '127.0.0.1');
  return server;
}

async function verifyActivation(manifest, release) {
  if (manifest.status !== 'VERIFIED' || manifest.chainId !== 56 || manifest.protocolVersion !== 2 ||
      manifest.creationHash !== release.creationHash || !validHash(manifest.runtimeCodeHash) ||
      manifest.explorerMatch !== 'EXACT' || !validHash(manifest.deploymentTransaction)) throw new Error('Production manifest is not verified');
  await finalizedSnapshot(BSC_RPC, 56, async (endpoint, tag) => {
    const [runtime, registry, receipt] = await Promise.all([
      rpc(endpoint, 'eth_getCode', [manifest.contractAddress, tag]),
      rpc(endpoint, 'eth_getCode', [manifest.registryAddress, tag]),
      rpc(endpoint, 'eth_getTransactionReceipt', [manifest.deploymentTransaction]),
    ]);
    if (keccak256(runtime) !== manifest.runtimeCodeHash || keccak256(registry) !== manifest.registryCodeHash ||
        receipt?.status !== '0x1' || !equal(receipt.contractAddress, manifest.contractAddress) ||
        Number(receipt.blockNumber) !== manifest.deploymentBlock || Number(tag) < manifest.deploymentBlock ||
        !equal(receipt.blockHash, manifest.deploymentBlockHash)) throw new Error('Production activation verification failed');
    return { runtimeCodeHash: keccak256(runtime), block: receipt.blockHash };
  });
}

async function main() {
  const manifest = loadJson(resolve(__dirname, 'deployments/manifest.json'));
  const release = loadJson(resolve(__dirname, 'build/authority.json'));
  const port = Number(process.env.MANDAVEX_PORT ?? 4182);
  const publicOrigin = process.env.MANDAVEX_PUBLIC_ORIGIN;
  let gateway;
  const deployed = manifest.status === 'VERIFIED';
  if (publicOrigin && !deployed) throw new Error('Public hosting requires the verified production manifest');
  if (deployed) {
    await verifyActivation(manifest, release);
    const stageDir = realpathSync(process.env.MANDAVEX_STAGE_DIR ?? '');
    if (!statSync(stageDir).isDirectory() || stageDir === web || stageDir.startsWith(web + sep)) throw new Error('Use a private staging directory');
    const pins = loadJson(process.env.MANDAVEX_ENROLLMENT_PINS ?? '');
    const validPins = new Map(Object.entries(pins).map(([address, fingerprint]) => {
      if (!validHash(fingerprint)) throw new Error('Invalid authenticated fingerprint pin');
      return [getAddress(address), fingerprint.toLowerCase()];
    }));
    const gatewayId = process.env.MANDAVEX_GATEWAY_ID;
    if (!validHash(gatewayId) || /^0x0{64}$/i.test(gatewayId)) throw new Error('Provide a pinned gateway identity');
    const state = resolve(__dirname, 'var');
    mkdirSync(state, { recursive: true });
    gateway = createHybridGateway({ databasePath: resolve(state, 'genesis-release.sqlite'), chainId: 56,
      verifyingContract: manifest.contractAddress, gatewayId, stageDir, lookupReleaseState: releaseObserver(manifest),
      authorizeEnrollment: async ({ principal, fingerprint }) => validPins.get(getAddress(principal)) === fingerprint.toLowerCase() &&
        (await checkIdentity(manifest, principal)).agentId });
  }
  const config = { ...manifest, deployed, abi: release.abi };
  const server = createApplication({ config, gateway, port, publicOrigin, lookupIdentity: (address) => checkIdentity(manifest, address) });
  server.on('listening', () => console.log('MANDAVEX Genesis http://127.0.0.1:' + server.address().port + ' · ' + manifest.status));
}
if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { createApplication, verifyActivation };