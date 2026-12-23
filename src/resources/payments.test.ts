import { describe, expect, it } from "vitest";
import { PaycadooHttpError } from "../errors.js";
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

  describe("retry stance", () => {
    it("should never retry taking a payment", async () => {
      const spy = createExecutorSpy(() => ({
        createPayment: { paymentId: PAYMENT_ID },
      }));
      const payments = createPaymentsResource(spy.execute, noRest);

      await payments.create({ orderId: ORDER_ID } as never);

      expect(spy.callTo("CreatePayment")[0]?.options).toMatchObject({ idempotent: false });
    });

    it("should allow retrying a refresh, which only re-reads the provider", async () => {
      const spy = createExecutorSpy(() => ({ forceRefreshPayment: { paymentId: PAYMENT_ID } }));

      await createPaymentsResource(spy.execute, noRest).forceRefresh(PAYMENT_ID);

      expect(spy.callTo("ForceRefreshPayment")[0]?.options).toMatchObject({ idempotent: true });
    });
  });
});
