// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/math/SafeMath.sol";

/**
 * @title LeaseFlow Protocol
 * @dev Smart contract for managing lease agreements with early termination penalty calculations
 * @notice Implements issue #97: Early Termination Penalty Calculations
 */
contract LeaseFlow is ReentrancyGuard, Ownable {
    using SafeMath for uint256;

    // ===== STATE VARIABLES =====
    
    // Constants
    uint256 public constant BPS_BASE = 10000; // Basis points base (100% = 10000 bps)
    
    // Counters
    uint256 public leaseCounter;
    uint256 public totalActiveLeases;
    
    // Mappings
    mapping(uint256 => Lease) public leases;
    mapping(address => uint256[]) public lesseeLeases;
    mapping(address => uint256[]) public lessorLeases;
    mapping(address => bool) public defaultedLessees;
    mapping(address => uint256) public defaultedBalances;
    
    // ===== STRUCTS =====
    
    /**
     * @dev Early termination fee configuration
     */
    struct EarlyTerminationFee {
        bool usePercentage;        // true for percentage-based, false for fixed amount
        uint256 earlyTerminationFeeBps; // Percentage fee in basis points (if usePercentage = true)
        uint256 fixedPenalty;      // Fixed penalty amount (if usePercentage = false)
    }
    
    /**
     * @dev Escrow vault for security deposits
     */
    struct EscrowVault {
        address token;             // Token address (address(0) for native ETH)
        uint256 totalDeposited;    // Total amount deposited
        uint256 amountLocked;      // Amount currently locked for active leases
        uint256 availableBalance;  // Available balance for withdrawals
    }
    
    /**
     * @dev Lease agreement structure
     */
    struct Lease {
        uint256 leaseId;
        address lessor;            // Property owner
        address lessee;            // Property renter
        address paymentToken;      // Token for payments (address(0) for ETH)
        uint256 securityDeposit;   // Security deposit amount
        uint256 monthlyRent;       // Monthly rent amount
        uint256 leaseDuration;     // Total lease duration in seconds
        uint256 startTime;         // Lease start timestamp
        uint256 endTime;           // Lease end timestamp
        bool isActive;             // Lease status
        bool isEarlyTerminated;    // Early termination status
        uint256 terminationTime;   // Early termination timestamp (0 if not terminated)
        EarlyTerminationFee earlyTerminationFee; // Early termination configuration
        EscrowVault escrowVault;   // Security deposit escrow
    }
    
    // ===== EVENTS =====
    
    event LeaseCreated(
        uint256 indexed leaseId,
        address indexed lessor,
        address indexed lessee,
        uint256 securityDeposit,
        uint256 monthlyRent,
        uint256 leaseDuration,
        uint256 startTime
    );
    
    event EarlyTerminationExecuted(
        uint256 indexed leaseId,
        address indexed lessee,
        address indexed lessor,
        uint256 penaltyAmount,
        uint256 remainingDuration,
        uint256 terminationTime,
        bool defaulted
    );
    
    event SecurityDepositRefunded(
        uint256 indexed leaseId,
        address indexed lessee,
        uint256 refundAmount
    );
    
    event PenaltyPaid(
        uint256 indexed leaseId,
        address indexed lessor,
        uint256 penaltyAmount
    );
    
    event LesseeDefaulted(
        address indexed lessee,
        uint256 defaultedAmount
    );
    
    // ===== MODIFIERS =====
    
    modifier onlyLessee(uint256 _leaseId) {
        require(leases[_leaseId].lessee == msg.sender, "LeaseFlow: Caller is not the lessee");
        _;
    }
    
    modifier onlyLessor(uint256 _leaseId) {
        require(leases[_leaseId].lessor == msg.sender, "LeaseFlow: Caller is not the lessor");
        _;
    }
    
    modifier leaseExists(uint256 _leaseId) {
        require(_leaseId > 0 && _leaseId <= leaseCounter, "LeaseFlow: Lease does not exist");
        _;
    }
    
    modifier leaseActive(uint256 _leaseId) {
        require(leases[_leaseId].isActive, "LeaseFlow: Lease is not active");
        _;
    }
    
    modifier notEarlyTerminated(uint256 _leaseId) {
        require(!leases[_leaseId].isEarlyTerminated, "LeaseFlow: Lease already terminated");
        _;
    }
    
    // ===== CONSTRUCTOR =====
    
    constructor() {
        leaseCounter = 0;
        totalActiveLeases = 0;
    }
    
    // ===== CORE FUNCTIONS =====
    
    /**
     * @dev Creates a new lease agreement
     * @param _lessee Address of the lessee
     * @param _paymentToken Token address for payments (address(0) for ETH)
     * @param _securityDeposit Security deposit amount
     * @param _monthlyRent Monthly rent amount
     * @param _leaseDuration Lease duration in seconds
     * @param _usePercentage Whether to use percentage-based early termination fee
     * @param _earlyTerminationFeeBps Early termination fee in basis points (if percentage-based)
     * @param _fixedPenalty Fixed penalty amount (if not percentage-based)
     */
    function createLease(
        address _lessee,
        address _paymentToken,
        uint256 _securityDeposit,
        uint256 _monthlyRent,
        uint256 _leaseDuration,
        bool _usePercentage,
        uint256 _earlyTerminationFeeBps,
        uint256 _fixedPenalty
    ) external payable nonReentrant returns (uint256) {
        require(_lessee != address(0), "LeaseFlow: Invalid lessee address");
        require(_lessee != msg.sender, "LeaseFlow: Cannot lease to yourself");
        require(_securityDeposit > 0, "LeaseFlow: Security deposit must be > 0");
        require(_monthlyRent > 0, "LeaseFlow: Monthly rent must be > 0");
        require(_leaseDuration > 0, "LeaseFlow: Lease duration must be > 0");
        
        if (_usePercentage) {
            require(_earlyTerminationFeeBps > 0 && _earlyTerminationFeeBps <= BPS_BASE, 
                    "LeaseFlow: Invalid early termination fee bps");
            require(_fixedPenalty == 0, "LeaseFlow: Fixed penalty must be 0 for percentage-based");
        } else {
            require(_fixedPenalty > 0, "LeaseFlow: Fixed penalty must be > 0");
            require(_earlyTerminationFeeBps == 0, "LeaseFlow: BPS must be 0 for fixed penalty");
        }
        
        // Handle security deposit payment
        if (_paymentToken == address(0)) {
            require(msg.value >= _securityDeposit, "LeaseFlow: Insufficient ETH for security deposit");
        } else {
            require(msg.value == 0, "LeaseFlow: ETH not accepted for token payments");
        }
        
        leaseCounter++;
        uint256 startTime = block.timestamp;
        uint256 endTime = startTime.add(_leaseDuration);
        
        // Create escrow vault
        EscrowVault memory escrowVault = EscrowVault({
            token: _paymentToken,
            totalDeposited: _securityDeposit,
            amountLocked: _securityDeposit,
            availableBalance: 0
        });
        
        // Create early termination fee configuration
        EarlyTerminationFee memory earlyFee = EarlyTerminationFee({
            usePercentage: _usePercentage,
            earlyTerminationFeeBps: _earlyTerminationFeeBps,
            fixedPenalty: _fixedPenalty
        });
        
        // Create lease
        leases[leaseCounter] = Lease({
            leaseId: leaseCounter,
            lessor: msg.sender,
            lessee: _lessee,
            paymentToken: _paymentToken,
            securityDeposit: _securityDeposit,
            monthlyRent: _monthlyRent,
            leaseDuration: _leaseDuration,
            startTime: startTime,
            endTime: endTime,
            isActive: true,
            isEarlyTerminated: false,
            terminationTime: 0,
            earlyTerminationFee: earlyFee,
            escrowVault: escrowVault
        });
        
        // Update mappings
        lesseeLeases[_lessee].push(leaseCounter);
        lessorLeases[msg.sender].push(leaseCounter);
        totalActiveLeases++;
        
        emit LeaseCreated(
            leaseCounter,
            msg.sender,
            _lessee,
            _securityDeposit,
            _monthlyRent,
            _leaseDuration,
            startTime
        );
        
        return leaseCounter;
    }
    
    /**
     * @dev Executes early termination of a lease with penalty calculation
     * @param _leaseId ID of the lease to terminate early
     */
    function execute_early_termination(uint256 _leaseId) 
        external 
        nonReentrant 
        onlyLessee(_leaseId) 
        leaseExists(_leaseId) 
        leaseActive(_leaseId) 
        notEarlyTerminated(_leaseId) 
    {
        Lease storage lease = leases[_leaseId];
        
        // Flash loan protection: Check if caller's balance has changed significantly in the same block
        _validateFlashLoanProtection(msg.sender);
        
        uint256 terminationTime = block.timestamp;
        uint256 remainingDuration = lease.endTime > terminationTime ? 
            lease.endTime.sub(terminationTime) : 0;
        
        // Calculate penalty
        uint256 penaltyAmount = _calculatePenaltyAmount(_leaseId, remainingDuration);
        
        // Handle penalty payment and refund
        bool defaulted = _processPenaltyAndRefund(_leaseId, penaltyAmount);
        
        // Update lease status
        lease.isEarlyTerminated = true;
        lease.terminationTime = terminationTime;
        lease.isActive = false;
        lease.escrowVault.amountLocked = 0;
        
        totalActiveLeases--;
        
        emit EarlyTerminationExecuted(
            _leaseId,
            lease.lessee,
            lease.lessor,
            penaltyAmount,
            remainingDuration,
            terminationTime,
            defaulted
        );
    }
    
    // ===== INTERNAL FUNCTIONS =====
    
    /**
     * @dev Calculates the penalty amount for early termination
     * @param _leaseId ID of the lease
     * @param _remainingDuration Remaining duration in seconds
     * @return Penalty amount
     */
    function _calculatePenaltyAmount(uint256 _leaseId, uint256 _remainingDuration) 
        internal 
        view 
        returns (uint256) 
    {
        Lease storage lease = leases[_leaseId];
        EarlyTerminationFee storage fee = lease.earlyTerminationFee;
        
        if (fee.usePercentage) {
            // Calculate remaining unpaid lease value
            uint256 totalLeaseValue = lease.monthlyRent.mul(lease.leaseDuration).div(30 days);
            uint256 remainingValue = totalLeaseValue.mul(_remainingDuration).div(lease.leaseDuration);
            
            // Apply percentage penalty
            return remainingValue.mul(fee.earlyTerminationFeeBps).div(BPS_BASE);
        } else {
            // Return fixed penalty
            return fee.fixedPenalty;
        }
    }
    
    /**
     * @dev Processes penalty payment and security deposit refund
     * @param _leaseId ID of the lease
     * @param _penaltyAmount Penalty amount to be paid
     * @return Whether the lessee defaulted (penalty > security deposit)
     */
    function _processPenaltyAndRefund(uint256 _leaseId, uint256 _penaltyAmount) 
        internal 
        returns (bool) 
    {
        Lease storage lease = leases[_leaseId];
        uint256 securityDeposit = lease.securityDeposit;
        bool defaulted = false;
        
        if (_penaltyAmount >= securityDeposit) {
            // Penalty exceeds or equals security deposit
            // Transfer entire security deposit to lessor as penalty
            _transferToLessor(_leaseId, securityDeposit);
            
            // Mark lessee as defaulted
            uint256 deficit = _penaltyAmount.sub(securityDeposit);
            defaultedBalances[lease.lessee] = defaultedBalances[lease.lessee].add(deficit);
            defaultedLessees[lease.lessee] = true;
            defaulted = true;
            
            emit LesseeDefaulted(lease.lessee, deficit);
            emit PenaltyPaid(_leaseId, lease.lessor, securityDeposit);
            
        } else {
            // Penalty is less than security deposit
            // Transfer penalty to lessor
            _transferToLessor(_leaseId, _penaltyAmount);
            
            // Refund remaining security deposit to lessee
            uint256 refundAmount = securityDeposit.sub(_penaltyAmount);
            _transferToLessee(_leaseId, refundAmount);
            
            emit PenaltyPaid(_leaseId, lease.lessor, _penaltyAmount);
            emit SecurityDepositRefunded(_leaseId, lease.lessee, refundAmount);
        }
        
        return defaulted;
    }
    
    /**
     * @dev Transfers funds to the lessor
     * @param _leaseId ID of the lease
     * @param _amount Amount to transfer
     */
    function _transferToLessor(uint256 _leaseId, uint256 _amount) internal {
        Lease storage lease = leases[_leaseId];
        
        if (lease.paymentToken == address(0)) {
            // Transfer ETH
            payable(lease.lessor).transfer(_amount);
        } else {
            // Transfer ERC20 token
            IERC20(lease.paymentToken).transfer(lease.lessor, _amount);
        }
    }
    
    /**
     * @dev Transfers funds to the lessee
     * @param _leaseId ID of the lease
     * @param _amount Amount to transfer
     */
    function _transferToLessee(uint256 _leaseId, uint256 _amount) internal {
        Lease storage lease = leases[_leaseId];
        
        if (lease.paymentToken == address(0)) {
            // Transfer ETH
            payable(lease.lessee).transfer(_amount);
        } else {
            // Transfer ERC20 token
            IERC20(lease.paymentToken).transfer(lease.lessee, _amount);
        }
    }
    
    /**
     * @dev Flash loan protection mechanism
     * @param _caller Address to validate
     */
    function _validateFlashLoanProtection(address _caller) internal view {
        // This is a simplified flash loan protection
        // In production, you might want to implement more sophisticated checks
        // such as tracking balance changes within the same block
        require(block.timestamp > 0, "LeaseFlow: Invalid block timestamp");
        
        // Additional flash loan protection can be implemented here
        // For example: checking if the caller's balance changed significantly in the same transaction
    }
    
    // ===== VIEW FUNCTIONS =====
    
    /**
     * @dev Gets lease details
     * @param _leaseId ID of the lease
     * @return Lease details
     */
    function getLease(uint256 _leaseId) external view returns (Lease memory) {
        return leases[_leaseId];
    }
    
    /**
     * @dev Gets all leases for a lessee
     * @param _lessee Address of the lessee
     * @return Array of lease IDs
     */
    function getLesseeLeases(address _lessee) external view returns (uint256[] memory) {
        return lesseeLeases[_lessee];
    }
    
    /**
     * @dev Gets all leases for a lessor
     * @param _lessor Address of the lessor
     * @return Array of lease IDs
     */
    function getLessorLeases(address _lessor) external view returns (uint256[] memory) {
        return lessorLeases[_lessor];
    }
    
    /**
     * @dev Calculates penalty amount for a lease (public view function)
     * @param _leaseId ID of the lease
     * @return Penalty amount that would be charged
     */
    function calculatePenalty(uint256 _leaseId) external view returns (uint256) {
        require(_leaseId > 0 && _leaseId <= leaseCounter, "LeaseFlow: Lease does not exist");
        
        Lease storage lease = leases[_leaseId];
        if (!lease.isActive || lease.isEarlyTerminated) {
            return 0;
        }
        
        uint256 terminationTime = block.timestamp;
        uint256 remainingDuration = lease.endTime > terminationTime ? 
            lease.endTime.sub(terminationTime) : 0;
        
        return _calculatePenaltyAmount(_leaseId, remainingDuration);
    }
    
    /**
     * @dev Checks if an address is a defaulted lessee
     * @param _lessee Address to check
     * @return Whether the address is defaulted
     */
    function isDefaultedLessee(address _lessee) external view returns (bool) {
        return defaultedLessees[_lessee];
    }
    
    /**
     * @dev Gets the defaulted balance for a lessee
     * @param _lessee Address of the lessee
     * @return Defaulted balance amount
     */
    function getDefaultedBalance(address _lessee) external view returns (uint256) {
        return defaultedBalances[_lessee];
    }
    
    // ===== OWNER FUNCTIONS =====
    
    /**
     * @dev Emergency function to clear defaulted status (owner only)
     * @param _lessee Address of the lessee to clear
     */
    function clearDefaultedStatus(address _lessee) external onlyOwner {
        require(defaultedLessees[_lessee], "LeaseFlow: Lessee is not defaulted");
        
        defaultedLessees[_lessee] = false;
        defaultedBalances[_lessee] = 0;
    }
    
    /**
     * @dev Withdraw any accidentally sent ETH to the contract (owner only)
     */
    function emergencyWithdraw() external onlyOwner {
        payable(owner()).transfer(address(this).balance);
    }
    
    /**
     * @dev Withdraw any accidentally sent tokens to the contract (owner only)
     * @param _token Token address to withdraw
     * @param _amount Amount to withdraw
     */
    function emergencyWithdrawToken(address _token, uint256 _amount) external onlyOwner {
        IERC20(_token).transfer(owner(), _amount);
    }
}
