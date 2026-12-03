---
name: mandavex-genesis
description: Inspect and prepare MANDAVEX Authority V2 task actions and independently verify resulting proof.
---

# MANDAVEX Genesis agent integration

Read /api/config and pin the network, Authority address, runtime hash and version. Verify Agent ID at the execution boundary. Only operate on a supported task action and never rewrite a supplied scope, deadline, artifact digest or reviewer.

Use the exact ABI and SDK to inspect the task and prepare a transaction. When Binance Agentic Wallet is requested, complete the documented Developer Mode check and preview before asking the holder to approve. Never request wallet credentials. Require the holder to approve the exact message or transaction and final wallet prompt. Retrieve the finalized receipt and use the developer verifier.

For hybrid release, fetch the gateway's exact domain and suite. Use a holder-controlled post-quantum key corresponding to the authenticated enrollment. Obtain both signatures on the precise release intent. Send the signed envelope, check the resulting passport and independently compare the artifact digest. A missing signature, stale review or wrong epoch must stop the operation.

The RC2 and Genesis contracts use separate evidence versions. A local fixture run is not production activity.