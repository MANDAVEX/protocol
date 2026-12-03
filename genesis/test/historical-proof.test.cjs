const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Interface, id, keccak256, toQuantity } = require('ethers');
const { observeHistoricalRelease } = require('../chain.cjs');

const contract = '0x1111111111111111111111111111111111111111';
const registry = '0x2222222222222222222222222222222222222222';
const principal = '0x3333333333333333333333333333333333333333';
const contributor = '0x4444444444444444444444444444444444444444';
const code = '0x6001';
const registryCode = '0x6002';
const blockHash = id('canonical genesis release');
const taskId = id('task');
const artifact = id('artifact');
const endpoints = ['https://genesis-first.invalid','https://genesis-second.invalid'];
const manifest = {status:'DEPLOYED_PENDING_EXACT_SOURCE',chainId:56,contractAddress:contract,registryAddress:registry,
  runtimeCodeHash:keccak256(code),registryCodeHash:keccak256(registryCode),deploymentBlock:90};
const passport = {domain:{chainId:56,verifyingContract:contract},message:{principal,taskId},finalized:{blockNumber:100,blockHash}};
const abi = new Interface(['function agentId() view returns(address)',
  'function releaseState(bytes32) view returns(address,address,bytes32,uint32,uint8,uint8)',
  'function balanceOf(address) view returns(uint256)']);

test('recomputes a historical release from both pinned observations and rejects inconsistent evidence', async (t) => {
  let changed = '';
  const seen = [];
  t.mock.method(globalThis,'fetch',async (endpoint, req) => {
    const {method, params} = JSON.parse(req.body);
    const tag = params?.at(-1);
    let result;
    switch (method) {
      case 'eth_chainId': result = '0x38'; break;
      case 'eth_getBlockByNumber':
        result = params[0] === 'finalized' ? {number:toQuantity(124)} :
          {number:toQuantity(100),hash:changed==='hash' && endpoint===endpoints[1] ? id('wrong block') : blockHash,timestamp:toQuantity(1700000000)};
        break;
      case 'eth_getCode':
        seen.push(tag);
        result = params[0]===contract ? code : registryCode;
        break;
      case 'eth_call':
        seen.push(tag);
        switch (params[0].data.slice(0,10)) {
          case abi.getFunction('agentId').selector: result=abi.encodeFunctionResult('agentId',[registry]); break;
          case abi.getFunction('balanceOf').selector:
            result=abi.encodeFunctionResult('balanceOf',[changed==='identity' && endpoint===endpoints[1] ? 0 : 1]); break;
          default: result=abi.encodeFunctionResult('releaseState',[principal,contributor,artifact,2,3,6]); break;
        }
        break;
      default: throw new Error('Unexpected method');
    }
    return new Response(JSON.stringify({id:1,result}));
  });
  const evidence = await observeHistoricalRelease(manifest,passport,endpoints);
  assert.equal(evidence.blockHash,blockHash);
  assert.equal(evidence.revision,2);
  assert.equal(evidence.artifact,artifact);
  assert.equal(evidence.blockTimestamp,1700000000);
  assert.ok(seen.length && seen.every((tag)=>tag===toQuantity(100)));
  changed='hash';
  await assert.rejects(observeHistoricalRelease(manifest,passport,endpoints), /canonical/);
  changed='identity';
  await assert.rejects(observeHistoricalRelease(manifest,passport,endpoints), /Agent ID/);
  await assert.rejects(observeHistoricalRelease(manifest,passport,[endpoints[0],endpoints[0]+'/two']), /distinct/);
});
