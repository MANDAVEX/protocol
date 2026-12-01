// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import "../../contracts/src/MandavexGuard.sol";

interface Vm {
    function addr(uint256 privateKey) external view returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address sender) external;
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract FixedAgentIdRegistry {
    mapping(address => uint256) public balanceOf;

    function grant(address account) external {
        balanceOf[account] = 1;
    }
}

contract MandavexGuardHandler {
    uint256 private constant OWNER_KEY = 0xA11CE;
    uint256 private constant CONTRIBUTOR_KEY = 0xB0B;
    uint256 private constant REVIEWER_KEY = 0xC0FFEE;
    uint256 private constant NONCE_START = 100;
    bytes32 private constant TYPEHASH = keccak256(
        "Mandate(address issuer,address executor,bytes32 action,bytes32 payloadHash,uint64 validAfter,uint64 expiry,uint256 nonce,uint32 maxUses)"
    );

    FixedAgentIdRegistry public immutable registry;
    MandavexGuard public immutable guard;
    address public immutable owner;
    address public immutable contributor;
    address public immutable reviewer;
    address public immutable nonHolder;

    uint256 public nextNonce = NONCE_START;
    uint256 public successfulCalls;
    uint256 public invalidSuccesses;
    uint256 public livenessFailures;
    bytes32 public lastTaskId;
    bytes32 public expectedArtifactHash;
    uint8 public expectedStatus;
    uint8 public expectedReviewMode;

    constructor() {
        owner = vm.addr(OWNER_KEY);
        contributor = vm.addr(CONTRIBUTOR_KEY);
        reviewer = vm.addr(REVIEWER_KEY);
        nonHolder = address(0xD00D);

        FixedAgentIdRegistry agentRegistry = new FixedAgentIdRegistry();
        agentRegistry.grant(owner);
        agentRegistry.grant(contributor);
        agentRegistry.grant(reviewer);
        registry = agentRegistry;
        guard = new MandavexGuard(address(agentRegistry));
    }

    function submit(bytes32 taskSeed, bytes32 artifactSeed) external {
        uint256 taskNonce = nextNonce;
        bytes32 taskId = keccak256(abi.encode("MANDAVEX_FOUNDRY_TASK", taskSeed, taskNonce));
        if (taskId == bytes32(0)) taskId = bytes32(uint256(1));
        bytes32 artifactHash = artifactSeed == bytes32(0) ? bytes32(uint256(1)) : artifactSeed;
        bytes memory payload = abi.encode(taskId, artifactHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            contributor, guard.TASK_SUBMIT_ACTION(), payload
        );

        if (_call(contributor, mandate, payload, signature)) {
            successfulCalls++;
            lastTaskId = taskId;
            expectedArtifactHash = artifactHash;
            expectedStatus = uint8(MandavexGuard.TaskStatus.Submitted);
            expectedReviewMode = uint8(MandavexGuard.ReviewMode.None);
        } else {
            livenessFailures++;
        }
    }

    function ownerAccept() external {
        if (expectedStatus != uint8(MandavexGuard.TaskStatus.Submitted)) return;
        bytes memory payload = abi.encode(lastTaskId, expectedArtifactHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            owner, guard.TASK_OWNER_ACCEPT_ACTION(), payload
        );
        if (_call(owner, mandate, payload, signature)) {
            successfulCalls++;
            expectedStatus = uint8(MandavexGuard.TaskStatus.Accepted);
            expectedReviewMode = uint8(MandavexGuard.ReviewMode.OwnerAcceptance);
        } else {
            livenessFailures++;
        }
    }

    function independentReview() external {
        if (expectedStatus != uint8(MandavexGuard.TaskStatus.Submitted)) return;
        bytes memory payload = abi.encode(lastTaskId, expectedArtifactHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            reviewer, guard.TASK_REVIEW_ACTION(), payload
        );
        if (_call(reviewer, mandate, payload, signature)) {
            successfulCalls++;
            expectedStatus = uint8(MandavexGuard.TaskStatus.Accepted);
            expectedReviewMode = uint8(MandavexGuard.ReviewMode.IndependentReview);
        } else {
            livenessFailures++;
        }
    }

    function attemptOwnerSelfReview() external {
        bytes memory payload = abi.encode(lastTaskId, expectedArtifactHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            owner, guard.TASK_REVIEW_ACTION(), payload
        );
        if (_call(owner, mandate, payload, signature)) invalidSuccesses++;
    }

    function attemptContributorSelfReview() external {
        bytes memory payload = abi.encode(lastTaskId, expectedArtifactHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            contributor, guard.TASK_REVIEW_ACTION(), payload
        );
        if (_call(contributor, mandate, payload, signature)) invalidSuccesses++;
    }

    function attemptChangedArtifactReview() external {
        bytes32 changedHash = expectedArtifactHash ^ bytes32(uint256(1));
        bytes memory payload = abi.encode(lastTaskId, changedHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            reviewer, guard.TASK_REVIEW_ACTION(), payload
        );
        if (_call(reviewer, mandate, payload, signature)) invalidSuccesses++;
    }

    function attemptWrongCaller() external {
        bytes memory payload = abi.encode(lastTaskId, expectedArtifactHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            reviewer, guard.TASK_REVIEW_ACTION(), payload
        );
        if (_call(contributor, mandate, payload, signature)) invalidSuccesses++;
    }

    function attemptNonHolder() external {
        bytes memory payload = abi.encode(lastTaskId, expectedArtifactHash);
        (MandavexGuard.Mandate memory mandate, bytes memory signature) = _signedMandate(
            nonHolder, guard.TASK_REVIEW_ACTION(), payload
        );
        if (_call(nonHolder, mandate, payload, signature)) invalidSuccesses++;
    }

    function _signedMandate(address executor, bytes32 action, bytes memory payload)
        private
        returns (MandavexGuard.Mandate memory mandate, bytes memory signature)
    {
        uint64 validAfter = uint64(block.timestamp);
        mandate = MandavexGuard.Mandate({
            issuer: owner,
            executor: executor,
            action: action,
            payloadHash: keccak256(payload),
            validAfter: validAfter,
            expiry: validAfter + 1 days,
            nonce: nextNonce++,
            maxUses: 1
        });

        bytes32 structHash = keccak256(abi.encode(
            TYPEHASH,
            mandate.issuer,
            mandate.executor,
            mandate.action,
            mandate.payloadHash,
            mandate.validAfter,
            mandate.expiry,
            mandate.nonce,
            mandate.maxUses
        ));
        bytes32 domain = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("MANDAVEX"),
            keccak256("1"),
            block.chainid,
            address(guard)
        ));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domain, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_KEY, digest);
        signature = abi.encodePacked(r, s, v);
    }

    function _call(
        address caller,
        MandavexGuard.Mandate memory mandate,
        bytes memory payload,
        bytes memory signature
    ) private returns (bool success) {
        vm.prank(caller);
        (success,) = address(guard).call(
            abi.encodeWithSelector(guard.execute.selector, mandate, payload, signature)
        );
    }
}

contract MandavexGuardInvariantTest {
    MandavexGuardHandler private handler;
    MandavexGuard private guard;
    address[] private _targets;

    function setUp() public {
        handler = new MandavexGuardHandler();
        guard = handler.guard();
        _targets.push(address(handler));
    }

    function targetContracts() external view returns (address[] memory) {
        return _targets;
    }

    function invariant_only_valid_owner_signed_actions_change_the_counter() public view {
        require(handler.invalidSuccesses() == 0, "rejected action succeeded");
        require(handler.livenessFailures() == 0, "valid task action failed");
        require(guard.demoCounter() == handler.successfulCalls(), "counter diverged from model");
    }

    function invariant_latest_task_matches_the_state_model() public view {
        bytes32 taskId = handler.lastTaskId();
        (
            address taskOwner,
            address contributor,
            address reviewer,
            bytes32 artifactHash,
            MandavexGuard.TaskStatus status,
            MandavexGuard.ReviewMode reviewMode
        ) =
            guard.tasks(taskId);
        if (handler.expectedStatus() == uint8(MandavexGuard.TaskStatus.None)) {
            require(status == MandavexGuard.TaskStatus.None, "task exists before a valid submission");
            require(taskOwner == address(0) && contributor == address(0), "empty task contains participants");
            return;
        }

        require(taskOwner == handler.owner(), "task owner diverged");
        require(contributor == handler.contributor(), "task contributor diverged");
        require(artifactHash == handler.expectedArtifactHash(), "artifact hash diverged");
        require(uint8(status) == handler.expectedStatus(), "task status diverged");
        require(uint8(reviewMode) == handler.expectedReviewMode(), "review mode diverged");

        if (reviewMode == MandavexGuard.ReviewMode.OwnerAcceptance) {
            require(reviewer == address(0), "owner acceptance recorded a reviewer");
        } else if (reviewMode == MandavexGuard.ReviewMode.IndependentReview) {
            require(reviewer == handler.reviewer(), "independent reviewer diverged");
            require(reviewer != taskOwner && reviewer != contributor, "reviewer is not independent");
        }
    }
}
