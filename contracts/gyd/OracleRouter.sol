// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {CollateralRegistry} from "./CollateralRegistry.sol";

interface IAggregatorV3PriceFeed {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// @notice Validates registry-selected Chainlink V3-compatible USD feeds for protocol use.
/// @dev Does not prove feed authenticity or availability. No fallback or fixed-price oracle exists.
contract OracleRouter is AccessControl, Pausable {
    uint16 public constant MAX_BPS = 10_000;
    uint32 public constant MAX_PRICE_AGE = 30 days;

    bytes32 public constant EMERGENCY_PAUSER_ROLE = keccak256("EMERGENCY_PAUSER_ROLE");

    struct AssetPolicy {
        address feed;
        uint32 maxAge;
        uint16 maxDeviationBps;
        uint256 lastGoodPriceUsd18;
        uint256 lastAcceptedAt;
        bool configured;
        bool circuitBroken;
    }

    CollateralRegistry public immutable registry;
    mapping(address token => AssetPolicy policy) public policies;

    error InvalidConfiguration();
    error InvalidCollateral();
    error PolicyNotConfigured();
    error FeedUnavailable();
    error InvalidFeedDecimals();
    error InvalidRound();
    error InvalidPrice();
    error StalePrice();
    error PriceDeviation();
    error CircuitBreakerActive();
    error CircuitBreakerNotActive();

    event FeedPolicyUpdated(address indexed token, address indexed feed, uint32 maxAge, uint16 maxDeviationBps);
    event PriceAccepted(address indexed token, address indexed feed, uint256 priceUsd18, uint256 updatedAt);
    event CircuitBreakerTriggered(address indexed token, address indexed feed, uint256 candidatePriceUsd18, uint256 lastGoodPriceUsd18, uint16 maxDeviationBps);
    event CircuitBreakerCleared(address indexed token, uint256 reviewedReferencePriceUsd18, address indexed caller);

    constructor(address registry_, address timelock_, address emergencyPauser_) {
        (bool delayAvailable, bytes memory delayData) = timelock_.staticcall(abi.encodeWithSignature("getMinDelay()"));
        if (registry_ == address(0) || registry_.code.length == 0 || timelock_ == address(0)
            || timelock_.code.length == 0 || !delayAvailable || delayData.length < 32
            || abi.decode(delayData, (uint256)) == 0 || emergencyPauser_ == address(0)
            || timelock_ == emergencyPauser_) {
            revert InvalidConfiguration();
        }
        registry = CollateralRegistry(registry_);
        _grantRole(DEFAULT_ADMIN_ROLE, timelock_);
        _grantRole(EMERGENCY_PAUSER_ROLE, emergencyPauser_);
    }

    /// @notice Timelock-configures feed freshness and maximum movement from the last accepted price.
    function setPolicy(address token, uint32 maxAge, uint16 maxDeviationBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (maxAge == 0 || maxAge > MAX_PRICE_AGE || maxDeviationBps == 0 || maxDeviationBps > MAX_BPS) {
            revert InvalidConfiguration();
        }
        CollateralRegistry.Collateral memory collateral = registry.getCollateral(token);
        address feed = collateral.priceFeed;
        if (feed == address(0) || feed.code.length == 0) revert InvalidCollateral();
        _readFeedDecimals(feed);

        AssetPolicy storage policy = policies[token];
        if (policy.feed != feed) {
            policy.lastGoodPriceUsd18 = 0;
            policy.lastAcceptedAt = 0;
            policy.circuitBroken = false;
        }
        policy.feed = feed;
        policy.maxAge = maxAge;
        policy.maxDeviationBps = maxDeviationBps;
        policy.configured = true;
        emit FeedPolicyUpdated(token, feed, maxAge, maxDeviationBps);
    }

    /// @notice Reads a fresh, normalized USD-18 price only when it remains within the circuit limit.
    function getPriceUsd18(address token) external view whenNotPaused returns (uint256 priceUsd18, uint256 updatedAt) {
        AssetPolicy storage policy = policies[token];
        if (!policy.configured) revert PolicyNotConfigured();
        if (policy.circuitBroken) revert CircuitBreakerActive();
        _ensurePolicyFeed(token, policy);
        uint256 lastGood = policy.lastGoodPriceUsd18;
        if (lastGood == 0) revert InvalidPrice();
        (priceUsd18, updatedAt) = _readPrice(policy);
        if (_deviationExceeded(priceUsd18, lastGood, policy.maxDeviationBps)) revert PriceDeviation();
    }

    /// @notice Anyone may checkpoint an in-range fresh price; an outlier trips a persistent breaker.
    /// @return accepted False when the price exceeded the configured deviation and the breaker was tripped.
    function acceptPrice(address token) external whenNotPaused returns (bool accepted) {
        AssetPolicy storage policy = policies[token];
        if (!policy.configured) revert PolicyNotConfigured();
        if (policy.circuitBroken) revert CircuitBreakerActive();
        _ensurePolicyFeed(token, policy);
        (uint256 priceUsd18, uint256 updatedAt) = _readPrice(policy);
        uint256 lastGood = policy.lastGoodPriceUsd18;
        if (lastGood != 0 && _deviationExceeded(priceUsd18, lastGood, policy.maxDeviationBps)) {
            policy.circuitBroken = true;
            emit CircuitBreakerTriggered(token, policy.feed, priceUsd18, lastGood, policy.maxDeviationBps);
            return false;
        }
        policy.lastGoodPriceUsd18 = priceUsd18;
        policy.lastAcceptedAt = updatedAt;
        emit PriceAccepted(token, policy.feed, priceUsd18, updatedAt);
        return true;
    }

    /// @notice Timelock recovery after reviewing the outlier and confirming a fresh reference price.
    function clearCircuitBreaker(address token, uint256 reviewedReferencePriceUsd18) external onlyRole(DEFAULT_ADMIN_ROLE) {
        AssetPolicy storage policy = policies[token];
        if (!policy.configured) revert PolicyNotConfigured();
        if (!policy.circuitBroken) revert CircuitBreakerNotActive();
        if (reviewedReferencePriceUsd18 == 0) revert InvalidPrice();
        policy.lastGoodPriceUsd18 = reviewedReferencePriceUsd18;
        policy.lastAcceptedAt = block.timestamp;
        policy.circuitBroken = false;
        emit CircuitBreakerCleared(token, reviewedReferencePriceUsd18, msg.sender);
    }

    function pause() external onlyRole(EMERGENCY_PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function _ensurePolicyFeed(address token, AssetPolicy storage policy) private view {
        CollateralRegistry.Collateral memory collateral = registry.getCollateral(token);
        if (collateral.priceFeed != policy.feed || policy.feed.code.length == 0) revert InvalidCollateral();
    }

    function _readPrice(AssetPolicy storage policy) private view returns (uint256 priceUsd18, uint256 updatedAt) {
        uint8 feedDecimals = _readFeedDecimals(policy.feed);
        (uint80 roundId, int256 answer, , uint256 timestamp, uint80 answeredInRound) = _readRound(policy.feed);
        if (roundId == 0 || answeredInRound < roundId || timestamp == 0 || timestamp > block.timestamp) revert InvalidRound();
        if (block.timestamp - timestamp > policy.maxAge) revert StalePrice();
        if (answer <= 0) revert InvalidPrice();

        uint256 scale = 10 ** uint256(18 - feedDecimals);
        uint256 unsignedAnswer = uint256(answer);
        if (unsignedAnswer > type(uint256).max / scale) revert InvalidPrice();
        priceUsd18 = unsignedAnswer * scale;
        if (priceUsd18 == 0) revert InvalidPrice();
        updatedAt = timestamp;
    }

    function _readFeedDecimals(address feed) private view returns (uint8 feedDecimals) {
        try IAggregatorV3PriceFeed(feed).decimals() returns (uint8 value) {
            feedDecimals = value;
        } catch {
            revert FeedUnavailable();
        }
        if (feedDecimals > 18) revert InvalidFeedDecimals();
    }

    function _readRound(address feed)
        private view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
    {
        try IAggregatorV3PriceFeed(feed).latestRoundData() returns (
            uint80 currentRound, int256 currentAnswer, uint256 currentStartedAt, uint256 currentUpdatedAt, uint80 currentAnsweredInRound
        ) {
            return (currentRound, currentAnswer, currentStartedAt, currentUpdatedAt, currentAnsweredInRound);
        } catch {
            revert FeedUnavailable();
        }
    }

    function _deviationExceeded(uint256 candidate, uint256 referencePrice, uint16 maxDeviationBps)
        private pure returns (bool)
    {
        uint256 difference = candidate > referencePrice ? candidate - referencePrice : referencePrice - candidate;
        return Math.mulDiv(difference, MAX_BPS, referencePrice) > maxDeviationBps;
    }
}
