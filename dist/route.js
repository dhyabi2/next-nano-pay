import { ASSET, BINDING, canonicalAccount, NETWORK, rawFromXno, SCHEME } from "./nano.js";
import { checkNodeUrl, checkPayment, NodeUnavailable, PaymentRefused } from "./verify.js";
function decodePayment(header) {
    try {
        const p = JSON.parse(atob(header.trim().replace(/-/g, "+").replace(/_/g, "/")));
        if (p?.scheme !== SCHEME || p?.network !== NETWORK || typeof p.payload !== "object")
            return null;
        return p.payload;
    }
    catch {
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
export function createNanoPay(opts) {
    const payTo = canonicalAccount(opts.payTo);
    if (!payTo)
        throw new Error("next-nano-pay: payTo is not a valid Nano account");
    checkNodeUrl(opts.node.url);
    if (!opts.claims)
        throw new Error("next-nano-pay: a claim store is required");
    return function withNanoPay(price, handler) {
        if (typeof price === "string")
            rawFromXno(price);
        else if (typeof price !== "function")
            throw new Error("next-nano-pay: price must be an XNO amount or a function");
        return async function paidRoute(request, context) {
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
            const challenge = (error) => Response.json({ x402Version: 1, accepts: [requirements], error }, { status: 402 });
            const header = request.headers.get("X-PAYMENT") ?? request.headers.get("PAYMENT-SIGNATURE");
            if (!header)
                return challenge("payment required");
            const payload = decodePayment(header);
            if (!payload)
                return challenge("payment is not a nano:mainnet exact payment");
            let paid;
            try {
                paid = await checkPayment(opts.node, {
                    orderId: payload.orderId,
                    blockHash: payload.block,
                    payTo,
                    priceRaw,
                    maxAgeSec: opts.maxAgeSec,
                });
            }
            catch (e) {
                if (e instanceof PaymentRefused)
                    return challenge(e.message);
                if (e instanceof NodeUnavailable)
                    return Response.json({ error: "payment check unavailable, retry with the same payment" }, { status: 503 });
                throw e;
            }
            if (!(await opts.claims.claim(paid.blockHash, paid.orderId)))
                return challenge("payment already used");
            const res = await handler(request, context, paid);
            const out = new Response(res.body, res);
            out.headers.set("X-PAYMENT-RESPONSE", paid.blockHash);
            return out;
        };
    };
}
