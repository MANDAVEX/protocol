# MANDAVEX FIRST ACTION — Founding 50 task cards

**Status: IMPLEMENTED BUT UNVERIFIED for genuine users.** These cards use only the Guard's current task operations: `TASK_SUBMIT_ACTION`, `TASK_OWNER_ACCEPT_ACTION`, and `TASK_REVIEW_ACTION`. The old single `TASK_ACCEPT_ACTION` flow is obsolete. Owner acceptance and independent review are separate signed actions and separate receipt modes. Each artifact stays off chain; only its `bytes32` commitment is submitted. Never include private or personal data in an artifact.

## First meaningful interaction

The target begins after the participant has an Agent ID wallet, the reviewed Guard is deployed, and the task artifact is prepared. No real completion-time measurement exists. A participant checks the official Agent ID registry, chain 56, and the reviewed Guard address; inspects the task and artifact hash; then reviews the official Binance Agentic Wallet preview before personally approving any signature or transaction. The first receipt can be verified without transferring or escrowing assets.

For a submission, the owner signs a one-use task mandate naming the contributor as executor. The contributor's wallet executes it and the receipt records the task ID and artifact hash. To close it, either:

- **Owner acceptance:** the owner is issuer and executor. The event records `OwnerAcceptance`; this is explicitly not an independent review.
- **Independent review:** the task owner is issuer and a third-party reviewer is executor. The reviewer must differ from both owner and contributor. The event records `IndependentReview`.

Each signer separately previews and authorizes their own step. A Passport may link only after the receipt and event fields are independently verified. Confidential exchange remains disabled; share only public, non-sensitive artifacts until recipient key management is implemented and reviewed.

## Starter tasks

| ID | Task / objective | Authorization scope | Expected artifact | Verifiable completion |
|---|---|---|---|---|
| F50-01 | Public technical document review: identify one reproducible ambiguity in a selected public spec | One-use task submission; no arbitrary calls or asset movement | Markdown memo with public document URL, section, claim, and reproduction steps | `Submitted` binds task ID and artifact hash; owner acceptance or separate third-party review binds the exact hash |
| F50-02 | Open-source release integrity: compare a tagged public release's published checksum | One-use task submission | Text report with upstream tag and computed digest | Receipt and terminal `TaskTransition` bind the same artifact commitment and explicit review mode |
| F50-03 | Agent-generated research assessment: check a public, cited technical summary for source support | One-use task submission; sources and claims remain off chain | Citation matrix with URL and supported/unsupported claim | Owner acceptance is recorded as non-independent, or a distinct third-party reviewer records independent review |
| F50-04 | Scoped public-data analysis: reproduce one aggregate from a named public dataset | One-use task submission; no private data | Script, public dataset URL, command, output hash | Submission and close receipt bind the same task ID and artifact hash |
| F50-05 | Independent result verification: reproduce one stated check from a submitted F50 result | Owner names a reviewer distinct from owner and contributor | Reproduction notes, environment, pass/fail and evidence links | Guard rejects owner/contributor self-review and artifact substitution; only `IndependentReview` is counted as third-party review |

## Protocol-backed completion

The Guard verifies issuer and executor Agent ID at execution, exact signed payload hash, mandate time window and use count, nonce/replay state, and task state. Submission creates a task only if IDs are nonzero, the task is new, and owner differs from contributor. Owner acceptance requires owner=issuer=executor, binds the submitted artifact hash, and records `ReviewMode.OwnerAcceptance`. Independent review requires the owner as issuer and a reviewer executor distinct from owner and contributor; it records `ReviewMode.IndependentReview`. Both close paths require the exact submitted artifact hash. There is no on-chain inspection of off-chain artifact truth: a close event is an attestation by the named actor. The contract does not escrow or transfer assets, make arbitrary calls, or enforce task quality.

## Participant funnel definitions

- Interested: voluntary expression of interest; not identity verified.
- Identity checked: read-only registry result with chain, block and observation time.
- Wallet ready: participant confirms they control an Agentic Wallet with the required official flow; do not collect session data.
- Task started: no count unless a successful production submission receipt exists.
- Successful production transaction: canonical chain-56 receipt to the reviewed Guard with expected event and task data.
- Conservative candidate address: direct transaction sender is an Agent ID holder at the historical block where queryable; organizer methodology may differ.
- Official qualification: **not determined by MANDAVEX**; organizer decision only. Local, fork, testnet, failed, or simulated events count as zero.

No participants are currently represented as registered or completed by these task cards.
