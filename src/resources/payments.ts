import {
  ForceRefreshPaymentDocument,
  GetPaymentParametersDocument,
  ListPaymentsByOrderDocument,
  ListPaymentsDocument,
  type GetPaymentParametersInput,
  type ListPaymentsQueryVariables,
  type PaymentFieldsFragment,
  type PaymentWithRefundsFragment,
} from "../generated/graphql.js";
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
import type { GraphqlExecutor, RequestOptions } from "../types.js";
import {
  NEVER_RETRY,
  SAFE_TO_RETRY,
  withRetryStance,
  type ListOptions,
} from "./shared.js";

export interface ListPaymentsOptions extends ListOptions {
  where?: ListPaymentsQueryVariables["where"];
  orderBy?: ListPaymentsQueryVariables["orderBy"];
}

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
   * repeat under the same key returns the first payment instead of a second one.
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

export const createPaymentsResource = (execute: GraphqlExecutor, rest: RestExecutor) => ({
  get: (id: string, options?: RequestOptions): Promise<Payment | null> =>
    nullIfMissing(
      rest<Payment>({ method: "GET", path: "/v2/payments/{id}", params: { id } }, options),
    ),

  list: async (
    options: ListPaymentsOptions = {},
  ): Promise<PaymentFieldsFragment[]> => {
    const { where, orderBy, limit, offset, ...request } = options;
    const { payment } = await execute(
      ListPaymentsDocument,
      { where, orderBy, limit, offset },
      request,
    );
    return payment;
  },

  /**
   * Every payment attempt on one order, oldest first. This is also how you
   * reconcile after a timed-out `create`: look here before retrying by hand.
   */
  listByOrder: async (
    orderId: string,
    options: ListOptions = {},
  ): Promise<PaymentWithRefundsFragment[]> => {
    const { limit, offset, ...request } = options;
    const { payment } = await execute(
      ListPaymentsByOrderDocument,
      { orderId, limit, offset },
      request,
    );
    return payment;
  },

  /**
   * Starts a payment with the chosen method and says where to send the buyer.
   *
   * Repeated on its own only with an `idempotencyKey`, always under that same
   * key. Without one it is sent once, whatever `idempotent` says: after a
   * timeout the charge may still go through, so look at the order's `payments`
   * before you try again.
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

  /** Asks Paycadoo to re-read the payment from the provider. Read-only, so retryable. */
  forceRefresh: async (
    paymentId: string,
    options?: RequestOptions,
  ): Promise<string> => {
    const { forceRefreshPayment } = await execute(
      ForceRefreshPaymentDocument,
      { paymentId },
      withRetryStance(SAFE_TO_RETRY, options),
    );
    return forceRefreshPayment.paymentId;
  },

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

  /**
   * Provider-specific parameters for a payment method — shape depends on the
   * method, so it arrives as `unknown` rather than `any`. Narrow it yourself.
   */
  parameters: async (
    input: GetPaymentParametersInput,
    options?: RequestOptions,
  ): Promise<unknown> => {
    const { getPaymentParameters } = await execute(
      GetPaymentParametersDocument,
      { input },
      options,
    );
    return getPaymentParameters.parameters;
  },
});

export type PaymentsResource = ReturnType<typeof createPaymentsResource>;
