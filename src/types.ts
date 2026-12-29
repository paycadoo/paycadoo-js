/**
 * Structural logger. A pino instance satisfies it as-is, so the package depends
 * on neither `pino` nor `@types/pino`.
 */
export interface PaycadooLogger {
  debug(obj: unknown, msg?: string): void;
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
  child(bindings: Record<string, unknown>): PaycadooLogger;
}

export interface RetryOptions {
  /** Attempts for a retryable call, the first one included. `1` disables retrying. */
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface PaycadooClientOptions {
  /** Project API key. Sent as `x-api-key`. */
  apiKey: string;
  /** API origin. Defaults to `https://api.paycadoo.com`. */
  endpoint?: string;
  /** Deadline for a single HTTP attempt, in ms. Defaults to `10000`. */
  timeoutMs?: number;
  /** Deadline for the whole call including retries, in ms. Defaults to `30000`. */
  totalTimeoutMs?: number;
  retry?: Partial<RetryOptions>;
  /** Extra headers merged into every request. `x-api-key` cannot be overridden. */
  headers?: Record<string, string>;
  /** Injected `fetch`, for tests and proxies. Defaults to the global one. */
  fetch?: typeof globalThis.fetch;
  logger?: PaycadooLogger;
  /**
   * Include parameters and bodies in log output. Off by default: they carry
   * customer data and amounts, and logs outlive the request.
   */
  logVariables?: boolean;
}

export interface RequestOptions {
  /** Caller's cancellation. Its abort reason is rethrown untouched, never retried. */
  signal?: AbortSignal;
  /**
   * Whether repeating this request is safe. Defaults to `true` for reads and
   * `false` for writes.
   */
  idempotent?: boolean;
  timeoutMs?: number;
  totalTimeoutMs?: number;
  headers?: Record<string, string>;
  /**
   * Sent as `x-request-id` and attached to every error raised for this call,
   * unless the server answers with an id of its own.
   */
  requestId?: string;
}
