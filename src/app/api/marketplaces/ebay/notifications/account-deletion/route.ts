import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { computeEbayChallengeResponse } from "@/lib/marketplaces/ebay";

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

interface EbayAccountDeletionPayload {
  metadata?: {
    topic?: string;
    schemaVersion?: string;
    deprecated?: boolean;
  };
  notification?: {
    notificationId?: string;
    eventDate?: string;
    publishDate?: string;
    publishAttemptCount?: number;
    data?: {
      username?: string;
      userId?: string;
      eiasToken?: string;
    };
  };
}

/**
 * POST: eBay Marketplace Account Deletion / Closure Notification Receiver
 * Acknowledges receipt with HTTP 200 and scrubs/anonymizes matching eBay user data.
 */
export async function POST(request: Request) {
  const payload = (await request
    .json()
    .catch(() => null)) as EbayAccountDeletionPayload | null;

  if (!payload || typeof payload !== "object") {
    return NextResponse.json(
      { error: "Invalid notification payload." },
      { status: 400 }
    );
  }

  const topic = payload.metadata?.topic;
  const notificationId = payload.notification?.notificationId || "unknown";
  const deletedUsername = payload.notification?.data?.username?.trim() || null;
  const deletedUserId = payload.notification?.data?.userId?.trim() || null;

  console.info(
    JSON.stringify({
      event: "ebay_account_deletion_received",
      topic: topic ?? "MARKETPLACE_ACCOUNT_DELETION",
      notificationId,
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
