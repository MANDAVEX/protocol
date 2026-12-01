# Verify and activate the RC2 Guard

**Current state: BLOCKED.** This procedure requires the observed founder-approved deployment transaction.

Use the clean Ignition RC2 worktree for the wallet request and archived Guard review. Use the Crown worktree for receipt verification and the separate application activation commit. Keep `guardSourceCommit` bound to the independent human review of the Guard checkpoint.

1. From Crown run `npm run --silent deploy:control -- verify <tx-hash> --preview ../MANDAVEX-Ignition-RC2/out/ignition/deployment-preview.json --review-file ../MANDAVEX-Ignition-RC2/out/ignition/independent-review.json`. Save the JSON result. `previewMatched` must be `true`. PublicNode and BNB Chain must agree on the finalized receipt, fee, immutable registry, and exact RC2 runtime at that block. Match the result to the BscScan transaction and contract address before source submission.
2. Open the deployed address in [BscScan](https://bscscan.com/) and choose **Contract → Verify and Publish**. Choose **Solidity (Standard-Json-Input)**, compiler `v0.8.39+commit.ce47f2c8` and Apache-2.0. Upload `releases/mandavex-guard-rc2/standard-input.json`. If asked, choose `MandavexGuard.sol:MandavexGuard` and enter the hexadecimal constructor argument from `constructor-data.txt` without the `0x` prefix. The JSON sets optimization to 200 runs and the Paris EVM. [Explorer verification fields](https://docs.etherscan.io/api-reference/endpoint/verifysourcecode)
3. Require an exact source match before recording BscScan verification. Recheck the deployed address, file content and settings against the release manifest and BSC runtime. Record the verified code page link.
4. After observing the exact source match, save an explorer record containing `status: "VERIFIED"`, `address`, `sourceSha256`, `runtimeCodeHash`, and `url` with the exact `https://bscscan.com/address/<guard>#code` link. From Crown, run `node scripts/verified-deployment.cjs out/mainnet/finalized-creation.json ../MANDAVEX-Ignition-RC2/out/ignition/independent-review.json out/mainnet/bscscan-verification.json` and save the successful output to a separate file. The command checks the three records and assembles a manifest with production transactions enabled.
5. Use the prepared output as `deployments/manifest.json` in the approved activation commit. Run `npm run build:web`, confirm `VERIFIED_AND_ENABLED` and the exact chain, Guard and code hashes in `apps/web/production-config.json`, then run `npm run test:browser`.
6. After the publication review, merge the approved activation commit to `main`. Draft the GitHub release with the public build artifacts and source commit, then publish after approval. On GitHub Actions choose **publish-preview → Run workflow → main**, entering the full approved main commit SHA in `reviewed_commit`. The workflow deploys only that checked main commit. Check the footer build and the manifest-derived status after Pages succeeds. Run `npm run test:browser:public` against the updated site. [Manual workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
7. After real holder activity, run the read-only indexer against the verified address and block:

```powershell
npm run index:activity -- --guard $guard --deployment-block $deploymentBlock --chain 56 --output evidence/adoption-activity.json
```

Inspect the report and refresh the site from an approved commit. The adoption dashboard distinguishes direct Agent ID holder candidates from organizer-qualified activity. The verified deployment alone has no participant count. Use the prior preview or disable the activation flag and manually publish the approved rollback commit if the task workflow must be suspended.
