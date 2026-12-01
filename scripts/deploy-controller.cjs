const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  Contract, ContractFactory, JsonRpcProvider, ZeroAddress, formatUnits,
  getAddress, getCreateAddress, keccak256, parseUnits, toQuantity,
} = require('ethers');
const { contract, mock } = require('./compile-contract.cjs');
const { candidateBuild, expectedRuntime } = require('./guard-candidate.cjs');
const { resolveBscRpc } = require('./bsc-rpc.cjs');
const { matchesIndependentReview } = require('./verified-deployment.cjs');

const root = path.resolve(__dirname, '..');
const releasePath = path.join(root, 'releases/mandavex-guard-rc2/release.json');
const MAX_USD = 10n;
const USD_DECIMALS = 8;
const WEI_PER_BNB = 10n ** 18n;
const QUOTE_TTL_MS = 15 * 60 * 1000;
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function parseBnbCeiling(value) {
  if (!/^\d+(?:\.\d{1,18})?$/.test(String(value || ''))) {
    throw new Error('Supply a BNB-denominated maximum via --ceiling-bnb.');
  }
  const ceiling = parseUnits(String(value), 18);
  if (ceiling <= 0n) throw new Error('Spending ceiling must be greater than zero.');
  return ceiling;
}

function checkedBudget(ceilingBnb, bnbUsd) {
  const ceiling = parseBnbCeiling(ceilingBnb);
  if (!/^\d+(?:\.\d{1,8})?$/.test(String(bnbUsd || ''))) {
    throw new Error('Supply a current BNB/USD quote via --bnb-usd.');
  }
  const priceUsd = parseUnits(String(bnbUsd), USD_DECIMALS);
  if (priceUsd <= 0n) throw new Error('The BNB/USD quote must be greater than zero.');
  if (ceiling * priceUsd > MAX_USD * WEI_PER_BNB * 10n ** BigInt(USD_DECIMALS)) {
    throw new Error('The supplied BNB ceiling exceeds $10 at the supplied quote.');
  }
  return { ceiling, priceUsd };
}

const gasLimitWithHeadroom = (gasEstimate) => (gasEstimate * 120n + 99n) / 100n;
const usdEquivalent = (wei, priceUsd) => formatUnits(wei * priceUsd / WEI_PER_BNB, USD_DECIMALS);

function assertCandidate() {
  const build = candidateBuild();
  const release = JSON.parse(fs.readFileSync(releasePath, 'utf8'));
  for (const [key, value] of Object.entries({
    sourceSha256: build.sourceSha256,
    creationBytecodeSha256: build.creationBytecodeSha256,
    deploymentInitCodeSha256: build.deploymentInitCodeSha256,
    compiler: build.compiler,
    chainId: build.chainId,
    expectedRuntimeCodeHash: build.runtimeCodeHash,
    registryCodeHash: build.registryCodeHash,
  })) {
    if (release[key] !== value) throw new Error(`Release candidate mismatch: ${key}`);
  }
  if (release.constructorArguments?.length !== 1 ||
      getAddress(release.constructorArguments[0]) !== getAddress(build.registry)) {
    throw new Error('Release candidate constructor registry mismatch');
  }
  return {
    sourceHash: build.sourceSha256,
    bytecodeHash: build.creationBytecodeSha256,
    initCodeHash: build.deploymentInitCodeSha256,
    abiHash: build.abiSha256,
    runtimeCodeHash: build.runtimeCodeHash,
    compiler: build.compiler,
    constructor: build.registry,
    release,
  };
}

function assertCleanRelease(release) {
  if (release.sourceTreeCleanBeforePackaging !== true ||
      release.sourceCommit !== git('rev-parse', 'HEAD') ||
      git('status', '--porcelain') !== '') {
    throw new Error('Run npm run release:package from the exact clean RC2 release checkpoint.');
  }
}

async function checkedProvider(build) {
  const rpc = await resolveBscRpc();
  if (rpc.registryCodeHash.toLowerCase() !== build.registryCodeHash.toLowerCase()) {
    throw new Error('The BSC quorum observed a different registry code hash. Pause for review.');
  }
  const provider = new JsonRpcProvider(rpc.rpcUrl);
  try {
    const [chainId, block, registryCode] = await Promise.all([
      provider.send('eth_chainId', []),
      provider.getBlock(rpc.checkedAtBlock),
      provider.getCode(build.registry, rpc.checkedAtBlock),
    ]);
    if (BigInt(chainId) !== 56n || block?.hash?.toLowerCase() !== rpc.blockHash ||
        keccak256(registryCode).toLowerCase() !== build.registryCodeHash.toLowerCase()) {
      throw new Error('Selected RPC disagrees with the verified BSC registry or block.');
    }
    return { rpc, provider };
  } catch (error) {
    provider.destroy();
    throw error;
  }
}

async function readQuote(build, deployer) {
  const { rpc, provider } = await checkedProvider(build);
  try {
    const from = deployer ?? '0x0000000000000000000000000000000000000001';
    const [gasEstimate, feeData, block] = await Promise.all([
      provider.estimateGas({ from, data: build.initCode, value: 0n }),
      provider.getFeeData(),
      provider.getBlock('latest'),
    ]);
    if (!block || !feeData.gasPrice || gasEstimate <= 0n) {
      throw new Error('Current gas price or deployment estimate is unavailable.');
    }
    const gasLimit = gasLimitWithHeadroom(gasEstimate);
    const gasPrice = feeData.gasPrice;
    const maxFee = gasLimit * gasPrice;
    const evidence = {
      chainId: 56,
      registry: build.registry,
      registryCodeHash: rpc.registryCodeHash,
      registryCheckedAtBlock: rpc.checkedAtBlock,
      registryCheckedBlockHash: rpc.blockHash,
      agreeingEndpoints: rpc.agreeingEndpoints,
      estimatedAtBlock: block.number,
      gasEstimate: gasEstimate.toString(),
      gasLimit: gasLimit.toString(),
      gasPriceWei: gasPrice.toString(),
      estimatedFeeBnb: formatUnits(gasEstimate * gasPrice, 18),
      maxFeeBnb: formatUnits(maxFee, 18),
    };
    if (!deployer) return { evidence, maxFee };
    const [nonce, balance, code] = await Promise.all([
      provider.getTransactionCount(deployer, 'pending'),
      provider.getBalance(deployer, 'pending'),
      provider.getCode(deployer, 'latest'),
    ]);
    if (code !== '0x') throw new Error('Use an externally owned deployment wallet for this direct CREATE workflow.');
    if (balance < maxFee) throw new Error('The public deployment account balance does not cover the quoted maximum fee.');
    return { evidence, maxFee, gasLimit, gasPrice, nonce };
  } finally {
    provider.destroy();
  }
}

async function quote({ ceilingBnb, bnbUsd } = {}) {
  const budget = checkedBudget(ceilingBnb, bnbUsd);
  const build = candidateBuild();
  const { evidence, maxFee } = await readQuote(build);
  return {
    status: 'VERIFIED', scope: 'Read-only RPC and fee observation from a reference address',
    observedAtUtc: new Date().toISOString(),
    ...evidence, bnbUsdQuote: formatUnits(budget.priceUsd, USD_DECIMALS),
    maxFeeUsdAtQuote: usdEquivalent(maxFee, budget.priceUsd),
    maximumBnbBudget: formatUnits(budget.ceiling, 18),
    withinBudgetAtQuote: maxFee <= budget.ceiling,
    deploymentAddress: null,
  };
}

async function prepare({ ceilingBnb, bnbUsd, deployerAddress = process.env.DEPLOYER_ADDRESS } = {}) {
  // Validate the ceiling before touching Git or RPC.
  const budget = checkedBudget(ceilingBnb, bnbUsd);
  if (!deployerAddress) throw new Error('Set DEPLOYER_ADDRESS to the founder-designated public deployment address.');
  const deployer = getAddress(deployerAddress);
  if (deployer === ZeroAddress) throw new Error('The deployer may not be the zero address.');
  const { release, ...hashes } = assertCandidate();
  assertCleanRelease(release);
  const build = candidateBuild();
  const { evidence, maxFee, gasLimit, gasPrice, nonce } = await readQuote(build, deployer);
  if (maxFee > budget.ceiling) throw new Error(`Quoted maximum ${evidence.maxFeeBnb} BNB exceeds the supplied ceiling.`);
  const observedAt = Date.now();
  return {
    stage: 'UNSIGNED DEPLOYMENT PREVIEW',
    sourceCommit: release.sourceCommit,
    observedAtUtc: new Date(observedAt).toISOString(),
    expiresAtUtc: new Date(observedAt + QUOTE_TTL_MS).toISOString(),
    ...evidence, hashes, constructorArguments: [build.registry],
    deployer, nonce, expectedContractAddress: getCreateAddress({ from: deployer, nonce }),
    bnbUsdQuote: formatUnits(budget.priceUsd, USD_DECIMALS),
    maxFeeUsdAtQuote: usdEquivalent(maxFee, budget.priceUsd),
    maxCostWei: maxFee.toString(),
    maximumBnbBudget: formatUnits(budget.ceiling, 18),
    walletRequest: {
      from: deployer, chainId: '0x38', type: '0x0', nonce: toQuantity(nonce),
      data: build.initCode, value: '0x0', gas: toQuantity(gasLimit), gasPrice: toQuantity(gasPrice),
    },
    gates: 'Independent human review and founder approval in the wallet are required before signing or broadcasting.',
  };
}

async function deployLocal(url = 'http://127.0.0.1:8545') {
  assertCandidate();
  const endpoint = new URL(url);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) {
    throw new Error('Local deployment mode requires a loopback RPC.');
  }
  const provider = new JsonRpcProvider(url);
  try {
    if (BigInt(await provider.send('eth_chainId', [])) !== 31337n) {
      throw new Error('Local deployment mode requires chain ID 31337');
    }
    const signer = await provider.getSigner(0);
    const localRegistry = await new ContractFactory(mock.abi, mock.evm.bytecode.object, signer).deploy();
    await localRegistry.waitForDeployment();
    const registry = await localRegistry.getAddress();
    const guard = await new ContractFactory(contract.abi, contract.evm.bytecode.object, signer).deploy(registry);
    const receipt = await guard.deploymentTransaction().wait();
    const address = await guard.getAddress();
    const runtime = await provider.getCode(address);
    if (runtime.toLowerCase() !== expectedRuntime(registry, 31337).toLowerCase() ||
        getAddress(await guard.agentId()) !== getAddress(registry)) {
      throw new Error('Local runtime or constructor registry does not match the expected results');
    }
    return {
      status: 'VERIFIED · LOCAL ONLY', chainId: 31337, address, registry,
      transactionHash: receipt.hash, blockNumber: receipt.blockNumber,
      runtimeCodeHash: keccak256(runtime), runtimeBytes: (runtime.length - 2) / 2,
    };
  } finally {
    provider.destroy();
  }
}

function assertCreation(tx, receipt, build, preview) {
  if (!tx || !receipt || receipt.status !== 1 || !receipt.contractAddress ||
      tx.chainId !== 56n || tx.to !== null || tx.value !== 0n ||
      tx.data.toLowerCase() !== build.initCode.toLowerCase() ||
      getCreateAddress({ from: tx.from, nonce: tx.nonce }) !== getAddress(receipt.contractAddress)) {
    throw new Error('BSC receipt does not match the exact zero-value RC2 contract creation.');
  }
  if (!preview) return;
  const request = preview.walletRequest;
  if (!request || getAddress(tx.from) !== getAddress(request.from) ||
      tx.nonce !== Number(BigInt(request.nonce)) || tx.type !== 0 ||
      tx.gasLimit !== BigInt(request.gas) || tx.gasPrice !== BigInt(request.gasPrice) ||
      getAddress(receipt.contractAddress) !== getAddress(preview.expectedContractAddress) ||
      receipt.gasUsed * receipt.gasPrice > BigInt(preview.maxCostWei)) {
    throw new Error('Mined creation transaction differs from the approved preview.');
  }
}

async function verify(txHash, preview) {
  assertCandidate();
  if (!/^0x[0-9a-f]{64}$/i.test(txHash || '')) throw new Error('Supply a transaction hash.');
  const build = candidateBuild();
  const { rpc, provider } = await checkedProvider(build);
  try {
    const [tx, receipt] = await Promise.all([
      provider.getTransaction(txHash),
      provider.getTransactionReceipt(txHash),
    ]);
    assertCreation(tx, receipt, build, preview);
    if (receipt.blockNumber > rpc.checkedAtBlock) {
      throw new Error('Wait until the agreeing RPC endpoints have reached the deployment block, then verify again.');
    }
    const address = getAddress(receipt.contractAddress);
    const blockNumber = receipt.blockNumber;
    const guard = new Contract(address, contract.abi, provider);
    const [block, finalized, runtime, registryCode, registry, chainId] = await Promise.all([
      provider.getBlock(blockNumber),
      provider.getBlock('finalized'),
      provider.getCode(address, blockNumber),
      provider.getCode(build.registry, blockNumber),
      guard.agentId({ blockTag: blockNumber }),
      guard.deploymentChainId({ blockTag: blockNumber }),
    ]);
    if (!finalized || finalized.number < blockNumber) {
      throw new Error('The BSC deployment block has not been reported finalized. Verify again before activation.');
    }
    if (block?.hash !== receipt.blockHash || tx.blockHash !== receipt.blockHash ||
        runtime.toLowerCase() !== build.runtime.toLowerCase() ||
        keccak256(registryCode).toLowerCase() !== build.registryCodeHash.toLowerCase() ||
        getAddress(registry) !== getAddress(build.registry) || chainId !== 56n) {
      throw new Error('Receipt block, deployed runtime, constructor registry or immutable chain mismatch.');
    }
    return {
      status: 'VERIFIED', scope: 'BSC receipt, creation input and runtime at the receipt block',
      chainId: 56, transactionHash: receipt.hash, deployer: tx.from, address, blockNumber,
      blockHash: receipt.blockHash, finalizedAtHeight: finalized.number, gasUsed: receipt.gasUsed.toString(),
      feeBnb: formatUnits(receipt.gasUsed * receipt.gasPrice, 18),
      sourceSha256: build.sourceSha256, initCodeSha256: build.deploymentInitCodeSha256,
      runtimeCodeHash: keccak256(runtime), runtimeBytes: (runtime.length - 2) / 2,
      registry, registryCodeHash: keccak256(registryCode),
      previewMatched: Boolean(preview),
      bscScan: `https://bscscan.com/address/${address}#code`,
    };
  } finally {
    provider.destroy();
  }
}

function option(args, name) {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

function loadJson(file) {
  return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
}

async function main(argv = process.argv.slice(2)) {
  const [mode, ...args] = argv;
  const opts = { ceilingBnb: option(args, '--ceiling-bnb'), bnbUsd: option(args, '--bnb-usd') };
  let result;
  if (mode === 'quote') result = await quote(opts);
  else if (mode === 'prepare') result = await prepare(opts);
  else if (mode === 'wallet') {
    const reviewFile = option(args, '--review-file');
    const { release } = assertCandidate();
    if (!reviewFile || !matchesIndependentReview(loadJson(reviewFile), release.sourceCommit)) {
      throw new Error('Wallet preparation requires the founder’s record of the independent review of this exact checkpoint.');
    }
    const intent = await prepare(opts);
    return require('./deployment-wallet.cjs').serve(intent);
  } else if (mode === 'local-deploy') result = await deployLocal(args[0]);
  else if (mode === 'verify') {
    const preview = option(args, '--preview');
    result = await verify(args[0], preview ? loadJson(preview) : undefined);
  } else {
    throw new Error('Usage: deploy-controller.cjs quote|prepare|wallet --ceiling-bnb BNB --bnb-usd USD [--review-file PATH] | local-deploy [URL] | verify TX_HASH [--preview PATH]');
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (require.main === module) main().catch((error) => {
  process.stderr.write(`${error.shortMessage || error.message}\n`);
  process.exitCode = 1;
});
module.exports = {
  assertCandidate, assertCreation, expectedRuntime, parseBnbCeiling, checkedBudget,
  gasLimitWithHeadroom, prepare, quote, deployLocal, verify, main,
};
