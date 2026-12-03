'use strict';

const { constants, openSync, lstatSync, fstatSync, readSync, closeSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const signing = require('./signing.cjs');
const { verifyKeyHistory } = require('./history.cjs');
const {
  ACCEPTED_STATE, HYBRID_PROFILE, SUITE, types, requireThat, asAddress, asId, integer,
  normalize, makeDomain, authorizationDigest, validateTime, checkWallet, sha256, parsePublicKey, checkPq,
} = signing;

const PASSPORT = 'mandavex.genesis.release-passport/2';
const MAX_BLOCK_AGE = 120;
const FUTURE_BLOCK_SKEW = 15;
const DEFAULT_ARTIFACT_LIMIT = 256 * 1024;

function acceptedSnapshot(domain, message, observation, stamp) {
  requireThat(observation?.identityVerified === true, 'LIVE_AGENT_ID_REQUIRED');
  const state = {
    taskId: asId(observation.taskId),
    chainId: integer(observation.chainId, 1),
    contract: asAddress(observation.contract),
    owner: asAddress(observation.owner),
    contributor: asAddress(observation.contributor),
    artifact: asId(observation.artifact),
    revision: integer(observation.revision, 1, 0xffffffff),
    profile: integer(observation.profile, 1, 255),
    state: integer(observation.state, 1, 255),
    blockNumber: integer(observation.blockNumber, 1),
    blockHash: asId(observation.blockHash),
    blockTimestamp: integer(observation.blockTimestamp, 1),
    identityVerified: true,
  };
  requireThat(state.chainId === domain.chainId && state.contract === domain.verifyingContract, 'WRONG_OBSERVED_DEPLOYMENT');
  requireThat(state.taskId === message.taskId && state.owner === message.principal && state.artifact === message.artifact && state.revision === message.revision, 'WRONG_ACCEPTED_TASK_REVISION');
  requireThat(state.profile === HYBRID_PROFILE && state.state === ACCEPTED_STATE, 'ACCEPTED_HYBRID_TASK_REQUIRED');
  requireThat(stamp - state.blockTimestamp <= MAX_BLOCK_AGE && state.blockTimestamp - stamp <= FUTURE_BLOCK_SKEW, 'STALE_FINALIZED_OBSERVATION');
  return state;
}

function readPrivateArtifact(directory, { taskId, revision, artifact }, limit) {
  let descriptor;
  let bytes;
  try {
    const taskDirectory = join(directory, taskId.slice(2));
    requireThat(lstatSync(taskDirectory).isDirectory() && realpathSync(taskDirectory) === taskDirectory, 'INVALID_STAGING_NAMESPACE');
    const file = join(taskDirectory, revision + '-' + artifact.slice(2) + '.bin');
    const named = lstatSync(file);
    requireThat(named.isFile() && named.size <= limit, 'INVALID_STAGED_ARTIFACT');
    descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(descriptor);
    requireThat(opened.isFile() && opened.size <= limit && opened.dev === named.dev && opened.ino === named.ino &&
      opened.size === named.size, 'INVALID_STAGED_ARTIFACT');
    const bounded = Buffer.alloc(limit + 1);
    let consumed = 0;
    while (consumed < bounded.length) {
      const count = readSync(descriptor, bounded, consumed, bounded.length - consumed, null);
      if (count === 0) break;
      consumed += count;
    }
    requireThat(consumed <= limit && consumed === opened.size, 'INVALID_STAGED_ARTIFACT');
    bytes = bounded.subarray(0, consumed);
  } catch {
    throw new Error('STAGED_ARTIFACT_UNAVAILABLE');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  requireThat(sha256(bytes) === artifact, 'STAGED_ARTIFACT_COMMITMENT_MISMATCH');
  return bytes;
}

function openLedger(databasePath, domain) {
  const db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS configuration (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS keys (
        principal TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        fingerprint TEXT NOT NULL,
        public_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active','retired','revoked')),
        opened_at INTEGER NOT NULL,
        closed_at INTEGER,
        open_proof TEXT NOT NULL,
        revoke_proof TEXT,
        PRIMARY KEY (principal, epoch)
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS key_fingerprints ON keys (principal, fingerprint);
      CREATE UNIQUE INDEX IF NOT EXISTS active_key ON keys (principal) WHERE status = 'active';
      CREATE TABLE IF NOT EXISTS key_nonces (principal TEXT NOT NULL, nonce TEXT NOT NULL, PRIMARY KEY (principal, nonce)) STRICT;
      CREATE TABLE IF NOT EXISTS releases (
        task_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        principal TEXT NOT NULL,
        key_epoch INTEGER NOT NULL,
        nonce TEXT NOT NULL,
        auth_digest TEXT NOT NULL,
        passport TEXT NOT NULL,
        artifact BLOB NOT NULL,
        PRIMARY KEY (task_id, revision),
        UNIQUE (principal, key_epoch, nonce),
        FOREIGN KEY (principal, key_epoch) REFERENCES keys (principal, epoch)
      ) STRICT;
    `);
    const configuration = JSON.stringify(domain);
    db.prepare('INSERT OR IGNORE INTO configuration (key, value) VALUES (?, ?)').run('domain', configuration);
    requireThat(db.prepare('SELECT value FROM configuration WHERE key = ?').get('domain')?.value === configuration, 'LEDGER_DOMAIN_MISMATCH');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function createHybridGateway(options) {
  const { databasePath, chainId, verifyingContract, gatewayId, stageDir, lookupReleaseState,
    authorizeEnrollment = () => false, now = () => Math.floor(Date.now() / 1000),
    artifactLimit = DEFAULT_ARTIFACT_LIMIT } = options;
  requireThat(typeof databasePath === 'string' && databasePath.length > 0, 'LEDGER_PATH_REQUIRED');
  requireThat(typeof lookupReleaseState === 'function' && typeof authorizeEnrollment === 'function', 'POLICY_CALLBACK_REQUIRED');
  integer(artifactLimit, 1, 4 * 1024 * 1024);
  const directory = realpathSync(stageDir);
  const domain = makeDomain(chainId, verifyingContract, gatewayId);
  const db = openLedger(databasePath, domain);
  const latestKey = db.prepare('SELECT * FROM keys WHERE principal = ? ORDER BY epoch DESC LIMIT 1');
  const keyAt = db.prepare('SELECT * FROM keys WHERE principal = ? AND epoch = ?');
  const history = db.prepare('SELECT * FROM keys WHERE principal = ? ORDER BY epoch ASC');
  const priorFingerprint = db.prepare('SELECT 1 FROM keys WHERE principal = ? AND fingerprint = ?');
  const addKey = db.prepare(`INSERT INTO keys (principal, epoch, fingerprint, public_key, status, opened_at, open_proof)
    VALUES (?, ?, ?, ?, 'active', ?, ?)`);
  const retireKey = db.prepare("UPDATE keys SET status = 'retired', closed_at = ? WHERE principal = ? AND epoch = ? AND status = 'active'");
  const revokeKey = db.prepare("UPDATE keys SET status = 'revoked', closed_at = ?, revoke_proof = ? WHERE principal = ? AND epoch = ? AND status = 'active'");
  const usedKeyNonce = db.prepare('SELECT 1 FROM key_nonces WHERE principal = ? AND nonce = ?');
  const recordKeyNonce = db.prepare('INSERT INTO key_nonces (principal, nonce) VALUES (?, ?)');
  const storedRelease = db.prepare('SELECT auth_digest, passport, artifact FROM releases WHERE task_id = ? AND revision = ?');
  const usedReleaseNonce = db.prepare('SELECT 1 FROM releases WHERE principal = ? AND key_epoch = ? AND nonce = ?');
  const addRelease = db.prepare('INSERT INTO releases (task_id, revision, principal, key_epoch, nonce, auth_digest, passport, artifact) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function publishedKey(row) {
    if (!row) return null;
    return {
      principal: row.principal, epoch: row.epoch, fingerprint: row.fingerprint, publicKey: row.public_key,
      status: row.status, openedAt: row.opened_at, closedAt: row.closed_at,
      openProof: JSON.parse(row.open_proof),
      revokeProof: row.revoke_proof ? JSON.parse(row.revoke_proof) : null,
    };
  }
  function getKey(principal, epoch) {
    const address = asAddress(principal);
    return publishedKey(epoch === undefined ? latestKey.get(address) : keyAt.get(address, integer(epoch, 1, 0xffffffff)));
  }
  function getKeyHistory(principal) {
    return history.all(asAddress(principal)).map(publishedKey);
  }
  function checkCurrent(principal, epoch, fingerprint) {
    const key = latestKey.get(principal);
    requireThat(key?.status === 'active' && key.epoch === epoch && key.fingerprint === fingerprint, 'ACTIVE_KEY_EPOCH_REQUIRED');
    return key;
  }
  function keyPolicyNonce(principal, nonce) {
    requireThat(!usedKeyNonce.get(principal, nonce), 'KEY_NONCE_USED');
    recordKeyNonce.run(principal, nonce);
  }
  async function enroll({ message, publicKey, classicalSignature, proofOfPossession }) {
    const cmd = normalize('EnrollKey', message);
    validateTime(cmd, now());
    checkWallet('EnrollKey', domain, cmd, classicalSignature);
    const { key, fingerprint } = parsePublicKey(publicKey);
    requireThat(fingerprint === cmd.fingerprint, 'KEY_FINGERPRINT_MISMATCH');
    checkPq('EnrollKey', domain, cmd, key, proofOfPossession);
    requireThat(await authorizeEnrollment(Object.freeze({ principal: cmd.principal, fingerprint })) === true, 'TRUSTED_ENROLLMENT_PIN_REQUIRED');
    return transaction(() => {
      const stamp = now();
      validateTime(cmd, stamp);
      requireThat(!latestKey.get(cmd.principal), 'INITIAL_KEY_ALREADY_ENROLLED');
      keyPolicyNonce(cmd.principal, cmd.nonce);
      addKey.run(cmd.principal, cmd.epoch, fingerprint, publicKey, stamp,
        JSON.stringify({ kind: 'EnrollKey', message: cmd, classicalSignature, proofOfPossession }));
      return getKey(cmd.principal);
    });
  }
  function rotate({ message, newPublicKey, classicalSignature, oldSignature, newSignature }) {
    const cmd = normalize('RotateKey', message);
    validateTime(cmd, now());
    checkWallet('RotateKey', domain, cmd, classicalSignature);
    const previous = checkCurrent(cmd.principal, cmd.epoch - 1, cmd.oldFingerprint);
    const next = parsePublicKey(newPublicKey);
    requireThat(next.fingerprint === cmd.newFingerprint && next.fingerprint !== previous.fingerprint, 'NEW_KEY_FINGERPRINT_REQUIRED');
    checkPq('RotateKey', domain, cmd, parsePublicKey(previous.public_key).key, oldSignature);
    checkPq('RotateKey', domain, cmd, next.key, newSignature);
    return transaction(() => {
      const stamp = now();
      validateTime(cmd, stamp);
      checkCurrent(cmd.principal, cmd.epoch - 1, cmd.oldFingerprint);
      requireThat(!priorFingerprint.get(cmd.principal, next.fingerprint), 'KEY_FINGERPRINT_PREVIOUSLY_USED');
      keyPolicyNonce(cmd.principal, cmd.nonce);
      requireThat(retireKey.run(stamp, cmd.principal, previous.epoch).changes === 1, 'ACTIVE_KEY_EPOCH_REQUIRED');
      addKey.run(cmd.principal, cmd.epoch, next.fingerprint, newPublicKey, stamp,
        JSON.stringify({ kind: 'RotateKey', message: cmd, classicalSignature, oldSignature, newSignature }));
      return getKey(cmd.principal);
    });
  }
  function revoke({ message, classicalSignature, pqSignature }) {
    const cmd = normalize('RevokeKey', message);
    validateTime(cmd, now());
    checkWallet('RevokeKey', domain, cmd, classicalSignature);
    const current = checkCurrent(cmd.principal, cmd.epoch, cmd.fingerprint);
    checkPq('RevokeKey', domain, cmd, parsePublicKey(current.public_key).key, pqSignature);
    return transaction(() => {
      const stamp = now();
      validateTime(cmd, stamp);
      checkCurrent(cmd.principal, cmd.epoch, cmd.fingerprint);
      keyPolicyNonce(cmd.principal, cmd.nonce);
      const proof = JSON.stringify({ kind: 'RevokeKey', message: cmd, classicalSignature, pqSignature });
      requireThat(revokeKey.run(stamp, proof, cmd.principal, cmd.epoch).changes === 1, 'ACTIVE_KEY_EPOCH_REQUIRED');
      return getKey(cmd.principal);
    });
  }
  async function release({ message, classicalSignature, pqSignature }) {
    const cmd = normalize('Release', message);
    validateTime(cmd, now());
    checkWallet('Release', domain, cmd, classicalSignature);
    const current = checkCurrent(cmd.principal, cmd.keyEpoch, cmd.keyFingerprint);
    checkPq('Release', domain, cmd, parsePublicKey(current.public_key).key, pqSignature);
    const observation = await lookupReleaseState(Object.freeze({ taskId: cmd.taskId, principal: cmd.principal }));
    const observed = acceptedSnapshot(domain, cmd, observation, now());
    const digest = authorizationDigest('Release', domain, cmd);
    return transaction(() => {
      const stamp = now();
      validateTime(cmd, stamp);
      const finalized = acceptedSnapshot(domain, cmd, observed, stamp);
      checkCurrent(cmd.principal, cmd.keyEpoch, cmd.keyFingerprint);
      const existing = storedRelease.get(cmd.taskId, cmd.revision);
      if (existing) {
        requireThat(existing.auth_digest === digest, 'ARTIFACT_ALREADY_RELEASED');
        return { passport: JSON.parse(existing.passport), alreadyPublished: true };
      }
      requireThat(!usedReleaseNonce.get(cmd.principal, cmd.keyEpoch, cmd.nonce), 'RELEASE_NONCE_USED');
      const bytes = readPrivateArtifact(directory, cmd, artifactLimit);
      const passport = {
        version: PASSPORT, evidenceGrade: 'HYBRID_GATEWAY_ENFORCED_AUTHORIZATION', domain,
        taskId: cmd.taskId, authorizationDigest: digest, releaseTimestamp: stamp,
        message: cmd, classicalSignature, pqSignature,
        publicKey: current.public_key, finalized, artifactBytes: bytes.length,
      };
      addRelease.run(cmd.taskId, cmd.revision, cmd.principal, cmd.keyEpoch, cmd.nonce, digest, JSON.stringify(passport), bytes);
      return { passport, alreadyPublished: false };
    });
  }
  function readPublished(taskId, revision) {
    const row = storedRelease.get(asId(taskId), integer(revision, 1, 0xffffffff));
    return row ? { passport: JSON.parse(row.passport), bytes: Buffer.from(row.artifact) } : null;
  }

  return Object.freeze({
    types, domain, suite: SUITE, getKey, getKeyHistory, enroll, rotate, revoke, release, readPublished,
    close: () => db.close(),
  });
}

/** Validate independently pinned signatures and optional separately retrieved chain/artifact evidence. */
function verifyReleasePassport(passport, { domain, pinnedFingerprint, keyHistory, initialFingerprint, canonicalObservation, artifactBytes } = {}) {
  requireThat(passport?.version === PASSPORT && passport.evidenceGrade === 'HYBRID_GATEWAY_ENFORCED_AUTHORIZATION', 'UNSUPPORTED_PASSPORT_VERSION');
  const trustedDomain = makeDomain(domain?.chainId, domain?.verifyingContract, domain?.salt);
  requireThat(passport.domain && Object.keys(passport.domain).length === Object.keys(trustedDomain).length &&
    Object.entries(trustedDomain).every(([key, value]) => passport.domain[key] === value), 'PASSPORT_DOMAIN_MISMATCH');
  const message = normalize('Release', passport.message);
  const stamp = integer(passport.releaseTimestamp, 1);
  validateTime(message, stamp);
  const finalized = acceptedSnapshot(trustedDomain, message, passport.finalized, stamp);
  requireThat(passport.taskId === message.taskId && passport.authorizationDigest === authorizationDigest('Release', trustedDomain, message), 'PASSPORT_AUTHORIZATION_MISMATCH');
  checkWallet('Release', trustedDomain, message, passport.classicalSignature);
  const { key, fingerprint } = parsePublicKey(passport.publicKey);
  let expectedFingerprint = pinnedFingerprint;
  let keyBinding = 'VERIFIED_AGAINST_CALLER_PIN';
  if (keyHistory !== undefined) {
    const lineage = verifyKeyHistory(keyHistory, { domain: trustedDomain, initialFingerprint });
    const entry = keyHistory[message.keyEpoch - 1];
    requireThat(lineage.principal === message.principal && entry && entry.openedAt <= stamp &&
      (entry.closedAt === null || entry.closedAt >= stamp), 'KEY_HISTORY_EPOCH_MISMATCH');
    requireThat(pinnedFingerprint === undefined || asId(pinnedFingerprint) === entry.fingerprint, 'KEY_HISTORY_PIN_MISMATCH');
    expectedFingerprint = entry.fingerprint;
    keyBinding = 'SIGNED_LINEAGE_FROM_INITIAL_PIN';
  }
  requireThat(fingerprint === asId(expectedFingerprint) && fingerprint === message.keyFingerprint, 'PASSPORT_UNTRUSTED_KEY');
  checkPq('Release', trustedDomain, message, key, passport.pqSignature);
  if (canonicalObservation !== undefined) {
    const independent = acceptedSnapshot(trustedDomain, message, canonicalObservation, stamp);
    requireThat(JSON.stringify(finalized) === JSON.stringify(independent), 'CANONICAL_OBSERVATION_MISMATCH');
  }
  integer(passport.artifactBytes, 0, 4 * 1024 * 1024);
  if (artifactBytes !== undefined) {
    requireThat(Buffer.isBuffer(artifactBytes) || artifactBytes instanceof Uint8Array, 'ARTIFACT_BYTES_REQUIRED');
    requireThat(artifactBytes.length === passport.artifactBytes && sha256(artifactBytes) === message.artifact, 'ARTIFACT_COMMITMENT_MISMATCH');
  }
  return {
    signatureChecks: 'EIP712_EOA_AND_SLH_DSA_SHA2_128S_VALID',
    chainEvidence: canonicalObservation ? 'INDEPENDENTLY_COMPARED' : 'GATEWAY_REPORTED',
    artifactEvidence: artifactBytes !== undefined ? 'BYTES_MATCH_SIGNED_ARTIFACT' : 'COMMITMENT_ONLY',
    keyBinding,
    authorizationDigest: passport.authorizationDigest,
  };
}

module.exports = { ...signing, PASSPORT, createHybridGateway, verifyReleasePassport, verifyKeyHistory };