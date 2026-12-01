const { ContractFactory, JsonRpcProvider, formatUnits } = require('ethers');
const { AGENT_ID_BSC } = require('../packages/sdk/index.cjs');
const { resolveBscRpc } = require('./bsc-rpc.cjs');
const { contract } = require('./compile-contract.cjs');

let provider;

async function main() {
  const rpcVerification = await resolveBscRpc();
  provider = new JsonRpcProvider(rpcVerification.rpcUrl, 56, { staticNetwork: true });
  const { rpcUrl: _rpcUrl, ...rpcEvidence } = rpcVerification;
  const network = await provider.getNetwork();
  if (network.chainId !== 56n) throw new Error(`Expected BSC chainId 56, received ${network.chainId}`);
  const registryCode = await provider.getCode(AGENT_ID_BSC, rpcVerification.checkedAtBlock);
  if (require('ethers').keccak256(registryCode).toLowerCase() !== rpcVerification.registryCodeHash) throw new Error('Selected RPC registry bytecode differs from the verified endpoint quorum');
  const factory = new ContractFactory(contract.abi, contract.evm.bytecode.object, provider);
  const deployment = await factory.getDeployTransaction(AGENT_ID_BSC);
  const gasEstimate = await provider.estimateGas({ ...deployment, from: '0x0000000000000000000000000000000000000001' });
  const feeData = await provider.getFeeData();
  const gasPrice = feeData.gasPrice ?? feeData.maxFeePerGas;
  if (gasPrice === null) throw new Error('RPC did not return a current gas price');
  const estimatedFeeWei = gasEstimate * gasPrice;
  const block = await provider.getBlock('latest');
  console.log(JSON.stringify({
    status: 'ESTIMATE_ONLY',
    network: 'BNB Smart Chain mainnet',
    chainId: Number(network.chainId),
    rpcVerification: rpcEvidence,
    blockNumber: block.number,
    registry: AGENT_ID_BSC,
    compiler: 'solc 0.8.39',
    optimizerRuns: 200,
    evmVersion: 'paris',
    gasEstimate: gasEstimate.toString(),
    gasPriceWei: gasPrice.toString(),
    gasPriceGwei: formatUnits(gasPrice, 'gwei'),
    estimatedFeeWei: estimatedFeeWei.toString(),
    estimatedFeeBNB: formatUnits(estimatedFeeWei, 18),
    note: 'RPC estimate only. Fee may change before inclusion; no transaction was sent.'
  }, null, 2));
}

main().finally(() => provider?.destroy()).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
