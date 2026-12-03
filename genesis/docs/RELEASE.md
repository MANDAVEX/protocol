# Candidate release and activation

1. Run `npm ci --ignore-scripts`, `npm run build` and `npm test`. Review the source hashes, package checksum, compiler output, security findings and local gas evidence.
2. Run `npm run preview -- 0xDEPLOYER` immediately before wallet review. It obtains balance, pending nonce, gas price, estimate and constructor runtime from two independent public BSC endpoints. It checks the account, chain, registry, immutable template and the USD 10 ceiling. It writes an exact unsigned request at `var/unsigned-deployment.json` only on success. Recompute after expiry or a nonce, network, fee or candidate change.
3. The founder reviews the exact request and manually confirms in MetaMask. The application and preview script never send a transaction on the founder's behalf.
4. Read the finalized transaction from two providers. Confirm success, the expected create address, creation-input hash, expected runtime and immutable registry. Verify the exact source and constructor with `build/standard-input.json` and the explicit fully qualified name in `build/authority.json` at BscScan. Record exact verification before activation.
5. Apply the verified manifest, then activate the gateway with a TLS origin, protected private stage, authenticated enrollment pins and persistent SQLite volume. Do not host fixture routes. Verify public readiness, authorize a meaningful customer task and independently verify the final receipt and released bytes.
6. Publish approved sources and CI evidence. Track real holder interactions on submitted contract addresses only. Preserve the RC2 deployment and evidence links.

The Genesis contract is already deployed. The preview and wallet steps above document the historical deployment procedure and are only for a future deployment that has its own approval. For this release, continue below with the existing finalized transaction. Public gateway activation still requires the authorized Cloudflare hostname and origin.
Use the local founder interface after creating a fresh preview:

    npm run wallet:review

Open http://127.0.0.1:4183 in the Chrome profile with the dedicated MetaMask account. Inspect the unabridged creation data, expected address, gas ceiling and nonce. Only the founder opens the wallet request and confirms it. After MetaMask returns a transaction hash, run:

    node scripts/verify-deployment.cjs 0xTRANSACTION var/unsigned-deployment.json

That writes var/finalized-deployment.json when both providers agree. Record the observed BscScan exact match as JSON with match, address, url, compiler, fullyQualifiedName, initCodeHash and runtimeCodeHash. Supply that file as the third argument to produce var/verified-production-manifest.json. Evaluate that manifest before activation.
## Genesis deployment already finalized

The Genesis deployment is at 0x55EB75F88BDA8a5214a294F877188e2A5074d8E9. The funded wallet has already broadcast the exact creation transaction. BscScan displays Exact Match, and its displayed creation and deployed bytecode match the frozen build and two BNB Chain providers. The reviewed activation input is `deployments/verified-mainnet.json`. Install it as `deployments/manifest.json` on the configured production origin and then run the hosting probe. [BscScan source](https://bscscan.com/address/0x55EB75F88BDA8a5214a294F877188e2A5074d8E9#code)

To independently repeat the explorer source check through the API, set an authorized Etherscan V2 key in the local ETHERSCAN_API_KEY environment variable and run from the frozen release package:

    node scripts/check-bscscan.cjs
    node scripts/verify-deployment.cjs 0x0cb26ca80e1e311b8def807aa5f17057b883b684093f40fea87f392bfd302b3c evidence/unsigned-deployment-snapshot.json var/bscscan-exact-source.json

The source check compares the independent BscScan response with the exact files, compiler settings, contract identity and constructor from the deployment. A similar match, missing credential, transport error or partial response keeps the activation state pending. The deployment verifier checks the finalized transaction and matching runtime and Agent ID configuration from two BNB Chain providers before writing the activation manifest.
