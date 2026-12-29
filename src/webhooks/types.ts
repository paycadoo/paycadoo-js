import type {
  CurrencyEnum,
  OrderStatusEnum,
  PaymentStatusEnum,
  RefundStatusEnum,
} from "../enums.js";

export type WebhookCustomer = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
};

export type WebhookRefund = {
  id: string;
  status: RefundStatusEnum;
  merchantId?: string | null;
  externalId?: string | null;
  amount: number;
  createdAt: string;
  reason?: string | null;
};

export type WebhookPayment = {
  id: string;
  status: PaymentStatusEnum;
  createdAt: string;
  amount: number;
  currency: string;
  rejectReason?: string | null;
  externalId?: string | null;
  paymentMethodId: string;
  redirectUrl?: string | null;
  error?: string | null;
  errorMessage?: string | null;
  ip?: string | null;
  userAgentHeader?: string | null;
  acceptHeader?: string | null;
  refunds: WebhookRefund[];
};

/**
 * The order as Paycadoo sends it. This is not the `Order` that `orders.get`
 * returns: the fields differ. `types.test.ts` pins the list of them.
 */
export type WebhookOrder = {
  id: string;
  status: OrderStatusEnum;
  projectId: string;
  createdAt: string;
  customerId: string;
  currentPrice?: number | null;
  paidAmount?: number | null;
  remainingAmount?: number | null;
  refundedAmount?: number | null;
  currency: CurrencyEnum;
  title?: string | null;
  webhookUrl: string;
  price: number;
  merchantId?: string | null;
  metadata: unknown;
  returnUrl?: string | null;
  customer?: WebhookCustomer | null;
  payments: WebhookPayment[];
};

/** The whole body Paycadoo POSTs to your webhook URL. */
export interface WebhookEvent {
  type: "order";
  order: WebhookOrder;
  /** `HMAC_SHA256` over five fields of the order, hex-encoded. */
  signature: string;
}

export type WebhookParseFailureReason =
  /** The body was not JSON at all. */
  | "invalid_json"
  /** JSON, but not a webhook event: no `order`, or no `signature`. */
  | "malformed"
  /** Well-formed, but the signature does not match the secret. */
  | "bad_signature";

export type WebhookParseResult =
  | { ok: true; event: WebhookEvent }
  | { ok: false; reason: WebhookParseFailureReason; message: string };

/**
 * What Paycadoo POSTs to `${webhookUrl}/fail` once it has given up delivering.
 *
 * **Unsigned.** Never act on it — observe it. For projects on the `NO_TIMEOUT`
 * strategy there is exactly one delivery attempt, which makes this the only
 * failure signal that exists at all.
 */
export interface WebhookFailNotification {
  webhookId: string | undefined;
  url: string | undefined;
  status: string | undefined;
  tries: number | undefined;
  timeoutStrategy: string | undefined;
  /** Recovered from the hex-encoded original body, when it can be read. */
  orderId: string | undefined;
  /** The original event, when the hex body decoded into one. */
  event: WebhookEvent | undefined;
}

export type FailNotificationParseResult =
  | { ok: true; notification: WebhookFailNotification }
  | { ok: false; reason: "invalid_json" | "malformed"; message: string };
