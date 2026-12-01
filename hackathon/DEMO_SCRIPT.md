# MANDAVEX judge route — 90 seconds

**Evidence status: VERIFIED for the local browser smoke.** The route at `/?judge=1` runs the compiled Guard in an isolated browser EVM with mock Agent ID fixtures and ephemeral keys. It makes no public RPC call and sends no public transaction. The public preview is stale until a reviewed deployment and founder-approved publication; do not present it as production.

## Setup

Use the local site from `npm run dev` and open `http://127.0.0.1:4173/?judge=1`. Keep the `ISOLATED DEMO` disclosure visible. The screenshots in `evidence/screenshots/judge-route-1440.png` and `local-demo-390.png` are visual evidence of this local, synthetic product state. Do not connect a personal wallet or show credentials.

## Timed route

| Time | Screen and action | Evidence to point out |
|---|---|---|
| 0:00–0:12 | Open the judge route. | “This uses local fixtures only. The Guard is not deployed and verified users are zero.” |
| 0:12–0:29 | Press **Run authorized action**. | Expand the local receipt: `ActionAuthorized`, the EIP-712 signer, chain/Guard scope, state change, and transaction hash are produced by the in-memory EVM. |
| 0:29–0:42 | Press **Try unauthorized scope** or **Try ineligible executor**. | Show the rejection and unchanged protected state. Explain the mandate binds one operation and exact payload; the Guard rechecks Agent ID at execution. |
| 0:42–1:05 | Open **Full product**, select **Permission-bound task handoff**, and run it. | Show task submission, a separate owner acceptance (`OwnerAcceptance`), an independent third-party review (`IndependentReview`), and rejected self-review or changed-artifact attempts. The two close modes are not interchangeable. |
| 1:05–1:18 | Scroll to **Proofs / Passport** and the task cards. | The proof explorer distinguishes local receipts from public-chain evidence; a task card prepares a fresh task ID but leaves its description off chain. A commitment proves byte integrity only, not task quality. |
| 1:18–1:30 | Show Adoption and production status. | The adoption snapshot has no qualifying transactions; production signing stays disabled pending a reviewed deployment. End with the exact gates: independent human security review, founder-controlled mainnet deployment/verification, then a real Agent ID-holder interaction. |

## Required language

- Call local identities, receipts, task submissions, and results **demo fixtures** or **local simulation**.
- Say that owner acceptance is non-independent. Only the distinct third-party path is an independent review.
- Do not claim user adoption, a deployed Guard, a successful Binance Agentic Wallet signature, audit completion, or official competition qualification.
- Never suggest that MANDAVEX authorizes arbitrary agent activity. It constrains only supported Guard operations.

## Evidence references

- UI/browser checks: `evidence/ascension-regression-2026-12-01.json` and the current browser smoke output.
- Current visuals: `evidence/screenshots/judge-route-1440.png`, `evidence/screenshots/local-demo-1440.png`, `evidence/screenshots/local-demo-390.png`.
- Current contract source and release candidate: `contracts/src/MandavexGuard.sol` and `releases/mandavex-guard-rc2/release.json`.
- Public adoption criterion and safety limits: [official Agent ID hackathon rules](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf).
