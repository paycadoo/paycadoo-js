import { describe, expect, it } from "vitest";
import { createExecutorSpy } from "../testing/executorSpy.js";
import { createProductsResource } from "./products.js";

describe("products", () => {
  describe("list", () => {
    it("should send only the conditions that were given, the caller's filter last", async () => {
      const spy = createExecutorSpy(() => ({ product: [] }));

      await createProductsResource(spy.execute).list({
        externalIds: ["0", "1"],
        excludeExternalIds: ["gsm"],
        where: { currency: { _eq: "PLN" } },
      });

      expect(spy.callTo("ListProducts")[0]?.variables).toMatchObject({
        and: [
          { externalId: { _in: ["0", "1"] } },
          { externalId: { _nin: ["gsm"] } },
          { deletedAt: { _isNull: true } },
          { currency: { _eq: "PLN" } },
        ],
      });
    });

    // Hasura answers "expected a list, but found null" to a condition whose
    // variable is missing, so an unused filter must not appear at all.
    it("should filter out only soft-deleted products by default", async () => {
      const spy = createExecutorSpy(() => ({ product: [] }));

      await createProductsResource(spy.execute).list();

      expect(spy.callTo("ListProducts")[0]?.variables).toMatchObject({
        and: [{ deletedAt: { _isNull: true } }],
      });
    });

    it("should send no condition at all when asked to include deleted", async () => {
      const spy = createExecutorSpy(() => ({ product: [] }));

      await createProductsResource(spy.execute).list({ includeDeleted: true });

      expect(spy.callTo("ListProducts")[0]?.variables).toMatchObject({ and: [] });
    });
  });

  describe("sortBy", () => {
    it("should sort by name without a Hasura-shaped orderBy", async () => {
      const spy = createExecutorSpy(() => ({ product: [] }));

      await createProductsResource(spy.execute).list({ sortBy: "name" });

      expect(spy.calls[0]?.variables).toMatchObject({ orderBy: { name: "ASC" } });
      expect(spy.calls[0]?.options).toEqual({});
    });
  });

  describe("getByExternalId", () => {
    it("should return null for an empty list rather than throwing", async () => {
      const spy = createExecutorSpy(() => ({ product: [] }));

      await expect(
        createProductsResource(spy.execute).getByExternalId("gsm"),
      ).resolves.toBeNull();
    });
  });

  describe("get", () => {
    it("should return null when the product does not exist", async () => {
      const spy = createExecutorSpy(() => ({ productByPk: null }));

      await expect(createProductsResource(spy.execute).get("p1")).resolves.toBeNull();
    });
  });
});

describe("ProductFilter", () => {
  it("should accept a caller filter without the caller reaching for generated types", async () => {
    const spy = createExecutorSpy(() => ({ product: [] }));

    // The regression this pins: `where` was derived through a conditional type
    // over the generated variables, and codegen types a list variable as
    // `Array<T> | T` — so the conditional collapsed to `undefined` and every
    // caller filter was a type error.
    await createProductsResource(spy.execute).list({ where: { id: { _eq: "p1" } } });

    expect(spy.callTo("ListProducts")[0]?.variables).toMatchObject({
      and: [{ deletedAt: { _isNull: true } }, { id: { _eq: "p1" } }],
    });
  });
});
