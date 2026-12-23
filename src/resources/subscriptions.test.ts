import { describe, expect, it } from "vitest";
import { PaycadooConfigError, PaycadooHttpError } from "../errors.js";
import { createExecutorSpy } from "../testing/executorSpy.js";
import { createRestSpy, type RestCall } from "../testing/restSpy.js";
import { createSubscriptionsResource } from "./subscriptions.js";

const ITEM_ID = "11112222-3333-4444-8555-666677778888";
const DATE = "2026-12-31T00:00:00Z";

const anItem = (overrides: Record<string, unknown> = {}) => ({
  id: ITEM_ID,
  externalId: "device-1",
  startsAt: "2026-01-01T00:00:00Z",
  endsAt: null,
  pauses: [],
  ...overrides,
});

const overRest = (handler?: (call: RestCall) => unknown) => {
  const spy = createRestSpy(handler);
  const graphql = createExecutorSpy(() => new Error("GraphQL was not expected"));
  return { spy, subscriptions: createSubscriptionsResource(graphql.execute, spy.rest) };
};

const missing = (code: string) => () =>
  new PaycadooHttpError(404, "Not Found", undefined, { code });

describe("subscriptions", () => {
  it("should return null for a subscription that does not exist", async () => {
    const { subscriptions } = overRest(missing("SUBSCRIPTION_NOT_FOUND"));

    await expect(subscriptions.get("s1")).resolves.toBeNull();
  });

  it("should never retry creating a subscription", async () => {
    const { spy, subscriptions } = overRest(() => ({ id: "s1" }));

    await expect(subscriptions.create({} as never)).resolves.toEqual({ id: "s1" });
    expect(spy.calls[0]).toMatchObject({
      method: "POST",
      path: "/v2/subscriptions",
      options: { idempotent: false },
    });
  });

  it("should return the per-item breakdown alongside the sum, retrying if needed", async () => {
    const price = { sum: 4_900, items: [{ id: ITEM_ID, price: 4_900 }] };
    const { spy, subscriptions } = overRest(() => price);

    await expect(subscriptions.calculatePrice({} as never)).resolves.toEqual(price);
    expect(spy.calls[0]).toMatchObject({
      path: "/v2/subscriptions/price",
      options: { idempotent: true },
    });
  });

  describe("reading items", () => {
    it("should list with every named filter and no state", async () => {
      const { spy, subscriptions } = overRest(() => ({ data: [anItem()] }));

      await expect(
        subscriptions.items.list({
          externalId: "device-1",
          subscriptionId: "s1",
          externalProductIds: ["1", "2"],
          excludeExternalProductIds: ["gsm"],
          timeoutMs: 5,
        }),
      ).resolves.toEqual([anItem()]);
      expect(spy.calls[0]).toMatchObject({
        path: "/v2/subscription-items",
        options: { timeoutMs: 5 },
      });
      expect(spy.calls[0]?.query).toEqual({
        externalId: "device-1",
        subscriptionId: "s1",
        externalProductId: ["1", "2"],
        excludeExternalProductId: ["gsm"],
        state: undefined,
      });
    });

    it("should return nothing for an empty list of products instead of every item", async () => {
      const { spy, subscriptions } = overRest(() => ({ data: [anItem()] }));

      await expect(
        subscriptions.items.list({ externalId: "device-1", externalProductIds: [] }),
      ).resolves.toEqual([]);
      expect(spy.calls).toHaveLength(0);
    });

    it("should take the first active item", async () => {
      const { spy, subscriptions } = overRest(() => ({
        data: [anItem({ id: "newest" }), anItem({ id: "older" })],
      }));

      const item = await subscriptions.items.findActive({ externalId: "device-1" });

      expect(item?.id).toBe("newest");
      expect(spy.calls[0]?.query).toMatchObject({ state: "active" });
    });

    it.each([
      [undefined, "first"],
      ["earliest", "first"],
      ["latest", "last"],
    ] as const)("should pick the scheduled item for %s", async (pick, id) => {
      const { spy, subscriptions } = overRest(() => ({
        data: [anItem({ id: "first" }), anItem({ id: "middle" }), anItem({ id: "last" })],
      }));

      const item = await subscriptions.items.findScheduled({ externalId: "device-1", pick });

      expect(item?.id).toBe(id);
      expect(spy.calls[0]?.query).toMatchObject({ state: "scheduled" });
      expect(spy.calls[0]?.options).toEqual({});
    });

    it("should return null when nothing matches", async () => {
      const { subscriptions } = overRest(() => ({ data: [] }));

      await expect(subscriptions.items.findActive()).resolves.toBeNull();
      await expect(subscriptions.items.findScheduled({ pick: "latest" })).resolves.toBeNull();
    });
  });

  describe("items.insert", () => {
    it("should put the subscription in the path, never retried", async () => {
      const { spy, subscriptions } = overRest(() => anItem());

      await subscriptions.items.insert({ subscriptionId: "s1", name: "Device" } as never);

      expect(spy.calls[0]).toMatchObject({
        method: "POST",
        path: "/v2/subscriptions/{id}/items",
        params: { id: "s1" },
        options: { idempotent: false },
      });
      expect(spy.calls[0]?.body).toEqual({ name: "Device" });
    });
  });

  describe("items.setEndsAt", () => {
    it("should send null to clear the date, and may be retried", async () => {
      const { spy, subscriptions } = overRest(() => anItem());

      await subscriptions.items.setEndsAt(ITEM_ID, null);

      expect(spy.calls[0]).toMatchObject({
        method: "PATCH",
        path: "/v2/subscription-items/{id}",
        params: { id: ITEM_ID },
        body: { endsAt: null },
        options: { idempotent: true },
      });
    });

    it("should return null for an item that is not there", async () => {
      const { subscriptions } = overRest(missing("SUBSCRIPTION_ITEM_NOT_FOUND"));

      await expect(subscriptions.items.setEndsAt(ITEM_ID, DATE)).resolves.toBeNull();
    });
  });

  describe("items.end", () => {
    it("should leave the date to the server and report how many ended", async () => {
      const { spy, subscriptions } = overRest(() => ({ ended: 2 }));

      await expect(
        subscriptions.items.end({ externalId: "device-1", subscriptionId: "s1" }),
      ).resolves.toBe(2);
      expect(spy.calls[0]).toMatchObject({
        method: "POST",
        path: "/v2/subscription-items/end",
        options: { idempotent: true },
      });
      expect(JSON.parse(JSON.stringify(spy.calls[0]?.body))).toEqual({
        externalId: "device-1",
        subscriptionId: "s1",
      });
    });

    it("should pass on the date and leave planned ends alone when asked", async () => {
      const { spy, subscriptions } = overRest(() => ({ ended: 1 }));

      await subscriptions.items.end(
        { externalId: "device-1", externalProductIds: ["gsm"], onlyWithoutEndDate: true },
        DATE,
      );

      expect(spy.calls[0]?.body).toEqual({
        externalId: "device-1",
        externalProductIds: ["gsm"],
        onlyWithoutEndDate: true,
        endsAt: DATE,
      });
    });

    it("should end nothing for an empty list of products", async () => {
      const { spy, subscriptions } = overRest();

      await expect(
        subscriptions.items.end({ externalId: "device-1", externalProductIds: [] }),
      ).resolves.toBe(0);
      expect(spy.calls).toHaveLength(0);
    });

    it.each([
      ["nothing", {}],
      ["only a product", { externalProductIds: ["gsm"] }],
      ["a device id that got lost", { externalId: undefined, subscriptionId: "s1" }],
    ])("should refuse a filter with %s and send nothing", async (_name, filter) => {
      const { spy, subscriptions } = overRest();

      await expect(subscriptions.items.end(filter as never)).rejects.toThrow(
        PaycadooConfigError,
      );
      expect(spy.calls).toHaveLength(0);
    });
  });
});
