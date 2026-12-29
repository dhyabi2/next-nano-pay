import type { ClaimStore } from "./claims.js";
import { type CheckedPayment, type NodeOptions } from "./verify.js";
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
export declare function createNanoPay(opts: NanoPayOptions): <C = unknown>(price: Price, handler: PaidHandler<C>) => (request: Request, context: C) => Promise<Response>;
