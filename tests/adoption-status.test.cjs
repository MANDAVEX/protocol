const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAdoptionStatus } = require('../scripts/build-adoption-status.cjs');
const { candidateBuild } = require('../scripts/guard-candidate.cjs');
const { DEFAULT_START, DEFAULT_END } = require('../scripts/index-activity.cjs');

const build = candidateBuild();
const guard = '0x1111111111111111111111111111111111111111';
const holder = '0x2222222222222222222222222222222222222222';
const issuer = '0x3333333333333333333333333333333333333333';
const hash = (byte) => `0x${byte.repeat(32)}`;
const sourceCommit = 'a'.repeat(40);
const deployedManifest = {
  status: 'DEPLOYED',
  deploymentBlock: 100,
  deploymentBlockHash: hash('11'),
  deploymentTransaction: hash('22'),
  guardSourceCommit: sourceCommit,
  guardSourceHash: build.sourceSha256,
  runtimeCodeHash: build.runtimeCodeHash,
  network: { chainId: 56, mandavexGuard: guard, agentIdRegistry: build.registry, agentIdRegistryCodeHash: build.registryCodeHash },
  securityReview: { status: 'VERIFIED', sourceCommit, sourceSha256: build.sourceSha256, reviewer: 'Test fixture', reportReference: 'fixture', materialFindingsResolved: true },
  bscScanVerification: { status: 'VERIFIED', address: guard, sourceSha256: build.sourceSha256, runtimeCodeHash: build.runtimeCodeHash },
};
const observedTask = {
  counted: true,
  verified: true,
  chainId: 56,
  transactionHash: hash('33'),
  blockHash: hash('44'),
  blockNumber: 101,
  timestamp: DEFAULT_START,
  sender: holder,
  issuer,
  executor: holder,
  identities: { sender: true, issuer: true, executor: true },
  task: { taskId: hash('55'), artifactHash: hash('66'), status: 'Submitted' },
};
const observedReport = {
  evidenceStatus: 'IMPLEMENTED BUT UNVERIFIED',
  network: 56,
  guard,
  registry: build.registry,
  deploymentBlockHash: deployedManifest.deploymentBlockHash,
  range: { from: 100, to: 200 },
  competitionWindow: { start: DEFAULT_START, endExclusive: DEFAULT_END },
  logCount: 1,
  interactions: [observedTask],
  candidateAddresses: [holder],
  candidateCount: 1,
  qualifyingCount: 0,
  qualificationNote: 'Candidates require organizer review.',
};

test('adoption dashboard shows blocked and unknown counts before deployment', () => {
  const snapshot = buildAdoptionStatus({ manifest: { status: 'PRE_DEPLOYMENT', deploymentBlock: null, network: { mandavexGuard: null } }, builtAt: '2026-11-27T00:00:00.000Z' });
  assert.equal(snapshot.evidenceStatus, 'BLOCKED');
  assert.equal(snapshot.scanStatus, 'NOT RUN');
  assert.equal(snapshot.guardAddress, null);
  assert.equal(snapshot.candidateCount, null);
  assert.equal(snapshot.qualifyingCount, null);
});

test('deployment without an activity scan does not invent adoption counts', () => {
  const snapshot = buildAdoptionStatus({ manifest: deployedManifest });
  assert.equal(snapshot.evidenceStatus, 'BLOCKED');
  assert.equal(snapshot.scanStatus, 'NOT RUN');
  assert.equal(snapshot.guardAddress, guard);
  assert.equal(snapshot.candidateCount, null);
  assert.equal(snapshot.qualifyingCount, null);
});

test('mainnet candidate scan stays explicitly unverified and separates official qualification', () => {
  const snapshot = buildAdoptionStatus({ manifest: deployedManifest, report: observedReport });
  assert.equal(snapshot.evidenceStatus, 'IMPLEMENTED BUT UNVERIFIED');
  assert.equal(snapshot.scanStatus, 'SCANNED');
  assert.equal(snapshot.candidateCount, 1);
  assert.equal(snapshot.qualifyingCount, 0);
  assert.match(snapshot.reason, /organizer review/i);
});

test('adoption dashboard requires the exact reviewed deployment and rejects fixtures', () => {
  const unreviewed = buildAdoptionStatus({ manifest: { ...deployedManifest, securityReview: null }, report: observedReport });
  assert.equal(unreviewed.evidenceStatus, 'BLOCKED');
  assert.equal(unreviewed.candidateCount, null);

  for (const mismatch of [
    { network: 31337 },
    { guard: issuer },
    { evidenceStatus: 'FIXTURE EVIDENCE' },
    { deploymentBlockHash: hash('ff') },
    { range: { from: 101, to: 200 } },
  ]) {
    const snapshot = buildAdoptionStatus({ manifest: deployedManifest, report: { ...observedReport, ...mismatch } });
    assert.equal(snapshot.scanStatus, 'REJECTED');
    assert.equal(snapshot.candidateCount, null);
  }
});

test('adoption dashboard requires task observations that reconcile to the candidate list', () => {
  for (const inconsistency of [
    { interactions: undefined },
    { candidateAddresses: [issuer] },
    { qualifyingCount: 1 },
    { interactions: [{ ...observedTask, task: null }] },
    { interactions: [{ ...observedTask, verified: false }] },
    { interactions: [{ ...observedTask, blockNumber: 100 }] },
    { interactions: [{ ...observedTask, blockNumber: 201 }] },
    { interactions: [{ ...observedTask, timestamp: DEFAULT_END }] },
  ]) {
    const snapshot = buildAdoptionStatus({ manifest: deployedManifest, report: { ...observedReport, ...inconsistency } });
    assert.equal(snapshot.scanStatus, 'REJECTED');
    assert.equal(snapshot.candidateCount, null);
  }

  const empty = { ...observedReport, logCount: 0, interactions: [], candidateAddresses: [], candidateCount: 0 };
  const snapshot = buildAdoptionStatus({ manifest: deployedManifest, report: empty });
  assert.equal(snapshot.scanStatus, 'SCANNED');
  assert.equal(snapshot.candidateCount, 0);
});
