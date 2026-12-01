# MANDAVEX mainnet activation runbook

**Current status: BLOCKED.** The dedicated deployment account is funded. Mainnet contract creation requires written independent human review of RC2 and founder approval of the exact transaction. The proposed fee ceiling is USD 10, constrained by the funded balance. Preparation and chain reads are available today. [Deployment wallet procedure](docs/DEPLOYMENT_WALLET_PROCEDURE.md)

## Ordered activation gates

| Order / action | Prerequisite and authority | Procedure | Expected result and independent check | Cost / recovery |
|---|---|---|---|---|
| 1. Independent security review | Reviewer independent of implementation | Review the pinned RC2 source, typed authorization, registry assumptions, time boundaries, task closure and artifact binding | Attributable written review ties the exact commit and source SHA-256 to resolved material findings | Revise and re-review if a material finding requires a source change. |
| 2. Confirm account and fee limits | Founder-controlled dedicated account | Verify chain 56, balance, pending nonce, and deployed code. Check the exact transaction fee against the founder’s ceiling and available balance. | Current public RPC evidence and fee snapshot | Approval of the exact transaction is still required. |
| 3. Requalify exact package | Clean Ignition RC2 checkout | Reproduce the release package and match the source, creation, init code, runtime and registry pins | Same compiler and constructor configuration as the review | Stop on any mismatch. |
| 4. Prepare deployment | Exact package and designated account | Use `npm run deploy:control -- prepare` in Ignition to inspect the unsigned request and `deploy:control -- wallet` after review. Refresh the fee and nonce immediately before exact founder approval. | The founder’s wallet shows the same sender, chain, nonce, zero value, creation data, gas limit and gas price | Decline changed or expired requests. |
| 5. Deploy and verify source | Independent review and founder approval of exact request | Founder approves native wallet broadcast. Keep the approved preview. Require `previewMatched: true` from `deploy:control -- verify` with that preview, corroborate the canonical finalized receipt and runtime using a second RPC, and verify the standard JSON on BscScan. | Successful canonical receipt and matching runtime, registry, chain and public source | On failure, preserve evidence and investigate before considering a replacement. |
| 6. Activate read-only production checks | Deployed address and independently verified bytecode | Update deployment manifest and production frontend/indexer config with the verified address; run read-only chain, code, registry and explorer checks; publish only after review | Manifest chain ID 56, address, bytecode hash, registry and deployment tx agree with chain; public build points to same address | Read-only checks have no transaction fee. On any mismatch, disable production actions and investigate. |
| 7. Validate official wallet workflow | Verified deployment and participating Agent ID holders | Confirm Developer Mode, inspect each typed-data and contract-call preview, and obtain explicit holder approval before each execute step. Complete native Binance App confirmation when requested. | Genuine signatures and wallet results retained. [Holder walkthrough](hackathon/FIRST_PRODUCTION_COLLABORATION.md) | Fees are those shown in the holder’s approved preview. |
| 8. Run first task workflow | Holder checks complete and public artifact agreed | Owner signs the submission mandate and the contributor executes it. A third holder reproduces the artifact check. The owner signs a distinct independent review mandate and the named reviewer executes it. | Both finalized receipts match the task ID, artifact hash, roles, and close mode | Two owner signatures and two participant transactions. Stop on conflicting evidence. |
| 9. Enable adoption evidence and public launch | Product and verified contracts live; privacy and monitoring review complete | Start indexer from configured deployment block; validate candidate and qualified counts separately. Publish onboarding and campaign materials; invite genuine holders organically. | Independently reproducible address/receipt list and transparent qualifications; no registration, demo or unrelated activity counted | No paid advertising. Official organizer determines eligibility. Pause campaign if evidence cannot be reproduced. |
| 10. Submit competition entry | Official eligibility evidence complete; authorized submitter | Confirm current official checklist, live product, submitted contract addresses, BscScan source and in-window distinct Agent ID holder interactions. Submit before official deadline and save confirmation | Submission confirmation retained; every claimed statistic points to reproducible on-chain evidence | No submission fee assumed; confirm current rules and deadlines. Do not claim eligibility until organizer requirements are evidenced. |

## Holder onboarding: shortest meaningful task

1. Confirm Agent ID ownership in the official wallet and switch to BNB Smart Chain (chain 56).
2. Confirm Developer Mode is on and unexpired with `baw wallet settings --json`.
3. Review the mandate fields and task/artifact hash in the EIP-712 preview, then personally approve the signature request.
4. Review the exact Guard address, calldata, chain, task and fee in the contract-call preview, then personally approve execution.
5. For independent review, a distinct third holder reproduces the check, receives the owner-signed review mandate, and approves its exact call. For owner acceptance, the owner signs and executes the separate owner-acceptance operation.
6. Verify each transaction hash with `node scripts/verify-receipt.cjs --tx <hash> --task-id <bytes32> --artifact-hash <bytes32> --task-status submitted|accepted` after the deployment manifest is updated. Independently compare the receipt on BscScan or a trusted BNB RPC.

A complete task uses two owner EIP-712 signatures and two on-chain transactions. The contributor submits the artifact. The owner can close it through owner acceptance, or a distinct third holder can close it through independent review. The receipts identify which closure occurred. Timing with genuine holders remains **IMPLEMENTED BUT UNVERIFIED**.

## Release qualification record

The exact candidate is Ignition RC2 from `ab9011e9aaa5ac754a8af3596a33a0707c31c037`, built with solc `0.8.39+commit.ce47f2c8`, optimizer 200, EVM Paris. [Source, bytecode and runtime pins](releases/rc2-pins.json)
