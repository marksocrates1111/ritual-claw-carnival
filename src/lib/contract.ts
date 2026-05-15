// Ritual Chain (Chain ID 1979) + RitualClawCarnival contract config.
// Replace CONTRACT_ADDRESS once your contract is deployed.

export const RITUAL_TESTNET = {
  chainId: 1979,
  chainIdHex: "0x7BB",
  chainName: "Ritual",
  nativeCurrency: { name: "RITUAL", symbol: "RITUAL", decimals: 18 },
  rpcUrls: ["https://rpc.ritualfoundation.org"],
  blockExplorerUrls: ["https://explorer.ritualfoundation.org"],
};

// ═════════════════════════════════════════════════════════════════════
//  CONTRACT ADDRESS — Update after deployment!
//  Set to 0x0...0 to run in demo/mock mode (no on-chain transactions)
// ═════════════════════════════════════════════════════════════════════
export const CONTRACT_ADDRESS = "0xc3A0d73B2FDCd078D6103b3d472526b0BA01083d";

// RitualClawCarnival uses native RITUAL (not an ERC20 token).
// No separate token contract needed — deposits are in native RITUAL.
export const TOKEN_ADDRESS = "0x0000000000000000000000000000000000000000";

// Full contract ABI for RitualClawCarnival.sol
export const CONTRACT_ABI = [
  // Player functions
  "function deposit() external payable",
  "function withdraw(uint256 amount) external",
  "function play() external returns (uint8 outcome, uint256 prize)",
  "function depositOf(address player) view returns (uint256)",
  "function playerStats(address player) view returns (uint256 plays, uint256 winnings, uint256 depositBalance)",
  "function houseBalance() view returns (uint256)",
  "function gameConfig() view returns (uint256 playCost, uint256 coinPrize, uint256 siggyPrize, uint256 siggyChance, uint256 coinChance, uint256 totalPlays, uint256 totalPaidOut, uint256 houseBalance)",

  // Public state
  "function playCost() view returns (uint256)",
  "function coinPrize() view returns (uint256)",
  "function siggyPrize() view returns (uint256)",
  "function totalPlays() view returns (uint256)",
  "function totalDeposits() view returns (uint256)",
  "function owner() view returns (address)",

  // Owner functions
  "function setPrizes(uint256 _playCost, uint256 _coinPrize, uint256 _siggyPrize) external",
  "function setProbabilities(uint256 _siggyChance, uint256 _coinChance) external",
  "function fundHouse() external payable",
  "function withdrawHouse(uint256 amount) external",
  "function transferOwnership(address newOwner) external",

  // Events
  "event Deposited(address indexed player, uint256 amount)",
  "event Withdrawn(address indexed player, uint256 amount)",
  "event PlayResult(address indexed player, uint8 outcome, uint256 prizeAmount, uint256 roll)",
  "event PrizesUpdated(uint256 playCost, uint256 coinPrize, uint256 siggyPrize)",
  "event ProbabilitiesUpdated(uint256 siggyChance, uint256 coinChance)",
  "event HouseWithdrawal(address indexed to, uint256 amount)",
  "event HouseFunded(address indexed from, uint256 amount)",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
] as const;

// Minimal ERC20 ABI (kept for backward compat, not used with native RITUAL)
export const TOKEN_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
] as const;

// ═════════════════════════════════════════════════════════════════════
//  PLAY COST — Must match the contract's `playCost` value.
//  TEST:       0.0001 RITUAL
//  PRODUCTION: 0.001  RITUAL (update after setPrizes on-chain)
// ═════════════════════════════════════════════════════════════════════
export const PLAY_COST = "0.0001"; // RITUAL

// Prize display values (for UI labels only; actual prizes come from contract)
export const COIN_PRIZE_DISPLAY = "0.00001";
export const SIGGY_PRIZE_DISPLAY = "0.00002";
