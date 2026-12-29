import { describe, expect, it } from "vitest";
import { createRestSpy } from "../testing/restSpy.js";
import { createVouchersResource } from "./vouchers.js";

describe("vouchers", () => {
  it("should never retry generation, which mints real balance", async () => {
    const voucher = { id: "v1", code: "ABC" };
    const spy = createRestSpy(() => voucher);

    await expect(
      createVouchersResource(spy.rest).generateOne({ groupId: "g1", startBalance: 5_000 }),
    ).resolves.toEqual(voucher);
    expect(spy.calls[0]).toMatchObject({
      method: "POST",
      path: "/v2/vouchers",
      body: { groupId: "g1", startBalance: 5_000 },
      options: { idempotent: false },
    });
  });
});
