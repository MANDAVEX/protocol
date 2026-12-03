# Candidate release and activation

1. Run `npm ci --ignore-scripts`, `npm run build` and `npm test`. Review the source hashes, package checksum, compiler output, security findings and local gas evidence.
2. Run `npm run preview -- 0xDEPLOYER` immediately before wallet review. It obtains balance, pending nonce, gas price, estimate and constructor runtime from two independent public BSC endpoints. It checks the account, chain, registry, immutable template and the USD 10 ceiling. It writes an exact unsigned request at `var/unsigned-deployment.json` only on success. Recompute after expiry or a nonce, network, fee or candidate change.
3. The founder reviews the exact request and manually confirms in MetaMask. The application and preview script never send a transaction on the founder's behalf.
4. Read the finalized transaction from two providers. Confirm success, the expected create address, creation-input hash, expected runtime and immutable registry. Verify the exact source and constructor with `build/standard-input.json` and the explicit fully qualified name in `build/authority.json` at BscScan. Record exact verification before activation.
5. Apply the verified manifest, then activate the gateway with a TLS origin, protected private stage, authenticated enrollment pins and persistent SQLite volume. Do not host fixture routes. Verify public readiness, authorize a meaningful customer task and independently verify the final receipt and released bytes.
6. Publish approved sources and CI evidence. Track real holder interactions on submitted contract addresses only. Preserve the RC2 deployment and evidence links.

Cloudflare Tunnel configuration is an example for a project hostname. Use Cloudflare origin TLS and rate rules appropriate to the actual service. No Cloudflare tunnel, public V2 deployment or production wallet transaction is claimed by this package.
Use the local founder interface after creating a fresh preview:

    npm run wallet:review

Open http://127.0.0.1:4183 in the Chrome profile with the dedicated MetaMask account. Inspect the unabridged creation data, expected address, gas ceiling and nonce. Only the founder opens the wallet request and confirms it. After MetaMask returns a transaction hash, run:

    node scripts/verify-deployment.cjs 0xTRANSACTION var/unsigned-deployment.json

That writes var/finalized-deployment.json when both providers agree. Record the observed BscScan exact match as JSON with match, address, url, compiler, fullyQualifiedName, initCodeHash and runtimeCodeHash. Supply that file as the third argument to produce var/verified-production-manifest.json. Evaluate that manifest before activation.