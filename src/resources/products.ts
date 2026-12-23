import type { Product } from "../restTypes.js";
import { nullIfMissing, type RestExecutor } from "../transport/rest.js";
import type { RequestOptions } from "../types.js";

export interface ListProductsOptions extends RequestOptions {
  /** Keep only these external ids. An empty list keeps none. */
  externalIds?: string[];
  /** Drop these external ids. */
  excludeExternalIds?: string[];
  /** Sort by name, ascending. */
  sortBy?: "name";
}

export const createProductsResource = (rest: RestExecutor) => {
  /** Every matching product, soft-deleted ones left out. */
  const list = async (options: ListProductsOptions = {}): Promise<Product[]> => {
    const { externalIds, excludeExternalIds, sortBy, ...request } = options;
    // No parameter means no filter, so an empty list would return everything.
    if (externalIds?.length === 0) return [];

    const { data } = await rest<{ data: Product[] }>(
      {
        method: "GET",
        path: "/v2/products",
        query: {
          externalId: externalIds,
          excludeExternalId: excludeExternalIds,
          sortBy,
        },
      },
      request,
    );
    return data;
  };

  return {
    /** `null` when the product does not exist or was deleted. */
    get: (id: string, options?: RequestOptions): Promise<Product | null> =>
      nullIfMissing(
        rest<Product>(
          { method: "GET", path: "/v2/products/{id}", params: { id } },
          options,
        ),
      ),

    /** `null` rather than a throw when nothing matches — absence is not an error. */
    getByExternalId: async (
      externalId: string,
      options: RequestOptions = {},
    ): Promise<Product | null> => {
      const [product] = await list({ ...options, externalIds: [externalId] });
      return product ?? null;
    },

    list,
  };
};

export type ProductsResource = ReturnType<typeof createProductsResource>;
