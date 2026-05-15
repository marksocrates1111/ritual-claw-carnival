// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title RitualClawCarnival
 * @notice A claw-machine arcade game on Ritual Chain (testnet).
 *
 * Players deposit native RITUAL into the contract, then call `play()`.
 * Each play costs `playCost`.
 * Outcomes are determined by pseudo-random on-chain logic:
 *   - Miss   → player loses the play cost
 *   - Coin   → player wins `coinPrize`
 *   - Siggy  → player wins `siggyPrize`
 *
 * The owner can adjust probabilities, prizes, and withdraw house funds.
 *
 * CURRENT TEST VALUES:
 *   playCost   = 0.0001  RITUAL
 *   coinPrize  = 0.00001 RITUAL
 *   siggyPrize = 0.00002 RITUAL
 *
 * PRODUCTION VALUES (set via setPrizes after testing):
 *   playCost   = 0.001   RITUAL
 *   coinPrize  = 0.01    RITUAL
 *   siggyPrize = 0.02    RITUAL
 */
contract RitualClawCarnival {
    // ─── State ───────────────────────────────────────────────────────
    address public owner;

    // Costs & prizes (in wei)
    uint256 public playCost;
    uint256 public coinPrize;
    uint256 public siggyPrize;

    // Probability thresholds out of 10000 (basis points)
    // siggyChance = 1500 means 15%, coinChance = 3500 means 35%, miss = 50%
    uint256 public siggyChance;
    uint256 public coinChance;

    // Per-player deposit balances
    mapping(address => uint256) public deposits;

    // Running total of all player deposits (for house balance calculation)
    uint256 public totalDeposits;

    // Nonce per player for randomness
    mapping(address => uint256) private _nonces;

    // Stats
    uint256 public totalPlays;
    uint256 public totalPaidOut;
    mapping(address => uint256) public playerPlays;
    mapping(address => uint256) public playerWinnings;

    // ─── Events ──────────────────────────────────────────────────────
    event Deposited(address indexed player, uint256 amount);
    event Withdrawn(address indexed player, uint256 amount);
    event PlayResult(
        address indexed player,
        uint8 outcome,        // 0 = miss, 1 = coin, 2 = siggy
        uint256 prizeAmount,
        uint256 roll          // the random roll for transparency
    );
    event PrizesUpdated(uint256 playCost, uint256 coinPrize, uint256 siggyPrize);
    event ProbabilitiesUpdated(uint256 siggyChance, uint256 coinChance);
    event HouseWithdrawal(address indexed to, uint256 amount);
    event HouseFunded(address indexed from, uint256 amount);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ─── Errors ──────────────────────────────────────────────────────
    error NotOwner();
    error InsufficientDeposit();
    error InsufficientHouseFunds();
    error TransferFailed();
    error InvalidProbabilities();
    error ZeroAmount();

    // ─── Modifiers ───────────────────────────────────────────────────
    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // ─── Constructor ─────────────────────────────────────────────────
    constructor() {
        owner = msg.sender;

        // TEST values — switch to production via setPrizes()
        playCost   = 0.0001 ether;    // 0.0001  RITUAL per play
        coinPrize  = 0.00001 ether;   // 0.00001 RITUAL for coin
        siggyPrize = 0.00002 ether;   // 0.00002 RITUAL for siggy

        // Default probabilities: 15% Siggy, 35% Coin, 50% Miss
        siggyChance = 1500;
        coinChance  = 3500;
    }

    // ─── Receive / Fallback ──────────────────────────────────────────
    /// @notice Accept native RITUAL for house funding
    receive() external payable {
        emit HouseFunded(msg.sender, msg.value);
    }

    // ─── Player Functions ────────────────────────────────────────────

    /// @notice Deposit native RITUAL to play the claw machine
    function deposit() external payable {
        if (msg.value == 0) revert ZeroAmount();
        deposits[msg.sender] += msg.value;
        totalDeposits += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    /// @notice Withdraw unspent deposit balance
    function withdraw(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        if (deposits[msg.sender] < amount) revert InsufficientDeposit();

        deposits[msg.sender] -= amount;
        totalDeposits -= amount;

        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();

        emit Withdrawn(msg.sender, amount);
    }

    /// @notice Play the claw machine! Costs `playCost` from your deposit.
    /// @return outcome  0 = miss, 1 = coin, 2 = siggy
    /// @return prize    Amount won (0 for miss)
    function play() external returns (uint8 outcome, uint256 prize) {
        if (deposits[msg.sender] < playCost) revert InsufficientDeposit();

        // Deduct play cost from player deposit → goes to house
        deposits[msg.sender] -= playCost;
        totalDeposits -= playCost;

        // Generate pseudo-random number in [0, 10000)
        uint256 roll = _random(msg.sender);

        // Determine outcome
        if (roll < siggyChance) {
            outcome = 2;  // SIGGY JACKPOT
            prize = siggyPrize;
        } else if (roll < siggyChance + coinChance) {
            outcome = 1;  // COIN
            prize = coinPrize;
        } else {
            outcome = 0;  // MISS
            prize = 0;
        }

        // Pay out winnings → credit to player's deposit balance
        if (prize > 0) {
            // House balance = contract balance - totalDeposits
            uint256 houseBal = address(this).balance - totalDeposits;
            if (houseBal < prize) revert InsufficientHouseFunds();

            deposits[msg.sender] += prize;
            totalDeposits += prize;
            totalPaidOut += prize;
            playerWinnings[msg.sender] += prize;
        }

        // Update play stats
        totalPlays++;
        playerPlays[msg.sender]++;

        emit PlayResult(msg.sender, outcome, prize, roll);
    }

    /// @notice Check a player's deposit balance
    function depositOf(address player) external view returns (uint256) {
        return deposits[player];
    }

    /// @notice Get player statistics
    function playerStats(address player) external view returns (
        uint256 plays,
        uint256 winnings,
        uint256 depositBalance
    ) {
        return (playerPlays[player], playerWinnings[player], deposits[player]);
    }

    /// @notice Get the house balance (contract balance minus player deposits)
    function houseBalance() external view returns (uint256) {
        if (address(this).balance > totalDeposits) {
            return address(this).balance - totalDeposits;
        }
        return 0;
    }

    /// @notice Get full game configuration
    function gameConfig() external view returns (
        uint256 _playCost,
        uint256 _coinPrize,
        uint256 _siggyPrize,
        uint256 _siggyChance,
        uint256 _coinChance,
        uint256 _totalPlays,
        uint256 _totalPaidOut,
        uint256 _houseBalance
    ) {
        uint256 house = address(this).balance > totalDeposits
            ? address(this).balance - totalDeposits
            : 0;
        return (playCost, coinPrize, siggyPrize, siggyChance, coinChance, totalPlays, totalPaidOut, house);
    }

    // ─── Owner Functions ─────────────────────────────────────────────

    /// @notice Set play cost and prize amounts (in wei)
    function setPrizes(
        uint256 _playCost,
        uint256 _coinPrize,
        uint256 _siggyPrize
    ) external onlyOwner {
        playCost = _playCost;
        coinPrize = _coinPrize;
        siggyPrize = _siggyPrize;
        emit PrizesUpdated(_playCost, _coinPrize, _siggyPrize);
    }

    /// @notice Set outcome probabilities in basis points (must sum ≤ 10000)
    function setProbabilities(
        uint256 _siggyChance,
        uint256 _coinChance
    ) external onlyOwner {
        if (_siggyChance + _coinChance > 10000) revert InvalidProbabilities();
        siggyChance = _siggyChance;
        coinChance = _coinChance;
        emit ProbabilitiesUpdated(_siggyChance, _coinChance);
    }

    /// @notice Fund the house with RITUAL (to cover prize payouts)
    function fundHouse() external payable onlyOwner {
        if (msg.value == 0) revert ZeroAmount();
        emit HouseFunded(msg.sender, msg.value);
    }

    /// @notice Withdraw house profits (never touches player deposits)
    function withdrawHouse(uint256 amount) external onlyOwner {
        uint256 house = address(this).balance > totalDeposits
            ? address(this).balance - totalDeposits
            : 0;
        if (amount > house) revert InsufficientHouseFunds();

        (bool ok, ) = payable(owner).call{value: amount}("");
        if (!ok) revert TransferFailed();

        emit HouseWithdrawal(owner, amount);
    }

    /// @notice Transfer contract ownership
    function transferOwnership(address newOwner) external onlyOwner {
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    // ─── Internal ────────────────────────────────────────────────────

    /// @dev Pseudo-random number in [0, 10000) using blockhash, timestamp, player, nonce, prevrandao
    function _random(address player) internal returns (uint256) {
        _nonces[player]++;
        return uint256(
            keccak256(
                abi.encodePacked(
                    blockhash(block.number - 1),
                    block.timestamp,
                    player,
                    _nonces[player],
                    block.prevrandao
                )
            )
        ) % 10000;
    }
}
