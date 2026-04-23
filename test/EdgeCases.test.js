const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("LeaseFlow - Edge Cases and Security Tests", function () {
    let leaseFlow;
    let lessor, lessee, attacker;
    
    beforeEach(async function () {
        [lessor, lessee, attacker] = await ethers.getSigners();
        
        const LeaseFlow = await ethers.getContractFactory("LeaseFlow");
        leaseFlow = await LeaseFlow.deploy();
        await leaseFlow.deployed();
    });
    
    describe("Reentrancy Protection", function () {
        it("Should prevent reentrancy attacks on early termination", async function () {
            // Deploy malicious contract
            const MaliciousContract = await ethers.getContractFactory("MaliciousLessee");
            const maliciousContract = await MaliciousContract.deploy(leaseFlow.address);
            await maliciousContract.deployed();
            
            // Create lease with malicious contract as lessee
            const securityDeposit = ethers.utils.parseEther("1.0");
            const tx = await leaseFlow.connect(lessor).createLease(
                maliciousContract.address,
                ethers.constants.AddressZero,
                securityDeposit,
                ethers.utils.parseEther("0.1"),
                365 * 24 * 60 * 60,
                true,
                1000,
                0,
                { value: securityDeposit }
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            // Attempt reentrancy attack
            await expect(
                maliciousContract.attemptReentrancy(leaseId)
            ).to.be.revertedWith("ReentrancyGuard: reentrant call");
        });
    });
    
    describe("Integer Overflow Protection", function () {
        it("Should handle large numbers without overflow", async function () {
            const largeDeposit = ethers.utils.parseEther("1000000"); // 1M ETH
            const largeRent = ethers.utils.parseEther("100000"); // 100K ETH per month
            const longDuration = 100 * 365 * 24 * 60 * 60; // 100 years
            
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                largeDeposit,
                largeRent,
                longDuration,
                true,
                1000, // 10%
                0,
                { value: largeDeposit }
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            // Calculate penalty - should not overflow
            const penalty = await leaseFlow.calculatePenalty(leaseId);
            expect(penalty).to.be.gt(0);
            
            // Execute termination - should complete without overflow
            await expect(
                leaseFlow.connect(lessee).execute_early_termination(leaseId)
            ).to.not.be.reverted;
        });
    });
    
    describe("Time Manipulation Resistance", function () {
        it("Should handle edge cases with timestamp manipulation", async function () {
            const securityDeposit = ethers.utils.parseEther("1.0");
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                securityDeposit,
                ethers.utils.parseEther("0.1"),
                365 * 24 * 60 * 60,
                true,
                1000,
                0,
                { value: securityDeposit }
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            // Test with very large timestamp
            const futureTimestamp = 2**32 - 1; // Max uint32
            await ethers.provider.send("evm_setNextBlockTimestamp", [futureTimestamp]);
            await ethers.provider.send("evm_mine");
            
            // Should still calculate penalty correctly
            const penalty = await leaseFlow.calculatePenalty(leaseId);
            expect(penalty).to.be.gte(0);
        });
    });
    
    describe("Gas Optimization Tests", function () {
        it("Should execute early termination within reasonable gas limits", async function () {
            const securityDeposit = ethers.utils.parseEther("1.0");
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                securityDeposit,
                ethers.utils.parseEther("0.1"),
                365 * 24 * 60 * 60,
                true,
                1000,
                0,
                { value: securityDeposit }
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            // Measure gas consumption
            const tx2 = await leaseFlow.connect(lessee).execute_early_termination(leaseId);
            const receipt2 = await tx2.wait();
            
            // Should use less than 200k gas
            expect(receipt2.gasUsed).to.be.lt(200000);
        });
    });
    
    describe("State Consistency", function () {
        it("Should maintain consistent state after failed operations", async function () {
            const securityDeposit = ethers.utils.parseEther("1.0");
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                securityDeposit,
                ethers.utils.parseEther("0.1"),
                365 * 24 * 60 * 60,
                true,
                1000,
                0,
                { value: securityDeposit }
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            // Attempt termination by wrong user (should fail)
            await expect(
                leaseFlow.connect(attacker).execute_early_termination(leaseId)
            ).to.be.reverted;
            
            // Verify state is unchanged
            const lease = await leaseFlow.getLease(leaseId);
            expect(lease.isActive).to.be.true;
            expect(lease.isEarlyTerminated).to.be.false;
            expect(await leaseFlow.totalActiveLeases()).to.equal(1);
        });
    });
    
    describe("Zero Address Protection", function () {
        it("Should prevent creation of lease with zero addresses", async function () {
            await expect(
                leaseFlow.connect(lessor).createLease(
                    ethers.constants.AddressZero,
                    ethers.constants.AddressZero,
                    ethers.utils.parseEther("1.0"),
                    ethers.utils.parseEther("0.1"),
                    365 * 24 * 60 * 60,
                    true,
                    1000,
                    0
                )
            ).to.be.revertedWith("LeaseFlow: Invalid lessee address");
        });
        
        it("Should prevent self-leasing", async function () {
            await expect(
                leaseFlow.connect(lessor).createLease(
                    lessor.address,
                    ethers.constants.AddressZero,
                    ethers.utils.parseEther("1.0"),
                    ethers.utils.parseEther("0.1"),
                    365 * 24 * 60 * 60,
                    true,
                    1000,
                    0
                )
            ).to.be.revertedWith("LeaseFlow: Cannot lease to yourself");
        });
    });
    
    describe("Emergency Functions", function () {
        it("Should allow owner to clear defaulted status", async function () {
            // Create lease with high penalty to force default
            const securityDeposit = ethers.utils.parseEther("0.1");
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                securityDeposit,
                ethers.utils.parseEther("0.1"),
                365 * 24 * 60 * 60,
                true,
                50000, // 500% penalty - will cause default
                0,
                { value: securityDeposit }
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            // Execute early termination to trigger default
            await leaseFlow.connect(lessee).execute_early_termination(leaseId);
            
            // Verify lessee is defaulted
            expect(await leaseFlow.isDefaultedLessee(lessee.address)).to.be.true;
            
            // Clear default status
            await leaseFlow.clearDefaultedStatus(lessee.address);
            
            // Verify status is cleared
            expect(await leaseFlow.isDefaultedLessee(lessee.address)).to.be.false;
            expect(await leaseFlow.getDefaultedBalance(lessee.address)).to.equal(0);
        });
        
        it("Should only allow owner to clear defaulted status", async function () {
            await expect(
                leaseFlow.connect(lessee).clearDefaultedStatus(lessee.address)
            ).to.be.revertedWith("Ownable: caller is not the owner");
        });
    });
});
