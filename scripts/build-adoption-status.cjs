const fs = require('node:fs');
const path = require('node:path');
const { isVerifiedDeployment } = require('./verified-deployment.cjs');
const { chainId } = require('../releases/rc2-pins.json');

const root = path.resolve(__dirname, '..');
const sameHex = (left, right) => typeof left === 'string' && left.toLowerCase() === right.toLowerCase();
const isAddress = (value) => typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value);
const isHash = (value) => typeof value === 'string' && /^0x(?!0{64}$)[0-9a-f]{64}$/i.test(value);

function matchesCandidateCount(report) {
  const { candidateAddresses, candidateCount, competitionWindow, interactions, logCount, range } = report;
  if (!Array.isArray(candidateAddresses) || !candidateAddresses.every(isAddress) || candidateAddresses.length !== candidateCount ||
      !Array.isArray(interactions) || interactions.length !== logCount ||
      !Number.isSafeInteger(competitionWindow?.start) || !Number.isSafeInteger(competitionWindow?.endExclusive) ||
      competitionWindow.start >= competitionWindow.endExclusive) return false;

  const senders = new Set();
  for (const row of interactions) {
    if (row?.counted === false) continue;
    if (row?.counted !== true || row.verified !== true || row.chainId !== chainId ||
        !isHash(row.transactionHash) || !isHash(row.blockHash) ||
        !Number.isSafeInteger(row.blockNumber) || row.blockNumber < range.from || row.blockNumber > range.to ||
        (row.blockNumber === range.from && !sameHex(row.blockHash, report.deploymentBlockHash)) ||
        !Number.isSafeInteger(row.timestamp) || row.timestamp < competitionWindow.start || row.timestamp >= competitionWindow.endExclusive ||
        !isAddress(row.sender) || !isAddress(row.issuer) || !sameHex(row.executor, row.sender) ||
        row.identities?.sender !== true || row.identities.issuer !== true || row.identities.executor !== true ||
        !isHash(row.task?.taskId) || !isHash(row.task.artifactHash) ||
        !['Submitted', 'Accepted'].includes(row.task.status)) return false;
    senders.add(row.sender.toLowerCase());
  }
  const addresses = new Set(candidateAddresses.map((address) => address.toLowerCase()));
  return addresses.size === candidateCount && senders.size === candidateCount && [...senders].every((sender) => addresses.has(sender));
}

function buildAdoptionStatus({ manifest, report = null, builtAt = new Date().toISOString() }) {
  const guardAddress = manifest?.network?.mandavexGuard || null;
  const deploymentBlock = manifest?.deploymentBlock;
  const deployed = isVerifiedDeployment(manifest);
  const base = {
    network: 'BNB Smart Chain',
    chainId,
    guardAddress: deployed ? guardAddress : null,
    deploymentBlock: deployed ? deploymentBlock : null,
    builtAt,
    candidateCount: null,
    qualifyingCount: null,
  };
  if (!deployed) return {
    ...base,
    evidenceStatus: 'BLOCKED',
    scanStatus: 'NOT RUN',
    reason: 'A reviewed and verified MANDAVEX Guard deployment is required for mainnet adoption counts.',
  };
  if (!report) return {
    ...base,
    evidenceStatus: 'BLOCKED',
    scanStatus: 'NOT RUN',
    reason: 'A deployment is recorded, but no saved adoption scan is available.',
  };

  const reportMatches = Number(report.network) === chainId
    && report.evidenceStatus === 'IMPLEMENTED BUT UNVERIFIED'
    && sameHex(report.guard, guardAddress)
    && sameHex(report.registry, manifest.network.agentIdRegistry)
    && sameHex(report.deploymentBlockHash, manifest.deploymentBlockHash)
    && report.range?.from === deploymentBlock
    && Number.isSafeInteger(report.range?.to)
    && report.range.to >= report.range.from
    && report.qualifyingCount === 0
    && matchesCandidateCount(report);
  if (!reportMatches) return {
    ...base,
    evidenceStatus: 'BLOCKED',
    scanStatus: 'REJECTED',
    reason: 'The saved scan must match the reviewed deployment and include consistent task observations for its candidate counts.',
  };

  return {
    ...base,
    evidenceStatus: 'IMPLEMENTED BUT UNVERIFIED',
    scanStatus: 'SCANNED',
    scanRange: report.range,
    candidateCount: report.candidateCount,
    qualifyingCount: report.qualifyingCount,
    reason: report.qualificationNote || 'Candidates are indexer observations, not an official competition determination.',
  };
}

function readOptionalJson(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function generate() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'deployments/manifest.json'), 'utf8'));
  const report = readOptionalJson(path.join(root, 'evidence/adoption-activity.json'));
  const status = buildAdoptionStatus({ manifest, report });
  fs.writeFileSync(path.join(root, 'apps/web/adoption-status.json'), `${JSON.stringify(status, null, 2)}\n`);
  console.log(`Adoption evidence dashboard: ${status.evidenceStatus} · ${status.scanStatus}`);
  return status;
}

if (require.main === module) generate();
module.exports = { buildAdoptionStatus, generate };
