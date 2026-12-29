import { describe, expect, it } from "vitest";
import { PaycadooConfigError, PaycadooHttpError } from "../errors.js";
import { createPaymentsResource } from "./payments.js";
import { createExecutorSpy } from "../testing/executorSpy.js";
import { createRestSpy } from "../testing/restSpy.js";

const ORDER_ID = "3f2b8c1e-4d5a-4f8b-9c2d-1a2b3c4d5e6f";
const PAYMENT_ID = "aa11bb22-cc33-4d44-8e55-ff6677889900";

const { rest: noRest } = createRestSpy(() => new Error("REST was not expected"));
const { execute: noGraphql } = createExecutorSpy(() => new Error("GraphQL was not expected"));

describe("payments", () => {
  describe("get", () => {
    it("should return null when the payment does not exist", async () => {
      const spy = createRestSpy(
        () => new PaycadooHttpError(404, "Not Found", undefined, { code: "PAYMENT_NOT_FOUND" }),
      );

      await expect(
        createPaymentsResource(noGraphql, spy.rest).get(PAYMENT_ID),
      ).resolves.toBeNull();
    });
  });

  describe("createManual", () => {
    it("should put the order in the path and the rest in the body, never retried", async () => {
      const spy = createRestSpy(() => ({ paymentId: PAYMENT_ID }));

      await expect(
        createPaymentsResource(noGraphql, spy.rest).createManual({
          orderId: ORDER_ID,
          paymentMethodId: "bank_transfer",
        }),
      ).resolves.toEqual({ paymentId: PAYMENT_ID });
      expect(spy.calls[0]).toMatchObject({
        method: "POST",
        path: "/v2/orders/{id}/manual-payments",
        params: { id: ORDER_ID },
        body: { paymentMethodId: "bank_transfer" },
        options: { idempotent: false },
      });
      expect(spy.calls[0]?.body).not.toHaveProperty("orderId");
    });
  });

  describe("refund", () => {
    it("should put the payment in the path and the amount in the body, never retried", async () => {
      const refund = { refundId: "r1", status: "PENDING" };
      const spy = createRestSpy(() => refund);

      await expect(
        createPaymentsResource(noGraphql, spy.rest).refund({ paymentId: PAYMENT_ID, amount: 100 }),
      ).resolves.toEqual(refund);
      expect(spy.calls[0]).toMatchObject({
        method: "POST",
        path: "/v2/payments/{id}/refunds",
        params: { id: PAYMENT_ID },
        body: { amount: 100 },
        options: { idempotent: false },
      });
      expect(spy.calls[0]?.body).not.toHaveProperty("paymentId");
    });
  });

  describe("listByOrder", () => {
    it("should filter by order and page with the caller's window", async () => {
      const spy = createExecutorSpy(() => ({ payment: [] }));

      await createPaymentsResource(spy.execute, noRest).listByOrder(ORDER_ID, {
        limit: 50,
        offset: 100,
      });

      expect(spy.callTo("ListPaymentsByOrder")[0]?.variables).toEqual({
        orderId: ORDER_ID,
        limit: 50,
        offset: 100,
      });
    });
  });

  describe("parameters", () => {
    it("should hand back the provider payload as unknown, not any", async () => {
      const spy = createExecutorSpy(() => ({
        getPaymentParameters: { parameters: { blikCodeRequired: true } },
      }));

      const parameters = await createPaymentsResource(spy.execute, noRest).parameters({
        amount: 100,
        currency: "PLN",
        paymentMethodId: "blik",
      });

      expect(parameters).toEqual({ blikCodeRequired: true });
    });
  });

  describe("create", () => {
    const INPUT = {
      orderId: ORDER_ID,
      paymentMethodId: "blik",
      ip: "203.0.113.7",
      userAgentHeader: "Mozilla/5.0",
      acceptHeader: "text/html",
      paymentMethodData: { blikCode: "123456" },
    };
    const PAYMENT = {
      id: PAYMENT_ID,
      orderId: ORDER_ID,
      status: "PENDING",
      amount: 100,
      currency: "PLN",
      orderCurrencyAmount: 100,
      refundedAmount: 0,
      isManual: false,
      paymentMethodId: "blik",
      externalId: null,
      createdAt: "2027-01-01T00:00:00Z",
    };
    const starting = (answer: object = {}) => {
      const spy = createRestSpy(() => ({
        ...PAYMENT,
        redirectUrl: null,
        redirectIframeAllowed: null,
        rejectReason: null,
        ...answer,
      }));
      return { spy, payments: createPaymentsResource(noGraphql, spy.rest) };
    };

    it("should put the order in the path and split the answer from the payment", async () => {
      const { spy, payments } = starting({
        redirectUrl: "https://psp.test/pay",
        redirectIframeAllowed: true,
      });

      await expect(payments.create(INPUT)).resolves.toEqual({
        paymentId: PAYMENT_ID,
        redirectUrl: "https://psp.test/pay",
        redirectIframeAllowed: true,
        rejectReason: null,
        payment: PAYMENT,
      });
      const { orderId: _orderId, ...body } = INPUT;
      expect(spy.calls[0]).toMatchObject({
        method: "POST",
        path: "/v2/orders/{id}/payments",
        params: { id: ORDER_ID },
      });
      expect(spy.calls[0]?.body).toEqual(body);
    });

    it("should hand back a rejected payment rather than throw", async () => {
      const { payments } = starting({ status: "REJECTED", rejectReason: "BLIK_INVALID_CODE" });

      await expect(payments.create(INPUT)).resolves.toMatchObject({
        rejectReason: "BLIK_INVALID_CODE",
        payment: { status: "REJECTED" },
      });
    });

    it("should wait 90 seconds unless the call says otherwise", async () => {
      const { spy, payments } = starting();

      await payments.create(INPUT);
      await payments.create(INPUT, { timeoutMs: undefined, totalTimeoutMs: 120_000 });
      await payments.create(INPUT, { timeoutMs: 5_000 });

      expect(spy.calls.map(({ options }) => [options?.timeoutMs, options?.totalTimeoutMs])).toEqual([
        [90_000, 90_000],
        [90_000, 120_000],
        [5_000, 90_000],
      ]);
    });

    it("should let the key replace an Idempotency-Key among the caller's headers", async () => {
      const { spy, payments } = starting();

      await payments.create(INPUT, {
        idempotencyKey: "attempt-1",
        headers: { "idempotency-key": "other", "x-tenant": "acme" },
      });

      expect(spy.calls[0]?.options?.headers).toEqual({
        "x-tenant": "acme",
        "Idempotency-Key": "attempt-1",
      });
    });

    it.each([["a", "a"], ["255 characters", "k".repeat(255)], ["an inner space", "a b"]])(
      "should accept %s as a key",
      async (_name, idempotencyKey) => {
        const { spy, payments } = starting();

        await payments.create(INPUT, { idempotencyKey });

        expect(spy.calls[0]?.options).toMatchObject({ idempotent: true });
      },
    );

    it.each([
      ["an empty key", ""],
      ["256 characters", "k".repeat(256)],
      ["a line break", "a\nb"],
      ["a letter outside ASCII", "płatność"],
      ["a blank, which HTTP trims away", " "],
      ["null", null],
    ])("should refuse %s and send nothing", async (_name, idempotencyKey) => {
      const { spy, payments } = starting();

      await expect(
        payments.create(INPUT, { idempotencyKey: idempotencyKey as string }),
      ).rejects.toThrow(PaycadooConfigError);
      expect(spy.calls).toHaveLength(0);
    });
  });

  describe("retry stance", () => {
    it("should allow retrying a refresh, which only re-reads the provider", async () => {
      const spy = createExecutorSpy(() => ({ forceRefreshPayment: { paymentId: PAYMENT_ID } }));

      await createPaymentsResource(spy.execute, noRest).forceRefresh(PAYMENT_ID);

      expect(spy.callTo("ForceRefreshPayment")[0]?.options).toMatchObject({ idempotent: true });
    });
  });
});
