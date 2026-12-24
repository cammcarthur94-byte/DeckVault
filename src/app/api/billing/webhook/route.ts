import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { stripeRequest, verifyStripeSignature } from "@/lib/billing/stripe";
import {
  processStripeEvent,
  type StripeEventLike,
} from "@/lib/billing/stripe-webhook";

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim() || null;
  const key = process.env.STRIPE_SECRET_KEY?.trim() || null;
  if (!secret || !key) {
    return NextResponse.json(
      {
        error:
          "Stripe webhook is not configured. Add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.",
      },
      { status: 503 }
    );
  }

  const payload = await request.text();
  const valid = verifyStripeSignature({
    payload,
    header: request.headers.get("stripe-signature"),
    secret,
  });
  if (!valid) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }

  let event: StripeEventLike | null = null;
  try {
    event = JSON.parse(payload) as StripeEventLike;
  } catch {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }
  if (!event?.id || !event.type) {
    return NextResponse.json({ error: "Invalid event." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Server storage is not configured." },
      { status: 503 }
    );
  }

  // Deduplicate retried deliveries.
  const { data: existing } = await admin
    .from("stripe_webhook_events")
    .select("event_id")
    .eq("event_id", event.id)
    .maybeSingle();
  if (existing) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    await processStripeEvent(admin, event, {
      retrieveSubscription: async (subscriptionId) => {
        const result = await stripeRequest<Record<string, unknown>>(
          `/subscriptions/${encodeURIComponent(subscriptionId)}`,
          { method: "GET" }
        );
        return result.data ?? null;
      },
    });

    const { error: markError } = await admin
      .from("stripe_webhook_events")
      .insert({ event_id: event.id, type: event.type });
    if (markError) {
      console.error(
        `[stripe-webhook] Could not record event ${event.id}: ${markError.message}`
      );
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error(
      `[stripe-webhook] Failed to process ${event.type} (${event.id}):`,
      error
    );
    // Return 500 so Stripe retries the delivery.
    return NextResponse.json(
      { error: "Webhook processing failed." },
      { status: 500 }
    );
  }
}
