// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {MandavexGuard} from "../../contracts/src/MandavexGuard.sol";

interface SymbolicVm {
    function prank(address) external;
    function warp(uint256) external;
}

contract SymbolicRegistry {
    function balanceOf(address account) external pure returns (uint256) {
        return account == address(0xBEEF) ? 0 : 1;
    }
}

contract MandavexGuardSymbolicTest {
    SymbolicVm private constant vm = SymbolicVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant BLOCK_TIME = 172800;
    MandavexGuard private guard;

    function setUp() public {
        guard = new MandavexGuard(address(new SymbolicRegistry()));
        vm.warp(BLOCK_TIME);
    }

    function check_signedWindowBoundaries(uint64 validAfter, uint64 expiry, uint32 maxUses) public {
        bytes memory payload = bytes("scope");
        MandavexGuard.Mandate memory mandate = MandavexGuard.Mandate(
            address(this), address(this), keccak256("MANDAVEX_DEMO_INCREMENT_V1"), keccak256(payload),
            validAfter, expiry, 1, maxUses
        );
        bytes4 expectedError = MandavexGuard.InvalidSignature.selector;
        if (maxUses == 0 || expiry <= validAfter || uint256(expiry) - uint256(validAfter) > 1 days) {
            expectedError = MandavexGuard.InvalidMandate.selector;
        } else if (BLOCK_TIME < validAfter || BLOCK_TIME >= expiry) {
            expectedError = MandavexGuard.InvalidTime.selector;
        }
        try guard.execute(mandate, payload, "") returns (bytes32) {
            assert(false);
        } catch (bytes memory reason) {
            assert(bytes4(reason) == expectedError);
        }
        assert(guard.demoCounter() == 0);
        assert(guard.nonceMandate(address(this), 1) == bytes32(0));
    }

    function check_nonHolderCannotConsume(uint256 nonce) public {
        address nonHolder = address(0xBEEF);
        bytes memory payload = bytes("scope");
        MandavexGuard.Mandate memory mandate = MandavexGuard.Mandate(
            address(this), nonHolder, keccak256("MANDAVEX_DEMO_INCREMENT_V1"), keccak256(payload),
            uint64(BLOCK_TIME), uint64(BLOCK_TIME + 10), nonce, 1
        );
        vm.prank(nonHolder);
        try guard.execute(mandate, payload, "") returns (bytes32) {
            assert(false);
        } catch (bytes memory reason) {
            assert(bytes4(reason) == MandavexGuard.InvalidIdentity.selector);
        }
        assert(guard.demoCounter() == 0);
        assert(guard.nonceMandate(address(this), nonce) == bytes32(0));
    }
}
