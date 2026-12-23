import { describe, expect, it } from "vitest";
import { createFakeSupabase } from "./helpers/fake-supabase";
import {
  createPickList,
  loadPickLists,
  transitionPickList,
  validatePickListRequest,
} from "@/lib/orders/picking";
import {
  EMPTY_ORDER_FILTERS,
  activeFilterCount,
  countOrdersByTab,
  enrichOrder,
  filterAndSortOrders,
  isOrderPickEligible,
  type OrderLike,
} from "@/lib/orders/workspace";
import {
  normalizeEbayOrder,
  normalizeShopifyOrder,
  normalizeSquareOrder,
  normalizeWixOrder,
} from "@/lib/inventory/order-events";

const BIZ = "biz-1";
const USER = "user-1";

function orderFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "order-wix",
    business_id: BIZ,
    marketplace: "wix",
    external_order_id: "WIX-1001",
    order_status: "awaiting_fulfillment",
    fulfillment_status: "unfulfilled",
    payment_status: "unknown",
    picking_status: "ready",
    order_date: "2026-12-20T10:00:00.000Z",
    total_value: 15.5,
    currency: "CAD",
    customer_reference: null,
    raw_payload: { paymentStatus: "NOT_PAID", number: "10001" },
    ...overrides,
  };
}

function orderItemFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "oi-wix",
    business_id: BIZ,
    order_id: "order-wix",
    inventory_item_id: "inv-char",
    sku: "DL-POK-80D673",
    card_name: "Charizard",
    card_number: "4/102",
    quantity: 1,
    unit_price: 15.5,
    location_snapshot: null,
    ...overrides,
  };
}

function inventoryFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "inv-char",
    business_id: BIZ,
    sku: "DL-POK-80D673",
    card_name: "Charizard",
    set_name: "Base Set",
    card_number: "4/102",
    condition: "near_mint",
    currency: "USD",
    quantity: 1,
    reserved_quantity: 1,
    location_id: "loc-a",
    ...overrides,
  };
}

function setup(overrides: Record<string, Array<Record<string, unknown>>> = {}) {
  const fake = createFakeSupabase({
    tables: {
      orders: [
        orderFixture(),
        orderFixture({
          id: "order-shopify",
          marketplace: "shopify",
          external_order_id: "SHOP-2002",
          order_date: "2026-12-21T12:00:00.000Z",
          total_value: 42,
          currency: "USD",
          raw_payload: { financial_status: "paid", name: "#2002" },
        }),
        orderFixture({
          id: "order-square",
          marketplace: "square",
          external_order_id: "SQ-3003",
          order_date: "2026-12-22T09:00:00.000Z",
          total_value: 5,
          currency: "USD",
          raw_payload: { state: "COMPLETED", tenders: 1 },
        }),
      ],
      order_items: [
        orderItemFixture(),
        orderItemFixture({
          id: "oi-shopify",
          order_id: "order-shopify",
          inventory_item_id: "inv-pika",
          sku: "DL-POK-PIKA",
          card_name: "Pikachu",
          card_number: "58/102",
          quantity: 2,
          unit_price: 21,
        }),
        orderItemFixture({
          id: "oi-square",
          order_id: "order-square",
          inventory_item_id: "inv-mew",
          sku: "DL-POK-MEW",
          card_name: "Mewtwo",
          card_number: "10/102",
          quantity: 1,
          unit_price: 5,
        }),
      ],
      inventory_items: [
        inventoryFixture(),
        inventoryFixture({
          id: "inv-pika",
          sku: "DL-POK-PIKA",
          card_name: "Pikachu",
          card_number: "58/102",
          quantity: 5,
          reserved_quantity: 0,
          location_id: "loc-b",
        }),
        inventoryFixture({
          id: "inv-mew",
          sku: "DL-POK-MEW",
          card_name: "Mewtwo",
          card_number: "10/102",
          quantity: 0,
          reserved_quantity: 0,
          location_id: "loc-b",
        }),
      ],
      inventory_locations: [
        { id: "loc-a", business_id: BIZ, path: "Warehouse / Shelf A", name: "Shelf A", code: "A1" },
        { id: "loc-b", business_id: BIZ, path: "Warehouse / Shelf B", name: "Shelf B", code: "B2" },
      ],
      inventory_movements: [
        {
          id: "mov-reserve-1",
          business_id: BIZ,
          inventory_item_id: "inv-char",
          movement_type: "order_reserve",
          reference_type: "order",
          reference_id: "order-wix",
          quantity_delta: 0,
          notes: "Reserved 1 unit(s) for WIX order WIX-1001",
        },
      ],
      pick_lists: [],
      pick_list_items: [],
      pick_batch_orders: [],
      pick_batch_events: [],
      ...overrides,
    },
    uniqueConstraints: [
      {
        table: "pick_batch_orders",
        columns: ["order_id"],
        where: (row) => row.is_active === true,
        name: "idx_pick_batch_orders_one_active_order",
      },
    ],
    rpc: (fn, args, tables) => {
      if (fn !== "register_pick_list_print_atomic") {
        return { data: null, error: { message: `unexpected RPC ${fn}` } };
      }
      const list = tables.pick_lists.find(
        (row) =>
          row.id === args.p_pick_list_id &&
          row.business_id === args.p_business_id
      );
      if (!list) {
        return { data: { ok: false, error: "Pick list not found." }, error: null };
      }
      const printCount = Number(list.print_count ?? 0) + 1;
      const now = new Date().toISOString();
      list.print_count = printCount;
      list.printed_at = now;
      tables.pick_batch_events.push({
        id: `pick_batch_events-${tables.pick_batch_events.length + 1}`,
        business_id: args.p_business_id,
        pick_list_id: args.p_pick_list_id,
        action: "register_print",
        details: {
          batchNumber: list.batch_number || list.name || list.id,
          printCount,
          startedPicking: false,
          status: list.status,
          trigger: "print",
          initiatedBy: args.p_actor_id,
          initiatedByType: "user",
        },
        performed_by: args.p_actor_id,
        created_at: now,
      });
      return {
        data: {
          ok: true,
          status: list.status,
          listStatus: list.status,
          printCount,
        },
        error: null,
      };
    },
  });
  return fake;
}

describe("unified order workspace helpers", () => {
  const orders: Array<OrderLike & { items: Array<{ id: string; sku: string; card_name: string; quantity: number; card_number?: string }> }> = [
    {
      ...orderFixture(),
      items: [{ id: "oi-wix", sku: "DL-POK-80D673", card_name: "Charizard", card_number: "4/102", quantity: 1 }],
    },
    {
      ...orderFixture({
        id: "order-shopify",
        marketplace: "shopify",
        external_order_id: "SHOP-2002",
        order_date: "2026-12-21T12:00:00.000Z",
        total_value: 42,
        currency: "USD",
        payment_status: "paid",
        raw_payload: null,
        picking_status: "picking",
      }),
      items: [{ id: "oi-shopify", sku: "DL-POK-PIKA", card_name: "Pikachu", quantity: 2 }],
    },
    {
      ...orderFixture({
        id: "order-packed",
        marketplace: "ebay",
        external_order_id: "EBAY-4004",
        order_date: "2026-12-18T08:00:00.000Z",
        total_value: 100,
        currency: "USD",
        payment_status: "paid",
        raw_payload: null,
        picking_status: "packed",
      }),
      items: [{ id: "oi-ebay", sku: "DL-POK-EBAY", card_name: "Blastoise", quantity: 1 }],
    },
  ];

  it("enriches payment and picking status from real stored values and raw payload fallback", () => {
    const wix = enrichOrder(orders[0]);
    expect(wix.payment_status).toBe("unpaid");
    expect(wix.picking_status).toBe("ready");
    expect(wix.item_count).toBe(1);
    expect(wix.total_quantity).toBe(1);
    const shopify = enrichOrder(orders[1]);
    expect(shopify.payment_status).toBe("paid");
    expect(shopify.picking_status).toBe("picking");
  });

  it("handles tabs, search, multi-marketplace filters, date range, and sorting", () => {
    expect(countOrdersByTab(orders)).toEqual({ all: 3, ready: 1, picking: 1, completed: 1 });

    expect(
      filterAndSortOrders(orders, { ...EMPTY_ORDER_FILTERS, search: "DL-POK-PIKA" }, { key: "order_date", direction: "desc" })
        .map((order) => order.external_order_id)
    ).toEqual(["SHOP-2002"]);

    expect(
      filterAndSortOrders(orders, { ...EMPTY_ORDER_FILTERS, search: "Charizard" }, { key: "order_date", direction: "desc" })
        .map((order) => order.external_order_id)
    ).toEqual(["WIX-1001"]);

    const unpaid = filterAndSortOrders(
      orders,
      { ...EMPTY_ORDER_FILTERS, paymentStatus: "unpaid", marketplace: "wix" },
      { key: "total_value", direction: "asc" },
      "ready"
    );
    expect(unpaid.map((order) => order.external_order_id)).toEqual(["WIX-1001"]);

    const sorted = filterAndSortOrders(
      orders,
      { ...EMPTY_ORDER_FILTERS, dateFrom: "2026-12-19", dateTo: "2026-12-21" },
      { key: "total_value", direction: "asc" }
    );
    expect(sorted.map((order) => order.external_order_id)).toEqual(["WIX-1001", "SHOP-2002"]);

    expect(
      filterAndSortOrders(
        orders,
        { ...EMPTY_ORDER_FILTERS, pickingStatus: "packed" },
        { key: "order_date", direction: "desc" },
        "completed"
      ).map((order) => order.external_order_id)
    ).toEqual(["EBAY-4004"]);

    expect(activeFilterCount({ ...EMPTY_ORDER_FILTERS, marketplace: "wix", dateFrom: "2026-12-01", search: "x" })).toBe(3);
  });

  it("blocks pick eligibility for orders in an active batch or already completed", () => {
    expect(isOrderPickEligible(orders[0], null)).toBe(true);
    expect(isOrderPickEligible(orders[0], "batch-1")).toBe(false);
    expect(isOrderPickEligible(orders[2], null)).toBe(false);
    expect(
      isOrderPickEligible({ ...orders[0], raw_payload: { paymentStatus: "FULLY_REFUNDED" } }, null)
    ).toBe(false);
    expect(
      isOrderPickEligible({ ...orders[0], fulfillment_status: "packed" }, null)
    ).toBe(false);
  });
});

describe("pick list creation and validation", () => {
  it("creates a persistent batch for Wix and Shopify orders with real storage locations", async () => {
    const fake = setup();
    const result = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix", "order-shopify"],
      idempotencyKey: "create-key-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.idempotent).toBe(false);
    expect(result.itemCount).toBe(2);
    expect(result.pickList.status).toBe("ready");
    expect(result.pickList.batch_number).toMatch(/^PL-\d{8}-[A-Z0-9]{4}$/);
    expect(result.warnings).toEqual([]);

    const pickItems = fake.tables.pick_list_items;
    expect(pickItems).toHaveLength(2);
    const wixItem = pickItems.find((item) => item.order_id === "order-wix");
    const shopifyItem = pickItems.find((item) => item.order_id === "order-shopify");
    expect(wixItem?.location_path).toBe("Warehouse / Shelf A");
    expect(shopifyItem?.location_path).toBe("Warehouse / Shelf B");
    expect(wixItem?.quantity_required).toBe(1);
    expect(shopifyItem?.quantity_required).toBe(2);

    // Creating a pick batch never mutates marketplace order status, inventory, or reservations.
    const wixOrder = fake.tables.orders.find((row) => row.id === "order-wix");
    expect(wixOrder?.order_status).toBe("awaiting_fulfillment");
    expect(wixOrder?.fulfillment_status).toBe("unfulfilled");
    expect(wixOrder?.picking_status).toBe("ready");
    const charizard = fake.tables.inventory_items.find((row) => row.id === "inv-char");
    expect(charizard?.quantity).toBe(1);
    expect(charizard?.reserved_quantity).toBe(1);
    const reserveMovements = fake.tables.inventory_movements.filter(
      (row) => row.movement_type === "order_reserve"
    );
    expect(reserveMovements).toHaveLength(1);
    expect(fake.tables.inventory_movements.some((row) => row.reference_type === "pick_list")).toBe(false);
  });

  it("prevents duplicate active assignments and supports idempotent retries", async () => {
    const fake = setup();
    const first = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix", "order-shopify"],
      idempotencyKey: "retry-key",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const retry = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix", "order-shopify"],
      idempotencyKey: "retry-key",
    });
    expect(retry.ok).toBe(true);
    if (retry.ok) {
      expect(retry.idempotent).toBe(true);
      expect(retry.pickList.id).toBe(first.pickList.id);
      expect(retry.itemCount).toBe(2);
    }
    expect(fake.tables.pick_lists).toHaveLength(1);
    expect(fake.tables.pick_list_items).toHaveLength(2);

    const duplicate = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix"],
      idempotencyKey: "another-key",
    });
    expect(duplicate.ok).toBe(true);
    if (duplicate.ok) {
      expect(duplicate.reusedExisting).toBe(true);
      expect(duplicate.pickList.id).toBe(first.pickList.id);
      expect(duplicate.itemCount).toBe(2);
    }
    expect(fake.tables.pick_lists).toHaveLength(1);

    // A mixed selection with one new order cannot silently join the same batch.
    const mixed = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix", "order-square"],
      idempotencyKey: "mixed-key",
    });
    expect(mixed.ok).toBe(false);
    if (!mixed.ok) {
      expect(mixed.status).toBe(409);
      expect(mixed.error).toContain("already assigned to active pick batch");
    }
    expect(fake.tables.pick_lists).toHaveLength(1);
  });

  it("prevents duplicates from concurrent batch requests and returns the winning batch", async () => {
    const fake = setup();
    const [first, second] = await Promise.all([
      createPickList(fake.client as never, {
        businessId: BIZ,
        userId: USER,
        orderIds: ["order-wix"],
        idempotencyKey: "concurrent-a",
      }),
      createPickList(fake.client as never, {
        businessId: BIZ,
        userId: USER,
        orderIds: ["order-wix"],
        idempotencyKey: "concurrent-b",
      }),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.pickList.id).toBe(first.pickList.id);
    }
    expect(fake.tables.pick_lists).toHaveLength(1);
    expect(
      fake.tables.pick_batch_orders.filter((row) => row.is_active === true)
    ).toHaveLength(1);
  });

  it("returns a reused batch when a selected order already has an active assignment", async () => {
    const fake = setup();
    const created = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix"],
    });
    expect(created.ok).toBe(true);
    const again = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix"],
      idempotencyKey: "new-key-same-order",
    });
    expect(again.ok).toBe(true);
    if (created.ok && again.ok) {
      expect(again.pickList.id).toBe(created.pickList.id);
      expect(again.reusedExisting).toBe(true);
    }
    expect(fake.tables.pick_lists).toHaveLength(1);
  });

  it("rejects canceled, shipped, and unlinked orders", async () => {
    const fake = setup();
    fake.tables.orders.push(
      orderFixture({
        id: "order-canceled",
        external_order_id: "WIX-CANCEL",
        order_status: "canceled",
        fulfillment_status: "canceled",
      }),
      orderFixture({
        id: "order-shipped",
        external_order_id: "WIX-SHIPPED",
        order_status: "shipped",
        fulfillment_status: "shipped",
      }),
      orderFixture({
        id: "order-unlinked",
        external_order_id: "WIX-UNLINKED",
      })
    );
    fake.tables.order_items.push(
      orderItemFixture({ id: "oi-canceled", order_id: "order-canceled" }),
      orderItemFixture({ id: "oi-shipped", order_id: "order-shipped" }),
      orderItemFixture({
        id: "oi-unlinked",
        order_id: "order-unlinked",
        inventory_item_id: null,
      })
    );

    const canceled = await validatePickListRequest(fake.client as never, {
      businessId: BIZ,
      orderIds: ["order-canceled"],
    });
    expect(canceled.ok).toBe(false);
    expect(canceled.errors.join(" ")).toContain("canceled");

    const shipped = await validatePickListRequest(fake.client as never, {
      businessId: BIZ,
      orderIds: ["order-shipped"],
    });
    expect(shipped.ok).toBe(false);
    expect(shipped.errors.join(" ")).toContain("already shipped, packed, or completed");

    const unlinked = await validatePickListRequest(fake.client as never, {
      businessId: BIZ,
      orderIds: ["order-unlinked"],
    });
    expect(unlinked.ok).toBe(false);
    expect(unlinked.errors.join(" ")).toContain("not linked to an inventory item");
  });

  it("allows shortage batches with warnings and never changes stock", async () => {
    const fake = setup();
    const result = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-square"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings.join(" ")).toContain("Short stock");
    const mew = fake.tables.inventory_items.find((row) => row.id === "inv-mew");
    expect(mew?.quantity).toBe(0);
    expect(mew?.reserved_quantity).toBe(0);
  });
});

describe("picking workflow and inventory safety", () => {
  async function createForTwo(fake: ReturnType<typeof setup>) {
    const created = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix", "order-shopify"],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("create failed");
    return created.pickList;
  }

  it("runs Ready → Picking → Picked → Packed, supports partial quantities, and audits adjustments", async () => {
    const fake = setup();
    const pickList = await createForTwo(fake);

    const start = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: pickList.id,
      input: { action: "start_picking" },
    });
    expect(start.ok && start.listStatus).toBe("picking");
    expect(
      fake.tables.orders.filter((row) => ["order-wix", "order-shopify"].includes(String(row.id)))
        .every((row) => row.picking_status === "picking")
    ).toBe(true);

    const pickItems = fake.tables.pick_list_items.filter(
      (row) => row.pick_list_id === pickList.id
    );
    const shopifyItem = pickItems.find((row) => row.order_id === "order-shopify")!;
    const wixItem = pickItems.find((row) => row.order_id === "order-wix")!;
    const movementCountBefore = fake.tables.inventory_movements.length;

    const partial = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: pickList.id,
      input: {
        action: "confirm_quantities",
        items: [
          { itemId: String(wixItem.id), quantityPicked: 1 },
          { itemId: String(shopifyItem.id), quantityPicked: 1 },
        ],
      },
    });
    expect(partial.ok).toBe(true);
    if (partial.ok) expect(partial.updatedItems).toBe(2);

    const auditRows = fake.tables.inventory_movements.slice(movementCountBefore);
    expect(auditRows).toHaveLength(2);
    expect(auditRows.every((row) => row.movement_type === "manual_adjustment")).toBe(true);
    expect(auditRows.every((row) => row.reference_type === "pick_list")).toBe(true);
    expect(auditRows.some((row) => String(row.notes).includes("shortage 1"))).toBe(true);

    const updatedShopifyItem = fake.tables.pick_list_items.find(
      (row) => row.id === shopifyItem.id
    );
    expect(updatedShopifyItem?.quantity_picked).toBe(1);
    expect(updatedShopifyItem?.is_picked).toBe(false);
    expect(updatedShopifyItem?.picked_by).toBe(USER);

    const picked = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: pickList.id,
      input: { action: "mark_picked" },
    });
    expect(picked.ok).toBe(true);
    if (picked.ok) {
      expect(picked.listStatus).toBe("picked");
      expect(picked.shortages).toBe(1);
    }
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.picking_status).toBe("picked");
    expect(fake.tables.orders.find((row) => row.id === "order-shopify")?.picking_status).toBe("picked");
    const shortageAudit = fake.tables.inventory_movements.find((row) =>
      String(row.notes).includes("Pick shortage")
    );
    expect(shortageAudit).toBeTruthy();

    const packed = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: pickList.id,
      input: { action: "mark_packed" },
    });
    expect(packed.ok).toBe(true);
    if (packed.ok) expect(packed.listStatus).toBe("packed");
    expect(fake.tables.pick_lists.find((row) => row.id === pickList.id)?.status).toBe("packed");
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.picking_status).toBe("packed");

    const associations = fake.tables.pick_batch_orders.filter(
      (row) => row.pick_list_id === pickList.id
    );
    expect(associations).toHaveLength(2);
    expect(associations.every((row) => row.is_active === false)).toBe(true);
    expect(associations.every((row) => row.deactivated_reason === "batch_packed")).toBe(true);

    const eventActions = fake.tables.pick_batch_events.map((row) => row.action);
    expect(eventActions).toContain("start_picking");
    expect(eventActions).toContain("confirm_picked");
    expect(eventActions).toContain("mark_picked");
    expect(eventActions).toContain("mark_packed");
    const startEvent = fake.tables.pick_batch_events.find(
      (row) => row.action === "start_picking"
    );
    expect(startEvent?.performed_by).toBe(USER);
    expect(startEvent?.created_at).toBeTruthy();

    // Marketplace order statuses and inventory are untouched by internal picking transitions.
    for (const orderId of ["order-wix", "order-shopify"]) {
      const order = fake.tables.orders.find((row) => row.id === orderId);
      expect(order?.order_status).toBe("awaiting_fulfillment");
      expect(order?.fulfillment_status).toBe("unfulfilled");
    }
    expect(fake.tables.inventory_items.find((row) => row.id === "inv-char")?.quantity).toBe(1);
    expect(fake.tables.inventory_items.find((row) => row.id === "inv-char")?.reserved_quantity).toBe(1);
    expect(fake.tables.inventory_items.find((row) => row.id === "inv-pika")?.quantity).toBe(5);
    expect(fake.tables.inventory_items.find((row) => row.id === "inv-pika")?.reserved_quantity).toBe(0);
  });

  it("moves a batch to picked automatically when all confirmed quantities are complete", async () => {
    const fake = setup();
    const created = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix"],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: created.pickList.id,
      input: { action: "start_picking" },
    });
    const item = fake.tables.pick_list_items.find(
      (row) => row.pick_list_id === created.pickList.id
    )!;
    const confirmed = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: created.pickList.id,
      input: {
        action: "confirm_quantities",
        items: [{ itemId: String(item.id), quantityPicked: 1 }],
      },
    });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      expect(confirmed.listStatus).toBe("picked");
      expect(confirmed.shortages).toBe(0);
    }
    expect(fake.tables.pick_lists.find((row) => row.id === created.pickList.id)?.status).toBe("picked");
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.picking_status).toBe("picked");
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.order_status).toBe("awaiting_fulfillment");
  });

  it("does not allow packing before the batch is marked picked", async () => {
    const fake = setup();
    const pickList = await createForTwo(fake);
    const packed = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: pickList.id,
      input: { action: "mark_packed" },
    });
    expect(packed.ok).toBe(false);
    if (!packed.ok) {
      expect(packed.status).toBe(409);
      expect(packed.error).toContain("picked before packing");
    }
  });

  it("printing and reprinting never change picking status, even with a legacy startPicking flag", async () => {
    const fake = setup();
    const printOnly = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix"],
    });
    expect(printOnly.ok).toBe(true);
    if (!printOnly.ok) return;

    const printed = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: printOnly.pickList.id,
      input: { action: "register_print" },
    });
    expect(printed.ok).toBe(true);
    if (printed.ok) {
      expect(printed.listStatus).toBe("ready");
      expect(printed.printCount).toBe(1);
    }

    const reprinted = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: printOnly.pickList.id,
      input: { action: "register_print" },
    });
    expect(reprinted.ok && reprinted.printCount).toBe(2);

    // Old clients can still send this field. It must be ignored.
    const legacyStart = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: printOnly.pickList.id,
      input: { action: "register_print", startPicking: true } as never,
    });
    expect(legacyStart.ok).toBe(true);
    if (legacyStart.ok) {
      expect(legacyStart.listStatus).toBe("ready");
      expect(legacyStart.printCount).toBe(3);
    }

    const list = fake.tables.pick_lists.find((row) => row.id === printOnly.pickList.id);
    expect(list?.status).toBe("ready");
    expect(list?.started_at ?? null).toBeNull();
    const order = fake.tables.orders.find((row) => row.id === "order-wix");
    expect(order?.picking_status).toBe("ready");
    expect(order?.order_status).toBe("awaiting_fulfillment");
    expect(order?.fulfillment_status).toBe("unfulfilled");
    const item = fake.tables.pick_list_items.find(
      (row) => row.pick_list_id === printOnly.pickList.id
    );
    expect(item?.quantity_picked).toBe(0);
    expect(item?.is_picked).toBe(false);
    expect(fake.tables.pick_batch_events.some((row) => row.action === "start_picking")).toBe(false);
    const printEvents = fake.tables.pick_batch_events.filter(
      (row) => row.action === "register_print"
    );
    expect(printEvents).toHaveLength(3);
    expect(printEvents.every((row) => row.performed_by === USER)).toBe(true);
    expect(
      printEvents.every(
        (row) =>
          (row.details as Record<string, unknown>).startedPicking === false &&
          (row.details as Record<string, unknown>).initiatedBy === USER &&
          (row.details as Record<string, unknown>).initiatedByType === "user"
      )
    ).toBe(true);
  });

  it("opening and refreshing the Orders page only reads pick batches and never starts picking", async () => {
    const fake = setup();
    const created = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix"],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const firstLoad = await loadPickLists(fake.client as never, BIZ);
    expect(firstLoad.error).toBeNull();
    expect(firstLoad.pickLists).toHaveLength(1);
    expect(firstLoad.pickLists[0].id).toBe(created.pickList.id);
    expect(firstLoad.pickLists[0].status).toBe("ready");

    // Refresh the page and view the batch again.
    const secondLoad = await loadPickLists(fake.client as never, BIZ);
    expect(secondLoad.error).toBeNull();
    expect(secondLoad.pickLists[0].status).toBe("ready");

    const list = fake.tables.pick_lists.find((row) => row.id === created.pickList.id);
    expect(list?.status).toBe("ready");
    expect(list?.started_at ?? null).toBeNull();
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.picking_status).toBe("ready");
    expect(fake.tables.pick_batch_events.some((row) => row.action === "start_picking")).toBe(false);
  });

  it("starting picking requires an explicit action, records the initiating user, and ignores repeated requests", async () => {
    const fake = setup();
    const created = await createPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      orderIds: ["order-wix"],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const [first, second] = await Promise.all([
      transitionPickList(fake.client as never, {
        businessId: BIZ,
        userId: USER,
        pickListId: created.pickList.id,
        input: { action: "start_picking" },
      }),
      transitionPickList(fake.client as never, {
        businessId: BIZ,
        userId: USER,
        pickListId: created.pickList.id,
        input: { action: "start_picking" },
      }),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    const repeated = await transitionPickList(fake.client as never, {
      businessId: BIZ,
      userId: USER,
      pickListId: created.pickList.id,
      input: { action: "start_picking" },
    });
    expect(repeated.ok).toBe(true);
    if (repeated.ok) expect(repeated.listStatus).toBe("picking");

    const list = fake.tables.pick_lists.find((row) => row.id === created.pickList.id);
    expect(list?.status).toBe("picking");
    expect(list?.started_at).toBeTruthy();
    const startEvents = fake.tables.pick_batch_events.filter(
      (row) => row.action === "start_picking"
    );
    expect(startEvents).toHaveLength(1);
    expect(startEvents[0].performed_by).toBe(USER);
    const details = startEvents[0].details as Record<string, unknown>;
    expect(details.initiatedBy).toBe(USER);
    expect(details.initiatedByType).toBe("user");
    expect(details.trigger).toBe("explicit_action");
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.picking_status).toBe("picking");
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.order_status).toBe(
      "awaiting_fulfillment"
    );
    expect(fake.tables.orders.find((row) => row.id === "order-wix")?.fulfillment_status).toBe(
      "unfulfilled"
    );
  });

  it("flags legacy duplicate active batches without deleting them", async () => {
    const fake = setup({
      pick_lists: [
        {
          id: "pl-old",
          business_id: BIZ,
          name: "Pick List — Order 10001",
          list_type: "individual",
          status: "open",
          batch_number: "PL-20261223-001",
          created_at: "2026-12-23T16:31:00.000Z",
        },
        {
          id: "pl-new",
          business_id: BIZ,
          name: "Pick List — Order 10001",
          list_type: "individual",
          status: "open",
          batch_number: "PL-20261223-002",
          created_at: "2026-12-23T16:32:00.000Z",
        },
      ],
      pick_list_items: [
        orderItemFixture({
          id: "pli-old",
          pick_list_id: "pl-old",
          order_item_id: "oi-wix",
          quantity_required: 1,
          quantity_picked: 0,
          is_picked: false,
          location_path: "Warehouse / Shelf A",
        }),
        orderItemFixture({
          id: "pli-new",
          pick_list_id: "pl-new",
          order_item_id: "oi-wix",
          quantity_required: 1,
          quantity_picked: 0,
          is_picked: false,
          location_path: "Warehouse / Shelf A",
        }),
      ],
      pick_batch_orders: [
        {
          id: "pbo-old",
          business_id: BIZ,
          pick_list_id: "pl-old",
          order_id: "order-wix",
          is_active: true,
        },
        {
          id: "pbo-new",
          business_id: BIZ,
          pick_list_id: "pl-new",
          order_id: "order-wix",
          is_active: false,
          deactivated_reason: "duplicate_active_order",
          superseded_by_pick_list_id: "pl-old",
        },
      ],
    });
    const { pickLists } = await loadPickLists(fake.client as never, BIZ);
    expect(pickLists).toHaveLength(2);
    const oldBatch = pickLists.find((row) => row.id === "pl-old");
    const newBatch = pickLists.find((row) => row.id === "pl-new");
    expect(oldBatch?.is_duplicate).toBe(false);
    expect(newBatch?.is_duplicate).toBe(true);
    expect(newBatch?.duplicate_of).toBe("pl-old");
    expect(fake.tables.pick_lists).toHaveLength(2);
  });

  it("loads print-ready batch data with set, condition, SKU, order, marketplace, and resolved location", async () => {
    const fake = setup();
    const created = await createForTwo(fake);
    const { pickLists, error } = await loadPickLists(fake.client as never, BIZ, {
      pickListId: created.id,
    });
    expect(error).toBeNull();
    expect(pickLists).toHaveLength(1);
    const items = pickLists[0].items ?? [];
    expect(items).toHaveLength(2);
    const wix = items.find((item) => item.order?.external_order_id === "WIX-1001");
    expect(wix?.order?.order_number).toBe("10001");
    expect(wix?.order?.marketplace).toBe("wix");
    expect(wix?.inventory_item?.set_name).toBe("Base Set");
    expect(wix?.inventory_item?.condition).toBe("near_mint");
    expect(wix?.inventory_item?.sku).toBe("DL-POK-80D673");
    expect(wix?.order_item?.card_name).toBe("Charizard");
    expect(wix?.quantity_required).toBe(1);
    expect(wix?.location_path).toBe("Warehouse / Shelf A");
    expect(pickLists[0].batch_number).toMatch(/^PL-/);
  });
});

describe("marketplace payment status normalization", () => {
  it("stores normalized payment status for Wix, Shopify, Square, and eBay payloads", () => {
    const wix = normalizeWixOrder({
      id: "wix-1",
      paymentStatus: "NOT_PAID",
      purchasedDate: "2026-12-20T10:00:00.000Z",
      lineItems: [{ id: "l1", quantity: 1, price: { amount: 5.35 }, physicalProperties: { sku: "DL-POK-80D673" } }],
      priceSummary: { total: { amount: 5.35, currency: "CAD" } },
    });
    expect(wix.paymentStatus).toBe("unpaid");

    const shopify = normalizeShopifyOrder({
      id: 1,
      name: "#1001",
      financial_status: "paid",
      created_at: "2026-12-20T10:00:00.000Z",
      currency: "USD",
      total_price: "10.00",
      line_items: [{ id: "l1", sku: "SKU-1", title: "Card", quantity: 1, price: "10.00" }],
    });
    expect(shopify.paymentStatus).toBe("paid");

    const square = normalizeSquareOrder({
      id: "sq-1",
      state: "COMPLETED",
      created_at: "2026-12-20T10:00:00.000Z",
      tenders: [{ id: "t1" }],
      total_money: { amount: 1000, currency: "USD" },
      line_items: [{ uid: "l1", name: "Card", quantity: "1", base_price_money: { amount: 1000, currency: "USD" } }],
    });
    expect(square.paymentStatus).toBe("paid");

    const ebay = normalizeEbayOrder({
      orderId: "eb-1",
      orderPaymentStatus: "PAID",
      creationDate: "2026-12-20T10:00:00.000Z",
      pricingSummary: { total: { value: "12.00", currency: "USD" } },
      lineItems: [{ lineItemId: "l1", sku: "SKU-1", title: "Card", quantity: 1, lineItemCost: { value: "12.00", currency: "USD" } }],
    });
    expect(ebay.paymentStatus).toBe("paid");
  });
});
