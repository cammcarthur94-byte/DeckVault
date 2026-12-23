import { withExponentialBackoff } from "@/lib/reliability/retry";
import {
  getEbayConfig,
  getEbayMarketplaceInfo,
  getEbayOAuthScopes,
} from "@/lib/marketplaces/ebay";
import type {
  EbayFulfillmentPolicyDetails,
  EbayPaymentPolicyDetails,
  EbayPolicyType,
  EbayReturnPolicyDetails,
} from "@/lib/marketplaces/types";

export type FetchLike = typeof fetch;

export interface EbayTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  token_type: string;
}

export interface EbayApiError {
  status: number;
  code?: string;
  message: string;
  isAuthRevoked?: boolean;
  isBusinessPolicyNotOptedIn?: boolean;
  raw?: unknown;
}

export interface EbayApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: EbayApiError;
}

function parseEbayErrorPayload(status: number, bodyText: string): EbayApiError {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = bodyText;
  }

  const obj = parsed as {
    error?: string;
    error_description?: string;
    errors?: Array<{
      errorId?: number;
      domain?: string;
      message?: string;
      longMessage?: string;
    }>;
  } | null;

  const firstErr = obj?.errors?.[0];
  const msg =
    firstErr?.longMessage ||
    firstErr?.message ||
    obj?.error_description ||
    obj?.error ||
    (typeof parsed === "string" && parsed.trim() ? parsed.slice(0, 240) : `eBay API HTTP ${status}`);

  const lower = msg.toLowerCase();
  const isAuthRevoked =
    status === 401 ||
    obj?.error === "invalid_grant" ||
    lower.includes("invalid_grant") ||
    lower.includes("token expired") ||
    lower.includes("revoked") ||
    lower.includes("invalid access token");

  const isBusinessPolicyNotOptedIn =
    firstErr?.errorId === 20403 ||
    lower.includes("not eligible for business policy") ||
    lower.includes("not opted in to business policies") ||
    lower.includes("business policy");

  return {
    status,
    code: firstErr?.errorId ? String(firstErr.errorId) : obj?.error,
    message: msg,
    isAuthRevoked,
    isBusinessPolicyNotOptedIn,
    raw: parsed,
  };
}

export async function ebayApiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "DELETE";
    accessToken: string;
    marketplaceId?: string;
    body?: unknown;
    fetchImpl?: FetchLike;
  }
): Promise<EbayApiResult<T>> {
  const cfg = getEbayConfig();
  const url = path.startsWith("http") ? path : `${cfg.apiBaseUrl}${path}`;
  const fetchFn = options.fetchImpl ?? fetch;
  const mp = getEbayMarketplaceInfo(options.marketplaceId);

  try {
    return await withExponentialBackoff(
      async () => {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${options.accessToken}`,
          Accept: "application/json",
          "Accept-Language": mp.contentLanguage,
          "Content-Language": mp.contentLanguage,
        };
        if (options.marketplaceId) {
          headers["X-EBAY-C-MARKETPLACE-ID"] = mp.marketplaceId;
        }
        if (options.body !== undefined) {
          headers["Content-Type"] = "application/json";
        }

        const res = await fetchFn(url, {
          method: options.method ?? "GET",
          headers,
          body:
            options.body !== undefined ? JSON.stringify(options.body) : undefined,
          cache: "no-store",
        });

        // Retry transient 429 or 5xx responses
        if (res.status === 429 || res.status >= 500) {
          throw new Error(`eBay API transient HTTP ${res.status}`);
        }

        const text = await res.text();
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error: parseEbayErrorPayload(res.status, text),
          };
        }

        if (!text.trim()) {
          return { ok: true, status: res.status, data: {} as T };
        }

        return {
          ok: true,
          status: res.status,
          data: JSON.parse(text) as T,
        };
      },
      { maxAttempts: 3, baseDelayMs: 300 }
    );
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: {
        status: 0,
        message: err instanceof Error ? err.message : "Network error contacting eBay API",
      },
    };
  }
}

export async function exchangeEbayAuthorizationCode(
  code: string,
  fetchImpl: FetchLike = fetch
): Promise<EbayApiResult<EbayTokenResponse>> {
  const cfg = getEbayConfig();
  const clientSecret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!cfg.isConfigured || !cfg.clientId || !clientSecret || !cfg.ruName) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message:
          "eBay OAuth credentials are not configured on this server (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, EBAY_RU_NAME).",
      },
    };
  }

  const basicAuth = Buffer.from(`${cfg.clientId}:${clientSecret}`).toString(
    "base64"
  );

  const res = await fetchImpl(`${cfg.apiBaseUrl}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.ruName,
    }),
    cache: "no-store",
  });

  const text = await res.text();
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: parseEbayErrorPayload(res.status, text),
    };
  }

  return {
    ok: true,
    status: res.status,
    data: JSON.parse(text) as EbayTokenResponse,
  };
}

export async function refreshEbayAccessToken(
  refreshToken: string,
  fetchImpl: FetchLike = fetch
): Promise<EbayApiResult<EbayTokenResponse>> {
  const cfg = getEbayConfig();
  const clientSecret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!cfg.isConfigured || !cfg.clientId || !clientSecret) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message: "eBay OAuth credentials are not configured.",
      },
    };
  }

  const basicAuth = Buffer.from(`${cfg.clientId}:${clientSecret}`).toString(
    "base64"
  );

  const res = await fetchImpl(`${cfg.apiBaseUrl}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      scope: getEbayOAuthScopes(),
    }),
    cache: "no-store",
  });

  const text = await res.text();
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: parseEbayErrorPayload(res.status, text),
    };
  }

  return {
    ok: true,
    status: res.status,
    data: JSON.parse(text) as EbayTokenResponse,
  };
}

export interface EbaySellerIdentity {
  userId?: string;
  username?: string;
  accountType?: string;
  registrationMarketplaceId?: string;
}

export async function fetchEbaySellerIdentity(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<EbayApiResult<EbaySellerIdentity>> {
  const cfg = getEbayConfig();
  // Commerce Identity API uses apiz.ebay.com (production) or apiz.sandbox.ebay.com (sandbox)
  const identityBase =
    cfg.environment === "production"
      ? "https://apiz.ebay.com"
      : "https://apiz.sandbox.ebay.com";
  return ebayApiRequest<EbaySellerIdentity>(
    `${identityBase}/commerce/identity/v1/user/`,
    {
      accessToken,
      fetchImpl,
    }
  );
}

// ============================================================================
// OFFICIAL EBAY ACCOUNT API: FULFILLMENT, RETURN, AND PAYMENT POLICIES
// ============================================================================

export interface NormalizedEbayPolicy {
  policyType: EbayPolicyType;
  policyId: string;
  marketplaceId: string;
  name: string;
  description: string | null;
  categoryTypes: Array<{ name: string; default?: boolean }>;
  policyDetails:
    | EbayFulfillmentPolicyDetails
    | EbayReturnPolicyDetails
    | EbayPaymentPolicyDetails;
  rawPayload: Record<string, unknown>;
}

interface RawFulfillmentPolicy {
  fulfillmentPolicyId: string;
  name: string;
  description?: string;
  marketplaceId: string;
  categoryTypes?: Array<{ name: string; default?: boolean }>;
  handlingTime?: { value?: number; unit?: string };
  globalShipping?: boolean;
  pickupDropOff?: boolean;
  shipToLocations?: {
    regionIncluded?: Array<{ regionName?: string }>;
    regionExcluded?: Array<{ regionName?: string }>;
  };
  shippingOptions?: Array<{
    optionType?: string;
    shippingServices?: Array<{
      shippingCarrierCode?: string;
      shippingServiceCode?: string;
      shippingCost?: { value?: string; currency?: string };
      additionalShippingCost?: { value?: string; currency?: string };
      freeShipping?: boolean;
      shipToLocations?: {
        regionIncluded?: Array<{ regionName?: string }>;
      };
    }>;
  }>;
}

interface RawReturnPolicy {
  returnPolicyId: string;
  name: string;
  description?: string;
  marketplaceId: string;
  categoryTypes?: Array<{ name: string; default?: boolean }>;
  returnsAccepted?: boolean;
  returnPeriod?: { value?: number; unit?: string };
  returnShippingCostPayer?: string;
  refundMethod?: string;
  returnInstructions?: string;
  internationalOverride?: {
    returnsAccepted?: boolean;
    returnPeriod?: { value?: number; unit?: string };
    returnShippingCostPayer?: string;
  };
}

interface RawPaymentPolicy {
  paymentPolicyId: string;
  name: string;
  description?: string;
  marketplaceId: string;
  categoryTypes?: Array<{ name: string; default?: boolean }>;
  immediatePay?: boolean;
  paymentInstructions?: string;
  paymentMethods?: Array<{
    paymentMethodType: string;
    brands?: string[];
  }>;
}

export function normalizeFulfillmentPolicy(
  raw: RawFulfillmentPolicy
): NormalizedEbayPolicy {
  const domesticServices: EbayFulfillmentPolicyDetails["domesticServices"] = [];
  const internationalServices: EbayFulfillmentPolicyDetails["internationalServices"] =
    [];

  for (const opt of raw.shippingOptions ?? []) {
    const isIntl = opt.optionType === "INTERNATIONAL";
    for (const svc of opt.shippingServices ?? []) {
      if (isIntl) {
        internationalServices.push({
          carrier: svc.shippingCarrierCode ?? null,
          serviceCode: svc.shippingServiceCode ?? "INTERNATIONAL",
          cost: svc.shippingCost?.value ?? null,
          currency: svc.shippingCost?.currency ?? null,
          shipToRegions: (svc.shipToLocations?.regionIncluded ?? [])
            .map((r) => r.regionName)
            .filter((n): n is string => Boolean(n)),
        });
      } else {
        domesticServices.push({
          carrier: svc.shippingCarrierCode ?? null,
          serviceCode: svc.shippingServiceCode ?? "DOMESTIC",
          cost: svc.shippingCost?.value ?? null,
          additionalCost: svc.additionalShippingCost?.value ?? null,
          currency: svc.shippingCost?.currency ?? null,
          freeShipping: Boolean(svc.freeShipping),
        });
      }
    }
  }

  return {
    policyType: "fulfillment",
    policyId: raw.fulfillmentPolicyId,
    marketplaceId: raw.marketplaceId,
    name: raw.name,
    description: raw.description ?? null,
    categoryTypes: raw.categoryTypes ?? [],
    policyDetails: {
      handlingTimeDays: raw.handlingTime?.value ?? null,
      handlingTimeUnit: raw.handlingTime?.unit ?? null,
      domesticServices,
      internationalServices,
      shipToIncluded: (raw.shipToLocations?.regionIncluded ?? [])
        .map((r) => r.regionName)
        .filter((n): n is string => Boolean(n)),
      shipToExcluded: (raw.shipToLocations?.regionExcluded ?? [])
        .map((r) => r.regionName)
        .filter((n): n is string => Boolean(n)),
      globalShipping: Boolean(raw.globalShipping),
      pickupDropOff: Boolean(raw.pickupDropOff),
    },
    rawPayload: raw as unknown as Record<string, unknown>,
  };
}

export function normalizeReturnPolicy(
  raw: RawReturnPolicy
): NormalizedEbayPolicy {
  return {
    policyType: "return",
    policyId: raw.returnPolicyId,
    marketplaceId: raw.marketplaceId,
    name: raw.name,
    description: raw.description ?? null,
    categoryTypes: raw.categoryTypes ?? [],
    policyDetails: {
      returnsAccepted: Boolean(raw.returnsAccepted),
      returnPeriodValue: raw.returnPeriod?.value ?? null,
      returnPeriodUnit: raw.returnPeriod?.unit ?? null,
      returnShippingCostPayer: raw.returnShippingCostPayer ?? null,
      refundMethod: raw.refundMethod ?? null,
      returnInstructions: raw.returnInstructions ?? null,
      internationalOverride: raw.internationalOverride
        ? {
            returnsAccepted: raw.internationalOverride.returnsAccepted,
            returnPeriodValue: raw.internationalOverride.returnPeriod?.value ?? null,
            returnPeriodUnit: raw.internationalOverride.returnPeriod?.unit ?? null,
            returnShippingCostPayer:
              raw.internationalOverride.returnShippingCostPayer ?? null,
          }
        : null,
    },
    rawPayload: raw as unknown as Record<string, unknown>,
  };
}

export function normalizePaymentPolicy(
  raw: RawPaymentPolicy
): NormalizedEbayPolicy {
  return {
    policyType: "payment",
    policyId: raw.paymentPolicyId,
    marketplaceId: raw.marketplaceId,
    name: raw.name,
    description: raw.description ?? null,
    categoryTypes: raw.categoryTypes ?? [],
    policyDetails: {
      immediatePay: Boolean(raw.immediatePay),
      paymentMethods: raw.paymentMethods ?? [],
      paymentInstructions: raw.paymentInstructions ?? null,
    },
    rawPayload: raw as unknown as Record<string, unknown>,
  };
}

export async function fetchEbayPoliciesForMarketplace(
  accessToken: string,
  marketplaceId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  policies: NormalizedEbayPolicy[];
  errors: string[];
  notOptedIn?: boolean;
}> {
  const mp = getEbayMarketplaceInfo(marketplaceId).marketplaceId;
  const qs = `?marketplace_id=${encodeURIComponent(mp)}`;

  const [fulfillmentRes, returnRes, paymentRes] = await Promise.all([
    ebayApiRequest<{ fulfillmentPolicies?: RawFulfillmentPolicy[] }>(
      `/sell/account/v1/fulfillment_policy${qs}`,
      { accessToken, marketplaceId: mp, fetchImpl }
    ),
    ebayApiRequest<{ returnPolicies?: RawReturnPolicy[] }>(
      `/sell/account/v1/return_policy${qs}`,
      { accessToken, marketplaceId: mp, fetchImpl }
    ),
    ebayApiRequest<{ paymentPolicies?: RawPaymentPolicy[] }>(
      `/sell/account/v1/payment_policy${qs}`,
      { accessToken, marketplaceId: mp, fetchImpl }
    ),
  ]);

  const policies: NormalizedEbayPolicy[] = [];
  const errors: string[] = [];
  let notOptedIn = false;

  if (fulfillmentRes.ok) {
    for (const p of fulfillmentRes.data?.fulfillmentPolicies ?? []) {
      policies.push(normalizeFulfillmentPolicy(p));
    }
  } else if (fulfillmentRes.error) {
    if (fulfillmentRes.error.isBusinessPolicyNotOptedIn) notOptedIn = true;
    errors.push(`Fulfillment (${mp}): ${fulfillmentRes.error.message}`);
  }

  if (returnRes.ok) {
    for (const p of returnRes.data?.returnPolicies ?? []) {
      policies.push(normalizeReturnPolicy(p));
    }
  } else if (returnRes.error) {
    if (returnRes.error.isBusinessPolicyNotOptedIn) notOptedIn = true;
    errors.push(`Return (${mp}): ${returnRes.error.message}`);
  }

  if (paymentRes.ok) {
    for (const p of paymentRes.data?.paymentPolicies ?? []) {
      policies.push(normalizePaymentPolicy(p));
    }
  } else if (paymentRes.error) {
    if (paymentRes.error.isBusinessPolicyNotOptedIn) notOptedIn = true;
    errors.push(`Payment (${mp}): ${paymentRes.error.message}`);
  }

  return {
    ok: errors.length === 0,
    policies,
    errors,
    notOptedIn,
  };
}

export async function createOrUpdateEbayPolicy(params: {
  accessToken: string;
  policyType: EbayPolicyType;
  policyId?: string | null;
  marketplaceId: string;
  payload: Record<string, unknown>;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<NormalizedEbayPolicy>> {
  const endpointMap: Record<EbayPolicyType, string> = {
    fulfillment: "/sell/account/v1/fulfillment_policy",
    return: "/sell/account/v1/return_policy",
    payment: "/sell/account/v1/payment_policy",
  };
  const basePath = endpointMap[params.policyType];
  const isUpdate = Boolean(params.policyId?.trim());
  const path = isUpdate
    ? `${basePath}/${encodeURIComponent(params.policyId!.trim())}`
    : basePath;

  const res = await ebayApiRequest<Record<string, unknown>>(path, {
    method: isUpdate ? "PUT" : "POST",
    accessToken: params.accessToken,
    marketplaceId: params.marketplaceId,
    body: {
      ...params.payload,
      marketplaceId: getEbayMarketplaceInfo(params.marketplaceId).marketplaceId,
    },
    fetchImpl: params.fetchImpl,
  });

  if (!res.ok || !res.data) {
    return { ok: false, status: res.status, error: res.error };
  }

  let normalized: NormalizedEbayPolicy;
  if (params.policyType === "fulfillment") {
    normalized = normalizeFulfillmentPolicy(
      res.data as unknown as RawFulfillmentPolicy
    );
  } else if (params.policyType === "return") {
    normalized = normalizeReturnPolicy(res.data as unknown as RawReturnPolicy);
  } else {
    normalized = normalizePaymentPolicy(res.data as unknown as RawPaymentPolicy);
  }

  return { ok: true, status: res.status, data: normalized };
}

// ============================================================================
// OFFICIAL EBAY INVENTORY API: LOCATIONS, ITEMS, OFFERS, PUBLISH
// ============================================================================

export interface EbayInventoryLocation {
  merchantLocationKey: string;
  name?: string;
  merchantLocationStatus?: string;
  locationTypes?: string[];
  location?: {
    address?: {
      city?: string;
      stateOrProvince?: string;
      postalCode?: string;
      country?: string;
    };
  };
}

export async function createEbayInventoryLocation(params: {
  accessToken: string;
  merchantLocationKey: string;
  name: string;
  addressLine1: string;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<{ merchantLocationKey: string }>> {
  const key = params.merchantLocationKey.trim();
  const res = await ebayApiRequest<Record<string, unknown>>(
    `/sell/inventory/v1/location/${encodeURIComponent(key)}`,
    {
      method: "PUT",
      accessToken: params.accessToken,
      body: {
        name: params.name.trim(),
        merchantLocationStatus: "ACTIVE",
        locationTypes: ["WAREHOUSE"],
        location: {
          address: {
            addressLine1: params.addressLine1.trim(),
            city: params.city.trim(),
            stateOrProvince: params.stateOrProvince.trim(),
            postalCode: params.postalCode.trim(),
            country: params.country.trim().toUpperCase(),
          },
        },
      },
      fetchImpl: params.fetchImpl,
    }
  );
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  return {
    ok: true,
    status: res.status,
    data: { merchantLocationKey: key },
  };
}

export async function fetchEbayInventoryLocations(
  accessToken: string,
  fetchImpl?: FetchLike
): Promise<EbayApiResult<{ locations: EbayInventoryLocation[] }>> {
  const res = await ebayApiRequest<{ locations?: EbayInventoryLocation[] }>(
    "/sell/inventory/v1/location?limit=100",
    { accessToken, fetchImpl }
  );
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  return {
    ok: true,
    status: res.status,
    data: { locations: res.data?.locations ?? [] },
  };
}

export async function upsertEbayInventoryItem(params: {
  accessToken: string;
  marketplaceId: string;
  sku: string;
  title: string;
  description: string;
  quantity: number;
  condition: string;
  aspects: Record<string, string[]>;
  imageUrls?: string[];
  conditionDescription?: string;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<Record<string, unknown>>> {
  return ebayApiRequest<Record<string, unknown>>(
    `/sell/inventory/v1/inventory_item/${encodeURIComponent(params.sku)}`,
    {
      method: "PUT",
      accessToken: params.accessToken,
      marketplaceId: params.marketplaceId,
      body: {
        availability: {
          shipToLocationAvailability: {
            quantity: params.quantity,
          },
        },
        condition: params.condition,
        ...(params.conditionDescription
          ? { conditionDescription: params.conditionDescription }
          : {}),
        product: {
          title: params.title,
          description: params.description,
          aspects: params.aspects,
          ...(params.imageUrls && params.imageUrls.length > 0
            ? { imageUrls: params.imageUrls }
            : {}),
        },
      },
      fetchImpl: params.fetchImpl,
    }
  );
}

export async function createOrUpdateEbayOffer(params: {
  accessToken: string;
  existingOfferId?: string | null;
  sku: string;
  marketplaceId: string;
  format?: "FIXED_PRICE" | "AUCTION";
  availableQuantity: number;
  categoryId: string;
  listingDescription: string;
  price: number;
  currency: string;
  fulfillmentPolicyId: string;
  returnPolicyId: string;
  paymentPolicyId: string;
  merchantLocationKey: string;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<{ offerId: string }>> {
  const mp = getEbayMarketplaceInfo(params.marketplaceId).marketplaceId;
  const body = {
    sku: params.sku,
    marketplaceId: mp,
    format: params.format ?? "FIXED_PRICE",
    availableQuantity: params.availableQuantity,
    categoryId: params.categoryId,
    listingDescription: params.listingDescription,
    merchantLocationKey: params.merchantLocationKey,
    listingPolicies: {
      fulfillmentPolicyId: params.fulfillmentPolicyId,
      returnPolicyId: params.returnPolicyId,
      paymentPolicyId: params.paymentPolicyId,
    },
    pricingSummary: {
      price: {
        value: params.price.toFixed(2),
        currency: params.currency,
      },
    },
  };

  if (params.existingOfferId) {
    const updateRes = await ebayApiRequest<Record<string, unknown>>(
      `/sell/inventory/v1/offer/${encodeURIComponent(params.existingOfferId)}`,
      {
        method: "PUT",
        accessToken: params.accessToken,
        marketplaceId: mp,
        body,
        fetchImpl: params.fetchImpl,
      }
    );
    if (!updateRes.ok) {
      return { ok: false, status: updateRes.status, error: updateRes.error };
    }
    return {
      ok: true,
      status: updateRes.status,
      data: { offerId: params.existingOfferId },
    };
  }

  const createRes = await ebayApiRequest<{ offerId?: string }>(
    "/sell/inventory/v1/offer",
    {
      method: "POST",
      accessToken: params.accessToken,
      marketplaceId: mp,
      body,
      fetchImpl: params.fetchImpl,
    }
  );

  if (!createRes.ok || !createRes.data?.offerId) {
    return {
      ok: false,
      status: createRes.status,
      error: createRes.error ?? {
        status: createRes.status,
        message: "eBay did not return an offerId.",
      },
    };
  }

  return {
    ok: true,
    status: createRes.status,
    data: { offerId: createRes.data.offerId },
  };
}

export async function publishEbayOffer(params: {
  accessToken: string;
  marketplaceId: string;
  offerId: string;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<{ listingId: string }>> {
  const res = await ebayApiRequest<{ listingId?: string }>(
    `/sell/inventory/v1/offer/${encodeURIComponent(params.offerId)}/publish`,
    {
      method: "POST",
      accessToken: params.accessToken,
      marketplaceId: params.marketplaceId,
      fetchImpl: params.fetchImpl,
    }
  );

  if (!res.ok || !res.data?.listingId) {
    return {
      ok: false,
      status: res.status,
      error: res.error ?? {
        status: res.status,
        message: "eBay did not return a listingId on publish.",
      },
    };
  }

  return {
    ok: true,
    status: res.status,
    data: { listingId: res.data.listingId },
  };
}

export async function withdrawEbayOffer(params: {
  accessToken: string;
  marketplaceId: string;
  offerId: string;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<{ listingId?: string }>> {
  return ebayApiRequest<{ listingId?: string }>(
    `/sell/inventory/v1/offer/${encodeURIComponent(params.offerId)}/withdraw`,
    {
      method: "POST",
      accessToken: params.accessToken,
      marketplaceId: params.marketplaceId,
      fetchImpl: params.fetchImpl,
    }
  );
}

export type EbayOfferRecord = Record<string, unknown> & {
  offerId?: string;
  sku?: string;
  marketplaceId?: string;
  format?: string;
  availableQuantity?: number;
};

export async function fetchEbayOffer(params: {
  accessToken: string;
  marketplaceId: string;
  offerId: string;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<EbayOfferRecord>> {
  return ebayApiRequest<EbayOfferRecord>(
    `/sell/inventory/v1/offer/${encodeURIComponent(params.offerId)}`,
    {
      method: "GET",
      accessToken: params.accessToken,
      marketplaceId: params.marketplaceId,
      fetchImpl: params.fetchImpl,
    }
  );
}

/**
 * Updates the available quantity on an existing eBay offer while preserving
 * its pricing and listing policies.
 */
export async function updateEbayOfferQuantity(params: {
  accessToken: string;
  marketplaceId: string;
  offerId: string;
  quantity: number;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<{ offerId: string; availableQuantity: number }>> {
  const offerRes = await fetchEbayOffer({
    accessToken: params.accessToken,
    marketplaceId: params.marketplaceId,
    offerId: params.offerId,
    fetchImpl: params.fetchImpl,
  });
  if (!offerRes.ok || !offerRes.data) {
    return {
      ok: false,
      status: offerRes.status,
      error: offerRes.error ?? {
        status: offerRes.status,
        message: "Could not load eBay offer before updating quantity.",
      },
    };
  }

  const safeQty = Math.max(0, Math.floor(params.quantity));
  // Send only writable offer fields so read-only response fields are not
  // rejected by the eBay Inventory API.
  const writableKeys = [
    "sku",
    "marketplaceId",
    "format",
    "categoryId",
    "listingDescription",
    "listingPolicies",
    "pricingSummary",
    "merchantLocationKey",
    "listingDuration",
    "quantityLimitPerBuyer",
    "storeCategoryNames",
    "tax",
    "listingStartDate",
    "listingStrategy",
    "includeCatalogProductDetails",
    "lotSize",
  ];
  const body: Record<string, unknown> = { availableQuantity: safeQty };
  for (const key of writableKeys) {
    if (offerRes.data[key] !== undefined) body[key] = offerRes.data[key];
  }

  const putRes = await ebayApiRequest<Record<string, unknown>>(
    `/sell/inventory/v1/offer/${encodeURIComponent(params.offerId)}`,
    {
      method: "PUT",
      accessToken: params.accessToken,
      marketplaceId: params.marketplaceId,
      body,
      fetchImpl: params.fetchImpl,
    }
  );
  if (!putRes.ok) {
    return {
      ok: false,
      status: putRes.status,
      error: putRes.error ?? {
        status: putRes.status,
        message: "eBay did not confirm the quantity update.",
      },
    };
  }
  return {
    ok: true,
    status: putRes.status,
    data: { offerId: params.offerId, availableQuantity: safeQty },
  };
}

/**
 * Price-only update for an existing eBay offer. Preserves quantity and all other
 * writable offer fields; never creates a new offer or listing.
 */
export async function updateEbayOfferPrice(params: {
  accessToken: string;
  marketplaceId: string;
  offerId: string;
  price: number;
  currency?: string;
  fetchImpl?: FetchLike;
}): Promise<EbayApiResult<{ offerId: string; price: number; currency: string }>> {
  const safePrice = Number(params.price);
  if (!Number.isFinite(safePrice) || safePrice <= 0) {
    return {
      ok: false,
      status: 400,
      error: { status: 400, message: "Price must be a positive number." },
    };
  }
  if (!params.offerId) {
    return {
      ok: false,
      status: 400,
      error: { status: 400, message: "eBay offer ID is required to update a listing price." },
    };
  }

  const offerRes = await fetchEbayOffer({
    accessToken: params.accessToken,
    marketplaceId: params.marketplaceId,
    offerId: params.offerId,
    fetchImpl: params.fetchImpl,
  });
  if (!offerRes.ok || !offerRes.data) {
    return {
      ok: false,
      status: offerRes.status,
      error: offerRes.error ?? {
        status: offerRes.status,
        message: "Could not load eBay offer before updating price.",
      },
    };
  }

  const writableKeys = [
    "sku",
    "marketplaceId",
    "format",
    "categoryId",
    "listingDescription",
    "listingPolicies",
    "pricingSummary",
    "merchantLocationKey",
    "listingDuration",
    "quantityLimitPerBuyer",
    "storeCategoryNames",
    "tax",
    "listingStartDate",
    "listingStrategy",
    "includeCatalogProductDetails",
    "lotSize",
  ];
  const body: Record<string, unknown> = { availableQuantity: offerRes.data.availableQuantity };
  const existingPricing =
    offerRes.data.pricingSummary && typeof offerRes.data.pricingSummary === "object"
      ? (offerRes.data.pricingSummary as Record<string, unknown>)
      : {};
  for (const key of writableKeys) {
    if (offerRes.data[key] !== undefined) body[key] = offerRes.data[key];
  }
  const currency =
    params.currency ||
    (typeof (existingPricing.price as Record<string, unknown> | undefined)?.currency === "string"
      ? String((existingPricing.price as Record<string, unknown>).currency)
      : "USD");
  body.pricingSummary = {
    ...existingPricing,
    price: { value: safePrice.toFixed(2), currency },
  };

  const putRes = await ebayApiRequest<Record<string, unknown>>(
    `/sell/inventory/v1/offer/${encodeURIComponent(params.offerId)}`,
    {
      method: "PUT",
      accessToken: params.accessToken,
      marketplaceId: params.marketplaceId,
      body,
      fetchImpl: params.fetchImpl,
    }
  );
  if (!putRes.ok) {
    return {
      ok: false,
      status: putRes.status,
      error: putRes.error ?? {
        status: putRes.status,
        message: "eBay did not confirm the price update.",
      },
    };
  }
  return {
    ok: true,
    status: putRes.status,
    data: { offerId: params.offerId, price: safePrice, currency },
  };
}

/**
 * eBay Sell Listing API (Limited Release / Beta): creates a Seller Hub draft
 * directly inside Seller Hub -> Listings -> Drafts.
 * Requires the `https://api.ebay.com/oauth/api_scope/sell.item.draft` scope
 * (approved by eBay Developer/Partner Support + EBAY_ENABLE_ITEM_DRAFT_SCOPE=true).
 */
export async function createEbayItemDraft(params: {
  accessToken: string;
  marketplaceId: string;
  sku: string;
  title: string;
  description: string;
  categoryId: string;
  condition: string;
  price: number;
  currency: string;
  aspects?: Record<string, string[]>;
  imageUrls?: string[];
  fetchImpl?: FetchLike;
}): Promise<
  EbayApiResult<{
    itemDraftId: string;
    sellFlowNativeUri?: string;
    sellFlowUrl?: string;
  }>
> {
  const mp = getEbayMarketplaceInfo(params.marketplaceId).marketplaceId;
  const res = await ebayApiRequest<{
    itemDraftId?: string;
    sellFlowNativeUri?: string;
    sellFlowUrl?: string;
  }>("/sell/listing/v1_beta/item_draft", {
    method: "POST",
    accessToken: params.accessToken,
    marketplaceId: mp,
    body: {
      categoryId: params.categoryId,
      condition: params.condition,
      format: "FIXED_PRICE",
      pricingSummary: {
        price: {
          value: params.price.toFixed(2),
          currency: params.currency,
        },
      },
      product: {
        title: params.title,
        description: params.description,
        ...(params.aspects && Object.keys(params.aspects).length > 0
          ? { aspects: params.aspects }
          : {}),
        ...(params.imageUrls && params.imageUrls.length > 0
          ? { imageUrls: params.imageUrls }
          : {}),
      },
      sku: params.sku,
    },
    fetchImpl: params.fetchImpl,
  });

  if (!res.ok) {
    const isScopeBlocked =
      res.status === 403 ||
      res.status === 401 ||
      (res.error?.message ?? "").toLowerCase().includes("access denied") ||
      (res.error?.message ?? "").toLowerCase().includes("insufficient");

    return {
      ok: false,
      status: res.status,
      error: {
        ...(res.error ?? { status: res.status, message: "Could not create Seller Hub draft." }),
        message: isScopeBlocked
          ? "eBay Seller Hub Drafts API (/item_draft) requires eBay Limited Release approval for the sell.item.draft scope (and EBAY_ENABLE_ITEM_DRAFT_SCOPE=true). Use 'Stage Unpublished Offer' or 'Export eBay Drafts CSV' instead."
          : res.error?.message || "Could not create Seller Hub draft.",
      },
    };
  }

  if (!res.data?.itemDraftId) {
    return {
      ok: false,
      status: res.status,
      error: {
        status: res.status,
        message: "eBay did not return an itemDraftId.",
      },
    };
  }

  return {
    ok: true,
    status: res.status,
    data: {
      itemDraftId: res.data.itemDraftId,
      sellFlowNativeUri: res.data.sellFlowNativeUri,
      sellFlowUrl: res.data.sellFlowUrl,
    },
  };
}

// ============================================================================
// OFFICIAL EBAY FULFILLMENT API: ORDER RETRIEVAL
// ============================================================================

export interface EbayOrderRecord {
  orderId: string;
  creationDate: string;
  orderFulfillmentStatus?: string;
  orderPaymentStatus?: string;
  cancelStatus?: { cancelState?: string };
  buyer?: { username?: string };
  pricingSummary?: {
    total?: { value?: string; currency?: string };
  };
  lineItems?: Array<{
    lineItemId: string;
    sku?: string;
    title: string;
    quantity: number;
    lineItemCost?: { value?: string; currency?: string };
  }>;
}

export interface EbayOrderPageInfo {
  offset: number;
  total: number;
  pages: number;
  hasMore: boolean;
}

export async function fetchEbayOrders(params: {
  accessToken: string;
  sinceIso?: string;
  limit?: number;
  maxPages?: number;
  fetchImpl?: FetchLike;
}): Promise<
  EbayApiResult<{ orders: EbayOrderRecord[]; total: number }> & {
    pageInfo?: EbayOrderPageInfo;
  }
> {
  const limit = Math.min(200, Math.max(1, Math.floor(params.limit ?? 100)));
  const maxPages = Math.max(1, Math.min(100, Math.floor(params.maxPages ?? 50)));
  const orders: EbayOrderRecord[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let total: number | null = null;
  let pages = 0;
  let lastStatus = 200;

  while (pages < maxPages) {
    const qs = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    if (params.sinceIso) {
      qs.set("filter", `lastmodifieddate:[${params.sinceIso}..]`);
    }

    const res = await ebayApiRequest<{
      orders?: EbayOrderRecord[];
      total?: number | string;
    }>(`/sell/fulfillment/v1/order?${qs.toString()}`, {
      accessToken: params.accessToken,
      fetchImpl: params.fetchImpl,
    });

    if (!res.ok) return { ok: false, status: res.status, error: res.error };
    lastStatus = res.status;
    pages += 1;

    const pageOrders = res.data?.orders ?? [];
    for (const order of pageOrders) {
      const key = order.orderId || `page-${pages}-${orders.length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      orders.push(order);
    }

    const parsedTotal = Number(res.data?.total);
    if (Number.isFinite(parsedTotal) && parsedTotal >= 0) {
      total = Math.max(total ?? 0, parsedTotal);
    }
    if (pageOrders.length === 0) break;
    if (pageOrders.length < limit) break;
    if (total !== null && orders.length >= total) break;
    offset += pageOrders.length;

    if (pages >= maxPages && (total === null || orders.length < total)) {
      return {
        ok: false,
        status: lastStatus,
        error: {
          status: lastStatus,
          code: "EBAY_ORDER_PAGE_LIMIT",
          message: `eBay order pagination exceeded the ${maxPages}-page safety limit (${orders.length} of ${total ?? "unknown"} orders fetched).`,
        },
      };
    }
  }

  const resolvedTotal = total ?? orders.length;
  return {
    ok: true,
    status: lastStatus,
    data: { orders, total: resolvedTotal },
    pageInfo: {
      offset,
      total: resolvedTotal,
      pages,
      hasMore: orders.length < resolvedTotal,
    },
  };
}

// ============================================================================
// EBAY APPLICATION TOKEN + NOTIFICATION PUBLIC KEY
// ============================================================================
let cachedEbayApplicationToken: {
  accessToken: string;
  expiresAtMs: number;
} | null = null;

export async function getEbayApplicationAccessToken(
  fetchImpl: FetchLike = fetch
): Promise<EbayApiResult<{ access_token: string; expires_in: number }>> {
  const cfg = getEbayConfig();
  const clientSecret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!cfg.isConfigured || !cfg.clientId || !clientSecret) {
    return {
      ok: false,
      status: 503,
      error: {
        status: 503,
        message: "eBay application credentials are not configured.",
      },
    };
  }

  if (
    cachedEbayApplicationToken &&
    Date.now() < cachedEbayApplicationToken.expiresAtMs
  ) {
    return {
      ok: true,
      status: 200,
      data: {
        access_token: cachedEbayApplicationToken.accessToken,
        expires_in: 7200,
      },
    };
  }

  const basicAuth = Buffer.from(`${cfg.clientId}:${clientSecret}`).toString(
    "base64"
  );
  try {
    const res = await fetchImpl(
      `${cfg.apiBaseUrl}/identity/v1/oauth2/token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${basicAuth}`,
        },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          scope: "https://api.ebay.com/oauth/api_scope",
        }),
        cache: "no-store",
      }
    );
    const text = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: parseEbayErrorPayload(res.status, text),
      };
    }
    const parsed = JSON.parse(text) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!parsed.access_token) {
      return {
        ok: false,
        status: res.status,
        error: {
          status: res.status,
          message: "eBay did not return an application access token.",
        },
      };
    }
    const expiresIn = Math.max(60, Number(parsed.expires_in) || 7200);
    cachedEbayApplicationToken = {
      accessToken: parsed.access_token,
      expiresAtMs: Date.now() + (expiresIn - 60) * 1000,
    };
    return {
      ok: true,
      status: res.status,
      data: { access_token: parsed.access_token, expires_in: expiresIn },
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: {
        status: 0,
        message:
          err instanceof Error
            ? err.message
            : "Network error requesting eBay application token",
      },
    };
  }
}

const notificationPublicKeyCache = new Map<
  string,
  { key: string; algorithm?: string; digest?: string; expiresAtMs: number }
>();

export interface EbayNotificationPublicKey {
  key: string;
  algorithm?: string;
  digest?: string;
}

export async function fetchEbayNotificationPublicKey(
  kid: string,
  fetchImpl: FetchLike = fetch
): Promise<EbayApiResult<EbayNotificationPublicKey>> {
  const cleanKid = kid.trim();
  if (!cleanKid || !/^[A-Za-z0-9._:-]{1,128}$/.test(cleanKid)) {
    return {
      ok: false,
      status: 400,
      error: { status: 400, message: "Invalid eBay public key ID." },
    };
  }

  const cached = notificationPublicKeyCache.get(cleanKid);
  if (cached && Date.now() < cached.expiresAtMs) {
    return {
      ok: true,
      status: 200,
      data: {
        key: cached.key,
        algorithm: cached.algorithm,
        digest: cached.digest,
      },
    };
  }

  const tokenRes = await getEbayApplicationAccessToken(fetchImpl);
  if (!tokenRes.ok || !tokenRes.data?.access_token) {
    return {
      ok: false,
      status: tokenRes.status,
      error: tokenRes.error ?? {
        status: tokenRes.status,
        message: "Could not obtain eBay application access token.",
      },
    };
  }

  const cfg = getEbayConfig();
  try {
    const res = await fetchImpl(
      `${cfg.apiBaseUrl}/commerce/notification/v1/public_key/${encodeURIComponent(cleanKid)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tokenRes.data.access_token}`,
          Accept: "application/json",
        },
        cache: "no-store",
      }
    );
    const text = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: parseEbayErrorPayload(res.status, text),
      };
    }
    const parsed = JSON.parse(text) as {
      key?: string;
      algorithm?: string;
      digest?: string;
      metadata?: { algorithm?: string; digest?: string; kid?: string };
    };
    if (!parsed.key || typeof parsed.key !== "string") {
      return {
        ok: false,
        status: res.status,
        error: {
          status: res.status,
          message: "eBay did not return a notification public key.",
        },
      };
    }
    const result: EbayNotificationPublicKey = {
      key: parsed.key,
      algorithm: parsed.algorithm ?? parsed.metadata?.algorithm,
      digest: parsed.digest ?? parsed.metadata?.digest,
    };
    notificationPublicKeyCache.set(cleanKid, {
      ...result,
      expiresAtMs: Date.now() + 60 * 60 * 1000,
    });
    return { ok: true, status: res.status, data: result };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: {
        status: 0,
        message:
          err instanceof Error
            ? err.message
            : "Network error fetching eBay notification public key",
      },
    };
  }
}
