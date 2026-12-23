import { describe, expect, it } from "vitest";
import {
  buildListingLimitStatus,
  formatListingLimitsSummary,
  getListingLimitBlockMessage,
  getListingLimitWindowStart,
  normalizeListingLimits,
  parseListingLimits,
} from "@/lib/marketplaces/listing-limits";

describe("Marketplace listing limits", () => {
  it("normalizes limit values and rejects non-positive or invalid numbers", () => {
    expect(
      normalizeListingLimits({
        day: "5",
        week: 0,
        month: -10,
      })
    ).toEqual({ day: 5, week: null, month: null });

    expect(normalizeListingLimits({ day: "abc", week: 2.9, month: "" })).toEqual({
      day: null,
      week: 2,
      month: null,
    });

    expect(parseListingLimits({ listingLimits: { day: 1, month: 100 } })).toEqual(
      { day: 1, week: null, month: 100 }
    );
    expect(formatListingLimitsSummary({ day: 1, week: null, month: 100 })).toBe(
      "1/day · 100/month"
    );
    expect(formatListingLimitsSummary({ day: null, week: null, month: null })).toBe(
      "No listing limits"
    );
  });

  it("calculates UTC day, Monday week, and calendar month window starts", () => {
    const now = new Date("2026-12-20T15:30:00.000Z"); // Sunday
    expect(getListingLimitWindowStart("day", now).toISOString()).toBe(
      "2026-12-20T00:00:00.000Z"
    );
    expect(getListingLimitWindowStart("week", now).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z"
    );
    expect(getListingLimitWindowStart("month", now).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z"
    );
  });

  it("counts sends per window and finds the tightest remaining limit", () => {
    const now = new Date("2026-12-20T15:30:00.000Z"); // Sunday
    const todayStart = getListingLimitWindowStart("day", now).getTime();
    const twoDaysAgo = new Date(todayStart - 2 * 24 * 60 * 60 * 1000).toISOString();
    const tenDaysAgo = new Date(todayStart - 10 * 24 * 60 * 60 * 1000).toISOString();

    const status = buildListingLimitStatus(
      {
        id: "conn-1",
        provider: "ebay",
        region: "US",
        account_identifier: "seller",
        shop_domain: null,
        settings: { listingLimits: { day: 2, week: 5, month: 10 } },
      },
      [
        { started_at: now.toISOString(), items_processed: 1 },
        { started_at: twoDaysAgo, items_processed: 2 },
        { started_at: tenDaysAgo, items_processed: 4 },
      ],
      now
    );

    expect(status.usage).toEqual({ day: 1, week: 3, month: 7 });
    expect(status.remaining).toEqual({ day: 1, week: 2, month: 3 });
    expect(status.effectiveRemaining).toBe(1);
    expect(status.blockedWindows).toEqual([]);

    const blocked = buildListingLimitStatus(
      {
        id: "conn-2",
        provider: "ebay",
        region: "US",
        account_identifier: null,
        shop_domain: null,
        settings: { listingLimits: { day: 1, week: null, month: 10 } },
      },
      [{ started_at: now.toISOString(), items_processed: 1 }],
      now
    );
    expect(blocked.effectiveRemaining).toBe(0);
    expect(blocked.blockedWindows).toEqual(["day"]);
    expect(getListingLimitBlockMessage(blocked, "eBay")).toContain(
      "Listing limit reached for eBay"
    );
  });
});
