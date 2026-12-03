# Developer workflow

`sdk/index.cjs` provides EIP-712 authorization construction, allowlisted calldata encoding and dual-RPC finalized receipt verification. `sdk/index.d.ts` publishes the TypeScript surface. `build/authority-abi.json` is the exact versioned ABI. `cli.cjs` prepares unsigned messages and calls and verifies evidence.

```powershell
node cli.cjs prepare-mandate authorization.json
node cli.cjs finalize-baw request.json completed-wallet-result.json
node cli.cjs prepare-call call.json build/authority-abi.json
node cli.cjs verify-chain 0xTRANSACTION deployments/manifest.json
node cli.cjs prepare-hybrid release-intent.json
node cli.cjs verify passport.json independently-pinned-trust.json artifact.bin
```

Use the exact SDK-built `agenticWalletSignRequest` with the official Binance wallet interface. Run `baw wallet settings --json` and confirm Developer Mode is active before preparing an external signing request. Inspect the exact typed-data preview, show policy and scope to the holder, and use only the successful preview's request ID with the holder's explicit approval. If confirmation is pending, the holder uses the Binance App. Normalize the completed EIP-712 response to standard 65-byte ECDSA and validate it against the expected issuer. For an on-chain call, independently preview the exact zero-value target and calldata with `baw contract-call preview`. The wallet owner controls transaction confirmation. The developer CLI never invokes a wallet execute command.

[Binance Agentic Wallet](https://developers.binance.com/en/docs/products/agentic-wallet/welcome) · [Official external signing commands](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/binance-agentic-wallet/references/external-sign.md)

## API

The server uses same-origin JSON POST and enforces signed authority in the gateway. Gateway and identity reads are separate.

| Method and route | Purpose |
| --- | --- |
| GET /api/config | Versioned contract ABI and manifest |
| GET /api/identity?address=0x... | Finalized registry balance across two providers |
| GET /api/gateway | Gateway version, domain, suite and EIP-712 schemas |
| GET /api/gateway/key/0x... | Current public key record |
| GET /api/gateway/history/0x... | Public enrollment and key rotation proofs |
| POST /api/gateway/enroll | Pinned enrollment message, public SPKI, classical signature, and proof of possession |
| POST /api/gateway/rotate | Rotation message, new SPKI, wallet signature, old and new key proofs |
| POST /api/gateway/revoke | Revocation message and both signature legs |
| POST /api/gateway/release | Release message and both signature legs |
| GET /api/gateway/passport/0xTask/revision | Published machine-readable passport |
| GET /release/0xTask/revision | Download of published bytes |

A private operator stages an artifact at `<stage>/<task-id-without-0x>/<revision>-<sha256-without-0x>.bin`. The routing layer never accepts a caller-supplied pathname or URL. The stage directory must be outside the served web tree and readable only by the authorized process and operator. Use test keys for fixtures. Manage actual PQ keys in holder-controlled storage. The gateway receives only public keys and signatures.
## Verify a release at its original chain block

    node cli.cjs verify-online passport.json independently-pinned-trust.json artifact.bin

The command checks the wallet and post-quantum signatures and artifact bytes, then retrieves the canonical finalized block, accepted task, pinned contract and registry bytecodes and historic Agent ID balances from two distinct RPC hosts. Present-day identity is irrelevant to this historical check. Historical state availability depends on the providers. An operator may configure two HTTPS archive RPC URLs in MANDAVEX_ARCHIVE_RPC_URLS, separated by commas. An unavailable or disagreeing archive leaves the historical result unverified.
