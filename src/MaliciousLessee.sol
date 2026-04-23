// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "./LeaseFlow.sol";

/**
 * @title MaliciousLessee
 * @dev Malicious contract to test reentrancy protection
 */
contract MaliciousLessee {
    LeaseFlow public leaseFlow;
    uint256 public leaseId;
    bool public attacking;
    uint256 public attackCount;
    
    constructor(address _leaseFlowAddress) {
        leaseFlow = LeaseFlow(_leaseFlowAddress);
        attacking = false;
        attackCount = 0;
    }
    
    /**
     * @dev Receive function to accept ETH
     */
    receive() external payable {
        if (attacking && attackCount < 3) {
            attackCount++;
            // Attempt reentrancy
            leaseFlow.execute_early_termination(leaseId);
        }
    }
    
    /**
     * @dev Attempt reentrancy attack
     */
    function attemptReentrancy(uint256 _leaseId) external {
        leaseId = _leaseId;
        attacking = true;
        attackCount = 0;
        
        leaseFlow.execute_early_termination(_leaseId);
        
        attacking = false;
    }
    
    /**
     * @dev Fallback function
     */
    fallback() external payable {
        if (attacking && attackCount < 3) {
            attackCount++;
            // Attempt reentrancy
            leaseFlow.execute_early_termination(leaseId);
        }
    }
}
