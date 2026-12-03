const {test}=require('node:test');
const assert=require('node:assert/strict');
const {verifyExplorerSource}=require('../scripts/check-bscscan.cjs');
const artifact=require('../build/authority.json');
const input=require('../build/standard-input.json');
const deployment=require('../evidence/finalized-deployment.json');
const valid={
  CompilerVersion:'v'+artifact.compiler,Proxy:'0',ContractName:'MandavexAuthorityV2',
  ContractFileName:'contracts/core/MandavexAuthorityV2.sol',
  SourceCode:'{'+JSON.stringify(input)+'}',
  ConstructorArguments:
    '00000000000000000000000060b9262456de011f7d15a54cdd8c48baaa8b022f' +
    '0000000000000000000000000000000000000000000000000000000000000038' +
    'c4006e6e6ffaaf6996116617392beabe4f5f0a0795841322f91c2ceac34d6ace',
  SimilarMatch:''
};
test('BscScan exact evidence requires frozen source, constructor and compiler',()=>{
  const check=(row)=>verifyExplorerSource(row,deployment,artifact,input);
  assert.equal(check(valid).match,'EXACT');
  assert.throws(()=>verifyExplorerSource(valid,{...deployment,initCodeHash:'0x'+'0'.repeat(64)},artifact,input));
  for (const change of [{SimilarMatch:deployment.contractAddress},{Proxy:'1'},{CompilerVersion:'v0.8.35+example'},
    {ConstructorArguments:'00'},{SourceCode:JSON.stringify({...input,settings:{...input.settings,viaIR:false}})},
    {SourceCode:JSON.stringify({...input,sources:{...input.sources,'contracts/core/MandavexAuthorityV2.sol':{content:'changed'}}})}]) {
    assert.throws(()=>check({...valid,...change}));
  }
});
