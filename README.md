# next-nano-pay

Charge per request in **Nano (XNO)** from [Next.js](https://nextjs.org) App Router route handlers. Payments go straight to your own account, and **your own node** checks them. There is no processor and no key on the server, and each payment is accepted once.

A request without payment gets a **402** with x402-style requirements: `network: "nano:mainnet"`, `scheme: "exact"`, `payTo`, and `maxAmountRequired` in raw (1 XNO = 10^30 raw). A paid request reaches your handler, which receives the checked payment as a third argument.

```ts
// lib/pay.ts
import { createNanoPay, MemoryClaimStore } from "next-nano-pay";

export const withNanoPay = createNanoPay({
  payTo: "nano_1yourshop...",
  node: { url: "http://127.0.0.1:7076" },          // https, or http to a local/private address
  claims: new MemoryClaimStore(),                  // use a shared store in production
});
```

```ts
// app/api/report/[id]/route.ts
import { withNanoPay } from "@/lib/pay";

export const GET = withNanoPay<{ params: Promise<{ id: string }> }>("0.001", async (request, { params }, payment) => {
  const { id } = await params;
  return Response.json({ id, paidBy: payment.payer });
});
```

The price is an XNO amount, or a function of the `Request` that returns one (it may be async), such as `(req) => new URL(req.url).searchParams.get("tier") === "pro" ? "0.01" : "0.001"`. A static price is checked when the route module loads. The response your handler returns is passed through with an `X-PAYMENT-RESPONSE` header carrying the block hash.

## Install

```
npm install github:dhyabi2/next-nano-pay
```

It uses only `Request`, `Response` and `fetch`, so it has no dependency on `next` itself. Tested with Next.js 16.5 (`next build` + `next start`, Node runtime).

## Paying

1. Make a random order id: `newOrderId()`.
2. From your wallet, send **exactly** `maxAmountRequired` raw to `payTo`. On that send block, set the representative to `commitmentAccount(orderId, payTo, maxAmountRequired)`.
3. Once the block is confirmed, repeat the request with `X-PAYMENT: encodePayment(orderId, blockHash)`.

Only the block hash is on the ledger, and the order id stays secret until the payer presents it. So someone who sees the block on chain cannot spend it first. This binding (`xno-binding/v1/rep`) is the same one used by [hono-nano-pay](https://github.com/dhyabi2/hono-nano-pay) and [go-micro-x402-nano](https://github.com/dhyabi2/go-micro-x402-nano), and the commitment vectors are shared across them.

The wrapper calls only `block_info` and checks that the block is:

- a confirmed `send` state block;
- to `payTo`;
- for exactly the price;
- carrying the commitment for that order id;
- seen within `maxAgeSec` (900 s by default).

The block and order id are then claimed in the `ClaimStore` before your handler runs. The response carries `X-PAYMENT-RESPONSE: <block hash>`.

| Outcome | Status |
|---|---|
| No payment, or a refused payment | 402 with requirements and a reason |
| Payment already used | 402 |
| Node unreachable | 503. Nothing is consumed, so retry with the same payment |

## Claim stores

`MemoryClaimStore` forgets everything on restart, and every instance has its own. In production, implement `ClaimStore` on a shared atomic store such as Redis, Vercel KV/Upstash or a database table with a unique key on the block hash. On serverless deployments every invocation may run in a new instance, so `MemoryClaimStore` is for local development only. Of two concurrent `claim()` calls for one block, exactly one must return `true`. Use one store per receiving account across all your servers.

## Limits

- The payment is consumed before your handler runs, as in x402 settle-then-serve. If your handler fails, the payer has paid.
- Paying changes the sender account's representative until its next block, so pay from a dedicated spending account.
- Sends are final. Refund by sending XNO back.

## Tests

```
npm test          # vitest
```

The tests cover:

- address encoding against the burn and genesis accounts;
- commitment vectors shared with the Go package;
- the 402 body;
- single use on any path;
- every refusal: destination, over- and underpayment, someone else's block, an unbound representative, unconfirmed, not a send, too old;
- node failure;
- configuration checks;
- route `params` and the handler's own headers passed through, and a price computed from the request.

The package was also run inside a real Next.js 16.5 app (`next build` + `next start`) against a stub node: 402, then 200 with `X-PAYMENT-RESPONSE`, then 402 on replay.

## License

MIT
