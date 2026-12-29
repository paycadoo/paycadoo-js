import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import formats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { createPaycadooClient, type PaycadooClient } from "../client.js";
import { PAYCADOO_ERROR_CODES } from "../errorCodes.js";
import { createFetchStub, jsonResponse } from "../testing/fetchStub.js";

type Json = Record<string, any>;

const document = parse(
  readFileSync(new URL("../../schema/paycadoo-v2.yaml", import.meta.url), "utf8"),
) as Json;
const ajv = new Ajv2020({ strict: false, allErrors: true });
formats.default(ajv);

const errorsOf = (schema: unknown, value: unknown) => {
  const validate = ajv.compile({ allOf: [schema], components: document.components });
  validate(value);
  return validate.errors ?? [];
};

/** The documented operation behind a request; exact paths win over `{id}`. */
const operationFor = (method: string, url: string): Json => {
  const path = url.split("?")[0]!;
  const matches = Object.keys(document.paths).filter((template) =>
    new RegExp(`^${template.replace(/\{\w+\}/g, "[^/]+")}$`).test(path),
  );
  const template = matches.find((match) => !match.includes("{")) ?? matches[0];
  const operation = template && document.paths[template][method.toLowerCase()];
  if (!operation) throw new Error(`${method} ${path} is not in the API schema`);
  return operation;
};

const ID = "3f2b8c1e-4d5a-4f8b-9c2d-1a2b3c4d5e6f";
const DATE = "2027-01-01T00:00:00Z";

/**
 * Every call a full merchant portal makes to Paycadoo, and the REST request it
 * turns into. Together they cover every operation of the API.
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
  ["startPayment", `POST /v2/orders/${ID}/payments`, (c) =>
    c.payments.create(
      {
        orderId: ID,
        paymentMethodId: "blik",
        ip: "203.0.113.7",
        userAgentHeader: "Mozilla/5.0",
        acceptHeader: "text/html",
        amount: 100,
        currency: "PLN",
        fingerprint: "device-1",
        referrer: "https://shop.example.com/checkout",
        paymentMethodData: {
          blikCode: "123456",
          blikSave: true,
          googlePayToken: "token",
          applePayToken: "token",
          cardOneTimeToken: "token",
          cardSaveName: "My card",
          paymentTokenId: ID,
          voucherCode: "ABC",
          dcbPhoneNumber: "+48500000000",
          mbwayPhoneNumber: "+351900000000",
        },
      },
      { idempotencyKey: "attempt-1" },
    )],
  ["generateVoucher", "POST /v2/vouchers", (c) =>
    c.vouchers.generateOne({ groupId: ID, startBalance: 100 })],
];

/** Headers the client adds to every request; the rest belong to one operation. */
const COMMON_HEADERS = ["accept", "content-type", "user-agent", "x-api-key", "x-request-id"];

describe("consumer coverage", () => {
  it("should have a call for every documented operation", () => {
    const documented = Object.values(document.paths as Json)
      .flatMap((operations) => Object.values(operations as Json))
      .map(({ operationId }) => operationId);
    const covered = calls.map(([, request]) => {
      const [method, url] = request.split(" ") as [string, string];
      return operationFor(method, url).operationId;
    });

    expect([...new Set(covered)].sort()).toEqual(documented.sort());
  });

  it("should know every error code the document names", () => {
    const text = JSON.stringify(document);
    const named = [...text.matchAll(/`(?:\d{3} )?([A-Z][A-Z_]+)`/g)].map(([, name]) => name!);
    // Statuses and an interval, quoted in the same way.
    const notCodes = new Set(["PAID", "PENDING", "CUSTOM"]);
    const codes = [...new Set(named)].filter((name) => !notCodes.has(name));

    expect(codes).toContain("PAYMENT_IN_PROGRESS");
    expect(PAYCADOO_ERROR_CODES).toEqual(expect.arrayContaining(codes));
  });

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

    // The API refuses unknown parameters and fields, so both must be documented.
    const { url, init, body, headers } = sent[0]!;
    const { pathname, searchParams } = new URL(url);
    const operation = operationFor(String(init.method), pathname);
    const documented = (operation.parameters ?? []).map((parameter: Json) => parameter.name);
    expect(documented).toEqual(expect.arrayContaining([...searchParams.keys()]));
    expect(documented).toEqual(
      expect.arrayContaining(Object.keys(headers).filter((name) => !COMMON_HEADERS.includes(name))),
    );
    if (init.body !== undefined) {
      const schema = operation.requestBody.content["application/json"].schema;
      expect(errorsOf(schema, body)).toEqual([]);
    }
  });
});
