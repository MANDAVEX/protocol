
const { createPublicKey, verify, sign, generateKeyPairSync } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
if (!process.argv[2]) throw new Error('Usage: node gateway/acvp.cjs internalProjection.json');
const vectors = require(resolve(process.argv[2]));
const group = (vectors.testGroups || vectors[1].testGroups).find((v) =>
  v.parameterSet === 'SLH-DSA-SHA2-128s' && v.signatureInterface === 'external' && v.preHash === 'pure');
const tested = [];
for (const vector of group.tests) {
  const prefix = Buffer.from('3030300b0609608648016503040314032100', 'hex');
  const key = createPublicKey({
    format: 'der', type: 'spki', key: Buffer.concat([prefix, Buffer.from(vector.pk, 'hex')]),
  });
  const actual = verify(null, Buffer.from(vector.message, 'hex'), { key, context: Buffer.from(vector.context, 'hex') }, Buffer.from(vector.signature, 'hex'));
  assert.equal(actual, vector.testPassed, 'NIST ACVP case ' + vector.tcId);
  tested.push(vector.tcId);
}
console.log(JSON.stringify({ suite: group.parameterSet, tested, valid: group.tests.filter((vector) => vector.testPassed).length }));
const keys = generateKeyPairSync('slh-dsa-sha2-128s');
const message = Buffer.from('MANDAVEX Genesis SLH-DSA benchmark');
const signing = [], verifying = [];
let signature;
for (let i = 0; i < 7; i++) {
  let start = performance.now();
  signature = sign(null, message, keys.privateKey);
  signing.push(performance.now() - start);
  start = performance.now();
  assert.ok(verify(null, message, keys.publicKey, signature));
  verifying.push(performance.now() - start);
}
const median = (samples) => samples.sort((a,b) => a-b)[3].toFixed(2);
console.log(JSON.stringify({ node: process.version, openssl: process.versions.openssl,
  bytes: signature.length, samples: signing.length, medianSignMs: median(signing), medianVerifyMs: median(verifying) }));
