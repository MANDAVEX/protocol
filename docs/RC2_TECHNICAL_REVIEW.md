# RC2 technical release assessment

December 2, 2026 · Codex source review for MANDAVEX. Independent human review remains pending. The founder authorized an initial non-custodial release for public artifacts.

## Candidate

- Frozen Guard checkpoint `ab9011e9aaa5ac754a8af3596a33a0707c31c037`
- Source SHA-256 `fa3c7999140c7eac8e7f745ad9f46409952098d5fc6689ffa740fb01b986e98c`
- Init code SHA-256 `002c944474d0120d78b00343c15081d3f8b01fdd2db08df18df840c19ef20fd8`
- Expected chain-56 runtime Keccak-256 `0x2db9e4a7995fb846ca68be3a3cb6902bab058ca637cf0039108bea8b44946d23`

## Findings

- Execution binds the sender to the named executor and rechecks Agent ID for both participants. Registry call failure denies authorization. Read-only registry calls cannot mutate Guard state. The official registry controls eligibility and its governance and availability affect the release.
- EIP-712 binds the typed issuer, executor, operation, payload hash, time bounds, nonce and use limit to the Guard address and deployment chain. Recovery checks the 65-byte format, low-s and allowed recovery values and rejects the zero signer. Signature verification supports externally owned signing addresses.
- The first successful execution binds an issuer's nonce to one mandate. Each success consumes a use. Reverting operations roll back both consumption and task writes. Issuer revocation applies to that mandate subject to BSC transaction ordering. Expiry is exclusive and the authorized interval is capped at one day. Pending transactions can lose races with revocation or another valid closing action.
- Submission binds an exact nonzero artifact commitment to the task. Closure requires the existing owner and the same commitment. Owner acceptance and third-address review have distinct event values. A third address demonstrates role separation. Real-world reviewer independence and artifact correctness require external evidence.
- The shared task-ID namespace exposes availability risk if an identifier is disclosed before submission. Generate random task IDs, share the task with the designated participants and use a new signed task if the identifier is already occupied. Commitment digests provide integrity. Use public artifacts to avoid relying on hashes for confidentiality.
- The Guard is immutable and has no upgrade, ownership, withdrawal or arbitrary call entry point. The demo counter is available to authorized calls and supplies no adoption evidence. Future versions should deploy at separate addresses and preserve old manifest-backed proof verification.
- The deployment controller checks the exact pinned source, compiler settings, creation code and constructor arguments, official BSC registry, chain, nonce and maximum fee. Public activation requires matching finalized observations from two operators, the expected runtime and exact BscScan source verification.

No critical or high-severity issue was substantiated in this scoped review. The identified risks support retaining the frozen source and limiting product use to public-artifact collaboration. This is an AI-assisted source assessment with automated evidence.
