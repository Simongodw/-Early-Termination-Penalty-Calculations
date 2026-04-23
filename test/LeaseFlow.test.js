const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("LeaseFlow - Early Termination Penalty Calculations", function () {
    let leaseFlow;
    let lessor, lessee, other;
    let paymentToken;
    
    const SECURITY_DEPOSIT = ethers.utils.parseEther("1.0"); // 1 ETH
    const MONTHLY_RENT = ethers.utils.parseEther("0.1"); // 0.1 ETH per month
    const LEASE_DURATION = 365 * 24 * 60 * 60; // 1 year in seconds
    
    beforeEach(async function () {
        [lessor, lessee, other] = await ethers.getSigners();
        
        // Deploy mock ERC20 token for testing
        const MockERC20 = await ethers.getContractFactory("MockERC20");
        paymentToken = await MockERC20.deploy("Test Token", "TEST");
        await paymentToken.deployed();
        
        // Deploy LeaseFlow contract
        const LeaseFlow = await ethers.getContractFactory("LeaseFlow");
        leaseFlow = await LeaseFlow.deploy();
        await leaseFlow.deployed();
        
        // Mint tokens to lessee for testing
        await paymentToken.mint(lessee.address, ethers.utils.parseEther("10"));
    });
    
    describe("Lease Creation", function () {
        it("Should create a lease with percentage-based early termination fee", async function () {
            const earlyTerminationFeeBps = 1000; // 10%
            
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero, // ETH
                SECURITY_DEPOSIT,
                MONTHLY_RENT,
                LEASE_DURATION,
                true, // usePercentage
                earlyTerminationFeeBps,
                0 // fixedPenalty
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            const lease = await leaseFlow.getLease(leaseId);
            
            expect(lease.lessor).to.equal(lessor.address);
            expect(lease.lessee).to.equal(lessee.address);
            expect(lease.securityDeposit).to.equal(SECURITY_DEPOSIT);
            expect(lease.monthlyRent).to.equal(MONTHLY_RENT);
            expect(lease.leaseDuration).to.equal(LEASE_DURATION);
            expect(lease.earlyTerminationFee.usePercentage).to.be.true;
            expect(lease.earlyTerminationFee.earlyTerminationFeeBps).to.equal(earlyTerminationFeeBps);
            expect(lease.isActive).to.be.true;
        });
        
        it("Should create a lease with fixed penalty", async function () {
            const fixedPenalty = ethers.utils.parseEther("0.5"); // 0.5 ETH
            
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                paymentToken.address,
                SECURITY_DEPOSIT,
                MONTHLY_RENT,
                LEASE_DURATION,
                false, // usePercentage
                0, // earlyTerminationFeeBps
                fixedPenalty
            );
            
            const receipt = await tx.wait();
            const leaseId = receipt.events[0].args.leaseId;
            
            const lease = await leaseFlow.getLease(leaseId);
            
            expect(lease.earlyTerminationFee.usePercentage).to.be.false;
            expect(lease.earlyTerminationFee.fixedPenalty).to.equal(fixedPenalty);
            expect(lease.paymentToken).to.equal(paymentToken.address);
        });
    });
    
    describe("Early Termination - Percentage-Based Penalties", function () {
        let leaseId;
        const earlyTerminationFeeBps = 2000; // 20%
        
        beforeEach(async function () {
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                SECURITY_DEPOSIT,
                MONTHLY_RENT,
                LEASE_DURATION,
                true,
                earlyTerminationFeeBps,
                0
            );
            
            const receipt = await tx.wait();
            leaseId = receipt.events[0].args.leaseId;
            
            // Approve contract to spend tokens if using ERC20
            if (await leaseFlow.getLease(leaseId).then(l => l.paymentToken) !== ethers.constants.AddressZero) {
                await paymentToken.connect(lessee).approve(leaseFlow.address, SECURITY_DEPOSIT);
            }
        });
        
        it("Should calculate correct penalty at 10% completion", async function () {
            // Fast forward to 10% of lease duration
            const tenPercentDuration = Math.floor(LEASE_DURATION * 0.1);
            await ethers.provider.send("evm_increaseTime", [tenPercentDuration]);
            await ethers.provider.send("evm_mine");
            
            const penalty = await leaseFlow.calculatePenalty(leaseId);
            
            // Expected: 90% remaining * 20% penalty = 18% of total lease value
            const totalLeaseValue = MONTHLY_RENT.mul(12); // 12 months
            const expectedPenalty = totalLeaseValue.mul(90).mul(earlyTerminationFeeBps).div(10000).div(100);
            
            expect(penalty).to.equal(expectedPenalty);
        });
        
        it("Should calculate correct penalty at 50% completion", async function () {
            // Fast forward to 50% of lease duration
            const fiftyPercentDuration = Math.floor(LEASE_DURATION * 0.5);
            await ethers.provider.send("evm_increaseTime", [fiftyPercentDuration]);
            await ethers.provider.send("evm_mine");
            
            const penalty = await leaseFlow.calculatePenalty(leaseId);
            
            // Expected: 50% remaining * 20% penalty = 10% of total lease value
            const totalLeaseValue = MONTHLY_RENT.mul(12);
            const expectedPenalty = totalLeaseValue.mul(50).mul(earlyTerminationFeeBps).div(10000).div(100);
            
            expect(penalty).to.equal(expectedPenalty);
        });
        
        it("Should calculate correct penalty at 90% completion", async function () {
            // Fast forward to 90% of lease duration
            const ninetyPercentDuration = Math.floor(LEASE_DURATION * 0.9);
            await ethers.provider.send("evm_increaseTime", [ninetyPercentDuration]);
            await ethers.provider.send("evm_mine");
            
            const penalty = await leaseFlow.calculatePenalty(leaseId);
            
            // Expected: 10% remaining * 20% penalty = 2% of total lease value
            const totalLeaseValue = MONTHLY_RENT.mul(12);
            const expectedPenalty = totalLeaseValue.mul(10).mul(earlyTerminationFeeBps).div(10000).div(100);
            
            expect(penalty).to.equal(expectedPenalty);
        });
        
        it("Should execute early termination with penalty less than security deposit", async function () {
            // Fast forward to 50% completion
            const fiftyPercentDuration = Math.floor(LEASE_DURATION * 0.5);
            await ethers.provider.send("evm_increaseTime", [fiftyPercentDuration]);
            await ethers.provider.send("evm_mine");
            
            const initialLessorBalance = await ethers.provider.getBalance(lessor.address);
            const initialLesseeBalance = await ethers.provider.getBalance(lessee.address);
            
            const tx = await leaseFlow.connect(lessee).execute_early_termination(leaseId);
            const receipt = await tx.wait();
            
            // Calculate gas costs
            const gasUsed = receipt.gasUsed.mul(receipt.effectiveGasPrice);
            
            // Check events
            const terminationEvent = receipt.events.find(e => e.event === "EarlyTerminationExecuted");
            expect(terminationEvent).to.not.be.undefined;
            expect(terminationEvent.args.leaseId).to.equal(leaseId);
            expect(terminationEvent.args.defaulted).to.be.false;
            
            const penaltyEvent = receipt.events.find(e => e.event === "PenaltyPaid");
            expect(penaltyEvent).to.not.be.undefined;
            
            const refundEvent = receipt.events.find(e => e.event === "SecurityDepositRefunded");
            expect(refundEvent).to.not.be.undefined;
            
            // Verify lease status
            const lease = await leaseFlow.getLease(leaseId);
            expect(lease.isEarlyTerminated).to.be.true;
            expect(lease.isActive).to.be.false;
            
            // Verify balances (penalty paid to lessor, refund to lessee)
            const finalLessorBalance = await ethers.provider.getBalance(lessor.address);
            const finalLesseeBalance = await ethers.provider.getBalance(lessee.address);
            
            expect(finalLessorBalance).to.equal(initialLessorBalance.add(penaltyEvent.args.penaltyAmount));
            expect(finalLesseeBalance).to.equal(
                initialLesseeBalance.sub(gasUsed).add(refundEvent.args.refundAmount)
            );
        });
    });
    
    describe("Early Termination - Fixed Penalties", function () {
        let leaseId;
        const fixedPenalty = ethers.utils.parseEther("0.3"); // 0.3 ETH
        
        beforeEach(async function () {
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                SECURITY_DEPOSIT,
                MONTHLY_RENT,
                LEASE_DURATION,
                false,
                0,
                fixedPenalty
            );
            
            const receipt = await tx.wait();
            leaseId = receipt.events[0].args.leaseId;
        });
        
        it("Should calculate correct fixed penalty regardless of completion", async function () {
            // Test at different completion points
            const testPoints = [0.1, 0.5, 0.9];
            
            for (const completion of testPoints) {
                // Reset time for each test
                await ethers.provider.send("evm_setNextBlockTimestamp", [Math.floor(Date.now() / 1000)]);
                
                const duration = Math.floor(LEASE_DURATION * completion);
                await ethers.provider.send("evm_increaseTime", [duration]);
                await ethers.provider.send("evm_mine");
                
                const penalty = await leaseFlow.calculatePenalty(leaseId);
                expect(penalty).to.equal(fixedPenalty);
            }
        });
    });
    
    describe("Default Scenarios", function () {
        let leaseId;
        const highPenaltyBps = 15000; // 150% - will cause default
        
        beforeEach(async function () {
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                SECURITY_DEPOSIT,
                MONTHLY_RENT,
                LEASE_DURATION,
                true,
                highPenaltyBps,
                0
            );
            
            const receipt = await tx.wait();
            leaseId = receipt.events[0].args.leaseId;
        });
        
        it("Should handle default when penalty exceeds security deposit", async function () {
            // Fast forward to 50% completion
            const fiftyPercentDuration = Math.floor(LEASE_DURATION * 0.5);
            await ethers.provider.send("evm_increaseTime", [fiftyPercentDuration]);
            await ethers.provider.send("evm_mine");
            
            const initialLessorBalance = await ethers.provider.getBalance(lessor.address);
            
            const tx = await leaseFlow.connect(lessee).execute_early_termination(leaseId);
            const receipt = await tx.wait();
            
            // Check events
            const terminationEvent = receipt.events.find(e => e.event === "EarlyTerminationExecuted");
            expect(terminationEvent.args.defaulted).to.be.true;
            
            const defaultEvent = receipt.events.find(e => e.event === "LesseeDefaulted");
            expect(defaultEvent).to.not.be.undefined;
            expect(defaultEvent.args.lessee).to.equal(lessee.address);
            
            // Verify lessee is marked as defaulted
            expect(await leaseFlow.isDefaultedLessee(lessee.address)).to.be.true;
            
            const defaultedBalance = await leaseFlow.getDefaultedBalance(lessee.address);
            expect(defaultedBalance).to.be.gt(0);
            
            // Verify lessor received entire security deposit
            const finalLessorBalance = await ethers.provider.getBalance(lessor.address);
            expect(finalLessorBalance).to.equal(initialLessorBalance.add(SECURITY_DEPOSIT));
            
            // Verify lease status
            const lease = await leaseFlow.getLease(leaseId);
            expect(lease.isEarlyTerminated).to.be.true;
            expect(lease.isActive).to.be.false;
        });
    });
    
    describe("Access Control", function () {
        let leaseId;
        
        beforeEach(async function () {
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                ethers.constants.AddressZero,
                SECURITY_DEPOSIT,
                MONTHLY_RENT,
                LEASE_DURATION,
                true,
                1000,
                0
            );
            
            const receipt = await tx.wait();
            leaseId = receipt.events[0].args.leaseId;
        });
        
        it("Should only allow lessee to execute early termination", async function () {
            await expect(
                leaseFlow.connect(other).execute_early_termination(leaseId)
            ).to.be.revertedWith("LeaseFlow: Caller is not the lessee");
            
            await expect(
                leaseFlow.connect(lessor).execute_early_termination(leaseId)
            ).to.be.revertedWith("LeaseFlow: Caller is not the lessee");
        });
        
        it("Should not allow termination of non-existent lease", async function () {
            await expect(
                leaseFlow.connect(lessee).execute_early_termination(999)
            ).to.be.revertedWith("LeaseFlow: Lease does not exist");
        });
        
        it("Should not allow termination of already terminated lease", async function () {
            await leaseFlow.connect(lessee).execute_early_termination(leaseId);
            
            await expect(
                leaseFlow.connect(lessee).execute_early_termination(leaseId)
            ).to.be.revertedWith("LeaseFlow: Lease already terminated");
        });
    });
    
    describe("Edge Cases", function () {
        it("Should handle zero duration lease", async function () {
            await expect(
                leaseFlow.connect(lessor).createLease(
                    lessee.address,
                    ethers.constants.AddressZero,
                    SECURITY_DEPOSIT,
                    MONTHLY_RENT,
                    0,
                    true,
                    1000,
                    0
                )
            ).to.be.revertedWith("LeaseFlow: Lease duration must be > 0");
        });
        
        it("Should handle zero security deposit", async function () {
            await expect(
                leaseFlow.connect(lessor).createLease(
                    lessee.address,
                    ethers.constants.AddressZero,
                    0,
                    MONTHLY_RENT,
                    LEASE_DURATION,
                    true,
                    1000,
                    0
                )
            ).to.be.revertedWith("LeaseFlow: Security deposit must be > 0");
        });
        
        it("Should handle invalid BPS values", async function () {
            // BPS > 10000
            await expect(
                leaseFlow.connect(lessor).createLease(
                    lessee.address,
                    ethers.constants.AddressZero,
                    SECURITY_DEPOSIT,
                    MONTHLY_RENT,
                    LEASE_DURATION,
                    true,
                    15000, // 150%
                    0
                )
            ).to.be.revertedWith("LeaseFlow: Invalid early termination fee bps");
            
            // BPS = 0 for percentage-based
            await expect(
                leaseFlow.connect(lessor).createLease(
                    lessee.address,
                    ethers.constants.AddressZero,
                    SECURITY_DEPOSIT,
                    MONTHLY_RENT,
                    LEASE_DURATION,
                    true,
                    0,
                    0
                )
            ).to.be.revertedWith("LeaseFlow: Invalid early termination fee bps");
        });
    });
    
    describe("ERC20 Token Support", function () {
        let leaseId;
        
        beforeEach(async function () {
            const tx = await leaseFlow.connect(lessor).createLease(
                lessee.address,
                paymentToken.address,
                SECURITY_DEPOSIT,
                MONTHLY_RENT,
                LEASE_DURATION,
                true,
                1000,
                0
            );
            
            const receipt = await tx.wait();
            leaseId = receipt.events[0].args.leaseId;
            
            // Approve contract to spend tokens
            await paymentToken.connect(lessee).approve(leaseFlow.address, SECURITY_DEPOSIT);
        });
        
        it("Should handle ERC20 token payments correctly", async function () {
            const initialLessorTokenBalance = await paymentToken.balanceOf(lessor.address);
            const initialLesseeTokenBalance = await paymentToken.balanceOf(lessee.address);
            
            const tx = await leaseFlow.connect(lessee).execute_early_termination(leaseId);
            const receipt = await tx.wait();
            
            const penaltyEvent = receipt.events.find(e => e.event === "PenaltyPaid");
            const refundEvent = receipt.events.find(e => e.event === "SecurityDepositRefunded");
            
            // Verify token balances
            const finalLessorTokenBalance = await paymentToken.balanceOf(lessor.address);
            const finalLesseeTokenBalance = await paymentToken.balanceOf(lessee.address);
            
            expect(finalLessorTokenBalance).to.equal(
                initialLessorTokenBalance.add(penaltyEvent.args.penaltyAmount)
            );
            expect(finalLesseeTokenBalance).to.equal(
                initialLesseeTokenBalance.add(refundEvent.args.refundAmount)
            );
        });
    });
});
