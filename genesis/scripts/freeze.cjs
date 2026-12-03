const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, lstatSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { join, posix, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const root = resolve(__dirname, '..');
const archiveName = 'MANDAVEX_GENESIS_V2_FINAL.zip';
const hashesFile = 'evidence/package-contents.sha256';
const source = (name) => join(root, name);
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const list = (name) => {
  const stat = lstatSync(source(name));
  if (stat.isDirectory()) return readdirSync(source(name)).sort().flatMap((part) => list(posix.join(name, part)));
  if (!stat.isFile() || /(^|\/)(node_modules|\.git|var)(\/|$)|\.(key|pem|sqlite|tmp)(\.|$)/i.test(name)) throw new Error('Unexpected package entry: ' + name);
  return [name];
};
for (const file of ['build/authority.json','build/standard-input.json','evidence/tests.txt']) {
  if (!existsSync(source(file))) throw new Error('Missing frozen build or evidence: ' + file);
}
const sourceEntries = [
  'README.md','DECISIONS.md','CHECKPOINT.md','LICENSE','.gitignore','package.json','package-lock.json','hardhat.config.js',
  'server.cjs','chain.cjs','cli.cjs','.github/workflows','contracts','gateway','sdk','agent-skill','web','infra','scripts','docs',
  'test','deployments','build','evidence',
];
const files = sourceEntries.flatMap(list).filter((name) => name !== hashesFile).sort();
mkdirSync(source('evidence'),{recursive:true});
writeFileSync(source(hashesFile),files.map((name) => sha256(readFileSync(source(name))) + '  ' + name).join('\n') + '\n');
const archive = spawnSync('tar',['-a','-cf',archiveName,...files,hashesFile],{cwd:root,stdio:'inherit',windowsHide:true});
if (archive.error || archive.status !== 0) throw new Error('A ZIP-capable bsdtar is required to freeze the release');
const digest = sha256(readFileSync(source(archiveName)));
writeFileSync(source(archiveName + '.sha256'), digest + '  ' + archiveName + '\n');
console.log(JSON.stringify({ file:archiveName, files:files.length + 1, sha256:digest }));
