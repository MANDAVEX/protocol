const { resolve } = require('node:path');
const { build } = require('esbuild');

build({
  entryPoints: [resolve(__dirname, 'edge-gateway.mjs')],
  outfile: resolve(__dirname, '../var/edge-gateway.mjs'),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  minify: true,
  external: ['node:*', 'cloudflare:workers'],
  plugins: [{
    name: 'maintained-worker-slh-dsa',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/pq-native\.cjs$/ }, () => ({ path: resolve(__dirname, 'edge-pq.mjs') }));
      builder.onResolve({ filter: /^node:crypto$/ }, (args) => args.namespace === 'native-worker'
        ? { path: args.path, external: true } : { path: args.path, namespace: 'native-worker' });
      builder.onLoad({ filter: /^node:crypto$/, namespace: 'native-worker' }, () => ({
        contents: "export * from 'node:crypto';",
      }));
    },
  }],
}).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
