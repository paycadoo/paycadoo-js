import {
  CancelOrderDocument,
  FindOrderByIdOrMerchantIdDocument,
  FindOrderByMerchantIdDocument,
  ListOrdersDocument,
  RefundOrderDocument,
  ResendOrderWebhookDocument,
  type ListOrdersQueryVariables,
  type OrderDetailFragment,
  type OrderFieldsFragment,
  type RefundFieldsFragment,
  type RefundOrderInput,
} from "../generated/graphql.js";
import { PaycadooConfigError, isPaycadooErrorCode } from "../errors.js";
import { paginate } from "../pagination.js";
import type { CreateOrderInput, Order } from "../restTypes.js";
import { nullIfMissing, type RestExecutor } from "../transport/rest.js";
import type { GraphqlExecutor, RequestOptions } from "../types.js";
import {
  NEVER_RETRY,
  SAFE_TO_RETRY,
  isUuid,
  withRetryStance,
  type ListAllOptions,
  type ListOptions,
} from "./shared.js";

export interface CreateOrderResult {
  orderId: string;
  paywallUrl: string;
}

export interface IdempotentOrderResult {
  orderId: string;
  /** `null` when the recovered order is closed and takes no more payments. */
  paywallUrl: string | null;
  /** `true` when the order already existed and this call recovered it. */
  reused: boolean;
  /** The recovered order. Absent when the order was created by this call. */
  order?: Order;
}

export interface ListOrdersOptions extends ListOptions {
  where?: ListOrdersQueryVariables["where"];
  orderBy?: ListOrdersQueryVariables["orderBy"];
}

export interface ListAllOrdersOptions extends ListAllOptions {
  where?: ListOrdersQueryVariables["where"];
  orderBy?: ListOrdersQueryVariables["orderBy"];
}

export interface ListInvoiceOrdersOptions extends RequestOptions {
  /**
   * Keep only orders that money has reached or is on its way to: a paid order,
   * or one with a paid or pending payment.
   */
  onlyWithPayments?: boolean;
}

export const createOrdersResource = (execute: GraphqlExecutor, rest: RestExecutor) => {
  const get = (id: string, options?: RequestOptions): Promise<Order | null> =>
    nullIfMissing(
      rest<Order>({ method: "GET", path: "/v2/orders/{id}", params: { id } }, options),
    );

  const listForInvoice = async (
    invoiceId: string,
    options: ListInvoiceOrdersOptions = {},
  ): Promise<Order[]> => {
    const { onlyWithPayments, ...request } = options;
    if (!invoiceId) {
      throw new PaycadooConfigError("orders.listForInvoice needs an invoice id");
    }
    const { data } = await rest<{ data: Order[] }>(
      {
        method: "GET",
        path: "/v2/orders",
        query: { invoiceId, onlyWithPayments: onlyWithPayments || undefined },
      },
      request,
    );
    return data;
  };

  const list = async (
    options: ListOrdersOptions = {},
  ): Promise<OrderFieldsFragment[]> => {
    const { where, orderBy, limit, offset, ...request } = options;
    const { order } = await execute(
      ListOrdersDocument,
      { where, orderBy, limit, offset },
      request,
    );
    return order;
  };

  const findByMerchantId = async (
    merchantId: string,
    options?: RequestOptions,
  ): Promise<OrderDetailFragment | null> => {
    const { order } = await execute(
      FindOrderByMerchantIdDocument,
      { merchantId },
      options,
    );
    return order[0] ?? null;
  };

  const paywallUrl = async (
    orderId: string,
    options?: RequestOptions,
  ): Promise<string> => {
    const { url } = await rest<{ url: string }>(
      {
        method: "GET",
        path: "/v2/orders/{id}/paywall-url",
        params: { id: orderId },
      },
      options,
    );
    return url;
  };

  const create = (
    input: CreateOrderInput,
    options?: RequestOptions,
  ): Promise<CreateOrderResult> =>
    rest<CreateOrderResult>(
      { method: "POST", path: "/v2/orders", body: input },
      withRetryStance(NEVER_RETRY, options),
    );

  return {
    get,
    list,

    /** Walks every page of the list, one request per page. */
    listAll: (options: ListAllOrdersOptions = {}) => {
      const { pageSize, max, ...rest } = options;
      return paginate<OrderFieldsFragment>(
        ({ limit, offset }) => list({ ...rest, limit, offset }),
        { pageSize, max },
      );
    },

    findByMerchantId,

    /**
     * One order looked up under either identifier. Merchants that started out
     * keying orders by their own record id and later moved to `merchantId` have
     * both conventions in their data, and this answers for both in one query.
     */
    findByIdOrMerchantId: async (
      identifier: string,
      options?: RequestOptions,
    ): Promise<OrderDetailFragment | null> => {
      const { order } = await execute(
        FindOrderByIdOrMerchantIdDocument,
        {
          ids: isUuid(identifier) ? [identifier] : [],
          merchantId: identifier,
        },
        options,
      );
      return order[0] ?? null;
    },

    /**
     * Every order of one invoice, newest first — an invoice whose order was
     * refunded or expired has more than one. Matches the order's own id, a
     * `merchantId` equal to the invoice, and `<invoice>/<closed order>`.
     *
     * Returns all of them rather than "the current one": which order still
     * counts is your policy, and a refund must not overlook any payment.
     */
    listForInvoice,

    /**
     * Sets titles on orders that have none, and returns how many changed. An
     * order that already has a title is left alone. Never retried on its own.
     */
    fillEmptyTitles: async (
      orders: ReadonlyArray<{ id: string; title: string }>,
      options?: RequestOptions,
    ): Promise<number> => {
      if (orders.length === 0) return 0;

      const { updated } = await rest<{ updated: number }>(
        { method: "POST", path: "/v2/orders/fill-titles", body: { orders } },
        withRetryStance(NEVER_RETRY, options),
      );
      return updated;
    },

    /**
     * Creates an order. Never retried: a timeout here can mean the order was
     * created and the response was lost, and a second attempt would be a second
     * order. Reach for `createIdempotent` instead of retrying by hand.
     *
     * Pass your own `id` to have the webhook's `order.id` be your key. An `id`
     * or `merchantId` already taken fails with `ORDER_ALREADY_EXISTS`.
     */
    create,

    /**
     * Creates an order, or recovers the one that already exists under this
     * `merchantId`.
     *
     * Recovery runs after **any** failure, not just `ORDER_ALREADY_EXISTS`: a
     * timeout that lands after the server has written the order gives a
     * transport error, never a domain code. If no such order exists the original
     * error is rethrown untouched.
     */
    createIdempotent: async (
      input: CreateOrderInput & { merchantId: string },
      options?: RequestOptions,
    ): Promise<IdempotentOrderResult> => {
      try {
        const created = await create(input, options);
        return { ...created, reused: false };
      } catch (error) {
        let existing: Order | undefined;
        try {
          // The list also matches this id and later orders of the same invoice.
          existing = (await listForInvoice(input.merchantId, options)).find(
            ({ merchantId }) => merchantId === input.merchantId,
          );
        } catch {
          throw error;
        }

        if (!existing) throw error;

        return {
          orderId: existing.id,
          paywallUrl: await paywallUrl(existing.id, options).catch((reason: unknown) => {
            if (isPaycadooErrorCode(reason, "ORDER_INVALID_STATUS")) return null;
            throw reason;
          }),
          order: existing,
          reused: true,
        };
      }
    },

    paywallUrl,

    /** Cancelling an already cancelled order is a no-op, so this may be retried. */
    cancel: async (id: string, options?: RequestOptions): Promise<void> => {
      await execute(
        CancelOrderDocument,
        { id },
        withRetryStance(SAFE_TO_RETRY, options),
      );
    },

    /** Never retried: each call moves money back to the customer. */
    refund: async (
      input: RefundOrderInput,
      options?: RequestOptions,
    ): Promise<Array<{ refundId: string; refund?: RefundFieldsFragment | null }>> => {
      const { refundOrder } = await execute(
        RefundOrderDocument,
        { input },
        withRetryStance(NEVER_RETRY, options),
      );
      return refundOrder;
    },

    /** Re-delivers the order webhook. Safe to repeat — the receiver must be idempotent anyway. */
    resendWebhook: async (
      orderId: string,
      options?: RequestOptions,
    ): Promise<string> => {
      const { resendOrderWebhook } = await execute(
        ResendOrderWebhookDocument,
        { orderId },
        withRetryStance(SAFE_TO_RETRY, options),
      );
      return resendOrderWebhook.orderId;
    },
  };
};

export type OrdersResource = ReturnType<typeof createOrdersResource>;
