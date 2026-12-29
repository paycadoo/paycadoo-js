import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createPaycadooClient } from "../client.js";
import {
  PaycadooHttpError,
  PaycadooNetworkError,
  PaycadooTimeoutError,
} from "../errors.js";
import type { PaycadooClientOptions } from "../types.js";

/**
 * Answers that break off after the headers, over a real socket: by then the
 * server may have started the payment, so the client must not call it a refusal.
 */
type Answer = (response: ServerResponse) => void;

const PAYMENT = {
  orderId: "o1",
  paymentMethodId: "card",
  ip: "203.0.113.7",
  userAgentHeader: "Mozilla/5.0",
  acceptHeader: "text/html",
} as const;

const begin = (response: ServerResponse, status: number) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.write('{"id":"p1",');
};

const stalls =
  (status = 201): Answer =>
  (response) =>
    begin(response, status);

const breaksOff =
  (status = 201): Answer =>
  (response) => {
    begin(response, status);
    setTimeout(() => response.destroy(), 20);
  };

const answers: Answer = (response) => {
  response.writeHead(201, { "content-type": "application/json" });
  response.end('{"id":"p1","status":"PENDING"}');
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The last answer repeats. */
const clientOver = async (
  script: Answer[],
  options: Partial<PaycadooClientOptions> = {},
) => {
  const requests: IncomingHttpHeaders[] = [];
  const server = createServer((request, response) => {
    requests.push(request.headers);
    request.resume();
    script[Math.min(requests.length, script.length) - 1]?.(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });

  const { port } = server.address() as AddressInfo;
  const client = createPaycadooClient({
    apiKey: "test-key",
    endpoint: `http://127.0.0.1:${port}`,
    retry: { baseDelayMs: 0, maxDelayMs: 0 },
    ...options,
  });
  return { client, requests };
};

const SHORT_ATTEMPT = { timeoutMs: 200, totalTimeoutMs: 5_000 };

describe("an answer that breaks off after its headers", () => {
  it("should be an attempt timeout, sent once without a key", async () => {
    const { client, requests } = await clientOver([stalls()]);

    const error = await client.payments.create(PAYMENT, SHORT_ATTEMPT).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PaycadooTimeoutError);
    expect(error).toMatchObject({ scope: "attempt", attempts: 1 });
    expect(requests).toHaveLength(1);
  });

  it("should be a total timeout once the whole budget is gone", async () => {
    const { client, requests } = await clientOver([stalls()]);

    const error = await client.payments
      .create(PAYMENT, { timeoutMs: 5_000, totalTimeoutMs: 200, idempotencyKey: "attempt-1" })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PaycadooTimeoutError);
    expect(error).toMatchObject({ scope: "total" });
    expect(requests).toHaveLength(1);
  });

  it("should be a network error, sent once without a key", async () => {
    const { client, requests } = await clientOver([breaksOff()]);

    await expect(client.payments.create(PAYMENT)).rejects.toThrow(PaycadooNetworkError);
    expect(requests).toHaveLength(1);
  });

  it.each([
    ["stalls", stalls()],
    ["breaks off", breaksOff()],
  ])("should be repeated under the same key when it %s", async (_name, broken) => {
    const { client, requests } = await clientOver([broken, answers]);

    await expect(
      client.payments.create(PAYMENT, { ...SHORT_ATTEMPT, idempotencyKey: "attempt-1" }),
    ).resolves.toMatchObject({ paymentId: "p1" });

    expect(requests.map((headers) => headers["idempotency-key"])).toEqual([
      "attempt-1",
      "attempt-1",
    ]);
  });

  it.each([201, 400, 503])(
    "should rethrow the caller's abort reason and not repeat, on a %i",
    async (status) => {
      const { client, requests } = await clientOver([stalls(status)]);
      const controller = new AbortController();
      const reason = new Error("caller gave up");
      setTimeout(() => controller.abort(reason), 200);

      await expect(
        client.payments.create(PAYMENT, {
          idempotencyKey: "attempt-1",
          signal: controller.signal,
        }),
      ).rejects.toBe(reason);
      expect(requests).toHaveLength(1);
    },
  );

  it.each([
    ["stalls", stalls(409)],
    ["breaks off", breaksOff(409)],
  ])("should keep the status of a refusal whose body %s", async (_name, broken) => {
    const { client, requests } = await clientOver([broken]);

    const error = await client.payments
      .create(PAYMENT, { ...SHORT_ATTEMPT, idempotencyKey: "attempt-1" })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PaycadooHttpError);
    expect(error).toMatchObject({ status: 409, code: undefined, body: undefined });
    expect(requests).toHaveLength(1);
  });
});
