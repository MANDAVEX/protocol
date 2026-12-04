const upstream = 'https://mandavex.github.io/protocol/genesis/';
const assets = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/app.js', 'app.js'],
  ['/style.css', 'style.css'], ['/vendor/ethers.umd.min.js', 'vendor/ethers.umd.min.js'],
  ['/deployment.json', 'deployment.json'], ['/adoption.json', 'adoption.json'],
]);
const security = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; connect-src 'self' https://bsc-rpc.publicnode.com https://bsc-dataseed-public.bnbchain.org; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000',
};
export default {
  async fetch(request) {
    const { hostname, pathname, search } = new URL(request.url);
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD', ...security } });
    }
    if (hostname === 'www.mandavex.dev') {
      return new Response(null, { status: 308, headers: { Location: 'https://mandavex.dev' + pathname + search, ...security } });
    }
    const asset = assets.get(pathname);
    if (!asset) return new Response('Not found', { status: 404, headers: security });
    try {
      const result = await fetch(upstream + asset, { method: request.method, redirect: 'manual' });
      if (!result.ok) throw new Error('Upstream HTTP ' + result.status);
      const headers = new Headers(security);
      for (const name of ['content-type', 'etag', 'last-modified']) {
        const value = result.headers.get(name);
        if (value) headers.set(name, value);
      }
      headers.set('Cache-Control', pathname.endsWith('.json') || asset === 'index.html' ? 'no-cache' : 'public, max-age=300');
      return new Response(result.body, { status: 200, headers });
    } catch (error) {
      console.warn('Genesis static fetch:', error.message);
      return new Response('Genesis workspace temporarily unavailable', { status: 503, headers: { ...security, 'Cache-Control': 'no-store' } });
    }
  },
};
