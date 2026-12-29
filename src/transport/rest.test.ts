import { describe, expect, it, vi } from "vitest";
import {
  PaycadooConfigError,
  PaycadooHttpError,
  isPaycadooErrorCode,
} from "../errors.js";
import {
  createFetchStub,
  jsonResponse,
  type ScriptedResponse,
} from "../testing/fetchStub.js";
import type { PaycadooClientOptions } from "../types.js";
import { createRestExecutor, nullIfMissing } from "./rest.js";

const restWith = (
  responses: ScriptedResponse[],
  options: Partial<PaycadooClientOptions> = {},
) => {
  const stub = createFetchStub(responses);
  const rest = createRestExecutor({
    apiKey: "test-key",
    endpoint: "https://api.example.test",
    fetch: stub.fetch,
    retry: { baseDelayMs: 0, maxDelayMs: 0 },
    ...options,
  });
  return { rest, stub };
};

const apiError = (status: number, code: string, extra: object = {}) =>
  jsonResponse({ code, message: `${code} happened`, ...extra }, { status });

const GET_ORDER = {
  method: "GET",
  path: "/v2/orders/{id}",
  params: { id: "o1" },
} as const;

describe("createRestExecutor", () => {
  describe("request", () => {
    it("should send a GET without a body, with the api key and a request id", async () => {
      const { rest, stub } = restWith([jsonResponse({ id: "o1" })]);

      await expect(rest(GET_ORDER)).resolves.toEqual({ id: "o1" });

      const [call] = stub.calls;
      expect(call?.url).toBe("https://api.example.test/v2/orders/o1");
      expect(call?.init.method).toBe("GET");
      expect(call?.init.body).toBeUndefined();
      expect(call?.headers["content-type"]).toBeUndefined();
      expect(call?.headers["x-api-key"]).toBe("test-key");
      expect(call?.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("should send the body of a write as JSON", async () => {
      const { rest, stub } = restWith([jsonResponse({ refundId: "r1" }, { status: 201 })]);

      await rest({
        method: "POST",
        path: "/v2/payments/{id}/refunds",
        params: { id: "p1" },
        body: { amount: 100 },
      });

      expect(stub.calls[0]?.init.method).toBe("POST");
      expect(stub.calls[0]?.body).toEqual({ amount: 100 });
      expect(stub.calls[0]?.headers["content-type"]).toBe("application/json");
    });

    it("should repeat array parameters and leave out empty ones", async () => {
      const { rest, stub } = restWith([jsonResponse({ data: [] })]);

      await rest({
        method: "GET",
        path: "/v2/subscription-items",
        query: { externalProductId: ["a b", "2&3"], state: undefined, externalId: "d1" },
      });

      expect(stub.calls[0]?.url).toBe(
        "https://api.example.test/v2/subscription-items?externalProductId=a+b&externalProductId=2%263&externalId=d1",
      );
    });

    it("should encode path parameters", async () => {
      const { rest, stub } = restWith([jsonResponse({})]);

      await rest({ ...GET_ORDER, params: { id: "a/b?c" } });

      expect(stub.calls[0]?.url).toBe("https://api.example.test/v2/orders/a%2Fb%3Fc");
    });

    it.each(["", ".", ".."])(
      "should refuse %j as a path parameter before any request",
      async (id) => {
        const { rest, stub } = restWith([jsonResponse({})]);

        await expect(rest({ ...GET_ORDER, params: { id } })).rejects.toThrow(
          PaycadooConfigError,
        );
        expect(stub.calls).toHaveLength(0);
      },
    );
  });

  describe("retries", () => {
    it("should retry a GET", async () => {
      const { rest, stub } = restWith([
        new Response("boom", { status: 503 }),
        jsonResponse({ id: "o1" }),
      ]);

      await expect(rest(GET_ORDER)).resolves.toEqual({ id: "o1" });
      expect(stub.calls).toHaveLength(2);
    });

    it.each(["POST", "PATCH"] as const)("should not retry a %s by default", async (method) => {
      const { rest, stub } = restWith([new Response("boom", { status: 503 })]);

      await expect(rest({ method, path: "/v2/orders", body: {} })).rejects.toThrow(
        PaycadooHttpError,
      );
      expect(stub.calls).toHaveLength(1);
    });

    it("should retry a write declared safe to repeat", async () => {
      const { rest, stub } = restWith([
        new Response("boom", { status: 503 }),
        jsonResponse({ updated: 1 }),
      ]);

      await rest(
        { method: "POST", path: "/v2/orders/fill-titles", body: {} },
        { idempotent: true },
      );
      expect(stub.calls).toHaveLength(2);
    });
  });

  describe("errors", () => {
    it("should expose the code and details of a refusal", async () => {
      const details = [{ path: ["price"], message: "Required" }];
      const { rest } = restWith([apiError(400, "VALIDATION_ERROR", { errors: details })]);

      const error = await rest(GET_ORDER).catch((e: unknown) => e);

      expect(isPaycadooErrorCode(error, "VALIDATION_ERROR")).toBe(true);
      expect(error).toMatchObject({
        status: 400,
        details,
        operationName: "GET /v2/orders/{id}",
      });
      expect((error as Error).message).toContain("VALIDATION_ERROR happened");
    });

    it("should read the code of a body longer than what is logged", async () => {
      const { rest } = restWith([
        apiError(400, "VALIDATION_ERROR", { errors: ["x".repeat(5_000)] }),
      ]);

      const error = await rest(GET_ORDER).catch((e: unknown) => e);

      expect(error).toMatchObject({ code: "VALIDATION_ERROR" });
      expect((error as PaycadooHttpError).body?.length).toBeLessThan(2_100);
    });

    it("should leave the code empty when the body is not the API's", async () => {
      const { rest } = restWith([new Response("<html>", { status: 403 })]);

      const error = await rest(GET_ORDER).catch((e: unknown) => e);

      expect(error).toMatchObject({ status: 403, code: undefined, body: "<html>" });
    });

    it("should name the payment the error is about, also when serialized", async () => {
      const { rest } = restWith([apiError(409, "PAYMENT_IN_PROGRESS", { paymentId: "p1" })]);

      const error = await rest(GET_ORDER).catch((e: unknown) => e);

      expect(error).toMatchObject({ paymentId: "p1" });
      expect(JSON.parse(JSON.stringify(error))).toMatchObject({ paymentId: "p1" });
    });

    it("should not repeat a request whose error names a payment", async () => {
      const { rest, stub } = restWith([apiError(502, "UNKNOWN", { paymentId: "p1" })]);

      await rest(GET_ORDER).catch(() => undefined);

      expect(stub.calls).toHaveLength(1);
    });

    it.each([
      ["the body", { requestId: "from-body" }, {}, "from-body"],
      ["the header", {}, { "x-request-id": "from-header" }, "from-header"],
      ["the request, when the server sends none", {}, {}, "sent"],
    ])("should take the request id from %s", async (_name, extra, headers, expected) => {
      const { rest } = restWith([
        jsonResponse({ code: "ORDER_NOT_FOUND", message: "x", ...extra }, { status: 404, headers }),
      ]);

      await expect(rest(GET_ORDER, { requestId: "sent" })).rejects.toMatchObject({
        requestId: expected,
      });
    });

    it("should reject a success that is not JSON without asking again", async () => {
      const { rest, stub } = restWith([new Response("<html>")]);

      await expect(rest(GET_ORDER)).rejects.toThrow(
        "Paycadoo returned a body that is not JSON",
      );
      expect(stub.calls).toHaveLength(1);
    });

    it("should not log the payload unless asked to", async () => {
      const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() };
      const request = { method: "POST", path: "/v2/orders", body: { email: "a@b.test" } } as const;

      const quiet = restWith([apiError(400, "VALIDATION_ERROR")], { logger });
      await quiet.rest(request).catch(() => undefined);
      expect(JSON.stringify(logger.error.mock.calls)).not.toContain("a@b.test");

      const verbose = restWith([apiError(400, "VALIDATION_ERROR")], { logger, logVariables: true });
      await verbose.rest(request).catch(() => undefined);
      expect(JSON.stringify(logger.error.mock.calls)).toContain("a@b.test");
    });
  });
});

describe("nullIfMissing", () => {
  it("should turn a missing record into null", async () => {
    const { rest } = restWith([apiError(404, "ORDER_NOT_FOUND")]);

    await expect(nullIfMissing(rest(GET_ORDER))).resolves.toBeNull();
  });

  it.each([
    ["an unknown route", apiError(404, "NOT_FOUND")],
    ["a proxy's page", new Response("not here", { status: 404 })],
    ["another refusal", apiError(401, "UNAUTHORIZED")],
  ])("should still throw for %s", async (_name, response) => {
    const { rest } = restWith([response]);

    await expect(nullIfMissing(rest(GET_ORDER))).rejects.toThrow(PaycadooHttpError);
  });
});
