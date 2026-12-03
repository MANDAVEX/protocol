const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const { SUITE } = require('../gateway/signing.cjs');

const maxResponse = 2 * 1024 * 1024;
const missingTask = '0x' + 'f'.repeat(64);

function request(base, path, { method = 'GET', host = base.host, origin, body } = {}) {
  const endpoint = new URL(path, base);
  const headers = { host };
  if (origin) headers.origin = origin;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = (endpoint.protocol === 'https:' ? https : http).request(endpoint, { method, headers, timeout: 8000 }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('error', reject);
      response.on('data', (bodyChunk) => {
        size += bodyChunk.length;
        if (size > maxResponse) req.destroy(new Error('Smoke check received an oversized response'));
        else chunks.push(bodyChunk);
      });
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('timeout', () => req.destroy(new Error('Smoke check timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

function parseOrigin(origin) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') {
    throw new Error('Use the HTTPS origin with no path');
  }
  return url;
}

async function verifyHosting(origin, manifest, loopbackPort) {
  const site = parseOrigin(origin);
  const loopback = loopbackPort !== undefined;
  if (loopback && (!Number.isInteger(loopbackPort) || loopbackPort < 1024 || loopbackPort > 65535)) throw new Error('Invalid loopback port');
  const transport = loopback ? new URL('http://127.0.0.1:' + loopbackPort) : site;
  if (manifest.status !== 'VERIFIED' || manifest.explorerMatch !== 'EXACT' || manifest.chainId !== 56) {
    throw new Error('Production hosting requires the exact verified Genesis manifest');
  }
  const get = (path, options = {}) => request(transport, path, { ...options, host: options.host ?? site.host });
  const [page, config, gateway, staging, ledger, missing, foreign, unsigned] = await Promise.all([
    get('/'),
    get('/api/config'),
    get('/api/gateway'),
    get('/stage/' + missingTask),
    get('/var/genesis-release.sqlite'),
    get('/release/' + missingTask + '/1'),
    get('/api/gateway/release', { method: 'POST', origin: 'https://untrusted.invalid', body: '{}' }),
    get('/api/gateway/release', { method: 'POST', origin: site.origin, body: '{}' }),
  ]);

  assert.equal(page.status, 200, 'Genesis page');
  assert.ok(page.text.includes('MANDAVEX AUTHORITY V2'), 'Wrong site served at Genesis origin');
  assert.match(page.headers['strict-transport-security'] ?? '', /max-age=[1-9]/);
  assert.match(page.headers['content-security-policy'] ?? '', /frame-ancestors 'none'/);
  assert.equal(config.status, 200);
  const active = JSON.parse(config.text);
  for (const key of ['chainId', 'protocolVersion', 'contractAddress', 'runtimeCodeHash', 'deploymentTransaction', 'explorerMatch']) {
    assert.equal(active[key], manifest[key], 'Wrong production ' + key);
  }
  assert.equal(active.deployed, true);
  assert.equal(gateway.status, 200);
  const published = JSON.parse(gateway.text);
  assert.equal(published.enabled, true);
  assert.equal(published.suite, SUITE);
  assert.equal(Number(published.domain.chainId), manifest.chainId);
  assert.equal(published.domain.verifyingContract.toLowerCase(), manifest.contractAddress.toLowerCase());
  assert.match(published.domain.salt, /^0x[0-9a-f]{64}$/i);
  assert.doesNotMatch(published.domain.salt, /^0x0{64}$/i);
  assert.equal(staging.status, 404);
  assert.equal(ledger.status, 404);
  assert.equal(missing.status, 404);
  assert.equal(foreign.status, 403);
  assert.deepEqual(JSON.parse(foreign.text), { error: 'FOREIGN_ORIGIN' });
  assert.equal(unsigned.status, 400);
  if (loopback) {
    const wrongHost = await get('/api/config', { host: 'foreign.invalid' });
    assert.equal(wrongHost.status, 403);
    assert.deepEqual(JSON.parse(wrongHost.text), { error: 'UNEXPECTED_HOST' });
  }
  return { origin: site.origin, contract: active.contractAddress, releaseGateway: 'enabled', transport: loopback ? 'loopback-origin-probe' : 'public-https-probe' };
}

if (require.main === module) {
  const [origin, loopbackPort, ...extra] = process.argv.slice(2);
  if (!origin || extra.length) {
    console.error('Usage: node infra/verify-hosting.cjs <https-origin> [local-origin-port]');
    process.exitCode = 2;
  } else {
    Promise.resolve().then(() => {
      const filename = join(__dirname, '..', 'deployments', 'manifest.json');
      return verifyHosting(origin, JSON.parse(readFileSync(filename, 'utf8')), loopbackPort === undefined ? undefined : Number(loopbackPort));
    }).then((result) => console.log(JSON.stringify(result))).catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}
module.exports = { verifyHosting };
