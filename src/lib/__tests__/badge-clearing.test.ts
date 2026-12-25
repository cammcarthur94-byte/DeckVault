import { describe, expect, it } from "vitest";
import {
  getRemainingBadgeCount,
  lowerClearedBadgeBaselines,
  sanitizeClearedBadgeBaselines,
} from "@/lib/navigation/badge-clearing";

describe("badge clearing helpers", () => {
  it("hides cleared counts and shows only newer issues", () => {
    expect(getRemainingBadgeCount(80, 80)).toBe(0);
    expect(getRemainingBadgeCount(80, undefined)).toBe(80);
    expect(getRemainingBadgeCount(83, 80)).toBe(3);
    expect(getRemainingBadgeCount(70, 80)).toBe(0);
    expect(getRemainingBadgeCount(0, 80)).toBe(0);
    expect(getRemainingBadgeCount(-5, 10)).toBe(0);
  });

  it("keeps only known badge keys with positive whole numbers", () => {
    expect(
      sanitizeClearedBadgeBaselines({
        scans: 80,
        cleanup: "2",
        orders: -3,
        marketplaces: "nope",
        unknown: 9,
      })
    ).toEqual({ scans: 80, cleanup: 2 });
    expect(sanitizeClearedBadgeBaselines(null)).toEqual({});
  });

  it("lowers cleared baselines when open counts drop", () => {
    const lowered = lowerClearedBadgeBaselines(
      { scans: 80, cleanup: 2, orders: 3 },
      { scans: 75, cleanup: 0, orders: 3, listings: 0, marketplaces: 0 }
    );
    expect(lowered.changed).toBe(true);
    expect(lowered.baselines).toEqual({ scans: 75, orders: 3 });
    expect(getRemainingBadgeCount(76, lowered.baselines.scans)).toBe(1);
    expect(getRemainingBadgeCount(1, lowered.baselines.cleanup)).toBe(1);

    const unchanged = lowerClearedBadgeBaselines(lowered.baselines, {
      scans: 75,
      cleanup: 1,
      orders: 4,
      listings: 0,
      marketplaces: 0,
    });
    expect(unchanged.changed).toBe(false);
    expect(unchanged.baselines).toEqual(lowered.baselines);
  });
});
