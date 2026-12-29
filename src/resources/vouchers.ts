import type { GeneratedVoucher } from "../restTypes.js";
import type { RestExecutor } from "../transport/rest.js";
import type { RequestOptions } from "../types.js";
import { NEVER_RETRY, withRetryStance } from "./shared.js";

export const createVouchersResource = (rest: RestExecutor) => ({
  /**
   * Never retried: each call mints a voucher carrying real balance, and a
   * repeat after a timeout mints a second one nobody asked for.
   */
  generateOne: (
    input: { groupId: string; startBalance: number },
    options?: RequestOptions,
  ): Promise<GeneratedVoucher> =>
    rest<GeneratedVoucher>(
      { method: "POST", path: "/v2/vouchers", body: input },
      withRetryStance(NEVER_RETRY, options),
    ),
});

export type VouchersResource = ReturnType<typeof createVouchersResource>;
