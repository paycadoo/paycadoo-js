import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createPaycadooClient } from "../client.js";
import {
  PaycadooConfigError,
  PaycadooHttpError,
  PaycadooTimeoutError,
} from "../errors.js";
import {
  createFetchStub,
  hangs,
  jsonResponse,
  type ScriptedResponse,
} from "../testing/fetchStub.js";
import type { PaycadooClientOptions } from "../types.js";

/** Reading an order: the transport below a method is the same for all of them. */
const ORDER = { id: "o1" };

const refusal = (code: string) => jsonResponse({ code, message: code }, { status: 400 });

const clientWith = (
  responses: ScriptedResponse[],
  options: Partial<PaycadooClientOptions> = {},
) => {
  const stub = createFetchStub(responses);
  const client = createPaycadooClient({
    apiKey: "test-key",
    endpoint: "https://api.example.test",
    fetch: stub.fetch,
    retry: { baseDelayMs: 0, maxDelayMs: 0 },
    ...options,
  });
  return { client, stub };
};

describe("createSender", () => {
  describe("configuration", () => {
    it("should refuse to build a client without an api key", () => {
      expect(() => createPaycadooClient({ apiKey: "" })).toThrow(PaycadooConfigError);
    });

    it("should not let extra headers override the api key", async () => {
      const { client, stub } = clientWith([jsonResponse(ORDER)], {
        headers: { "x-api-key": "smuggled", "x-tenant": "acme" },
      });

      await client.orders.get("o1");

      expect(stub.calls[0]?.headers["x-api-key"]).toBe("test-key");
      expect(stub.calls[0]?.headers["x-tenant"]).toBe("acme");
    });

    it("should introduce itself with the version from package.json", async () => {
      const { version } = JSON.parse(
        readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
      ) as { version: string };
      const { client, stub } = clientWith([jsonResponse(ORDER)]);

      await client.orders.get("o1");

      expect(stub.calls[0]?.headers["user-agent"]).toBe(`paycadoo-js/${version}`);
    });

    it("should send only the caller's User-Agent when there is one", async () => {
      const { client, stub } = clientWith([jsonResponse(ORDER)], {
        headers: { "User-Agent": "my-shop/2" },
      });

      await client.orders.get("o1");

      expect(new Headers(stub.calls[0]?.headers).get("user-agent")).toBe("my-shop/2");
    });
  });

  describe("retries", () => {
    it("should retry a read three times on 500", async () => {
      const { client, stub } = clientWith([new Response("boom", { status: 500 })]);

      const error = await client.orders.get("o1").catch((e: unknown) => e);

      expect(stub.calls).toHaveLength(3);
      expect(error).toBeInstanceOf(PaycadooHttpError);
      expect((error as PaycadooHttpError).status).toBe(500);
      expect((error as PaycadooHttpError).attempts).toBe(3);
    });

    it("should not retry a 400", async () => {
      const { client, stub } = clientWith([new Response("nope", { status: 400 })]);

      await client.orders.get("o1").catch(() => undefined);

      expect(stub.calls).toHaveLength(1);
    });

    it("should recover when a later attempt succeeds", async () => {
      const { client, stub } = clientWith([
        new Response("boom", { status: 503 }),
        jsonResponse(ORDER),
      ]);

      await expect(client.orders.get("o1")).resolves.toEqual(ORDER);
      expect(stub.calls).toHaveLength(2);
    });

    it("should retry a network failure", async () => {
      const { client, stub } = clientWith([new TypeError("fetch failed")]);

      await client.orders.get("o1").catch(() => undefined);

      expect(stub.calls).toHaveLength(3);
    });
  });

  describe("timeouts", () => {
    it("should raise an attempt timeout and retry it", async () => {
      const { client, stub } = clientWith([hangs], { timeoutMs: 20 });

      const error = await client.orders.get("o1").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(PaycadooTimeoutError);
      expect((error as PaycadooTimeoutError).scope).toBe("attempt");
      expect(stub.calls).toHaveLength(3);
    });

    it("should stop at the total budget", async () => {
      const { client } = clientWith([hangs], { timeoutMs: 50, totalTimeoutMs: 30 });

      const error = await client.orders.get("o1").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(PaycadooTimeoutError);
      expect((error as PaycadooTimeoutError).scope).toBe("total");
    });

    it("should rethrow the caller's abort reason untouched and not retry", async () => {
      const controller = new AbortController();
      const reason = new Error("caller gave up");
      const { client, stub } = clientWith([hangs], { timeoutMs: 1_000 });

      const promise = client.orders.get("o1", { signal: controller.signal });
      setTimeout(() => controller.abort(reason), 10);

      await expect(promise).rejects.toBe(reason);
      expect(stub.calls).toHaveLength(1);
    });
  });

  describe("logging", () => {
    const makeLogger = () => {
      const logger = {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        child: vi.fn(() => logger),
      };
      return logger;
    };

    it("should keep variables out of the log by default", async () => {
      const logger = makeLogger();
      const { client } = clientWith([refusal("VALIDATION_ERROR")], { logger });

      await client.orders.get("secret-order").catch(() => undefined);

      expect(logger.error).toHaveBeenCalledTimes(1);
      const [payload] = logger.error.mock.calls[0] ?? [];
      expect(payload).not.toHaveProperty("variables");
      expect(JSON.stringify(payload)).not.toContain("secret-order");
    });

    it("should include variables when explicitly asked to", async () => {
      const logger = makeLogger();
      const { client } = clientWith([refusal("VALIDATION_ERROR")], {
        logger,
        logVariables: true,
      });

      await client.orders.get("secret-order").catch(() => undefined);

      const [payload] = logger.error.mock.calls[0] ?? [];
      expect(payload).toMatchObject({ variables: { params: { id: "secret-order" } } });
    });
  });

  describe("ping", () => {
    it("should resolve when the API accepts the key", async () => {
      const { client, stub } = clientWith([jsonResponse({ id: "p1" })]);

      await expect(client.ping()).resolves.toBe(true);
      expect(stub.calls[0]).toMatchObject({
        url: "https://api.example.test/v1/me",
        init: { method: "GET" },
      });
    });
  });
});
