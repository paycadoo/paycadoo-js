import { PaycadooConfigError } from "../errors.js";
import type {
  CalculateSubscriptionPriceInput,
  CreateSubscriptionInput,
  InsertSubscriptionItemInput,
  Subscription,
  SubscriptionItem,
  SubscriptionPrice,
} from "../restTypes.js";
import { nullIfMissing, type RestExecutor } from "../transport/rest.js";
import type { RequestOptions } from "../types.js";
import { NEVER_RETRY, SAFE_TO_RETRY, withRetryStance } from "./shared.js";

/** Named filters over subscription items. Every one given must match. */
export interface SubscriptionItemFilter {
  /** Your own key on the item. */
  externalId?: string;
  subscriptionId?: string;
  /** Keep only items of these products, by your own product key. None if empty. */
  externalProductIds?: string[];
  /** Drop items of these products, by your own product key. */
  excludeExternalProductIds?: string[];
}

export interface ListSubscriptionItemsOptions
  extends RequestOptions,
    SubscriptionItemFilter {}

export interface FindScheduledSubscriptionItemOptions
  extends ListSubscriptionItemsOptions {
  /** Which one to return when several are scheduled. Default: `"earliest"`. */
  pick?: "earliest" | "latest";
}

/**
 * Which items to end. An `externalId` or a `subscriptionId` is required, so a
 * filter that came out empty cannot end every subscription in the project.
 */
export type EndSubscriptionItemsFilter = Omit<
  SubscriptionItemFilter,
  "excludeExternalProductIds"
> &
  ({ externalId: string } | { subscriptionId: string }) & {
    /** Leave items that already have a future end date as they are. */
    onlyWithoutEndDate?: boolean;
  };

const createItemsResource = (rest: RestExecutor) => {
  const query = async (
    options: ListSubscriptionItemsOptions,
    state?: "active" | "scheduled",
  ): Promise<SubscriptionItem[]> => {
    const {
      externalId,
      subscriptionId,
      externalProductIds,
      excludeExternalProductIds,
      ...request
    } = options;
    // No parameter means no filter, so an empty list would return everything.
    if (externalProductIds?.length === 0) return [];

    const { data } = await rest<{ data: SubscriptionItem[] }>(
      {
        method: "GET",
        path: "/v2/subscription-items",
        query: {
          externalId,
          subscriptionId,
          externalProductId: externalProductIds,
          excludeExternalProductId: excludeExternalProductIds,
          state,
        },
      },
      request,
    );
    return data;
  };

  return {
    /**
     * Every matching item that has not ended. The list is complete: when there
     * are more than the server can return, it refuses with `RESULT_TOO_LARGE`.
     */
    list: (options: ListSubscriptionItemsOptions = {}): Promise<SubscriptionItem[]> =>
      query(options),

    /**
     * The item running right now — started in the past, not yet ended — together
     * with its future pauses. `null` when there is none.
     *
     * "Now" is the server's, so a client with a skewed clock cannot disagree
     * with it about whether a subscription is running.
     */
    findActive: async (
      options: ListSubscriptionItemsOptions = {},
    ): Promise<SubscriptionItem | null> => {
      // Latest start first.
      const [item] = await query(options, "active");
      return item ?? null;
    },

    /** The item that has not started yet. `null` when there is none. */
    findScheduled: async (
      options: FindScheduledSubscriptionItemOptions = {},
    ): Promise<SubscriptionItem | null> => {
      const { pick, ...find } = options;
      // Earliest start first.
      const items = await query(find, "scheduled");
      return items.at(pick === "latest" ? -1 : 0) ?? null;
    },

    /** Never retried: a repeated insert is a second billable item. */
    insert: (
      { subscriptionId, ...body }: InsertSubscriptionItemInput,
      options?: RequestOptions,
    ): Promise<SubscriptionItem> =>
      rest<SubscriptionItem>(
        {
          method: "POST",
          path: "/v2/subscriptions/{id}/items",
          params: { id: subscriptionId },
          body,
        },
        withRetryStance(NEVER_RETRY, options),
      ),

    /** Sets one item's end date. Never retried on its own. */
    setEndsAt: (
      id: string,
      endsAt: string,
      options?: RequestOptions,
    ): Promise<SubscriptionItem | null> =>
      nullIfMissing(
        rest<SubscriptionItem>(
          {
            method: "PATCH",
            path: "/v2/subscription-items/{id}",
            params: { id },
            body: { endsAt },
          },
          withRetryStance(NEVER_RETRY, options),
        ),
      ),

    /**
     * Ends the matching items that have not ended yet, as of now unless a date
     * is given, and returns how many changed. Items that already ended keep
     * their date. Never retried on its own: a late repeat could end an item
     * added in the meantime.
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

      if (named.externalProductIds?.length === 0) return 0;

      const { ended } = await rest<{ ended: number }>(
        {
          method: "POST",
          path: "/v2/subscription-items/end",
          // Without `endsAt` the server's own "now" applies.
          body: { ...named, onlyWithoutEndDate, endsAt },
        },
        withRetryStance(NEVER_RETRY, options),
      );
      return ended;
    },
  };
};

export const createSubscriptionsResource = (rest: RestExecutor) => ({
  get: (id: string, options?: RequestOptions): Promise<Subscription | null> =>
    nullIfMissing(
      rest<Subscription>(
        { method: "GET", path: "/v2/subscriptions/{id}", params: { id } },
        options,
      ),
    ),

  /**
   * Creates a subscription without items; add them with `items.insert`.
   * Never retried: a repeat is a second subscription for the customer.
   */
  create: (
    input: CreateSubscriptionInput,
    options?: RequestOptions,
  ): Promise<{ id: string }> =>
    rest<{ id: string }>(
      { method: "POST", path: "/v2/subscriptions", body: input },
      withRetryStance(NEVER_RETRY, options),
    ),

  /**
   * What the next billing would cost. Returns the per-item breakdown alongside
   * the sum — the sum alone cannot tell you which item moved.
   */
  calculatePrice: (
    input: CalculateSubscriptionPriceInput,
    options?: RequestOptions,
  ): Promise<SubscriptionPrice> =>
    rest<SubscriptionPrice>(
      { method: "POST", path: "/v2/subscriptions/price", body: input },
      // Only calculates, so repeating it is safe.
      withRetryStance(SAFE_TO_RETRY, options),
    ),

  items: createItemsResource(rest),
});

export type SubscriptionsResource = ReturnType<typeof createSubscriptionsResource>;
