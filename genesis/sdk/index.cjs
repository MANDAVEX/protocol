const { Interface, TypedDataEncoder, getAddress, keccak256, Signature, verifyTypedData } = require('ethers');
const { BSC_RPC, agreement, equal, rpc, validHash } = require('../chain.cjs');

const authorizationTypes = { Authorization: [
  ['principal', 'address'], ['executor', 'address'], ['taskId', 'bytes32'], ['scope', 'bytes32'],
  ['artifact', 'bytes32'], ['policyId', 'bytes32'], ['nonce', 'uint256'], ['epoch', 'uint64'],
  ['validAfter', 'uint64'], ['validUntil', 'uint64'], ['revision', 'uint32'], ['maxUses', 'uint16'],
  ['policyVersion', 'uint8'], ['profile', 'uint8'], ['operation', 'uint8'], ['suite', 'uint8'],
].map(([name, type]) => ({ name, type })) };
const proofEvents = new Interface([
  'event TaskCreated(bytes32 indexed taskId,address indexed owner,bytes32 specification,bytes32 policyId,uint8 profile,uint64 deadline)',
  'event ContributorAssigned(bytes32 indexed taskId,address indexed contributor)',
  'event TaskTransition(bytes32 indexed taskId,uint8 indexed state,uint32 revision,bytes32 artifact,address indexed actor,address executor,bytes32 authorizationDigest)',
  'event TaskReview(bytes32 indexed taskId,address indexed reviewer,uint32 revision,bytes32 artifact,uint8 decision,uint8 approvals)',
  'event ReleaseTicketIssued(bytes32 indexed taskId,bytes32 indexed requestId,address indexed executor,uint32 revision,bytes32 artifact,bytes32 authorizationDigest)',
]);

function authorization({ chainId, verifyingContract, message }) {
  if (!Number.isSafeInteger(chainId) || chainId < 1 || !verifyingContract ||
      !message || Object.keys(message).length !== authorizationTypes.Authorization.length ||
      authorizationTypes.Authorization.some(({ name }) => !Object.hasOwn(message, name))) throw new Error('Unexpected authorization fields or domain');
  const domain = { name: 'MANDAVEX Authority', version: '2', chainId, verifyingContract: getAddress(verifyingContract) };
  const typedData = TypedDataEncoder.getPayload(domain, authorizationTypes, message);
  return { digest: TypedDataEncoder.hash(domain, authorizationTypes, message), typedData,
    agenticWalletSignRequest: { method: 'eth_signTypedData_v4', params: [getAddress(message.principal), JSON.stringify(typedData)] } };
}
function encodeCall(abi, method, args) {
  const supported = new Set(['createTask','assignContributor','activateTask','submitArtifact','reviewArtifact','cancelTask','expireTask','execute','revokeAuthorization','invalidateAuthorizations']);
  if (!supported.has(method)) throw new Error('Unsupported Authority V2 operation');
  return new Interface(abi).encodeFunctionData(method, args);
}

async function verifyReceipt(transactionHash, configuration, endpoints = BSC_RPC) {
  const { chainId, contractAddress, runtimeCodeHash, protocolVersion, deploymentBlock } = configuration;
  if (Number(protocolVersion) !== 2 || !validHash(transactionHash) || !validHash(runtimeCodeHash) ||
      !Number.isSafeInteger(deploymentBlock) || deploymentBlock < 1 || new Set(endpoints).size < 2) throw new Error('Invalid proof or deployment pins');
  const guard = getAddress(contractAddress);
  const observations = await Promise.all(endpoints.map(async (endpoint) => {
    const [network, receipt, finalized] = await Promise.all([rpc(endpoint, 'eth_chainId'),
      rpc(endpoint, 'eth_getTransactionReceipt', [transactionHash]), rpc(endpoint, 'eth_getBlockByNumber', ['finalized', false])]);
    if (Number(network) !== chainId || receipt?.status !== '0x1' || !equal(receipt.transactionHash, transactionHash) ||
        !finalized || Number(receipt.blockNumber) < deploymentBlock || Number(finalized.number) < Number(receipt.blockNumber)) {
      throw new Error('Transaction is unavailable, failed, or not finalized on the pinned chain');
    }
    const [block, code] = await Promise.all([
      rpc(endpoint, 'eth_getBlockByNumber', [receipt.blockNumber, false]), rpc(endpoint, 'eth_getCode', [guard, receipt.blockNumber]),
    ]);
    if (!equal(block?.hash, receipt.blockHash) || keccak256(code) !== runtimeCodeHash) throw new Error('Historical block or runtime pin failed');
    const events = [];
    for (const log of receipt.logs) {
      if (!equal(log.address, guard) || !equal(log.blockHash, block.hash) || !equal(log.transactionHash, transactionHash) || log.removed) continue;
      const parsed = proofEvents.parseLog(log);
      if (!parsed) continue;
      const fields = parsed.fragment.inputs.map((field, index) => [field.name,
        typeof parsed.args[index] === 'bigint' ? parsed.args[index].toString() : parsed.args[index]]);
      events.push({ event: parsed.name, logIndex: Number(log.logIndex), ...Object.fromEntries(fields) });
    }
    if (!events.length) throw new Error('No Authority V2 task or release-ticket event in receipt');
    return { chainId, contractAddress: guard, protocolVersion: 2, transactionHash,
      blockNumber: Number(receipt.blockNumber), blockHash: block.hash, timestamp: Number(block.timestamp),
      evidence: 'CLASSICAL_ONCHAIN_AUTHORITY', events };
  }));
  return agreement(observations, 'the historical receipt');
}
function finalizeBinanceSignature(request, response) {
  const typed = request?.typedData;
  const data = response?.data;
  if (!typed || response?.success !== true || data?.status !== 'COMPLETED' ||
      typeof data.signature !== 'string' || typeof data.signatureRecovery !== 'string') throw new Error('A completed Binance wallet response is required');
  const rAndS = data.signature.replace(/^0x/i, '');
  const recovery = data.signatureRecovery.replace(/^0x/i, '');
  if (!/^[0-9a-f]{128}$/i.test(rAndS) || !/^(00|01)$/.test(recovery)) throw new Error('Unexpected Binance signature format');
  const signature = Signature.from('0x' + rAndS + recovery).serialized;
  const { EIP712Domain, ...types } = typed.types;
  const expected = typed.message.principal;
  if (verifyTypedData(typed.domain, types, typed.message, signature) !== getAddress(expected)) {
    throw new Error('Binance wallet signer does not match the requested principal');
  }
  return { message: typed.message, signature };
}

module.exports = { authorization, authorizationTypes, encodeCall, verifyReceipt, finalizeBinanceSignature };