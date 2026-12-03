'use strict';

const { createHash, createPublicKey, verify } = require('node:crypto');
const { getAddress, id, Signature, TypedDataEncoder, verifyTypedData } = require('ethers');

const KEY_ALGORITHM = 'slh-dsa-sha2-128s';
const SUITE = id('MANDAVEX_GENESIS_EIP712_SLH_DSA_SHA2_128S_FIPS205_V1');
const MAX_WINDOW = 900;
const TRANSCRIPT = 'MANDAVEX/GENESIS/QUANTUM/2';
const HYBRID_PROFILE = 3;
const ACCEPTED_STATE = 6;
const schema = {
  EnrollKey: 'principal:address fingerprint:bytes32 epoch:uint32 nonce:bytes32 validUntil:uint64 suite:bytes32',
  RotateKey: 'principal:address oldFingerprint:bytes32 newFingerprint:bytes32 epoch:uint32 nonce:bytes32 validUntil:uint64 suite:bytes32',
  RevokeKey: 'principal:address fingerprint:bytes32 epoch:uint32 nonce:bytes32 validUntil:uint64 suite:bytes32',
  Release: 'principal:address taskId:bytes32 artifact:bytes32 revision:uint32 keyEpoch:uint32 keyFingerprint:bytes32 nonce:bytes32 validAfter:uint64 validUntil:uint64 profile:uint8 suite:bytes32',
};
const types = Object.freeze(Object.fromEntries(Object.entries(schema).map(([kind, fields]) => [
  kind, Object.freeze(fields.split(' ').map((field) => {
    const [name, type] = field.split(':');
    return Object.freeze({ name, type });
  })),
])));

const requireThat = (ok, reason) => {
  if (!ok) throw new Error(reason);
};
function asAddress(value) {
  requireThat(typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value), 'INVALID_ADDRESS');
  const address = getAddress(value);
  requireThat(!/^0x0{40}$/.test(address), 'INVALID_ADDRESS');
  return address;
}
function asId(value) {
  requireThat(typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value) && !/^0x0{64}$/.test(value), 'INVALID_BYTES32');
  return value.toLowerCase();
}
function integer(value, min, max = Number.MAX_SAFE_INTEGER) {
  requireThat(Number.isSafeInteger(value) && value >= min && value <= max, 'INVALID_INTEGER');
  return value;
}
function normalize(kind, message) {
  requireThat(Object.hasOwn(types, kind) && message && typeof message === 'object' && !Array.isArray(message), 'INVALID_MESSAGE');
  const fields = types[kind];
  requireThat(Object.keys(message).length === fields.length && fields.every(({ name }) => Object.hasOwn(message, name)), 'INVALID_MESSAGE_FIELDS');
  const result = {};
  for (const { name, type } of fields) {
    const value = message[name];
    if (type === 'address') result[name] = asAddress(value);
    else if (type === 'bytes32') result[name] = asId(value);
    else result[name] = integer(value, name === 'validAfter' ? 0 : 1, type === 'uint32' ? 0xffffffff : type === 'uint8' ? 255 : undefined);
  }
  requireThat(result.suite === SUITE, 'UNSUPPORTED_SECURITY_SUITE');
  if (kind === 'EnrollKey') requireThat(result.epoch === 1, 'INVALID_INITIAL_EPOCH');
  if (kind === 'Release') requireThat(result.profile === HYBRID_PROFILE, 'HYBRID_PROFILE_REQUIRED');
  return result;
}
function makeDomain(chainId, verifyingContract, gatewayId) {
  return Object.freeze({
    name: 'MANDAVEX Genesis Gateway',
    version: '2',
    chainId: integer(chainId, 1),
    verifyingContract: asAddress(verifyingContract),
    salt: asId(gatewayId),
  });
}
function gatewayTypedData(kind, domain, message) {
  return TypedDataEncoder.getPayload(domain, { [kind]: types[kind] }, normalize(kind, message));
}
function authorizationDigest(kind, domain, message) {
  return TypedDataEncoder.hash(domain, { [kind]: types[kind] }, normalize(kind, message));
}
function pqMessage(kind, domain, message) {
  return Buffer.concat([
    Buffer.from(TRANSCRIPT + '\n' + kind + '\n', 'ascii'),
    Buffer.from(authorizationDigest(kind, domain, message).slice(2), 'hex'),
  ]);
}
function validateTime(message, stamp) {
  integer(stamp, 1);
  requireThat(message.validUntil > stamp && message.validUntil - stamp <= MAX_WINDOW, 'AUTHORIZATION_EXPIRED_OR_TOO_FAR');
  if (Object.hasOwn(message, 'validAfter')) {
    requireThat(message.validAfter <= stamp && message.validUntil - message.validAfter <= MAX_WINDOW, 'AUTHORIZATION_WINDOW_INVALID');
  }
}
function checkWallet(kind, domain, message, signature) {
  requireThat(typeof signature === 'string' && /^0x[0-9a-fA-F]{130}$/.test(signature), 'INVALID_CLASSICAL_SIGNATURE');
  try {
    const canonical = Signature.from(signature).serialized;
    requireThat(verifyTypedData(domain, { [kind]: types[kind] }, message, canonical) === message.principal, 'WRONG_CLASSICAL_SIGNER');
  } catch {
    throw new Error('INVALID_CLASSICAL_SIGNATURE');
  }
}
function decodeBase64(value, limit, reason) {
  requireThat(typeof value === 'string' && value.length > 0 && value.length <= Math.ceil(limit / 3) * 4, reason);
  requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(value), reason);
  const bytes = Buffer.from(value, 'base64');
  requireThat(bytes.length <= limit && bytes.toString('base64') === value, reason);
  return bytes;
}
function sha256(bytes) {
  return '0x' + createHash('sha256').update(bytes).digest('hex');
}
function parsePublicKey(spkiBase64) {
  const der = decodeBase64(spkiBase64, 128, 'INVALID_PQ_PUBLIC_KEY');
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    requireThat(key.asymmetricKeyType === KEY_ALGORITHM &&
      key.export({ format: 'der', type: 'spki' }).equals(der), 'INVALID_PQ_PUBLIC_KEY');
    return { key, fingerprint: sha256(der) };
  } catch {
    throw new Error('INVALID_PQ_PUBLIC_KEY');
  }
}
function fingerprintPublicKey(spkiBase64) {
  return parsePublicKey(spkiBase64).fingerprint;
}
function checkPq(kind, domain, message, key, signature) {
  const sig = decodeBase64(signature, 7856, 'INVALID_PQ_SIGNATURE');
  requireThat(sig.length === 7856 && verify(null, pqMessage(kind, domain, message), key, sig), 'INVALID_PQ_SIGNATURE');
}

module.exports = {
  ACCEPTED_STATE, HYBRID_PROFILE, KEY_ALGORITHM, SUITE, types, requireThat, asAddress, asId, integer,
  normalize, makeDomain, gatewayTypedData, authorizationDigest, pqMessage, validateTime,
  checkWallet, sha256, parsePublicKey, fingerprintPublicKey, checkPq,
};