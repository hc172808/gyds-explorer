// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @notice Same-chain allowlist and risk limits for collateral accepted by the GYD protocol.
/// @dev Configuration authority should be an OpenZeppelin TimelockController. This registry
///      does not prove an asset's authenticity, custody, oracle quality, or external-chain backing.
contract CollateralRegistry is AccessControl {
    bytes32 public constant COLLATERAL_MANAGER_ROLE = keccak256("COLLATERAL_MANAGER_ROLE");
    bytes32 public constant EMERGENCY_PAUSER_ROLE = keccak256("EMERGENCY_PAUSER_ROLE");
    uint16 public constant MAX_BPS = 10_000;

    struct Collateral {
        string name;
        string symbol;
        address token;
        address priceFeed;
        uint256 chainId;
        uint8 decimals;
        uint16 haircutBps;
        uint16 allocationBps;
        uint256 maxDeposit;
        uint256 maxMint;
        bool registered;
        bool depositsEnabled;
        bool redemptionsEnabled;
        bool emergencySuspended;
    }

    mapping(address token => Collateral) private collateralByToken;
    address[] private registeredTokens;

    error InvalidConfiguration();
    error CollateralAlreadyRegistered();
    error CollateralNotRegistered();
    error InvalidCollateralAddress();

    event CollateralRegistered(address indexed token, uint256 indexed chainId, address indexed priceFeed);
    event CollateralRiskUpdated(address indexed token, address indexed priceFeed, uint16 haircutBps, uint16 allocationBps, uint256 maxDeposit, uint256 maxMint);
    event CollateralOperationsUpdated(address indexed token, bool depositsEnabled, bool redemptionsEnabled);
    event CollateralEmergencySuspended(address indexed token, address indexed caller);
    event CollateralResumed(address indexed token, address indexed caller);

    constructor(address timelock_, address emergencyPauser_) {
        (bool delayAvailable, bytes memory delayData) = timelock_.staticcall(abi.encodeWithSignature("getMinDelay()"));
        if (timelock_ == address(0) || timelock_.code.length == 0 || !delayAvailable || delayData.length < 32
            || abi.decode(delayData, (uint256)) == 0 || emergencyPauser_ == address(0) || timelock_ == emergencyPauser_) {
            revert InvalidConfiguration();
        }
        _grantRole(DEFAULT_ADMIN_ROLE, timelock_);
        _grantRole(COLLATERAL_MANAGER_ROLE, timelock_);
        _grantRole(EMERGENCY_PAUSER_ROLE, emergencyPauser_);
    }

    function registerCollateral(
        string calldata name,
        string calldata symbol,
        address token,
        address priceFeed,
        uint8 tokenDecimals,
        uint16 haircutBps,
        uint16 allocationBps,
        uint256 maxDeposit,
        uint256 maxMint
    ) external onlyRole(COLLATERAL_MANAGER_ROLE) {
        if (token == address(0) || token.code.length == 0 || priceFeed == address(0) || priceFeed.code.length == 0) {
            revert InvalidCollateralAddress();
        }
        if (bytes(name).length == 0 || bytes(name).length > 64 || bytes(symbol).length == 0 || bytes(symbol).length > 16
            || tokenDecimals > 18 || haircutBps > MAX_BPS || allocationBps == 0 || allocationBps > MAX_BPS
            || maxDeposit == 0 || maxMint == 0) revert InvalidConfiguration();
        if (collateralByToken[token].registered) revert CollateralAlreadyRegistered();

        collateralByToken[token] = Collateral({
            name: name,
            symbol: symbol,
            token: token,
            priceFeed: priceFeed,
            chainId: block.chainid,
            decimals: tokenDecimals,
            haircutBps: haircutBps,
            allocationBps: allocationBps,
            maxDeposit: maxDeposit,
            maxMint: maxMint,
            registered: true,
            depositsEnabled: false,
            redemptionsEnabled: false,
            emergencySuspended: false
        });
        registeredTokens.push(token);
        emit CollateralRegistered(token, block.chainid, priceFeed);
        emit CollateralRiskUpdated(token, priceFeed, haircutBps, allocationBps, maxDeposit, maxMint);
    }

    function updateRiskParameters(
        address token,
        address priceFeed,
        uint16 haircutBps,
        uint16 allocationBps,
        uint256 maxDeposit,
        uint256 maxMint
    ) external onlyRole(COLLATERAL_MANAGER_ROLE) {
        Collateral storage collateral = _getRegistered(token);
        if (priceFeed == address(0) || priceFeed.code.length == 0 || haircutBps > MAX_BPS
            || allocationBps == 0 || allocationBps > MAX_BPS || maxDeposit == 0 || maxMint == 0) {
            revert InvalidConfiguration();
        }
        collateral.priceFeed = priceFeed;
        collateral.haircutBps = haircutBps;
        collateral.allocationBps = allocationBps;
        collateral.maxDeposit = maxDeposit;
        collateral.maxMint = maxMint;
        emit CollateralRiskUpdated(token, priceFeed, haircutBps, allocationBps, maxDeposit, maxMint);
    }

    function setOperations(address token, bool depositsEnabled, bool redemptionsEnabled)
        external onlyRole(COLLATERAL_MANAGER_ROLE)
    {
        Collateral storage collateral = _getRegistered(token);
        collateral.depositsEnabled = depositsEnabled;
        collateral.redemptionsEnabled = redemptionsEnabled;
        emit CollateralOperationsUpdated(token, depositsEnabled, redemptionsEnabled);
    }

    /// @notice Immediate pause only. Resumption and all configuration require the timelock.
    function emergencySuspend(address token) external onlyRole(EMERGENCY_PAUSER_ROLE) {
        Collateral storage collateral = _getRegistered(token);
        collateral.emergencySuspended = true;
        emit CollateralEmergencySuspended(token, msg.sender);
    }

    function resume(address token) external onlyRole(COLLATERAL_MANAGER_ROLE) {
        Collateral storage collateral = _getRegistered(token);
        collateral.emergencySuspended = false;
        emit CollateralResumed(token, msg.sender);
    }

    function getCollateral(address token) external view returns (Collateral memory) {
        return _getRegisteredView(token);
    }

    function isDepositAllowed(address token, uint256 amount) external view returns (bool) {
        Collateral storage collateral = _getRegisteredView(token);
        return !collateral.emergencySuspended && collateral.depositsEnabled && amount > 0 && amount <= collateral.maxDeposit;
    }

    function isRedemptionAllowed(address token, uint256 amount) external view returns (bool) {
        Collateral storage collateral = _getRegisteredView(token);
        return !collateral.emergencySuspended && collateral.redemptionsEnabled && amount > 0 && amount <= collateral.maxDeposit;
    }

    function isMintAllowed(address token, uint256 amount) external view returns (bool) {
        Collateral storage collateral = _getRegisteredView(token);
        return !collateral.emergencySuspended && amount > 0 && amount <= collateral.maxMint;
    }

    function collateralCount() external view returns (uint256) {
        return registeredTokens.length;
    }

    function collateralAt(uint256 index) external view returns (address) {
        return registeredTokens[index];
    }

    function _getRegistered(address token) private view returns (Collateral storage collateral) {
        collateral = collateralByToken[token];
        if (!collateral.registered || collateral.chainId != block.chainid) revert CollateralNotRegistered();
    }

    function _getRegisteredView(address token) private view returns (Collateral storage collateral) {
        collateral = collateralByToken[token];
        if (!collateral.registered || collateral.chainId != block.chainid) revert CollateralNotRegistered();
    }
}
