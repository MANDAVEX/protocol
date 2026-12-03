'use strict';

const assert = require('node:assert/strict');
const { generateKeyPairSync, randomBytes, sign } = require('node:crypto');
const { mkdirSync, mkdtempSync, realpathSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, basename, join } = require('node:path');
const { test } = require('node:test');
const { Wallet } = require('ethers');
const {
  createHybridGateway, verifyReleasePassport, verifyKeyHistory, gatewayTypedData, makeDomain, types, SUITE,
  fingerprintPublicKey, pqMessage, sha256,
} = require('./hybrid.cjs');

const id = () => '0x' + randomBytes(32).toString('hex');
function localKey() {
  const pair = generateKeyPairSync('slh-dsa-sha2-128s');
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  return { ...pair, publicKey, fingerprint: fingerprintPublicKey(publicKey) };
}
function hybridSignature(kind, domain, message, key) {
  return sign(null, pqMessage(kind, domain, message), key.privateKey).toString('base64');
}
function fixture(t, settings = {}) {
  const tempBase = realpathSync(tmpdir());
  const stage = mkdtempSync(join(tempBase, 'mandavex-genesis-'));
  const wallet = Wallet.createRandom();
  const key = localKey();
  const bytes = Buffer.from('MANDAVEX Genesis protected release, test artifact only');
  const artifact = sha256(bytes);

  const timestamp = Math.floor(Date.now() / 1000);
  const snapshot = {
    taskId: id(), chainId: 31337, contract: Wallet.createRandom().address, owner: wallet.address,
    contributor: Wallet.createRandom().address, artifact, revision: 2, profile: 3, state: 6,
    blockNumber: 100, blockHash: id(), blockTimestamp: timestamp, identityVerified: true,
  };
  const options = {
    databasePath: join(stage, 'hybrid.sqlite'), chainId: snapshot.chainId, verifyingContract: snapshot.contract,
    gatewayId: id(), stageDir: stage, authorizeEnrollment: async ({ principal, fingerprint }) =>
      principal === wallet.address && fingerprint === key.fingerprint,
    lookupReleaseState: async () => snapshot, now: () => timestamp,
    ...settings,
  };
  const gateways = [];
  const open = (overrides = {}) => {
    const gateway = createHybridGateway({ ...options, ...overrides });
    gateways.push(gateway);
    return gateway;
  };
  const close = (gateway) => {
    gateways.splice(gateways.indexOf(gateway), 1);
    gateway.close();
  };
  t.after(() => {
    gateways.forEach((gateway) => gateway.close());
    const resolved = realpathSync(stage);
    assert.equal(dirname(resolved), tempBase);
    assert.ok(basename(resolved).startsWith('mandavex-genesis-'));
    rmSync(resolved, { recursive: true, force: true });
  });
  const gateway = open();
  const signed = async (kind, message, signer = key, domain = gateway.domain, actor = wallet) => ({
    message, classicalSignature: await actor.signTypedData(domain, { [kind]: types[kind] }, message),
    pqSignature: hybridSignature(kind, domain, message, signer),
  });
  const enrollBody = async (signer = key) => {
    const message = { principal: wallet.address, fingerprint: signer.fingerprint, epoch: 1, nonce: id(), validUntil: timestamp + 120, suite: SUITE };
    const { classicalSignature, pqSignature } = await signed('EnrollKey', message, signer);
    return { message, publicKey: signer.publicKey, classicalSignature, proofOfPossession: pqSignature };
  };
  const arm = (value = bytes) => {
    const folder = join(stage, snapshot.taskId.slice(2));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, snapshot.revision + '-' + artifact.slice(2) + '.bin'), value);
  };
  const releaseData = (changes = {}) => ({
    principal: wallet.address, taskId: snapshot.taskId, artifact, revision: snapshot.revision,
    keyEpoch: 1, keyFingerprint: key.fingerprint, nonce: id(), validAfter: timestamp - 1,
    validUntil: timestamp + 120, profile: 3, suite: SUITE, ...changes,
  });
  return { wallet, key, bytes, artifact, timestamp, snapshot, options, gateway, open, close, signed, enrollBody, arm, releaseData };
}

test('initial enrollment needs two signatures and an independently authenticated key pin', async (t) => {
  const { gateway, enrollBody, key, wallet } = fixture(t);
  const unknown = localKey();
  await assert.rejects(gateway.enroll(await enrollBody(unknown)), /TRUSTED_ENROLLMENT_PIN_REQUIRED/);
  const body = await enrollBody();
  await assert.rejects(gateway.enroll({ ...body, proofOfPossession: '' }), /INVALID_PQ_SIGNATURE/);
  assert.equal(gateway.getKey(wallet.address), null);
  const head = await gateway.enroll(body);
  assert.equal(head.fingerprint, key.fingerprint);
  assert.equal(head.status, 'active');
  await assert.rejects(gateway.enroll(body), /INITIAL_KEY_ALREADY_ENROLLED/);
});

test('real bytes become readable only after accepted task observation and hybrid authorization', async (t) => {
  const { gateway, arm, bytes, snapshot, releaseData, signed, key, enrollBody } = fixture(t);
  await gateway.enroll(await enrollBody());
  arm();
  assert.equal(gateway.readPublished(snapshot.taskId, snapshot.revision), null);
  const signedRelease = await signed('Release', releaseData());
  await assert.rejects(gateway.release({ ...signedRelease, pqSignature: '' }), /INVALID_PQ_SIGNATURE/);
  await assert.rejects(gateway.release({ ...signedRelease, classicalSignature: '' }), /INVALID_CLASSICAL_SIGNATURE/);
  snapshot.state = 4;
  await assert.rejects(gateway.release(signedRelease), /ACCEPTED_HYBRID_TASK_REQUIRED/);
  snapshot.state = 6;
  snapshot.profile = 1;
  await assert.rejects(gateway.release(signedRelease), /ACCEPTED_HYBRID_TASK_REQUIRED/);
  snapshot.profile = 3;
  snapshot.identityVerified = false;
  await assert.rejects(gateway.release(signedRelease), /LIVE_AGENT_ID_REQUIRED/);
  snapshot.identityVerified = true;
  assert.equal(gateway.readPublished(snapshot.taskId, snapshot.revision), null);
  const { passport, alreadyPublished } = await gateway.release(signedRelease);
  assert.equal(alreadyPublished, false);
  assert.deepEqual(gateway.readPublished(snapshot.taskId, snapshot.revision).bytes, bytes);
  const verification = verifyReleasePassport(passport, {
    domain: gateway.domain, pinnedFingerprint: key.fingerprint, artifactBytes: bytes, canonicalObservation: snapshot,
  });
  assert.equal(verification.artifactEvidence, 'BYTES_MATCH_SIGNED_ARTIFACT');
  assert.equal(verification.chainEvidence, 'INDEPENDENTLY_COMPARED');
  assert.throws(() => verifyReleasePassport({ ...passport, publicKey: localKey().publicKey },
    { domain: gateway.domain, pinnedFingerprint: key.fingerprint }), /PASSPORT_UNTRUSTED_KEY/);
  assert.throws(() => verifyReleasePassport(passport, { domain: gateway.domain, pinnedFingerprint: key.fingerprint,
    canonicalObservation: { ...snapshot, blockHash: id() } }), /CANONICAL_OBSERVATION_MISMATCH/);
});

test('substitution, expiry, foreign domains and unexpected observation block publication', async (t) => {
  const { gateway, key, timestamp, snapshot, releaseData, signed, enrollBody, arm } = fixture(t);
  await gateway.enroll(await enrollBody());
  const signedRelease = await signed('Release', releaseData());
  arm(Buffer.from('substituted'));
  await assert.rejects(gateway.release(signedRelease), /STAGED_ARTIFACT_COMMITMENT_MISMATCH/);
  arm();
  await assert.rejects(gateway.release({ ...signedRelease, message: { ...signedRelease.message, artifact: id() } }), /INVALID_CLASSICAL_SIGNATURE/);
  const expired = await signed('Release', releaseData({ validUntil: timestamp, validAfter: timestamp - 60 }));
  await assert.rejects(gateway.release(expired), /AUTHORIZATION_EXPIRED_OR_TOO_FAR/);
  const foreign = await signed('Release', releaseData(), key, makeDomain(56, snapshot.contract, gateway.domain.salt));
  await assert.rejects(gateway.release(foreign), /INVALID_CLASSICAL_SIGNATURE/);
  assert.throws(() => gatewayTypedData('Release', gateway.domain, releaseData({ profile: 1 })), /HYBRID_PROFILE_REQUIRED/);
  snapshot.blockTimestamp -= 150;
  await assert.rejects(gateway.release(signedRelease), /STALE_FINALIZED_OBSERVATION/);
  snapshot.blockTimestamp = timestamp;
  const issuedTask = snapshot.taskId;
  snapshot.taskId = id();
  await assert.rejects(gateway.release(signedRelease), /WRONG_ACCEPTED_TASK_REVISION/);
  snapshot.taskId = issuedTask;
  assert.equal(gateway.readPublished(snapshot.taskId, snapshot.revision), null);
  assert.equal((await gateway.release(signedRelease)).alreadyPublished, false);
});

test('durable release idempotence and nonce prevent duplicate work across ledger connections', async (t) => {
  const { gateway, open, close, releaseData, signed, enrollBody, arm, snapshot, bytes } = fixture(t);
  await gateway.enroll(await enrollBody());
  arm();
  const signedRelease = await signed('Release', releaseData());
  const second = open();
  const race = await Promise.all([gateway.release(signedRelease), second.release(signedRelease)]);
  assert.deepEqual(race.map((line) => line.alreadyPublished).sort(), [false, true]);
  assert.equal(race[0].passport.authorizationDigest, race[1].passport.authorizationDigest);
  close(gateway);
  close(second);
  const restarted = open();
  assert.deepEqual(restarted.readPublished(snapshot.taskId, snapshot.revision).bytes, bytes);
  const oldTask = snapshot.taskId;
  snapshot.taskId = id();
  const sameNonce = await signed('Release', releaseData({ nonce: signedRelease.message.nonce }));
  await assert.rejects(restarted.release(sameNonce), /RELEASE_NONCE_USED/);
  snapshot.taskId = oldTask;
  const differentAuthorization = await signed('Release', releaseData());
  await assert.rejects(restarted.release(differentAuthorization), /ARTIFACT_ALREADY_RELEASED/);
});

test('rotation requires old and new PQ proofs and disables old release signatures', async (t) => {
  const { gateway, key, wallet, timestamp, releaseData, signed, enrollBody, arm } = fixture(t);
  await gateway.enroll(await enrollBody());
  arm();
  const next = localKey();
  const message = {
    principal: wallet.address, oldFingerprint: key.fingerprint, newFingerprint: next.fingerprint, epoch: 2,
    nonce: id(), validUntil: timestamp + 120, suite: SUITE,
  };
  const { classicalSignature, pqSignature: oldSignature } = await signed('RotateKey', message);
  const newSignature = hybridSignature('RotateKey', gateway.domain, message, next);
  const body = { message, newPublicKey: next.publicKey, classicalSignature, oldSignature, newSignature };
  assert.throws(() => gateway.rotate({ ...body, oldSignature: newSignature }), /INVALID_PQ_SIGNATURE/);
  assert.throws(() => gateway.rotate({ ...body, newSignature: oldSignature }), /INVALID_PQ_SIGNATURE/);
  assert.equal(gateway.rotate(body).epoch, 2);
  assert.deepEqual(gateway.getKeyHistory(wallet.address).map((entry) => entry.status), ['retired', 'active']);
  await assert.rejects(gateway.release(await signed('Release', releaseData())), /ACTIVE_KEY_EPOCH_REQUIRED/);
  const nextRelease = await signed('Release', releaseData({ keyEpoch: 2, keyFingerprint: next.fingerprint }), next);
  const settled = await gateway.release(nextRelease);
  assert.equal(settled.alreadyPublished, false);
  const keyHistory = gateway.getKeyHistory(wallet.address);
  const trust = { domain: gateway.domain, keyHistory, initialFingerprint: key.fingerprint };
  assert.equal(verifyReleasePassport(settled.passport, trust).keyBinding, 'SIGNED_LINEAGE_FROM_INITIAL_PIN');
  assert.equal(verifyKeyHistory(keyHistory, trust).epochs, 2);
  keyHistory[1].openProof.oldSignature = keyHistory[1].openProof.newSignature;
  assert.throws(() => verifyKeyHistory(keyHistory, trust), /INVALID_PQ_SIGNATURE/);
});

test('revocation that wins the chain-read race prevents release and cannot use a classical reset', async (t) => {
  let unblock;
  let entered;
  const ready = new Promise((resolve) => { entered = resolve; });
  const stateResult = new Promise((resolve) => { unblock = resolve; });
  const { gateway, snapshot, releaseData, signed, enrollBody, wallet, timestamp, key, arm } = fixture(t, {
    lookupReleaseState: async () => { entered(); return stateResult; },
  });
  await gateway.enroll(await enrollBody());
  arm();
  const release = gateway.release(await signed('Release', releaseData()));
  await ready;
  const command = await signed('RevokeKey', {
    principal: wallet.address, fingerprint: key.fingerprint, epoch: 1, nonce: id(), validUntil: timestamp + 120, suite: SUITE,
  });
  assert.throws(() => gateway.revoke({ ...command, pqSignature: '' }), /INVALID_PQ_SIGNATURE/);
  assert.equal(gateway.revoke(command).status, 'revoked');
  unblock(snapshot);
  await assert.rejects(release, /ACTIVE_KEY_EPOCH_REQUIRED/);
  assert.equal(gateway.readPublished(snapshot.taskId, snapshot.revision), null);
  await assert.rejects(gateway.enroll(await enrollBody()), /INITIAL_KEY_ALREADY_ENROLLED/);
});
test('a different accepted task with the same digest cannot publish bytes from the original staging namespace', async (t) => {
  const { gateway, enrollBody, arm, releaseData, signed, snapshot, bytes } = fixture(t);
  await gateway.enroll(await enrollBody());
  arm();
  const original = snapshot.taskId;
  snapshot.taskId = id();
  const alternate = await signed('Release', releaseData());
  await assert.rejects(gateway.release(alternate), /STAGED_ARTIFACT_UNAVAILABLE/);
  assert.equal(gateway.readPublished(snapshot.taskId, snapshot.revision), null);
  snapshot.taskId = original;
  await gateway.release(await signed('Release', releaseData()));
  assert.deepEqual(gateway.readPublished(original, snapshot.revision).bytes, bytes);
});