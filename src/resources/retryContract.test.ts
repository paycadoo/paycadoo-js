import { describe, expect, it } from "vitest";
import { createPaycadooClient } from "../client.js";
import { PaycadooHttpError, PaycadooTimeoutError } from "../errors.js";
import {
  createFetchStub,
  hangs,
  jsonResponse,
  type ScriptedResponse,
} from "../testing/fetchStub.js";
import type { RequestOptions } from "../types.js";

const ORDER_ID = "3f2b8c1e-4d5a-4f8b-9c2d-1a2b3c4d5e6f";
const PAYMENT_ID = "aa11bb22-cc33-4d44-8e55-ff6677889900";

type Client = ReturnType<typeof createPaycadooClient>;
type Call = (client: Client, options?: RequestOptions) => Promise<unknown>;

/**
 * The end of the chain: a real client over a stubbed `fetch`. What the resource
 * declares about retrying only matters if the transport honours it, and a
 * second HTTP attempt on any of these is a second charge.
 */
const clientOver = (...responses: ScriptedResponse[]) => {
  const stub = createFetchStub(responses);
  const client = createPaycadooClient({
    apiKey: "test-key",
    endpoint: "https://api.example.test",
    fetch: stub.fetch,
    retry: { baseDelayMs: 0, maxDelayMs: 0 },
  });
  return { client, stub };
};

const boom = () => new Response("boom", { status: 500 });

/** One attempt runs out quickly, while the whole call has room for more. */
const SHORT_ATTEMPT: RequestOptions = { timeoutMs: 10, totalTimeoutMs: 5_000 };

const PAYMENT = {
  orderId: ORDER_ID,
  paymentMethodId: "card",
  ip: "203.0.113.7",
  userAgentHeader: "Mozilla/5.0",
  acceptHeader: "text/html",
} as const;

const STARTED = {
  id: PAYMENT_ID,
  orderId: ORDER_ID,
  status: "PENDING",
  redirectUrl: "https://psp.test/pay",
  redirectIframeAllowed: false,
  rejectReason: null,
};

const writes: Array<[string, Call]> = [
  ["orders.create", (c, o) => c.orders.create({ merchantId: "m" } as never, o)],
  ["orders.refund", (c, o) => c.orders.refund({ orderId: ORDER_ID } as never, o)],
  ["orders.fillEmptyTitles", (c, o) =>
    c.orders.fillEmptyTitles([{ id: ORDER_ID, title: "Invoice 1" }], o)],
  ["payments.create", (c, o) => c.payments.create(PAYMENT, o)],
  ["payments.createManual", (c, o) =>
    c.payments.createManual({ orderId: ORDER_ID } as never, o)],
  ["payments.refund", (c, o) => c.payments.refund({ paymentId: PAYMENT_ID } as never, o)],
  ["subscriptions.create", (c, o) => c.subscriptions.create({} as never, o)],
  ["subscriptions.items.insert", (c, o) =>
    c.subscriptions.items.insert({ subscriptionId: "s1" } as never, o)],
  ["subscriptions.items.setEndsAt", (c, o) =>
    c.subscriptions.items.setEndsAt("i1", "2027-01-01T00:00:00Z", o)],
  ["subscriptions.items.end", (c, o) =>
    c.subscriptions.items.end({ externalId: "device-1" }, undefined, o)],
  ["vouchers.generateOne", (c, o) =>
    c.vouchers.generateOne({ groupId: "g1", startBalance: 100 }, o)],
  ["vouchers.generateMany", (c, o) =>
    c.vouchers.generateMany({ groupId: "g1", count: 10, startBalance: 100 }, o)],
];

describe("retry contract over the real transport", () => {
  it.each(writes)("should make exactly one HTTP attempt for %s on a 500", async (_name, call) => {
    const { client, stub } = clientOver(boom());

    await expect(call(client)).rejects.toThrow(PaycadooHttpError);

    expect(stub.calls).toHaveLength(1);
  });

  it.each(writes)("should not send %s again after a timeout", async (_name, call) => {
    const { client, stub } = clientOver(hangs);

    await expect(call(client, SHORT_ATTEMPT)).rejects.toThrow(PaycadooTimeoutError);

    expect(stub.calls).toHaveLength(1);
  });

  it("should repeat a write the caller declared safe", async () => {
    const { client, stub } = clientOver(boom());

    await client.subscriptions.items
      .end({ externalId: "device-1" }, undefined, { idempotent: true })
      .catch(() => undefined);

    expect(stub.calls).toHaveLength(3);
  });

  it("should repeat a price calculation, which writes nothing", async () => {
    const { client, stub } = clientOver(boom());

    await client.subscriptions.calculatePrice({} as never).catch(() => undefined);

    expect(stub.calls).toHaveLength(3);
  });

  describe("payments.create with an idempotency key", () => {
    it.each<[string, ScriptedResponse]>([
      ["a network failure", new TypeError("fetch failed")],
      ["a 503", new Response("boom", { status: 503 })],
      ["a timed-out attempt", hangs],
    ])("should repeat it under the same key after %s", async (_name, failure) => {
      const { client, stub } = clientOver(failure, jsonResponse(STARTED, { status: 201 }));

      await expect(
        client.payments.create(PAYMENT, { ...SHORT_ATTEMPT, idempotencyKey: "attempt-1" }),
      ).resolves.toMatchObject({ paymentId: PAYMENT_ID });

      expect(stub.calls.map(({ headers }) => headers["Idempotency-Key"])).toEqual([
        "attempt-1",
        "attempt-1",
      ]);
    });

    it("should not repeat it once the server has named the payment", async () => {
      const { client, stub } = clientOver(
        jsonResponse(
          { code: "PAYMENT_PROVIDER_ERROR", message: "no answer", paymentId: PAYMENT_ID },
          { status: 502 },
        ),
      );

      await expect(
        client.payments.create(PAYMENT, { idempotencyKey: "attempt-1" }),
      ).rejects.toMatchObject({ code: "PAYMENT_PROVIDER_ERROR", paymentId: PAYMENT_ID });

      expect(stub.calls).toHaveLength(1);
    });

    it("should respect a caller who does not want it repeated", async () => {
      const { client, stub } = clientOver(boom());

      await client.payments
        .create(PAYMENT, { idempotencyKey: "attempt-1", idempotent: false })
        .catch(() => undefined);

      expect(stub.calls).toHaveLength(1);
    });
  });

  it("should not repeat payments.create without a key even when told it is safe", async () => {
    const { client, stub } = clientOver(boom());

    await client.payments.create(PAYMENT, { idempotent: true }).catch(() => undefined);

    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]?.headers).not.toHaveProperty("Idempotency-Key");
  });

  it("should retry a read three times on a 500", async () => {
    const { client, stub } = clientOver(boom());

    await client.orders.get(ORDER_ID).catch(() => undefined);

    expect(stub.calls).toHaveLength(3);
  });

  it("should recover an existing order without a second create", async () => {
    const { client, stub } = clientOver(
      jsonResponse({ code: "ORDER_ALREADY_EXISTS", message: "exists" }, { status: 409 }),
      jsonResponse({ data: [{ id: ORDER_ID, merchantId: "invoice-1" }] }),
      jsonResponse({ url: "https://pay.test/existing" }),
    );

    const result = await client.orders.createIdempotent({ merchantId: "invoice-1" } as never);

    expect(result).toMatchObject({ reused: true, orderId: ORDER_ID });
    expect(stub.calls.filter((c) => c.init.method === "POST")).toHaveLength(1);
    expect(stub.calls).toHaveLength(3);
  });
});
