import type { RequestOptions } from "../types.js";

/**
 * A write the SDK will never repeat on its own. Every write carries this: a
 * `500` or a timeout may still have been applied server-side, and a second
 * attempt can be a second charge.
 */
export const NEVER_RETRY: RequestOptions = { idempotent: false };

/** A call that is safe to repeat although it is not a `GET`: it changes nothing. */
export const SAFE_TO_RETRY: RequestOptions = { idempotent: true };

/** Merges caller options over a resource's retry stance without losing either. */
export const withRetryStance = (
  stance: RequestOptions,
  options: RequestOptions | undefined,
): RequestOptions => ({ ...stance, ...options });
