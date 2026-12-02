const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { execFileSync } = require('node:child_process');
const {
  Contract, ContractFactory, FetchRequest, JsonRpcProvider, ZeroAddress, formatUnits,
  getAddress, getCreateAddress, keccak256, parseUnits, toQuantity,
} = require('ethers');
const { contract, mock } = require('./compile-contract.cjs');
const { candidateBuild, expectedRuntime, sha256 } = require('./guard-candidate.cjs');
const { INDEPENDENT_BSC_ENDPOINTS, ARCHIVE_BSC_ENDPOINT, resolveBscRpc } = require('./bsc-rpc.cjs');
const { matchesIndependentReview, matchesLimitedRelease, matchesReleaseAuthorization } = require('./verified-deployment.cjs');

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

async function prepare({ ceilingBnb, bnbUsd, deployerAddress = process.env.DEPLOYER_ADDRESS, authorization } = {}) {
  // Validate the ceiling before touching Git or RPC.
  const budget = checkedBudget(ceilingBnb, bnbUsd);
  if (!deployerAddress) throw new Error('Set DEPLOYER_ADDRESS to the founder-designated public deployment address.');
  const deployer = getAddress(deployerAddress);
  if (deployer === ZeroAddress) throw new Error('The deployer may not be the zero address.');
  const { release, ...hashes } = assertCandidate();
  assertCleanRelease(release);
  const build = candidateBuild();
  const sourceCommit = authorization?.sourceCommit ?? release.sourceCommit;
  const limitedRelease = matchesLimitedRelease(authorization, sourceCommit);
  if (limitedRelease) {
    const frozenSource = execFileSync('git', ['show', `${sourceCommit}:contracts/src/MandavexGuard.sol`], { cwd: root });
    if (sha256(frozenSource) !== build.sourceSha256) throw new Error('The frozen Git source differs from the pinned RC2 build.');
  } else if (authorization && !matchesIndependentReview(authorization, release.sourceCommit)) {
    throw new Error('The authorization does not cover this release checkpoint.');
  }
  const { evidence, maxFee, gasLimit, gasPrice, nonce } = await readQuote(build, deployer);
  if (maxFee > budget.ceiling) throw new Error(`Quoted maximum ${evidence.maxFeeBnb} BNB exceeds the supplied ceiling.`);
  const observedAt = Date.now();
  return {
    stage: 'UNSIGNED DEPLOYMENT PREVIEW',
    sourceCommit,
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
    gates: 'Founder confirmation of this exact request is required in the wallet.',
    ...(limitedRelease && { assurance: 'Founder-authorized public-artifact release. Independent human review pending.' }),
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

const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const isHash = (value) => typeof value === 'string' && /^0x(?!0{64}$)[0-9a-f]{64}$/i.test(value);

function assertApprovedPreview(preview, review, build) {
  if (!preview || !matchesReleaseAuthorization(review, preview.sourceCommit)) {
    throw new Error('Activation verification requires the saved wallet preview and release authorization for its source checkpoint.');
  }
  if (preview.stage !== 'UNSIGNED DEPLOYMENT PREVIEW' || preview.chainId !== build.chainId ||
      !sameHex(preview.registry, build.registry) || !sameHex(preview.registryCodeHash, build.registryCodeHash) ||
      !isDeepStrictEqual(preview.constructorArguments, [build.registry]) ||
      preview.hashes?.sourceHash !== build.sourceSha256 || preview.hashes.bytecodeHash !== build.creationBytecodeSha256 ||
      preview.hashes.initCodeHash !== build.deploymentInitCodeSha256 || preview.hashes.runtimeCodeHash !== build.runtimeCodeHash ||
      preview.hashes.compiler !== build.compiler || !Number.isSafeInteger(preview.nonce) || preview.nonce < 0) {
    throw new Error('Saved wallet preview does not match the pinned RC2 build, constructor or network.');
  }
  const from = getAddress(preview.deployer);
  const gasLimit = BigInt(preview.gasLimit);
  const gasPrice = BigInt(preview.gasPriceWei);
  const fee = gasLimit * gasPrice;
  const { ceiling, priceUsd } = checkedBudget(preview.maximumBnbBudget, preview.bnbUsdQuote);
  const expectedRequest = {
    from, chainId: toQuantity(build.chainId), type: '0x0', nonce: toQuantity(preview.nonce),
    data: build.initCode, value: '0x0', gas: toQuantity(gasLimit), gasPrice: toQuantity(gasPrice),
  };
  if (from === ZeroAddress || !isDeepStrictEqual(preview.walletRequest, expectedRequest) ||
      !sameHex(preview.expectedContractAddress, getCreateAddress({ from, nonce: preview.nonce })) ||
      gasLimit <= 0n || gasPrice <= 0n || fee > ceiling || String(fee) !== preview.maxCostWei ||
      formatUnits(fee, 18) !== preview.maxFeeBnb || usdEquivalent(fee, priceUsd) !== preview.maxFeeUsdAtQuote) {
    throw new Error('Saved wallet request or maximum fee differs from the reviewed zero-value creation preview.');
  }
  return sha256(Buffer.from(JSON.stringify(expectedRequest)));
}

async function observeCreation(provider, txHash, build, preview) {
  const [network, tx, receipt] = await Promise.all([
    provider.getNetwork(), provider.getTransaction(txHash), provider.getTransactionReceipt(txHash),
  ]);
  assertCreation(tx, receipt, build, preview);
  if (network.chainId !== BigInt(build.chainId) || !sameHex(tx.hash, txHash) || !sameHex(receipt.hash, txHash) ||
      !Number.isSafeInteger(receipt.blockNumber) || receipt.blockNumber < 1 || tx.blockNumber !== receipt.blockNumber ||
      !isHash(receipt.blockHash) || !sameHex(tx.blockHash, receipt.blockHash) ||
      !sameHex(tx.from, receipt.from) || receipt.to !== null || receipt.gasUsed <= 0n ||
      receipt.gasUsed > tx.gasLimit || receipt.gasPrice !== tx.gasPrice) {
    throw new Error('Transaction and receipt disagree on the deployment account, fee, chain or block.');
  }

  const address = getAddress(receipt.contractAddress);
  const blockNumber = receipt.blockNumber;
  const guard = new Contract(address, contract.abi, provider);
  const [block, finalized, runtime, registryCode, registry, chainId] = await Promise.all([
    provider.getBlock(blockNumber), provider.getBlock('finalized'),
    provider.getCode(address, blockNumber), provider.getCode(build.registry, blockNumber),
    guard.agentId({ blockTag: blockNumber }), guard.deploymentChainId({ blockTag: blockNumber }),
  ]);
  if (!Number.isSafeInteger(finalized?.number) || !isHash(finalized.hash) || finalized.number < blockNumber) {
    throw new Error('This RPC has not reported the deployment block finalized.');
  }
  if (block?.number !== blockNumber || !sameHex(block.hash, receipt.blockHash) ||
      (finalized.number === blockNumber && !sameHex(finalized.hash, receipt.blockHash)) ||
      !sameHex(runtime, build.runtime) || !sameHex(keccak256(registryCode), build.registryCodeHash) ||
      !sameHex(registry, build.registry) || chainId !== BigInt(build.chainId)) {
    throw new Error('Canonical receipt block, runtime, immutable chain or registry mismatch.');
  }
  return {
    finalizedAtHeight: finalized.number,
    finalizedBlockHash: finalized.hash.toLowerCase(),
    facts: {
      transactionHash: txHash.toLowerCase(), deployer: getAddress(tx.from), address, blockNumber,
      blockHash: receipt.blockHash.toLowerCase(), gasUsed: receipt.gasUsed.toString(),
      feeBnb: formatUnits(receipt.gasUsed * receipt.gasPrice, 18),
      runtimeCodeHash: keccak256(runtime), runtimeBytes: (runtime.length - 2) / 2,
      registry: build.registry, registryCodeHash: keccak256(registryCode),
    },
  };
}

function verificationProvider(url) {
  const request = new FetchRequest(url);
  request.timeout = 10000;
  return new JsonRpcProvider(request, undefined, { batchMaxCount: 1 });
}

async function corroborateCreation(txHash, build, preview, createProvider) {
  const observe = async (endpoint) => {
    const provider = createProvider(endpoint);
    try { return { endpoint, ...await observeCreation(provider, txHash, build, preview) }; }
    finally { provider.destroy(); }
  };
  const observations = await Promise.allSettled(INDEPENDENT_BSC_ENDPOINTS.map(observe));
  const pruned = observations
    .map((result, index) => ({ result, index }))
    .filter(({ result }) => result.status === 'rejected' &&
      /historical state(?: .+)? is not available|missing trie node/i.test(result.reason?.message));
  if (pruned.length === 1 && observations.some((result) => result.status === 'fulfilled')) {
    const [archive] = await Promise.allSettled([observe(ARCHIVE_BSC_ENDPOINT)]);
    observations[pruned[0].index] = archive;
  }
  const failed = observations.find((result) => result.status === 'rejected');
  if (failed) throw new Error(`Two independent BSC RPC operators must verify the finalized creation. ${failed.reason.message}`);
  const [first, second] = observations.map(({ value }) => value);
  if (!isDeepStrictEqual(first.facts, second.facts) ||
      (first.finalizedAtHeight === second.finalizedAtHeight && first.finalizedBlockHash !== second.finalizedBlockHash)) {
    throw new Error('The BSC RPC operators disagree on the finalized deployment receipt or block.');
  }
  return {
    ...first.facts,
    rpcObservations: [first, second].map(({ endpoint, finalizedAtHeight, finalizedBlockHash }) => ({ endpoint, finalizedAtHeight, finalizedBlockHash })),
  };
}

async function verify(txHash, preview, review) {
  if (!isHash(txHash)) throw new Error('Supply a transaction hash.');
  const build = candidateBuild();
  const previewRequestSha256 = assertApprovedPreview(preview, review, build);
  const facts = await corroborateCreation(txHash, build, preview, verificationProvider);
  return {
    status: 'VERIFIED', scope: 'Saved wallet request and finalized BSC deployment independently corroborated',
    chainId: build.chainId, ...facts,
    sourceCommit: preview.sourceCommit, sourceSha256: build.sourceSha256, initCodeSha256: build.deploymentInitCodeSha256,
    previewMatched: true, previewRequestSha256,
    bscScan: `https://bscscan.com/address/${facts.address}#code`,
  };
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
    const authorizationFile = option(args, '--authorization-file') ?? option(args, '--review-file');
    if (!authorizationFile) throw new Error('Wallet preparation requires a release authorization or independent review file.');
    const authorization = loadJson(authorizationFile);
    if (!matchesReleaseAuthorization(authorization, authorization?.sourceCommit)) {
      throw new Error('Wallet preparation requires a valid release authorization or independent review.');
    }
    const intent = await prepare({ ...opts, authorization });
    return require('./deployment-wallet.cjs').serve(intent);
  } else if (mode === 'local-deploy') result = await deployLocal(args[0]);
  else if (mode === 'verify') {
    const preview = option(args, '--preview');
    const review = option(args, '--authorization-file') ?? option(args, '--review-file');
    if (!preview || !review) throw new Error('Supply --preview and --authorization-file or --review-file for activation verification.');
    result = await verify(args[0], loadJson(preview), loadJson(review));
  } else {
    throw new Error('Usage: deploy-controller.cjs quote|prepare|wallet --ceiling-bnb BNB --bnb-usd USD [--authorization-file PATH] | local-deploy [URL] | verify TX_HASH --preview PATH --authorization-file PATH');
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (require.main === module) main().catch((error) => {
  process.stderr.write(`${error.shortMessage || error.message}\n`);
  process.exitCode = 1;
});
module.exports = {
  assertCandidate, assertCreation, assertApprovedPreview, corroborateCreation, expectedRuntime, parseBnbCeiling, checkedBudget,
  gasLimitWithHeadroom, prepare, quote, deployLocal, verify, main,
};
