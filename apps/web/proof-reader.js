import { FetchRequest, JsonRpcProvider, keccak256 } from 'ethers';
import sdk from '../../packages/sdk/index.cjs';

const HASH = /^0x[0-9a-f]{64}$/i;
const PUBLIC_BSC_RPCS = [
  'https://bsc-rpc.publicnode.com',
  'https://bsc-dataseed-public.bnbchain.org',
];
const sameHash = (left, right) => typeof left === 'string' && typeof right === 'string' && left.toLowerCase() === right.toLowerCase();

function proofUrl(hash) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('proof', hash);
  url.hash = 'proofs';
  return url.href;
}

async function readTaskProof(provider, hash, deployments) {
  const [network, tx, receipt] = await Promise.all([
    provider.getNetwork(),
    provider.getTransaction(hash),
    provider.getTransactionReceipt(hash),
  ]);
  const deployment = deployments.find((entry) => entry.version === 'guard-rc2' && entry.chainId === 56 && sameHash(entry.guardAddress, tx?.to));
  if (network.chainId !== 56n || !tx || !receipt || !deployment || tx.chainId !== 56n || tx.value !== 0n ||
      !sameHash(tx.hash, hash) || !sameHash(receipt.hash, hash) || !sameHash(receipt.to, deployment.guardAddress) ||
      tx.blockNumber !== receipt.blockNumber || !sameHash(tx.blockHash, receipt.blockHash) ||
      receipt.blockNumber < deployment.deploymentBlock) {
    throw new Error('No matching transaction and receipt for a reviewed BSC Guard.');
  }

  const [block, finalized, deploymentBlock, code] = await Promise.all([
    provider.getBlock(receipt.blockNumber),
    provider.getBlock('finalized'),
    provider.getBlock(deployment.deploymentBlock),
    provider.getCode(deployment.guardAddress),
  ]);
  if (!block || !finalized?.hash || !deploymentBlock || finalized.number < receipt.blockNumber ||
      !sameHash(block.hash, receipt.blockHash) || !sameHash(deploymentBlock.hash, deployment.deploymentBlockHash) ||
      !sameHash(keccak256(code), deployment.runtimeCodeHash)) {
    throw new Error('Finality, deployment block or Guard runtime could not be verified.');
  }

  const evidence = sdk.discoverTaskReceipt(receipt, deployment.guardAddress);
  if (!evidence.verified || !sameHash(tx.from, evidence.executor) || !sameHash(receipt.from, evidence.executor)) {
    throw new Error('No matching task transition for the direct executor.');
  }
  return {
    transactionHash: hash.toLowerCase(),
    chainId: 56,
    blockNumber: receipt.blockNumber,
    blockHash: receipt.blockHash.toLowerCase(),
    guard: deployment.guardAddress.toLowerCase(),
    version: deployment.version,
    sourceCommit: deployment.sourceCommit,
    task: evidence.task,
  };
}

async function verifyPublicTaskProof(hash, deployments, providers) {
  if (!HASH.test(hash)) throw new Error('Enter a 66-character BSC transaction hash.');
  if (!Array.isArray(deployments) || !deployments.length) throw new Error('No reviewed Guard deployment is available for receipt verification.');
  const results = await Promise.allSettled(providers.map((provider) => readTaskProof(provider, hash, deployments)));
  const proofs = results.filter((result) => result.status === 'fulfilled').map(({ value }) => value);
  if (proofs.length < 2 || !proofs.every((proof) => JSON.stringify(proof) === JSON.stringify(proofs[0]))) {
    throw new Error('Two public BSC nodes could not agree on a finalized task receipt for a reviewed Guard.');
  }
  return proofs[0];
}

function publicProviders() {
  return PUBLIC_BSC_RPCS.map((url) => {
    const request = new FetchRequest(url);
    request.timeout = 10000;
    return new JsonRpcProvider(request, undefined, { batchMaxCount: 1 });
  });
}

function fillEvidenceFields(container, fields) {
  container.replaceChildren();
  for (const [key, value] of fields) {
    const row = document.createElement('div');
    const label = document.createElement('dt');
    const text = document.createElement('dd');
    label.textContent = key;
    text.textContent = String(value);
    row.append(label, text);
    container.append(row);
  }
}

function mountProofExplorer(config) {
  const form = document.querySelector('#proof-form');
  const input = document.querySelector('#proof-transaction');
  const status = document.querySelector('#proof-status');
  const button = document.querySelector('#proof-verify');
  const result = document.querySelector('#proof-result');
  const share = document.querySelector('#proof-share');
  const explorer = document.querySelector('#proof-explorer-link');
  const deployments = config?.proofDeployments;
  const deepLink = new URLSearchParams(location.search).get('proof');
  if (deepLink) input.value = deepLink.slice(0, 66);
  if (!Array.isArray(deployments) || !deployments.length) {
    status.textContent = 'Proof verification opens after a reviewed Guard deployment is recorded.';
    return;
  }
  status.textContent = 'Paste a transaction hash to check a reviewed Guard on BNB Smart Chain.';
  button.disabled = false;

  async function verify(hash) {
    if (button.disabled) return;
    result.hidden = true;
    if (!HASH.test(hash)) {
      status.textContent = 'Enter a valid BSC transaction hash.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Checking the transaction, finalized block, and Guard runtime…';
    const providers = publicProviders();
    try {
      const proof = await verifyPublicTaskProof(hash, deployments, providers);
      const labels = { None: 'Artifact submitted', OwnerAcceptance: 'Owner accepted', IndependentReview: 'Independently reviewed' };
      const { task } = proof;
      fillEvidenceFields(document.querySelector('#proof-fields'), [
        ['Task status', labels[task.reviewMode]],
        ['Task ID', task.taskId],
        ['Artifact hash', task.artifactHash],
        ['Owner', task.owner],
        ['Contributor', task.contributor],
        ...(task.reviewMode === 'IndependentReview' ? [['Reviewer address', task.reviewer]] : []),
        ['Mandate ID', task.mandateId],
        ['Guard', proof.guard],
        ['Guard version', proof.version],
        ['Source commit', proof.sourceCommit],
        ['BNB Smart Chain block', proof.blockNumber],
      ]);
      share.href = proofUrl(proof.transactionHash);
      explorer.href = 'https://bscscan.com/tx/' + proof.transactionHash;
      share.hidden = false;
      explorer.hidden = false;
      result.hidden = false;
      status.textContent = 'Finalized task receipt verified by two BSC nodes.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      for (const provider of providers) provider.destroy();
      button.disabled = false;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    verify(input.value.trim());
  });
  if (deepLink) verify(deepLink);
}

export { fillEvidenceFields, mountProofExplorer, proofUrl, verifyPublicTaskProof };
