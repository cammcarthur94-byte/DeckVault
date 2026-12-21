import { describe, expect, it } from "vitest";
import {
  checkAvailableStockForOrder,
  computeStockTransition,
  exportPickListToCsv,
  sortPickListByLocation,
} from "@/lib/orders/helpers";

describe("Phase 6: Order Stock Allocation & Fulfillment Safeguards", () => {
  it("prevents ordering more than available unreserved stock", () => {
    expect(
      checkAvailableStockForOrder({
        quantity: 5,
        reservedQuantity: 3,
        requestedQuantity: 2,
      }).allowed
    ).toBe(true);

    const blocked = checkAvailableStockForOrder({
      quantity: 5,
      reservedQuantity: 3,
      requestedQuantity: 3,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.available).toBe(2);
  });

  it("deducts stock and clears reservation once on transition to shipped, never twice", () => {
    const firstShip = computeStockTransition({
      currentQuantity: 5,
      currentReserved: 2,
      itemQuantity: 2,
      previousStatus: "picking",
      nextStatus: "shipped",
    });
    expect(firstShip).toEqual({
      nextQuantity: 3,
      nextReserved: 0,
      movementType: "order_fulfill",
      quantityDelta: -2,
    });

    // Moving shipped -> completed must NOT deduct stock a second time
    const alreadyShipped = computeStockTransition({
      currentQuantity: 3,
      currentReserved: 0,
      itemQuantity: 2,
      previousStatus: "shipped",
      nextStatus: "completed",
    });
    expect(alreadyShipped.movementType).toBeNull();
    expect(alreadyShipped.nextQuantity).toBe(3);
  });

  it("releases reserved stock without deducting quantity when order is canceled", () => {
    const canceled = computeStockTransition({
      currentQuantity: 5,
      currentReserved: 2,
      itemQuantity: 2,
      previousStatus: "awaiting_fulfillment",
      nextStatus: "canceled",
    });
    expect(canceled).toEqual({
      nextQuantity: 5,
      nextReserved: 0,
      movementType: "order_cancel",
      quantityDelta: 0,
    });
  });

  it("sorts pick lists by hierarchical location path and exports valid CSV", () => {
    const sorted = sortPickListByLocation([
      {
        id: "1",
        orderNumber: "ORD-2",
        sku: "SKU-B",
        cardName: "Pikachu",
        cardNumber: "58/102",
        quantityRequired: 1,
        quantityPicked: 0,
        locationPath: "Warehouse 1 / Shelf B / Box 01",
        isPicked: false,
      },
      {
        id: "2",
        orderNumber: "ORD-1",
        sku: "SKU-A",
        cardName: "Charizard",
        cardNumber: "4/102",
        quantityRequired: 1,
        quantityPicked: 1,
        locationPath: "Warehouse 1 / Shelf A / Box 01",
        isPicked: true,
      },
      {
        id: "3",
        orderNumber: "ORD-3",
        sku: "SKU-C",
        cardName: "Mewtwo",
        cardNumber: "10/102",
        quantityRequired: 2,
        quantityPicked: 0,
        locationPath: null,
        isPicked: false,
      },
    ]);

    expect(sorted[0].sku).toBe("SKU-A");
    expect(sorted[1].sku).toBe("SKU-B");
    expect(sorted[2].sku).toBe("SKU-C");

    const csv = exportPickListToCsv(sorted);
    expect(csv).toContain("Location,OrderNumber,SKU,CardName");
    expect(csv).toContain("Warehouse 1 / Shelf A / Box 01,ORD-1,SKU-A,Charizard,4/102,1,1,YES");
    expect(csv).toContain("Unassigned,ORD-3,SKU-C,Mewtwo");
  });
});
