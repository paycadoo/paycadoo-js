import type { RestExecutor, RestRequest } from "../transport/rest.js";
import type { RequestOptions } from "../types.js";

export interface RestCall extends RestRequest {
  options: RequestOptions | undefined;
}

/**
 * Resources take exactly one dependency, the executor, so this is their whole
 * double: it records requests and answers from `handler`.
 */
export const createRestSpy = (
  handler: (call: RestCall) => unknown = () => ({ data: [] }),
) => {
  const calls: RestCall[] = [];
  const rest = (async (request: RestRequest, options?: RequestOptions) => {
    const call = { ...request, options };
    calls.push(call);
    const result = handler(call);
    if (result instanceof Error) throw result;
    return result;
  }) as RestExecutor;

  return {
    rest,
    calls,
    /** Requests made, in order, as `GET /v2/orders/{id}`. */
    routes: () => calls.map(({ method, path }) => `${method} ${path}`),
  };
};
