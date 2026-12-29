# @paycadoo/client

Official Node.js client for the [Paycadoo](https://paycadoo.com) API. Typed operations, a transport
with timeouts and retries that know what is safe to repeat, and error codes you can branch on.

Upgrading from 0.x? See [Migrating from 0.x to 1.0](#migrating-from-0x-to-10).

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
  /** Include parameters and bodies in log output. Default: false */
  logVariables?: boolean;
}
```

Every request carries `User-Agent: paycadoo-js/<version>`. A `User-Agent` of your own in `headers`
replaces it.

## Timeouts and retries

Two deadlines, both enforced: `timeoutMs` bounds one HTTP attempt, `totalTimeoutMs` bounds the call
as a whole — retries and backoff spend from the same budget.

`payments.create` has its own default of 90 seconds for both; see [Payments](#payments).

What gets retried, for a call that may be repeated at all:

| Outcome | Retried |
|---|---|
| `408`, `425`, `429`, `500`, `502`, `503`, `504` | yes |
| network failure (DNS, TLS, reset), also in the middle of the answer | yes |
| our own attempt timeout, also in the middle of the answer | yes |
| a complete `2xx` answer that is not JSON | no |
| any other status | no |
| an error that names a payment (`paymentId`) | no, it is the outcome of that payment |
| an `AbortSignal` you supplied | never — your abort reason is rethrown untouched |

Backoff is full jitter — a uniform draw from `[0, cap]` where the cap doubles per attempt — so a
fleet of clients does not retry in lockstep and knock a recovering server over a second time. A
`Retry-After` header wins over the computed delay.

**A write is never repeated on its own.** A timeout or a `500` does not say whether it was applied, and
a repeat could charge the customer twice. Two calls that are not a `GET` are repeated all the same:

- `payments.create` with an `idempotencyKey`, because the API then recognizes the repeat,
- `subscriptions.calculatePrice`, because it writes nothing.

Override per call when you know better:

```ts
await paycadoo.subscriptions.items.setEndsAt(itemId, endsAt, { idempotent: true });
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
| `orders.listForInvoice(invoiceId, options?)` | Every order of one invoice with its payments, newest first; `onlyWithPayments` narrows it |
| `orders.create(input, options?)` | Creates an order, under your own `id` if you pass one, for a new `customer` or an existing `customerId`. **Never retried** |
| `orders.fillEmptyTitles(orders, options?)` | Sets titles on orders that have none; returns rows changed. **Never retried** |
| `orders.createIdempotent(input, options?)` | Creates, or recovers the one that already exists |
| `orders.paywallUrl(orderId, options?)` | Paywall link for an existing order |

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
| `payments.create(input, options?)` | Starts a payment with a chosen method. Retried only with an `idempotencyKey` |
| `payments.createManual(input, options?)` | Records a payment taken outside Paycadoo. **Never retried** |
| `payments.refund(input, options?)` | Refunds the payment. **Never retried** |

To let the buyer choose the method on Paycadoo's page, send them to `orders.paywallUrl` and skip the
rest of this section. To start a payment with a method chosen on your side:

```ts
const { paymentId, redirectUrl, rejectReason, payment } = await paycadoo.payments.create(
  {
    orderId,
    paymentMethodId: "blik",
    ip: buyer.ip, // the buyer's address and browser headers, not your server's
    userAgentHeader: buyer.userAgent,
    acceptHeader: buyer.accept,
    paymentMethodData: { blikCode: "123456" },
  },
  { idempotencyKey: attempt.id }, // stored on your side before the call
);

if (redirectUrl) return redirect(redirectUrl);
if (payment.status === "REJECTED") return showRejection(rejectReason);
return showPending(paymentId); // or already PAID
```

**What comes back**

- `redirectUrl: null` means there is nowhere to send the buyer: a BLIK code to confirm in the banking
  app, a voucher, or a provider that has not answered yet.
- `payment.status: "PENDING"` means the outcome is not known yet. Learn it from the webhook or
  `payments.get(paymentId)`, and do not start another payment in the meantime.
- `payment.status: "REJECTED"` is a **result, not an error**: the API answers `201`, and `rejectReason`
  says why the provider refused. Other refusals are thrown as a `PaycadooHttpError` whose `code` is the
  reason.

`amount` is in the currency of the order and defaults to what is left to pay. The buyer comes back to
the `returnUrl` of the order. Card numbers are not accepted: a card is paid with a `cardOneTimeToken`
from the card iframe or a saved `paymentTokenId`.

**The idempotency key.** Choose one per attempt to pay and store it before the call. A repeat under the
same key returns the first payment, also when it was rejected, so a new attempt by the buyer needs a new
key. The exception is an order that has been paid in the meantime: the repeat then fails with
`409 ORDER_INVALID_STATUS`, also when it was the client that repeated the call. Read the order instead.
With a key the client repeats the call itself after a network failure, a timed-out attempt or a
retryable status. Without one it sends the request exactly once, even with `idempotent: true`. The key
is 1 to 255 printable ASCII characters with no space at either end; any other is refused with a
`PaycadooConfigError` before anything is sent.

**Deadlines.** A provider may take over a minute to answer, so both deadlines default to 90 seconds here
and the client's own `timeoutMs` and `totalTimeoutMs` do not apply. Only the options of the call change
them. An attempt that uses up all 90 seconds leaves no time for a repeat, unless you raise
`totalTimeoutMs`.

**When it throws**, a payment may still exist:

```ts
try {
  await paycadoo.payments.create(input, { idempotencyKey });
} catch (error) {
  if (isPaycadooErrorCode(error, "PAYMENT_IN_PROGRESS")) {
    // 409: another attempt on this order still waits for the provider. Wait, do not start a new one.
  }
  const http = isPaycadooHttpError(error) ? error : undefined;
  const refused = http && http.status >= 400 && http.status < 500 && http.status !== 409;
  if (http?.paymentId) {
    // The payment this is about. Its state: paycadoo.payments.get(http.paymentId)
  } else if (refused && http.attempts === 1) {
    // Refused, no payment was started. http.code says why.
  } else {
    // A payment may exist. 409 ORDER_INVALID_STATUS lands here too: the order may be paid already.
    const order = await paycadoo.orders.get(input.orderId);
    if (order?.status === "PAID") return showPaid(order);
    // Decide from order.payments what actually happened, or repeat under the same key.
  }
  throw error;
}
```

Check the order after **every** error without a `paymentId` that is not a `4xx` refusal: a timeout, a
lost connection, a `5xx`, your own abort, and a `2xx` answer that is not JSON, which is a plain
`PaycadooError`. Check it after a `409` as well, and after any refusal of a repeated call (`attempts` above
1), because an earlier attempt may have started the payment. Starting another payment without that check can charge
the buyer twice.

After `502 PAYMENT_PROVIDER_ERROR` the payment stays `PENDING` and may still be paid. An error with a
`paymentId` is final and is not retried.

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
| `subscriptions.create(input, options?)` | Creates one, without items. **Never retried** |
| `subscriptions.calculatePrice(input, options?)` | `{ sum, items }` for a prospective billing. Retryable |

`calculatePrice` returns the **per-item breakdown alongside the sum**. The sum alone cannot tell you
which item moved, which is exactly the question you have when a bill changes.

### Subscription items

| Method | Description |
|---|---|
| `items.list(options?)` | Every matching item, or a `RESULT_TOO_LARGE` error, never a cut-off list |
| `items.findActive(options?)` | The item running now, with its future pauses; `null` when none |
| `items.findScheduled(options?)` | The item that has not started yet; `null` when none. `pick: "latest"` when several are planned |
| `items.insert(input, options?)` | Adds an item with its prices. **Never retried** |
| `items.setEndsAt(id, endsAt, options?)` | Sets one item's end date. **Never retried** |
| `items.end(filter, endsAt?, options?)` | Ends matching items that are still open; returns rows changed. **Never retried** |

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
| `vouchers.generateOne(input, options?)` | Mints one voucher. **Never retried** |

Generation is never retried: each call mints balance that is real money, and a repeat after a timeout
mints a voucher nobody asked for.

## Webhooks

```ts
import { createWebhookVerifier, eventKey } from "@paycadoo/client";

const webhooks = createWebhookVerifier({ secret: process.env.PAY_WEBHOOK_SECRET! });

app.post("/webhooks/pay", async (req, res) => {
  const result = webhooks.parse(req.body); // string, Buffer or already-parsed object

  if (!result.ok) {
    // Answer 200 anyway: a 5xx makes Paycadoo redeliver a permanently broken
    // payload for days.
    logger.warn({ reason: result.reason }, "rejected webhook");
    return res.status(200).end();
  }

  // Re-read first; see below. An error here or in the transaction has to end in a
  // 5xx, so that Paycadoo delivers the event again. Express 5 does that by itself;
  // in Express 4 pass the error to `next`.
  const order = await paycadoo.orders.get(result.event.order.id);
  if (!order) throw new Error(`Order ${result.event.order.id} not found`);

  await db.transaction(async (tx) => {
    await saveOrderState(tx, order); // copy the status and the amounts; safe to repeat
    // The key comes from the order just read, not from the event: a late delivery of
    // an earlier status may already read a paid order.
    const first = await claimOnce(tx, eventKey({ order })); // ON CONFLICT DO NOTHING
    if (first) await onStatusReached(tx, order); // once per status: release the goods, …
  });

  res.status(200).end();
});
```

| Export | Description |
|---|---|
| `parseWebhookEvent(body, { secret })` | Verifies and parses; returns a result, throws only on an empty `secret` |
| `createWebhookVerifier({ secret })` | The same, with the secret closed over |
| `verifyWebhookSignature(secret, type, order, signature)` | Constant-time signature check |
| `computeWebhookSignature(secret, type, order)` | The signature the producer would send |
| `eventKey({ order })` | `"<order.id>:<order.status>"` — the key for work done once per order status |
| `parseFailNotification(body)` | Parses Paycadoo's give-up notification |

An empty or missing secret throws `PaycadooConfigError`; `createWebhookVerifier` does it at once, so a
missing environment variable shows up at startup.

`WebhookOrder`, `WebhookPayment`, `WebhookRefund` and `WebhookCustomer` describe the body as it is sent.
It is not the `Order` that `orders.get()` returns: the fields differ.

### Deliveries may repeat

One state transition may be delivered more than once. Nothing in the body tells a repeat apart: there is
no nonce, no timestamp and no delivery id, so **a duplicate cannot be detected from the payload**.

This package therefore does not deduplicate. It gives you the key, and the gate is yours:

1. verify the signature,
2. re-read the order with `orders.get()`,
3. in **one transaction**, copy the status and the amounts of the order you read, store
   `eventKey({ order })` of that same order under a unique index, and do what must happen once per
   status only when the key was new,
4. answer 200 only after the transaction has committed.

Take the key from the order you read, not from the event. A delivery of an earlier status can arrive
after the payment; its event key differs from the one of the paid event, so the same payment would be
handled twice.

A key that is already there does not always mean a repeat: a partial refund leaves the order `PAID` and
is delivered under the same key. That is why the amounts are copied every time. Two deliveries can also
overlap, so when your order already has a later status, skip both the copy and the one-time work.

Do not store the key in a step of its own before the work. If the work then fails, the next delivery
finds the key, is skipped as a repeat, and a paid order is lost. Work that cannot join the transaction,
such as an e-mail or a call to another service, belongs in a job that the transaction stores.

A project on the `NO_TIMEOUT` strategy gets each delivery only once, so there a failed handler is not
repeated: read the orders you still wait for with `orders.get()`.

A `SELECT` followed by an `INSERT` is not a gate; two concurrent deliveries both pass it.

### Re-read the order; do not trust the body

The signature covers exactly five fields — `type`, `order.id`, `order.status`, `order.price` and
`order.currency`. Everything else in the body, `paidAmount` and `payments[]` included, is unsigned.
Take only the id from the event, then read everything else, the status included, with `orders.get()`.

### Failure notifications

Paycadoo POSTs to `${webhookUrl}/fail` once it has given up. The notification is **unsigned** —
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

The webhook functions do no I/O and do not need your API key, so they also work in a process that has no
Paycadoo API credentials at all.

## `rest()`

Calls a REST path this package has no method for, with the same deadlines, retries and errors:

```ts
const order = await paycadoo.rest<MyOrder>({
  method: "GET",
  path: "/v2/orders/{id}",
  params: { id: orderId },
});
```

Only a `GET` is repeated on its own. The OpenAPI document of `/v2` ships with the package as
`@paycadoo/client/schema`.

## Error handling

```ts
import {
  isPaycadooErrorCode,
  isPaycadooHttpError,
} from "@paycadoo/client";

try {
  await paycadoo.orders.create(input);
} catch (error) {
  if (isPaycadooErrorCode(error, "ORDER_ALREADY_EXISTS")) {
    // `error.code` is narrowed to "ORDER_ALREADY_EXISTS"
    return recoverExistingOrder(input.merchantId);
  }
  if (!isPaycadooHttpError(error) || error.status >= 500) {
    // the write may or may not have landed — reconcile, do not blindly repeat
  }
  throw error;
}
```

| Class | Raised when |
|---|---|
| `PaycadooError` | base class for everything below; raised itself when a complete `2xx` answer is not JSON |
| `PaycadooHttpError` | non-2xx; carries `.status`, `.code`, `.details`, `.paymentId` when the error is about a payment, and a truncated `.body` |
| `PaycadooNetworkError` | no complete answer: `fetch` failed, or the connection was lost before the end of the body |
| `PaycadooTimeoutError` | one of our deadlines fired, before or during the answer; `.scope` is `"attempt"` or `"total"` |
| `PaycadooConfigError` | the client or a call was given something unusable; nothing was sent |

| Guard | Narrows to |
|---|---|
| `isPaycadooError(e)` | `PaycadooError` |
| `isPaycadooHttpError(e)` | `PaycadooHttpError` |
| `isPaycadooNetworkError(e)` | `PaycadooNetworkError` |
| `isPaycadooTimeoutError(e)` | `PaycadooTimeoutError` |
| `isPaycadooErrorCode(e, "ORDER_ALREADY_EXISTS")` | `PaycadooHttpError` **with** that literal code |

Every error of a call carries `requestId` (the server's own when it answers with one, otherwise the
`x-request-id` sent), `operationName` (such as `GET /v2/orders/{id}`) and `attempts`, and has a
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

**Parameters and bodies are never logged by default.** They carry customer data and amounts, and logs
outlive the request. Set `logVariables: true` to opt in.

## Enums

`OrderStatusEnum`, `PaymentStatusEnum`, `RefundStatusEnum`, `SubscriptionIntervalEnum` and `CurrencyEnum`
are exported from the package root:

```ts
import { OrderStatusEnum } from "@paycadoo/client";

if (order.status === OrderStatusEnum.PAID) { /* … */ }
```

They are `as const` objects, not TypeScript `enum`s, and each name is both a value and a type, so a plain
`"PAID"` type-checks wherever one is expected.

## Migrating from 0.x to 1.0

1.0 talks only REST. The GraphQL API that 0.x used for part of its methods is being switched off, and
those methods of 0.x stop working with it. This list compares 0.4.0 with 1.0.0. Whatever it does not
mention kept its name, arguments and result.

### `payments.create`

The input changed its names, and unknown fields are refused with `VALIDATION_ERROR`:

| 0.4.0 | 1.0.0 |
|---|---|
| `orderId`, `ip`, `amount`, `fingerprint` | unchanged; `amount` is still in the currency of the order |
| `currency` (required) | `currency`, optional; defaults to the currency of the order |
| `paymentMethod` | `paymentMethodId` |
| `userAgent` | `userAgentHeader` |
| `accept` | `acceptHeader` |
| `paymentMethodParams` | `paymentMethodData`, with the same field names inside |
| `paymentMethodParams.deprecated_card` | removed; card numbers are not accepted, use `cardOneTimeToken` or `paymentTokenId` |
| `returnUrl` | removed; set `returnUrl` when you create the order |
| `seonFingerPrint` | removed |
| | `referrer` and `paymentMethodData.mbwayPhoneNumber`, new |

Optional fields no longer accept `null`; leave them out instead.

The result:

- `redirectUrl`, `redirectIframeAllowed` and `payment` are always present; the first two may be `null`,
- `rejectReason` is new,
- `payment` is the `Payment` that `payments.get` returns. It no longer has `merchantId`, `ip`,
  `redirectUrl`, `error`, `errorMessage`, `rejectReason`, `updatedAt` and `__typename`; `redirectUrl` and
  `rejectReason` are next to it.

The behavior:

- the default deadlines are 90 seconds instead of the client's `timeoutMs` and `totalTimeoutMs`,
- the new option `idempotencyKey` makes the call safe to repeat, and the client then repeats it,
- without a key it is sent once, and `idempotent: true` no longer changes that.

### Removed methods

These used GraphQL and have no path under `/v2` yet. They are meant to come back once they do.

| Removed | Use today |
|---|---|
| `orders.list`, `orders.listAll` | no replacement yet |
| `orders.findByMerchantId` | `orders.listForInvoice(merchantId)`, then the order with that `merchantId` |
| `orders.findByIdOrMerchantId` | `orders.listForInvoice(identifier)`, which matches both and lists later orders of the invoice too |
| `orders.cancel` | no replacement yet |
| `orders.refund` | `payments.refund` for each paid payment of `orders.get(id)` |
| `orders.resendWebhook` | no replacement yet |
| `payments.list` | no replacement yet |
| `payments.listByOrder` | `payments` of `orders.get(orderId)` |
| `payments.forceRefresh` | no replacement yet; `payments.get` reads the state Paycadoo knows |
| `payments.parameters` | no replacement yet |
| `refunds.get`, `refunds.list`, `refunds.listByPayment`, `refunds.forceRefresh` | `refundedAmount` of `payments.get(paymentId)`; no list of refunds yet |
| `paywall.verifyToken`, `paywall.paymentMethods`, `paywall.customMessage`, `paywall.applePaySession` | no replacement yet; `orders.paywallUrl` leads to Paycadoo's own page |
| `exchange.currency` | no replacement yet |
| `subscriptions.list`, `subscriptions.url` | no replacement yet |
| `subscriptions.items.get` | `subscriptions.items.list({ subscriptionId })`, then the item with that `id`; items that ended are not listed |
| `subscriptions.items.edit`, `subscriptions.items.updatePricesByProduct` | no replacement yet |
| `subscriptions.items.pauses.list` | `pauses` of an item, future ones only |
| `subscriptions.items.pauses.insert`, `subscriptions.items.pauses.delete` | no replacement yet |
| `vouchers.getByCode`, `vouchers.get`, `vouchers.list` | no replacement yet |
| `vouchers.generateMany` | `vouchers.generateOne` for each voucher |
| `vouchers.groups.get`, `vouchers.groups.list`, `vouchers.groups.create` | no replacement yet |
| `raw`, `execute` | `rest()` |

`refunds`, `paywall` and `exchange` are gone from the client altogether.

### Retries

`orders.fillEmptyTitles`, `subscriptions.items.setEndsAt` and `subscriptions.items.end` used to be
repeated after a failure and no longer are. Pass `{ idempotent: true }` to get that back.

A response that names a payment (`paymentId`) is not repeated, whatever its status.

A `2xx` answer that breaks off or runs out of time in the middle is now repeated like any other network
failure or timeout, when the call may be repeated at all.

### Errors

- `PaycadooGraphQLError`, `isPaycadooGraphQLError` and the type `PaycadooGraphQLErrorEntry` are gone.
  Every refusal of the API is a `PaycadooHttpError`, and `isPaycadooErrorCode` narrows to it.
- `PaycadooHttpError` has a new `paymentId`, also in `toJSON()`.
- A `2xx` answer that breaks off in the middle is a `PaycadooNetworkError`, and one that runs out of time
  a `PaycadooTimeoutError`. In 0.4.0 both were a plain `PaycadooError` saying that the body is not JSON.
  That error is now raised only for a complete answer.
- Your own abort while an answer is being read, also an error answer, rethrows your abort reason.
- `requestId` is the server's own when it answers with one. In 0.4.0 it was always the one sent.
- `PAYCADOO_ERROR_CODES` and `KnownPaycadooErrorCode` gained the codes of `payments.create` and no longer
  have the ones only GraphQL sent: `BAD_USER_INPUT`, `FORBIDDEN`, `INVALID_PAYMENT_TOKEN`,
  `PAYMENT_METHOD_NOT_EXIST`, `UNSUPPORTED`, `UNSUPPORTED_CURRENCY`, `VOUCHER_INVALID_CURRENCY`,
  `VOUCHER_LACK_OF_FUNDS`, `VOUCHER_NOT_EXIST`, `access-denied`, `constraint-violation`,
  `data-exception`, `invalid-headers`, `invalid-jwt`, `not-supported`, `permission-error`,
  `postgres-error`, `unexpected`, `validation-failed`.

If you branched on one of these after `payments.create`:

| 0.4.0 | 1.0.0 |
|---|---|
| `BAD_USER_INPUT` | `VALIDATION_ERROR` |
| `PAYMENT_METHOD_NOT_EXIST` | `PAYMENT_METHOD_INVALID` |
| `VOUCHER_NOT_EXIST` | `VOUCHER_INVALID` |
| `VOUCHER_INVALID_CURRENCY` | `VOUCHER_CURRENCY_MISMATCH` |
| `VOUCHER_LACK_OF_FUNDS` | `VOUCHER_INSUFFICIENT_FUNDS` |

### Removed options, constants and helpers

- the client option `graphqlPath`,
- `DEFAULT_GRAPHQL_PATH` and `DEFAULT_PAGE_SIZE`,
- `paginate` and `collect`,
- `TypedDocumentString`,
- `@paycadoo/client/schema` is now the OpenAPI document (YAML) instead of the GraphQL schema.

### Removed types

- transport: `GraphqlExecutor`, `GraphqlResponseBody`, `PaycadooDocument`,
- pagination: `ListOptions`, `ListAllOptions`, `PageParams`, `PaginateOptions`,
- options of removed methods: `ListOrdersOptions`, `ListAllOrdersOptions`, `ListPaymentsOptions`,
  `ListRefundsOptions`, `ListSubscriptionsOptions`, `ListPausesOptions`, `ListVouchersOptions`,
  `ListVoucherGroupsOptions`,
- results of removed methods: `PaywallToken`, `ProjectPaymentMethod`, `CustomPaywallMessage`,
  `CurrencyExchange`, `SubscriptionItemDetail`, `VoucherBalance`,
- resources: `RefundsResource`, `PaywallResource`, `ExchangeResource`.

`WebhookOrder`, `WebhookPayment`, `WebhookRefund` and `WebhookCustomer` lost the optional `__typename`,
which was never sent. Everything else about webhooks is unchanged.

### Removed enums

`OrderStatusEnum`, `PaymentStatusEnum`, `RefundStatusEnum`, `SubscriptionIntervalEnum` and `CurrencyEnum`
stay, with the same values. The others described the GraphQL schema and are gone, as values and as types:

<details>
<summary>All removed enums</summary>

`ApiKeySelectColumn`, `AuthCursorOrdering`, `AuthInvitationSelectColumn`, `AuthOrderBy`,
`AuthProjectTemplateConstraint`, `AuthProjectTemplateSelectColumn`,
`AuthProjectTemplateUpdateColumn`, `AuthSessionSelectColumn`, `AuthTemplateEnum`,
`AuthUserRoleConstraint`, `AuthUserRoleSelectColumn`, `AuthUserRoleUpdateColumn`,
`AuthUserSelectColumn`, `CardSelectColumn`, `ChargebackConstraint`, `ChargebackSelectColumn`,
`ChargebackStatusEnum`, `ChargebackStatusHistoryConstraint`, `ChargebackStatusHistorySelectColumn`,
`ChargebackStatusHistoryUpdateColumn`, `ChargebackSummarySelectColumn`, `ChargebackUpdateColumn`,
`CurrencyProfitSelectColumn`, `CursorOrdering`, `CustomerCardsSelectColumn`, `CustomerConstraint`,
`CustomerDevicesSelectColumn`, `CustomerFingerprintsSelectColumn`,
`CustomerFraudScoreLogSelectColumn`, `CustomerIpsSelectColumn`, `CustomerSelectColumn`,
`CustomerUpdateColumn`, `FingerprintSelectColumn`, `GeoCountrySelectColumn`, `IntegrationTypeEnum`,
`MoneyCardSelectColumn`, `MoneyCurrencyEnum`, `MoneyCurrencySelectColumn`,
`MoneyExchangeRateSelectColumn`, `OrderBy`, `OrderConstraint`, `OrderItemConstraint`,
`OrderItemSelectColumn`, `OrderItemUpdateColumn`, `OrderPriceModificationConstraint`,
`OrderPriceModificationSelectColumn`, `OrderPriceModificationUpdateColumn`, `OrderSelectColumn`,
`OrderSummarySelectColumn`, `OrderUpdateColumn`, `PaymentByErrorSelectColumn`,
`PaymentByMethodSelectColumn`, `PaymentSelectColumn`, `PaymentSummarySelectColumn`,
`PaymentTokenSelectColumn`, `PaymentTokenTypeEnum`, `ProductConstraint`, `ProductSelectColumn`,
`ProductUpdateColumn`, `ProjectCurrencyExchangeMarginConstraint`,
`ProjectCurrencyExchangeMarginSelectColumn`, `ProjectCurrencyExchangeMarginUpdateColumn`,
`ProjectIntegrationConstraint`, `ProjectIntegrationSelectColumn`, `ProjectIntegrationUpdateColumn`,
`ProjectProviderConstraint`, `ProjectProviderPaymentMethodConstraint`,
`ProjectProviderPaymentMethodSelectColumn`, `ProjectProviderPaymentMethodUpdateColumn`,
`ProjectProviderSelectColumn`, `ProjectProviderTransactionLogConstraint`,
`ProjectProviderTransactionLogSelectColumn`,
`ProjectProviderTransactionLogSelectColumnProjectProviderTransactionLogAggregateBoolExpBool_andArgumentsColumns`,
`ProjectProviderTransactionLogSelectColumnProjectProviderTransactionLogAggregateBoolExpBool_orArgumentsColumns`,
`ProjectProviderTransactionLogUpdateColumn`, `ProjectProviderUpdateColumn`,
`ProjectScriptConstraint`, `ProjectScriptSelectColumn`, `ProjectScriptUpdateColumn`,
`ProjectSelectColumn`, `ProvidersPaymentMethodId`, `ProvidersPaymentProviderErrorReason`,
`ProvidersPaymentProviderType`, `ProvidersPaymentStatus`, `ProvidersRecurringProcessingModel`,
`ProvidersRefundStatus`, `ReconciliationSelectColumn`, `RefundSelectColumn`,
`RelatedCustomersSelectColumn`, `SubscriptionConstraint`, `SubscriptionItemConstraint`,
`SubscriptionItemPauseConstraint`, `SubscriptionItemPauseSelectColumn`,
`SubscriptionItemPauseUpdateColumn`, `SubscriptionItemPriceConstraint`,
`SubscriptionItemPriceSelectColumn`, `SubscriptionItemPriceUpdateColumn`,
`SubscriptionItemSelectColumn`, `SubscriptionItemUpdateColumn`, `SubscriptionSelectColumn`,
`SubscriptionSelectColumnSubscriptionAggregateBoolExpBool_andArgumentsColumns`,
`SubscriptionSelectColumnSubscriptionAggregateBoolExpBool_orArgumentsColumns`,
`SubscriptionUpdateColumn`, `SuspectCustomerSelectColumn`, `SuspectFingerprintSelectColumn`,
`SuspectIpSelectColumn`, `TransactionLogSummarySelectColumn`, `TransactionTypeEnum`,
`VoucherGroupConstraint`, `VoucherGroupMetaSelectColumn`, `VoucherGroupSelectColumn`,
`VoucherGroupUpdateColumn`, `VoucherSelectColumn`,
`VoucherSelectColumnVoucherAggregateBoolExpBool_andArgumentsColumns`,
`VoucherSelectColumnVoucherAggregateBoolExpBool_orArgumentsColumns`.

</details>

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build
```

`schema/paycadoo-v2.yaml` is a copy of the OpenAPI document the API serves under `/v2/openapi`. The tests
check every request the client sends against it, and fail when an operation has no method or an error
code is not known. To refresh it, and then review the diff:

```bash
npm run schema:fetch
```

## Releasing

1. Set the version with `npm version <patch|minor|major> --no-git-tag-version` and merge it to `main`.
2. Push the `v<version>` tag of that commit on `main`.

CI then runs the checks, publishes the package to npm and creates the GitHub release. It refuses a tag
that does not match `package.json` or is not on `main`. There is no npm token: npm trusts the workflow
file `ci-publish.yml` of this repository, so renaming the file or the repository needs a change on npm
too. A published version cannot be replaced.

## License

MIT
