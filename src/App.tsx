import { useEffect, useMemo, useState } from "react";
import { formatEther, zeroAddress } from "viem";
import {
  useAccount,
  useConnect,
  useDisconnect,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { FEE_RECIPIENT, NFT_ADDRESS, OPENSEA, SEADROP_ADDRESS, seaDropAbi } from "../shared/constants";

type Drop = {
  name: string;
  symbol: string;
  supply: number;
  maxSupply: number;
  priceWei: string;
  priceEth: string;
  maxPerWallet: number;
  startTime: number;
  endTime: number;
  chainTime: number;
  window: "live" | "upcoming" | "ended";
  explorer: string;
  chainId: number;
};

function pad(n: number) {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

function formatLeft(start: number, now: number) {
  const s = start - now;
  if (s <= 0) return "Public is live";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

export default function App() {
  const [drop, setDrop] = useState<Drop | null>(null);
  const [err, setErr] = useState("");
  const [minted, setMinted] = useState(0);
  const [tick, setTick] = useState(0);

  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors, isPending: connecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();
  const { writeContract, data: hash, isPending: writing, error: writeErr, reset } = useWriteContract();
  const { isLoading: waiting, isSuccess } = useWaitForTransactionReceipt({ hash });

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const res = await fetch("/api/drop");
        const data = (await res.json()) as Drop & { error?: string };
        if (!res.ok) throw new Error(data.error || "drop failed");
        if (live) setDrop(data);
      } catch (e) {
        if (live) setErr(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const id = setInterval(load, 4000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!address) return;
    let live = true;
    const load = async () => {
      const res = await fetch(`/api/stats?address=${address}`);
      const data = (await res.json()) as { minted?: string };
      if (live && data.minted) setMinted(Number(data.minted));
    };
    void load();
    const id = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [address, isSuccess]);

  const now = drop ? drop.chainTime + tick : 0;
  const left = drop ? formatLeft(drop.startTime, now) : "…";
  const remaining = drop ? Math.max(0, drop.maxSupply - drop.supply) : 0;
  const price = drop ? BigInt(drop.priceWei) : 0n;
  const onRobinhood = chainId === drop?.chainId;
  const canMint = Boolean(drop && isConnected && onRobinhood && drop.window === "live" && minted < drop.maxPerWallet && remaining > 0);

  const statusLabel = useMemo(() => {
    if (!drop) return "Loading";
    if (drop.window === "ended" || remaining === 0) return "Sold out / ended";
    if (drop.window === "upcoming") return "Opens soon";
    return "Public live";
  }, [drop, remaining]);

  function mint() {
    if (!drop) return;
    setErr("");
    reset();
    writeContract({
      address: SEADROP_ADDRESS,
      abi: seaDropAbi,
      functionName: "mintPublic",
      args: [NFT_ADDRESS, FEE_RECIPIENT, zeroAddress, 1n],
      value: price,
    });
  }

  const injected = connectors.find((c) => c.id === "injected") ?? connectors[0];

  return (
    <div className="page">
      <header className="nav">
        <div>
          <div className="mark">HOODBIRD</div>
          <div className="sub">4,500 on Robinhood Chain</div>
        </div>
        <div className="nav-right">
          <a href={OPENSEA} target="_blank" rel="noreferrer">
            OpenSea
          </a>
          {isConnected ? (
            <button className="btn ghost" onClick={() => disconnect()}>
              {address?.slice(0, 6)}…{address?.slice(-4)}
            </button>
          ) : (
            <button className="btn" disabled={connecting || !injected} onClick={() => injected && connect({ connector: injected })}>
              Connect wallet
            </button>
          )}
        </div>
      </header>

      <main className="hero">
        <p className="eyebrow">{statusLabel}</p>
        <h1>Mint a HoodBird</h1>
        <p className="lede">
          Public sale is {drop?.priceEth ?? "0.001"} ETH, one per wallet. You sign in your own wallet — this site never
          sees your key. Built to handle a crowd.
        </p>

        <div className="clock">{left}</div>

        <div className="stats">
          <div>
            <span>Minted</span>
            <b>
              {drop?.supply ?? "—"} / {drop?.maxSupply ?? 4500}
            </b>
          </div>
          <div>
            <span>Left</span>
            <b>{drop ? remaining : "—"}</b>
          </div>
          <div>
            <span>Price</span>
            <b>{drop ? `${drop.priceEth} ETH` : "—"}</b>
          </div>
          <div>
            <span>Your mints</span>
            <b>{isConnected ? minted : "—"}</b>
          </div>
        </div>

        <div className="actions">
          {!isConnected ? (
            <button className="btn primary" disabled={connecting || !injected} onClick={() => injected && connect({ connector: injected })}>
              Connect to mint
            </button>
          ) : !onRobinhood ? (
            <button className="btn primary" disabled={switching} onClick={() => switchChain({ chainId: 4663 })}>
              Switch to Robinhood Chain
            </button>
          ) : (
            <button className="btn primary" disabled={!canMint || writing || waiting} onClick={mint}>
              {writing || waiting ? "Confirm in wallet…" : drop?.window !== "live" ? "Waiting for public" : minted ? "Already minted" : `Mint · ${drop ? formatEther(price) : "0.001"} ETH`}
            </button>
          )}
        </div>

        {hash ? (
          <p className="ok">
            {isSuccess ? "Minted. " : "Submitted. "}
            <a href={`${drop?.explorer ?? ""}/tx/${hash}`} target="_blank" rel="noreferrer">
              View transaction
            </a>
          </p>
        ) : null}
        {err ? <p className="bad">{err}</p> : null}
        {writeErr ? <p className="bad">{writeErr.message}</p> : null}
      </main>

      <section className="faq">
        <h2>How this scales</h2>
        <p>
          Each collector mints from their own wallet. The site only serves the page and cached chain reads through
          Alchemy. There is no shared keystore and no server-side sniper.
        </p>
        <p>
          Need more than one? Use more wallets you control. Per-wallet cap is enforced on-chain (
          {drop?.maxPerWallet ?? 1}).
        </p>
      </section>
    </div>
  );
}
