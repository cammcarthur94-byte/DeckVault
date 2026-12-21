export type MobileAppUrlSource =
  | "NEXT_PUBLIC_MOBILE_APP_URL"
  | "NEXT_PUBLIC_APP_URL";

export interface MobileQrSetup {
  ready: boolean;
  origin: string | null;
  source: MobileAppUrlSource | null;
  error: string | null;
  guidance: string[];
}

export interface PublicEnvStatus {
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  appUrl: string;
  mobileAppUrl: string | null;
  mobileAppUrlSource: MobileAppUrlSource | null;
  appUrlError: string | null;
  isSupabaseConfigured: boolean;
  googleAuthEnabled: boolean;
  appleAuthEnabled: boolean;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  if (host === "0.0.0.0" || host.endsWith(".local")) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host) || /^fc|^fd|^fe80:/.test(host)) return true;
  return false;
}

export function validateMobileAppUrl(
  rawUrl: string,
  variableName: MobileAppUrlSource = "NEXT_PUBLIC_APP_URL"
): string | null {
  if (!rawUrl.trim()) {
    return `${variableName} is not set. Set a public HTTPS URL for mobile scanning.`;
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return `${variableName} is not a valid URL. Set a public HTTPS URL for mobile scanning.`;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return `${variableName} must use https:// so phones can open the scanner and use the camera.`;
  }
  if (url.protocol !== "https:") {
    return `${variableName} must use https://. Plain HTTP links cannot use the phone camera.`;
  }
  if (isPrivateOrLocalHost(url.hostname)) {
    return `${variableName} points to localhost or a private address. Use a public HTTPS URL that the phone can reach.`;
  }
  return null;
}

export function getMobileQrSetup(): MobileQrSetup {
  const mobileOverride = process.env.NEXT_PUBLIC_MOBILE_APP_URL?.trim() || "";
  const appUrlRaw = process.env.NEXT_PUBLIC_APP_URL?.trim() || "";
  const source: MobileAppUrlSource | null = mobileOverride
    ? "NEXT_PUBLIC_MOBILE_APP_URL"
    : appUrlRaw
      ? "NEXT_PUBLIC_APP_URL"
      : null;
  const rawUrl = mobileOverride || appUrlRaw;

  const guidance = [
    "Set NEXT_PUBLIC_MOBILE_APP_URL to a public HTTPS tunnel or preview URL, for example https://scan-your-shop.example. Use NEXT_PUBLIC_APP_URL for your production HTTPS domain.",
    "Do not use localhost, private IP addresses, or plain HTTP. DeckLedger never exposes your local server automatically.",
    "Restart or rebuild after changing NEXT_PUBLIC_* variables. Next.js embeds public values at build time.",
    "Add <your-https-origin>/auth/callback to Supabase Authentication > URL Configuration > Redirect URLs so phone sign-in returns to the scanner.",
  ];

  if (!source) {
    return {
      ready: false,
      origin: null,
      source: null,
      error:
        "Mobile QR pairing needs a public HTTPS URL. Set NEXT_PUBLIC_APP_URL or NEXT_PUBLIC_MOBILE_APP_URL, then rebuild or restart.",
      guidance,
    };
  }

  const error = validateMobileAppUrl(rawUrl, source);
  if (error) {
    return {
      ready: false,
      origin: null,
      source,
      error,
      guidance,
    };
  }

  return {
    ready: true,
    origin: rawUrl.replace(/\/$/, ""),
    source,
    error: null,
    guidance: [],
  };
}

export function getPublicEnv(): PublicEnvStatus {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || null;
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    null;
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000";
  const mobileSetup = getMobileQrSetup();

  const isSupabaseConfigured = Boolean(
    supabaseUrl &&
      supabaseAnonKey &&
      supabaseUrl.startsWith("http") &&
      supabaseAnonKey.length > 20
  );

  const googleAuthEnabled =
    process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH !== "false";
  const appleAuthEnabled =
    process.env.NEXT_PUBLIC_ENABLE_APPLE_AUTH !== "false";

  return {
    supabaseUrl,
    supabaseAnonKey,
    appUrl,
    mobileAppUrl: mobileSetup.origin,
    mobileAppUrlSource: mobileSetup.source,
    appUrlError: mobileSetup.error,
    isSupabaseConfigured,
    googleAuthEnabled,
    appleAuthEnabled,
  };
}

export function isServiceRoleConfigured(): boolean {
  const key =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(key && key.length > 20);
}
