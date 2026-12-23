import { describe, expect, it } from "vitest";
import { createPaycadooClient, type PaycadooClient } from "../client.js";
import { createFetchStub, jsonResponse } from "../testing/fetchStub.js";

const ID = "3f2b8c1e-4d5a-4f8b-9c2d-1a2b3c4d5e6f";
const DATE = "2027-01-01T00:00:00Z";

/**
 * Every call a full merchant portal makes to Paycadoo, and the REST request it
 * turns into. None may fall back to GraphQL, which is going away.
 */
const calls: Array<[string, string, (client: PaycadooClient) => Promise<unknown>]> = [
  ["listSubscriptionProducts", "GET /v2/products?excludeExternalId=gsm&sortBy=name", (c) =>
    c.products.list({ excludeExternalIds: ["gsm"], sortBy: "name" })],
  ["listAllProducts", "GET /v2/products", (c) => c.products.list()],
  ["getCarWashProducts", "GET /v2/products?externalId=0&externalId=1&externalId=2&externalId=3&sortBy=name", (c) =>
    c.products.list({ externalIds: ["0", "1", "2", "3"], sortBy: "name" })],
  ["getProductById", `GET /v2/products/${ID}`, (c) => c.products.get(ID)],
  ["getProductByExternalId", "GET /v2/products?externalId=gsm", (c) => c.products.getByExternalId("gsm")],
  ["createSubscription", "POST /v2/subscriptions", (c) =>
    c.subscriptions.create({
      customer: { id: "org-1", firstName: "A", lastName: "B", email: "a@example.com" },
      interval: "MONTHLY",
      firstBillingDate: DATE,
      paymentMethod: "card",
      webhookUrl: "https://example.com/webhooks/pay",
      paymentInAdvance: false,
      title: "Company",
    })],
  ["subscriptionExists", `GET /v2/subscriptions/${ID}`, (c) => c.subscriptions.get(ID)],
  ["calculateSubscriptionPrice", "POST /v2/subscriptions/price", (c) =>
    c.subscriptions.calculatePrice({
      interval: "MONTHLY",
      startDate: DATE,
      billingDate: DATE,
      paymentInAdvance: false,
      items: [{ id: ID, price: 100 }],
    })],
  ["getActiveSubscriptionItem", "GET /v2/subscription-items?externalId=device-1&excludeExternalProductId=gsm&state=active", (c) =>
    c.subscriptions.items.findActive({
      externalId: "device-1",
      excludeExternalProductIds: ["gsm"],
    })],
  ["getScheduledSubscriptionItem", "GET /v2/subscription-items?externalId=device-1&excludeExternalProductId=gsm&state=scheduled", (c) =>
    c.subscriptions.items.findScheduled({
      externalId: "device-1",
      excludeExternalProductIds: ["gsm"],
      pick: "latest",
    })],
  ["listGsmSubscriptionItems", "GET /v2/subscription-items?externalProductId=gsm", (c) =>
    c.subscriptions.items.list({ externalProductIds: ["gsm"] })],
  ["insertSubscriptionItem", `POST /v2/subscriptions/${ID}/items`, (c) =>
    c.subscriptions.items.insert({
      subscriptionId: ID,
      externalProductId: "1",
      externalId: "device-1",
      productId: ID,
      prices: [{ price: 100, qty: 1 }],
      name: "Device",
      details: { deviceId: "device-1" },
      startsAt: DATE,
    })],
  ["updateSubscriptionItem", `PATCH /v2/subscription-items/${ID}`, (c) => c.subscriptions.items.setEndsAt(ID, DATE)],
  ["deleteAllSubscriptionItemsByExternalId", "POST /v2/subscription-items/end", (c) =>
    c.subscriptions.items.end({ externalId: "device-1", subscriptionId: ID })],
  ["deleteGsmSubscriptionItem", "POST /v2/subscription-items/end", (c) =>
    c.subscriptions.items.end({
      externalId: "device-1",
      externalProductIds: ["gsm"],
      onlyWithoutEndDate: true,
    })],
  ["createOrder", "POST /v2/orders", (c) =>
    c.orders.create({
      merchantId: ID,
      title: "Invoice 1",
      price: 100,
      currency: "PLN",
      customer: { id: "org-1", email: "a@example.com", firstName: "A", lastName: "B" },
      items: [{ name: "Invoice 1", price: 100, qty: 1 }],
    })],
  ["insertInvoiceOrder", "POST /v2/orders", (c) =>
    c.orders.create({
      id: ID,
      merchantId: ID,
      customerId: "org-1",
      title: "Invoice 1",
      price: 100,
      currency: "PLN",
      webhookUrl: "https://example.com/webhooks/pay",
      items: [{ name: "Invoice 1", price: 100, qty: 1 }],
      metadata: { source: "import" },
    })],
  ["getOrder / orderExists", `GET /v2/orders/${ID}`, (c) => c.orders.get(ID)],
  ["findOrderForInvoice", `GET /v2/orders?invoiceId=${ID}`, (c) => c.orders.listForInvoice(ID)],
  ["findOrdersWithPaidPaymentsForInvoice", `GET /v2/orders?invoiceId=${ID}&onlyWithPayments=true`, (c) =>
    c.orders.listForInvoice(ID, { onlyWithPayments: true })],
  ["generateOrderPaywallUrl", `GET /v2/orders/${ID}/paywall-url`, (c) => c.orders.paywallUrl(ID)],
  ["fillEmptyOrderTitles", "POST /v2/orders/fill-titles", (c) => c.orders.fillEmptyTitles([{ id: ID, title: "Invoice 1" }])],
  ["refundPayment", `POST /v2/payments/${ID}/refunds`, (c) => c.payments.refund({ paymentId: ID, amount: 100 })],
  ["getPaymentRefundState", `GET /v2/payments/${ID}`, (c) => c.payments.get(ID)],
  ["createManualPayment", `POST /v2/orders/${ID}/manual-payments`, (c) =>
    c.payments.createManual({ orderId: ID, paymentMethodId: "bank_transfer", ip: "0.0.0.0" })],
];

describe("consumer coverage", () => {
  it.each(calls)("should send %s as %s", async (_name, expected, call) => {
    const { fetch, calls: sent } = createFetchStub([jsonResponse({ data: [] })]);
    const client = createPaycadooClient({
      apiKey: "test-key",
      endpoint: "https://api.example.test",
      fetch,
    });

    await call(client);

    expect(sent.map(({ url, init }) => `${init.method} ${url}`)).toEqual([
      expected.replace(" ", " https://api.example.test"),
    ]);
  });
});
