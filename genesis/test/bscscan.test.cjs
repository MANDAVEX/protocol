const {test}=require('node:test');
const assert=require('node:assert/strict');
const {verifyExplorerSource}=require('../scripts/check-bscscan.cjs');
const artifact=require('../build/authority.json');
const input=require('../build/standard-input.json');
const deployment=require('../evidence/finalized-deployment.json');
const preview=require('../evidence/unsigned-deployment-snapshot.json');
const valid={
  CompilerVersion:'v'+artifact.compiler,Proxy:'0',ContractName:'MandavexAuthorityV2',
  ContractFileName:'contracts/core/MandavexAuthorityV2.sol',
  SourceCode:'{'+JSON.stringify(input)+'}',
  ConstructorArguments:preview.verification.constructor.slice(2),SimilarMatch:''
};
test('BscScan exact evidence requires frozen source, constructor and compiler',()=>{
  const check=(row)=>verifyExplorerSource(row,{...deployment,verification:preview.verification},artifact,input);
  assert.equal(check(valid).match,'EXACT');
  for (const change of [{SimilarMatch:deployment.contractAddress},{Proxy:'1'},{CompilerVersion:'v0.8.35+example'},
    {ConstructorArguments:'00'},{SourceCode:JSON.stringify({...input,settings:{...input.settings,viaIR:false}})},
    {SourceCode:JSON.stringify({...input,sources:{...input.sources,'contracts/core/MandavexAuthorityV2.sol':{content:'changed'}}})}]) {
    assert.throws(()=>check({...valid,...change}));
  }
});
