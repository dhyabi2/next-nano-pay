/**
 * Records which blocks and order ids were used. claim() must be atomic: of two
 * concurrent calls for one block, exactly one returns true. Share one store per
 * receiving account across every server (a KV/D1/Redis-backed store in production).
 */
export interface ClaimStore {
    claim(blockHash: string, orderId: string): Promise<boolean>;
    claimed(blockHash: string): Promise<boolean>;
}
/** In-process claims. A restart forgets them: use it for tests or a single long-lived process. */
export declare class MemoryClaimStore implements ClaimStore {
    private blocks;
    private orders;
    claim(blockHash: string, orderId: string): Promise<boolean>;
    claimed(blockHash: string): Promise<boolean>;
}
