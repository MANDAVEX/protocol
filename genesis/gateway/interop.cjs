'use strict';

const assert = require('node:assert/strict');
const { sign, verify, generateKeyPairSync, createPublicKey } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { makeDomain, pqMessage, SUITE } = require('./signing.cjs');

async function check(moduleDirectory) {
  const manifest = JSON.parse(readFileSync(resolve(moduleDirectory, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@noble/post-quantum');
  assert.equal(manifest.version, '0.7.1');
  const { slh_dsa_sha2_128s: reference } = await import(pathToFileURL(resolve(moduleDirectory, 'slh-dsa.js')).href);
  const id = (digit) => '0x' + digit.repeat(64);
  const domain = makeDomain(31337, '0x' + '2'.repeat(40), id('c'));
  const message = {
    principal: '0x' + '1'.repeat(40), taskId: id('2'), artifact: id('3'), revision: 2, keyEpoch: 1,
    keyFingerprint: id('4'), nonce: id('5'), validAfter: 120, validUntil: 900, profile: 3, suite: SUITE,
  };
  const transcript = pqMessage('Release', domain, message);
  const tampered = pqMessage('Release', domain, { ...message, revision: 3 });
  const native = generateKeyPairSync('slh-dsa-sha2-128s');
  const rawFromNative = native.publicKey.export({ type: 'spki', format: 'der' });
  const nativeSignature = sign(null, transcript, native.privateKey);
  assert.equal(nativeSignature.length, 7856);
  assert.equal(reference.verify(nativeSignature, transcript, rawFromNative.subarray(-32)), true);
  assert.equal(reference.verify(nativeSignature, tampered, rawFromNative.subarray(-32)), false);
  const independent = reference.keygen();
  try {
    const independentSignature = reference.sign(transcript, independent.secretKey);
    assert.equal(independentSignature.length, 7856);
    const key = createPublicKey({
      key: Buffer.concat([rawFromNative.subarray(0, -32), independent.publicKey]), type: 'spki', format: 'der',
    });
    assert.equal(verify(null, transcript, key, independentSignature), true);
    assert.equal(verify(null, tampered, key, independentSignature), false);
  } finally {
    independent.secretKey.fill(0);
  }
  console.log(JSON.stringify({
    reference: manifest.name + '@' + manifest.version, node: process.version, openssl: process.versions.openssl,
    profile: 'SLH-DSA-SHA2-128s', bytes: nativeSignature.length,
    nativeSignReferenceVerify: 'PASS', referenceSignNativeVerify: 'PASS', changedRevisionRejectedByBoth: 'PASS',
  }));
}
if (require.main === module) {
  if (!process.argv[2]) throw new Error('Usage: node gateway/interop.cjs <installed @noble/post-quantum@0.7.1 directory>');
  check(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}