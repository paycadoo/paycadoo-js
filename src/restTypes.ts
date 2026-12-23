import type {
  CurrencyEnum,
  OrderStatusEnum,
  PaymentStatusEnum,
  SubscriptionIntervalEnum,
} from "./generated/enums.js";

/**
 * What the REST API sends and accepts. Amounts are integers in the minor unit,
 * dates are RFC 3339 strings.
 */

export interface OrderItem {
  id: string;
  name: string;
  price: number;
  qty: number;
  productId: string | null;
  details: unknown;
}

export interface Payment {
  id: string;
  orderId: string;
  status: PaymentStatusEnum;
  amount: number;
  currency: CurrencyEnum;
  /** The amount in the order's currency, when the two differ. */
  orderCurrencyAmount: number | null;
  /** Sum of accepted refunds, updated as soon as one is accepted. */
  refundedAmount: number;
  isManual: boolean;
  paymentMethodId: string;
  externalId: string | null;
  createdAt: string;
}

export interface Order {
  id: string;
  status: OrderStatusEnum;
  merchantId: string | null;
  title: string | null;
  price: number;
  currency: CurrencyEnum;
  currentPrice: number;
  paidAmount: number;
  refundedAmount: number;
  remainingAmount: number;
  customerId: string | null;
  createdAt: string;
  items: OrderItem[];
  /** Every attempt, rejected ones included. */
  payments: Payment[];
}

export interface CustomerInput {
  /** Your own key for the customer. */
  id: string;
  email: string;
  firstName: string;
  lastName: string;
}

export type CreateOrderInput = {
  /** An id of your own, usually your invoice's. Paycadoo picks one without it. */
  id?: string;
  /** Your key for the order, unique within the project. */
  merchantId?: string;
  title: string;
  price: number;
  currency: CurrencyEnum;
  items?: Array<{ name: string; price: number; qty: number }>;
  /** Defaults to the project's address. */
  webhookUrl?: string;
  /** Defaults to the project's address. */
  returnUrl?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
} & (
  | { customer: CustomerInput; customerId?: never }
  /** A customer Paycadoo already knows. */
  | { customerId: string; customer?: never }
);

export interface CreateManualPaymentInput {
  orderId: string;
  paymentMethodId: string;
  /** Defaults to what is left to pay. */
  amount?: number;
  /** Defaults to the order's currency. */
  currency?: CurrencyEnum;
  externalId?: string;
  ip?: string;
}

export interface RefundPaymentInput {
  paymentId: string;
  amount: number;
  reason?: string;
}

export interface RefundPaymentResult {
  refundId: string;
  status: "PENDING" | "ACCEPTED";
}

export interface Product {
  id: string;
  externalId: string | null;
  name: string;
  price: number;
  currency: CurrencyEnum;
  imageUrl: string | null;
}

export type SubscriptionInterval =
  | { interval: Exclude<SubscriptionIntervalEnum, "CUSTOM">; customInterval?: never }
  /** For example `{ months: 3 }`. */
  | { interval: "CUSTOM"; customInterval: Record<string, number> };

export type CreateSubscriptionInput = {
  customer: CustomerInput;
  title: string;
  firstBillingDate: string;
  paymentMethod: string;
  paymentInAdvance: boolean;
  webhookUrl: string;
  currency?: CurrencyEnum;
} & SubscriptionInterval;

export interface Subscription {
  id: string;
}

export type CalculateSubscriptionPriceInput = {
  startDate: string;
  billingDate: string;
  /** `true` is refused with `PAYMENT_IN_ADVANCE_UNSUPPORTED`. */
  paymentInAdvance: boolean;
  items: Array<{ id: string; price: number }>;
} & SubscriptionInterval;

export interface SubscriptionPrice {
  sum: number;
  items: Array<{ id: string; price: number }>;
}

export interface InsertSubscriptionItemInput {
  subscriptionId: string;
  externalId: string;
  externalProductId: string;
  productId: string;
  name: string;
  imageUrl?: string;
  details?: unknown;
  startsAt: string;
  prices: Array<{ price: number; qty: number }>;
}

export interface SubscriptionItem {
  id: string;
  subscriptionId: string;
  externalId: string | null;
  externalProductId: string | null;
  productId: string | null;
  name: string;
  price: number;
  qty: number;
  details: unknown;
  startsAt: string;
  endsAt: string | null;
  isPaused: boolean;
  product: { id: string; name: string; externalId: string | null } | null;
  /** Future pauses only, earliest first. */
  pauses: Array<{ id: string; startsAt: string; endsAt: string | null }>;
}

export interface GeneratedVoucher {
  id: string;
  code: string;
  startBalance: number;
  currency: CurrencyEnum;
  endsAt: string | null;
}
