# MANDAVEX Genesis

Genesis V2 lets a task owner appoint a contributor, bind review to the exact submitted artifact, and make the approved bytes available through a hybrid-authorized release gateway. It is a new immutable Authority deployment and a separate Node gateway. Use RC2's original address and ABI when verifying historical RC2 evidence.

## Reproduce the candidate

Use Node 26 with OpenSSL SLH-DSA support. The package locks Solidity 0.8.39, OpenZeppelin Contracts 5.6.1 and ethers 6.17.0.

```powershell
npm ci --ignore-scripts
npm run build
npm test
npm run serve
```

The server binds to `http://127.0.0.1:4182`. The candidate manifest enables a read-only workspace until production activation. The integration tests start their own private EVM and gateway and execute an actual artifact download. Chain 31337 results are fixtures. Build settings use Cancun, via-IR and 200 optimizer runs. BSC implements MCOPY through BEP-342. [BNB Chain BEP-342](https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-342.md)

## Customer workflow

1. The owner creates a task with a specification commitment and one immutable review policy. The owner assigns an identified contributor.
2. The contributor activates the assignment and submits a SHA-256 commitment. The owner may send a one-use, typed activation or submission mandate instead. An assignment itself authorizes the contributor's direct task operations. A submission authorization can bind the final digest after the work is done.
3. The selected review roles approve, reject, or request a revision. A revision resets its approvals. Finalized review decisions bind the exact digest and revision.
4. For a hybrid task, the release service checks a recent finalized accepted state and both Agent IDs. It requires the owner's exact EIP-712 and SLH-DSA signatures, a current enrolled epoch, a bounded time window and an unused nonce.
5. A successful request atomically stores the released bytes and passport. Fetch them from the release and passport routes. Reproduce the artifact commitment with the original bytes and use a separately authenticated key fingerprint.

See [technical decisions](DECISIONS.md), [developer workflow](docs/DEVELOPER.md), [release procedure](docs/RELEASE.md), and [execution checkpoint](CHECKPOINT.md).