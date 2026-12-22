import { describe, expect, it } from "vitest";
import {
  computeSmartLocationSuggestion,
  incrementLocationName,
} from "@/lib/scanning/location-suggestions";
import type { InventoryLocationOption } from "@/components/scanning/types";

describe("location-suggestions", () => {
  it("increments zero-padded and hyphenated sequential location names", () => {
    expect(incrementLocationName("Box A 01")).toBe("Box A 02");
    expect(incrementLocationName("Box A, Section 01")).toBe("Box A, Section 02");
    expect(incrementLocationName("Box A-09")).toBe("Box A-10");
    expect(incrementLocationName("Shelf 1 Row 2")).toBe("Shelf 1 Row 3");
    expect(incrementLocationName("Main Binder")).toBe("Main Binder 02");
  });

  it("matches an existing next sequential location when present", () => {
    const locations: InventoryLocationOption[] = [
      { id: "loc-1", name: "Box A 01", path: "Box A 01", code: "BOX-A-01", location_type: "box" },
      { id: "loc-2", name: "Box A 02", path: "Box A 02", code: "BOX-A-02", location_type: "box" },
    ];

    const suggestion = computeSmartLocationSuggestion(locations, "Box A 01");
    expect(suggestion).not.toBeNull();
    expect(suggestion?.suggestedName).toBe("Box A 02");
    expect(suggestion?.existingLocation?.id).toBe("loc-2");
    expect(suggestion?.suggestedType).toBe("box");
  });

  it("proposes creating a new sequential location when next slot does not exist", () => {
    const locations: InventoryLocationOption[] = [
      {
        id: "loc-1",
        name: "Box A, Section 01",
        path: "Box A, Section 01",
        code: "BOX-A-S01",
        location_type: "box",
      },
    ];

    const suggestion = computeSmartLocationSuggestion(
      locations,
      "Box A, Section 01"
    );
    expect(suggestion).not.toBeNull();
    expect(suggestion?.suggestedName).toBe("Box A, Section 02");
    expect(suggestion?.existingLocation).toBeNull();
  });
});
