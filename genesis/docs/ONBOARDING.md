# Genesis onboarding and adoption evidence

## First live workflow

Genesis Authority V2 is deployed on BNB Smart Chain mainnet, chain 56, at `0x55EB75F88BDA8a5214a294F877188e2A5074d8E9`. Use the Genesis workspace after the operator has verified the live application's deployment manifest and enabled the production gateway. The separately published RC2 site uses its own contract and protocol version. [Genesis source match](https://repo.sourcify.dev/56/0x55EB75F88BDA8a5214a294F877188e2A5074d8E9)

1. Invite an owner, a contributor, and a reviewer who have each agreed to complete one useful task with their own distinct Agent ID addresses. Look up the three addresses using the Genesis identity endpoint. A positive registry balance is the on-chain identity condition. Distinct addresses do not establish that three people control them.
2. Use a public, redistributable artifact with a real acceptance criterion. One example is a small JSON manifest for an existing project release. Pin its exact bytes with SHA-256. Keep private material outside the pilot.
3. The owner selects the hybrid profile and appoints the reviewer at task creation, then assigns the contributor. The contributor activates the task and submits the artifact hash. If the reviewer requests a change, submit the exact next revision and review its new hash.
4. The designated reviewer compares the staged bytes with the committed hash and approves the matching revision. Inspect the finalized task state and record the transaction identifiers.
5. The operator privately stages the reviewed bytes under the task, revision, and SHA-256 hash. The owner uses a holder-controlled post-quantum key with an independently authenticated enrollment fingerprint. Follow the [gateway setup](../gateway/README.md) to register the key and authorize release with the wallet and post-quantum signatures.
6. Download the released artifact and Proof Passport. Check the exact bytes against the commitment and verify the passport with independently pinned trust and the published evidence. [Developer and wallet workflow](DEVELOPER.md)

Every participant reviews the exact scope and confirms their own wallet actions. Use Binance's official wallet tooling and the documented signing preview. Never collect seed phrases, private keys, pairing codes, or exchange credentials. A local exercise can validate the workflow with fixture identities and records zero mainnet interactions.

## Read-only evidence

From the Genesis directory:

```text
node scripts/adoption.cjs
node scripts/adoption.cjs --from-block 137223827 --to-block 137224000
```

The first command scans from deployment through the latest common finalized block, up to 100,000 blocks per request. Use non-overlapping ranges to extend the scan. Merge by transaction hash and deduplicate holder addresses across ranges.

- One public RPC discovers candidate logs in bounded pages. Two distinct RPC hosts corroborate the finalized block anchor, pinned contract runtime, official registry, and each counted transaction receipt and historical Agent ID balance. This verifies found candidates and provides a traceable range. Missing logs from the single discovery host may cause an undercount.
- A confirmed holder interaction requires a successful direct call to the Genesis contract, a corroborated task or release-ticket event, and a positive historical Agent ID balance for the actual transaction sender. Repeated transactions from one address count that address once. Creation of the contract, cancellations, expiry, indirect calls, and local fixture activity do not count.
- If either RPC cannot supply matching receipts or historical registry evidence, the transaction is marked unresolved and does not count. Reports expose the scanned range, final block hash, and exact transactions, public addresses, events and task IDs used for corroboration.
- `competition.candidateAddresses` filters confirmed interactions to November 18 at 08:00 UTC through December 9 at 08:00 UTC, exclusive of the end. It is project evidence for possible organizer evaluation. Binance determines eligibility and ranking, including the participating contract addresses and the 30-address Innovation Award threshold. [Official rules](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)
