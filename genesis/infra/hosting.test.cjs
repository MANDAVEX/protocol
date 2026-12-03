const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createApplication } = require('../server.cjs');
const { makeDomain } = require('../gateway/signing.cjs');
const { buildTunnelConfig } = require('./configure-cloudflared.cjs');
const { verifyHosting } = require('./verify-hosting.cjs');

const valid = {
  host: 'genesis.example.com', tunnel: '1050adf0-a832-4d46-8adf-b12d8c1a0a08',
};

test('the tunnel binds the approved hostname to loopback and keeps its credentials outside the repository', () => {
  const temp = mkdtempSync(join(tmpdir(), 'genesis-tunnel-test-'));
  const credentials = join(temp, 'fake-tunnel.json');
  writeFileSync(credentials, 'fixture file not read');
  try {
    const config = buildTunnelConfig({ ...valid, credentials });
    assert.match(config, /hostname: "genesis\.example\.com"/);
    assert.match(config, /service: http:\/\/127\.0\.0\.1:4182/);
    assert.match(config, /httpHostHeader: "genesis\.example\.com"/);
    assert.match(config, /service: http_status:404/);
    assert.doesNotMatch(config, /fixture file/);
    for (const host of ['https://genesis.example.com', 'genesis.example.com/path', '127.0.0.1', 'test.trycloudflare.com']) {
      assert.throws(() => buildTunnelConfig({ ...valid, credentials, host }), /named public hostname/);
    }
    assert.throws(() => buildTunnelConfig({ ...valid, credentials, port: 0 }), /origin port/);
    assert.throws(() => buildTunnelConfig({ ...valid, credentials: join(__dirname, '..', 'package.json') }), /outside the Genesis repository/);
    assert.throws(() => buildTunnelConfig({ ...valid, credentials, tunnel: 'automatic' }), /named Cloudflare Tunnel UUID/);
  } finally {
    unlinkSync(credentials);
    rmdirSync(temp);
  }
});

test('the loopback probe exercises Genesis hosting checks and fails closed on an unverified manifest', async (t) => {
  const manifest = {
    status: 'VERIFIED', explorerMatch: 'EXACT', chainId: 56, protocolVersion: 2,
    contractAddress: '0x55EB75F88BDA8a5214a294F877188e2A5074d8E9',
    runtimeCodeHash: '0x' + '1'.repeat(64), deploymentTransaction: '0x' + '2'.repeat(64),
  };
  const origin = 'https://' + valid.host;
  const gateway = {
    domain: makeDomain(manifest.chainId, manifest.contractAddress, '0x' + '3'.repeat(64)),
    release() { throw new Error('REQUEST_REJECTED'); },
    readPublished() { return null; },
    close() {},
  };
  const server = createApplication({ config: { ...manifest, deployed: true }, gateway, publicOrigin: origin, port: 0 });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const port = server.address().port;
  assert.deepEqual(await verifyHosting(origin, manifest, port), {
    origin, contract: manifest.contractAddress, releaseGateway: 'enabled', transport: 'loopback-origin-probe',
  });
  await assert.rejects(verifyHosting(origin, { ...manifest, explorerMatch: null }, port), /exact verified Genesis manifest/);
});
