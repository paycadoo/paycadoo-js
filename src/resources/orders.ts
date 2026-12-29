import { PaycadooConfigError, isPaycadooErrorCode } from "../errors.js";
import type { CreateOrderInput, Order } from "../restTypes.js";
import { nullIfMissing, type RestExecutor } from "../transport/rest.js";
import type { RequestOptions } from "../types.js";
import { NEVER_RETRY, withRetryStance } from "./shared.js";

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

export interface ListInvoiceOrdersOptions extends RequestOptions {
  /**
   * Keep only orders that money has reached or is on its way to: a paid order,
   * or one with a paid or pending payment.
   */
  onlyWithPayments?: boolean;
}

export const createOrdersResource = (rest: RestExecutor) => {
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
  };
};

export type OrdersResource = ReturnType<typeof createOrdersResource>;
