export { createPaycadooClient } from "./client.js";
export type { PaycadooClient } from "./client.js";

export {
  DEFAULT_ENDPOINT,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_PAYMENT_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TOTAL_TIMEOUT_MS,
} from "./constants.js";

export {
  PaycadooConfigError,
  PaycadooError,
  PaycadooHttpError,
  PaycadooNetworkError,
  PaycadooTimeoutError,
  isPaycadooError,
  isPaycadooErrorCode,
  isPaycadooHttpError,
  isPaycadooNetworkError,
  isPaycadooTimeoutError,
} from "./errors.js";

export {
  PAYCADOO_ERROR_CODES,
  isKnownPaycadooErrorCode,
} from "./errorCodes.js";
export type {
  KnownPaycadooErrorCode,
  PaycadooErrorCode,
} from "./errorCodes.js";

export type {
  CreateOrderResult,
  IdempotentOrderResult,
  ListInvoiceOrdersOptions,
  OrdersResource,
} from "./resources/orders.js";
export type {
  CreatePaymentOptions,
  CreatePaymentResult,
  PaymentsResource,
} from "./resources/payments.js";
export type {
  ListProductsOptions,
  ProductsResource,
} from "./resources/products.js";
export type {
  EndSubscriptionItemsFilter,
  FindScheduledSubscriptionItemOptions,
  ListSubscriptionItemsOptions,
  SubscriptionItemFilter,
  SubscriptionsResource,
} from "./resources/subscriptions.js";
export type { VouchersResource } from "./resources/vouchers.js";

export type {
  PaycadooClientOptions,
  PaycadooLogger,
  RequestOptions,
  RetryOptions,
} from "./types.js";

export type * from "./restTypes.js";
export type { RestExecutor, RestRequest } from "./transport/rest.js";

export * from "./webhooks/index.js";

export * from "./enums.js";
