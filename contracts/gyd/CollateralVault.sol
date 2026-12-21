// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {CollateralRegistry} from "./CollateralRegistry.sol";

/// @notice Same-chain collateral custody; only the immutable protocol controller can move funds.
/// @dev Requires exact-transfer, non-rebasing ERC-20s. Unsolicited transfers are not credited
///      automatically and must be explicitly reconciled by the controller while paused.
contract CollateralVault is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant EMERGENCY_PAUSER_ROLE = keccak256("EMERGENCY_PAUSER_ROLE");

    CollateralRegistry public immutable registry;
    address public immutable controller;
    mapping(address token => uint256 amount) public accountedBalance;
    mapping(bytes32 operationId => bool processed) public processedOperationIds;

    error InvalidConfiguration();
    error InvalidAddress();
    error InvalidAmount();
    error UnauthorizedController();
    error CollateralNotAllowed();
    error UnexpectedTokenBalance();
    error UnsupportedTokenBehavior();
    error InsufficientAccountedBalance();
    error DuplicateOperation();
    error ReconciliationRequiresPause();
    error NoSurplus();

    event CollateralDeposited(address indexed token, address indexed from, uint256 amount, bytes32 indexed operationId);
    event CollateralWithdrawn(address indexed token, address indexed recipient, uint256 amount, bytes32 indexed operationId);
    event SurplusReconciled(address indexed token, uint256 amount, uint256 newAccountedBalance);

    constructor(address registry_, address controller_, address timelock_, address emergencyPauser_) {
        (bool delayAvailable, bytes memory delayData) = timelock_.staticcall(abi.encodeWithSignature("getMinDelay()"));
        if (registry_ == address(0) || registry_.code.length == 0 || controller_ == address(0)
            || controller_.code.length == 0 || timelock_ == address(0) || timelock_.code.length == 0
            || !delayAvailable || delayData.length < 32 || abi.decode(delayData, (uint256)) == 0
            || emergencyPauser_ == address(0) || emergencyPauser_ == controller_ || emergencyPauser_ == timelock_
            || controller_ == timelock_) {
            revert InvalidConfiguration();
        }
        registry = CollateralRegistry(registry_);
        controller = controller_;
        _grantRole(DEFAULT_ADMIN_ROLE, timelock_);
        _grantRole(EMERGENCY_PAUSER_ROLE, emergencyPauser_);
    }

    modifier onlyController() {
        if (msg.sender != controller) revert UnauthorizedController();
        _;
    }

    /// @notice Pulls from the user and credits only the exact amount actually received.
    /// @dev The user must approve this vault. Fee-on-transfer tokens are rejected atomically.
    function depositFrom(address token, address from, uint256 amount, bytes32 operationId)
        external onlyController whenNotPaused nonReentrant
    {
        if (from == address(0)) revert InvalidAddress();
        if (amount == 0) revert InvalidAmount();
        _consumeOperation(operationId);
        _requireRegistered(token);
        if (!registry.isDepositAllowed(token, amount)) revert CollateralNotAllowed();
        IERC20 asset = IERC20(token);
        uint256 balanceBefore = asset.balanceOf(address(this));
        if (balanceBefore != accountedBalance[token]) revert UnexpectedTokenBalance();
        asset.safeTransferFrom(from, address(this), amount);
        uint256 balanceAfter = asset.balanceOf(address(this));
        if (balanceAfter < balanceBefore || balanceAfter - balanceBefore != amount) revert UnsupportedTokenBehavior();
        accountedBalance[token] = balanceAfter;
        emit CollateralDeposited(token, from, amount, operationId);
    }

    /// @notice Releases accounted collateral only for a controller-authorized redemption.
    /// @dev Exact sender and recipient balance deltas reject transfer fees and rebasing behavior.
    function withdraw(address token, address recipient, uint256 amount, bytes32 operationId)
        external onlyController whenNotPaused nonReentrant
    {
        if (recipient == address(0) || recipient == address(this)) revert InvalidAddress();
        if (amount == 0) revert InvalidAmount();
        _consumeOperation(operationId);
        _requireRegistered(token);
        if (!registry.isRedemptionAllowed(token, amount)) revert CollateralNotAllowed();
        uint256 accounted = accountedBalance[token];
        if (amount > accounted) revert InsufficientAccountedBalance();
        IERC20 asset = IERC20(token);
        uint256 vaultBefore = asset.balanceOf(address(this));
        if (vaultBefore != accounted) revert UnexpectedTokenBalance();
        uint256 recipientBefore = asset.balanceOf(recipient);
        asset.safeTransfer(recipient, amount);
        uint256 vaultAfter = asset.balanceOf(address(this));
        uint256 recipientAfter = asset.balanceOf(recipient);
        if (vaultAfter > vaultBefore || vaultBefore - vaultAfter != amount || recipientAfter < recipientBefore
            || recipientAfter - recipientBefore != amount) revert UnsupportedTokenBehavior();
        accountedBalance[token] = vaultAfter;
        emit CollateralWithdrawn(token, recipient, amount, operationId);
    }

    /// @notice Accounts unsolicited balance increases only after an emergency pause and controller review.
    /// @dev Does not identify or credit a depositor; rebasing collateral remains unsupported.
    function reconcileSurplus(address token) external onlyController whenPaused nonReentrant {
        _requireRegistered(token);
        uint256 actualBalance = IERC20(token).balanceOf(address(this));
        uint256 accounted = accountedBalance[token];
        if (actualBalance < accounted) revert UnexpectedTokenBalance();
        uint256 surplus = actualBalance - accounted;
        if (surplus == 0) revert NoSurplus();
        accountedBalance[token] = actualBalance;
        emit SurplusReconciled(token, surplus, actualBalance);
    }

    function pause() external onlyRole(EMERGENCY_PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function _requireRegistered(address token) private view {
        if (token == address(0)) revert InvalidAddress();
        CollateralRegistry.Collateral memory collateral = registry.getCollateral(token);
        if (!collateral.registered || collateral.chainId != block.chainid) revert CollateralNotAllowed();
    }

    function _consumeOperation(bytes32 operationId) private {
        if (operationId == bytes32(0)) revert InvalidConfiguration();
        if (processedOperationIds[operationId]) revert DuplicateOperation();
        processedOperationIds[operationId] = true;
    }
}
