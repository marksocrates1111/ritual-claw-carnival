import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying RitualClawCarnival with account:", deployer.address);

  const balance = await ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", ethers.formatEther(balance), "RITUAL");

  // Deploy the contract
  const ClawCarnival = await ethers.getContractFactory("RitualClawCarnival");
  const clawCarnival = await ClawCarnival.deploy();
  await clawCarnival.waitForDeployment();

  const contractAddress = await clawCarnival.getAddress();
  console.log("RitualClawCarnival deployed to:", contractAddress);

  // Fund the house with some RITUAL for prize payouts
  const houseFund = ethers.parseEther("0.01"); // Start with 0.01 RITUAL for testing
  console.log(`\nFunding house with ${ethers.formatEther(houseFund)} RITUAL...`);

  const fundTx = await clawCarnival.fundHouse({ value: houseFund });
  await fundTx.wait();
  console.log("House funded! Tx:", fundTx.hash);

  // Print summary
  console.log("\n═══════════════════════════════════════");
  console.log("  DEPLOYMENT SUMMARY");
  console.log("═══════════════════════════════════════");
  console.log(`  Contract:      ${contractAddress}`);
  console.log(`  Owner:         ${deployer.address}`);
  console.log(`  House Balance: ${ethers.formatEther(houseFund)} RITUAL`);
  console.log(`  Play Cost:     0.0001 RITUAL (test mode)`);
  console.log(`  Coin Prize:    0.00001 RITUAL`);
  console.log(`  Siggy Prize:   0.00002 RITUAL`);
  console.log("═══════════════════════════════════════");
  console.log("\n  Next steps:");
  console.log(`  1. Copy the contract address above`);
  console.log(`  2. Update CONTRACT_ADDRESS in src/lib/contract.ts`);
  console.log(`  3. Fund more house balance as needed:`);
  console.log(`     cast send ${contractAddress} "fundHouse()" --value 0.1ether --rpc-url $RITUAL_RPC_URL --private-key $PRIVATE_KEY`);
  console.log(`\n  To switch to PRODUCTION values later:`);
  console.log(`     cast send ${contractAddress} "setPrizes(uint256,uint256,uint256)" 1000000000000000 10000000000000000 20000000000000000 --rpc-url $RITUAL_RPC_URL --private-key $PRIVATE_KEY`);
  console.log(`     (That sets: playCost=0.001, coinPrize=0.01, siggyPrize=0.02)`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
