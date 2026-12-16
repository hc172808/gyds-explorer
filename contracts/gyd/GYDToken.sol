// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Pausable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @notice Six-decimal protocol token; no initial supply and no administrator minting.
/// @dev Not deploy-ready until the controller, governance and independent audit are complete.
contract GYDToken is ERC20Pausable, AccessControl {
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    address public immutable controller;
    error UnauthorizedController();
    error InvalidConfiguration();
    error ZeroAmount();
    event Minted(address indexed recipient, uint256 amount);
    event Burned(address indexed account, uint256 amount);

    constructor(address controller_, address governance_, address emergencyPauser_) ERC20("GYD", "GYD") {
        if (controller_ == address(0) || governance_ == address(0) || emergencyPauser_ == address(0)
            || controller_ == governance_ || controller_ == emergencyPauser_) revert InvalidConfiguration();
        controller = controller_;
        _grantRole(DEFAULT_ADMIN_ROLE, governance_);
        _grantRole(PAUSER_ROLE, emergencyPauser_);
    }

    modifier onlyController() {
        if (msg.sender != controller || controller.code.length == 0) revert UnauthorizedController();
        _;
    }

    function decimals() public pure override returns (uint8) { return 6; }

    /// @dev Only the immutable controller may call; it must enforce receipt/oracle/reserve checks.
    function mint(address recipient, uint256 amount) external onlyController {
        if (amount == 0) revert ZeroAmount();
        _mint(recipient, amount);
        emit Minted(recipient, amount);
    }

    /// @dev Controller must consume the user's allowance; no confiscation by administrators.
    function burnFrom(address account, uint256 amount) external onlyController {
        if (amount == 0) revert ZeroAmount();
        _spendAllowance(account, msg.sender, amount);
        _burn(account, amount);
        emit Burned(account, amount);
    }

    function pause() external onlyRole(PAUSER_ROLE) { _pause(); }
    /// @dev Recovery belongs to timelocked governance, not the emergency key.
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }
}
