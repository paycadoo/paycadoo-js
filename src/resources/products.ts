import {
  GetProductDocument,
  ListProductsDocument,
  type ListProductsQueryVariables,
  type ProductBoolExp,
  type ProductFieldsFragment,
} from "../generated/graphql.js";
import { paginate } from "../pagination.js";
import type { GraphqlExecutor, RequestOptions } from "../types.js";
import type { ListAllOptions, ListOptions } from "./shared.js";

export interface ProductFilter {
  /** Keep only these external ids. */
  externalIds?: string[];
  /** Drop these external ids. */
  excludeExternalIds?: string[];
  /** Include soft-deleted products. Off by default. */
  includeDeleted?: boolean;
  /** Sort by name, ascending. Ignored when `orderBy` is given. */
  sortBy?: "name";
  /** Extra Hasura filter, applied last. Prefer the named filters. */
  where?: ProductBoolExp;
  orderBy?: ListProductsQueryVariables["orderBy"];
}

export interface ListProductsOptions extends ListOptions, ProductFilter {}
export interface ListAllProductsOptions extends ListAllOptions, ProductFilter {}

const toConditions = (filter: ProductFilter): ProductBoolExp[] => {
  const conditions: ProductBoolExp[] = [];
  if (filter.externalIds) conditions.push({ externalId: { _in: filter.externalIds } });
  if (filter.excludeExternalIds) {
    conditions.push({ externalId: { _nin: filter.excludeExternalIds } });
  }
  if (!filter.includeDeleted) conditions.push({ deletedAt: { _isNull: true } });
  if (filter.where) conditions.push(filter.where);
  return conditions;
};

export const createProductsResource = (execute: GraphqlExecutor) => {
  const list = async (
    options: ListProductsOptions = {},
  ): Promise<ProductFieldsFragment[]> => {
    const {
      externalIds,
      excludeExternalIds,
      includeDeleted,
      sortBy,
      where,
      orderBy,
      limit,
      offset,
      ...request
    } = options;
    const { product } = await execute(
      ListProductsDocument,
      {
        and: toConditions({ externalIds, excludeExternalIds, includeDeleted, where }),
        orderBy: orderBy ?? (sortBy === "name" ? { name: "ASC" } : undefined),
        limit,
        offset,
      },
      request,
    );
    return product;
  };

  return {
    get: async (
      id: string,
      options?: RequestOptions,
    ): Promise<ProductFieldsFragment | null> => {
      const { productByPk } = await execute(GetProductDocument, { id }, options);
      return productByPk ?? null;
    },

    /** `null` rather than a throw when nothing matches — absence is not an error. */
    getByExternalId: async (
      externalId: string,
      options: RequestOptions & { includeDeleted?: boolean } = {},
    ): Promise<ProductFieldsFragment | null> => {
      const [product] = await list({ ...options, externalIds: [externalId], limit: 1 });
      return product ?? null;
    },

    list,

    listAll: (options: ListAllProductsOptions = {}) => {
      const { pageSize, max, ...rest } = options;
      return paginate<ProductFieldsFragment>(
        ({ limit, offset }) => list({ ...rest, limit, offset }),
        { pageSize, max },
      );
    },
  };
};

export type ProductsResource = ReturnType<typeof createProductsResource>;
