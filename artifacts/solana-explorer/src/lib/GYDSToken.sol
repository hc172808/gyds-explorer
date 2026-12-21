// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Capped} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Capped.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice GYDSChain token template with on-chain mint authorization and a hard supply cap.
/// @dev Transfer taxes and address restrictions are intentionally not implemented.
contract GYDSToken is ERC20, ERC20Burnable, ERC20Capped, Ownable {
    uint8 private immutable _tokenDecimals;
    bool public immutable mintable;

    event Mint(address indexed to, uint256 amount);

    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        uint256 initialSupplyWholeTokens_,
        uint256 maxSupplyWholeTokens_,
        bool mintable_
    )
        ERC20(name_, symbol_)
        ERC20Capped(_toBaseUnits(maxSupplyWholeTokens_, decimals_))
        Ownable(msg.sender)
    {
        require(bytes(name_).length > 0, "Token: empty name");
        require(bytes(symbol_).length > 0, "Token: empty symbol");
        require(decimals_ <= 18, "Token: decimals exceed 18");
        require(maxSupplyWholeTokens_ > 0, "Token: zero maximum supply");
        require(initialSupplyWholeTokens_ <= maxSupplyWholeTokens_, "Token: initial supply exceeds cap");

        _tokenDecimals = decimals_;
        mintable = mintable_;
        _mint(msg.sender, _toBaseUnits(initialSupplyWholeTokens_, decimals_));
    }

    function decimals() public view override returns (uint8) {
        return _tokenDecimals;
    }

    /// @notice Mint whole tokens, only when minting was explicitly enabled at deployment.
    function mint(address to, uint256 wholeTokens) external onlyOwner {
        require(mintable, "Token: minting disabled");
        uint256 amount = _toBaseUnits(wholeTokens, _tokenDecimals);
        _mint(to, amount);
        emit Mint(to, amount);
    }

    /// @notice Mint an exact amount in the token's smallest units.
    function mintRaw(address to, uint256 rawAmount) external onlyOwner {
        require(mintable, "Token: minting disabled");
        require(rawAmount > 0, "Token: zero mint");
        _mint(to, rawAmount);
        emit Mint(to, rawAmount);
    }

    function supportsRawMint() external pure returns (bool) {
        return true;
    }

    function _update(address from, address to, uint256 value)
        internal
        override(ERC20, ERC20Capped)
    {
        super._update(from, to, value);
    }

    function _toBaseUnits(uint256 wholeTokens, uint8 decimals_) private pure returns (uint256) {
        require(decimals_ <= 18, "Token: decimals exceed 18");
        return wholeTokens * (10 ** uint256(decimals_));
    }
}
