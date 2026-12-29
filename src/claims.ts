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
export class MemoryClaimStore implements ClaimStore {
  private blocks = new Set<string>();
  private orders = new Set<string>();

  async claim(blockHash: string, orderId: string): Promise<boolean> {
    const hash = blockHash.toUpperCase();
    if (this.blocks.has(hash) || this.orders.has(orderId)) return false;
    this.blocks.add(hash);
    this.orders.add(orderId);
    return true;
  }

  async claimed(blockHash: string): Promise<boolean> {
    return this.blocks.has(blockHash.toUpperCase());
  }
}
