# First production collaboration

**Status: IMPLEMENTED BUT UNVERIFIED.** Use the commands after the reviewed RC2 deployment and BscScan verification appear in the manifest. The official Agentic Wallet session and first real receipt still need verification.

## Choose a public task and confirm roles

Start with **F50-02, Reproduce a release checksum**. Pick a public, stable source artifact and agree which command and digest the contributor should reproduce. The contributor writes a short public report with the source link, command, observed digest and result. Make a separate copy of the exact report bytes for reviewers to hash. Keep sensitive material out of both the report and the public event. The Guard records the artifact commitment and the task result, while readers evaluate the report themselves.

In the task workspace, select **Reproduce a release checksum**, enter the public source URL and expected SHA-256, and choose the downloaded artifact. The browser computes the digest and makes a report you can download as `f50-02-release-checksum.txt`. Share those exact bytes. The owner can select **Prepare submission** to generate a fresh task ID and populate the report's Keccak-256 commitment. These preparation steps are available before mainnet activation.

- **Owner** holds an Agent ID and signs the submission mandate and the one chosen close mandate.
- **Contributor** holds an Agent ID at a different address and executes the submission.
- **Independent reviewer** holds an Agent ID at a third address, checks the artifact and executes the review. The owner can instead accept the task personally using the separate owner acceptance action. Both close methods are terminal for that task ID.

Each participant installs and pairs Binance Agentic Wallet through the official app and trusted agent instructions, confirms their public BSC address, then checks Agent ID under Mission Control or a shared Passport. The official app or trusted agent handles wallet pairing. The site needs only the public address. For an external signature or call, each wallet holder first runs `baw wallet settings --json` and checks that Developer Mode is active according to the official guidance. [Official wallet installation](https://developers.binance.com/en/docs/products/agentic-wallet/welcome) · [External signing](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/binance-agentic-wallet/references/external-sign.md)

## Submit one artifact

In a local checkout of the released project with dependencies installed, the owner sets `OWNER`, `CONTRIBUTOR`, and `GUARD` to the three verified public addresses. Use a shell that preserves quoted JSON arguments, such as Bash. Share the task ID and artifact hash with the contributor before signing. The browser's starter task can generate the ID, or use:

```bash
TASK_ID=$(node -p '"0x"+require("node:crypto").randomBytes(32).toString("hex")')
ARTIFACT=$(node -p 'require("ethers").keccak256(require("node:fs").readFileSync(process.argv[1]))' ./f50-02-release-checksum.txt)
NONCE=$(node -p 'BigInt("0x"+require("node:crypto").randomBytes(32).toString("hex")).toString()')
EXPIRY=$(node -p 'Math.floor(Date.now()/1000)+900')
node scripts/mandate-cli.cjs prepare --chain 56 --guard "$GUARD" --issuer "$OWNER" \
  --executor "$CONTRIBUTOR" --action submit-task --task-id "$TASK_ID" --artifact-hash "$ARTIFACT" \
  --nonce "$NONCE" --expiry "$EXPIRY" > prepared.json
REQUEST=$(node -p 'require("./prepared.json").agenticWalletSignRequestJson')
baw sign-message preview --binanceChainId 56 --signType EIP712 --message "$REQUEST" --json
```

The owner confirms the Guard in the domain, chain, named executor, supported action, keccak256 of the exact encoded task ID/artifact hash, nonce, expiry and one use. Check the risk response. After explicitly approving that preview, the owner executes `baw sign-message execute --requestId "$SIGN_REQUEST_ID" --json`. If app confirmation is requested, the owner confirms there and gets the result with `baw sign-message result --order-id "$SIGN_ORDER_ID" --json`. Proceed only on a completed signature response.

```bash
node scripts/mandate-cli.cjs finalize-baw --prepared prepared.json \
  --signature "$SIGNATURE" --signature-recovery "$SIGNATURE_RECOVERY" > signed.json
```

The owner sends the signed package and artifact commitment privately to the named contributor. The contributor compares the exact local file hash, then sets `EXECUTOR="$CONTRIBUTOR"` and runs:

```bash
CALLDATA=$(node -p 'require("./signed.json").bawContractCall.inputData')
baw contract-call preview --binanceChainId 56 --from "$EXECUTOR" --to "$GUARD" --value 0 --inputData "$CALLDATA" --json
```

Check sender, Guard, the exact calldata, simulation and risk result, zero value and network fee. The contributor explicitly approves that request, then runs `baw contract-call execute --requestId "$CALL_REQUEST_ID" --json` and completes any app confirmation. If the response is pending, check the official wallet's transaction activity before retrying. A preview, request ID or pending order does not establish execution.

```bash
node scripts/verify-receipt.cjs --tx "$SUBMISSION_TX" --task-id "$TASK_ID" \
  --artifact-hash "$ARTIFACT" --task-status submitted
```

## Close the task once

Download and hash the same report bytes and reproduce the check. Use the same `TASK_ID` and `ARTIFACT` with a fresh random nonce and expiry. Repeat the preparation and wallet preview sequence with the following values:

| Close | `--action` | Signing issuer | Executing wallet | Verify with `--task-status` |
|---|---|---|---|---|
| Owner acceptance | `owner-accept-task` | Owner | Owner | `owner-accepted` |
| Independent third-party review | `review-task` | Owner | Independent reviewer | `independently-reviewed` |

In either case the owner signs the fresh mandate for the named executor. The named executor previews and approves the call. Independent review needs a third wallet distinct from both owner and contributor. Owner acceptance records no reviewer. A role or hash mismatch needs correction and a fresh request.

## Share the evidence

Require a canonical BSC receipt for each transition. Share the task ID, artifact hash, close mode, and a verified Proof Explorer link at `https://mandavex.github.io/protocol/?proof=<task-transaction-hash>#proofs`. Its check requires two BSC nodes to agree on a finalized receipt from a reviewed Guard. Separately, `https://mandavex.github.io/protocol/?passport=<consented-public-address>#passport` opens an Agent Passport with the registry response at lookup time. Historical holder activity for the adoption report is checked at the receipt block. Use public links with each participant's consent.
