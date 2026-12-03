const { readFileSync, writeFileSync } = require('node:fs');
const load = (path)=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const { compiler, fullyQualifiedName }=load('build/authority.json');
const address='0x55EB75F88BDA8a5214a294F877188e2A5074d8E9';
const creationTransactionHash=readFileSync('var/creation-tx.txt','utf8').trim();
const root='https://sourcify.dev/server/v2/verify';
async function request(url, options={}) {
  const res=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(30000)});
  const data=await res.json();
  return {status:res.status,data};
}
async function main(){
  const result = await request(root+'/56/'+address,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({stdJsonInput:load('build/standard-input.json'),compilerVersion:compiler,
      contractIdentifier:fullyQualifiedName,creationTransactionHash}),
  });
  const verificationId=result.data.verificationId;
  if(!verificationId) {
    console.log(JSON.stringify({status:result.status,result:result.data},null,2));
    return;
  }
  writeFileSync('var/sourcify-verification-id.txt',verificationId+'\n');
  console.log('Sourcify ticket '+verificationId);
  for(let i=0;i<12;i++){
    const job=await request(root+'/'+encodeURIComponent(verificationId));
    if(job.data.isJobCompleted){
      writeFileSync('var/sourcify-job-full.json',JSON.stringify(job.data,null,2)+'\n');
      const {error,contract,externalVerifications}=job.data;
      const safe = { verificationId, error, contract, externalVerifications: Object.fromEntries(Object.entries(externalVerifications??{}).map(([key,v])=>[key,{verificationId:v.verificationId,explorerUrl:v.explorerUrl}])) };
      writeFileSync('evidence/sourcify-verification.json',JSON.stringify(safe,null,2)+'\n');
      console.log(JSON.stringify(safe,null,2));
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,2500));
  }
  console.log('Sourcify verification pending');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});