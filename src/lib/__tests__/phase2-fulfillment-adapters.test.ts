import { describe, expect, it, vi } from "vitest";
import {
  isMarketplaceFulfillmentSupported,
  submitEbayFulfillment,
  submitShopifyFulfillment,
} from "@/lib/marketplaces/fulfillment";

function responseJson(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => JSON.stringify(data),
  } as unknown as Response;
}

describe("Phase 2 fulfillment adapters", () => {
  it("marks only eBay and Shopify as supported for automatic fulfillment", () => {
    expect(isMarketplaceFulfillmentSupported("ebay")).toBe(true);
    expect(isMarketplaceFulfillmentSupported("Shopify")).toBe(true);
    expect(isMarketplaceFulfillmentSupported("square")).toBe(false);
    expect(isMarketplaceFulfillmentSupported("wix")).toBe(false);
    expect(isMarketplaceFulfillmentSupported("woocommerce")).toBe(false);
    expect(isMarketplaceFulfillmentSupported("whatnot")).toBe(false);
    expect(isMarketplaceFulfillmentSupported(null)).toBe(false);
  });

  it("sends eBay shipping fulfillment with line items, carrier, and tracking", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        responseJson({
          lineItems: [
            { lineItemId: "LINE-1", quantity: 2 },
            { lineItemId: "LINE-2", quantity: 1 },
          ],
        })
      )
      .mockResolvedValueOnce(
        responseJson({ fulfillmentId: "FUL-1", orderId: "EBAY-ORDER" }, 201)
      );

    const result = await submitEbayFulfillment({
      accessToken: "token-1",
      externalOrderId: "12-34567-89012",
      carrier: "USPS",
      trackingNumber: "9400111899223344556677",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ ok: true, providerFulfillmentId: "FUL-1" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const getUrl = String(fetchImpl.mock.calls[0][0]);
    expect(getUrl).toContain("/sell/fulfillment/v1/order/12-34567-89012");
    const postUrl = String(fetchImpl.mock.calls[1][0]);
    expect(postUrl).toContain(
      "/sell/fulfillment/v1/order/12-34567-89012/shipping_fulfillment"
    );
    const postInit = fetchImpl.mock.calls[1][1] as RequestInit;
    const body = JSON.parse(String(postInit.body));
    expect(body).toMatchObject({
      lineItems: [
        { lineItemId: "LINE-1", quantity: 2 },
        { lineItemId: "LINE-2", quantity: 1 },
      ],
      shippingCarrierCode: "USPS",
      trackingNumber: "9400111899223344556677",
    });
    expect(typeof body.shippedDate).toBe("string");
  });

  it("returns a retryable failure when eBay rejects fulfillment", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        responseJson({ lineItems: [{ lineItemId: "LINE-1", quantity: 1 }] })
      )
      .mockResolvedValueOnce(
        responseJson(
          {
            errors: [
              {
                errorId: 25002,
                message: "Internal server error",
                longMessage: "Internal server error",
              },
            ],
          },
          503
        )
      );

    const result = await submitEbayFulfillment({
      accessToken: "token-1",
      externalOrderId: "ORDER-1",
      carrier: "USPS",
      trackingNumber: "TRACK-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("eBay");
    expect(result.retryable).toBe(true);
  });

  it("queries Shopify fulfillment orders and creates fulfillment with tracking", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        responseJson({
          data: {
            order: {
              id: "gid://shopify/Order/123",
              fulfillmentOrders: {
                nodes: [
                  {
                    id: "gid://shopify/FulfillmentOrder/1",
                    status: "OPEN",
                    lineItems: {
                      nodes: [
                        {
                          id: "gid://shopify/FulfillmentOrderLineItem/1",
                          remainingQuantity: 2,
                        },
                        {
                          id: "gid://shopify/FulfillmentOrderLineItem/2",
                          remainingQuantity: 0,
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        })
      )
      .mockResolvedValueOnce(
        responseJson({
          data: {
            fulfillmentCreate: {
              fulfillment: {
                id: "gid://shopify/Fulfillment/9",
                status: "SUCCESS",
              },
              userErrors: [],
            },
          },
        })
      );

    const result = await submitShopifyFulfillment({
      shopDomain: "test.myshopify.com",
      accessToken: "shop-token",
      externalOrderId: "#1001",
      rawPayload: { id: "gid://shopify/Order/123" },
      carrier: "USPS",
      trackingNumber: "TRACK-9",
      trackingUrl: "https://track.example.com/TRACK-9",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({
      ok: true,
      providerFulfillmentId: "gid://shopify/Fulfillment/9",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const queryBody = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(queryBody.variables).toEqual({ orderId: "gid://shopify/Order/123" });
    expect(queryBody.query).toContain("fulfillmentOrders");
    const mutationBody = JSON.parse(String(fetchImpl.mock.calls[1][1]?.body));
    expect(mutationBody.variables.fulfillment).toEqual({
      notifyCustomer: false,
      trackingInfo: {
        company: "USPS",
        number: "TRACK-9",
        url: "https://track.example.com/TRACK-9",
      },
      lineItemsByFulfillmentOrder: [
        {
          fulfillmentOrderId: "gid://shopify/FulfillmentOrder/1",
          fulfillmentOrderLineItems: [
            {
              id: "gid://shopify/FulfillmentOrderLineItem/1",
              quantity: 2,
            },
          ],
        },
      ],
    });
  });

  it("reports Shopify fulfillment errors without claiming confirmation", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        responseJson({
          data: {
            order: {
              id: "gid://shopify/Order/55",
              fulfillmentOrders: {
                nodes: [
                  {
                    id: "gid://shopify/FulfillmentOrder/5",
                    status: "OPEN",
                    lineItems: {
                      nodes: [
                        {
                          id: "gid://shopify/FulfillmentOrderLineItem/5",
                          remainingQuantity: 1,
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        })
      )
      .mockResolvedValueOnce(
        responseJson({
          data: {
            fulfillmentCreate: {
              fulfillment: null,
              userErrors: [
                { field: ["fulfillment"], message: "Fulfillment could not be created." },
              ],
            },
          },
        })
      );

    const result = await submitShopifyFulfillment({
      shopDomain: "test.myshopify.com",
      accessToken: "shop-token",
      externalOrderId: "#55",
      rawPayload: { id: "gid://shopify/Order/55" },
      carrier: "UPS",
      trackingNumber: "1Z999",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Fulfillment could not be created");
  });
});
