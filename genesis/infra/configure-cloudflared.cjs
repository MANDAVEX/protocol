const { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } = require('node:fs');
const { dirname, isAbsolute, join, relative, resolve, sep } = require('node:path');
const { isIP } = require('node:net');

const root = resolve(__dirname, '..');
const usage = 'node infra/configure-cloudflared.cjs <hostname> <named-tunnel-uuid> <absolute-outside-repo-credentials-file> [origin-port]';

function buildTunnelConfig({ host, tunnel, credentials, port = 4182 }) {
  if (typeof host !== 'string' || host.length > 253 || isIP(host) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/i.test(host) ||
      /\.(?:invalid|test|localhost|local)$/i.test(host) || host.toLowerCase().endsWith('.trycloudflare.com')) {
    throw new Error('A named public hostname in the project’s Cloudflare DNS zone is required');
  }
  if (typeof tunnel !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(tunnel)) {
    throw new Error('A named Cloudflare Tunnel UUID is required');
  }
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error('Use an origin port from 1024 to 65535');
  if (typeof credentials !== 'string' || !isAbsolute(credentials) || !/\.json$/i.test(credentials) ||
      !existsSync(credentials) || !statSync(credentials).isFile()) {
    throw new Error('Supply the absolute path to an existing tunnel credential file');
  }
  const resolvedCredentials = realpathSync(credentials);
  const fromRoot = relative(realpathSync(root), resolvedCredentials);
  if (!isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith('..' + sep)) {
    throw new Error('Keep the Cloudflare credential file outside the Genesis repository');
  }
  const name = host.toLowerCase();
  return [
    'tunnel: ' + JSON.stringify(tunnel),
    'credentials-file: ' + JSON.stringify(resolvedCredentials),
    'metrics: 127.0.0.1:20241',
    'ingress:',
    '  - hostname: ' + JSON.stringify(name),
    '    service: http://127.0.0.1:' + port,
    '    originRequest:',
    '      httpHostHeader: ' + JSON.stringify(name),
    '      connectTimeout: 5s',
    '  - service: http_status:404',
    '',
  ].join('\n');
}

if (require.main === module) {
  try {
    const [host, tunnel, credentials, rawPort, ...extra] = process.argv.slice(2);
    if (!host || !tunnel || !credentials || extra.length) throw new Error(usage);
    const port = rawPort === undefined ? 4182 : Number(rawPort);
    const content = buildTunnelConfig({ host, tunnel, credentials, port });
    const output = join(root, 'var', 'hosting', 'cloudflared.yml');
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, content, { flag: 'wx', mode: 0o600 });
    console.log('Wrote named tunnel configuration to var/hosting/cloudflared.yml');
  } catch (error) {
    console.error(error.code === 'EEXIST' ? 'The tunnel configuration already exists. Preserve it before replacing it.' : error.message);
    process.exitCode = 1;
  }
}
module.exports = { buildTunnelConfig };
