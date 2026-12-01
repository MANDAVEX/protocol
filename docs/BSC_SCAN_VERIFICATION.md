# Verify and activate the RC2 Guard

**Current state: BLOCKED.** This procedure requires the observed founder-approved deployment transaction.

Use the clean Ignition RC2 worktree for the exact deployment controller and archived Guard review. Use the reviewed Crown worktree for the separate application activation commit. Keep `guardSourceCommit` bound to the reviewed Guard checkpoint.

1. Run `npm run --silent deploy:control -- verify <tx-hash> --preview out/ignition/deployment-preview.json` from the clean reviewed checkpoint. Save the JSON result. Match it to the BscScan transaction and contract address before source submission. The runtime verified by RPC includes the registry address and chain 56 immutables.
2. Open the deployed address in [BscScan](https://bscscan.com/) and choose **Contract → Verify and Publish**. Choose **Solidity (Standard-Json-Input)**, compiler `v0.8.39+commit.ce47f2c8` and Apache-2.0. Upload `releases/mandavex-guard-rc2/standard-input.json`. If asked, choose `MandavexGuard.sol:MandavexGuard` and enter the hexadecimal constructor argument from `constructor-data.txt` without the `0x` prefix. The JSON sets optimization to 200 runs and the Paris EVM. [Explorer verification fields](https://docs.etherscan.io/api-reference/endpoint/verifysourcecode)
3. Require an exact source match before recording BscScan verification. Recheck the deployed address, file content and settings against the release manifest and BSC runtime. Record the verified code page link.
4. Update `deployments/manifest.json` in a separate activation commit. Set `status` to `DEPLOYED`. Copy `network.mandavexGuard`, `network.agentIdRegistryCodeHash`, `deploymentTransaction`, `deploymentBlock`, `deploymentBlockHash` and `runtimeCodeHash` from the verified output. Set `guardSourceCommit` and `sourceCommit` to the reviewed candidate commit and `guardSourceHash` to its SHA-256. Copy the independent review record to `securityReview` with a shareable report reference or digest. Set `bscScanVerification` to an object containing `status: "VERIFIED"`, `address`, `sourceSha256`, `runtimeCodeHash` and the code page `url`, all from observed evidence.
5. When the founder approves enabling the verified deployment, set `productionTransactionsEnabled` to `true`. Run `npm run build:web` and inspect `apps/web/production-config.json` for `VERIFIED_AND_ENABLED`, correct chain, Guard and code hashes. Run `npm run test:browser`. The builder and CLI use the same RC2 manifest checks. Keep the flag false when evidence is incomplete.
6. After the publication review, merge the approved activation commit to `main`. Draft the GitHub release with the public build artifacts and source commit, then publish after approval. On GitHub Actions choose **publish-preview → Run workflow → main**, entering the full approved main commit SHA in `reviewed_commit`. The workflow deploys only that checked main commit. Check the footer build and the manifest-derived status after Pages succeeds. Run `npm run test:browser:public` against the updated site. [Manual workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
7. After real holder activity, run the read-only indexer against the verified address and block:

```powershell
npm run index:activity -- --guard $guard --deployment-block $deploymentBlock --chain 56 --output evidence/adoption-activity.json
```

Inspect the report and refresh the site from an approved commit. The adoption dashboard distinguishes direct Agent ID holder candidates from organizer-qualified activity. The verified deployment alone has no participant count. Use the prior preview or disable the activation flag and manually publish the approved rollback commit if the task workflow must be suspended.
