'use strict';

const {
  asAddress, asId, normalize, requireThat, integer, validateTime,
  parsePublicKey, checkWallet, checkPq, makeDomain,
} = require('./signing.cjs');

function verifyKeyHistory(records, { domain, initialFingerprint }) {
  requireThat(Array.isArray(records) && records.length > 0, 'KEY_HISTORY_REQUIRED');
  const trusted = makeDomain(domain?.chainId, domain?.verifyingContract, domain?.salt);
  const initial = asId(initialFingerprint);
  let previous = null;
  const principal = asAddress(records[0]?.principal);
  const fingerprints = new Set();
  const keyNonces = new Set();
  for (const [index, record] of records.entries()) {
    const last = index === records.length - 1;
    const epoch = index + 1;
    const kind = index === 0 ? 'EnrollKey' : 'RotateKey';
    const status = record?.status;
    const openedAt = integer(record?.openedAt, 1);
    const closedAt = record.closedAt === null ? null : integer(record.closedAt, openedAt);
    const proof = record.openProof;
    requireThat(record.epoch === epoch && asAddress(record.principal) === principal && proof?.kind === kind &&
      (last ? ['active', 'revoked'].includes(status) : status === 'retired') &&
      ((status === 'active') === (closedAt === null)), 'KEY_HISTORY_SEQUENCE_INVALID');
    const command = normalize(kind, proof.message);
    const current = parsePublicKey(record.publicKey);
    validateTime(command, openedAt);
    requireThat(command.principal === principal && command.epoch === epoch && current.fingerprint === asId(record.fingerprint) &&
      !fingerprints.has(current.fingerprint) && !keyNonces.has(command.nonce), 'KEY_HISTORY_BINDING_INVALID');
    checkWallet(kind, trusted, command, proof.classicalSignature);
    if (previous === null) {
      requireThat(current.fingerprint === initial && command.fingerprint === initial, 'UNTRUSTED_INITIAL_FINGERPRINT');
      checkPq(kind, trusted, command, current.key, proof.proofOfPossession);
    } else {
      requireThat(previous.closedAt === openedAt && command.oldFingerprint === previous.fingerprint &&
        command.newFingerprint === current.fingerprint, 'KEY_ROTATION_BINDING_INVALID');
      checkPq(kind, trusted, command, previous.key, proof.oldSignature);
      checkPq(kind, trusted, command, current.key, proof.newSignature);
    }
    keyNonces.add(command.nonce);
    fingerprints.add(current.fingerprint);
    if (status === 'revoked') {
      const revocation = record.revokeProof;
      requireThat(revocation?.kind === 'RevokeKey', 'MISSING_KEY_REVOCATION_PROOF');
      const commandRevoke = normalize('RevokeKey', revocation.message);
      validateTime(commandRevoke, closedAt);
      requireThat(commandRevoke.principal === principal && commandRevoke.epoch === epoch &&
        commandRevoke.fingerprint === current.fingerprint && !keyNonces.has(commandRevoke.nonce), 'KEY_REVOCATION_BINDING_INVALID');
      checkWallet('RevokeKey', trusted, commandRevoke, revocation.classicalSignature);
      checkPq('RevokeKey', trusted, commandRevoke, current.key, revocation.pqSignature);
    } else {
      requireThat(record.revokeProof === null, 'UNEXPECTED_KEY_REVOCATION_PROOF');
    }
    previous = { ...current, closedAt };
  }
  return { principal, epochs: records.length, lineage: 'INITIAL_PIN_AND_SIGNED_ROTATIONS_VALID' };
}

module.exports = { verifyKeyHistory };