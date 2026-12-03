#!/usr/bin/env node
'use strict';

const { createPrivateKey, createPublicKey, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const {
  KEY_ALGORITHM, makeDomain, normalize, gatewayTypedData, pqMessage,
  fingerprintPublicKey, validateTime, verifyReleasePassport, verifyKeyHistory,
} = require('./hybrid.cjs');

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
function privateKey(file) {
  const bytes = readFileSync(file);
  try {
    const key = createPrivateKey(bytes);
    if (key.asymmetricKeyType !== KEY_ALGORITHM) throw new Error('WRONG_PRIVATE_KEY_ALGORITHM');
    return key;
  } finally {
    bytes.fill(0);
  }
}
function publicKeyFor(key) {
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
  return { publicKey, fingerprint: fingerprintPublicKey(publicKey) };
}
function envelope(file) {
  const { kind, domain: proposed, message } = readJson(file);
  const domain = makeDomain(proposed.chainId, proposed.verifyingContract, proposed.salt);
  if (domain.name !== proposed.name || domain.version !== proposed.version) throw new Error('WRONG_GATEWAY_DOMAIN');
  return { kind, domain, message: normalize(kind, message) };
}
function localCommand(args) {
  const [action, one, two, three] = args;
  if (action === 'public-key' && one && !two) {
    return publicKeyFor(privateKey(one));
  }
  if (action === 'prepare' && one && !two) {
    const { kind, domain, message } = envelope(one);
    const typedData = gatewayTypedData(kind, domain, message);
    return {
      kind, domain, message, typedData,
      agenticWalletSignRequest: { method: 'eth_signTypedData_v4', params: [message.principal, JSON.stringify(typedData)] },
      pqSigningBytesHex: pqMessage(kind, domain, message).toString('hex'),
    };
  }
  if (action === 'sign' && one && two && !three) {
    const { kind, domain, message } = envelope(one);
    validateTime(message, Math.floor(Date.now() / 1000));
    const key = privateKey(two);
    const { publicKey, fingerprint } = publicKeyFor(key);
    const acceptable = kind === 'RotateKey' ? [message.oldFingerprint, message.newFingerprint] :
      [kind === 'Release' ? message.keyFingerprint : message.fingerprint];
    if (!acceptable.includes(fingerprint)) throw new Error('REQUEST_DOES_NOT_BIND_THIS_KEY');
    return { publicKey, fingerprint, signature: sign(null, pqMessage(kind, domain, message), key).toString('base64') };
  }
  if (action === 'verify-key-history' && one && two && !three) {
    return verifyKeyHistory(readJson(one), readJson(two));
  }
  if (action === 'verify' && one && two) {
    const trust = readJson(two);
    if (three) trust.artifactBytes = readFileSync(three);
    return verifyReleasePassport(readJson(one), trust);
  }
  throw new Error('Use public-key <local-private-pem>, prepare <request-json>, sign <request-json> <local-private-pem>, verify-key-history <history-json> <independent-trust-json>, or verify <passport-json> <independent-trust-json> [artifact]');
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(localCommand(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = { localCommand };