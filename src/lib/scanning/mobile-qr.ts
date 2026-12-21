import QRCode from "qrcode";
import { getMobileQrSetup } from "@/lib/config/env";
import { getSessionExpiry, type SessionLifecycleFields } from "@/lib/scanning/session-policy";

export type MobileQrStatus =
  | "ready"
  | "configuration_required"
  | "session_unavailable"
  | "session_expired";

export interface MobileQrResult {
  mobileUrl: string | null;
  qrDataUrl: string | null;
  qrError: string | null;
  qrStatus: MobileQrStatus;
  qrGuidance: string[];
}

export async function buildMobileScanQr(
  session: SessionLifecycleFields & { qr_token: string },
  now = Date.now()
): Promise<MobileQrResult> {
  const setup = getMobileQrSetup();

  if (!setup.ready || !setup.origin) {
    return {
      mobileUrl: null,
      qrDataUrl: null,
      qrError:
        setup.error ||
        "NEXT_PUBLIC_APP_URL is not valid for phone pairing. Set a public HTTPS URL.",
      qrStatus: "configuration_required",
      qrGuidance: setup.guidance,
    };
  }

  if (session.status === "completed" || session.status === "canceled") {
    return {
      mobileUrl: null,
      qrDataUrl: null,
      qrError: `This session is ${session.status}. Create a new session to scan more cards.`,
      qrStatus: "session_unavailable",
      qrGuidance: [],
    };
  }

  if (getSessionExpiry(session, now).expired) {
    return {
      mobileUrl: null,
      qrDataUrl: null,
      qrError:
        "This session has expired after inactivity. Create a new session to get a new QR code.",
      qrStatus: "session_expired",
      qrGuidance: [],
    };
  }

  const mobileUrl = `${setup.origin}/scan/${encodeURIComponent(session.qr_token)}`;
  const qrDataUrl = await QRCode.toDataURL(mobileUrl, {
    width: 280,
    margin: 2,
    errorCorrectionLevel: "M",
  });

  return {
    mobileUrl,
    qrDataUrl,
    qrError: null,
    qrStatus: "ready",
    qrGuidance: [],
  };
}
