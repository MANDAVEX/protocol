// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

contract MockAgentIdV2 {
    mapping(address => uint256) public balances;
    uint8 public mode;

    function setBalance(address account, uint256 balance) external {
        balances[account] = balance;
    }

    function setMode(uint8 nextMode) external {
        mode = nextMode;
    }

    function balanceOf(address account) external view returns (uint256 result) {
        if (mode == 1) revert();
        if (mode == 2) {
            assembly ("memory-safe") {
                mstore(0, 1)
                mstore(32, 2)
                return(0, 64)
            }
        }
        result = balances[account];
    }
}

contract MockERC1271V2 {
    address public immutable signer;
    uint8 public mode;

    constructor(address expectedSigner) {
        signer = expectedSigner;
    }

    function setMode(uint8 nextMode) external {
        require(msg.sender == signer);
        mode = nextMode;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        if (mode == 1) revert();
        if (mode == 2) {
            assembly ("memory-safe") {
                mstore(0, shl(224, 0x1626ba7e))
                mstore(32, 1)
                return(0, 64)
            }
        }
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        return err == ECDSA.RecoverError.NoError && recovered == signer ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }

    function callAsWallet(address destination, bytes calldata callData) external returns (bytes memory) {
        require(msg.sender == signer);
        (bool success, bytes memory result) = destination.call(callData);
        if (!success) {
            assembly ("memory-safe") { revert(add(result, 32), mload(result)) }
        }
        return result;
    }
}
