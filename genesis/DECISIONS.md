# Decisions

## Two enforcement boundaries

The immutable on-chain Authority has an owner-bound task namespace, fixed policies and review roles, scoped EIP-712 authorizations, bounded classical tickets, nonce reuse protection and bulk invalidation. The ticket is an on-chain permission receipt. No ticket exposes a staged artifact. Direct contributor transitions are authorized by the recorded assignment. A hybrid task still requires designated review and cannot issue a classical ticket. There is no arbitrary callable target, asset custody or upgrade authority.

The hybrid gateway is the authority that controls release bytes. It uses a digest plus task and revision in a private stage namespace. Artifacts become public only after durable SQLite commit of the bytes, release grant and passport. Repeated identical requests cannot publish twice. Local or trusted host administrators who can read staging or mutate the database are outside this release boundary. Restrict OS and backup access and stage only approved, non-sensitive artifacts.

## Quantum profile

SLH-DSA-SHA2-128s under FIPS 205 signs the type and the binary EIP-712 authorization digest under an explicit Genesis domain. The classical wallet signs the same typed authorization. The domain binds chain, verifying contract and gateway salt. The enrolled SPKI fingerprint is pinned through a separately authenticated operator enrollment process. Proof of possession and the classical signature are required for enrollment. Rotation requires the wallet and both old and new keys. Revocation requires the current hybrid authority. There is no recovery path after loss of the required post-quantum key. Existing passports retain their original signed epoch.

On-chain ECDSA and ERC-1271 remain classical. A distinct post-quantum actor key is required at the off-chain publication boundary. An on-chain standardized PQ verifier is outside the release. Comparative source benchmarks are insufficient to validate one on BSC. Cloudflare hybrid TLS negotiation is independent of action authorization and must be measured on each deployed network segment. [NIST FIPS 205](https://csrc.nist.gov/pubs/fips/205/final) · [Cloudflare PQ to origin](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-to-origin/)

## Evidence semantics

A finalized task event is classical on-chain evidence of the recorded transition and role. The gateway passport carries wallet and PQ authorization for release, an observed chain state, and the signed artifact hash. Independently fetch or reproduce an observation and authenticate the enrollment key before claiming verified historical evidence. The passport alone does not prove an independent timestamp or that an external system served bytes. Check bytes against the signed commitment. Different addresses establish different addresses in the policy, without establishing distinct humans.

Production Agent ID depends on the external registry's governance and finalized RPC consistency. An address and runtime pin can detect incompatible code changes. If the registry is a proxy, an unchanged proxy runtime does not bind its implementation semantics forever. Registry revert, wrong code, wrong chain and malformed return fail closed.
# Hosted gateway

Use a SQLite-backed Cloudflare Durable Object on the existing Workers Free account. The public Worker only dispatches requests for the exact API origin. Keep Node and workerd on the same gateway policy and SQL schema. The Node runtime retains OpenSSL verification and filesystem staging. The edge runtime uses the pinned interoperable SLH-DSA implementation and private operator-controlled SQLite staging. Neither runtime accepts a caller-supplied enrollment trust pin or publishes bytes before both signatures and finalized chain policy pass.
