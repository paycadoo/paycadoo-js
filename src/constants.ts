/**
 * Version of this package, sent in `User-Agent`. A constant, not a read of
 * `package.json`, so that bundlers and Workers need no file; a test keeps the two equal.
 */
export const VERSION = "1.0.2";

export const USER_AGENT = `paycadoo-js/${VERSION}`;

/** Public API host. Override per environment through `endpoint`. */
export const DEFAULT_ENDPOINT = "https://api.paycadoo.com";

/** Deadline for a single HTTP attempt. */
export const DEFAULT_TIMEOUT_MS = 10_000;

/** Deadline for a call as a whole, retries and backoff included. */
export const DEFAULT_TOTAL_TIMEOUT_MS = 30_000;

/**
 * Both deadlines of `payments.create`. A provider may take over a minute to
 * answer, and giving up earlier loses the outcome of a payment that goes on.
 */
export const DEFAULT_PAYMENT_TIMEOUT_MS = 90_000;

/** Attempts for a retryable call, the first one included. */
export const DEFAULT_MAX_ATTEMPTS = 3;

export const DEFAULT_RETRY_BASE_DELAY_MS = 200;
export const DEFAULT_RETRY_MAX_DELAY_MS = 5_000;

/**
 * Statuses worth another attempt. Everything else is the server telling us the
 * request itself is wrong, and repeating it changes nothing.
 */
export const RETRYABLE_STATUS_CODES: ReadonlySet<number> = new Set([
  408, 425, 429, 500, 502, 503, 504,
]);
