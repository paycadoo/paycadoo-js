import { DEFAULT_PAYMENT_TIMEOUT_MS } from "../constants.js";
import { PaycadooConfigError } from "../errors.js";
import type {
  CreateManualPaymentInput,
  CreatePaymentInput,
  Payment,
  RefundPaymentInput,
  RefundPaymentResult,
} from "../restTypes.js";
import { nullIfMissing, type RestExecutor } from "../transport/rest.js";
import type { RequestOptions } from "../types.js";
import { NEVER_RETRY, withRetryStance } from "./shared.js";

export interface CreatePaymentResult {
  paymentId: string;
  /** Send the buyer here. `null` when there is nowhere to redirect. */
  redirectUrl: string | null;
  /** Whether `redirectUrl` may be shown in an iframe. */
  redirectIframeAllowed: boolean | null;
  /** Why the provider rejected the payment. */
  rejectReason: string | null;
  payment: Payment;
}

export interface CreatePaymentOptions extends RequestOptions {
  /**
   * Your name for this attempt to pay, 1 to 255 printable ASCII characters. A
   * repeat under the same key returns the first payment instead of a second one,
   * until the order is paid: then it fails with `ORDER_INVALID_STATUS`, and the
   * order says what was paid.
   */
  idempotencyKey?: string;
}

/** The payment and the provider's answer, in one object as the API sends them. */
type StartedPayment = Payment &
  Pick<CreatePaymentResult, "redirectUrl" | "redirectIframeAllowed" | "rejectReason">;

/** No space at either end: HTTP trims it, and the server would see another key. */
const isIdempotencyKey = (key: unknown): key is string =>
  typeof key === "string" &&
  key.length <= 255 &&
  /^[\x20-\x7e]+$/.test(key) &&
  key.trim() === key;

/** Two spellings of one header would be sent joined, as some third key. */
const withIdempotencyKey = (
  headers: Record<string, string> = {},
  key: string,
): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(headers).filter(([name]) => name.toLowerCase() !== "idempotency-key"),
  ),
  "Idempotency-Key": key,
});

export const createPaymentsResource = (rest: RestExecutor) => ({
  get: (id: string, options?: RequestOptions): Promise<Payment | null> =>
    nullIfMissing(
      rest<Payment>({ method: "GET", path: "/v2/payments/{id}", params: { id } }, options),
    ),

  /**
   * Starts a payment with the chosen method and says where to send the buyer.
   *
   * Repeated on its own only with an `idempotencyKey`, always under that same
   * key. Without one it is sent once, whatever `idempotent` says.
   *
   * After any error without a `paymentId` that is not a 4xx refusal, and after a
   * 409, the charge may still go through or already have: look at the order and
   * its `payments` before you try again.
   *
   * A payment the provider rejected at once is a result, not an error: its
   * `payment.status` is `REJECTED` and `rejectReason` says why.
   */
  create: async (
    { orderId, ...body }: CreatePaymentInput,
    options: CreatePaymentOptions = {},
  ): Promise<CreatePaymentResult> => {
    const { idempotencyKey, ...request } = options;
    if (idempotencyKey !== undefined && !isIdempotencyKey(idempotencyKey)) {
      throw new PaycadooConfigError(
        "payments.create needs an `idempotencyKey` of 1 to 255 printable ASCII characters",
      );
    }

    const { redirectUrl, redirectIframeAllowed, rejectReason, ...payment } =
      await rest<StartedPayment>(
        { method: "POST", path: "/v2/orders/{id}/payments", params: { id: orderId }, body },
        {
          ...request,
          timeoutMs: request.timeoutMs ?? DEFAULT_PAYMENT_TIMEOUT_MS,
          totalTimeoutMs: request.totalTimeoutMs ?? DEFAULT_PAYMENT_TIMEOUT_MS,
          idempotent: idempotencyKey !== undefined && request.idempotent !== false,
          ...(idempotencyKey === undefined
            ? {}
            : { headers: withIdempotencyKey(request.headers, idempotencyKey) }),
        },
      );
    return { paymentId: payment.id, redirectUrl, redirectIframeAllowed, rejectReason, payment };
  },

  /**
   * Records a payment taken outside Paycadoo — a bank transfer that landed on
   * your own account, say. Never retried, for the same reason as `create`:
   * repeating it books the money twice.
   */
  createManual: (
    { orderId, ...body }: CreateManualPaymentInput,
    options?: RequestOptions,
  ): Promise<{ paymentId: string }> =>
    rest<{ paymentId: string }>(
      {
        method: "POST",
        path: "/v2/orders/{id}/manual-payments",
        params: { id: orderId },
        body,
      },
      withRetryStance(NEVER_RETRY, options),
    ),

  /**
   * Never retried: each call moves money back to the customer. Refused with
   * `REFUND_AMOUNT_EXCEEDED`, `REFUND_IN_PROGRESS` or `PAYMENT_NOT_REFUNDABLE`.
   */
  refund: (
    { paymentId, ...body }: RefundPaymentInput,
    options?: RequestOptions,
  ): Promise<RefundPaymentResult> =>
    rest<RefundPaymentResult>(
      {
        method: "POST",
        path: "/v2/payments/{id}/refunds",
        params: { id: paymentId },
        body,
      },
      withRetryStance(NEVER_RETRY, options),
    ),
});

export type PaymentsResource = ReturnType<typeof createPaymentsResource>;
