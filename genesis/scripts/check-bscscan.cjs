const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { AbiCoder, concat, getAddress, keccak256 } = require('ethers');

const read = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const stable = (value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]))
  : Array.isArray(value) ? value.map(stable) : value;
const same = (a,b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

function verifyExplorerSource(result, deployment, artifact, expected) {
  const version = result?.CompilerVersion?.replace(/^v/, '');
  const fullyQualified = artifact.fullyQualifiedName.split(':');
  const expectedConstructor = AbiCoder.defaultAbiCoder().encode(
    ['address', 'uint256', 'bytes32'],
    [deployment.registryAddress, deployment.chainId, deployment.registryCodeHash],
  );
  if (typeof result?.SourceCode !== 'string' || !result.SourceCode.trim() ||
      (result.SimilarMatch && !/^0x0{40}$/i.test(result.SimilarMatch)) || result.Proxy !== '0' ||
      result.ContractName !== fullyQualified[1] || version !== artifact.compiler ||
      (result.ContractFileName && result.ContractFileName !== fullyQualified[0]) ||
      keccak256(concat([artifact.creation, expectedConstructor])) !== deployment.initCodeHash ||
      result.ConstructorArguments?.replace(/^0x/i,'').toLowerCase() !== expectedConstructor.slice(2).toLowerCase()) {
    throw new Error('BscScan did not return an exact independent source record for the pinned deployment');
  }
  let source = result.SourceCode.trim();
  if (source.startsWith('{{') && source.endsWith('}}')) source = source.slice(1,-1);
  const actual = JSON.parse(source);
  const relevant = ['optimizer','evmVersion','viaIR','metadata','remappings','libraries'];
  if (actual.language !== expected.language || !same(actual.sources, expected.sources) ||
      relevant.some((key) => !same(actual.settings?.[key],expected.settings[key]))) {
    throw new Error('BscScan source contents or compiler settings differ from the frozen Standard JSON');
  }
  const address = getAddress(deployment.contractAddress);
  return { match:'EXACT', address, url:'https://bscscan.com/address/'+address+'#code',
    compiler:artifact.compiler,fullyQualifiedName:artifact.fullyQualifiedName,
    initCodeHash:deployment.initCodeHash,runtimeCodeHash:deployment.runtimeCodeHash };
}

async function main() {
  const apiKey = process.env.ETHERSCAN_API_KEY;
  if (!apiKey) throw new Error('An authorized Etherscan V2 key is required for the official BscScan API check');
  const root = resolve(__dirname, '..');
  const manifest = read(resolve(root,'deployments/manifest.json'));
  const artifact = read(resolve(root,'build/authority.json'));
  const input = read(resolve(root,'build/standard-input.json'));
  const address = getAddress(manifest.contractAddress);
  const endpoint = new URL('https://api.etherscan.io/v2/api');
  endpoint.search = new URLSearchParams({chainid:'56',module:'contract',action:'getsourcecode',address,apikey:apiKey}).toString();
  let data;
  try {
    const res = await fetch(endpoint,{redirect:'error',signal:AbortSignal.timeout(18000)});
    if (!res.ok) throw new Error('API rejected request');
    data = await res.json();
  } catch { throw new Error('The official BscScan API did not complete the query'); }
  if (data.status !== '1' || !Array.isArray(data.result) || data.result.length !== 1) {
    throw new Error('The explorer did not return a verified source record using the configured credential');
  }
  const result = verifyExplorerSource(data.result[0],manifest,artifact,input);
  result.observedAtUtc = new Date().toISOString();
  result.observation = 'Etherscan V2 getsourcecode, chain 56; exact source and constructor compared';
  const output = resolve(root,'var/bscscan-exact-source.json');
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output,JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result,null,2));
}
if (require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={verifyExplorerSource};
