// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;

/// @notice Agent ID checks fail closed on chain, runtime code, call, and return-data violations.
abstract contract PinnedAgentId {
    address public constant BSC_AGENT_ID = 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F;
    bytes32 public constant BSC_AGENT_ID_CODE_HASH =
        0xc4006e6e6ffaaf6996116617392beabe4f5f0a0795841322f91c2ceac34d6ace;

    address public immutable agentId;
    bytes32 public immutable registryCodeHash;
    uint256 public immutable deploymentChainId;

    error InvalidRegistryConfiguration();
    error AgentIdRequired(address account);

    constructor(address registry, uint256 expectedChainId, bytes32 expectedRegistryCodeHash) {
        if (
            block.chainid != expectedChainId || registry.code.length == 0 ||
            registry.codehash != expectedRegistryCodeHash ||
            (expectedChainId == 56 && (registry != BSC_AGENT_ID || expectedRegistryCodeHash != BSC_AGENT_ID_CODE_HASH))
        ) revert InvalidRegistryConfiguration();
        agentId = registry;
        registryCodeHash = expectedRegistryCodeHash;
        deploymentChainId = expectedChainId;
    }

    function hasAgentId(address account) public view returns (bool) {
        address registry = agentId;
        if (
            account == address(0) || block.chainid != deploymentChainId || registry.codehash != registryCodeHash
        ) return false;

        bytes memory payload = abi.encodeWithSelector(0x70a08231, account);
        bool success;
        uint256 holderBalance;
        // A hostile or incompatible registry cannot copy oversized return data or exhaust all gas.
        assembly ("memory-safe") {
            let output := mload(0x40)
            success := staticcall(100000, registry, add(payload, 0x20), mload(payload), output, 0x20)
            if iszero(eq(returndatasize(), 0x20)) { success := 0 }
            holderBalance := mload(output)
        }
        return success && holderBalance != 0;
    }

    function _requireAgent(address account) internal view {
        if (!hasAgentId(account)) revert AgentIdRequired(account);
    }
}
