import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { JsonRpcProvider, Contract, Interface, formatEther, parseEther } from "ethers";
import { useAccount, useBalance, useWalletClient, usePublicClient } from "wagmi";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import {
  CONTRACT_ABI,
  CONTRACT_ADDRESS,
  PLAY_COST,
  COIN_PRIZE_DISPLAY,
  SIGGY_PRIZE_DISPLAY,
  RITUAL_TESTNET,
} from "@/lib/contract";
import siggyImg from "@/assets/siggy.webp";
import coinImg from "@/assets/ritual-coin.png";
import clawImg from "@/assets/claw.png";
import greenBtn from "@/assets/green-button.png";

type Outcome = "miss" | "coin" | "siggy";

type ResultEntry = {
  id: string;
  outcome: Outcome;
  amount: string;
  txHash: string;
  ts: number;
};

type LeaderRow = {
  address: string;
  total: number;
  last24h: number;
};

declare global {
  interface Window {
    ethereum?: any;
  }
}

const OUTCOME_META: Record<Outcome, { label: string; tone: string }> = {
  miss: { label: "Missed!", tone: "text-muted-foreground" },
  coin: { label: "Coin grabbed!", tone: "text-arcade-gold" },
  siggy: { label: "SIGGY JACKPOT!", tone: "text-arcade-pink" },
};

const PRIZE_LAYOUT: { type: "coin" | "siggy"; left: number; bottom: number; size: number; rot: number }[] = [
  { type: "coin", left: 8, bottom: 4, size: 44, rot: -8 },
  { type: "siggy", left: 24, bottom: 6, size: 70, rot: 4 },
  { type: "coin", left: 42, bottom: 3, size: 40, rot: 12 },
  { type: "coin", left: 56, bottom: 8, size: 38, rot: -4 },
  { type: "siggy", left: 70, bottom: 4, size: 64, rot: -6 },
  { type: "coin", left: 86, bottom: 6, size: 42, rot: 10 },
  { type: "coin", left: 16, bottom: 22, size: 32, rot: 6 },
  { type: "siggy", left: 50, bottom: 26, size: 50, rot: -2 },
  { type: "coin", left: 78, bottom: 24, size: 34, rot: -10 },
];

// Frontend-only fallback probabilities (used when contract isn't deployed)
const FALLBACK_PROBS = { coin: 0.35, siggy: 0.15 }; // miss = 0.50
const TOKEN_ADDRESS = "0x0000000000000000000000000000000000000000";

const LEADERBOARD_KEY = "ritual-claw-leaderboard-v1";

type LBStore = Record<string, { plays: { ts: number; amount: number }[] }>;

function loadLB(): LBStore {
  try {
    return JSON.parse(localStorage.getItem(LEADERBOARD_KEY) || "{}");
  } catch {
    return {};
  }
}
function saveLB(s: LBStore) {
  localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(s));
}
function recordPlay(addr: string, amount: number) {
  if (!addr || amount <= 0) return;
  const s = loadLB();
  const k = addr.toLowerCase();
  if (!s[k]) s[k] = { plays: [] };
  s[k].plays.push({ ts: Date.now(), amount });
  // keep only last 30 days
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  s[k].plays = s[k].plays.filter((p) => p.ts > cutoff);
  saveLB(s);
}
function computeLB(): LeaderRow[] {
  const s = loadLB();
  const cutoff24 = Date.now() - 24 * 3600 * 1000;
  const rows: LeaderRow[] = Object.entries(s).map(([address, v]) => ({
    address,
    total: v.plays.reduce((a, p) => a + p.amount, 0),
    last24h: v.plays.filter((p) => p.ts > cutoff24).reduce((a, p) => a + p.amount, 0),
  }));
  rows.sort((a, b) => b.total - a.total);
  return rows.slice(0, 10);
}

const DEPOSIT_KEY = "ritual-claw-deposit-v1";

export function ClawMachine() {
  // === wagmi hooks — RPC goes through direct HTTP transport, not MetaMask ===
  const { address: wagmiAddress, isConnected } = useAccount();
  const { data: walletClient } = useWalletClient();
  const publicClient = usePublicClient();
  const { data: balanceData, refetch: refetchBalance } = useBalance({ address: wagmiAddress });

  const account = isConnected && wagmiAddress ? wagmiAddress : null;
  const balance = balanceData ? formatEther(balanceData.value) : "0";

  const [deposit, setDeposit] = useState<number>(0);
  const [status, setStatus] = useState<string>("Connect wallet to play");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isDepositing, setIsDepositing] = useState(false);
  const [depositStep, setDepositStep] = useState<"idle" | "approving" | "depositing">("idle");
  const [approveTxHash, setApproveTxHash] = useState<string>("");
  const [depositTxHash, setDepositTxHash] = useState<string>("");
  const [clawX, setClawX] = useState(50);
  const [clawDrop, setClawDrop] = useState(false);
  const [clawClosed, setClawClosed] = useState(false);
  const [carrying, setCarrying] = useState<Outcome | null>(null);
  const [lockedTargetIdx, setLockedTargetIdx] = useState<number | null>(null);
  const [reveal, setReveal] = useState<Outcome | null>(null);
  const [history, setHistory] = useState<ResultEntry[]>([]);
  const [lastOutcome, setLastOutcome] = useState<Outcome | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderRow[]>(() => computeLB());
  const [copied, setCopied] = useState(false);
  const readProviderRef = useRef<JsonRpcProvider | null>(null);
  const mockMode = CONTRACT_ADDRESS === "0x0000000000000000000000000000000000000000";

  // Create a direct JSON-RPC provider for ethers read-only calls (event parsing etc)
  const getReadProvider = useCallback(() => {
    if (!readProviderRef.current) {
      readProviderRef.current = new JsonRpcProvider(RITUAL_TESTNET.rpcUrls[0], {
        chainId: RITUAL_TESTNET.chainId,
        name: RITUAL_TESTNET.chainName,
      }, { staticNetwork: true, polling: false, pollingInterval: 30000 });
    }
    return readProviderRef.current;
  }, []);

  // Update status when wagmi connects
  useEffect(() => {
    if (isConnected && account) {
      setStatus("Ready. Fund deposit to play.");
      // hydrate on-chain deposit
      if (!mockMode) {
        const rp = getReadProvider();
        const rc = new Contract(CONTRACT_ADDRESS, CONTRACT_ABI, rp);
        rc.depositOf(account).then((v: bigint) => {
          const val = parseFloat(formatEther(v));
          setDeposit(val);
          persistDeposit(account, val);
        }).catch(() => {});
      }
    }
  }, [isConnected, account, mockMode]);

  // Persist deposit per-wallet
  useEffect(() => {
    if (!account) return;
    try {
      const all = JSON.parse(localStorage.getItem(DEPOSIT_KEY) || "{}");
      setDeposit(Number(all[account.toLowerCase()] ?? 0));
    } catch {
      setDeposit(0);
    }
  }, [account]);

  const persistDeposit = useCallback((addr: string, value: number) => {
    try {
      const all = JSON.parse(localStorage.getItem(DEPOSIT_KEY) || "{}");
      all[addr.toLowerCase()] = value;
      localStorage.setItem(DEPOSIT_KEY, JSON.stringify(all));
    } catch {}
  }, []);

  // Wait for tx receipt via wagmi publicClient (direct HTTP transport)
  const waitForReceiptViem = useCallback(async (hash: `0x${string}`) => {
    if (!publicClient) return null;
    try {
      return await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    } catch {
      return null;
    }
  }, [publicClient]);

  const shortAddr = useMemo(
    () => (account ? `${account.slice(0, 6)}…${account.slice(-4)}` : ""),
    [account]
  );

  // Deposit native RITUAL via wagmi (uses direct HTTP transport, not MetaMask relay)
  const fundDeposit = useCallback(async () => {
    if (!account || !walletClient) return;
    setIsDepositing(true);
    setApproveTxHash("");
    setDepositTxHash("");
    const amountWei = parseEther(PLAY_COST);

    try {
      setDepositStep("depositing");
      setStatus(`Depositing ${PLAY_COST} RITUAL into the game…`);

      if (!mockMode) {
        const iface = new Interface(CONTRACT_ABI);
        const data = iface.encodeFunctionData("deposit", []) as `0x${string}`;

        // Send tx via wagmi walletClient (RPC through direct HTTP transport)
        const hash = await walletClient.sendTransaction({
          to: CONTRACT_ADDRESS as `0x${string}`,
          data,
          value: amountWei,
        });
        setDepositTxHash(hash);
        setStatus(`Deposit sent: ${hash.slice(0, 10)}… waiting receipt`);

        const receipt = await waitForReceiptViem(hash);
        if (!receipt || receipt.status === "reverted") throw new Error("Deposit failed");

        // Refresh on-chain deposit balance
        try {
          const rp = getReadProvider();
          const rc = new Contract(CONTRACT_ADDRESS, CONTRACT_ABI, rp);
          const onchain: bigint = await rc.depositOf(account);
          const v = parseFloat(formatEther(onchain));
          setDeposit(v);
          persistDeposit(account, v);
        } catch {}
        refetchBalance();
      } else {
        const hash = await walletClient.sendTransaction({
          to: account as `0x${string}`,
          value: 0n,
        });
        setDepositTxHash(hash);
        setStatus(`Deposit tx ${hash.slice(0, 10)}… waiting receipt`);
        await waitForReceiptViem(hash);
        const next = +(deposit + parseFloat(PLAY_COST)).toFixed(6);
        setDeposit(next);
        persistDeposit(account, next);
      }

      setDepositStep("idle");
      setStatus(`Deposit confirmed. DROP unlocked!`);
    } catch (e: any) {
      setDepositStep("idle");
      setStatus(e?.shortMessage ?? e?.reason ?? e?.message ?? "Deposit cancelled");
    } finally {
      setIsDepositing(false);
    }
  }, [account, deposit, persistDeposit, mockMode, walletClient, waitForReceiptViem, getReadProvider, refetchBalance]);

  // Connection is handled by RainbowKit ConnectButton — no manual connect needed
  const connect = useCallback(async () => {
    // RainbowKit handles connection via its modal
    setStatus("Use the Connect button above to connect your wallet.");
  }, []);

  // NOTE: On-chain event listening via contract.on() is disabled because
  // MetaMask's RPC relay for Ritual Chain doesn't support eth_newFilter.
  // Instead, play() parses the PlayResult event directly from the tx receipt.

  // Lock a target tile BEFORE the drop and return its index for the animation
  const lockTarget = useCallback((outcome: Outcome): number => {
    const candidateIdxs = PRIZE_LAYOUT
      .map((p, i) => ({ p, i }))
      .filter(({ p }) =>
        outcome === "siggy" ? p.type === "siggy" : outcome === "coin" ? p.type === "coin" : true
      );
    const pick = candidateIdxs[Math.floor(Math.random() * candidateIdxs.length)] ?? { p: PRIZE_LAYOUT[0], i: 0 };
    setLockedTargetIdx(pick.i);
    const targetX =
      outcome === "miss"
        ? Math.max(8, Math.min(92, pick.p.left + (Math.random() > 0.5 ? 15 : -15)))
        : pick.p.left;
    setClawX(targetX);
    return pick.i;
  }, []);

  const animateClaw = useCallback((outcome: Outcome) => {
    // Position is already locked via lockTarget(); just run the timeline.
    setTimeout(() => setClawDrop(true), 350);
    setTimeout(() => setClawClosed(true), 1300);
    setTimeout(() => {
      // Right after claw closes: pick up & reveal
      if (outcome !== "miss") {
        setCarrying(outcome);
        setReveal(outcome);
        setTimeout(() => setReveal(null), 1600);
      } else {
        setReveal("miss");
        setTimeout(() => setReveal(null), 1200);
      }
    }, 1500);
    setTimeout(() => setClawDrop(false), 1700);
    setTimeout(() => {
      setClawClosed(false);
      setCarrying(null);
      setLockedTargetIdx(null);
      setLastOutcome(outcome);
    }, 2800);
  }, []);

  const drop = useCallback(async () => {
    if (!account) {
      await connect();
      return;
    }
    if (isPlaying) return;
    const cost = parseFloat(PLAY_COST);
    if (deposit < cost) {
      setStatus(`Fund a ${PLAY_COST} RITUAL deposit before playing.`);
      return;
    }
    // Deduct deposit upfront
    const afterCost = +(deposit - cost).toFixed(6);
    setDeposit(afterCost);
    persistDeposit(account, afterCost);

    setIsPlaying(true);
    setLastOutcome(null);
    setStatus(`Dropping claw… −${PLAY_COST} RITUAL`);

    try {
      let outcome: Outcome;
      let amount = "0";

      if (mockMode) {
        // simulate
        await new Promise((r) => setTimeout(r, 600));
        const r = Math.random();
        if (r < FALLBACK_PROBS.siggy) {
          outcome = "siggy";
          amount = SIGGY_PRIZE_DISPLAY;
        } else if (r < FALLBACK_PROBS.siggy + FALLBACK_PROBS.coin) {
          outcome = "coin";
          amount = COIN_PRIZE_DISPLAY;
        } else {
          outcome = "miss";
        }
        const net = parseFloat(amount) - parseFloat(PLAY_COST);
        const newBal = (parseFloat(balance) + net).toFixed(6);
        setBalance(newBal);
        if (parseFloat(amount) > 0) {
          const credited = +(afterCost + parseFloat(amount)).toFixed(6);
          setDeposit(credited);
          persistDeposit(account, credited);
        }
        recordPlay(account, net);
        setLeaderboard(computeLB());
        const entry: ResultEntry = {
          id: `${Date.now()}`,
          outcome,
          amount,
          txHash: "",
          ts: Date.now(),
        };
        setHistory((h) => [entry, ...h].slice(0, 50));
      } else if (walletClient) {
        // Send play() via wagmi walletClient (direct HTTP transport)
        const iface = new Interface(CONTRACT_ABI);
        const data = iface.encodeFunctionData("play", []) as `0x${string}`;

        const txHash = await walletClient.sendTransaction({
          to: CONTRACT_ADDRESS as `0x${string}`,
          data,
        });
        setStatus(`Tx sent: ${txHash.slice(0, 10)}…`);

        const receipt = await waitForReceiptViem(txHash);
        if (!receipt) throw new Error("Transaction not confirmed");

        // Parse PlayResult event from receipt
        let parsedOutcome: Outcome = "miss";
        for (const log of receipt.logs) {
          try {
            const parsed = iface.parseLog({
              topics: log.topics as string[],
              data: log.data,
            });
            if (parsed?.name === "PlayResult") {
              const code = Number(parsed.args[1]);
              parsedOutcome = code === 2 ? "siggy" : code === 1 ? "coin" : "miss";
              amount = formatEther(parsed.args[2]);
              break;
            }
          } catch {}
        }
        outcome = parsedOutcome;
        // Refresh deposit balance
        try {
          const rp = getReadProvider();
          const rc = new Contract(CONTRACT_ADDRESS, CONTRACT_ABI, rp);
          const onchain: bigint = await rc.depositOf(account);
          const v = parseFloat(formatEther(onchain));
          setDeposit(v);
          persistDeposit(account, v);
        } catch {}
        refetchBalance();
        const entry: ResultEntry = {
          id: `${txHash}-0`,
          outcome,
          amount,
          txHash: txHash,
          ts: Date.now(),
        };
        setHistory((h) => [entry, ...h].slice(0, 50));
        recordPlay(account, parseFloat(amount) - parseFloat(PLAY_COST));
        setLeaderboard(computeLB());
      }

      // Lock the prize tile BEFORE the drop so the claw provably catches it
      lockTarget(outcome);
      animateClaw(outcome);
      setStatus(outcome === "miss" ? "So close!" : `You got a ${outcome}!`);
    } catch (e: any) {
      setStatus(e?.shortMessage ?? e?.message ?? "Transaction failed");
    } finally {
      setTimeout(() => setIsPlaying(false), 3000);
    }
  }, [account, balance, connect, isPlaying, mockMode, animateClaw, lockTarget, deposit, persistDeposit]);

  // Spacebar drop
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        drop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drop]);

  // Stats for share/download
  const stats = useMemo(() => {
    const wins = history.filter((h) => h.outcome !== "miss").length;
    const earned = history.reduce((a, h) => a + parseFloat(h.amount || "0"), 0);
    const spent = history.length * parseFloat(PLAY_COST);
    return { wins, earned, spent, net: earned - spent, plays: history.length };
  }, [history]);

  const downloadHistory = useCallback(() => {
    if (!history.length) return;
    const header = "time,outcome,reward_RITUAL,cost_RITUAL,net_RITUAL,tx_hash\n";
    const rows = history
      .map((h) => {
        const net = (parseFloat(h.amount || "0") - parseFloat(PLAY_COST)).toFixed(4);
        return `${new Date(h.ts).toISOString()},${h.outcome},${h.amount || "0"},${PLAY_COST},${net},${h.txHash || ""}`;
      })
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ritual-claw-history-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [history]);

  const buildShareText = useCallback(() => {
    const sign = stats.net >= 0 ? "+" : "";
    return (
      `I just played the Ritual Claw Machine 🐾🎮\n` +
      `Plays: ${stats.plays} · Wins: ${stats.wins}\n` +
      `Net: ${sign}${stats.net.toFixed(4)} RITUAL\n` +
      `Try to grab a Siggy from @ritualnet 👇\n` +
      window.location.href
    );
  }, [stats]);

  const copyAndShareOnX = useCallback(async () => {
    const text = buildShareText();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* clipboard may be blocked; still open X below */
    }
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener");
  }, [buildShareText]);

  return (
    <div className="min-h-screen bg-arcade-bg text-foreground flex flex-col items-center px-4 py-8 gap-6">
      <header className="w-full max-w-3xl text-center">
        <h1 className="font-display text-3xl md:text-5xl tracking-widest text-arcade-cyan drop-shadow-[0_0_18px_var(--arcade-cyan)]">
          RITUAL CLAW CARNIVAL
        </h1>
        <p className="mt-2 text-arcade-cyan/80 text-xs tracking-[0.3em] uppercase">
          Grab the Siggy · Win the Coin · On Ritual Chain
        </p>
        <div className="mt-3 flex justify-center">
          <ConnectButton showBalance={false} chainStatus="icon" accountStatus="address" />
        </div>
      </header>

      {/* Cabinet */}
      <div className="relative w-full max-w-xl rounded-3xl border-4 border-arcade-cyan/60 bg-arcade-cabinet p-4 shadow-[0_0_60px_-10px_var(--arcade-cyan)]">
        <div className="grid grid-cols-2 md:grid-cols-4 items-center rounded-xl bg-black/60 px-4 py-2 font-display text-arcade-cyan text-[9px] md:text-[11px] tracking-widest gap-2">
          <span>BAL: {parseFloat(balance).toFixed(4)}</span>
          <span>DEPOSIT: {deposit.toFixed(3)}</span>
          <span>COST: {PLAY_COST}</span>
          <span className="text-right">{account ? shortAddr : "NO WALLET"}</span>
        </div>

        {/* Glass bin */}
        <div className="relative mt-4 h-96 overflow-hidden rounded-xl border-2 border-arcade-cyan/40 bg-gradient-to-b from-arcade-glass-top to-arcade-glass-bot">
          <div className="absolute inset-x-3 top-2 h-1.5 rounded bg-arcade-cyan/40" />

          {/* Claw */}
          <div
            className="absolute top-0 transition-all duration-500 ease-out"
            style={{ left: `${clawX}%`, transform: "translateX(-50%)" }}
          >
            <div
              className="relative transition-all duration-700 ease-in-out"
              style={{ height: clawDrop ? 240 : 90 }}
            >
              {/* cable */}
              <div className="absolute left-1/2 top-0 h-full w-1 -translate-x-1/2 bg-gradient-to-b from-arcade-cyan/80 to-arcade-cyan/40" />
              {/* claw image at the bottom */}
              <div
                className="absolute left-1/2 -translate-x-1/2 transition-transform duration-300"
                style={{ bottom: -12, transform: `translateX(-50%) scaleX(${clawClosed ? 0.7 : 1})` }}
              >
                <img src={clawImg} alt="claw" className="h-20 w-20 object-contain pixelated" />
                {/* carrying prize hangs under claw */}
                {carrying && (
                  <img
                    src={carrying === "siggy" ? siggyImg : coinImg}
                    alt={carrying}
                    className="absolute left-1/2 top-14 h-12 w-12 -translate-x-1/2 object-contain pixelated"
                  />
                )}
              </div>
            </div>
          </div>

          {/* Prizes */}
          <div className="absolute inset-0 pointer-events-none">
            {PRIZE_LAYOUT.map((p, i) => {
              // Hide the locked prize once the claw has grabbed it
              const grabbed = lockedTargetIdx === i && (carrying !== null || reveal !== null);
              if (grabbed) return null;
              return (
                <img
                  key={i}
                  src={p.type === "siggy" ? siggyImg : coinImg}
                  alt={p.type}
                  className="absolute pixelated drop-shadow-[0_4px_8px_rgba(0,0,0,0.5)]"
                  style={{
                    left: `${p.left}%`,
                    bottom: `${p.bottom}px`,
                    width: p.size,
                    height: p.size,
                    transform: `translateX(-50%) rotate(${p.rot}deg)`,
                    objectFit: "contain",
                  }}
                />
              );
            })}
          </div>

          {/* Floor glow */}
          <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/60 to-transparent" />

          {/* Outcome reveal — appears the moment the claw closes */}
          {reveal && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center animate-in fade-in zoom-in duration-300">
              <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-arcade-cyan/60 bg-black/85 px-6 py-4 shadow-[0_0_40px_-5px_var(--arcade-cyan)]">
                {reveal !== "miss" && (
                  <img
                    src={reveal === "siggy" ? siggyImg : coinImg}
                    alt={reveal}
                    className="h-20 w-20 pixelated object-contain"
                  />
                )}
                <span className={`font-display text-sm tracking-widest ${OUTCOME_META[reveal].tone}`}>
                  OUTCOME: {reveal === "siggy" ? "SIGGY" : reveal === "coin" ? "COIN" : "MISS"}
                </span>
              </div>
            </div>
          )}

          {/* Outcome flash (after reveal) */}
          {lastOutcome && !reveal && (
            <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
              <div
                className={`rounded-xl border-2 border-arcade-cyan/40 bg-black/70 px-5 py-2 font-display text-sm tracking-widest ${OUTCOME_META[lastOutcome].tone}`}
              >
                {OUTCOME_META[lastOutcome].label}
              </div>
            </div>
          )}
        </div>

        {/* Action buttons: FUND + DROP */}
        <div className="mt-5 flex items-center justify-center gap-4">
          {account && deposit < parseFloat(PLAY_COST) && (
            <button
              onClick={fundDeposit}
              disabled={isDepositing}
              aria-label={`Fund ${PLAY_COST} RITUAL deposit`}
              className="relative disabled:opacity-60 transition-transform active:translate-y-1"
            >
              <img src={greenBtn} alt="" className="h-24 w-32 object-contain pixelated" />
              <span className="absolute inset-0 flex items-center justify-center font-display text-[10px] md:text-xs tracking-widest text-white drop-shadow-[0_2px_0_rgba(0,0,0,0.85)] -mt-1 text-center px-2">
                {depositStep === "approving" ? "APPROVE…" : depositStep === "depositing" ? "DEPOSIT…" : `FUND ${PLAY_COST}`}
              </span>
            </button>
          )}
          <button
            onClick={drop}
            disabled={isPlaying || (!!account && deposit < parseFloat(PLAY_COST))}
            aria-label="Drop the claw"
            className="group relative disabled:opacity-50 transition-transform active:translate-y-1"
          >
            <img src={greenBtn} alt="" className="h-24 w-32 object-contain pixelated" />
            <span className="absolute inset-0 flex items-center justify-center font-display text-[11px] md:text-sm tracking-widest text-white drop-shadow-[0_2px_0_rgba(0,0,0,0.85)] -mt-1">
              {isPlaying ? "…" : !account ? "CONNECT" : deposit < parseFloat(PLAY_COST) ? "FUND" : "DROP"}
            </span>
          </button>
        </div>

        <p className="mt-3 text-center text-[10px] text-muted-foreground tracking-wider">
          {status}
        </p>
        {(approveTxHash || depositTxHash) && (
          <div className="mt-2 flex flex-col items-center gap-1 text-[10px] font-mono text-arcade-cyan/80">
            {approveTxHash && (
              <a
                href={`${RITUAL_TESTNET.blockExplorerUrls[0]}/tx/${approveTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="hover:text-arcade-pink hover:underline"
              >
                approve: {approveTxHash.slice(0, 10)}…{approveTxHash.slice(-6)} ↗
              </a>
            )}
            {depositTxHash && (
              <a
                href={`${RITUAL_TESTNET.blockExplorerUrls[0]}/tx/${depositTxHash}`}
                target="_blank"
                rel="noreferrer"
                className="hover:text-arcade-pink hover:underline"
              >
                deposit: {depositTxHash.slice(0, 10)}…{depositTxHash.slice(-6)} ↗
              </a>
            )}
          </div>
        )}
      </div>

      {/* Payout legend (text only) */}
      <div className="grid w-full max-w-xl grid-cols-3 gap-3 text-center">
        {[
          { label: `MISS −${PLAY_COST}`, tone: "text-muted-foreground" },
          { label: `COIN +${COIN_PRIZE_DISPLAY}`, tone: "text-arcade-gold" },
          { label: `SIGGY +${SIGGY_PRIZE_DISPLAY}`, tone: "text-arcade-pink" },
        ].map((row, i) => (
          <div
            key={i}
            className={`rounded-xl border-2 border-arcade-cyan/40 bg-black/60 px-3 py-3 font-display text-[9px] md:text-[10px] tracking-widest ${row.tone}`}
          >
            {row.label}
          </div>
        ))}
      </div>

      {/* Leaderboard */}
      <div className="w-full max-w-xl">
        <h2 className="font-display tracking-widest text-arcade-cyan text-sm mb-2">LEADERBOARD</h2>
        <div className="rounded-xl border border-arcade-cyan/30 bg-black/40 overflow-hidden">
          <div className="grid grid-cols-12 px-3 py-2 text-[10px] font-display tracking-widest text-arcade-cyan/70 border-b border-arcade-cyan/20">
            <span className="col-span-1">#</span>
            <span className="col-span-5">WALLET</span>
            <span className="col-span-3 text-right">TOTAL</span>
            <span className="col-span-3 text-right">24H</span>
          </div>
          {leaderboard.length === 0 && (
            <p className="p-4 text-center text-xs text-muted-foreground">
              No players yet — be the first!
            </p>
          )}
          {leaderboard.map((row, i) => (
            <div key={row.address} className="grid grid-cols-12 px-3 py-2 text-xs items-center">
              <span className="col-span-1 text-arcade-gold">{i + 1}</span>
              <span className="col-span-5 font-mono text-arcade-cyan/90">
                {row.address.slice(0, 6)}…{row.address.slice(-4)}
                {account?.toLowerCase() === row.address && (
                  <span className="ml-1 text-arcade-pink">(you)</span>
                )}
              </span>
              <span className="col-span-3 text-right text-arcade-gold">
                {row.total >= 0 ? "+" : ""}{row.total.toFixed(4)}
              </span>
              <span className="col-span-3 text-right text-arcade-pink">
                {row.last24h >= 0 ? "+" : ""}{row.last24h.toFixed(4)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Recent plays */}
      <div className="w-full max-w-xl">
        <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
          <h2 className="font-display tracking-widest text-arcade-cyan text-sm">RECENT PLAYS</h2>
          <div className="flex gap-2">
            <button
              onClick={downloadHistory}
              disabled={!history.length}
              className="font-display text-[10px] tracking-widest px-3 py-1.5 rounded-md border border-arcade-cyan/40 bg-black/50 text-arcade-cyan hover:bg-arcade-cyan/10 disabled:opacity-40"
            >
              ⬇ DOWNLOAD CSV
            </button>
            <button
              onClick={copyAndShareOnX}
              disabled={!history.length}
              className="font-display text-[10px] tracking-widest px-3 py-1.5 rounded-md border border-arcade-pink/40 bg-black/50 text-arcade-pink hover:bg-arcade-pink/10 disabled:opacity-40"
            >
              {copied ? "✓ COPIED — OPENING X" : "COPY + SHARE ON X"}
            </button>
          </div>
        </div>
        {history.length > 0 && (
          <div className="mb-2 flex justify-between text-[10px] font-display tracking-widest text-arcade-cyan/70 px-1">
            <span>PLAYS: {stats.plays} · WINS: {stats.wins}</span>
            <span className={stats.net >= 0 ? "text-arcade-gold" : "text-arcade-pink"}>
              NET: {stats.net >= 0 ? "+" : ""}{stats.net.toFixed(4)} RITUAL
            </span>
          </div>
        )}
        <div className="rounded-xl border border-arcade-cyan/30 bg-black/40 overflow-hidden">
          <div className="grid grid-cols-12 px-3 py-2 text-[10px] font-display tracking-widest text-arcade-cyan/70 border-b border-arcade-cyan/20">
            <span className="col-span-3">TIME</span>
            <span className="col-span-3">OUTCOME</span>
            <span className="col-span-3 text-right">NET</span>
            <span className="col-span-3 text-right">TX</span>
          </div>
          {history.length === 0 && (
            <p className="p-4 text-center text-xs text-muted-foreground">No plays yet — drop the claw!</p>
          )}
          <div className="max-h-72 overflow-auto divide-y divide-arcade-cyan/10">
            {history.map((h) => {
              const net = parseFloat(h.amount || "0") - parseFloat(PLAY_COST);
              return (
                <div key={h.id} className="grid grid-cols-12 px-3 py-2 text-xs items-center">
                  <span className="col-span-3 text-arcade-cyan/70 font-mono text-[10px]">
                    {new Date(h.ts).toLocaleTimeString()}
                  </span>
                  <span className={`col-span-3 ${OUTCOME_META[h.outcome].tone}`}>
                    {OUTCOME_META[h.outcome].label}
                  </span>
                  <span className={`col-span-3 text-right ${net >= 0 ? "text-arcade-gold" : "text-muted-foreground"}`}>
                    {net >= 0 ? "+" : ""}{net.toFixed(4)}
                  </span>
                  <span className="col-span-3 text-right">
                    {h.txHash ? (
                      <a
                        href={`${RITUAL_TESTNET.blockExplorerUrls[0]}/tx/${h.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-arcade-pink hover:underline"
                      >
                        tx ↗
                      </a>
                    ) : (
                      <span className="text-muted-foreground">demo</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <footer className="flex flex-col items-center gap-2 pb-4">
        <a
          href="https://x.com/ritualnet"
          target="_blank"
          rel="noreferrer"
          className="font-display text-arcade-cyan hover:text-arcade-pink text-xs tracking-widest underline-offset-4 hover:underline"
        >
          @ritualnet
        </a>
        <span className="text-[10px] text-muted-foreground tracking-widest">
          PRESS SPACE OR DROP
        </span>
      </footer>
    </div>
  );
}
