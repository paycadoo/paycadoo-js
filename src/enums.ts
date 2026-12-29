/**
 * `as const` objects rather than TypeScript enums: each name is a value and a
 * type, and a plain `"PAID"` type-checks wherever one is expected.
 */
export const CurrencyEnum = {
  DKK: "DKK",
  EUR: "EUR",
  GBP: "GBP",
  NOK: "NOK",
  PLN: "PLN",
  USD: "USD",
} as const;

export type CurrencyEnum = (typeof CurrencyEnum)[keyof typeof CurrencyEnum];

export const OrderStatusEnum = {
  CREATED: "CREATED",
  EXPIRED: "EXPIRED",
  PAID: "PAID",
  PENDING: "PENDING",
  REFUNDED: "REFUNDED",
  REJECTED: "REJECTED",
  SUSPICIOUS: "SUSPICIOUS",
} as const;

export type OrderStatusEnum = (typeof OrderStatusEnum)[keyof typeof OrderStatusEnum];

export const PaymentStatusEnum = {
  PAID: "PAID",
  PENDING: "PENDING",
  REFUNDED: "REFUNDED",
  REJECTED: "REJECTED",
} as const;

export type PaymentStatusEnum = (typeof PaymentStatusEnum)[keyof typeof PaymentStatusEnum];

export const RefundStatusEnum = {
  ACCEPTED: "ACCEPTED",
  PENDING: "PENDING",
  REJECTED: "REJECTED",
} as const;

export type RefundStatusEnum = (typeof RefundStatusEnum)[keyof typeof RefundStatusEnum];

export const SubscriptionIntervalEnum = {
  CUSTOM: "CUSTOM",
  MINUTELY: "MINUTELY",
  MONTHLY: "MONTHLY",
  WEEKLY: "WEEKLY",
} as const;

export type SubscriptionIntervalEnum = (typeof SubscriptionIntervalEnum)[keyof typeof SubscriptionIntervalEnum];
