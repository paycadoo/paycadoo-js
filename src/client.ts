import { createOrdersResource, type OrdersResource } from "./resources/orders.js";
import { createPaymentsResource, type PaymentsResource } from "./resources/payments.js";
import { createProductsResource, type ProductsResource } from "./resources/products.js";
import {
  createSubscriptionsResource,
  type SubscriptionsResource,
} from "./resources/subscriptions.js";
import { createVouchersResource, type VouchersResource } from "./resources/vouchers.js";
import { createRestExecutor, type RestExecutor } from "./transport/rest.js";
import type { PaycadooClientOptions, RequestOptions } from "./types.js";

export interface PaycadooClient {
  readonly orders: OrdersResource;
  readonly payments: PaymentsResource;
  readonly subscriptions: SubscriptionsResource;
  readonly products: ProductsResource;
  readonly vouchers: VouchersResource;

  /**
   * One round-trip that changes nothing. Resolves when the endpoint answers
   * and accepts the API key; throws the same typed errors as any other call.
   */
  ping(options?: RequestOptions): Promise<true>;

  /** Calls a REST path this package does not wrap, with the same deadlines and errors. */
  readonly rest: RestExecutor;
}

export const createPaycadooClient = (
  options: PaycadooClientOptions,
): PaycadooClient => {
  const rest = createRestExecutor(options);

  return {
    orders: createOrdersResource(rest),
    payments: createPaymentsResource(rest),
    subscriptions: createSubscriptionsResource(rest),
    products: createProductsResource(rest),
    vouchers: createVouchersResource(rest),
    ping: async (options?: RequestOptions) => {
      await rest({ method: "GET", path: "/v1/me" }, options);
      return true as const;
    },
    rest,
  };
};
