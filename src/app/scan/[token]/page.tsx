import { Suspense } from "react";
import { headers } from "next/headers";
import { MobileScanner } from "@/components/scanning/mobile-scanner";
import { SkeletonBar } from "@/components/shared/loading-skeleton";

export const metadata = {
  title: "Mobile Card Scanner",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

async function MobileScannerLoader({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const userAgent = (await headers()).get("user-agent") ?? "";
  return (
    <MobileScanner
      token={token}
      initialIsAndroid={/Android/i.test(userAgent)}
    />
  );
}

export default function MobileScanPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
          <div className="w-full max-w-sm space-y-4">
            <SkeletonBar className="mx-auto h-8 w-48" />
            <SkeletonBar className="mx-auto h-4 w-64" />
            <SkeletonBar className="h-64 w-full rounded-xl" />
            <SkeletonBar className="h-10 w-full rounded-lg" />
          </div>
        </div>
      }
    >
      <MobileScannerLoader params={params} />
    </Suspense>
  );
}
