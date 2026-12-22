import { Suspense } from "react";
import { getTenantContext } from "@/lib/tenant/context";
import { HelpWorkspace } from "@/components/help/help-workspace";
import { PageLoadingSkeleton } from "@/components/shared/loading-skeleton";

export const metadata = { title: "Help & Support" };

async function HelpContent() {
  const tenant = await getTenantContext();
  return (
    <HelpWorkspace
      businessName={tenant.activeBusiness?.name ?? "DeckLedger"}
    />
  );
}

export default function HelpPage() {
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={3} />}>
      <HelpContent />
    </Suspense>
  );
}
