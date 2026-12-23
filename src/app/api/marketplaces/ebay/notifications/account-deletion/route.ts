import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { computeEbayChallengeResponse } from "@/lib/marketplaces/ebay";
import { verifyEbayNotificationRequest } from "@/lib/marketplaces/ebay-notifications";

function resolveEndpointUrl(request: Request): string {
  const configured = process.env.EBAY_ACCOUNT_DELETION_ENDPOINT?.trim();
  if (configured) return configured;
  const u = new URL(request.url);
  return `${u.origin}${u.pathname}`;
}

/**
 * GET: eBay Endpoint Challenge Verification
 * eBay sends ?challenge_code=... and expects HTTP 200 JSON { "challengeResponse": "<sha256-hex>" }
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const challengeCode = searchParams.get("challenge_code")?.trim();
  const verificationToken =
    process.env.EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN?.trim();

  if (!challengeCode) {
    return NextResponse.json(
      { error: "Missing challenge_code query parameter." },
      { status: 400 }
    );
  }

  if (!verificationToken || verificationToken.length < 32) {
    return NextResponse.json(
      {
        error:
          "EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN is not configured (must be 32-80 chars).",
      },
      { status: 503 }
    );
  }

  const endpointUrl = resolveEndpointUrl(request);
  const challengeResponse = computeEbayChallengeResponse(
    challengeCode,
    verificationToken,
    endpointUrl
  );

  return NextResponse.json(
    { challengeResponse },
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    }
  );
}

const EBAY_ACCOUNT_DELETION_TOPIC = "MARKETPLACE_ACCOUNT_DELETION";
const MAX_NOTIFICATION_BYTES = 256 * 1024;

interface EbayAccountDeletionPayload {
  metadata?: {
    topic?: unknown;
    schemaVersion?: unknown;
    deprecated?: unknown;
  };
  notification?: {
    notificationId?: unknown;
    eventDate?: unknown;
    publishDate?: unknown;
    publishAttemptCount?: unknown;
    data?: {
      username?: unknown;
      userId?: unknown;
      eiasToken?: unknown;
    };
  };
}

function boundedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

/**
 * POST: eBay Marketplace Account Deletion / Closure Notification Receiver.
 * Verifies the X-EBAY-SIGNATURE header against eBay's Notification API public
 * key over the raw request body before any payload parsing or database writes.
 */
export async function POST(request: Request) {
  const rawBody = Buffer.from(await request.arrayBuffer());
  if (rawBody.length === 0 || rawBody.length > MAX_NOTIFICATION_BYTES) {
    return NextResponse.json(
      { error: "Invalid notification body size." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const verification = await verifyEbayNotificationRequest(
    rawBody,
    request.headers.get("x-ebay-signature")
  );
  if (!verification.ok) {
    return NextResponse.json(
      { error: verification.error },
      { status: verification.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  let payload: EbayAccountDeletionPayload | null = null;
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as EbayAccountDeletionPayload;
  } catch {
    payload = null;
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json(
      { error: "Invalid notification payload." },
      { status: 400 }
    );
  }

  const topic = boundedString(payload.metadata?.topic, 128);
  if (topic !== EBAY_ACCOUNT_DELETION_TOPIC) {
    return NextResponse.json(
      { error: "Unsupported notification topic." },
      { status: 400 }
    );
  }

  const notification = payload.notification;
  if (!notification || typeof notification !== "object" || Array.isArray(notification)) {
    return NextResponse.json(
      { error: "Notification details are required." },
      { status: 400 }
    );
  }

  const notificationId = boundedString(notification.notificationId, 256);
  if (!notificationId) {
    return NextResponse.json(
      { error: "Notification ID is required." },
      { status: 400 }
    );
  }

  const data = notification.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return NextResponse.json(
      { error: "Notification data is required." },
      { status: 400 }
    );
  }

  const deletedUsername = boundedString(data.username, 256);
  const deletedUserId = boundedString(data.userId, 256);
  if (!deletedUsername && !deletedUserId) {
    return NextResponse.json(
      { error: "Deletion notification must include a username or userId." },
      { status: 400 }
    );
  }

  console.info(
    JSON.stringify({
      event: "ebay_account_deletion_received",
      topic,
      notificationId,
      signatureKid: verification.kid,
      hasUsername: Boolean(deletedUsername),
      hasUserId: Boolean(deletedUserId),
    })
  );

  // Best-effort scrub of matching eBay user references in Supabase if admin key is configured
  const supabase = createSupabaseAdminClient();
  if (supabase && (deletedUsername || deletedUserId)) {
    try {
      if (deletedUsername) {
        // Anonymize buyer reference on historical eBay orders while preserving financial records
        await supabase
          .from("orders")
          .update({ customer_reference: "[deleted-ebay-user]" })
          .eq("marketplace", "ebay")
          .eq("customer_reference", deletedUsername);

        // Disconnect matching eBay seller connection & purge credentials if applicable
        const accountKey = `ebay:${deletedUsername.toLowerCase()}`;
        const { data: conns } = await supabase
          .from("marketplace_connections")
          .select("id")
          .eq("provider", "ebay")
          .eq("account_key", accountKey);

        for (const conn of conns ?? []) {
          await supabase
            .from("marketplace_credentials")
            .delete()
            .eq("connection_id", conn.id);
          await supabase
            .from("marketplace_connections")
            .update({
              status: "disconnected",
              account_identifier: "[deleted-ebay-user]",
              token_expires_at: null,
              auth_error: "eBay account closed/deleted by user.",
            })
            .eq("id", conn.id);
        }
      }
    } catch (err) {
      console.error("ebay_account_deletion_scrub_error", err);
    }
  }

  // eBay requires HTTP 200/201/202/204 acknowledgement
  return NextResponse.json(
    { acknowledged: true, notificationId },
    { status: 200 }
  );
}
