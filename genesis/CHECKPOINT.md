# Genesis checkpoint

- **VERIFIED** The exact Genesis V2 deployment is finalized on BNB Smart Chain. Its address is `0x55EB75F88BDA8a5214a294F877188e2A5074d8E9`, creation transaction `0x0cb26ca80e1e311b8def807aa5f17057b883b684093f40fea87f392bfd302b3c`, block 137223827, fee 0.00014335152 BNB. Two public endpoints returned the same compiled runtime and registry configuration. Sourcify reports exact creation and runtime matches.
- **VERIFIED** Automated checks cover EIP-712 scopes, bounded ERC-1271 validation, owner/contributor/reviewer roles, all supported review profiles, replay prevention, rotation, revocation, rejection of a missing PQ signature, and exact artifact publication. NIST and interop checks validate the supported SLH-DSA implementation. The end-to-end browser recording uses local fixture identities.
- **VERIFIED** Historical passport verification now reads both pinned RPC sources at the original release block. The BscScan source verifier rejects similar matches and changed source, settings or constructor. Tests use explicit fixtures for these API paths.
- **VERIFIED** Adopted workflow scan through finalized block 137263611 observed zero Genesis workflow transactions and zero confirmed Agent ID holder addresses. Method and scope are in the saved evidence. Organizer qualification is unverified.
- **BLOCKED** Sourcify forwarded source to BscScan. BscScan's own Exact Match is unconfirmed. Official API status requires an authorized key or a visible exact result in the correct Chrome profile.
- **BLOCKED** Public site activation requires the verified BscScan record and an authorized production origin. The available Cloudflare CLI session is unauthenticated. The named tunnel, staging boundary and fail-closed hosting probe are prepared and tested locally.
- **PARTIALLY IMPLEMENTED** The live holder pilot requires voluntarily participating Agent ID holders and their own wallet confirmations.

See `docs/RELEASE.md` and `infra/HOSTING.md` for the exact continuation. The initial nonce-1 deployment is already on-chain.
