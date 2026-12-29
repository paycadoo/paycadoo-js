/**
 * Codes the API puts in `code`. The list is deliberately open: a new server
 * release may add one, and a client that refuses to represent it is worse than
 * a client that passes it through.
 */
export const PAYCADOO_ERROR_CODES = [
  // any request
  "INTERNAL_SERVER_ERROR",
  "INVALID_API_KEY",
  "NOT_FOUND",
  "RESULT_TOO_LARGE",
  "UNAUTHORIZED",
  "VALIDATION_ERROR",
  // orders and customers
  "CUSTOMER_NOT_FOUND",
  "ORDER_ALREADY_EXISTS",
  "ORDER_INVALID_STATUS",
  "ORDER_NOT_FOUND",
  "ORDER_RETURN_URL_MISSING",
  "ORDER_WEBHOOK_URL_MISSING",
  // payments
  "EXCHANGE_RATE_UNKNOWN",
  "PAYMENT_AMOUNT_INVALID",
  "PAYMENT_IN_PROGRESS",
  "PAYMENT_METHOD_CURRENCY_UNSUPPORTED",
  "PAYMENT_METHOD_INVALID",
  "PAYMENT_METHOD_KYC_REQUIRED",
  "PAYMENT_NOT_ALLOWED",
  "PAYMENT_NOT_FOUND",
  "PAYMENT_PROVIDER_ERROR",
  "PAYMENT_TOKEN_INVALID",
  "TOO_MANY_PAYMENTS",
  // a payment refused by its provider
  "AMOUNT_LIMIT_EXCEEDED",
  "BLIK_INVALID_CODE",
  "CARD_THREE_DS_FAILED",
  "DCB_DISABLED_PREMIUM_SERVICES",
  "DCB_INVALID_PHONE_NUMBER",
  "DCB_INVALID_PIN",
  "DCB_UNSUPPORTED_OPERATOR",
  "INVALID_AMOUNT",
  "UNKNOWN",
  // refunds
  "CANNOT_BE_REFUNDED",
  "PAYMENT_NOT_REFUNDABLE",
  "REFUND_AMOUNT_EXCEEDED",
  "REFUND_IN_PROGRESS",
  "REFUND_PROVIDER_ERROR",
  // products and subscriptions
  "PAYMENT_IN_ADVANCE_UNSUPPORTED",
  "PRODUCT_NOT_FOUND",
  "SUBSCRIPTION_ITEM_NOT_FOUND",
  "SUBSCRIPTION_NOT_FOUND",
  // vouchers
  "VOUCHER_BLOCKED",
  "VOUCHER_CANCELLED",
  "VOUCHER_CURRENCY_MISMATCH",
  "VOUCHER_EXPIRED",
  "VOUCHER_GROUP_NOT_FOUND",
  "VOUCHER_INSUFFICIENT_FUNDS",
  "VOUCHER_INVALID",
  "VOUCHER_PROVIDER_UNAVAILABLE",
] as const;

export type KnownPaycadooErrorCode = (typeof PAYCADOO_ERROR_CODES)[number];

/**
 * Known codes keep autocomplete useful; the `string & {}` arm keeps an unknown
 * code from the server representable instead of silently mistyped.
 */
export type PaycadooErrorCode = KnownPaycadooErrorCode | (string & {});

const KNOWN = new Set<string>(PAYCADOO_ERROR_CODES);

export const isKnownPaycadooErrorCode = (
  code: string,
): code is KnownPaycadooErrorCode => KNOWN.has(code);
