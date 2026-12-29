import { canonicalAccount, commitmentAccount, validOrderId } from "./nano.ts";

const HASH_RE = /^[0-9A-F]{64}$/;
const MAX_RESPONSE = 64 * 1024;

/** A payment that does not satisfy the requirements (HTTP 402). */
export class PaymentRefused extends Error {}
/** The node could not be asked (HTTP 503); nothing was consumed. */
export class NodeUnavailable extends Error {}

export interface NodeOptions {
  url: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface CheckedPayment {
  blockHash: string;
  payer: string;
  payTo: string;
  amountRaw: string;
  orderId: string;
}

function isLocalHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h === "::1") return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}

/** https anywhere, plain http only to a local or private address, no credentials in the URL. */
export function checkNodeUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("invalid node URL");
  }
  if (u.username || u.password) throw new Error("put node credentials in headers, not the URL");
  if (u.protocol === "https:") return raw;
  if (u.protocol === "http:" && isLocalHost(u.hostname)) return raw;
  throw new Error("node URL must be https, or http to a local or private address");
}

async function blockInfo(node: NodeOptions, hash: string): Promise<Record<string, any>> {
  const doFetch = node.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(node.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(node.headers ?? {}) },
      body: JSON.stringify({ action: "block_info", json_block: "true", hash }),
      signal: AbortSignal.timeout(node.timeoutMs ?? 5000),
    });
  } catch (e) {
    throw new NodeUnavailable(`node request failed: ${(e as Error).message}`);
  }
  if (!res.ok) throw new NodeUnavailable(`node answered ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_RESPONSE) throw new NodeUnavailable("node response too large");
  let info: any;
  try {
    info = JSON.parse(text);
  } catch {
    throw new NodeUnavailable("node answered with invalid JSON");
  }
  if (!info || typeof info !== "object") throw new NodeUnavailable("node answered with a non-object");
  if (info.error) throw new PaymentRefused("block is not a confirmed send"); // e.g. "Block not found"
  return info;
}

/**
 * Ask the node whether blockHash is a confirmed send of exactly priceRaw to payTo
 * whose representative commits to orderId, seen within maxAgeSec. Reads only.
 */
export async function checkPayment(
  node: NodeOptions,
  p: { orderId: unknown; blockHash: unknown; payTo: string; priceRaw: bigint; maxAgeSec?: number; now?: number },
): Promise<CheckedPayment> {
  const payTo = canonicalAccount(p.payTo);
  if (!payTo) throw new PaymentRefused("invalid pay-to account");
  if (!validOrderId(p.orderId)) throw new PaymentRefused("invalid order id");
  const hash = typeof p.blockHash === "string" ? p.blockHash.trim().toUpperCase() : "";
  if (!HASH_RE.test(hash)) throw new PaymentRefused("invalid block hash");
  const info = await blockInfo(node, hash);
  const contents = info.contents ?? {};
  if (info.confirmed !== "true" || info.subtype !== "send" || contents.type !== "state") {
    throw new PaymentRefused("block is not a confirmed send");
  }
  if (canonicalAccount(contents.link_as_account ?? "") !== payTo) {
    throw new PaymentRefused("block does not pay the required account");
  }
  const price = p.priceRaw.toString();
  if (typeof info.amount !== "string" || !/^\d+$/.test(info.amount) || BigInt(info.amount) !== p.priceRaw) {
    throw new PaymentRefused("block amount is not the exact price");
  }
  if (canonicalAccount(contents.representative ?? "") !== commitmentAccount(p.orderId, payTo, price)) {
    throw new PaymentRefused("block representative does not commit to this order");
  }
  const maxAge = p.maxAgeSec ?? 900;
  if (maxAge > 0) {
    const ts = Number(info.local_timestamp);
    const now = p.now ?? Math.floor(Date.now() / 1000);
    if (!Number.isFinite(ts) || ts <= 0 || now - ts > maxAge) {
      throw new PaymentRefused("block is older than the payment window");
    }
  }
  const payer = canonicalAccount(info.block_account ?? "");
  if (!payer) throw new PaymentRefused("invalid block account");
  return { blockHash: hash, payer, payTo, amountRaw: price, orderId: p.orderId };
}
