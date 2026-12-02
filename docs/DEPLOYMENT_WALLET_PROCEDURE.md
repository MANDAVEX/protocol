# Deploy the reviewed RC2 Guard

**Current state: BLOCKED.** The release requires an independent human review and the founder's approval of the exact transaction. The deployer is the public account the founder designates. This procedure uses the founder's own wallet and puts no credentials in the repository.

## Dedicated deployer

Use a founder-controlled EOA that supports a direct contract-creation request. For a new wallet, open the official MetaMask browser extension listing in a dedicated browser profile, then complete account creation and recovery privately. In the wallet select **BNB Smart Chain**. If the network must be added, use chain ID **56**, the BNB symbol, and the official BSC mainnet RPC. Copy only the public address for the read-only account and balance check. The deployer does not need to hold an Agent ID. The separate Agentic Wallet workflow requires real holder accounts for signing and task execution. [MetaMask official download](https://metamask.com/download) · [BNB Smart Chain network details](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/)

## Prepare and inspect

Use the clean Crown checkout with the frozen Ignition RC2 source checkpoint in the local Git object store. The controller verifies the frozen source against the rebuilt deployment.

```powershell
npm ci
npm run release:package
$env:DEPLOYER_ADDRESS = Read-Host 'Public BSC deployment address'
$bnBUsd = Read-Host 'Current USD price of 1 BNB'
npm run deploy:control -- prepare --ceiling-bnb 0.001 --bnb-usd $bnBUsd
```

Use a fresh [BNB/USD quote](https://www.binance.com/en/price/bnb). The command verifies the current network and Agent ID registry, estimates from the designated account, checks its balance and pending nonce, and computes the expected CREATE address. The default suggested budget is 0.001 BNB. If the quote needs more, review the amount and select a BNB ceiling worth at most USD 10 at a fresh quote. The controller enforces both the BNB maximum and the USD limit at the supplied rate. The wallet must show the same fees and values before approval.

For the founder-authorized limited release use `out/mainnet/rc2-release-authorization.json`. It records the frozen checkpoint, source and init code hashes, chain 56, public-artifact scope and forthcoming independent human review. The accompanying [technical assessment](RC2_TECHNICAL_REVIEW.md) records the current findings. If an independent human report is obtained, use actual reviewer details and the exact checkpoint, hash and report reference in an independent review record.

```json
{
  "status": "VERIFIED",
  "sourceCommit": "<full reviewed Git commit>",
  "sourceSha256": "fa3c7999140c7eac8e7f745ad9f46409952098d5fc6689ffa740fb01b986e98c",
  "reviewer": "<independent Solidity researcher or firm>",
  "reportReference": "<actual report URL or digest>",
  "materialFindingsResolved": true
}
```

Refresh the quote and start the founder's loopback wallet page.

```powershell
$bnBUsd = Read-Host 'Current USD price of 1 BNB'
npm run deploy:control -- wallet --ceiling-bnb 0.001 --bnb-usd $bnBUsd --authorization-file out/mainnet/rc2-release-authorization.json
```

In the founder's regular browser with an injected wallet that supports direct contract creation, open the loopback URL printed by the terminal. Select BNB Smart Chain mainnet and the designated account. Click **Check my wallet**, inspect the request, check the acknowledgement and click **Open wallet approval**. Approve inside the wallet only if chain 56, sender, nonce, zero value, omitted recipient, exact init code, gas limit and gas price match the preview. The expected CREATE address depends on the pending nonce. If the wallet changes the request or the quote expires, decline it and generate a fresh preview. The BNB amount is exact for the legacy request and its USD equivalent is a market estimate.

The local browser utility keeps a copy in Crown at `out/ignition/deployment-preview.json`. If the wallet returns a transaction hash, run the corroborating verifier from Crown with that exact preview and release authorization record.

```powershell
$txHash = Read-Host 'Confirmed deployment transaction hash'
npm run --silent deploy:control -- verify $txHash --preview out/ignition/deployment-preview.json --authorization-file out/mainnet/rc2-release-authorization.json
```

The command checks the exact init code, sender, nonce, gas fields and creation address. Both RPC operators must report finality and agree on the canonical block, deployed bytecode, and immutable registry and chain. Save the output for the activation manifest. [BscScan and Pages activation procedure](BSC_SCAN_VERIFICATION.md)

The wallet handoff has local fixture coverage. A live wallet's handling of direct contract creation still needs to be confirmed in its native prompt. The Binance Agentic Wallet documents `contract-call` for existing targets and requires `--to` on EVM. Use it for the later Guard task calls. [Ethereum JSON-RPC](https://ethereum.org/en/developers/docs/apis/json-rpc/#eth_sendtransaction) · [Binance external signing](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/binance-agentic-wallet/references/external-sign.md)
