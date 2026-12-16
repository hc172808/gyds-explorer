// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @notice Conservative arithmetic only; callers MUST verify custody and oracle health.
/// @dev USD values use 18 decimals, GYD uses 6, policy percentages use basis points.
library ReserveMath {
    uint256 internal constant BPS = 10_000;
    uint256 internal constant GYD_TO_USD = 1e12;
    error InvalidPolicy();
    error InvalidPrice();
    error InvalidDecimals();

    function riskAdjustedValue(uint256 balance, uint8 decimals, uint256 priceUsd18, uint256 haircutBps)
        internal pure returns (uint256)
    {
        if (decimals > 18) revert InvalidDecimals();
        if (priceUsd18 == 0) revert InvalidPrice();
        if (haircutBps > BPS) revert InvalidPolicy();
        uint256 nominal = Math.mulDiv(balance, priceUsd18, 10 ** uint256(decimals));
        return Math.mulDiv(nominal, BPS - haircutBps, BPS);
    }

    /// @dev Pending liabilities are USD obligations for GYD already burned;
    /// unburned queued GYD remains in outstanding supply and must not be counted twice.
    function mintCapacity(uint256 reservesUsd18, uint256 burnedRedemptionLiabilitiesUsd18,
        uint256 outstandingGyd6, uint256 targetBps) internal pure returns (uint256)
    {
        if (targetBps < BPS) revert InvalidPolicy();
        if (reservesUsd18 <= burnedRedemptionLiabilitiesUsd18) return 0;
        uint256 supportedUsd = Math.mulDiv(reservesUsd18 - burnedRedemptionLiabilitiesUsd18, BPS, targetBps);
        uint256 supportedGyd = supportedUsd / GYD_TO_USD;
        return supportedGyd > outstandingGyd6 ? supportedGyd - outstandingGyd6 : 0;
    }

    function isBacked(uint256 reservesUsd18, uint256 burnedRedemptionLiabilitiesUsd18,
        uint256 outstandingGyd6) internal pure returns (bool)
    {
        if (reservesUsd18 < burnedRedemptionLiabilitiesUsd18) return false;
        // Division avoids overflow from scaling arbitrarily large supply inputs.
        return outstandingGyd6 <= (reservesUsd18 - burnedRedemptionLiabilitiesUsd18) / GYD_TO_USD;
    }

    /// @notice Peg-based redemption calculation, not evidence of market value or available liquidity.
    function redemptionOutput(uint256 amountGyd6, uint8 collateralDecimals, uint256 priceUsd18,
        uint256 feeBps) internal pure returns (uint256)
    {
        if (collateralDecimals > 18) revert InvalidDecimals();
        if (priceUsd18 == 0) revert InvalidPrice();
        if (feeBps > BPS) revert InvalidPolicy();
        uint256 afterFee = Math.mulDiv(amountGyd6, BPS - feeBps, BPS);
        // Safe for realistic protocol amounts; checked multiplication fails closed on overflow.
        return Math.mulDiv(afterFee, 1e12 * 10 ** uint256(collateralDecimals), priceUsd18);
    }
}
