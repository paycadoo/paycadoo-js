import { describe, expect, it } from "vitest";
import {
  PaycadooConfigError,
  PaycadooHttpError,
  PaycadooTimeoutError,
} from "../errors.js";
import { collect } from "../pagination.js";
import { createOrdersResource } from "./orders.js";
import { createExecutorSpy } from "../testing/executorSpy.js";
import { createRestSpy, type RestCall } from "../testing/restSpy.js";

const ORDER_ID = "3f2b8c1e-4d5a-4f8b-9c2d-1a2b3c4d5e6f";

const anOrder = (overrides: Record<string, unknown> = {}) => ({
  id: ORDER_ID,
  status: "CREATED",
  merchantId: "invoice-1",
  ...overrides,
});

const orderAlreadyExists = () =>
  new PaycadooHttpError(409, "Conflict", undefined, { code: "ORDER_ALREADY_EXISTS" });

const NEW_ORDER = {
  merchantId: "invoice-1",
  title: "Invoice 1",
  price: 12_300,
  currency: "PLN",
  customerId: "customer-1",
} as const;

/** Orders over a REST double; GraphQL is not expected to be called. */
const overRest = (handler?: (call: RestCall) => unknown) => {
  const spy = createRestSpy(handler);
  const graphql = createExecutorSpy(() => new Error("GraphQL was not expected"));
  return { spy, orders: createOrdersResource(graphql.execute, spy.rest) };
};

/** Orders over a GraphQL double; REST is not expected to be called. */
const createGraphqlOrders = (execute: ReturnType<typeof createExecutorSpy>["execute"]) =>
  createOrdersResource(execute, createRestSpy(() => new Error("REST was not expected")).rest);

describe("orders", () => {
  describe("get", () => {
    it("should return null when the order does not exist", async () => {
      const { spy, orders } = overRest(() =>
        new PaycadooHttpError(404, "Not Found", undefined, { code: "ORDER_NOT_FOUND" }),
      );

      await expect(orders.get(ORDER_ID)).resolves.toBeNull();
      expect(spy.calls[0]).toMatchObject({
        method: "GET",
        path: "/v2/orders/{id}",
        params: { id: ORDER_ID },
      });
    });
  });

  describe("listForInvoice", () => {
    it("should return every order the server lists", async () => {
      const data = [anOrder(), anOrder({ id: "older" })];
      const { spy, orders } = overRest(() => ({ data }));

      await expect(orders.listForInvoice(ORDER_ID, { timeoutMs: 5 })).resolves.toEqual(data);
      expect(spy.calls[0]).toMatchObject({
        path: "/v2/orders",
        query: { invoiceId: ORDER_ID, onlyWithPayments: undefined },
        options: { timeoutMs: 5 },
      });
    });

    it("should narrow to orders money has reached when asked", async () => {
      const { spy, orders } = overRest();

      await orders.listForInvoice(ORDER_ID, { onlyWithPayments: true });

      expect(spy.calls[0]?.query).toMatchObject({ onlyWithPayments: true });
    });

    it("should refuse an empty invoice id and send nothing", async () => {
      const { spy, orders } = overRest();

      await expect(orders.listForInvoice("")).rejects.toThrow(PaycadooConfigError);
      expect(spy.calls).toHaveLength(0);
    });
  });

  describe("create", () => {
    it("should pass on an id of the caller's choosing, never retried", async () => {
      const created = { orderId: ORDER_ID, paywallUrl: "https://pay.test/new" };
      const { spy, orders } = overRest(() => created);
      const input = { ...NEW_ORDER, id: ORDER_ID };

      await expect(orders.create(input)).resolves.toEqual(created);
      expect(spy.calls[0]).toMatchObject({
        method: "POST",
        path: "/v2/orders",
        body: input,
        options: { idempotent: false },
      });
    });
  });

  describe("paywallUrl", () => {
    it("should return the bare url", async () => {
      const { orders } = overRest(() => ({ url: "https://pay.test/x" }));

      await expect(orders.paywallUrl(ORDER_ID)).resolves.toBe("https://pay.test/x");
    });
  });

  describe("fillEmptyTitles", () => {
    it("should send all titles at once and report how many changed", async () => {
      const { spy, orders } = overRest(() => ({ updated: 1 }));
      const titles = [
        { id: "o1", title: "FV 1" },
        { id: "o2", title: "FV 2" },
      ];

      await expect(orders.fillEmptyTitles(titles)).resolves.toBe(1);
      expect(spy.calls).toHaveLength(1);
      expect(spy.calls[0]).toMatchObject({
        path: "/v2/orders/fill-titles",
        body: { orders: titles },
        options: { idempotent: false },
      });
    });

    it("should not call the API for an empty list", async () => {
      const { spy, orders } = overRest();

      await expect(orders.fillEmptyTitles([])).resolves.toBe(0);
      expect(spy.calls).toHaveLength(0);
    });
  });

  describe("findByIdOrMerchantId", () => {
    it("should send the identifier in both branches of the _or when it is a uuid", async () => {
      const spy = createExecutorSpy(() => ({ order: [anOrder()] }));
      const orders = createGraphqlOrders(spy.execute);

      await orders.findByIdOrMerchantId(ORDER_ID);

      const [call] = spy.callTo("FindOrderByIdOrMerchantId");
      expect(call?.variables).toEqual({ ids: [ORDER_ID], merchantId: ORDER_ID });
      expect(call?.document).toContain("_or: [{id: {_in: $ids}}, {merchantId: {_eq: $merchantId}}]");
    });

    it("should send an empty id list for an identifier that is not a uuid", async () => {
      const spy = createExecutorSpy(() => ({ order: [] }));
      const orders = createGraphqlOrders(spy.execute);

      await orders.findByIdOrMerchantId("invoice-1");

      expect(spy.callTo("FindOrderByIdOrMerchantId")[0]?.variables).toEqual({
        ids: [],
        merchantId: "invoice-1",
      });
    });

    it("should return null for an empty list rather than throwing", async () => {
      const spy = createExecutorSpy(() => ({ order: [] }));
      const orders = createGraphqlOrders(spy.execute);

      await expect(orders.findByIdOrMerchantId(ORDER_ID)).resolves.toBeNull();
    });
  });

  describe("createIdempotent", () => {
    const recovering = (createError: Error, existing: unknown = [anOrder()]) =>
      overRest(({ method, path }) => {
        if (method === "POST") return createError;
        if (path === "/v2/orders") {
          return existing instanceof Error ? existing : { data: existing };
        }
        return { url: "https://pay.test/existing" };
      });

    it.each([
      ["ORDER_ALREADY_EXISTS", orderAlreadyExists()],
      ["a timeout, which carries no code at all", new PaycadooTimeoutError("attempt", 10_000)],
    ])("should recover the existing order after %s", async (_name, error) => {
      const { spy, orders } = recovering(error);

      await expect(orders.createIdempotent(NEW_ORDER)).resolves.toMatchObject({
        reused: true,
        orderId: ORDER_ID,
        paywallUrl: "https://pay.test/existing",
      });
      expect(spy.routes()).toEqual([
        "POST /v2/orders",
        "GET /v2/orders",
        "GET /v2/orders/{id}/paywall-url",
      ]);
    });

    it.each([
      ["no such order exists", []],
      ["only a later order of the invoice exists", [anOrder({ merchantId: "invoice-1/x" })]],
      ["the lookup itself fails", new Error("lookup exploded")],
    ])("should rethrow the original error when %s", async (_name, existing) => {
      const original = orderAlreadyExists();
      const { orders } = recovering(original, existing);

      await expect(orders.createIdempotent(NEW_ORDER)).rejects.toBe(original);
    });

    it("should recover a closed order without a paywall link", async () => {
      const { orders } = overRest(({ method, path }) => {
        if (method === "POST") return orderAlreadyExists();
        if (path === "/v2/orders") return { data: [anOrder({ status: "PAID" })] };
        return new PaycadooHttpError(409, "Conflict", undefined, { code: "ORDER_INVALID_STATUS" });
      });

      await expect(orders.createIdempotent(NEW_ORDER)).resolves.toMatchObject({
        reused: true,
        orderId: ORDER_ID,
        paywallUrl: null,
      });
    });

    it("should report reused: false on the happy path", async () => {
      const created = { orderId: ORDER_ID, paywallUrl: "https://pay.test/new" };
      const { spy, orders } = overRest(() => created);

      await expect(orders.createIdempotent(NEW_ORDER)).resolves.toEqual({
        ...created,
        reused: false,
      });
      expect(spy.calls).toHaveLength(1);
    });
  });

  describe("listAll", () => {
    it("should walk every page and call the server once per page", async () => {
      const total = 250;
      const spy = createExecutorSpy((call) => {
        const { limit, offset } = call.variables as { limit: number; offset: number };
        return {
          order: Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) =>
            anOrder({ merchantId: `invoice-${offset + i}` }),
          ),
        };
      });
      const orders = createGraphqlOrders(spy.execute);

      const all = await collect(orders.listAll({ pageSize: 100 }));

      expect(all).toHaveLength(total);
      expect(spy.callTo("ListOrders")).toHaveLength(3);
      expect(spy.callTo("ListOrders").map((c) => (c.variables as { offset: number }).offset)).toEqual(
        [0, 100, 200],
      );
    });

    it("should pass the caller's filter through to every page", async () => {
      const spy = createExecutorSpy(() => ({ order: [] }));
      const orders = createGraphqlOrders(spy.execute);

      await collect(orders.listAll({ where: { status: { _eq: "PAID" } } as never }));

      expect(spy.callTo("ListOrders")[0]?.variables).toMatchObject({
        where: { status: { _eq: "PAID" } },
      });
    });
  });

  describe("retry stance", () => {
    it("should mark the money-moving mutations as never retryable", async () => {
      const spy = createExecutorSpy(() => ({
        refundOrder: [],
      }));
      const orders = createGraphqlOrders(spy.execute);

      await orders.refund({ orderId: ORDER_ID } as never);

      expect(spy.callTo("RefundOrder")[0]?.options).toMatchObject({ idempotent: false });
    });

    it("should allow retrying the mutations that only write a value", async () => {
      const spy = createExecutorSpy(() => ({
        cancelOrder: { void: true },
        resendOrderWebhook: { orderId: ORDER_ID },
      }));
      const orders = createGraphqlOrders(spy.execute);

      await orders.cancel(ORDER_ID);
      await orders.resendWebhook(ORDER_ID);

      expect(spy.callTo("CancelOrder")[0]?.options).toMatchObject({ idempotent: true });
      expect(spy.callTo("ResendOrderWebhook")[0]?.options).toMatchObject({ idempotent: true });
    });
  });
});
