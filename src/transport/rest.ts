import { DEFAULT_ENDPOINT } from "../constants.js";
import { PaycadooConfigError, PaycadooError, PaycadooHttpError } from "../errors.js";
import type { PaycadooClientOptions, RequestOptions } from "../types.js";
import { createSender, resolveUrl, type HttpSender } from "./http.js";

type QueryValue = string | number | boolean | null | undefined;

export interface RestRequest {
  method: "GET" | "POST" | "PATCH";
  /** Path template, e.g. `/v2/orders/{id}`. It also names the call in logs. */
  path: string;
  /** Values for the `{…}` segments, encoded here. */
  params?: Record<string, string>;
  /** Empty values are left out; an array repeats its parameter. */
  query?: Record<string, QueryValue | readonly QueryValue[]>;
  body?: unknown;
}

/** The REST counterpart of `GraphqlExecutor`: resources depend on this alone. */
export type RestExecutor = <TResult>(
  request: RestRequest,
  options?: RequestOptions,
) => Promise<TResult>;

const fillPath = (path: string, params: Record<string, string>): string =>
  path.replace(/\{(\w+)\}/g, (_segment, name: string) => {
    const value = params[name];
    // An empty id would turn `/orders/{id}` into the list, and `.`/`..` would
    // be resolved away by the URL parser into some other path.
    if (!value || value === "." || value === "..") {
      throw new PaycadooConfigError(`Paycadoo ${path} requires a valid \`${name}\``);
    }
    return encodeURIComponent(value);
  });

export const createRestExecutor = (
  options: PaycadooClientOptions,
  send: HttpSender = createSender(options),
): RestExecutor => {
  const endpoint = options.endpoint ?? DEFAULT_ENDPOINT;

  return async <TResult>(
    { method, path, params = {}, query = {}, body }: RestRequest,
    requestOptions: RequestOptions = {},
  ): Promise<TResult> => {
    const url = resolveUrl(endpoint, fillPath(path, params));
    for (const [name, value] of Object.entries(query)) {
      for (const entry of Array.isArray(value) ? value : [value]) {
        if (entry !== undefined && entry !== null) {
          url.searchParams.append(name, String(entry));
        }
      }
    }

    const { response, context, fail, succeed } = await send(
      {
        method,
        url: url.toString(),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        name: `${method} ${path}`,
        variables: { params, query, body },
        idempotentByDefault: method === "GET",
      },
      requestOptions,
    );

    try {
      const payload = (await response.json()) as TResult;
      succeed();
      return payload;
    } catch (cause) {
      return fail(
        new PaycadooError("Paycadoo returned a body that is not JSON", {
          ...context,
          cause,
        }),
      );
    }
  };
};

/**
 * `null` for a record that does not exist. Only a code naming the record counts
 * (`ORDER_NOT_FOUND`): a bare 404 also comes from a wrong endpoint or a proxy,
 * and reading that as "no such order" is how an order gets created twice.
 */
export const nullIfMissing = async <TResult>(
  request: Promise<TResult>,
): Promise<TResult | null> => {
  try {
    return await request;
  } catch (error) {
    if (
      error instanceof PaycadooHttpError &&
      error.status === 404 &&
      error.code?.endsWith("_NOT_FOUND")
    ) {
      return null;
    }
    throw error;
  }
};
