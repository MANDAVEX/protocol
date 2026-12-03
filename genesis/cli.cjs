const { readFileSync } = require('node:fs');
const { createPrivateKey, sign } = require('node:crypto');
const { getAddress } = require('ethers');
const { authorization, encodeCall, verifyReceipt, finalizeBinanceSignature } = require('./sdk/index.cjs');
const { gatewayTypedData, pqMessage, verifyReleasePassport } = require('./gateway/hybrid.cjs');
const { BSC_RPC, observeHistoricalRelease } = require('./chain.cjs');

const json = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
async function main([operation, ...args]) {
  switch (operation) {
    case 'prepare-mandate':
      return authorization(json(args[0]));
    case 'finalize-baw':
      return finalizeBinanceSignature(json(args[0]), json(args[1]));
    case 'prepare-call': {
      const input = json(args[0]);
      return { chainId: input.chainId, to: getAddress(input.contract), value: '0x0',
        data: encodeCall(json(args[1] ?? './build/authority-abi.json'), input.method, input.args) };
    }
    case 'verify-chain':
      return verifyReceipt(args[0], json(args[1] ?? './deployments/manifest.json'));
    case 'prepare-hybrid': {
      const { kind, domain, message } = json(args[0]);
      const typedData = gatewayTypedData(kind, domain, message);
      return { typedData, agenticWalletSignRequest: { method: 'eth_signTypedData_v4',
        params: [getAddress(message.principal), JSON.stringify(typedData)] }, pqBytesBase64: pqMessage(kind, domain, message).toString('base64') };
    }
    case 'sign-pq': {
      const { kind, domain, message } = json(args[0]);
      const key = createPrivateKey(readFileSync(args[1]));
      if (key.asymmetricKeyType !== 'slh-dsa-sha2-128s') throw new Error('The key must be SLH-DSA-SHA2-128s');
      return { signature: sign(null, pqMessage(kind, domain, message), key).toString('base64') };
    }
    case 'verify-online': {
      const [passportFile, trustFile, artifactFile, manifestFile = './deployments/manifest.json'] = args;
      const passport = json(passportFile);
      const trust = json(trustFile);
      const artifactBytes = artifactFile && readFileSync(artifactFile);
      const pins = { domain: trust.domain, pinnedFingerprint: trust.pinnedFingerprint, keyHistory: trust.keyHistory,
        initialFingerprint: trust.initialFingerprint, artifactBytes };
      verifyReleasePassport(passport, pins);
      const configured = process.env.MANDAVEX_ARCHIVE_RPC_URLS?.split(',').map((url) => url.trim());
      if (configured?.some((url) => new URL(url).protocol !== 'https:')) throw new Error('Archive RPCs must use HTTPS');
      const canonicalObservation = await observeHistoricalRelease(json(manifestFile), passport, configured ?? BSC_RPC);
      return verifyReleasePassport(passport, { ...pins, canonicalObservation });
    }
    case 'verify':
      return verifyReleasePassport(json(args[0]), { ...json(args[1]), artifactBytes: args[2] && readFileSync(args[2]) });
    default:
      throw new Error('Commands: prepare-mandate, finalize-baw, prepare-call, verify-chain, prepare-hybrid, sign-pq, verify, verify-online');
  }
}
if (require.main === module) main(process.argv.slice(2)).then((value) =>
  console.log(JSON.stringify(value, null, 2))).catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { main };
