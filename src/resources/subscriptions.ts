import {
  CalculateSubscriptionPriceDocument,
  CreateSubscriptionDocument,
  DeleteSubscriptionItemPauseDocument,
  EditSubscriptionItemDocument,
  EndOpenSubscriptionItemsDocument,
  EndSubscriptionItemsDocument,
  FindActiveSubscriptionItemDocument,
  FindScheduledSubscriptionItemDocument,
  GetSubscriptionDocument,
  GetSubscriptionItemDocument,
  GetSubscriptionUrlDocument,
  InsertSubscriptionItemDocument,
  InsertSubscriptionItemPauseDocument,
  ListSubscriptionItemPausesDocument,
  ListSubscriptionItemsDocument,
  ListSubscriptionsDocument,
  SetSubscriptionItemEndsAtDocument,
  UpdateSubscriptionItemPricesByProductDocument,
  type CalculateSubscriptionPriceInput,
  type CalculateSubscriptionPriceQuery,
  type FindActiveSubscriptionItemQuery,
  type GetSubscriptionItemQuery,
  type GetSubscriptionQuery,
  type ListSubscriptionItemPausesQueryVariables,
  type ListSubscriptionItemsQueryVariables,
  type ListSubscriptionsQueryVariables,
  type SubscriptionFieldsFragment,
  type SubscriptionInsertInput,
  type SubscriptionItemFieldsFragment,
  type SubscriptionItemInsertInput,
  type SubscriptionItemPauseFieldsFragment,
  type SubscriptionItemPauseInsertInput,
  type UpdateSubscriptionItemSubscriptionitemsetinput,
} from "../generated/graphql.js";
import { PaycadooConfigError } from "../errors.js";
import { paginate } from "../pagination.js";
import type { GraphqlExecutor, RequestOptions } from "../types.js";
import {
  NEVER_RETRY,
  SAFE_TO_RETRY,
  withRetryStance,
  type ListAllOptions,
  type ListOptions,
} from "./shared.js";

type SubscriptionItemBoolExp = ListSubscriptionItemsQueryVariables["where"];

export type SubscriptionItemWithPauses = NonNullable<
  FindActiveSubscriptionItemQuery["subscriptionItem"][number]
>;
export type SubscriptionItemDetail = NonNullable<
  GetSubscriptionItemQuery["subscriptionItemByPk"]
>;
export type SubscriptionDetail = NonNullable<GetSubscriptionQuery["SubscriptionByPk"]>;
export type SubscriptionPrice = CalculateSubscriptionPriceQuery["calculateSubscriptionPrice"];

export interface ListSubscriptionsOptions extends ListOptions {
  where?: ListSubscriptionsQueryVariables["where"];
  orderBy?: ListSubscriptionsQueryVariables["orderBy"];
}

/** Named filters over subscription items. Every one given must match. */
export interface SubscriptionItemFilter {
  /** Your own key on the item. */
  externalId?: string;
  subscriptionId?: string;
  /** Keep only items of these products, by your own product key. */
  externalProductIds?: string[];
  /** Drop items of these products, by your own product key. */
  excludeExternalProductIds?: string[];
}

export interface ListSubscriptionItemsOptions
  extends ListOptions,
    SubscriptionItemFilter {
  /** Extra Hasura filter, applied last. Prefer the named filters. */
  where?: SubscriptionItemBoolExp;
  orderBy?: ListSubscriptionItemsQueryVariables["orderBy"];
}

export interface ListAllSubscriptionItemsOptions
  extends ListAllOptions,
    SubscriptionItemFilter {
  /** Extra Hasura filter, applied last. Prefer the named filters. */
  where?: SubscriptionItemBoolExp;
  orderBy?: ListSubscriptionItemsQueryVariables["orderBy"];
}

/** Which item to find. */
export interface FindSubscriptionItemOptions
  extends RequestOptions,
    SubscriptionItemFilter {
  /** Extra Hasura filter, applied last. Prefer the named filters. */
  where?: SubscriptionItemBoolExp;
}

export interface FindScheduledSubscriptionItemOptions
  extends FindSubscriptionItemOptions {
  /** Which one to return when several are scheduled. Default: `"earliest"`. */
  pick?: "earliest" | "latest";
}

/**
 * Which items to end. An `externalId` or a `subscriptionId` is required, so a
 * filter that came out empty cannot end every subscription in the project.
 */
export type EndSubscriptionItemsFilter = SubscriptionItemFilter &
  ({ externalId: string } | { subscriptionId: string }) & {
    /** Leave items that already have a future end date as they are. */
    onlyWithoutEndDate?: boolean;
  };

export interface ListPausesOptions extends ListOptions {
  where?: ListSubscriptionItemPausesQueryVariables["where"];
  orderBy?: ListSubscriptionItemPausesQueryVariables["orderBy"];
}

const toFilters = (
  options: SubscriptionItemFilter & { where?: SubscriptionItemBoolExp },
) => {
  const filters: NonNullable<SubscriptionItemBoolExp>[] = [];
  if (options.externalId !== undefined) {
    filters.push({ externalId: { _eq: options.externalId } });
  }
  if (options.subscriptionId !== undefined) {
    filters.push({ subscriptionId: { _eq: options.subscriptionId } });
  }
  if (options.externalProductIds !== undefined) {
    filters.push({ externalProductId: { _in: options.externalProductIds } });
  }
  if (options.excludeExternalProductIds !== undefined) {
    filters.push({ externalProductId: { _nin: options.excludeExternalProductIds } });
  }
  if (options.where) filters.push(options.where);
  return filters;
};

/** Separates the filters from whatever else the options carry. */
const splitFilters = <
  T extends SubscriptionItemFilter & { where?: SubscriptionItemBoolExp },
>(
  options: T,
) => {
  const {
    externalId,
    subscriptionId,
    externalProductIds,
    excludeExternalProductIds,
    where,
    ...rest
  } = options;
  return {
    filters: toFilters({
      externalId,
      subscriptionId,
      externalProductIds,
      excludeExternalProductIds,
      where,
    }),
    rest,
  };
};

const createPausesResource = (execute: GraphqlExecutor) => ({
  list: async (
    options: ListPausesOptions = {},
  ): Promise<SubscriptionItemPauseFieldsFragment[]> => {
    const { where, orderBy, limit, offset, ...request } = options;
    const { subscriptionItemPause } = await execute(
      ListSubscriptionItemPausesDocument,
      { where, orderBy, limit, offset },
      request,
    );
    return subscriptionItemPause;
  },

  /** Never retried: a repeated insert is a second pause on the same window. */
  insert: async (
    object: SubscriptionItemPauseInsertInput,
    options?: RequestOptions,
  ): Promise<SubscriptionItemPauseFieldsFragment | null> => {
    const { insertSubscriptionItemPauseOne } = await execute(
      InsertSubscriptionItemPauseDocument,
      { object },
      withRetryStance(NEVER_RETRY, options),
    );
    return insertSubscriptionItemPauseOne ?? null;
  },

  /** Deleting an already deleted pause is a no-op, so this may be retried. */
  delete: async (
    id: string,
    options?: RequestOptions,
  ): Promise<SubscriptionItemPauseFieldsFragment | null> => {
    const { deleteSubscriptionItemPauseByPk } = await execute(
      DeleteSubscriptionItemPauseDocument,
      { id },
      withRetryStance(SAFE_TO_RETRY, options),
    );
    return deleteSubscriptionItemPauseByPk ?? null;
  },
});

const createItemsResource = (execute: GraphqlExecutor) => {
  const list = async (
    options: ListSubscriptionItemsOptions = {},
  ): Promise<SubscriptionItemFieldsFragment[]> => {
    const { filters, rest } = splitFilters(options);
    const { orderBy, limit, offset, ...request } = rest;
    const { subscriptionItem } = await execute(
      ListSubscriptionItemsDocument,
      { where: { _and: filters }, orderBy, limit, offset },
      request,
    );
    return subscriptionItem;
  };

  return {
    get: async (
      id: string,
      options?: RequestOptions,
    ): Promise<SubscriptionItemDetail | null> => {
      const { subscriptionItemByPk } = await execute(
        GetSubscriptionItemDocument,
        { id },
        options,
      );
      return subscriptionItemByPk ?? null;
    },

    list,

    listAll: (options: ListAllSubscriptionItemsOptions = {}) => {
      const { pageSize, max, ...rest } = options;
      return paginate<SubscriptionItemFieldsFragment>(
        ({ limit, offset }) => list({ ...rest, limit, offset }),
        { pageSize, max },
      );
    },

    /**
     * The item running right now — started in the past, not yet ended — together
     * with its future pauses. `null` when there is none.
     *
     * "Now" is Postgres's, not the caller's: the document compares against the
     * literal `"now()"`, so a client with a skewed clock cannot disagree with
     * the server about whether a subscription is running.
     */
    findActive: async (
      options: FindSubscriptionItemOptions = {},
    ): Promise<SubscriptionItemWithPauses | null> => {
      const { filters, rest: request } = splitFilters(options);
      const { subscriptionItem } = await execute(
        FindActiveSubscriptionItemDocument,
        { and: filters },
        request,
      );
      return subscriptionItem[0] ?? null;
    },

    /** The item that has not started yet. `null` when there is none. */
    findScheduled: async (
      options: FindScheduledSubscriptionItemOptions = {},
    ): Promise<SubscriptionItemWithPauses | null> => {
      const { pick, ...find } = options;
      const { filters, rest: request } = splitFilters(find);
      const { subscriptionItem } = await execute(
        FindScheduledSubscriptionItemDocument,
        { and: filters, startsAtOrder: pick === "latest" ? "DESC" : "ASC" },
        request,
      );
      return subscriptionItem[0] ?? null;
    },

    /** Never retried: a repeated insert is a second billable item. */
    insert: async (
      object: SubscriptionItemInsertInput,
      options?: RequestOptions,
    ): Promise<SubscriptionItemDetail | null> => {
      const { insertSubscriptionItemOne } = await execute(
        InsertSubscriptionItemDocument,
        { object },
        withRetryStance(NEVER_RETRY, options),
      );
      return insertSubscriptionItemOne ?? null;
    },

    /**
     * Sets one item's end date. Writing the same value twice lands in the same
     * state, so this may be retried.
     */
    setEndsAt: async (
      id: string,
      endsAt: string | null,
      options?: RequestOptions,
    ): Promise<SubscriptionItemDetail | null> => {
      const { updateSubscriptionItemByPk } = await execute(
        SetSubscriptionItemEndsAtDocument,
        { id, endsAt },
        withRetryStance(SAFE_TO_RETRY, options),
      );
      return updateSubscriptionItemByPk ?? null;
    },

    /**
     * Ends the matching items that have not ended yet, as of now unless a date
     * is given, and returns how many changed. Items that already ended keep
     * their date. Retryable for the same reason as `setEndsAt`.
     */
    end: async (
      filter: EndSubscriptionItemsFilter,
      endsAt?: string,
      options?: RequestOptions,
    ): Promise<number> => {
      const { onlyWithoutEndDate, ...named } = filter;
      // A key that is there but `undefined` would drop out of the filter, and
      // "this device's items" would become "every item of the subscription".
      const lost = Object.entries(named).find(([, value]) => value === undefined);
      if (lost || (!named.externalId && !named.subscriptionId)) {
        throw new PaycadooConfigError(
          lost
            ? `subscriptions.items.end got no value for ${lost[0]}`
            : "subscriptions.items.end needs an externalId or a subscriptionId",
        );
      }

      const and = toFilters(named);
      if (onlyWithoutEndDate) and.push({ endsAt: { _isNull: true } });
      const { updateSubscriptionItem } = await execute(
        EndOpenSubscriptionItemsDocument,
        // Left out rather than `undefined`, so the server's `"now()"` applies.
        endsAt === undefined ? { and } : { and, endsAt },
        withRetryStance(SAFE_TO_RETRY, options),
      );
      return updateSubscriptionItem?.affectedRows ?? 0;
    },

    /**
     * Ends every item matching the filter, defaulting to "as of now".
     *
     * This is an `UPDATE` of `endsAt`, not a `DELETE` — the rows stay, and past
     * billing keeps its history. Retryable for the same reason as `setEndsAt`.
     *
     * @deprecated Takes a raw Hasura filter, which goes away with Hasura. Use `end`.
     */
    endMany: async (
      where: NonNullable<SubscriptionItemBoolExp>,
      endsAt?: string,
      options?: RequestOptions,
    ): Promise<number> => {
      const { updateSubscriptionItem } = await execute(
        EndSubscriptionItemsDocument,
        // `endsAt` left out entirely so the document's own `"now()"` default
        // applies: the server decides when "now" is.
        endsAt === undefined ? { where } : { where, endsAt },
        withRetryStance(SAFE_TO_RETRY, options),
      );
      return updateSubscriptionItem?.affectedRows ?? 0;
    },

    /** Never retried: it rewrites the item's price, and a partial repeat is worse than a failure. */
    edit: async (
      id: string,
      input: UpdateSubscriptionItemSubscriptionitemsetinput,
      options?: RequestOptions,
    ): Promise<string | null> => {
      const { editSubscriptionItem } = await execute(
        EditSubscriptionItemDocument,
        { id, input },
        withRetryStance(NEVER_RETRY, options),
      );
      return editSubscriptionItem?.id ?? null;
    },

    /** Repricing every item of one product from a date. Never retried. */
    updatePricesByProduct: async (
      input: { productId: string; price: number; startsAt: string },
      options?: RequestOptions,
    ): Promise<string[]> => {
      const { updateSubscriptionItemPricesByProductId } = await execute(
        UpdateSubscriptionItemPricesByProductDocument,
        input,
        withRetryStance(NEVER_RETRY, options),
      );
      return updateSubscriptionItemPricesByProductId.ids;
    },

    pauses: createPausesResource(execute),
  };
};

export const createSubscriptionsResource = (execute: GraphqlExecutor) => ({
  get: async (
    id: string,
    options?: RequestOptions,
  ): Promise<SubscriptionDetail | null> => {
    const { SubscriptionByPk } = await execute(GetSubscriptionDocument, { id }, options);
    return SubscriptionByPk ?? null;
  },

  list: async (
    options: ListSubscriptionsOptions = {},
  ): Promise<SubscriptionFieldsFragment[]> => {
    const { where, orderBy, limit, offset, ...request } = options;
    const { Subscription } = await execute(
      ListSubscriptionsDocument,
      { where, orderBy, limit, offset },
      request,
    );
    return Subscription;
  },

  /** Never retried: a repeated insert is a second subscription for the customer. */
  create: async (
    object: SubscriptionInsertInput,
    options?: RequestOptions,
  ): Promise<SubscriptionFieldsFragment | null> => {
    const { insertSubscriptionOne } = await execute(
      CreateSubscriptionDocument,
      { object },
      withRetryStance(NEVER_RETRY, options),
    );
    return insertSubscriptionOne ?? null;
  },

  /** Hosted page where the customer sets up the payment method. */
  url: async (
    subscriptionId: string,
    returnUrl?: string,
    options?: RequestOptions,
  ): Promise<string> => {
    const result = await execute(
      GetSubscriptionUrlDocument,
      { subscriptionId, returnUrl },
      options,
    );
    return result.generateSubscriptionUrl.url;
  },

  /**
   * What the next billing would cost. Returns the per-item breakdown alongside
   * the sum — the sum alone cannot tell you which item moved.
   */
  calculatePrice: async (
    input: CalculateSubscriptionPriceInput,
    options?: RequestOptions,
  ): Promise<SubscriptionPrice> => {
    const { calculateSubscriptionPrice } = await execute(
      CalculateSubscriptionPriceDocument,
      { input },
      options,
    );
    return calculateSubscriptionPrice;
  },

  items: createItemsResource(execute),
});

export type SubscriptionsResource = ReturnType<typeof createSubscriptionsResource>;
