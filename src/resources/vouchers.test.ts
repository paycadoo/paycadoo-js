import { describe, expect, it } from "vitest";
import { createExecutorSpy } from "../testing/executorSpy.js";
import { createRestSpy } from "../testing/restSpy.js";
import { createVouchersResource } from "./vouchers.js";

const { rest: noRest } = createRestSpy(() => new Error("REST was not expected"));

describe("vouchers", () => {
  it("should return null for an unknown code", async () => {
    const spy = createExecutorSpy(() => ({ voucherByCode: null }));

    await expect(createVouchersResource(spy.execute, noRest).getByCode("NOPE")).resolves.toBeNull();
  });

  it("should never retry generation, which mints real balance", async () => {
    const rest = createRestSpy(() => ({ id: "v1", code: "ABC" }));
    const graphql = createExecutorSpy(() => ({
      generateVouchers: { generationId: "g1", vouchers: [] },
    }));
    const vouchers = createVouchersResource(graphql.execute, rest.rest);

    await vouchers.generateOne({ groupId: "g1", startBalance: 5_000 });
    await vouchers.generateMany({ groupId: "g1", count: 10, startBalance: 5_000 });

    expect(rest.calls[0]).toMatchObject({
      method: "POST",
      path: "/v2/vouchers",
      body: { groupId: "g1", startBalance: 5_000 },
      options: { idempotent: false },
    });
    expect(graphql.callTo("GenerateVouchers")[0]?.options).toMatchObject({ idempotent: false });
  });

  it("should never retry creating a group", async () => {
    const spy = createExecutorSpy(() => ({ insertVoucherGroupOne: { id: "g1" } }));

    await createVouchersResource(spy.execute, noRest).groups.create({ name: "Winter" } as never);

    expect(spy.callTo("CreateVoucherGroup")[0]?.options).toMatchObject({ idempotent: false });
  });
});
