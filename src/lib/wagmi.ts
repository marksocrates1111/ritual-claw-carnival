import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { http, type Chain } from 'wagmi';

// ═══════════════════════════════════════════════════════════════
// Ritual Chain definition for wagmi/viem
// This uses a DIRECT HTTP transport — all RPC calls bypass
// MetaMask's broken relay and go straight to the Ritual RPC.
// ═══════════════════════════════════════════════════════════════
export const ritualChain: Chain = {
  id: 1979,
  name: 'Ritual',
  nativeCurrency: { name: 'RITUAL', symbol: 'RITUAL', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.ritualfoundation.org'] },
  },
  blockExplorers: {
    default: { name: 'Ritual Explorer', url: 'https://explorer.ritualfoundation.org' },
  },
  testnet: true,
};

// wagmi config with RainbowKit defaults
// The key fix: `transports` routes ALL RPC calls through a direct HTTP
// connection to the Ritual RPC, completely bypassing MetaMask's relay.
export const wagmiConfig = getDefaultConfig({
  appName: 'Ritual Claw Carnival',
  projectId: 'ritual-claw-carnival', // WalletConnect project ID (any placeholder for dev)
  chains: [ritualChain],
  transports: {
    [ritualChain.id]: http('https://rpc.ritualfoundation.org'),
  },
  ssr: true,
});
