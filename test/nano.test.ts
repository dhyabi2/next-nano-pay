import { describe, expect, it } from "vitest";
import {
  MemoryClaimStore, canonicalAccount, commitment, commitmentAccount, decodeAccount, encodeAccount,
  createNanoPay, encodePayment, newOrderId, rawFromXno,
} from "../src/index.ts";

const BURN = "nano_1111111111111111111111111111111111111111111111111111hifc8npp";
const GENESIS = "nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3";
const HASH_A = "A1B2C3D4E5F60718293A4B5C6D7E8F90A1B2C3D4E5F60718293A4B5C6D7E8F90";
const HASH_B = "0F1E2D3C4B5A69788796A5B4C3D2E1F00F1E2D3C4B5A69788796A5B4C3D2E1F0";
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

describe("accounts and amounts", () => {
  it("encodes the burn account and decodes the genesis key", () => {
    expect(encodeAccount(new Uint8Array(32))).toBe(BURN);
    expect(hex(decodeAccount(GENESIS)!).toUpperCase()).toBe("E89208DD038FBB269987689621D52292AE9C35941A7484756ECCED92A65093BA");
    expect(canonicalAccount("xrb_" + GENESIS.slice(5))).toBe(GENESIS);
  });
  it("refuses bad checksums and shapes", () => {
    for (const bad of [GENESIS.slice(0, -1) + "4", "nano_4" + BURN.slice(6), "nano_" + "1".repeat(59), "btc_" + BURN.slice(5), GENESIS.toUpperCase(), ""]) {
      expect(decodeAccount(bad)).toBeNull();
    }
  });
  it("converts XNO to raw exactly", () => {
    expect(rawFromXno("0.001")).toBe(10n ** 27n);
    expect(rawFromXno(".5")).toBe(5n * 10n ** 29n);
    expect(rawFromXno("0.000000000000000000000000000001")).toBe(1n);
    for (const bad of ["", "0", "-1", "1e3", "1.", "1,5", "0.0000000000000000000000000000001"]) {
      expect(() => rawFromXno(bad)).toThrow();
    }
  });
  it("matches the Go package's commitment vectors", () => {
    expect(hex(commitment("order-0001", BURN, "50000000000000000000000000000"))).toBe("86e75a339b908cc926a478c1a0e5eb5dd6fc612c1d3251eb661faa78135c36cf");
    expect(commitmentAccount("order-0001", BURN, "50000000000000000000000000000")).toBe("nano_33q9dassq66es6mcay83n5kypqgpzjikr9bkc9ope9xch1borfphgehj4ozj");
  });
});

type Block = Record<string, any>;

function fixture(price = "0.001", opts: { failNode?: boolean } = {}) {
  const payTo = encodeAccount(new Uint8Array(32).fill(0x22));
  const payer = encodeAccount(new Uint8Array(32).fill(0x11));
  const blocks = new Map<string, Block>();
  const now = Math.floor(Date.now() / 1000);
  const nodeFetch = (async (_url: any, init: any) => {
    if (opts.failNode) return new Response("down", { status: 502 });
    const body = JSON.parse(init.body);
    const b = blocks.get(body.hash);
    return Response.json(body.action === "block_info" && b ? b : { error: "Block not found" });
  }) as typeof fetch;
  const send = (hash: string, orderId: string, over: Partial<Block> = {}, rep?: string) => {
    blocks.set(hash, {
      block_account: payer,
      amount: rawFromXno(price).toString(),
      confirmed: "true",
      subtype: "send",
      local_timestamp: String(now - 60),
      contents: { type: "state", representative: rep ?? commitmentAccount(orderId, payTo, rawFromXno(price).toString()), link_as_account: payTo },
      ...over,
    });
  };
  const claims = new MemoryClaimStore();
  const withNanoPay = createNanoPay({ payTo, node: { url: "https://node.example/rpc", fetch: nodeFetch }, claims });
  let served = 0;
  const GET = withNanoPay<{ params: Promise<{ slug: string[] }> }>(price, async (_req, ctx, payment) => {
    served++;
    const { slug } = await ctx.params;
    return Response.json({ ok: true, payer: payment.payer, slug }, { headers: { "Cache-Control": "no-store" } });
  });
  const app = {
    request: (path: string, init: RequestInit = {}) =>
      GET(new Request("http://localhost" + path, init), { params: Promise.resolve({ slug: path.split("/").slice(2) }) }),
  };
  return { app, payTo, payer, send, claims, served: () => served };
}

describe("withNanoPay route handlers", () => {
  it("answers 402 with x402-style nano requirements", async () => {
    const f = fixture();
    const res = await f.app.request("/paid/report");
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.accepts[0]).toMatchObject({
      scheme: "exact", network: "nano:mainnet", asset: "XNO", payTo: f.payTo,
      maxAmountRequired: "1000000000000000000000000000", resource: "/paid/report", extra: { binding: "xno-binding/v1/rep" },
    });
  });

  it("serves a bound exact payment once, on any path", async () => {
    const f = fixture();
    const order = newOrderId();
    f.send(HASH_A, order);
    const pay = { "X-PAYMENT": encodePayment(order, HASH_A.toLowerCase()) };
    const ok = await f.app.request("/paid/a", { headers: pay });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("X-PAYMENT-RESPONSE")).toBe(HASH_A);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    expect(await ok.json()).toMatchObject({ payer: f.payer, slug: ["a"] });
    expect((await f.app.request("/paid/a", { headers: pay })).status).toBe(402);
    expect((await f.app.request("/paid/b", { headers: pay })).status).toBe(402);
    expect(f.served()).toBe(1);
  });

  it("refuses every payment that does not satisfy the price, the account or the binding", async () => {
    const f = fixture();
    const order = newOrderId();
    const other = newOrderId();
    const otherPayTo = encodeAccount(new Uint8Array(32).fill(0x33));
    const price = rawFromXno("0.001");
    const cases: [string, () => void, string][] = [
      ["wrong destination", () => f.send(HASH_A, order, { contents: { type: "state", representative: commitmentAccount(order, f.payTo, price.toString()), link_as_account: otherPayTo } }), order],
      ["overpaid", () => f.send(HASH_A, order, { amount: (price + 1n).toString() }), order],
      ["underpaid", () => f.send(HASH_A, order, { amount: (price - 1n).toString() }), order],
      ["someone else's block", () => f.send(HASH_A, order), other],
      ["plain representative", () => f.send(HASH_A, order, {}, f.payer), order],
      ["unconfirmed", () => f.send(HASH_A, order, { confirmed: "false" }), order],
      ["not a send", () => f.send(HASH_A, order, { subtype: "receive" }), order],
      ["too old", () => f.send(HASH_A, order, { local_timestamp: String(Math.floor(Date.now() / 1000) - 3600) }), order],
    ];
    for (const [name, setup, presented] of cases) {
      setup();
      const res = await f.app.request("/paid/x", { headers: { "X-PAYMENT": encodePayment(presented, HASH_A) } });
      expect(res.status, name).toBe(402);
    }
    for (const header of [encodePayment(order, HASH_B), encodePayment("not-an-order", HASH_A), encodePayment(order, "xyz"), "%%%", btoa('{"scheme":"exact","network":"base","payload":{}}')]) {
      expect((await f.app.request("/paid/x", { headers: { "X-PAYMENT": header } })).status).toBe(402);
    }
    // None of the refusals consumed the order: the right block still pays.
    f.send(HASH_A, order);
    expect((await f.app.request("/paid/x", { headers: { "X-PAYMENT": encodePayment(order, HASH_A) } })).status).toBe(200);
  });

  it("answers 503 and consumes nothing when the node is down", async () => {
    const f = fixture("0.001", { failNode: true });
    const order = newOrderId();
    const res = await f.app.request("/paid/x", { headers: { "X-PAYMENT": encodePayment(order, HASH_A) } });
    expect(res.status).toBe(503);
    expect(await f.claims.claimed(HASH_A)).toBe(false);
  });

  it("refuses bad configuration", () => {
    const claims = new MemoryClaimStore();
    const node = { url: "https://node.example/rpc" };
    expect(() => createNanoPay({ payTo: GENESIS.slice(0, -1) + "4", node, claims })).toThrow();
    for (const url of ["http://node.example/rpc", "https://u:p@node.example/rpc", "ftp://node.example"]) {
      expect(() => createNanoPay({ payTo: GENESIS, node: { url }, claims }), url).toThrow();
    }
    for (const url of ["http://127.0.0.1:7076", "http://localhost:7076", "http://192.168.1.5:7076", "http://[::1]:7076"]) {
      expect(() => createNanoPay({ payTo: GENESIS, node: { url }, claims }), url).not.toThrow();
    }
  });

  it("checks a static price at definition and prices per request", async () => {
    const withNanoPay = createNanoPay({ payTo: GENESIS, node: { url: "https://node.example/rpc" }, claims: new MemoryClaimStore() });
    expect(() => withNanoPay("1e3", () => new Response())).toThrow();
    const GET = withNanoPay((req) => (new URL(req.url).searchParams.get("tier") === "pro" ? "0.01" : "0.001"), () => new Response("x"));
    const pro = await (await GET(new Request("http://localhost/r?tier=pro"), {})).json();
    const basic = await (await GET(new Request("http://localhost/r"), {})).json();
    expect(pro.accepts[0].maxAmountRequired).toBe("10000000000000000000000000000");
    expect(basic.accepts[0].maxAmountRequired).toBe("1000000000000000000000000000");
  });
});
