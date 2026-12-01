const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const page = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MANDAVEX · Founder deployment</title>
<style>
body{margin:2rem auto;padding:0 1rem;max-width:48rem;color:#f0eee8;background:#080c12;font:16px/1.6 system-ui}
h1,a{color:#d1b47b} pre{padding:1rem;border:1px solid #54514a;white-space:pre-wrap;overflow-wrap:anywhere}
button{margin:.75rem .75rem 0 0;padding:.65rem;border:0;background:#d1b47b;color:#101116}
button:disabled{opacity:.55} label{display:block}
</style>
<h1>Deploy the RC2 Guard</h1>
<p>Compare this request with the wallet prompt. Approve only a BNB Smart Chain contract creation from the address below, with no recipient, zero value and the displayed maximum fee.</p>
<pre id="preview">Reading the prepared transaction…</pre>
<a href="/preview.json" download="deployment-preview.json">Save the exact request</a>
<p id="status" role="status"></p>
<label><input type="checkbox" id="approved" disabled> I checked this exact deployment request.</label>
<button id="connect" disabled>Check my wallet</button>
<button id="send" disabled>Open wallet approval</button>
<script type="module" src="/wallet.js"></script>
</html>`;

function serve(intent) {
  const preview = JSON.stringify(intent, null, 2) + '\n';
  const file = path.resolve(__dirname, '../out/ignition/deployment-preview.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, preview);
  const routes = {
    '/': ['text/html; charset=utf-8', page],
    '/wallet.js': ['text/javascript; charset=utf-8', fs.readFileSync(path.join(__dirname, 'deployment-wallet.mjs'))],
    '/preview.json': ['application/json; charset=utf-8', preview],
  };
  const server = http.createServer((req, res) => {
    const host = `127.0.0.1:${server.address()?.port}`;
    const headers = {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    };
    if (req.method !== 'GET' || req.headers.host !== host) return res.writeHead(403, headers).end();
    if (!Object.hasOwn(routes, req.url)) return res.writeHead(404, headers).end();
    const [type, body] = routes[req.url];
    res.writeHead(200, { ...headers, 'Content-Type': type }).end(body);
  });
  server.listen(0, '127.0.0.1', () => console.log(`Founder wallet page: http://127.0.0.1:${server.address().port}/\nSaved: ${file}`));
  return server;
}

module.exports = { serve };
