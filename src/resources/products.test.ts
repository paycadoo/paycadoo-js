import { describe, expect, it } from "vitest";
import { PaycadooHttpError } from "../errors.js";
import { createRestSpy } from "../testing/restSpy.js";
import { createProductsResource } from "./products.js";

const aProduct = (overrides: Record<string, unknown> = {}) => ({
  id: "p1",
  externalId: "gsm",
  name: "GSM",
  ...overrides,
});

describe("products", () => {
  it("should send the named filters and return the listed products", async () => {
    const spy = createRestSpy(() => ({ data: [aProduct()] }));

    await expect(
      createProductsResource(spy.rest).list({
        externalIds: ["0", "1"],
        excludeExternalIds: ["gsm"],
        sortBy: "name",
        timeoutMs: 5,
      }),
    ).resolves.toEqual([aProduct()]);
    expect(spy.calls[0]).toMatchObject({
      path: "/v2/products",
      query: { externalId: ["0", "1"], excludeExternalId: ["gsm"], sortBy: "name" },
      options: { timeoutMs: 5 },
    });
  });

  it("should return nothing for an empty list of ids instead of every product", async () => {
    const spy = createRestSpy(() => ({ data: [aProduct()] }));

    await expect(createProductsResource(spy.rest).list({ externalIds: [] })).resolves.toEqual([]);
    expect(spy.calls).toHaveLength(0);
  });

  it("should return null when nothing carries the external id", async () => {
    const spy = createRestSpy(() => ({ data: [] }));

    await expect(
      createProductsResource(spy.rest).getByExternalId("gsm"),
    ).resolves.toBeNull();
    expect(spy.calls[0]?.query).toMatchObject({ externalId: ["gsm"] });
  });

  it("should return null for a product that is gone", async () => {
    const spy = createRestSpy(
      () => new PaycadooHttpError(404, "Not Found", undefined, { code: "PRODUCT_NOT_FOUND" }),
    );

    await expect(createProductsResource(spy.rest).get("p1")).resolves.toBeNull();
  });
});
