# MANDAVEX

**The Authority Layer for Autonomous Intelligence.**

Identity is not authority. Autonomy is not permission.

MANDAVEX lets an Agent ID holder delegate a specific task. The owner signs an EIP-712 mandate for a named executor, operation, payload, time window, nonce, and use cap. The Guard checks both participants' Agent IDs at execution. A submission records an exact artifact hash. The owner can accept it or authorize a separate reviewer of that same artifact.

## Run the application locally

```sh
npm ci
npm run build:web
npm run dev
```

Open `http://127.0.0.1:4173` for the workspace, Agent Passport, Security Arena, and Proof Explorer. An Agent Passport reads the official BNB Smart Chain registry when opened. The Arena executes the actual compiled Solidity in an isolated EVM using demonstration identities. A task proof link reads the reviewed Guard and finalized receipt from two public BSC nodes.

## Integrate the Guard

- Prepare, sign, execute, and verify a scoped task with the [developer quickstart](docs/DEVELOPER_QUICKSTART.md).
- Use the [official Agentic Wallet workflow](docs/AGENTIC_WALLET_WORKFLOW.md) to preview typed data and fixed Guard calls.
- Run the [public release-check collaboration](hackathon/FIRST_PRODUCTION_COLLABORATION.md) after activation.
- Review the [immutable architecture decision](DECISIONS.md#2026-12-01--crown-keeps-the-immutable-rc2-guard) and [security model](SECURITY.md).

## Release status

The frozen candidate is in [rc2-pins.json](releases/rc2-pins.json). The task workflow is configured for independent review and manifest-backed activation. The public Pages release and candidate are recorded separately in [PROJECT_STATE.md](PROJECT_STATE.md).

Deployment uses the [founder wallet procedure](docs/DEPLOYMENT_WALLET_PROCEDURE.md) and the [BscScan and Pages checklist](docs/BSC_SCAN_VERIFICATION.md). The Guard is directly deployed with explicit immutables and no protocol administrator. Artifacts remain off chain. Confidential exchange stays disabled.

## Reproduce qualification

```sh
npm run compile:contracts
npm run release:package
npm test
npm run build:web
npx playwright install chromium
npm run test:browser
```

The regression suite uses local EVMs and read-only BSC state fork probes. The browser suite exercises mobile and desktop layout, permission-bound collaboration, role-specific receipts, and release gating. Mainnet qualification requires independently approved deployment and real holder receipts.

[Public application](https://mandavex.github.io/protocol/) · [Source repository](https://github.com/MANDAVEX/protocol) · [Project updates](https://x.com/Mandavex)
