const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'hackathon/demo');
const webRoot = path.join(root, 'apps/web');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const server = http.createServer((req, res) => {
  const requestPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.resolve(webRoot, `.${requestPath === '/' ? '/index.html' : requestPath}`);
  if (!file.startsWith(webRoot + path.sep) && file !== path.join(webRoot, 'index.html')) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(file, (error, data) => { if (error) { res.writeHead(404).end('Not found'); return; } res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' }); res.end(data); });
});

async function run() {
  fs.mkdirSync(out, { recursive: true });
  await new Promise((resolve, reject) => server.once('error', reject).listen(4173, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } });
  const page = await context.newPage();
  try {
    await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Valid signed action' }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(2500);
    for (const [label, expected] of [
      ['Valid signed action', (value) => value.result === 'PASS' && JSON.stringify(value).includes('ActionAuthorized')],
      ['Payload tampering', (value) => value.result === 'PASS' && value.stateAfter === value.stateBefore && value.rejection],
      ['Permission-bound task handoff', (value) => value.result === 'PASS' && JSON.stringify(value).includes('Accepted')],
    ]) {
      await page.getByRole('button', { name: label }).click();
      await page.waitForFunction(() => {
        try { return JSON.parse(document.querySelector('#arena-result').textContent).scenario !== undefined; }
        catch { return false; }
      }, null, { timeout: 30000 });
      const outcome = JSON.parse(await page.locator('#arena-result').innerText());
      if (!expected(outcome)) throw new Error(`${label} did not show its expected verified local outcome: ${JSON.stringify(outcome)}`);
      await page.waitForTimeout(2400);
    }
    const mode = await page.locator('#arena-mode').innerText();
    if (!mode.includes('browser-side EVM')) throw new Error(`Unexpected demo environment: ${mode}`);
    await page.waitForTimeout(1500);
  } finally {
    await page.close();
    await context.close();
    await browser.close();
    server.close();
  }
  const newest = fs.readdirSync(out).filter((file) => file.endsWith('.webm')).map((file) => ({ file, time: fs.statSync(path.join(out, file)).mtimeMs })).sort((a, b) => b.time - a.time)[0];
  if (!newest) throw new Error('Browser did not save a video recording');
  const destination = path.join(out, 'mandavex-arena-demo.webm');
  if (path.resolve(path.join(out, newest.file)) !== path.resolve(destination)) fs.renameSync(path.join(out, newest.file), destination);
  console.log(JSON.stringify({ status: 'VERIFIED', evidenceStatus: 'RECORDED LOCAL BROWSER DEMONSTRATION', file: path.relative(root, destination), bytes: fs.statSync(destination).size, scenarios: ['valid signed action', 'payload tampering rejected', 'permission-bound task accepted'], environment: 'browser-side EVM; ephemeral keys; no RPC' }, null, 2));
}

run().catch((error) => { server.close(); console.error(error); process.exitCode = 1; });
