import { describe, expect, it } from "vitest";
import type { WebhookOrder } from "./types.js";

/**
 * Every field Paycadoo sends about an order. When the producer adds or drops
 * one, this list is updated on purpose, together with the type, rather than the
 * change being discovered as a wrong type in a consumer months later.
 */
const SENT_FIELDS = [
  "id",
  "status",
  "projectId",
  "createdAt",
  "customerId",
  "currentPrice",
  "paidAmount",
  "remainingAmount",
  "refundedAmount",
  "currency",
  "title",
  "webhookUrl",
  "price",
  "merchantId",
  "metadata",
  "returnUrl",
  "customer",
  "customer.id",
  "customer.email",
  "customer.firstName",
  "customer.lastName",
  "payments",
  "payments.id",
  "payments.status",
  "payments.createdAt",
  "payments.amount",
  "payments.currency",
  "payments.rejectReason",
  "payments.externalId",
  "payments.paymentMethodId",
  "payments.redirectUrl",
  "payments.error",
  "payments.errorMessage",
  "payments.ip",
  "payments.userAgentHeader",
  "payments.acceptHeader",
  "payments.refunds",
  "payments.refunds.id",
  "payments.refunds.status",
  "payments.refunds.merchantId",
  "payments.refunds.externalId",
  "payments.refunds.amount",
  "payments.refunds.createdAt",
  "payments.refunds.reason",
];

type Complete<T> = T extends readonly (infer Item)[]
  ? Complete<Item>[]
  : T extends object
    ? { [Key in keyof T]-?: Complete<NonNullable<T[Key]>> }
    : T;

/**
 * Ties the list to the type: `Complete` makes the type checker refuse this
 * example when it lacks a field of `WebhookOrder` or has one too many.
 */
const EXAMPLE: Complete<WebhookOrder> = {
  id: "o1",
  status: "REFUNDED",
  projectId: "p1",
  createdAt: "2027-01-01T00:00:00Z",
  customerId: "c1",
  currentPrice: 100,
  paidAmount: 100,
  remainingAmount: 0,
  refundedAmount: 100,
  currency: "PLN",
  title: "Invoice 1",
  webhookUrl: "https://example.com/webhooks/pay",
  price: 100,
  merchantId: "invoice-1",
  metadata: {},
  returnUrl: "https://example.com/return",
  customer: { id: "c1", email: "a@example.com", firstName: "A", lastName: "B" },
  payments: [
    {
      id: "pay1",
      status: "REFUNDED",
      createdAt: "2027-01-01T00:00:00Z",
      amount: 100,
      currency: "PLN",
      rejectReason: "UNKNOWN",
      externalId: "ext-1",
      paymentMethodId: "card",
      redirectUrl: "https://psp.example.com/pay",
      error: "error",
      errorMessage: "message",
      ip: "203.0.113.7",
      userAgentHeader: "Mozilla/5.0",
      acceptHeader: "text/html",
      refunds: [
        {
          id: "r1",
          status: "ACCEPTED",
          merchantId: "refund-1",
          externalId: "ext-2",
          amount: 100,
          createdAt: "2027-01-01T00:00:00Z",
          reason: "returned",
        },
      ],
    },
  ],
};

/** Dotted paths of every field, those of array items included. */
const fieldPaths = (value: object, prefix = ""): string[] =>
  Object.entries(value).flatMap(([name, field]) => {
    const path = `${prefix}${name}`;
    const nested: unknown = Array.isArray(field) ? field[0] : field;
    return typeof nested === "object" && nested !== null
      ? [path, ...fieldPaths(nested, `${path}.`)]
      : [path];
  });

describe("webhook payload type", () => {
  it("should describe exactly the fields Paycadoo sends", () => {
    expect(fieldPaths(EXAMPLE).sort()).toEqual([...SENT_FIELDS].sort());
  });
});
