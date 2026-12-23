# @paycadoo/client

Official Node.js client for the [Paycadoo](https://paycadoo.com) API. Typed operations, a transport
with timeouts and retries that know what is safe to repeat, and error codes you can branch on.

Node only. There is no browser build: the API key this client sends is a server-side credential.

## Installation

```bash
npm install @paycadoo/client
```

Requires **Node.js >= 20.19** — the transport composes the caller's `AbortSignal` with its own
deadlines through `AbortSignal.any()`.

The package has **zero runtime dependencies**.

## Quick start

```ts
import { createPaycadooClient } from "@paycadoo/client";

const paycadoo = createPaycadooClient({
  apiKey: process.env.PAY_API_KEY!,
  endpoint: process.env.PAY_URL, // defaults to https://api.paycadoo.com
});

await paycadoo.ping(); // one round-trip; throws if the endpoint or the key is wrong
```

## Configuration

```ts
interface PaycadooClientOptions {
  /** Project API key. Sent as `x-api-key`. */
  apiKey: string;
  /** API origin. Default: "https://api.paycadoo.com" */
  endpoint?: string;
  /** Path of the GraphQL API, for the methods still on it. Default: "/v1/graphql" */
  graphqlPath?: string;
  /** Deadline for a single HTTP attempt, ms. Default: 10000 */
  timeoutMs?: number;
  /** Deadline for the whole call including retries, ms. Default: 30000 */
  totalTimeoutMs?: number;
  retry?: {
    /** Attempts for a retryable call, the first included. Default: 3 */
    attempts?: number;
    /** Default: 200 */
    baseDelayMs?: number;
    /** Default: 5000 */
    maxDelayMs?: number;
  };
  /** Merged into every request. `x-api-key` cannot be overridden. */
  headers?: Record<string, string>;
  /** Injected `fetch`, for tests and proxies. Default: the global one. */
  fetch?: typeof fetch;
  /** Any structural logger — a pino instance fits with no adapter. */
  logger?: PaycadooLogger;
  /** Include parameters and variables in log output. Default: false */
  logVariables?: boolean;
}
```

## REST and GraphQL

Paycadoo is moving off GraphQL. The methods below already use the REST API under `/v2` and keep
working when GraphQL is switched off:

- `orders`: `get`, `listForInvoice`, `create`, `createIdempotent`, `paywallUrl`, `fillEmptyTitles`
- `payments`: `get`, `createManual`, `refund`
- `products`: all of them
- `subscriptions`: `get`, `create`, `calculatePrice`
- `subscriptions.items`: `list`, `findActive`, `findScheduled`, `insert`, `setEndsAt`, `end`
- `vouchers`: `generateOne`
- `ping`, `rest`

Everything else, `raw` included, still talks GraphQL and goes away with it. Do not build on those.

## Timeouts and retries

Two deadlines, both enforced: `timeoutMs` bounds one HTTP attempt, `totalTimeoutMs` bounds the call
as a whole — retries and backoff spend from the same budget.

What gets retried:

| Outcome | Retried |
|---|---|
| `408`, `425`, `429`, `500`, `502`, `503`, `504` | yes |
| network failure (DNS, TLS, reset) | yes |
| our own attempt timeout | yes |
| any other status | no |
| `200` carrying `errors[]` | **never** |
| an `AbortSignal` you supplied | never — your abort reason is rethrown untouched |

**A `200` with `errors[]` is the application answering, not the transport failing.** Repeating it is
how a customer gets charged twice, so it is raised immediately regardless of the retry settings.

Backoff is full jitter — a uniform draw from `[0, cap]` where the cap doubles per attempt — so a
fleet of clients does not retry in lockstep and knock a recovering server over a second time. A
`Retry-After` header wins over the computed delay.

**Writes are not retried** unless the method says so: a REST `GET` and a GraphQL query are repeated,
anything else is not.
Override per call when you know better:

```ts
await paycadoo.raw(SomeMutation, variables, { idempotent: true });
```

## Orders

```ts
const { orderId, paywallUrl } = await paycadoo.orders.create({
  merchantId: invoice.id, // your key — Paycadoo rejects a second order with the same one
  title: `Invoice ${invoice.number}`,
  price: 12_900, // integer minor units, always
  currency: "PLN",
  customer: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName },
  items: [{ name: "Subscription", price: 12_900, qty: 1 }],
});
```

| Method | Description |
|---|---|
| `orders.get(id, options?)` | One order with items and payments; `null` when absent |
| `orders.list(options?)` | One page — `where`, `orderBy`, `limit`, `offset` |
| `orders.listAll(options?)` | Async generator over every page |
| `orders.findByMerchantId(merchantId, options?)` | Lookup by your own key; `null` when absent |
| `orders.findByIdOrMerchantId(identifier, options?)` | Lookup under either convention in one query |
| `orders.listForInvoice(invoiceId, options?)` | Every order of one invoice with its payments, newest first; `onlyWithPayments` narrows it |
| `orders.create(input, options?)` | Creates an order, under your own `id` if you pass one, for a new `customer` or an existing `customerId`. **Never retried** |
| `orders.fillEmptyTitles(orders, options?)` | Sets titles on orders that have none; returns rows changed. Retryable |
| `orders.createIdempotent(input, options?)` | Creates, or recovers the one that already exists |
| `orders.cancel(id, options?)` | Cancels. Retryable |
| `orders.paywallUrl(orderId, options?)` | Paywall link for an existing order |
| `orders.refund(input, options?)` | Refunds the order. **Never retried** |
| `orders.resendWebhook(orderId, options?)` | Re-delivers the order webhook. Retryable |

### Idempotency by `merchantId`

`merchantId` is your idempotency key: Paycadoo rejects a second order carrying the same one within a
project, with `ORDER_ALREADY_EXISTS`. `createIdempotent` turns that into a result rather than a
branch you write by hand:

```ts
const { orderId, paywallUrl, reused } = await paycadoo.orders.createIdempotent({
  merchantId: invoice.id,
  /* … */
});
```

It recovers after **any** failure, not just that code. A timeout that fires *after* the server has
written the order gives you a transport error, never a domain code — so recovery keyed on the code
alone would create a duplicate exactly in the case that matters. If no order exists under that
`merchantId`, the original error is rethrown untouched. `paywallUrl` is `null` when the recovered order
is already closed.

### Orders of one invoice

An invoice can end up with several orders: when one is refunded or expires, the next one is created
under `merchantId` `<invoice id>/<closed order id>`. `listForInvoice` finds them all, along with an
order whose own `id` or `merchantId` is the invoice id:

```ts
const orders = await paycadoo.orders.listForInvoice(invoice.id);
const refundable = await paycadoo.orders.listForInvoice(invoice.id, { onlyWithPayments: true });
```

`payments` holds every attempt, rejected ones included. Which order counts as the current one is your
policy, so the SDK does not pick.

## Payments

| Method | Description |
|---|---|
| `payments.get(id, options?)` | One payment; `refundedAmount` counts accepted refunds. `null` when absent |
| `payments.list(options?)` | One page — `where`, `orderBy`, `limit`, `offset` |
| `payments.listByOrder(orderId, options?)` | Every attempt on one order, oldest first |
| `payments.create(input, options?)` | Takes a payment. **Never retried** |
| `payments.createManual(input, options?)` | Records a payment taken outside Paycadoo. **Never retried** |
| `payments.forceRefresh(paymentId, options?)` | Re-reads the payment from the provider. Retryable |
| `payments.refund(input, options?)` | Refunds the payment. **Never retried** |
| `payments.parameters(input, options?)` | Provider parameters for a method, typed `unknown` |

After a timed-out `payments.create`, **reconcile before retrying**:

```ts
try {
  await paycadoo.payments.create(input);
} catch (error) {
  if (error instanceof PaycadooTimeoutError) {
    const attempts = await paycadoo.payments.listByOrder(input.orderId);
    // decide from what actually landed; never just call create() again
  }
  throw error;
}
```

`payments.parameters` returns the provider's own payload, so it arrives as `unknown` rather than
`any` — narrow it where you use it:

```ts
const parameters = await paycadoo.payments.parameters({ amount, currency, paymentMethodId });
if (typeof parameters === "object" && parameters !== null && "blikCodeRequired" in parameters) {
  // …
}
```

## Refunds

| Method | Description |
|---|---|
| `refunds.get(id, options?)` | One refund; `null` when absent |
| `refunds.list(options?)` | One page — `where`, `orderBy`, `limit`, `offset` |
| `refunds.listByPayment(paymentId, options?)` | Every refund on one payment, oldest first |
| `refunds.forceRefresh(refundId, options?)` | Re-reads the refund from the provider. Retryable |

## Amounts

Every amount is an integer in the currency's minor unit — `12_900` is 129.00 PLN. There are no
decimals anywhere in this API, and none in this package.

## Subscriptions

Dates you send need a time zone (`Z` or `+01:00`); one without it is refused.

```ts
const { id } = await paycadoo.subscriptions.create({
  customer: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName },
  title: "Terminals",
  interval: "MONTHLY",
  paymentInAdvance: false,
  paymentMethod: "card",
  firstBillingDate: "2027-01-01T00:00:00Z",
  webhookUrl: "https://example.com/webhooks/paycadoo",
});

await paycadoo.subscriptions.items.insert({
  subscriptionId: id,
  externalId: device.id,
  externalProductId: "terminal",
  productId: product.id,
  name: "Terminal",
  startsAt: "2027-01-01T00:00:00Z",
  prices: [{ price: 4_900, qty: 1 }],
});
```

| Method | Description |
|---|---|
| `subscriptions.get(id, options?)` | One subscription; `null` when absent |
| `subscriptions.list(options?)` | One page — `where`, `orderBy`, `limit`, `offset` |
| `subscriptions.create(input, options?)` | Creates one, without items. **Never retried** |
| `subscriptions.url(id, returnUrl?, options?)` | Hosted page for setting up the payment method |
| `subscriptions.calculatePrice(input, options?)` | `{ sum, items }` for a prospective billing |

`calculatePrice` returns the **per-item breakdown alongside the sum**. The sum alone cannot tell you
which item moved, which is exactly the question you have when a bill changes.

### Subscription items

| Method | Description |
|---|---|
| `items.get(id, options?)` | One item with product and prices; `null` when absent |
| `items.list(options?)` | Every matching item, or a `RESULT_TOO_LARGE` error, never a cut-off list |
| `items.findActive(options?)` | The item running now, with its future pauses; `null` when none |
| `items.findScheduled(options?)` | The item that has not started yet; `null` when none. `pick: "latest"` when several are planned |
| `items.insert(input, options?)` | Adds an item with its prices. **Never retried** |
| `items.setEndsAt(id, endsAt, options?)` | Sets one item's end date. Retryable |
| `items.end(filter, endsAt?, options?)` | Ends matching items that are still open; returns rows changed. Retryable |
| `items.edit(id, input, options?)` | Renames / reprices one item. **Never retried** |
| `items.updatePricesByProduct(input, options?)` | Reprices every item of one product from a date |
| `items.pauses.list / insert / delete` | Pause windows on an item |

**`end` ends items; it does not delete them.** It is an `UPDATE` of `endsAt`, so past billing keeps
its history, and an item that already ended keeps its date:

```ts
const ended = await paycadoo.subscriptions.items.end({
  externalId: device.id,
  externalProductIds: ["gsm"],
  onlyWithoutEndDate: true, // leave items with a planned end as they are
}); // → number of rows changed
```

The filter needs an `externalId` or a `subscriptionId`, and a key passed as `undefined` throws before
anything is sent, so a lost id cannot end more than you meant.

"Now", here and in `findActive` and `findScheduled`, is the server's: a consumer with a skewed clock
can never disagree with it about whether a subscription is running.

`list`, `findActive`, `findScheduled` and `end` share the named filters `externalId`, `subscriptionId`
and `externalProductIds`; the reads also take `excludeExternalProductIds`. All of them must match, and
an empty `externalProductIds` matches nothing:

```ts
const item = await paycadoo.subscriptions.items.findActive({
  externalId: device.id,
  excludeExternalProductIds: ["gsm"], // your policy, not Paycadoo's
});
```

> The API key only sees items that have not ended, so a list never contains past ones.

Business rules like that belong to you. The SDK gives you the filter arguments; the constants stay in
your own code.

## Products

| Method | Description |
|---|---|
| `products.get(id, options?)` | One product; `null` when absent |
| `products.getByExternalId(externalId, options?)` | Lookup by your own key; `null` when absent |
| `products.list(options?)` | Every matching product |

```ts
const products = await paycadoo.products.list({
  externalIds: ["0", "1", "2", "3"],      // keep only these
  excludeExternalIds: ["gsm"],            // drop these
  sortBy: "name",
});
```

Deleted products are never returned: `get` answers `null` for them.

## Vouchers

| Method | Description |
|---|---|
| `vouchers.getByCode(code, options?)` | Balance behind a code; `null` when unknown |
| `vouchers.get(id, options?)` | One voucher; `null` when absent |
| `vouchers.list(options?)` | One page — `where`, `orderBy`, `limit`, `offset` |
| `vouchers.generateOne(input, options?)` | Mints one voucher. **Never retried** |
| `vouchers.generateMany(input, options?)` | Mints a batch. **Never retried** |
| `vouchers.groups.get / list / create` | Voucher groups |

Generation is never retried: each call mints balance that is real money, and a repeat after a timeout
mints vouchers nobody asked for.

## Paywall

| Method | Description |
|---|---|
| `paywall.verifyToken(token, options?)` | Exchanges a paywall token for its order |
| `paywall.paymentMethods(currency, options?)` | Methods available to the project |
| `paywall.customMessage(currency, options?)` | Project's custom paywall message; `null` when none |
| `paywall.applePaySession(input, options?)` | Apple's merchant-validation payload, typed `unknown` |
| `exchange.currency(input, options?)` | Converts an amount with the project's margin applied |

## Webhooks

```ts
import { createWebhookVerifier, eventKey } from "@paycadoo/client";

const webhooks = createWebhookVerifier({ secret: process.env.PAY_WEBHOOK_SECRET! });

app.post("/webhooks/pay", async (req, res) => {
  const result = webhooks.parse(req.body); // string, Buffer or already-parsed object

  if (!result.ok) {
    // Answer 200 anyway: a 5xx makes hookticon redeliver a permanently broken
    // payload for days.
    logger.warn({ reason: result.reason }, "rejected webhook");
    return res.status(200).end();
  }

  const claimed = await claimOnce(eventKey(result.event)); // one atomic write, your side
  if (!claimed) {
    logger.info({ key: eventKey(result.event) }, "duplicate delivery, skipped");
    return res.status(200).end();
  }

  const order = await paycadoo.orders.get(result.event.order.id); // re-read; see below
  await handlePaidOrder(order!);
  res.status(200).end();
});
```

| Export | Description |
|---|---|
| `parseWebhookEvent(body, { secret })` | Verifies and parses; returns a result, never throws |
| `createWebhookVerifier({ secret })` | The same, with the secret closed over |
| `verifyWebhookSignature(secret, type, order, signature)` | Constant-time signature check |
| `computeWebhookSignature(secret, type, order)` | The signature the producer would send |
| `eventKey(event)` | `"<order.id>:<order.status>"` — the only stable identity a delivery has |
| `parseFailNotification(body)` | Parses hookticon's give-up notification |

`WebhookOrder`, `WebhookPayment`, `WebhookRefund` and `WebhookCustomer` are generated from a fragment
that mirrors the producer's own, so they cannot drift into describing fields nobody sends.

### Every payment delivers at least twice

One state transition produces **two identical deliveries**. Three Hasura triggers — on `payment`, on
`order` and on `refund` — all call the same `sendOrderWebhook(orderId)`, which re-reads the order and
signs the same five fields. The two bodies are byte-for-byte identical: there is no nonce, no
timestamp and no delivery id, so **the duplicate cannot be detected from the payload**.

This package therefore does not deduplicate. It gives you the key, and the gate is yours:

1. verify the signature,
2. **claim `eventKey(event)` with one atomic write** — a unique index, an upsert, a conditional
   update — before anything with side effects,
3. only then do the work.

A `SELECT` followed by an `INSERT` is not a gate; two concurrent deliveries both pass it.

### Re-read the order; do not trust the body

The signature covers exactly five fields — `type`, `order.id`, `order.status`, `order.price` and
`order.currency`. Everything else in the body, `paidAmount` and `payments[]` included, is unsigned.
Take the id and the status from the event, then fetch the rest with `orders.get()`.

### Failure notifications

hookticon POSTs to `${webhookUrl}/fail` once it has given up. The notification is **unsigned** —
observe it, never act on it. `webhook.body` is the hex of the original delivery, so the order it
referred to can usually be recovered:

```ts
const result = parseFailNotification(req.body);
if (result.ok) {
  logger.error(
    { orderId: result.notification.orderId, tries: result.notification.tries },
    "paycadoo gave up delivering a webhook",
  );
}
```

For projects on the `NO_TIMEOUT` strategy there is exactly one delivery attempt, which makes this the
only failure signal that exists.

The webhook module does no I/O, does not know your API key, and imports nothing but generated types —
it can be imported in a process that has no Paycadoo credentials at all.

## `rest()`

Calls a REST path this package does not wrap, with the same deadlines, retries and errors:

```ts
const order = await paycadoo.rest<MyOrder>({
  method: "GET",
  path: "/v1/order/{orderId}",
  params: { orderId },
});
```

## `raw()`

> GraphQL goes away; use `raw` only for what has no REST path yet.

Everything this package does not wrap is still reachable, with types:

```ts
import { createPaycadooClient, TypedDocumentString } from "@paycadoo/client";

// a typed document (from your own graphql-codegen setup)
const result = await paycadoo.raw(GetProjectDocument, { id });

// or a bare string, when the types are not worth generating
const { chargeback } = await paycadoo.raw<{ chargeback: Array<{ id: string }> }>(
  `query ListChargebacks($limit: Int!) { chargeback(limit: $limit) { id } }`,
  { limit: 10 },
);
```

The operator surface — `createProject`, `removeProject`, `setProjectScript`, `updateCustomerFraudScore`,
chargebacks, reconciliation, antifraud — is deliberately reachable only through `raw()`. That is an
operator console, not a merchant SDK, and wrapping it would imply a stability promise this package
does not make.

The schema ships with the package, so you can point your own codegen at it:

```js
// codegen.ts
schema: "node_modules/@paycadoo/client/schema/paycadoo.graphql";
```

## Error handling

```ts
import {
  isPaycadooErrorCode,
  PaycadooGraphQLError,
  PaycadooHttpError,
  PaycadooTimeoutError,
} from "@paycadoo/client";

try {
  await paycadoo.orders.create(input);
} catch (error) {
  if (isPaycadooErrorCode(error, "ORDER_ALREADY_EXISTS")) {
    // `error.code` is narrowed to "ORDER_ALREADY_EXISTS"
    return recoverExistingOrder(input.merchantId);
  }
  if (error instanceof PaycadooTimeoutError) {
    // the write may or may not have landed — reconcile, do not blindly repeat
  }
  throw error;
}
```

| Class | Raised when |
|---|---|
| `PaycadooError` | base class for everything below |
| `PaycadooGraphQLError` | `200` with `errors[]`; carries `.code` and `.errors` |
| `PaycadooHttpError` | non-2xx; carries `.status`, the REST error `.code` and `.details`, and a truncated `.body` |
| `PaycadooNetworkError` | `fetch` itself failed |
| `PaycadooTimeoutError` | one of our deadlines fired; `.scope` is `"attempt"` or `"total"` |
| `PaycadooConfigError` | the client was built with something unusable |

| Guard | Narrows to |
|---|---|
| `isPaycadooError(e)` | `PaycadooError` |
| `isPaycadooGraphQLError(e)` | `PaycadooGraphQLError` |
| `isPaycadooHttpError(e)` | `PaycadooHttpError` |
| `isPaycadooNetworkError(e)` | `PaycadooNetworkError` |
| `isPaycadooTimeoutError(e)` | `PaycadooTimeoutError` |
| `isPaycadooErrorCode(e, "ORDER_ALREADY_EXISTS")` | a GraphQL or HTTP error **with** that literal code |

Every error carries `requestId` (sent as `x-request-id`), `operationName` and `attempts`, and has a
`toJSON()` — without it a logger would render the error as `{}`.

Reads answer `null` only when the API says the record itself is missing (`ORDER_NOT_FOUND` and the
like). Any other `404`, from a wrong `endpoint` or a proxy, is thrown.

`PaycadooErrorCode` is an open union: known codes autocomplete, an unknown one from a newer server
release still type-checks rather than being silently mistyped. The known set is exported as
`PAYCADOO_ERROR_CODES`.

## Logging

```ts
import pino from "pino";

const paycadoo = createPaycadooClient({ apiKey, logger: pino() });
```

Any object with `debug`/`info`/`warn`/`error`/`child` fits — the package declares its own structural
`PaycadooLogger` type rather than depending on a logging library.

**Operation variables are never logged by default.** They carry customer data and amounts, and logs
outlive the request. Set `logVariables: true` to opt in.

## Pagination

Hasura's lists page with `limit`/`offset`. `paginate` walks them and stops as soon as a page comes
back short, so `n` rows cost `ceil(n / pageSize)` requests:

```ts
import { collect, paginate } from "@paycadoo/client";

for await (const order of paginate(({ limit, offset }) =>
  paycadoo.raw(ListOrdersDocument, { limit, offset }).then((r) => r.order),
)) {
  console.log(order.id);
}

const all = await collect(paginate(fetchPage, { pageSize: 250, max: 1_000 }));
```

## Enums

Every enum in the schema is re-exported from the package root, so you never hand-maintain a copy that
drifts:

```ts
import { OrderStatusEnum, CurrencyEnum, OrderBy } from "@paycadoo/client";

if (order.status === OrderStatusEnum.PAID) { /* … */ }
```

They are `as const` objects, not TypeScript `enum`s, and each name is both a value and a type. So a
plain string literal type-checks wherever one is expected — sorting a list does not force an import:

```ts
await paycadoo.orders.list({ orderBy: [{ createdAt: "ASC" }] });        // fine
await paycadoo.orders.list({ orderBy: [{ createdAt: OrderBy.ASC }] });  // also fine
```

## Development

```bash
npm ci
npm run codegen      # regenerate src/generated from schema/paycadoo.graphql
npm run typecheck
npm test
npm run build
```

`schema/paycadoo.graphql` and `src/generated/**` are committed: schema drift then shows up in a pull
request diff, and a fresh clone builds without a reachable API. CI fails if the generated output does
not match the committed one.

`schema/paycadoo-v2.yaml` is a copy of the REST schema (`apps/api/src/v2/schema.yaml` in the backend).
The tests check every request the client sends against it.

To refresh the GraphQL schema:

```bash
PAYCADOO_API_KEY=… npm run schema:fetch
```

## Releasing

`npm version <patch|minor|major> && git push --follow-tags`. A `v*` tag runs the tests, then publishes
to npm over **trusted publishing (OIDC)** with provenance. There is no npm token anywhere in this
repository.

## License

MIT
