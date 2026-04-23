const { ethers } = require("hardhat");

async function main() {
    console.log("Deploying LeaseFlow Protocol contracts...");
    
    // Get the deployer account
    const [deployer] = await ethers.getSigners();
    console.log("Deploying contracts with the account:", deployer.address);
    console.log("Account balance:", (await deployer.getBalance()).toString());
    
    // Deploy LeaseFlow contract
    const LeaseFlow = await ethers.getContractFactory("LeaseFlow");
    const leaseFlow = await LeaseFlow.deploy();
    
    await leaseFlow.deployed();
    
    console.log("LeaseFlow deployed to:", leaseFlow.address);
    
    // Deploy MockERC20 for testing (optional)
    const MockERC20 = await ethers.getContractFactory("MockERC20");
    const mockToken = await MockERC20.deploy("LeaseFlow Test Token", "LFT", 18);
    
    await mockToken.deployed();
    
    console.log("MockERC20 deployed to:", mockToken.address);
    
    // Save deployment addresses to a file
    const deploymentInfo = {
        network: hre.network.name,
        deployer: deployer.address,
        timestamp: new Date().toISOString(),
        contracts: {
            LeaseFlow: leaseFlow.address,
            MockERC20: mockToken.address
        }
    };
    
    const fs = require("fs");
    fs.writeFileSync(
        `deployments/${hre.network.name}.json`,
        JSON.stringify(deploymentInfo, null, 2)
    );
    
    console.log("Deployment information saved to deployments/" + hre.network.name + ".json");
    
    // Example lease creation (for testing)
    console.log("\nExample lease creation...");
    
    const sampleLease = await leaseFlow.createLease(
        "0x1234567890123456789012345678901234567890", // Sample lessee address
        ethers.constants.AddressZero, // ETH
        ethers.utils.parseEther("1.0"), // 1 ETH security deposit
        ethers.utils.parseEther("0.1"), // 0.1 ETH monthly rent
        365 * 24 * 60 * 60, // 1 year
        true, // Use percentage-based fee
        1000, // 10% early termination fee
        0 // Fixed penalty (not used)
    );
    
    await sampleLease.wait();
    console.log("Sample lease created successfully!");
    
    console.log("\nDeployment completed successfully!");
    console.log("LeaseFlow Protocol is ready for use.");
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
