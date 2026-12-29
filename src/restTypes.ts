import type {
  CurrencyEnum,
  OrderStatusEnum,
  PaymentStatusEnum,
  SubscriptionIntervalEnum,
} from "./generated/enums.js";

/** Any ISO code: the API may support a currency this release does not know yet. */
export type Currency = CurrencyEnum | (string & {});

/**
 * What the REST API sends and accepts. Amounts are integers in the minor unit,
 * dates are RFC 3339 strings, and the ones you send need a time zone.
 */

export interface OrderItem {
  id: string;
  name: string | null;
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
  currency: Currency;
  /** The amount in the order's currency. */
  orderCurrencyAmount: number;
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
  currency: Currency;
  currentPrice: number;
  paidAmount: number;
  refundedAmount: number;
  remainingAmount: number;
  customerId: string;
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
  currency: Currency;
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

/** Data of the chosen payment method. Fields of other methods are ignored. */
export interface PaymentMethodData {
  /** Six digits from the buyer's banking app. `blik` needs this or `paymentTokenId`. */
  blikCode?: string;
  /** Remember BLIK for this buyer, with `blikCode`. */
  blikSave?: boolean;
  googlePayToken?: string;
  applePayToken?: string;
  /** From the card iframe. Card numbers are not accepted. */
  cardOneTimeToken?: string;
  /** Save the card for this buyer under this name. */
  cardSaveName?: string;
  /** A card or BLIK the buyer of the order saved before. */
  paymentTokenId?: string;
  voucherCode?: string;
  dcbPhoneNumber?: string;
  mbwayPhoneNumber?: string;
}

export interface CreatePaymentInput {
  orderId: string;
  paymentMethodId: string;
  /** IP address of the buyer, not of your server. */
  ip: string;
  /** `User-Agent` header of the buyer's browser. */
  userAgentHeader: string;
  /** `Accept` header of the buyer's browser. */
  acceptHeader: string;
  /** In the order's currency. Defaults to what is left to pay. */
  amount?: number;
  /** Currency of the payment. Defaults to the order's currency. */
  currency?: Currency;
  /** Device fingerprint identifier of the buyer. */
  fingerprint?: string;
  /** Page the buyer started the payment on. */
  referrer?: string;
  paymentMethodData?: PaymentMethodData;
}

export interface CreateManualPaymentInput {
  orderId: string;
  paymentMethodId: string;
  /** In the order's currency. Defaults to what is left to pay. */
  amount?: number;
  /** What the customer paid in. Defaults to the order's currency. */
  currency?: Currency;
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
  externalId: string;
  name: string;
  price: number;
  currency: Currency;
  imageUrl: string | null;
}

/** For example `{ months: 3 }`. */
export interface CustomInterval {
  days?: number;
  weeks?: number;
  months?: number;
  years?: number;
}

export type SubscriptionInterval =
  | { interval: Exclude<SubscriptionIntervalEnum, "CUSTOM">; customInterval?: never }
  | { interval: "CUSTOM"; customInterval: CustomInterval };

export type CreateSubscriptionInput = {
  customer: CustomerInput;
  title: string;
  firstBillingDate: string;
  paymentMethod: string;
  paymentInAdvance: boolean;
  webhookUrl: string;
  currency?: Currency;
} & SubscriptionInterval;

export interface Subscription {
  id: string;
  title: string | null;
  status: "ACTIVE" | "PAST_DUE" | "SUSPENDED" | "CANCELLED" | "ENDED";
  customerId: string;
  interval: SubscriptionIntervalEnum;
  customInterval: CustomInterval | null;
  currency: Currency;
  paymentMethod: string;
  paymentInAdvance: boolean;
  webhookUrl: string;
  firstBillingDate: string;
  currentBillingDate: string | null;
  lastBillingDate: string | null;
  createdAt: string;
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
  details: Record<string, unknown>;
  startsAt: string;
  /** Exactly one price. */
  prices: [{ price: number; qty: number }];
}

export interface SubscriptionItem {
  id: string;
  subscriptionId: string;
  externalId: string | null;
  externalProductId: string | null;
  productId: string | null;
  name: string | null;
  price: number | null;
  qty: number | null;
  details: unknown;
  startsAt: string;
  endsAt: string | null;
  isPaused: boolean;
  product: { id: string; name: string; externalId: string } | null;
  /** Future pauses only, earliest first. */
  pauses: Array<{ id: string; startsAt: string; endsAt: string }>;
}

export interface GeneratedVoucher {
  id: string;
  code: string;
  startBalance: number;
  currency: Currency;
  endsAt: string | null;
}
