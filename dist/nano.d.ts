/** 1 XNO = 10^30 raw. */
export declare const RAW_PER_XNO: bigint;
export declare const NETWORK = "nano:mainnet";
export declare const SCHEME = "exact";
export declare const ASSET = "XNO";
/** How a payment commits to its order: the send block's representative. */
export declare const BINDING = "xno-binding/v1/rep";
/** The nano_ address of a 32-byte public key. */
export declare function encodeAccount(pub: Uint8Array): string;
/** The public key of a valid address, or null (bad shape or checksum). */
export declare function decodeAccount(account: string): Uint8Array | null;
/** account in its nano_ spelling, or null when it is not a valid address. */
export declare function canonicalAccount(account: string): string | null;
/** "0.001" XNO -> 10^27 raw. Refuses more than 30 decimals, signs and exponents. */
export declare function rawFromXno(xno: string): bigint;
export declare function validOrderId(id: unknown): id is string;
/** A random 128-bit order id. The payer makes it and keeps it secret until it pays. */
export declare function newOrderId(): string;
/** SHA-256("xno-binding/v1/rep|" + orderId + "|" + payTo + "|" + priceRaw). */
export declare function commitment(orderId: string, payTo: string, priceRaw: string): Uint8Array;
/** The representative a payer sets on its send block to commit to orderId. */
export declare function commitmentAccount(orderId: string, payTo: string, priceRaw: string): string;
/** The X-PAYMENT header value for a sent, bound block. */
export declare function encodePayment(orderId: string, blockHash: string): string;
