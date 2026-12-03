// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {PinnedAgentId} from "../identity/PinnedAgentId.sol";

/// @notice Immutable V2 collaboration and scoped authority for artifact commitments.
/// @dev This contract produces on-chain authorization and review evidence. The hybrid profile
///      requires a designated reviewer here and separate hybrid authorization at the artifact gateway.
contract MandavexAuthorityV2 is EIP712, PinnedAgentId {
    uint8 public constant STANDARD = 0;
    uint8 public constant DESIGNATED = 1;
    uint8 public constant TWO_REVIEWERS = 2;
    uint8 public constant HYBRID = 3;

    uint8 public constant CREATED = 1;
    uint8 public constant ASSIGNED = 2;
    uint8 public constant ACTIVE = 3;
    uint8 public constant SUBMITTED = 4;
    uint8 public constant REVISION_REQUESTED = 5;
    uint8 public constant ACCEPTED = 6;
    uint8 public constant REJECTED = 7;
    uint8 public constant CANCELLED = 8;
    uint8 public constant EXPIRED = 9;

    uint8 public constant APPROVE = 1;
    uint8 public constant REQUEST_REVISION = 2;
    uint8 public constant REJECT = 3;
    uint8 public constant ACTIVATE = 1;
    uint8 public constant SUBMIT = 2;
    uint8 public constant ISSUE_RELEASE_TICKET = 3;

    uint8 public constant POLICY_VERSION = 1;
    uint8 public constant CLASSICAL_SUITE = 1;
    uint16 public constant MAX_TICKET_USES = 64;
    uint256 public constant MAX_SIGNATURE_BYTES = 4096;
    bytes32 private constant TASK_NAMESPACE = keccak256("MANDAVEX Authority V2 task");
    bytes4 private constant ERC1271_MAGIC = 0x1626ba7e;

    bytes32 public constant AUTHORIZATION_TYPEHASH = keccak256(
        "Authorization(address principal,address executor,bytes32 taskId,bytes32 scope,bytes32 artifact,bytes32 policyId,uint256 nonce,uint64 epoch,uint64 validAfter,uint64 validUntil,uint32 revision,uint16 maxUses,uint8 policyVersion,uint8 profile,uint8 operation,uint8 suite)"
    );

    struct Task {
        address owner;
        address contributor;
        address reviewer;
        address secondReviewer;
        bytes32 specification;
        bytes32 artifact;
        bytes32 policyId;
        uint64 deadline;
        uint32 revision;
        uint8 profile;
        uint8 state;
        uint8 approvals;
    }

    struct Authorization {
        address principal;
        address executor;
        bytes32 taskId;
        bytes32 scope;
        bytes32 artifact;
        bytes32 policyId;
        uint256 nonce;
        uint64 epoch;
        uint64 validAfter;
        uint64 validUntil;
        uint32 revision;
        uint16 maxUses;
        uint8 policyVersion;
        uint8 profile;
        uint8 operation;
        uint8 suite;
    }

    struct NonceUse {
        bytes32 digest;
        uint16 used;
        bool revoked;
    }

    mapping(bytes32 taskId => Task) private _tasks;
    mapping(address principal => uint64 epoch) public authorizationEpoch;
    mapping(address principal => mapping(uint64 epoch => mapping(uint256 nonce => NonceUse))) private _nonces;
    mapping(bytes32 taskId => mapping(bytes32 requestId => bool issued)) public releaseTicketIssued;

    error InvalidTask();
    error TaskAlreadyExists(bytes32 taskId);
    error WrongState();
    error TaskDeadlinePassed();
    error TaskStillOpen();
    error InvalidRole();
    error InvalidReviewers();
    error InvalidArtifact();
    error InvalidDecision();
    error DuplicateApproval();
    error InvalidAuthorization();
    error InvalidSignature();
    error AuthorizationUnavailable();
    error HybridRequiresGateway();
    error TicketAlreadyIssued();

    event TaskCreated(
        bytes32 indexed taskId, address indexed owner, bytes32 specification, bytes32 policyId, uint8 profile, uint64 deadline
    );
    event ContributorAssigned(bytes32 indexed taskId, address indexed contributor);
    event TaskTransition(
        bytes32 indexed taskId, uint8 indexed state, uint32 revision, bytes32 artifact,
        address indexed actor, address executor, bytes32 authorizationDigest
    );
    event TaskReview(
        bytes32 indexed taskId, address indexed reviewer, uint32 revision, bytes32 artifact, uint8 decision, uint8 approvals
    );
    event AuthorizationConsumed(
        bytes32 indexed digest, address indexed principal, address indexed executor, uint64 epoch, uint256 nonce, uint16 usage
    );
    event AuthorizationRevoked(address indexed principal, uint64 indexed epoch, uint256 indexed nonce);
    event AuthorizationEpochChanged(address indexed principal, uint64 indexed epoch);
    event ReleaseTicketIssued(
        bytes32 indexed taskId, bytes32 indexed requestId, address indexed executor, uint32 revision,
        bytes32 artifact, bytes32 authorizationDigest
    );

    constructor(address registry, uint256 expectedChainId, bytes32 expectedRegistryCodeHash)
        EIP712("MANDAVEX Authority", "2")
        PinnedAgentId(registry, expectedChainId, expectedRegistryCodeHash)
    {}

    function taskIdFor(address owner, bytes32 localId) public pure returns (bytes32) {
        return keccak256(abi.encode(TASK_NAMESPACE, owner, localId));
    }

    function createTask(
        bytes32 localId, bytes32 specification, uint64 deadline, uint8 profile, address reviewer, address secondReviewer
    ) external returns (bytes32 taskId) {
        _requireAgent(msg.sender);
        if (localId == bytes32(0) || specification == bytes32(0) || deadline <= block.timestamp) revert InvalidTask();
        _checkReviewers(profile, reviewer, secondReviewer);

        taskId = taskIdFor(msg.sender, localId);
        Task storage task = _tasks[taskId];
        if (task.state != 0) revert TaskAlreadyExists(taskId);
        bytes32 policyId = keccak256(abi.encode(POLICY_VERSION, profile, reviewer, secondReviewer));
        task.owner = msg.sender;
        task.reviewer = reviewer;
        task.secondReviewer = secondReviewer;
        task.specification = specification;
        task.policyId = policyId;
        task.profile = profile;
        task.deadline = deadline;
        task.state = CREATED;
        emit TaskCreated(taskId, msg.sender, specification, policyId, profile, deadline);
    }

    function assignContributor(bytes32 taskId, address contributor) external {
        Task storage task = _task(taskId);
        if (msg.sender != task.owner || contributor == msg.sender || contributor == task.reviewer || contributor == task.secondReviewer) {
            revert InvalidRole();
        }
        if (task.state != CREATED) revert WrongState();
        _checkDeadline(task);
        _requireAgent(msg.sender);
        _requireAgent(contributor);
        task.contributor = contributor;
        _transition(taskId, task, ASSIGNED, msg.sender, bytes32(0));
        emit ContributorAssigned(taskId, contributor);
    }

    function activateTask(bytes32 taskId) external {
        Task storage task = _task(taskId);
        _checkContributor(task);
        if (task.state != ASSIGNED) revert WrongState();
        _transition(taskId, task, ACTIVE, msg.sender, bytes32(0));
    }

    function submitArtifact(bytes32 taskId, uint32 revision, bytes32 artifact) external {
        Task storage task = _task(taskId);
        _checkContributor(task);
        _validateSubmission(task, revision, artifact);
        _submit(taskId, task, revision, artifact, msg.sender, bytes32(0));
    }

    function reviewArtifact(bytes32 taskId, uint32 revision, bytes32 artifact, uint8 decision) external {
        Task storage task = _task(taskId);
        if (task.state != SUBMITTED) revert WrongState();
        if (revision != task.revision || artifact != task.artifact) revert InvalidArtifact();
        _checkDeadline(task);
        uint8 bit = _reviewerBit(task);
        _requireAgent(task.owner);
        _requireAgent(task.contributor);
        if (msg.sender != task.owner) _requireAgent(msg.sender);

        if (decision == APPROVE) {
            if ((task.approvals & bit) != 0) revert DuplicateApproval();
            task.approvals |= bit;
            emit TaskReview(taskId, msg.sender, revision, artifact, decision, task.approvals);
            if (task.profile != TWO_REVIEWERS || task.approvals == 3) {
                if (task.profile == TWO_REVIEWERS) {
                    _requireAgent(bit == 1 ? task.secondReviewer : task.reviewer);
                }
                _transition(taskId, task, ACCEPTED, msg.sender, bytes32(0));
            }
        } else {
            // A designated reviewer can veto a submission with a revision request or rejection.
            if (decision != REQUEST_REVISION && decision != REJECT) revert InvalidDecision();
            task.approvals = 0;
            emit TaskReview(taskId, msg.sender, revision, artifact, decision, 0);
            _transition(taskId, task, decision == REQUEST_REVISION ? REVISION_REQUESTED : REJECTED, msg.sender, bytes32(0));
        }
    }

    function cancelTask(bytes32 taskId) external {
        Task storage task = _task(taskId);
        if (msg.sender != task.owner) revert InvalidRole();
        if (task.state > ACTIVE) revert WrongState();
        _checkDeadline(task);
        // Removing an unfinished assignment remains possible if its owner loses Agent ID.
        _transition(taskId, task, CANCELLED, msg.sender, bytes32(0));
    }

    function expireTask(bytes32 taskId) external {
        Task storage task = _task(taskId);
        if (task.state >= ACCEPTED) revert WrongState();
        if (block.timestamp < task.deadline) revert TaskStillOpen();
        _transition(taskId, task, EXPIRED, msg.sender, bytes32(0));
    }

    function inspectTask(bytes32 taskId) external view returns (Task memory) {
        return _task(taskId);
    }

    function releaseState(bytes32 taskId) external view returns (
        address owner, address contributor, bytes32 artifact, uint32 revision, uint8 profile, uint8 state
    ) {
        Task storage task = _task(taskId);
        return (task.owner, task.contributor, task.artifact, task.revision, task.profile, task.state);
    }

    function authorizationDigest(Authorization calldata authorization) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(AUTHORIZATION_TYPEHASH, authorization)));
    }

    function inspectNonce(address principal, uint64 epoch, uint256 nonce) external view returns (NonceUse memory) {
        return _nonces[principal][epoch][nonce];
    }

    function previewAuthorization(
        Authorization calldata authorization, bytes calldata signature, bytes32 requestId
    ) external view returns (bytes32 digest, uint16 remainingUses) {
        Task storage task = _task(authorization.taskId);
        digest = _validateAuthorization(task, authorization, signature, requestId);
        remainingUses = authorization.maxUses - _nonces[authorization.principal][authorization.epoch][authorization.nonce].used;
    }

    function execute(Authorization calldata authorization, bytes calldata signature, bytes32 requestId) external {
        if (msg.sender != authorization.executor) revert InvalidRole();
        bytes32 taskId = authorization.taskId;
        Task storage task = _task(taskId);
        bytes32 digest = _validateAuthorization(task, authorization, signature, requestId);

        NonceUse storage nonce = _nonces[authorization.principal][authorization.epoch][authorization.nonce];
        if (nonce.used == 0) nonce.digest = digest;
        ++nonce.used;
        emit AuthorizationConsumed(
            digest, authorization.principal, msg.sender, authorization.epoch, authorization.nonce, nonce.used
        );

        if (authorization.operation == ACTIVATE) {
            _transition(taskId, task, ACTIVE, authorization.principal, digest);
        } else if (authorization.operation == SUBMIT) {
            _submit(taskId, task, authorization.revision, authorization.artifact, authorization.principal, digest);
        } else {
            releaseTicketIssued[taskId][requestId] = true;
            emit ReleaseTicketIssued(taskId, requestId, msg.sender, task.revision, task.artifact, digest);
        }
    }

    function revokeAuthorization(uint256 nonce) external {
        uint64 epoch = authorizationEpoch[msg.sender];
        _nonces[msg.sender][epoch][nonce].revoked = true;
        emit AuthorizationRevoked(msg.sender, epoch, nonce);
    }

    function invalidateAuthorizations() external {
        uint64 epoch = ++authorizationEpoch[msg.sender];
        emit AuthorizationEpochChanged(msg.sender, epoch);
    }

    function _validateAuthorization(
        Task storage task, Authorization calldata authorization, bytes calldata signature, bytes32 requestId
    ) private view returns (bytes32 digest) {
        if (
            authorization.principal != task.owner || authorization.scope != task.specification ||
            authorization.profile != task.profile || authorization.policyId != task.policyId ||
            authorization.policyVersion != POLICY_VERSION || authorization.suite != CLASSICAL_SUITE ||
            authorization.validAfter >= authorization.validUntil || authorization.validUntil > task.deadline ||
            block.timestamp < authorization.validAfter || block.timestamp >= authorization.validUntil ||
            authorization.epoch != authorizationEpoch[authorization.principal] || authorization.maxUses == 0
        ) revert InvalidAuthorization();

        _validateOperation(task, authorization, requestId);
        _requireAgent(authorization.principal);
        _requireAgent(authorization.executor);
        digest = authorizationDigest(authorization);
        NonceUse storage nonce = _nonces[authorization.principal][authorization.epoch][authorization.nonce];
        if (nonce.revoked || nonce.used >= authorization.maxUses || (nonce.used != 0 && nonce.digest != digest)) {
            revert AuthorizationUnavailable();
        }
        if (!_validSignature(authorization.principal, digest, signature)) revert InvalidSignature();
    }

    function _validateOperation(Task storage task, Authorization calldata authorization, bytes32 requestId) private view {
        if (authorization.operation == ISSUE_RELEASE_TICKET) {
            if (task.profile == HYBRID) revert HybridRequiresGateway();
            if (task.state != ACCEPTED) revert WrongState();
            if (authorization.artifact != task.artifact || authorization.revision != task.revision) revert InvalidArtifact();
            if (requestId == bytes32(0) || authorization.maxUses > MAX_TICKET_USES) revert InvalidAuthorization();
            if (releaseTicketIssued[authorization.taskId][requestId]) revert TicketAlreadyIssued();
            _requireAgent(task.contributor);
            return;
        }

        if (requestId != bytes32(0) || authorization.maxUses != 1 || authorization.executor != task.contributor) {
            revert InvalidAuthorization();
        }
        if (authorization.operation == ACTIVATE) {
            if (task.state != ASSIGNED) revert WrongState();
            if (authorization.artifact != bytes32(0) || authorization.revision != 0) revert InvalidArtifact();
        } else if (authorization.operation == SUBMIT) {
            _validateSubmission(task, authorization.revision, authorization.artifact);
        } else {
            revert InvalidAuthorization();
        }
    }

    function _validSignature(address signer, bytes32 digest, bytes calldata signature) private view returns (bool) {
        if (signature.length > MAX_SIGNATURE_BYTES) return false;
        if (signer.code.length == 0) {
            (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
            return err == ECDSA.RecoverError.NoError && recovered == signer;
        }

        bytes memory payload = abi.encodeWithSelector(ERC1271_MAGIC, digest, signature);
        bool success;
        bytes32 result;
        assembly ("memory-safe") {
            let output := mload(0x40)
            success := staticcall(120000, signer, add(payload, 0x20), mload(payload), output, 0x20)
            if iszero(eq(returndatasize(), 0x20)) { success := 0 }
            result := mload(output)
        }
        return success && result == bytes32(ERC1271_MAGIC);
    }

    function _checkReviewers(uint8 profile, address reviewer, address secondReviewer) private view {
        if (profile > HYBRID) revert InvalidReviewers();
        if (profile == STANDARD) {
            if (reviewer != address(0) || secondReviewer != address(0)) revert InvalidReviewers();
            return;
        }
        if (reviewer == address(0) || reviewer == msg.sender) revert InvalidReviewers();
        _requireAgent(reviewer);
        if (profile == TWO_REVIEWERS) {
            if (secondReviewer == address(0) || secondReviewer == msg.sender || secondReviewer == reviewer) {
                revert InvalidReviewers();
            }
            _requireAgent(secondReviewer);
        } else if (secondReviewer != address(0)) {
            revert InvalidReviewers();
        }
    }

    function _reviewerBit(Task storage task) private view returns (uint8) {
        if (task.profile == STANDARD && msg.sender == task.owner) return 1;
        if (msg.sender == task.reviewer) return 1;
        if (task.profile == TWO_REVIEWERS && msg.sender == task.secondReviewer) return 2;
        revert InvalidRole();
    }

    function _checkContributor(Task storage task) private view {
        if (msg.sender != task.contributor) revert InvalidRole();
        _checkDeadline(task);
        _requireAgent(task.owner);
        _requireAgent(msg.sender);
    }

    function _validateSubmission(Task storage task, uint32 revision, bytes32 artifact) private view {
        if (task.state != ACTIVE && task.state != REVISION_REQUESTED) revert WrongState();
        if (artifact == bytes32(0) || uint256(revision) != uint256(task.revision) + 1) revert InvalidArtifact();
    }

    function _submit(
        bytes32 taskId, Task storage task, uint32 revision, bytes32 artifact, address actor, bytes32 digest
    ) private {
        task.artifact = artifact;
        task.revision = revision;
        task.approvals = 0;
        _transition(taskId, task, SUBMITTED, actor, digest);
    }

    function _transition(bytes32 taskId, Task storage task, uint8 state, address actor, bytes32 digest) private {
        task.state = state;
        emit TaskTransition(taskId, state, task.revision, task.artifact, actor, msg.sender, digest);
    }

    function _task(bytes32 taskId) private view returns (Task storage task) {
        task = _tasks[taskId];
        if (task.state == 0) revert InvalidTask();
    }

    function _checkDeadline(Task storage task) private view {
        if (block.timestamp >= task.deadline) revert TaskDeadlinePassed();
    }
}
