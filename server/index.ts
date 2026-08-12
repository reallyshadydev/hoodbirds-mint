import { createReadStream, existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { createPublicClient, defineChain, formatEther, http } from "viem";
import {
  CHAIN_ID,
  EXPLORER,
  FEE_RECIPIENT,
  NFT_ADDRESS,
  SEADROP_ADDRESS,
  nftAbi,
  seaDropAbi,
} from "../shared/constants.ts";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
loadEnv({ path: join(ROOT, ".env") });

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const alchemy = (process.env.ALCHEMY_API_KEY || "").trim();
const RPC =
  (process.env.RPC_URL || "").trim() ||
  (alchemy ? `https://robinhood-mainnet.g.alchemy.com/v2/${alchemy}` : "https://rpc.mainnet.chain.robinhood.com");

const robinhood = defineChain({
  id: CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});

const client = createPublicClient({ chain: robinhood, transport: http(RPC, { timeout: 12_000, retryCount: 1 }) });

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

type Bucket = { tokens: number; reset: number };
const buckets = new Map<string, Bucket>();
const RATE = { capacity: 40, refillMs: 1000, refill: 20 };

function clientIp(req: IncomingMessage): string {
  const xf = req.headers["x-forwarded-for"];
  if (typeof xf === "string" && xf.length) return xf.split(",")[0]!.trim();
  return req.socket.remoteAddress || "unknown";
}

function allow(ip: string): boolean {
  const now = Date.now();
  const b = buckets.get(ip) ?? { tokens: RATE.capacity, reset: now };
  const elapsed = now - b.reset;
  if (elapsed > 0) {
    b.tokens = Math.min(RATE.capacity, b.tokens + (elapsed / RATE.refillMs) * RATE.refill);
    b.reset = now;
  }
  if (b.tokens < 1) {
    buckets.set(ip, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(ip, b);
  return true;
}

let dropCache: { at: number; body: unknown } | null = null;
const DROP_TTL = 2000;

async function dropPayload() {
  const now = Date.now();
  if (dropCache && now - dropCache.at < DROP_TTL) return dropCache.body;
  const [name, symbol, maxSupply, totalSupply, drop, block] = await Promise.all([
    client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "name" }),
    client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "symbol" }),
    client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "maxSupply" }),
    client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "totalSupply" }),
    client.readContract({ address: SEADROP_ADDRESS, abi: seaDropAbi, functionName: "getPublicDrop", args: [NFT_ADDRESS] }),
    client.getBlock(),
  ]);
  const ts = Number(block.timestamp);
  const live = ts >= Number(drop.startTime) && ts <= Number(drop.endTime);
  const body = {
    name,
    symbol,
    nft: NFT_ADDRESS,
    seaDrop: SEADROP_ADDRESS,
    feeRecipient: FEE_RECIPIENT,
    explorer: EXPLORER,
    chainId: CHAIN_ID,
    supply: Number(totalSupply),
    maxSupply: Number(maxSupply),
    priceWei: drop.mintPrice.toString(),
    priceEth: formatEther(drop.mintPrice),
    maxPerWallet: drop.maxTotalMintableByWallet,
    startTime: Number(drop.startTime),
    endTime: Number(drop.endTime),
    chainTime: ts,
    window: live ? "live" : ts < Number(drop.startTime) ? "upcoming" : "ended",
    rpc: "/api/rpc",
  };
  dropCache = { at: now, body };
  return body;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > 1_000_000) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown, type = "application/json") {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": type,
    "cache-control": type.includes("json") ? "no-store" : "public, max-age=60",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  });
  res.end(raw);
}

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (req.method === "OPTIONS") {
    send(res, 204, "");
    return;
  }
  const ip = clientIp(req);
  if (!allow(ip)) {
    send(res, 429, { error: "Too many requests. Wait a second and retry." });
    return;
  }

  if (url.pathname === "/health" || url.pathname === "/api/health") {
    send(res, 200, { ok: true, rpc: alchemy ? "alchemy" : "public", users: "non-custodial" });
    return;
  }

  if (url.pathname === "/api/drop" && req.method === "GET") {
    try {
      send(res, 200, await dropPayload());
    } catch (err) {
      send(res, 502, { error: err instanceof Error ? err.message : "drop read failed" });
    }
    return;
  }

  if (url.pathname === "/api/stats" && req.method === "GET") {
    const addr = url.searchParams.get("address");
    if (!addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      send(res, 400, { error: "address required" });
      return;
    }
    try {
      const stats = await client.readContract({
        address: NFT_ADDRESS,
        abi: nftAbi,
        functionName: "getMintStats",
        args: [addr as `0x${string}`],
      });
      send(res, 200, { minted: stats[0].toString(), supply: stats[1].toString(), max: stats[2].toString() });
    } catch (err) {
      send(res, 502, { error: err instanceof Error ? err.message : "stats failed" });
    }
    return;
  }

  if (url.pathname === "/api/rpc" && req.method === "POST") {
    try {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw.toString("utf8")) as { method?: string };
      const method = parsed.method || "";
      if (method.startsWith("eth_send") || method === "personal_sign" || method.startsWith("eth_sign")) {
        send(res, 400, { error: "This RPC proxy is read-only. Sign and send from your wallet." });
        return;
      }
      const upstream = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: raw,
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
      });
      res.end(text);
    } catch (err) {
      send(res, 502, { error: err instanceof Error ? err.message : "rpc failed" });
    }
    return;
  }

  send(res, 404, { error: "not found" });
}

const dist = join(ROOT, "dist");
const isProd = process.env.NODE_ENV === "production" || existsSync(join(dist, "index.html"));

const server = createServer(async (req, res) => {
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const url = new URL(req.url || "/", `http://${host}`);
  if (url.pathname.startsWith("/api") || url.pathname === "/health") {
    await handleApi(req, res, url);
    return;
  }

  if (!isProd) {
    send(res, 200, "Dev API is up. Run the Vite frontend on :5174 or build + start.", "text/plain; charset=utf-8");
    return;
  }

  const file = url.pathname === "/" ? "/index.html" : url.pathname;
  const full = join(dist, file);
  const serve = existsSync(full) && !file.includes("..") ? full : join(dist, "index.html");
  res.writeHead(200, { "content-type": MIME[extname(serve)] || "application/octet-stream" });
  createReadStream(serve).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`HoodBirds mint  http://${HOST}:${PORT}  rpc=${alchemy ? "alchemy" : "public"}`);
});
