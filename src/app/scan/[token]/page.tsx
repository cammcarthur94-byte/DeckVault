import { Suspense } from "react";
import { headers } from "next/headers";
import { MobileScanner } from "@/components/scanning/mobile-scanner";

export const metadata = {
  title: "Mobile Card Scanner",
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
        <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">
          Loading mobile scanner...
        </div>
      }
    >
      <MobileScannerLoader params={params} />
    </Suspense>
  );
}
