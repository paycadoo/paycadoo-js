import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_RETRY_BASE_DELAY_MS,
  DEFAULT_RETRY_MAX_DELAY_MS,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_TOTAL_TIMEOUT_MS,
  USER_AGENT,
} from "../constants.js";
import {
  PaycadooConfigError,
  PaycadooError,
  PaycadooHttpError,
  PaycadooNetworkError,
  PaycadooTimeoutError,
} from "../errors.js";
import type { PaycadooClientOptions, RequestOptions } from "../types.js";
import {
  computeRetryDelay,
  isRetryableStatus,
  parseRetryAfter,
  sleep,
} from "./retry.js";

/** Response bodies are logged on failure, so they are capped rather than whole. */
const MAX_LOGGED_BODY = 2_048;

const truncate = (text: string | undefined): string | undefined =>
  text !== undefined && text.length > MAX_LOGGED_BODY
    ? `${text.slice(0, MAX_LOGGED_BODY)}…`
    : text;

/**
 * Reads `{ code, message, errors, paymentId, requestId }` out of an error
 * response. Anything else, a proxy's HTML page for one, yields nothing and
 * leaves only the status.
 */
const parseErrorBody = (
  text: string | undefined,
): {
  code?: string;
  reason?: string;
  details?: unknown;
  paymentId?: string;
  requestId?: string;
} => {
  if (!text) return {};
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null) return {};
    const { code, message, errors, paymentId, requestId } = body as Record<string, unknown>;
    return {
      ...(typeof code === "string" ? { code } : {}),
      ...(typeof message === "string" ? { reason: message } : {}),
      ...(errors === undefined ? {} : { details: errors }),
      ...(typeof paymentId === "string" ? { paymentId } : {}),
      ...(typeof requestId === "string" && requestId ? { requestId } : {}),
    };
  } catch {
    return {};
  }
};

/** The server's own request id, when it sends one; it is the one in its logs. */
const answeredRequestId = (response: Response): { requestId?: string } => {
  const requestId = response.headers.get("x-request-id");
  return requestId ? { requestId } : {};
};

export const resolveUrl = (endpoint: string, path: string): URL => {
  try {
    return new URL(path, endpoint);
  } catch (cause) {
    throw new PaycadooConfigError(`Invalid Paycadoo endpoint: ${endpoint}${path}`, {
      cause,
    });
  }
};

/** One logical call, already serialized. */
export interface HttpCall {
  method: string;
  url: string;
  body?: string;
  /** What logs and errors call it, e.g. `GET /v2/orders/{id}`. */
  name: string;
  /** Logged on failure only when `logVariables` is on. */
  variables?: unknown;
  /** Used when the caller did not say whether repeating the call is safe. */
  idempotentByDefault: boolean;
}

/** A successful, fully received body, with what the caller needs to report a bad one. */
export interface HttpReply {
  text: string;
  context: { requestId: string; operationName: string | undefined; attempts: number };
  /** Logs the error the way every other failure is logged, then throws it. */
  fail(error: PaycadooError): never;
  succeed(): void;
}

export type HttpSender = (
  call: HttpCall,
  requestOptions?: RequestOptions,
) => Promise<HttpReply>;

/** Deadlines, retries, headers and logging, shared by every kind of request. */
export const createSender = (options: PaycadooClientOptions): HttpSender => {
  if (!options.apiKey) {
    throw new PaycadooConfigError("Paycadoo client requires an `apiKey`");
  }

  const doFetch = options.fetch ?? globalThis.fetch;
  const logger = options.logger;
  const logVariables = options.logVariables ?? false;
  const retry = {
    attempts: options.retry?.attempts ?? DEFAULT_MAX_ATTEMPTS,
    baseDelayMs: options.retry?.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS,
    maxDelayMs: options.retry?.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS,
  };

  const baseHeaders: Record<string, string> = {
    ...options.headers,
    accept: "application/json",
    "x-api-key": options.apiKey,
  };

  return async (call, requestOptions = {}) => {
    const idempotent = requestOptions.idempotent ?? call.idempotentByDefault;
    const attempts = idempotent ? retry.attempts : 1;
    const timeoutMs = requestOptions.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const totalTimeoutMs =
      requestOptions.totalTimeoutMs ??
      options.totalTimeoutMs ??
      DEFAULT_TOTAL_TIMEOUT_MS;
    const requestId = requestOptions.requestId ?? crypto.randomUUID();
    const callerSignal = requestOptions.signal;

    const context = { requestId, operationName: call.name };
    const headers: Record<string, string> = {
      ...baseHeaders,
      ...(call.body === undefined ? {} : { "content-type": "application/json" }),
      ...requestOptions.headers,
      "x-request-id": requestId,
    };
    // Only when the caller set none: `fetch` would join two spellings of one header.
    if (!Object.keys(headers).some((name) => name.toLowerCase() === "user-agent")) {
      headers["user-agent"] = USER_AGENT;
    }

    // One budget for the whole call: retries and backoff spend from it too.
    const totalSignal = AbortSignal.timeout(totalTimeoutMs);

    function fail(error: PaycadooError, attempt: number): never {
      logger?.error(
        {
          err: error,
          requestId,
          operationName: call.name,
          attempt,
          ...(logVariables ? { variables: call.variables } : {}),
        },
        "Paycadoo request failed",
      );
      throw error;
    }

    let attempt = 0;
    for (;;) {
      attempt += 1;
      const attemptSignal = AbortSignal.timeout(timeoutMs);
      const signals = [attemptSignal, totalSignal];
      if (callerSignal) signals.unshift(callerSignal);

      let response: Response;
      let text: string | undefined;
      try {
        response = await doFetch(call.url, {
          method: call.method,
          headers,
          ...(call.body === undefined ? {} : { body: call.body }),
          signal: AbortSignal.any(signals),
        });
        // Read here, because the deadlines and the connection can still fail
        // between the headers and the end of the body.
        try {
          text = await response.text();
        } catch (cause) {
          // The status of a refusal says more than the loss of its body.
          if (response.ok || callerSignal?.aborted) throw cause;
        }
      } catch (cause) {
        // The caller's own cancellation is theirs: pass it through untouched
        // and never retry it.
        if (callerSignal?.aborted) throw callerSignal.reason;

        if (totalSignal.aborted) {
          fail(
            new PaycadooTimeoutError("total", totalTimeoutMs, {
              ...context,
              attempts: attempt,
              cause,
            }),
            attempt,
          );
        }

        const error = attemptSignal.aborted
          ? new PaycadooTimeoutError("attempt", timeoutMs, {
              ...context,
              attempts: attempt,
              cause,
            })
          : new PaycadooNetworkError(
              `Paycadoo request failed: ${cause instanceof Error ? cause.message : String(cause)}`,
              { ...context, attempts: attempt, cause },
            );

        if (attempt >= attempts) fail(error, attempt);
        await backoff(attempt, undefined);
        continue;
      }

      if (!response.ok || text === undefined) {
        const error = new PaycadooHttpError(
          response.status,
          response.statusText,
          truncate(text),
          {
            ...context,
            ...answeredRequestId(response),
            attempts: attempt,
            ...parseErrorBody(text),
          },
        );

        // An error that names a payment is the outcome of that payment. Asking
        // again would only trade the reason for `PAYMENT_IN_PROGRESS`.
        const final = error.paymentId !== undefined || !isRetryableStatus(response.status);
        if (attempt >= attempts || final) {
          fail(error, attempt);
        }

        await backoff(attempt, response.headers.get("retry-after"));
        continue;
      }

      const succeededAttempt = attempt;
      return {
        text,
        context: {
          ...context,
          ...answeredRequestId(response),
          attempts: succeededAttempt,
        },
        fail: (error) => fail(error, succeededAttempt),
        succeed: () =>
          logger?.debug(
            { requestId, operationName: call.name, attempt: succeededAttempt },
            "Paycadoo request succeeded",
          ),
      };
    }

    async function backoff(attemptNumber: number, retryAfter: string | null | undefined) {
      const delay =
        parseRetryAfter(retryAfter ?? null) ??
        computeRetryDelay(attemptNumber, retry.baseDelayMs, retry.maxDelayMs);

      logger?.warn(
        { requestId, operationName: call.name, attempt: attemptNumber, delay },
        "Retrying Paycadoo request",
      );

      try {
        await sleep(delay, AbortSignal.any(callerSignal ? [callerSignal, totalSignal] : [totalSignal]));
      } catch {
        if (callerSignal?.aborted) throw callerSignal.reason;
        throw new PaycadooTimeoutError("total", totalTimeoutMs, {
          ...context,
          attempts: attemptNumber,
        });
      }
    }
  };
};
