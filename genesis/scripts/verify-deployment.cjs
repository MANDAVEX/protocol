const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { Interface, getAddress, keccak256 } = require('ethers');
const { BSC_RPC, agreement, rpc, validHash, equal } = require('../chain.cjs');

const root = resolve(__dirname, '..');
const file = (name) => resolve(root, name);
const load = (name) => JSON.parse(readFileSync(file(name), 'utf8').replace(/^\uFEFF/, ''));
const abi = new Interface(['function agentId() view returns (address)', 'function deploymentChainId() view returns(uint256)',
  'function registryCodeHash() view returns(bytes32)']);

async function main([transactionHash, previewPath = 'var/unsigned-deployment.json', explorerPath]) {
  if (!validHash(transactionHash)) throw new Error('Provide the transaction hash returned by the founder wallet');
  const preview = load(previewPath);
  const original = load('deployments/manifest.json');
  const build = load('build/authority.json');
  const address = getAddress(preview.expectedAddress);
  const { initCodeHash, runtimeCodeHash, constructor, fullyQualifiedName } = preview.verification;
  if (preview.transaction.data !== build.creation + constructor.slice(2) || keccak256(preview.transaction.data) !== initCodeHash ||
      fullyQualifiedName !== build.fullyQualifiedName || preview.transaction.chainId !== '0x38' || preview.transaction.value !== '0x0') {
    throw new Error('The unsigned preview belongs to a different release');
  }
  const results = await Promise.all(BSC_RPC.map(async (endpoint) => {
    const [chainId, tx, receipt, finalized] = await Promise.all([
      rpc(endpoint, 'eth_chainId'), rpc(endpoint, 'eth_getTransactionByHash', [transactionHash]),
      rpc(endpoint, 'eth_getTransactionReceipt', [transactionHash]), rpc(endpoint, 'eth_getBlockByNumber', ['finalized', false]),
    ]);
    if (Number(chainId) !== 56 || !tx || !receipt || !finalized || !equal(tx.hash, transactionHash) ||
        tx.to !== null || tx.input !== preview.transaction.data || !equal(tx.from, preview.transaction.from) ||
        BigInt(tx.nonce) !== BigInt(preview.transaction.nonce) || BigInt(tx.value) !== 0n ||
        BigInt(tx.gas) > BigInt(preview.transaction.gas) || receipt.status !== '0x1' ||
        !equal(receipt.contractAddress, address) || !equal(tx.blockHash, receipt.blockHash) ||
        Number(finalized.number) < Number(receipt.blockNumber)) throw new Error('Deployment does not match the finalized wallet request');
    const maxFee = BigInt(preview.transaction.gas) * BigInt(preview.transaction.gasPrice);
    const actualFee = BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice);
    if (actualFee > maxFee) throw new Error('Deployment fee exceeded the approved preview');
    const tag = receipt.blockNumber;
    const stateTag = finalized.number;
    const query = (method) => rpc(endpoint, 'eth_call', [{ to:address, data:abi.encodeFunctionData(method) }, stateTag])
      .then((result) => abi.decodeFunctionResult(method, result)[0]);
    const [runtime, registry, configuredChain, registryPin, block] = await Promise.all([
      rpc(endpoint, 'eth_getCode', [address, stateTag]), query('agentId'), query('deploymentChainId'), query('registryCodeHash'),
      rpc(endpoint, 'eth_getBlockByNumber', [tag, false]),
    ]);
    if (keccak256(runtime) !== runtimeCodeHash || !equal(registry, original.registryAddress) || configuredChain !== 56n ||
        registryPin !== original.registryCodeHash || !equal(block.hash, receipt.blockHash)) throw new Error('Deployed runtime, block or immutable configuration mismatch');
    return { deploymentBlock: Number(tag), deploymentBlockHash: block.hash, actualFeeWei: actualFee.toString() };
  }));
  const evidence = agreement(results, 'finalized deployment and cost');
  mkdirSync(file('var'), { recursive:true });
  const base = { ...original, ...evidence, status:'DEPLOYED_PENDING_EXACT_SOURCE', contractAddress:address, runtimeCodeHash, creationHash:build.creationHash,
    deploymentTransaction:transactionHash, initCodeHash, explorerMatch:null, deploymentRpcProviders:BSC_RPC };
  writeFileSync(file('var/finalized-deployment.json'), JSON.stringify(base,null,2) + '\n');
  if (explorerPath) {
    const exact = load(explorerPath);
    const expectedUrl = 'https://bscscan.com/address/' + address + '#code';
    if (exact.match !== 'EXACT' || !equal(exact.address,address) || !equal(exact.url,expectedUrl) ||
        exact.compiler !== build.compiler || exact.fullyQualifiedName !== fullyQualifiedName ||
        exact.initCodeHash !== initCodeHash || exact.runtimeCodeHash !== runtimeCodeHash) throw new Error('Require independently observed exact BscScan source match');
    const verified = { ...base, status:'VERIFIED', explorerMatch:'EXACT', explorerUrl:expectedUrl, explorerEvidence:exact };
    writeFileSync(file('var/verified-production-manifest.json'), JSON.stringify(verified,null,2) + '\n');
    console.log(JSON.stringify(verified,null,2));
  } else console.log(JSON.stringify(base,null,2));
}
main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });