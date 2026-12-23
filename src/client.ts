import { createOrdersResource, type OrdersResource } from "./resources/orders.js";
import {
  createExchangeResource,
  createPaywallResource,
  type ExchangeResource,
  type PaywallResource,
} from "./resources/paywall.js";
import { createPaymentsResource, type PaymentsResource } from "./resources/payments.js";
import { createProductsResource, type ProductsResource } from "./resources/products.js";
import { createRefundsResource, type RefundsResource } from "./resources/refunds.js";
import {
  createSubscriptionsResource,
  type SubscriptionsResource,
} from "./resources/subscriptions.js";
import { createVouchersResource, type VouchersResource } from "./resources/vouchers.js";
import { createExecutor } from "./transport/execute.js";
import { createSender } from "./transport/http.js";
import { createRestExecutor, type RestExecutor } from "./transport/rest.js";
import type { TypedDocumentString } from "./graphql/TypedDocumentString.js";
import type {
  GraphqlExecutor,
  PaycadooClientOptions,
  RequestOptions,
} from "./types.js";

export interface PaycadooClient {
  readonly orders: OrdersResource;
  readonly payments: PaymentsResource;
  readonly refunds: RefundsResource;
  readonly subscriptions: SubscriptionsResource;
  readonly products: ProductsResource;
  readonly vouchers: VouchersResource;
  readonly paywall: PaywallResource;
  readonly exchange: ExchangeResource;

  /**
   * Executes any GraphQL document against Paycadoo.
   *
   * The operator surface — projects, scripts, chargebacks, reconciliation,
   * antifraud — is reachable only through here, on purpose: it is a console,
   * not a merchant SDK, and wrapping it would imply a stability promise this
   * package does not make.
   */
  raw<TResult, TVariables>(
    document: TypedDocumentString<TResult, TVariables>,
    variables?: TVariables,
    options?: RequestOptions,
  ): Promise<TResult>;
  raw<TResult = unknown, TVariables = Record<string, unknown>>(
    document: string,
    variables?: TVariables,
    options?: RequestOptions,
  ): Promise<TResult>;

  /**
   * One round-trip that changes nothing. Resolves when the endpoint answers
   * and accepts the API key; throws the same typed errors as any other call.
   */
  ping(options?: RequestOptions): Promise<true>;

  /** Calls a REST path this package does not wrap, with the same deadlines and errors. */
  readonly rest: RestExecutor;

  /** The GraphQL executor behind `raw`. Goes away together with the GraphQL API. */
  readonly execute: GraphqlExecutor;
}

export const createPaycadooClient = (
  options: PaycadooClientOptions,
): PaycadooClient => {
  const send = createSender(options);
  const execute = createExecutor(options, send);
  const rest = createRestExecutor(options, send);

  return {
    orders: createOrdersResource(execute, rest),
    payments: createPaymentsResource(execute, rest),
    refunds: createRefundsResource(execute),
    subscriptions: createSubscriptionsResource(execute, rest),
    products: createProductsResource(rest),
    vouchers: createVouchersResource(execute, rest),
    paywall: createPaywallResource(execute),
    exchange: createExchangeResource(execute),
    raw: execute as PaycadooClient["raw"],
    ping: async (options?: RequestOptions) => {
      await rest({ method: "GET", path: "/v1/me" }, options);
      return true as const;
    },
    rest,
    execute,
  };
};
