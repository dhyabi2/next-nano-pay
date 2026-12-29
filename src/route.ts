import type { ClaimStore } from "./claims.ts";
import { ASSET, BINDING, canonicalAccount, NETWORK, rawFromXno, SCHEME } from "./nano.ts";
import { checkNodeUrl, checkPayment, NodeUnavailable, PaymentRefused, type CheckedPayment, type NodeOptions } from "./verify.ts";

export interface NanoPayOptions {
  /** The nano_ account that receives payments. */
  payTo: string;
  /** Your node's RPC: https, or http to a local/private address. Only block_info is called. */
  node: NodeOptions;
  /** Where used payments are recorded. Share it across every server paid to payTo. */
  claims: ClaimStore;
  description?: string;
  /** Refuse send blocks the node first saw longer ago than this (default 900 s; 0 = off). */
  maxAgeSec?: number;
}

/** A price in XNO ("0.001"), or a function of the request that returns one. */
export type Price = string | ((request: Request) => string | Promise<string>);

/** A Next.js route handler that also receives the checked payment. */
export type PaidHandler<C> = (request: Request, context: C, payment: CheckedPayment) => Response | Promise<Response>;

function decodePayment(header: string): { orderId?: unknown; block?: unknown } | null {
  try {
    const p = JSON.parse(atob(header.trim().replace(/-/g, "+").replace(/_/g, "/")));
    if (p?.scheme !== SCHEME || p?.network !== NETWORK || typeof p.payload !== "object") return null;
    return p.payload;
  } catch {
    return null;
  }
}

/**
 * Configure once, then wrap App Router route handlers:
 *
 *   const withNanoPay = createNanoPay({ payTo, node, claims });
 *   export const GET = withNanoPay("0.001", (request, context, payment) => Response.json({ payer: payment.payer }));
 *
 * Without X-PAYMENT the route answers 402 with x402-style requirements (network nano:mainnet,
 * scheme exact, amount in raw). With one, the send block is checked against your node and
 * claimed once before the handler runs.
 */
export function createNanoPay(opts: NanoPayOptions) {
  const payTo = canonicalAccount(opts.payTo);
  if (!payTo) throw new Error("next-nano-pay: payTo is not a valid Nano account");
  checkNodeUrl(opts.node.url);
  if (!opts.claims) throw new Error("next-nano-pay: a claim store is required");

  return function withNanoPay<C = unknown>(price: Price, handler: PaidHandler<C>) {
    if (typeof price === "string") rawFromXno(price);
    else if (typeof price !== "function") throw new Error("next-nano-pay: price must be an XNO amount or a function");

    return async function paidRoute(request: Request, context: C): Promise<Response> {
      const priceRaw = rawFromXno(typeof price === "string" ? price : await price(request));
      const resource = new URL(request.url).pathname;
      const requirements = {
        scheme: SCHEME,
        network: NETWORK,
        maxAmountRequired: priceRaw.toString(),
        resource,
        description: opts.description ?? "",
        mimeType: "application/json",
        payTo,
        asset: ASSET,
        maxTimeoutSeconds: 60,
        extra: { binding: BINDING },
      };
      const challenge = (error: string) => Response.json({ x402Version: 1, accepts: [requirements], error }, { status: 402 });

      const header = request.headers.get("X-PAYMENT") ?? request.headers.get("PAYMENT-SIGNATURE");
      if (!header) return challenge("payment required");
      const payload = decodePayment(header);
      if (!payload) return challenge("payment is not a nano:mainnet exact payment");
      let paid: CheckedPayment;
      try {
        paid = await checkPayment(opts.node, {
          orderId: payload.orderId,
          blockHash: payload.block,
          payTo,
          priceRaw,
          maxAgeSec: opts.maxAgeSec,
        });
      } catch (e) {
        if (e instanceof PaymentRefused) return challenge(e.message);
        if (e instanceof NodeUnavailable) return Response.json({ error: "payment check unavailable, retry with the same payment" }, { status: 503 });
        throw e;
      }
      if (!(await opts.claims.claim(paid.blockHash, paid.orderId))) return challenge("payment already used");
      const res = await handler(request, context, paid);
      const out = new Response(res.body, res);
      out.headers.set("X-PAYMENT-RESPONSE", paid.blockHash);
      return out;
    };
  };
}
