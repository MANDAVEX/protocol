const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { keccak256, getCreateAddress } = require('ethers');
const root = resolve(__dirname, '..');
const port = Number(process.env.MANDAVEX_REVIEW_PORT ?? 4183);
const host = '127.0.0.1:' + port;
const load = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
function preview() {
  const report = load('var/unsigned-deployment.json');
  const artifact = load('build/authority.json');
  const tx = report.transaction;
  if (report.status !== 'UNSIGNED_PREVIEW' || !Number.isFinite(Date.parse(report.expiresAt)) ||
      Date.parse(report.expiresAt) <= Date.now() || Date.parse(report.generatedAt) > Date.now() ||
      report.maxUsd !== 10 || !Number.isFinite(report.conservativeUsd) || report.conservativeUsd <= 0 ||
      report.conservativeUsd > 10 || 'to' in tx || tx.chainId !== '0x38' || tx.value !== '0x0' ||
      tx.data !== artifact.creation + report.verification.constructor.slice(2) ||
      keccak256(tx.data) !== report.verification.initCodeHash ||
      getCreateAddress({ from: tx.from, nonce: BigInt(tx.nonce) }) !== report.expectedAddress) {
    throw new Error('REFRESH_UNSIGNED_PREVIEW');
  }
  return report;
}
const files = new Map([['/', ['wallet-review.html', 'text/html']], ['/wallet-review.js', ['wallet-review.js', 'text/javascript']],
  ['/wallet-review.css', ['wallet-review.css', 'text/css']]]);
const server = createServer((request, response) => {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('referrer-policy', 'no-referrer');
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'none'; base-uri 'none'");
  if (request.headers.host !== host || request.method !== 'GET') {
    response.writeHead(403).end();
    return;
  }
  if (request.url === '/preview.json') {
    response.setHeader('content-type', 'application/json; charset=utf-8');
    try { response.end(JSON.stringify(preview())); }
    catch { response.writeHead(409).end(JSON.stringify({ error: 'The deployment preview is expired or unavailable. Generate a fresh preview.' })); }
    return;
  }
  const route = files.get(request.url);
  if (!route) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'content-type': route[1] + '; charset=utf-8' }).end(readFileSync(join(__dirname, 'wallet-review', route[0])));
});
server.listen(port, '127.0.0.1', () => console.log('Founder wallet review http://' + host));
