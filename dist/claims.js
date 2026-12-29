/** In-process claims. A restart forgets them: use it for tests or a single long-lived process. */
export class MemoryClaimStore {
    blocks = new Set();
    orders = new Set();
    async claim(blockHash, orderId) {
        const hash = blockHash.toUpperCase();
        if (this.blocks.has(hash) || this.orders.has(orderId))
            return false;
        this.blocks.add(hash);
        this.orders.add(orderId);
        return true;
    }
    async claimed(blockHash) {
        return this.blocks.has(blockHash.toUpperCase());
    }
}
