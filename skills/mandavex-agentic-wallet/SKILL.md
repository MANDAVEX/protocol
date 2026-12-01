---
name: mandavex-agentic-wallet
description: Prepare, review, and verify MANDAVEX task mandates with Binance Agentic Wallet's documented EIP-712 and contract-call interfaces. Requires an independently reviewed Guard deployment. Never handles secrets or bypasses wallet confirmation.
---

# MANDAVEX Agentic Wallet workflow

Use only with the official Binance Agentic Wallet skill and a deployment that has been independently reviewed and explicitly approved for the requested network. The current MANDAVEX Guard is experimental and has no production deployment. Until a reviewed Guard address and matching chain-specific manifest are supplied, stop before signing or sending any transaction.

## Safety gates

1. Read `deployments/manifest.json`. Stop if the requested network does not have a verified Guard address, deployed bytecode reference, source commit, and registry address. Do not infer addresses from examples or local artifacts.
2. Confirm the target chain, Guard address, immutable Agent ID registry address, and reviewed source commit match the deployment manifest. For BNB Smart Chain mainnet the chain ID is 56. Never use a fork address as a mainnet address.
3. Require the issuer and executor to be the participating user's own Agent ID wallet. Do not use a third party's wallet, impersonate a holder, ask for a seed phrase/private key, or request browser QR pairing.
4. As soon as the request is known to require external signing, first check `baw wallet settings --json`. Do this before constructing typed data, calldata or a preview. Stop if Developer Mode is off or expired; a human must enable it in the Binance App and approve its risk warning before the CLI continues.
5. Show every typed-data field and transaction preview to the user. Get explicit approval immediately before each wallet `execute` action. Honor any additional Binance App confirmation. A pending request is not approval and is not a signature.
6. Never deploy, revoke, submit a transaction, or spend funds unless the user explicitly requested that exact action and approved its displayed details.

## Current implementation boundary

The experimental Guard supports a bounded demo counter and fixed task actions: submission, owner acceptance, and independent review. Owner acceptance is non-independent; independent review requires a third address distinct from owner and contributor. The Guard holds no assets and makes no arbitrary calls. There is no deployed production Guard, so the production workflow must stop before signing or sending. Do not claim a successful wallet integration, production execution, or competition-qualified interaction from a preview or local fork.

## Procedure after a reviewed deployment exists

1. Check the official CLI state:

   ```text
   baw wallet settings --json
   ```

2. Only after Developer Mode is confirmed, prepare one narrow mandate from the deployed Guard ABI and SDK. It binds chain ID, verifying contract, Agent ID issuer and executor, supported action, exact payload hash, a validity period of at most 24 hours, a fresh nonce, and bounded use count. Owner acceptance requires owner=issuer=executor. Independent review requires executor to differ from both owner and contributor. The Guard's EIP-712 domain is `MANDAVEX`, version `1`; use project encoder output and never hand-edit a signature or relax a field to make it pass.
3. Wrap typed data as the full documented `eth_signTypedData_v4` request: method plus `[issuerAddress, JSON.stringify(typedData)]`. The CLI emits this as `agenticWalletSignRequestJson`. Inspect all fields before passing it to `--message`:

   ```text
   baw sign-message preview --binanceChainId 56 --signType EIP712 --message '<eth_signTypedData_v4 request JSON>' --json
   ```

4. Present the exact preview to the user and obtain explicit approval. Only then use the official `sign-message execute` operation with the preview request ID. If the app asks for confirmation, wait for the user to confirm and retrieve the completed result with the documented `sign-message result --order-id <orderId> --json` operation. Stop on rejection, timeout, mismatched signer, or malformed result. The response separates `signature` from `signatureRecovery`; run `finalize-baw` to verify the issuer, normalize the ECDSA bytes and prepare exact call data. This command does not broadcast.
5. Preview the returned `bawContractCall` using the exact chain, `from`, `to`, zero value and `inputData`:

   ```text
   baw contract-call preview --binanceChainId 56 --from <issuer-and-executor> --to <manifest-Guard-address> --inputData <calldata> --json
   ```

6. Inspect the decoded target, calldata, simulation, risk output, and fee. Ask for explicit approval of this exact transaction. Only then use the official `contract-call execute --requestId <requestId> --json` operation and honor any app confirmation. Stop if preview or simulation fails or differs from the approved request.
7. Independently verify the returned transaction receipt and `TaskTransition` mode, compare the artifact commitment, check issuer/executor Agent ID at the receipt block, and confirm the transaction on a chain explorer. Report the exact network and block. Never describe fork results as mainnet activity.

## Official references

- [Binance Agentic Wallet documentation](https://developers.binance.com/en/docs/products/agentic-wallet/welcome)
- [Official Binance Agentic Wallet skill](https://github.com/binance/binance-skills-hub/tree/main/skills/binance-web3/binance-agentic-wallet)
- [External signing reference](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/binance-agentic-wallet/references/external-sign.md)
