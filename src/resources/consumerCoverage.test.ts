import { readFileSync } from "node:fs";
import {
  buildSchema,
  getVariableValues,
  Kind,
  parse,
  validate,
  type OperationDefinitionNode,
} from "graphql";
import { describe, expect, it } from "vitest";
import { createPaycadooClient, type PaycadooClient } from "../client.js";

const schema = buildSchema(
  readFileSync(new URL("../../schema/paycadoo.graphql", import.meta.url), "utf8"),
);

const ID = "3f2b8c1e-4d5a-4f8b-9c2d-1a2b3c4d5e6f";
const DATE = "2027-01-01T00:00:00Z";

/**
 * Every call a full merchant portal makes to Paycadoo, written with this package
 * alone: no `raw()`, no `where`, no `orderBy`. A call that needs one of those
 * would have to be rewritten when the client moves to REST.
 */
const calls: Array<[string, (client: PaycadooClient) => Promise<unknown>]> = [
  ["listSubscriptionProducts", (c) =>
    c.products.list({ excludeExternalIds: ["gsm"], sortBy: "name" })],
  ["listAllProducts", (c) => c.products.list()],
  ["getCarWashProducts", (c) =>
    c.products.list({ externalIds: ["0", "1", "2", "3"], sortBy: "name" })],
  ["getProductById", (c) => c.products.get(ID)],
  ["getProductByExternalId", (c) => c.products.getByExternalId("gsm")],
  ["createSubscription", (c) =>
    c.subscriptions.create({
      customer: { data: { id: "org-1", firstName: "A", lastName: "B", email: "a@example.com" } },
      interval: "MONTHLY",
      firstBillingDate: DATE,
      paymentMethod: "card",
      webhookUrl: "https://example.com/webhooks/pay",
      paymentInAdvance: false,
      title: "Company",
    })],
  ["subscriptionExists", (c) => c.subscriptions.get(ID)],
  ["calculateSubscriptionPrice", (c) =>
    c.subscriptions.calculatePrice({
      interval: "MONTHLY",
      startDate: DATE,
      billingDate: DATE,
      paymentInAdvance: false,
      items: [{ id: ID, price: 100 }],
    })],
  ["getActiveSubscriptionItem", (c) =>
    c.subscriptions.items.findActive({
      externalId: "device-1",
      excludeExternalProductIds: ["gsm"],
    })],
  ["getScheduledSubscriptionItem", (c) =>
    c.subscriptions.items.findScheduled({
      externalId: "device-1",
      excludeExternalProductIds: ["gsm"],
      pick: "latest",
    })],
  ["listGsmSubscriptionItems", (c) =>
    c.subscriptions.items.list({ externalProductIds: ["gsm"] })],
  ["insertSubscriptionItem", (c) =>
    c.subscriptions.items.insert({
      subscriptionId: ID,
      externalProductId: "1",
      externalId: "device-1",
      productId: ID,
      prices: { data: [{ price: 100, qty: 1 }] },
      name: "Device",
      details: { deviceId: "device-1" },
      startsAt: DATE,
    })],
  ["updateSubscriptionItem", (c) => c.subscriptions.items.setEndsAt(ID, DATE)],
  ["deleteAllSubscriptionItemsByExternalId", (c) =>
    c.subscriptions.items.end({ externalId: "device-1", subscriptionId: ID })],
  ["deleteGsmSubscriptionItem", (c) =>
    c.subscriptions.items.end({
      externalId: "device-1",
      externalProductIds: ["gsm"],
      onlyWithoutEndDate: true,
    })],
  ["createOrder", (c) =>
    c.orders.create({
      merchantId: ID,
      title: "Invoice 1",
      price: 100,
      currency: "PLN",
      customer: { id: "org-1", email: "a@example.com", firstName: "A", lastName: "B" },
      items: [{ name: "Invoice 1", price: 100, qty: 1 }],
    })],
  ["insertInvoiceOrder", (c) =>
    c.orders.createWithId({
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
  ["getOrder / orderExists", (c) => c.orders.get(ID)],
  ["findOrderForInvoice", (c) => c.orders.listForInvoice(ID)],
  ["findOrdersWithPaidPaymentsForInvoice", (c) =>
    c.orders.listForInvoice(ID, { onlyWithPayments: true })],
  ["generateOrderPaywallUrl", (c) => c.orders.paywallUrl(ID)],
  ["fillEmptyOrderTitles", (c) => c.orders.fillEmptyTitles([{ id: ID, title: "Invoice 1" }])],
  ["refundPayment", (c) => c.payments.refund({ paymentId: ID, amount: 100 })],
  ["getPaymentRefundState", (c) => c.payments.get(ID)],
  ["createManualPayment", (c) =>
    c.payments.createManual({ orderId: ID, paymentMethod: "bank_transfer", ip: "0.0.0.0" })],
];

describe("consumer coverage", () => {
  it.each(calls)("should send a request the API schema accepts for %s", async (_name, call) => {
    const bodies: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    const client = createPaycadooClient({
      apiKey: "test-key",
      endpoint: "https://api.example.test",
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ data: {} }), { status: 200 });
      },
    });

    // The answer is empty on purpose: this checks what is sent, not what comes back.
    await call(client).catch(() => undefined);

    expect(bodies).toHaveLength(1);
    const { query, variables = {} } = bodies[0]!;
    const document = parse(query);
    expect(validate(schema, document)).toEqual([]);

    const operation = document.definitions.find(
      (node): node is OperationDefinitionNode => node.kind === Kind.OPERATION_DEFINITION,
    )!;
    const { errors } = getVariableValues(
      schema,
      operation.variableDefinitions ?? [],
      variables,
    );
    expect(errors ?? []).toEqual([]);
  });
});
