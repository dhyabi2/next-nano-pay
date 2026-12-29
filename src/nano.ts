import { blake2b } from "@noble/hashes/blake2b";
import { sha256 } from "@noble/hashes/sha256";

const ALPHABET = "13456789abcdefghijkmnopqrstuwxyz";
const ACCOUNT_RE = /^(nano|xrb)_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/;
const ORDER_RE = /^[0-9a-f]{32}$/;

/** 1 XNO = 10^30 raw. */
export const RAW_PER_XNO = 10n ** 30n;
export const NETWORK = "nano:mainnet";
export const SCHEME = "exact";
export const ASSET = "XNO";
/** How a payment commits to its order: the send block's representative. */
export const BINDING = "xno-binding/v1/rep";

function encode5(bytes: Uint8Array, chars: number): string {
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  let out = "";
  for (let i = 0; i < chars; i++) {
    out = ALPHABET[Number(value & 31n)] + out;
    value >>= 5n;
  }
  return out;
}

function decode5(text: string): bigint {
  let value = 0n;
  for (const ch of text) value = (value << 5n) | BigInt(ALPHABET.indexOf(ch));
  return value;
}

function toBytes(value: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return out;
}

function checksum(pub: Uint8Array): Uint8Array {
  return blake2b(pub, { dkLen: 5 }).reverse();
}

/** The nano_ address of a 32-byte public key. */
export function encodeAccount(pub: Uint8Array): string {
  if (pub.length !== 32) throw new Error("a Nano public key is 32 bytes");
  const padded = new Uint8Array(35);
  padded.set(pub, 3);
  return "nano_" + encode5(padded, 52) + encode5(checksum(pub), 8);
}

/** The public key of a valid address, or null (bad shape or checksum). */
export function decodeAccount(account: string): Uint8Array | null {
  if (typeof account !== "string" || !ACCOUNT_RE.test(account)) return null;
  const body = account.slice(account.indexOf("_") + 1);
  const key = decode5(body.slice(0, 52));
  if (key >> 256n !== 0n) return null; // the 4 padding bits must be zero
  const pub = toBytes(key, 32);
  const sum = toBytes(decode5(body.slice(52)), 5);
  const want = checksum(pub);
  return sum.every((b, i) => b === want[i]) ? pub : null;
}

/** account in its nano_ spelling, or null when it is not a valid address. */
export function canonicalAccount(account: string): string | null {
  const pub = decodeAccount(account);
  return pub ? encodeAccount(pub) : null;
}

/** "0.001" XNO -> 10^27 raw. Refuses more than 30 decimals, signs and exponents. */
export function rawFromXno(xno: string): bigint {
  const m = /^(\d*)(?:\.(\d{1,30}))?$/.exec(xno.trim());
  if (!m || (m[1] === "" && m[2] === undefined)) throw new Error(`not an XNO amount: ${xno}`);
  const raw = BigInt(m[1] || "0") * RAW_PER_XNO + BigInt((m[2] ?? "").padEnd(30, "0") || "0");
  if (raw <= 0n) throw new Error(`not a positive XNO amount: ${xno}`);
  return raw;
}

export function validOrderId(id: unknown): id is string {
  return typeof id === "string" && ORDER_RE.test(id);
}

/** A random 128-bit order id. The payer makes it and keeps it secret until it pays. */
export function newOrderId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** SHA-256("xno-binding/v1/rep|" + orderId + "|" + payTo + "|" + priceRaw). */
export function commitment(orderId: string, payTo: string, priceRaw: string): Uint8Array {
  return sha256(new TextEncoder().encode(`${BINDING}|${orderId}|${payTo}|${priceRaw}`));
}

/** The representative a payer sets on its send block to commit to orderId. */
export function commitmentAccount(orderId: string, payTo: string, priceRaw: string): string {
  const canonical = canonicalAccount(payTo) ?? payTo;
  return encodeAccount(commitment(orderId, canonical, priceRaw));
}

/** The X-PAYMENT header value for a sent, bound block. */
export function encodePayment(orderId: string, blockHash: string): string {
  const json = JSON.stringify({
    x402Version: 1,
    scheme: SCHEME,
    network: NETWORK,
    payload: { orderId, block: blockHash.toUpperCase() },
  });
  return btoa(json);
}
