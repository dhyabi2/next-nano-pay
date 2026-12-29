/** A payment that does not satisfy the requirements (HTTP 402). */
export declare class PaymentRefused extends Error {
}
/** The node could not be asked (HTTP 503); nothing was consumed. */
export declare class NodeUnavailable extends Error {
}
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
/** https anywhere, plain http only to a local or private address, no credentials in the URL. */
export declare function checkNodeUrl(raw: string): string;
/**
 * Ask the node whether blockHash is a confirmed send of exactly priceRaw to payTo
 * whose representative commits to orderId, seen within maxAgeSec. Reads only.
 */
export declare function checkPayment(node: NodeOptions, p: {
    orderId: unknown;
    blockHash: unknown;
    payTo: string;
    priceRaw: bigint;
    maxAgeSec?: number;
    now?: number;
}): Promise<CheckedPayment>;
