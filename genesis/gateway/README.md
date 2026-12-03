# Genesis hybrid release gateway

The protected operation is publication of exact bytes staged in private, operator-managed storage for a single accepted task revision. Read routes expose only committed publications. The SQLite transaction stores the bytes, signed authorization and passport together and indexes both the operation and the authorization nonce uniquely.

## Setup and trust scope

- Node with native SQLite and SLH-DSA support, tested with Node 26.13.1 and OpenSSL 3.5.9. Ethereum signatures use EIP-712. The gateway supports EOA signatures and verifies standardized SLH-DSA-SHA2-128s over a distinct message transcript. The contract may separately support ERC-1271.
- Keep the configured gateway salt stable. Pin the chain, contract, runtime bytecode, registry and operator-approved initial fingerprints independently. The gateway's enrollment callback must only accept a pin authenticated out of band. It defaults to denial. A caller-supplied public key is never a pin.
- Each private staging path is `stageDir/<lowercase-taskId-without-0x>/<decimal-revision>-<lowercase-artifact-sha256-without-0x>.bin`. Only an authorized private stager should write here. Hashing a public resource confers no control over it. A different task with the same digest cannot open the original staged object.
- After both signatures pass, the server separately checks accepted task, exact profile, identity, revision and artifact against a recent finalized deployment observation. The provider adapter is in the trusted runtime and must reject RPC disagreement. A copy of the gateway with a modified adapter offers no such assurance.
- Rotation requires the classical wallet, proof of the current PQ key and proof of the new PQ key. Revocation requires both active factors. Revocation or loss of the active key ends release access under this profile. There is no classical-only recovery or downgrade path. The key history keeps earlier public keys and proofs.
- The stage, SQLite database and WAL files must be protected from direct reads or mutation. Use storage permissions and backups appropriate to that risk. Loss or rollback of durable state undermines the gateway’s internal anti-replay model. The current release is limited to non-sensitive artifacts.
- The Proof Passport is a verifiable signed authorization with a gateway-reported execution snapshot. A standalone verifier checks both signatures against a separately pinned historical public key ID. Its result says whether the caller independently compared canonical state and the file bytes. A passport alone cannot prove the operator’s time or rule out out-of-band publication. No on-chain PQ verifier is used.

## Local signer

```text
node gateway/pq-cli.cjs public-key <local-private-pem>
node gateway/pq-cli.cjs prepare <request.json>
node gateway/pq-cli.cjs sign <request.json> <local-private-pem>
node gateway/pq-cli.cjs verify <passport.json> <independent-trust.json> [artifact-file]
```

The request has `kind`, `domain` and `message`. Pin the gateway deployment and domain before signing. Review the full authorization. The private key stays in the local signer. A production integration should use its own protected signer. The verify trust file has independently supplied `domain`, `pinnedFingerprint` and optionally `canonicalObservation` read at the passport block from the authenticated deployment rather than copied from the report.

## Cryptographic encoding

`SUITE` is the Keccak-256 digest of the ASCII identifier `MANDAVEX_GENESIS_EIP712_SLH_DSA_SHA2_128S_FIPS205_V1`. Fingerprints are prefixed SHA-256 digests of canonical DER SPKI public keys. Post-quantum signatures are pure SLH-DSA-SHA2-128s with default empty context over ASCII `MANDAVEX/GENESIS/QUANTUM/2\n`, the exact primary type name, a newline and the 32 raw bytes of the EIP-712 digest. The gateway expects canonical padded Base64 and exact 7,856-byte SLH-DSA signatures.

[Standard](https://csrc.nist.gov/pubs/fips/205/final) · [Node cryptography](https://nodejs.org/api/crypto.html)

## Verification evidence

- The seven gateway tests cover initial pin and proof of possession, the hybrid authorization boundary, private staging, digest substitution, cross-deployment replay, same-digest task isolation, durable consumption, key rotation, and revocation during the RPC read.
- Node matched all 14 selected NIST ACVP pure external SLH-DSA-SHA2-128s cases. The input SHA-256 was `fc63f0985992bad1e68d24a74b3eec2b82199b4a94b06ba7195b61c44ec092d0`. Run `node gateway/acvp.cjs <internalProjection.json>` with the corresponding [NIST ACVP fixture](https://github.com/usnistgov/ACVP-Server/blob/master/gen-val/json-files/SLH-DSA-sigVer-FIPS205/internalProjection.json).
- Native OpenSSL and Noble 0.7.1 verified each other's signatures over the same Genesis release transcript. Both rejected a changed revision. Run `node gateway/interop.cjs <installed-reference-package-directory>` using the published [Noble reference](https://github.com/paulmillr/noble-post-quantum/releases/tag/0.7.1). The reference is used only for testing.
- `node gateway/pq-cli.cjs verify-key-history <history.json> <independent-trust.json>` verifies the supplied enrollment and rotation lineage from `initialFingerprint` and `domain` in the trust document. To verify a particular historical passport against that lineage, supply `keyHistory` alongside `initialFingerprint` in the passport verifier's trust document. The signer transcript authenticates key changes. A separately retrieved record is still needed to determine journal completeness and observed effective times.