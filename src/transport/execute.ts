import { DEFAULT_ENDPOINT, DEFAULT_GRAPHQL_PATH } from "../constants.js";
import { PaycadooError, PaycadooGraphQLError } from "../errors.js";
import type {
  GraphqlExecutor,
  GraphqlResponseBody,
  PaycadooClientOptions,
  RequestOptions,
} from "../types.js";
import { createSender, resolveUrl, type HttpSender } from "./http.js";
import { parseOperation } from "./operation.js";

export const createExecutor = (
  options: PaycadooClientOptions,
  send: HttpSender = createSender(options),
): GraphqlExecutor => {
  const url = resolveUrl(
    options.endpoint ?? DEFAULT_ENDPOINT,
    options.graphqlPath ?? DEFAULT_GRAPHQL_PATH,
  ).toString();

  return async <TResult, TVariables>(
    document: { toString(): string } | string,
    variables?: TVariables,
    requestOptions: RequestOptions = {},
  ): Promise<TResult> => {
    const query = String(document);
    const operation = parseOperation(query);

    const { response, context, fail, succeed } = await send(
      {
        method: "POST",
        url,
        body: JSON.stringify({
          query,
          variables: variables ?? undefined,
          operationName: operation.name,
        }),
        name: operation.name,
        variables,
        idempotentByDefault: operation.type !== "mutation",
      },
      requestOptions,
    );

    let payload: GraphqlResponseBody<TResult>;
    try {
      payload = (await response.json()) as GraphqlResponseBody<TResult>;
    } catch (cause) {
      return fail(
        new PaycadooError("Paycadoo returned a body that is not JSON", {
          ...context,
          cause,
        }),
      );
    }

    // A `200` carrying `errors[]` is the application answering, not the
    // transport failing. Repeating it is how you charge a customer twice.
    if (payload.errors && payload.errors.length > 0) {
      return fail(new PaycadooGraphQLError(payload.errors, context));
    }

    if (payload.data === undefined || payload.data === null) {
      return fail(
        new PaycadooError("Paycadoo returned no data and no errors", context),
      );
    }

    succeed();
    return payload.data as TResult;
  };
};
