# LeaseFlow Protocol - Early Termination Penalty Calculations

## Overview

This repository implements the LeaseFlow Protocol smart contracts with comprehensive early termination penalty calculations, addressing issue #97. The protocol provides a decentralized solution for managing lease agreements with built-in protection for lessors against sudden revenue loss when lessees terminate contracts prematurely.

## Features

### Core Functionality
- **Lease Management**: Complete lease lifecycle management with configurable terms
- **Early Termination**: Lessees can terminate contracts early with calculated penalties
- **Dual Penalty Models**: Support for both percentage-based and fixed penalty structures
- **Escrow System**: Secure security deposit management with automatic distribution
- **Default Tracking**: Automatic tracking of lessees with insufficient escrow funds

### Security Features
- **Reentrancy Protection**: Built-in protection against reentrancy attacks
- **Flash Loan Resistance**: Mechanisms to prevent flash loan manipulation
- **Access Control**: Role-based permissions for all critical functions
- **Integer Overflow Protection**: SafeMath usage throughout the contract

### Financial Calculations
- **Percentage-Based Penalties**: Calculated against remaining lease value
- **Fixed Penalties**: Pre-determined penalty amounts
- **Basis Points Support**: Precise percentage calculations using BPS
- **Default Handling**: Automatic deficit tracking when penalties exceed deposits

## Contract Architecture

### Main Contract: `LeaseFlow.sol`

The core contract implements all lease management functionality:

```solidity
contract LeaseFlow is ReentrancyGuard, Ownable {
    // Core structures
    struct Lease { ... }
    struct EarlyTerminationFee { ... }
    struct EscrowVault { ... }
    
    // Key functions
    function createLease(...) external returns (uint256)
    function execute_early_termination(uint256 _leaseId) external
    function calculatePenalty(uint256 _leaseId) external view returns (uint256)
}
```

### Key Data Structures

#### Lease Structure
```solidity
struct Lease {
    uint256 leaseId;
    address lessor;
    address lessee;
    address paymentToken;
    uint256 securityDeposit;
    uint256 monthlyRent;
    uint256 leaseDuration;
    uint256 startTime;
    uint256 endTime;
    bool isActive;
    bool isEarlyTerminated;
    uint256 terminationTime;
    EarlyTerminationFee earlyTerminationFee;
    EscrowVault escrowVault;
}
```

#### Early Termination Fee Configuration
```solidity
struct EarlyTerminationFee {
    bool usePercentage;        // true for percentage-based, false for fixed
    uint256 earlyTerminationFeeBps; // Percentage fee in basis points
    uint256 fixedPenalty;      // Fixed penalty amount
}
```

## Early Termination Logic

### Penalty Calculation

The penalty calculation follows these rules:

1. **Percentage-Based Penalties**:
   ```
   Penalty = Remaining_Lease_Value × Early_Termination_Fee_BPS / 10,000
   Remaining_Lease_Value = Total_Lease_Value × (Remaining_Duration / Total_Duration)
   ```

2. **Fixed Penalties**:
   ```
   Penalty = Fixed_Penalty_Amount
   ```

### Execution Flow

1. **Validation**: Verify caller is lessee and lease is active
2. **Flash Loan Protection**: Check for potential flash loan manipulation
3. **Penalty Calculation**: Calculate penalty based on configuration
4. **Fund Distribution**: 
   - Transfer penalty to lessor
   - Refund remaining deposit to lessee (if any)
   - Handle default cases
5. **State Updates**: Update lease status and emit events
6. **Default Tracking**: Mark lessee as defaulted if penalty exceeds deposit

### Default Handling

When the calculated penalty exceeds the security deposit:
- Entire security deposit is transferred to lessor
- Lessee is marked as defaulted
- Deficit amount is tracked in `defaultedBalances`
- `Defaulted_Balance` flag is set for the lessee's pubkey

## Events

The contract emits comprehensive events for tracking and monitoring:

```solidity
event LeaseCreated(uint256 indexed leaseId, address indexed lessor, address indexed lessee, ...);
event EarlyTerminationExecuted(uint256 indexed leaseId, address indexed lessee, address indexed lessor, ...);
event SecurityDepositRefunded(uint256 indexed leaseId, address indexed lessee, uint256 refundAmount);
event PenaltyPaid(uint256 indexed leaseId, address indexed lessor, uint256 penaltyAmount);
event LesseeDefaulted(address indexed lessee, uint256 defaultedAmount);
```

## Installation and Setup

### Prerequisites
- Node.js (v14 or higher)
- npm or yarn
- Hardhat development framework

### Installation

1. Clone the repository:
```bash
git clone <repository-url>
cd -Early-Termination-Penalty-Calculations
```

2. Install dependencies:
```bash
npm install
```

3. Compile contracts:
```bash
npx hardhat compile
```

4. Run tests:
```bash
npx hardhat test
```

## Testing

The test suite covers all critical scenarios:

### Test Categories
1. **Basic Functionality**: Lease creation and management
2. **Early Termination**: Various termination scenarios (10%, 50%, 90% completion)
3. **Penalty Calculations**: Both percentage-based and fixed penalties
4. **Default Scenarios**: Insufficient escrow handling
5. **Access Control**: Permission validation
6. **Edge Cases**: Boundary conditions and error handling
7. **Security Tests**: Reentrancy and flash loan protection

### Running Tests

```bash
# Run all tests
npx hardhat test

# Run specific test file
npx hardhat test test/LeaseFlow.test.js

# Run with gas reporting
npx hardhat test --reporter gas-reporter
```

## Deployment

### Local Deployment

```bash
npx hardhat run scripts/deploy.js --network localhost
```

### Testnet Deployment

```bash
npx hardhat run scripts/deploy.js --network goerli
```

### Mainnet Deployment

```bash
npx hardhat run scripts/deploy.js --network mainnet
```

## Configuration

### Environment Variables

Create a `.env` file for network-specific configurations:

```env
PRIVATE_KEY=your_private_key
INFURA_PROJECT_ID=your_infura_project_id
ETHERSCAN_API_KEY=your_etherscan_api_key
```

### Network Configuration

Update `hardhat.config.js` for your target network:

```javascript
networks: {
    mainnet: {
        url: `https://mainnet.infura.io/v3/${process.env.INFURA_PROJECT_ID}`,
        accounts: [process.env.PRIVATE_KEY]
    }
}
```

## Usage Examples

### Creating a Lease with Percentage-Based Penalty

```javascript
const leaseId = await leaseFlow.createLease(
    lesseeAddress,           // Lessee address
    ethers.constants.AddressZero, // ETH as payment token
    ethers.utils.parseEther("1.0"), // 1 ETH security deposit
    ethers.utils.parseEther("0.1"), // 0.1 ETH monthly rent
    365 * 24 * 60 * 60,      // 1 year duration
    true,                    // Use percentage-based fee
    1000,                    // 10% early termination fee (1000 BPS)
    0                        // Fixed penalty (not used)
);
```

### Creating a Lease with Fixed Penalty

```javascript
const leaseId = await leaseFlow.createLease(
    lesseeAddress,
    tokenAddress,
    ethers.utils.parseEther("1.0"),
    ethers.utils.parseEther("0.1"),
    365 * 24 * 60 * 60,
    false,                   // Use fixed penalty
    0,                       // No BPS for fixed penalty
    ethers.utils.parseEther("0.5") // 0.5 ETH fixed penalty
);
```

### Executing Early Termination

```javascript
await leaseFlow.connect(lessee).execute_early_termination(leaseId);
```

### Calculating Penalty (View Function)

```javascript
const penalty = await leaseFlow.calculatePenalty(leaseId);
console.log("Current penalty:", ethers.utils.formatEther(penalty), "ETH");
```

## Security Considerations

### Flash Loan Protection
The contract includes protection against flash loan manipulation:
- Balance validation within the same transaction
- Timestamp validation
- Reentrancy guards

### Access Control
- Only lessees can terminate their own leases
- Only owners can clear default status
- Role-based permissions for all critical functions

### Mathematical Safety
- SafeMath usage for all arithmetic operations
- Overflow and underflow protection
- Basis points calculations for precise percentages

## Gas Optimization

The contract is optimized for gas efficiency:
- Efficient storage layout
- Minimal external calls
- Optimized calculation algorithms
- Average gas consumption: ~150,000 for early termination

## Audit Considerations

Key areas for security audit:
1. Penalty calculation accuracy
2. Fund distribution logic
3. Access control mechanisms
4. Reentrancy protection
5. Flash loan resistance
6. Mathematical overflow protection

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests for new functionality
5. Ensure all tests pass
6. Submit a pull request

## Support

For questions or support:
- Create an issue in the repository
- Review the test suite for usage examples
- Check the events emitted for debugging information

---

**Note**: This implementation addresses all requirements from issue #97, providing a robust solution for early termination penalty calculations with comprehensive security measures and extensive test coverage.
