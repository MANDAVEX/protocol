# Developer quickstart (early preview)

## Requirements
Node.js 22 or newer and npm. This repository currently pins `solc` 0.8.39 for compilation. It does not require Foundry.

## Run the local preview

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:4173`. The page can connect to an installed browser wallet after explicit user approval and read that connected address's Agent ID `balanceOf` over a public BSC RPC. It does not submit transactions. Do not enter a seed phrase, private key, session token, or QR code.

## Compile and check

```sh
npm run compile:contracts
npm test
npm run test:security-stress
```

The default suite includes Hardhat local-EVM lifecycle/adversarial checks, reproducible seeded payload/signature samples, SDK/CLI checks, and a block-pinned BSC fork test against the production Agent ID registry. The fork rejects a non-holder and shows an observed holder passes both identity checks before deliberately invalid signature rejection; this does not prove positive holder execution. The separate stress command runs 10,000 compiled-Guard fuzz calls and 1,000 seeded stateful sequences in an in-memory VM. Neither suite is formal verification or an independent audit. See `../evidence/agent-id-holder-fork-check.json`, `../evidence/runtime-test-report.txt`, and `../evidence/security-stress-qualification.md`. Slither's remaining timestamp observation is in `../evidence/slither-titanium-report.txt`.

Run the reproducible local-browser smoke check after `npm ci` and `npx playwright install chromium`:

```sh
npm run test:browser
```

It checks desktop/mobile layout, executes the valid and permission-bound task scenarios in the browser-only fixture EVM, and verifies the local proof explorer. It makes no public-chain transaction.

## BSC deployment preparation

`npm run estimate:bsc-deployment` reads the current BSC registry, gas estimate and gas price without a wallet. `npm run prepare:bsc-deployment` prints an unsigned contract-creation transaction for human review in a wallet. It reads no private key and does not broadcast. Latest estimate and limits: `../evidence/bsc-mainnet-deployment-estimate.json`. A gas estimate is not a fee guarantee; review the live amount in the wallet before signing.

After a reviewed clean source commit, `npm run release:package` writes the reproducible ABI, creation bytecode, fully constructor-encoded init code and source/compiler/hash manifest under `../releases/mandavex-guard-rc2/`. The package is explicitly marked not approved for mainnet. Source verification settings are documented in [`BSC_SCAN_VERIFICATION.md`](BSC_SCAN_VERIFICATION.md).

Current funding assumptions and the deployment, initialization, first-verification, buffer and participant-cost breakdown are documented in [`DEPLOYMENT_COSTS.md`](DEPLOYMENT_COSTS.md). The RPC price sample is time-sensitive and does not authorize spending.

## Contract integration

The `MandavexGuard` source is experimental and has no deployment address. Read [the contract source](../contracts/src/MandavexGuard.sol), [security limitations](../SECURITY.md), and SDK helper documentation before integrating. There is no production API endpoint or MCP server yet.

### Permission-bound task review

The Guard supports three fixed task actions in addition to the counter fixture. `MANDAVEX_TASK_SUBMIT_V1` records the owner, contributor and artifact hash. `MANDAVEX_TASK_OWNER_ACCEPT_V1` requires the task owner to sign and execute acceptance; it is explicitly non-independent. `MANDAVEX_TASK_REVIEW_V1` requires a reviewer distinct from both owner and contributor. Each accepted task stores a `reviewMode`; the independent reviewer field remains zero for owner acceptance. All three actions use the same EIP-712, execution-time Agent ID, expiry, nonce, use-limit and revocation checks. No arbitrary calls or asset movement are enabled. Only the artifact hash is recorded on-chain; the actual artifact remains off-chain and confidential mode is disabled.

Prepare typed data for a submission or acceptance with the CLI (preparation only; it never signs or sends). For BNB Chain, the guard must match a deployed manifest entry; local `31337` remains a fixture:

```sh
node scripts/mandate-cli.cjs prepare --issuer OWNER --executor CONTRIBUTOR --guard GUARD --chain 31337 --nonce 1 --expiry UNIX_SECONDS --action submit-task --task-id 0xTASK_ID_64_HEX --artifact-hash 0xARTIFACT_HASH_64_HEX
```

For owner acceptance, use `--issuer OWNER --executor OWNER --action owner-accept-task`. For independent review, use `--issuer OWNER --executor THIRD_PARTY_REVIEWER --action review-task`; the executor cannot equal the owner or contributor. Both retain the same task ID and artifact hash. The owner signs the mandate, and the named executor executes it. On BNB mainnet use `--chain 56` only with a reviewed deployment address. Production execution remains unavailable until deployment and review.

The CLI prints the complete `eth_signTypedData_v4` request envelope and a task-package draft. Follow the official BAW safety order in [Agentic Wallet workflow](AGENTIC_WALLET_WORKFLOW.md): check Developer Mode before preparing a request; preview, inspect and approve only the returned request ID. After a completed signature, `finalize-baw` normalizes the documented `signature` plus `signatureRecovery`, verifies the recovered issuer and emits a signed task package. It does not send a transaction. The package includes unsigned execute and revoke templates; only the issuer can revoke.

The public browser Arena runs the compiled Solidity source in a local in-memory EVM and performs submission, owner acceptance, third-party review, contributor/owner review rejection and artifact-substitution rejection with mock identities. Its receipts and hashes are local simulation evidence, not public-chain transactions.

See [Agentic Wallet workflow](AGENTIC_WALLET_WORKFLOW.md) for the official documented Developer Mode EIP-712 signing and contract-call flow. It is a candidate integration only; no wallet session was connected or exercised.

### Public receipt verification

`npm run verify:receipt -- --tx 0x...` reads `deployments/manifest.json`, then verifies the BSC chain, target Guard, successful transaction receipt, canonical receipt block and `ActionAuthorized` event using the configured public RPC. It refuses to make an RPC lookup until a deployed Guard is recorded. The verifier authenticates on-chain event data, not the truth of external artifacts.

In Proof Explorer, a reviewed deployment can be read with production writes disabled. A `?proof=<transaction-hash>#proofs` link verifies agreement from two BSC nodes on a finalized task transition, exact Guard runtime, deployment block, direct executor, and artifact commitment. Explorer support for retired RC2 releases comes from reviewed entries in `historicalDeployments`. For another ABI, add a separately reviewed decoder before registering its deployments.

## Adoption evidence indexer (pre-deployment)

`npm run index:activity -- --guard ADDRESS --deployment-block N --chain 56` scans `ActionAuthorized` logs in confirmed block pages. A counted interaction also needs a matching RC2 task transition and artifact commitment. The tool checks canonical receipt blocks and reads Agent ID `balanceOf` for the sender, issuer, and executor at that block. Inputs also support `--registry`, `--rpc-url`, `--page-size`, `--confirmations`, `--window-start`, and `--window-end`. Keep RPC credentials in environment variables.

The report separates `candidateCount` from `qualifyingCount`, which remains zero pending organizer rules and genuine deployed-chain evidence. Relayer/delegated senders are excluded pending organizer confirmation. Historical identity reads are post-block state, not exact transaction pre-state; archive RPC failure is reported and never treated as eligibility. A local receipt integration test validates parsing and non-mainnet exclusion on chain 31337 only; it cannot create competition participation.

The public Adoption panel is generated at build time from `deployments/manifest.json` and, when present, `evidence/adoption-activity.json`. Before a reviewed deployment it shows `BLOCKED` and leaves counts unknown. After deployment, run `npm run index:activity -- --guard ADDRESS --deployment-block BLOCK --chain 56 --output evidence/adoption-activity.json`. The scan waits for the configured confirmation depth and records the deployment block hash. The panel requires a matching reviewed deployment and consistent in-range task receipts from direct Agent ID senders. Regenerate older reports to include the block hash. Reproduce the range using an independently operated RPC before publishing. The dashboard shows candidate addresses. Qualification remains with the organizer.
