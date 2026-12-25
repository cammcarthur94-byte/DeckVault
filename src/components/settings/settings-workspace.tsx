"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  BellOff,
  Boxes,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Save,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Upload,
  UserRound,
  Users,
} from "lucide-react";
import type { BusinessRole, Business } from "@/types/database";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useTheme } from "@/components/shared/theme-provider";
import { useToast } from "@/components/shared/toast-provider";
import { PageHeader } from "@/components/shared/page-header";
import { ConfirmationDialog } from "@/components/shared/confirmation-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CONDITION_LABELS,
  CARD_CONDITIONS,
  CURRENCY_OPTIONS,
  LANGUAGE_OPTIONS,
  normalizeUserPreferences,
  type UserPreferences,
} from "@/lib/settings/preferences";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import type { ScanUsageSummary } from "@/lib/entitlements";
import {
  PLAN_DEFINITIONS,
  TEST_DRIVE_PACK,
  TOP_UP_PACKS,
  formatPlanPrice,
  getPlanDefinition,
  type BillingInterval,
} from "@/lib/billing/plans";
import {
  PrivacyRequestsSection,
  type ShopifyPrivacyRequestView,
} from "@/components/settings/privacy-requests-section";

type SettingsSection =
  | "profile"
  | "security"
  | "appearance"
  | "notifications"
  | "scanning"
  | "inventory"
  | "business"
  | "team"
  | "billing"
  | "privacy";

type SettingsGroup = "personal" | "preferences" | "business";

interface LocationOption {
  id: string;
  code: string;
  path: string;
}

interface TeamMember {
  id: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  role: BusinessRole;
  joinedAt: string;
  isCurrentUser: boolean;
}

interface SettingsWorkspaceProps {
  user: {
    fullName: string | null;
    email: string | null;
    avatarUrl: string | null;
  };
  role: BusinessRole | null;
  canManageBusiness: boolean;
  business: Business;
  preferences: UserPreferences;
  locations: LocationOption[];
  connectedProviders: string[];
  hasEmailIdentity: boolean;
  scanUsage: ScanUsageSummary;
  connectedMarketplaces: number;
  monthLabel: string;
  teamMembers: TeamMember[];
  privacyRequests: ShopifyPrivacyRequestView[];
  billingAvailable: boolean;
}

interface SectionMessage {
  tone: "success" | "error" | "info";
  text: string;
}

const GROUP_LABELS: Record<SettingsGroup, string> = {
  personal: "Personal",
  preferences: "Preferences",
  business: "Business",
};

const NAV_ITEMS: Array<{
  id: SettingsSection;
  label: string;
  group: SettingsGroup;
  icon: React.ComponentType<{ className?: string }>;
  keywords: string;
}> = [
  {
    id: "profile",
    label: "My Profile",
    group: "personal",
    icon: UserRound,
    keywords: "profile name email avatar picture photo account",
  },
  {
    id: "security",
    label: "Security",
    group: "personal",
    icon: ShieldCheck,
    keywords: "security password sign in login providers reset sign out",
  },
  {
    id: "appearance",
    label: "Appearance",
    group: "personal",
    icon: Palette,
    keywords: "appearance theme light dark system display",
  },
  {
    id: "notifications",
    label: "Notifications",
    group: "personal",
    icon: Bell,
    keywords: "notifications alerts email push",
  },
  {
    id: "scanning",
    label: "Scanning",
    group: "preferences",
    icon: ScanLine,
    keywords: "scanning scanner default game language condition review games",
  },
  {
    id: "inventory",
    label: "Inventory",
    group: "preferences",
    icon: Boxes,
    keywords: "inventory location condition currency defaults sku import",
  },
  {
    id: "business",
    label: "Business Details",
    group: "business",
    icon: Building2,
    keywords: "business name currency time zone timezone sku prefix",
  },
  {
    id: "team",
    label: "Team & Permissions",
    group: "business",
    icon: Users,
    keywords: "team members permissions roles access workspace",
  },
  {
    id: "billing",
    label: "Billing & Subscription",
    group: "business",
    icon: CreditCard,
    keywords: "billing subscription plan usage invoices payment",
  },
  {
    id: "privacy",
    label: "Privacy Requests",
    group: "business",
    icon: ShieldCheck,
    keywords: "privacy shopify customer data request gdpr redact personal data",
  },
];

const SECTION_TITLES: Record<SettingsSection, string> = {
  profile: "My Profile",
  security: "Security",
  appearance: "Appearance",
  notifications: "Notifications",
  scanning: "Scanning",
  inventory: "Inventory",
  business: "Business Details",
  team: "Team & Permissions",
  billing: "Billing & Subscription",
  privacy: "Privacy Requests",
};

const SECTION_DESCRIPTIONS: Record<SettingsSection, string> = {
  profile: "Update your name and profile picture. Email changes use a secure confirmation flow.",
  security: "Manage your password, connected sign-in methods, and current session.",
  appearance: "Choose how DeckLedger looks on this device.",
  notifications: "Check which alerts DeckLedger can send in this version.",
  scanning: "Set your personal scanning defaults. Other team members keep their own.",
  inventory: "Set defaults for new inventory records and imports.",
  business: "Shared details used across inventory, listings, and reports.",
  privacy:
    "Review Shopify customer data requests, download the matching order data, and mark requests handled.",
  team: "Review workspace members and what each role can do.",
  billing: "Review your current plan and usage.",
};

function initialsFor(name: string | null, email: string | null): string {
  if (name?.trim()) {
    return name
      .trim()
      .split(" ")
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }
  return email?.slice(0, 2).toUpperCase() || "DL";
}

function SectionMessageView({ message }: { message: SectionMessage | null }) {
  if (!message) return null;
  if (message.tone === "success") {
    return (
      <Alert className="border-emerald-500/30 bg-emerald-500/5 py-2">
        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        <AlertDescription className="text-xs text-foreground">
          {message.text}
        </AlertDescription>
      </Alert>
    );
  }
  if (message.tone === "error") {
    return (
      <Alert variant="destructive" className="py-2">
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription className="text-xs">{message.text}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert className="py-2">
      <Info className="h-4 w-4" />
      <AlertDescription className="text-xs">{message.text}</AlertDescription>
    </Alert>
  );
}

function FormActions({
  dirty,
  saving,
  onCancel,
  saveLabel = "Save Changes",
  disabled = false,
}: {
  dirty: boolean;
  saving: boolean;
  onCancel: () => void;
  saveLabel?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-end">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onCancel}
        disabled={!dirty || saving}
      >
        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
        Cancel
      </Button>
      <Button type="submit" size="sm" disabled={!dirty || saving || disabled}>
        {saving ? (
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        ) : (
          <Save className="mr-1.5 h-3.5 w-3.5" />
        )}
        {saving ? "Saving..." : saveLabel}
      </Button>
    </div>
  );
}

async function readJson(response: Response) {
  return response.json().catch(() => ({}));
}

function ProfileSection({
  user,
  hasEmailIdentity,
  onSaved,
  onDirtyChange,
}: {
  user: SettingsWorkspaceProps["user"];
  hasEmailIdentity: boolean;
  onSaved: (profile: { fullName: string; avatarUrl: string | null }) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const savedName = user.fullName ?? "";
  const savedAvatar = user.avatarUrl ?? "";
  const savedEmail = user.email ?? "";

  const [name, setName] = useState(savedName);
  const [avatarUrl, setAvatarUrl] = useState(savedAvatar);
  const [avatarPreview, setAvatarPreview] = useState("");
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SectionMessage | null>(null);

  const [emailDialogOpen, setEmailDialogOpen] = useState(false);
  const [emailDraft, setEmailDraft] = useState(savedEmail);
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailMessage, setEmailMessage] = useState<SectionMessage | null>(null);

  const dirty = name.trim() !== savedName || avatarUrl.trim() !== savedAvatar;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  async function handleAvatarFile(file: File | null) {
    if (!file) return;
    setMessage(null);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setMessage({ tone: "error", text: "Use a JPEG, PNG, or WebP image." });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setMessage({ tone: "error", text: "Profile pictures must be 5 MB or smaller." });
      return;
    }
    const localPreview = URL.createObjectURL(file);
    setAvatarPreview(localPreview);
    setAvatarUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/settings/account/avatar", {
        method: "POST",
        body,
      });
      const json = await readJson(res);
      if (!res.ok || !json.url) {
        setAvatarPreview("");
        setMessage({
          tone: "error",
          text: json.error || "Could not upload profile picture.",
        });
        return;
      }
      setAvatarUrl(json.url as string);
      setAvatarPreview(json.url as string);
    } catch {
      setAvatarPreview("");
      setMessage({
        tone: "error",
        text: "Network error while uploading profile picture.",
      });
    } finally {
      URL.revokeObjectURL(localPreview);
      setAvatarUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSaving(true);
    try {
      const res = await fetch("/api/settings/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_profile",
          full_name: name.trim(),
          avatar_url: avatarUrl.trim(),
        }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setMessage({
          tone: "error",
          text: json.error || "We could not save your profile. Please try again.",
        });
        return;
      }
      const saved = {
        fullName: (json.profile.fullName as string | null) ?? "",
        avatarUrl: (json.profile.avatarUrl as string | null) ?? null,
      };
      setName(saved.fullName);
      setAvatarUrl(saved.avatarUrl ?? "");
      setAvatarPreview(saved.avatarUrl ?? "");
      onSaved(saved);
      setMessage({ tone: "success", text: "Profile updated." });
      notify({ title: "Profile updated", variant: "success" });
      router.refresh();
    } catch {
      setMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateEmail(e: React.FormEvent) {
    e.preventDefault();
    setEmailMessage(null);
    setEmailSaving(true);
    try {
      const res = await fetch("/api/settings/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change_email",
          email: emailDraft.trim(),
        }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setEmailMessage({
          tone: "error",
          text: json.error || "We could not start the email change. Please try again.",
        });
        return;
      }
      setEmailMessage({ tone: "success", text: json.message });
      notify({ title: "Email change started", variant: "success" });
    } catch {
      setEmailMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setEmailSaving(false);
    }
  }

  function handleCancelProfile() {
    setName(savedName);
    setAvatarUrl(savedAvatar);
    setAvatarPreview("");
    setMessage(null);
  }

  const shownAvatar = avatarPreview || avatarUrl;

  return (
    <div className="space-y-3">
      <SectionMessageView message={message} />
      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="text-sm">Profile Information</CardTitle>
        </CardHeader>
        <CardContent className="px-4 pb-4 pt-0">
          <form onSubmit={handleSaveProfile} className="space-y-3">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="flex items-center gap-3 sm:w-36 sm:flex-col sm:items-start">
                <Avatar className="h-16 w-16 border">
                  {shownAvatar.trim() ? (
                    <AvatarImage src={shownAvatar.trim()} alt="Profile picture" />
                  ) : null}
                  <AvatarFallback className="bg-primary/10 text-base font-semibold text-primary">
                    {initialsFor(name, savedEmail)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-wrap gap-1.5">
                  <input
                    ref={fileInputRef}
                    id="settings-avatar-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => void handleAvatarFile(e.target.files?.[0] ?? null)}
                  />
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={avatarUploading || saving}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {avatarUploading ? (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    ) : (
                      <Upload className="mr-1 h-3 w-3" />
                    )}
                    Upload
                  </Button>
                  {shownAvatar && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={avatarUploading || saving}
                      onClick={() => {
                        setAvatarUrl("");
                        setAvatarPreview("");
                      }}
                    >
                      Remove
                    </Button>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground">
                  JPEG, PNG, or WebP. Max 5 MB.
                </p>
              </div>

              <div className="grid flex-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="settings-display-name" className="text-xs">
                    Display Name
                  </Label>
                  <Input
                    id="settings-display-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                    placeholder="Your name"
                    disabled={saving || avatarUploading}
                    className="h-8 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="settings-email" className="text-xs">
                    Email Address
                  </Label>
                  {hasEmailIdentity ? (
                    <div className="flex items-center gap-2">
                      <Input
                        id="settings-email"
                        type="email"
                        value={savedEmail}
                        readOnly
                        disabled
                        className="h-8 text-sm"
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="h-8 shrink-0"
                        onClick={() => {
                          setEmailDraft(savedEmail);
                          setEmailMessage(null);
                          setEmailDialogOpen(true);
                        }}
                      >
                        Change Email
                      </Button>
                    </div>
                  ) : (
                    <p className="rounded-xl border bg-muted/30 px-2.5 py-2 text-[11px] text-muted-foreground">
                      Managed by your sign-in provider.
                    </p>
                  )}
                  {hasEmailIdentity && (
                    <p className="text-[10px] text-muted-foreground">
                      Email changes require confirmation from your inbox.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <FormActions
              dirty={dirty}
              saving={saving}
              onCancel={handleCancelProfile}
              saveLabel="Save Changes"
              disabled={avatarUploading}
            />
          </form>
        </CardContent>
      </Card>

      <Dialog
        open={emailDialogOpen}
        onOpenChange={(open) => {
          if (!open && !emailSaving) setEmailDialogOpen(false);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change Email Address</DialogTitle>
            <DialogDescription className="text-xs">
              Enter the new address. Supabase sends a confirmation link before
              the sign-in email changes.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpdateEmail} className="space-y-3">
            <SectionMessageView message={emailMessage} />
            <div className="space-y-1">
              <Label htmlFor="settings-new-email" className="text-xs">
                New Email Address
              </Label>
              <Input
                id="settings-new-email"
                type="email"
                required
                value={emailDraft}
                onChange={(e) => setEmailDraft(e.target.value)}
                disabled={emailSaving || emailMessage?.tone === "success"}
                className="h-8 text-sm"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={emailSaving}
                onClick={() => setEmailDialogOpen(false)}
              >
                Cancel
              </Button>
              {emailMessage?.tone === "success" ? (
                <Button
                  type="button"
                  onClick={() => setEmailDialogOpen(false)}
                >
                  Done
                </Button>
              ) : (
                <Button
                  type="submit"
                  disabled={emailSaving || emailDraft.trim() === savedEmail}
                >
                  {emailSaving && (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  )}
                  Send Confirmation
                </Button>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SecuritySection({
  connectedProviders,
  hasEmailIdentity,
}: {
  connectedProviders: string[];
  hasEmailIdentity: boolean;
}) {
  const router = useRouter();
  const { notify } = useToast();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [message, setMessage] = useState<SectionMessage | null>(null);

  const hasGoogle = connectedProviders.includes("google");
  const hasApple = connectedProviders.includes("apple");

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (newPassword.length < 8) {
      setMessage({ tone: "error", text: "Password must be at least 8 characters." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage({ tone: "error", text: "The two passwords do not match." });
      return;
    }
    setPasswordSaving(true);
    try {
      const res = await fetch("/api/settings/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change_password",
          new_password: newPassword,
        }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setMessage({
          tone: "error",
          text: json.error || "We could not update your password. Please try again.",
        });
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setPasswordOpen(false);
      setMessage({ tone: "success", text: json.message || "Password updated." });
      notify({ title: "Password updated", variant: "success" });
    } catch {
      setMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleSendReset() {
    setMessage(null);
    setResetSending(true);
    try {
      const res = await fetch("/api/settings/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_password_reset" }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setMessage({
          tone: "error",
          text: json.error || "We could not send the reset email. Please try again.",
        });
        return;
      }
      setMessage({ tone: "success", text: json.message });
      notify({ title: "Reset email sent", variant: "success" });
    } catch {
      setMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setResetSending(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    const supabase = createSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    router.push("/login");
    router.refresh();
  }

  const providers: Array<{ key: string; label: string; badge?: string }> = [];
  if (hasEmailIdentity) {
    providers.push({ key: "email", label: "Email and Password" });
  }
  if (hasGoogle) providers.push({ key: "google", label: "Google", badge: "G" });
  if (hasApple) providers.push({ key: "apple", label: "Apple", badge: "A" });

  return (
    <div className="space-y-3">
      <SectionMessageView message={message} />
      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <KeyRound className="h-4 w-4 text-primary" />
            Password
          </CardTitle>
          <CardDescription className="text-[11px]">
            {hasEmailIdentity
              ? "Change your password or send a reset link to your email."
              : "Password sign-in is not enabled for this account."}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4 pb-3 pt-0">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!hasEmailIdentity}
              onClick={() => {
                setNewPassword("");
                setConfirmPassword("");
                setPasswordOpen(true);
              }}
            >
              <KeyRound className="mr-1.5 h-3.5 w-3.5" />
              Change Password
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!hasEmailIdentity || resetSending}
              onClick={() => void handleSendReset()}
            >
              {resetSending ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Mail className="mr-1.5 h-3.5 w-3.5" />
              )}
              Send Password Reset Email
            </Button>
          </div>
          {!hasEmailIdentity && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              Use your connected sign-in method to manage your password.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Connected Sign-In Methods
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 pb-4 pt-0">
          {providers.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No sign-in methods were found for this account.
            </p>
          ) : (
            <div className="divide-y rounded-xl border">
              {providers.map((provider) => (
                <div
                  key={provider.key}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    {provider.badge ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded bg-muted text-[10px] font-semibold">
                        {provider.badge}
                      </span>
                    ) : (
                      <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    <span className="font-medium">{provider.label}</span>
                  </div>
                  <Badge
                    variant="secondary"
                    className="border-emerald-500/25 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                  >
                    Connected
                  </Badge>
                </div>
              ))}
            </div>
          )}
          <p className="mt-2 text-[11px] text-muted-foreground">
            To add or remove a sign-in method, contact support. Two-factor
            authentication and active session management are not supported in
            this version.
          </p>
        </CardContent>
      </Card>

      <Card className="shadow-xs">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Sign out</p>
            <p className="text-[11px] text-muted-foreground">
              End your session on this device.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="text-destructive hover:text-destructive"
          >
            {signingOut ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogOut className="mr-1.5 h-3.5 w-3.5" />
            )}
            Sign Out
          </Button>
        </CardContent>
      </Card>

      <Dialog
        open={passwordOpen}
        onOpenChange={(open) => {
          if (!open && !passwordSaving) setPasswordOpen(false);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change Password</DialogTitle>
            <DialogDescription className="text-xs">
              Use at least 8 characters. You stay signed in after the change.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleChangePassword} className="space-y-3">
            <SectionMessageView message={message} />
            <div className="space-y-1">
              <Label htmlFor="settings-new-password" className="text-xs">
                New Password
              </Label>
              <Input
                id="settings-new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                disabled={passwordSaving}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="settings-confirm-password" className="text-xs">
                Confirm Password
              </Label>
              <Input
                id="settings-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={8}
                disabled={passwordSaving}
                className="h-8 text-sm"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={passwordSaving}
                onClick={() => setPasswordOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={passwordSaving || !newPassword || !confirmPassword}
              >
                {passwordSaving && (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                )}
                Update Password
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const options: Array<{
    value: "light" | "dark" | "system";
    label: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { value: "light", label: "Light", description: "Bright interface", icon: Sun },
    { value: "dark", label: "Dark", description: "Dim interface", icon: Moon },
    {
      value: "system",
      label: "System Default",
      description: "Match your device",
      icon: Monitor,
    },
  ];

  return (
    <Card className="shadow-xs">
      <CardHeader className="px-4 pb-2 pt-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Palette className="h-4 w-4 text-primary" />
          Theme
        </CardTitle>
        <CardDescription className="text-[11px]">
          Changes apply immediately and are saved for this browser.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-4 pb-4 pt-0">
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
          {options.map((option) => {
            const Icon = option.icon;
            const selected = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setTheme(option.value)}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  selected
                    ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                    : "hover:bg-muted/40"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    selected ? "text-primary" : "text-muted-foreground"
                  }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium">{option.label}</span>
                  <span className="block text-[10px] text-muted-foreground">
                    {option.description}
                  </span>
                </span>
                {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function NotificationsSection() {
  const items = [
    "New orders",
    "Orders awaiting fulfillment",
    "Failed marketplace synchronization",
    "Unidentified cards",
    "Scans requiring review",
    "Repricing suggestions",
    "Low inventory",
    "Import errors",
  ];
  return (
    <Card className="shadow-xs">
      <CardHeader className="px-4 pb-2 pt-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <BellOff className="h-4 w-4 text-primary" />
          Notifications are not available yet
        </CardTitle>
        <CardDescription className="text-[11px]">
          DeckLedger does not send email or push alerts in this version. You
          will find updates in their workspace pages.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-4 pb-4 pt-0">
        <div className="grid gap-1.5 sm:grid-cols-2">
          {items.map((item) => (
            <div
              key={item}
              className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] text-muted-foreground"
            >
              <span>{item}</span>
              <Badge variant="outline" className="shrink-0 text-[10px]">
                Unavailable
              </Badge>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function ScanningSection({
  preferences,
  onSaved,
  onDirtyChange,
}: {
  preferences: UserPreferences;
  onSaved: (preferences: UserPreferences) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const { notify } = useToast();
  const [draft, setDraft] = useState<UserPreferences>(() => ({
    ...preferences,
  }));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SectionMessage | null>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(preferences);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  function update<K extends keyof UserPreferences>(
    key: K,
    value: UserPreferences[K]
  ) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setMessage(null);
  }

  function toggleGame(slug: string) {
    update(
      "preferredGames",
      draft.preferredGames.includes(slug)
        ? draft.preferredGames.filter((item) => item !== slug)
        : [...draft.preferredGames, slug]
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: draft }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setMessage({
          tone: "error",
          text: json.error || "We could not save your preferences. Please try again.",
        });
        return;
      }
      const normalized = normalizeUserPreferences(json.preferences ?? draft);
      setDraft(normalized);
      onSaved(normalized);
      setMessage({ tone: "success", text: "Scanning preferences saved." });
      notify({ title: "Scanning preferences saved", variant: "success" });
      router.refresh();
    } catch {
      setMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setDraft({ ...preferences });
    setMessage(null);
  }

  const gameItems: Record<string, string> = {
    auto: "Auto Detect",
    ...Object.fromEntries(SUPPORTED_GAMES.map((game) => [game.slug, game.name])),
  };
  const languageItems = Object.fromEntries(
    LANGUAGE_OPTIONS.map((option) => [option.value, option.label])
  );

  return (
    <div className="space-y-3">
      <SectionMessageView message={message} />
      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="text-sm">Scanning defaults</CardTitle>
          <CardDescription className="text-[11px]">
            Personal settings for this business. Other team members keep their own.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4 pb-4 pt-0">
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="scan-default-game" className="text-xs">
                  Default Card Game
                </Label>
                <Select
                  items={gameItems}
                  value={draft.defaultGame}
                  onValueChange={(value) => {
                    if (value) update("defaultGame", value);
                  }}
                >
                  <SelectTrigger id="scan-default-game" className="h-8 w-full text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto Detect</SelectItem>
                    {SUPPORTED_GAMES.map((game) => (
                      <SelectItem key={game.slug} value={game.slug}>
                        {game.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  Starting game hint when you open scanning.
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="scan-default-language" className="text-xs">
                  Default Language
                </Label>
                <Select
                  items={languageItems}
                  value={draft.defaultLanguage}
                  onValueChange={(value) => {
                    if (value) update("defaultLanguage", value);
                  }}
                >
                  <SelectTrigger id="scan-default-language" className="h-8 w-full text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LANGUAGE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  Recognition hint. Detected script still takes priority.
                </p>
              </div>
            </div>

            <div className="border-t pt-3">
              <h4 className="mb-1.5 text-xs font-semibold">Scanning behavior</h4>
              <div className="divide-y rounded-xl border">
                {[
                  {
                    id: "scan-continuous",
                    label: "Continuous Mobile Scanning",
                    description:
                      "Start the live camera automatically when the mobile scanner opens.",
                    checked: draft.continuousMobileScanning,
                    onChange: (checked: boolean) =>
                      update("continuousMobileScanning", checked),
                  },
                  {
                    id: "scan-suggestions",
                    label: "Show Recognition Suggestions",
                    description:
                      "Show ranked catalog suggestions in the card review dialog.",
                    checked: draft.showRecognitionSuggestions,
                    onChange: (checked: boolean) =>
                      update("showRecognitionSuggestions", checked),
                  },
                  {
                    id: "scan-latest",
                    label: "Show Latest Recognized Card",
                    description:
                      "Show a small summary above the scan results table.",
                    checked: draft.showLatestRecognizedCard,
                    onChange: (checked: boolean) =>
                      update("showLatestRecognizedCard", checked),
                  },
                ].map((row) => (
                  <div
                    key={row.id}
                    className="flex items-start justify-between gap-3 px-3 py-2"
                  >
                    <div className="space-y-0.5">
                      <Label htmlFor={row.id} className="text-xs font-medium">
                        {row.label}
                      </Label>
                      <p className="text-[10px] text-muted-foreground">
                        {row.description}
                      </p>
                    </div>
                    <Switch
                      id={row.id}
                      checked={row.checked}
                      onCheckedChange={row.onChange}
                    />
                  </div>
                ))}
                <div className="flex items-start justify-between gap-3 px-3 py-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                      <p className="text-xs font-medium">
                        Require Review for Uncertain Matches
                      </p>
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      Low-confidence scans always go to review. This safeguard
                      cannot be turned off.
                    </p>
                  </div>
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    Always on
                  </Badge>
                </div>
              </div>
            </div>

            <div className="space-y-1 border-t pt-3">
              <Label htmlFor="scan-condition-mode" className="text-xs">
                Card Condition
              </Label>
              <Select
                items={{
                  ai_assisted: "AI-Assisted Estimate",
                  manual_confirmation: "Manual Confirmation",
                }}
                value={draft.conditionMode}
                onValueChange={(value) => {
                  if (
                    value === "ai_assisted" ||
                    value === "manual_confirmation"
                  ) {
                    update("conditionMode", value);
                  }
                }}
              >
                <SelectTrigger
                  id="scan-condition-mode"
                  className="h-8 w-full text-sm sm:w-64"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ai_assisted">AI-Assisted Estimate</SelectItem>
                  <SelectItem value="manual_confirmation">
                    Manual Confirmation
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">
                {draft.conditionMode === "manual_confirmation"
                  ? "Scans keep a condition estimate of Review Required until you confirm the condition."
                  : "Scans show an AI condition estimate. You can still override it during review."}
              </p>
            </div>

            <div className="space-y-1.5 border-t pt-3">
              <div>
                <h4 className="text-xs font-semibold">Preferred Card Games</h4>
                <p className="text-[10px] text-muted-foreground">
                  Selected games appear first in game lists and filters.
                </p>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-3">
                {SUPPORTED_GAMES.map((game) => {
                  const selected = draft.preferredGames.includes(game.slug);
                  return (
                    <button
                      key={game.slug}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleGame(game.slug)}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                        selected
                          ? "border-primary/40 bg-primary/8 text-foreground"
                          : "hover:bg-muted/40"
                      }`}
                    >
                      <span className="font-medium">{game.name}</span>
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded border ${
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border"
                        }`}
                      >
                        {selected && <Check className="h-3 w-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <FormActions dirty={dirty} saving={saving} onCancel={handleCancel} />
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function InventorySection({
  preferences,
  locations,
  businessCurrency,
  onSaved,
  onDirtyChange,
}: {
  preferences: UserPreferences;
  locations: LocationOption[];
  businessCurrency: string;
  onSaved: (preferences: UserPreferences) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const { notify } = useToast();
  const [draft, setDraft] = useState<UserPreferences>(() => ({
    ...preferences,
  }));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SectionMessage | null>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(preferences);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  function update<K extends keyof UserPreferences>(
    key: K,
    value: UserPreferences[K]
  ) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setMessage(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: draft }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setMessage({
          tone: "error",
          text: json.error || "We could not save your preferences. Please try again.",
        });
        return;
      }
      const normalized = normalizeUserPreferences(json.preferences ?? draft);
      setDraft(normalized);
      onSaved(normalized);
      setMessage({ tone: "success", text: "Inventory preferences saved." });
      notify({ title: "Inventory preferences saved", variant: "success" });
      router.refresh();
    } catch {
      setMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setDraft({ ...preferences });
    setMessage(null);
  }

  const locationItems: Record<string, string> = {
    none: "No default location",
    ...Object.fromEntries(
      locations.map((location) => [
        location.id,
        `${location.code} — ${location.path}`,
      ])
    ),
  };
  const currencyItems: Record<string, string> = {
    business: `Use business currency (${businessCurrency})`,
    ...Object.fromEntries(
      CURRENCY_OPTIONS.map((option) => [option.value, option.label])
    ),
  };
  const conditionItems = Object.fromEntries(
    CARD_CONDITIONS.map((condition) => [
      condition,
      CONDITION_LABELS[condition],
    ])
  );

  return (
    <div className="space-y-3">
      <SectionMessageView message={message} />
      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="text-sm">Inventory defaults</CardTitle>
          <CardDescription className="text-[11px]">
            Personal defaults for new inventory records and CSV imports.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4 pb-4 pt-0">
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="inventory-default-location" className="text-xs">
                  Default Storage Location
                </Label>
                <Select
                  items={locationItems}
                  value={draft.defaultInventoryLocationId ?? "none"}
                  onValueChange={(value) => {
                    if (value) {
                      update(
                        "defaultInventoryLocationId",
                        value === "none" ? null : value
                      );
                    }
                  }}
                >
                  <SelectTrigger
                    id="inventory-default-location"
                    className="h-8 w-full text-sm"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No default location</SelectItem>
                    {locations.map((location) => (
                      <SelectItem key={location.id} value={location.id}>
                        {location.code} — {location.path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  Pre-filled on the Add Card form and new imports.
                </p>
              </div>

              <div className="space-y-1">
                <Label htmlFor="inventory-default-condition" className="text-xs">
                  Default Card Condition
                </Label>
                <Select
                  items={conditionItems}
                  value={draft.defaultCondition}
                  onValueChange={(value) => {
                    if (value) {
                      const allowed = CARD_CONDITIONS.find(
                        (condition) => condition === value
                      );
                      if (allowed) update("defaultCondition", allowed);
                    }
                  }}
                >
                  <SelectTrigger
                    id="inventory-default-condition"
                    className="h-8 w-full text-sm"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CARD_CONDITIONS.map((condition) => (
                      <SelectItem key={condition} value={condition}>
                        {CONDITION_LABELS[condition]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  Pre-filled when you add a card manually.
                </p>
              </div>

              <div className="space-y-1">
                <Label htmlFor="inventory-default-currency" className="text-xs">
                  Default Currency
                </Label>
                <Select
                  items={currencyItems}
                  value={draft.defaultCurrency ?? "business"}
                  onValueChange={(value) => {
                    if (value) {
                      update(
                        "defaultCurrency",
                        value === "business" ? null : value
                      );
                    }
                  }}
                >
                  <SelectTrigger
                    id="inventory-default-currency"
                    className="h-8 w-full text-sm"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="business">
                      Use business currency ({businessCurrency})
                    </SelectItem>
                    {CURRENCY_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-muted-foreground">
                  Used for new inventory records you create.
                </p>
              </div>
            </div>

            <div className="space-y-1.5 border-t pt-3">
              <h4 className="text-xs font-semibold">Business-managed rules</h4>
              <div className="space-y-1.5 rounded-xl border bg-muted/20 p-2.5 text-[11px]">
                <div className="flex items-start gap-2">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">
                      Automatic SKU generation:
                    </span>{" "}
                    New records always receive a unique SKU. The SKU prefix is
                    set in Business Details.
                  </p>
                </div>
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">
                      Duplicate handling:
                    </span>{" "}
                    Choose ask, add separately, or merge compatible rows on each
                    CSV import. DeckLedger never merges different printings,
                    conditions, languages, or finishes.
                  </p>
                </div>
              </div>
            </div>

            <FormActions dirty={dirty} saving={saving} onCancel={handleCancel} />
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function BusinessSection({
  business,
  canManageBusiness,
  onSaved,
  onDirtyChange,
}: {
  business: Business;
  canManageBusiness: boolean;
  onSaved: (business: Business) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const { notify } = useToast();
  const [name, setName] = useState(business.name);
  const [currency, setCurrency] = useState(business.base_currency || "USD");
  const [skuPrefix, setSkuPrefix] = useState(business.sku_prefix || "DL");
  const [timezone, setTimezone] = useState(business.timezone || "UTC");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SectionMessage | null>(null);
  const [saved, setSaved] = useState({
    name: business.name,
    currency: business.base_currency || "USD",
    skuPrefix: business.sku_prefix || "DL",
    timezone: business.timezone || "UTC",
  });

  const dirty =
    name.trim() !== saved.name ||
    currency.toUpperCase() !== saved.currency.toUpperCase() ||
    skuPrefix.trim().toUpperCase() !== saved.skuPrefix.toUpperCase() ||
    timezone.trim() !== saved.timezone;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const currencyItems = useMemo(() => {
    const options: Record<string, string> = Object.fromEntries(
      CURRENCY_OPTIONS.map((option) => [option.value, option.label])
    );
    if (!options[saved.currency.toUpperCase()]) {
      options[saved.currency.toUpperCase()] = saved.currency.toUpperCase();
    }
    return options;
  }, [saved.currency]);

  const timezoneOptions = useMemo(() => {
    let zones: string[] = [];
    try {
      const supported = (
        Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
      ).supportedValuesOf?.("timeZone");
      if (supported?.length) zones = supported;
    } catch {
      zones = [];
    }
    if (!zones.length) {
      zones = [
        "UTC",
        "America/New_York",
        "America/Chicago",
        "America/Denver",
        "America/Los_Angeles",
        "Europe/London",
        "Europe/Berlin",
        "Asia/Tokyo",
        "Australia/Sydney",
      ];
    }
    if (!zones.includes("UTC")) zones = ["UTC", ...zones];
    if (!zones.includes(saved.timezone)) zones = [saved.timezone, ...zones];
    return zones;
  }, [saved.timezone]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageBusiness) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/businesses/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          base_currency: currency.toUpperCase(),
          sku_prefix: skuPrefix.trim().toUpperCase(),
          timezone: timezone.trim(),
        }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setMessage({
          tone: "error",
          text: json.error || "We could not save business settings. Please try again.",
        });
        return;
      }
      const updated = json.business as Business;
      const nextSaved = {
        name: updated.name,
        currency: updated.base_currency,
        skuPrefix: updated.sku_prefix,
        timezone: updated.timezone,
      };
      setSaved(nextSaved);
      setName(nextSaved.name);
      setCurrency(nextSaved.currency);
      setSkuPrefix(nextSaved.skuPrefix);
      setTimezone(nextSaved.timezone);
      onSaved(updated);
      setMessage({ tone: "success", text: "Business settings saved." });
      notify({ title: "Business settings saved", variant: "success" });
      router.refresh();
    } catch {
      setMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setName(saved.name);
    setCurrency(saved.currency);
    setSkuPrefix(saved.skuPrefix);
    setTimezone(saved.timezone);
    setMessage(null);
  }

  return (
    <div className="space-y-3">
      <SectionMessageView message={message} />
      {!canManageBusiness && (
        <Alert className="py-2">
          <Lock className="h-4 w-4" />
          <AlertDescription className="text-xs">
            You can view these settings, but only a business owner or admin can
            change them.
          </AlertDescription>
        </Alert>
      )}
      <Card className="shadow-xs">
        <CardContent className="px-4 pb-4 pt-4">
          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <h4 className="text-xs font-semibold">Business Information</h4>
              <p className="mb-2 text-[10px] text-muted-foreground">
                Shared across every member of this workspace.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="business-name" className="text-xs">
                    Business Name
                  </Label>
                  <Input
                    id="business-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    minLength={2}
                    maxLength={80}
                    disabled={!canManageBusiness || saving}
                    className="h-8 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="business-currency" className="text-xs">
                    Default Currency
                  </Label>
                  <Select
                    items={currencyItems}
                    value={currency.toUpperCase()}
                    onValueChange={(value) => {
                      if (value) setCurrency(value);
                    }}
                    disabled={!canManageBusiness || saving}
                  >
                    <SelectTrigger
                      id="business-currency"
                      className="h-8 w-full text-sm"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(currencyItems).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground">
                    Used for inventory values and reports.
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="business-timezone" className="text-xs">
                    Time Zone
                  </Label>
                  <select
                    id="business-timezone"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    disabled={!canManageBusiness || saving}
                    className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
                  >
                    {timezoneOptions.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-muted-foreground">
                    Used for business reports and dates.
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t pt-3">
              <h4 className="text-xs font-semibold">Inventory Configuration</h4>
              <p className="mb-2 text-[10px] text-muted-foreground">
                Default SKU generation for new records.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="business-sku-prefix" className="text-xs">
                    SKU Generation Prefix
                  </Label>
                  <Input
                    id="business-sku-prefix"
                    value={skuPrefix}
                    onChange={(e) =>
                      setSkuPrefix(e.target.value.toUpperCase())
                    }
                    maxLength={8}
                    disabled={!canManageBusiness || saving}
                    className="h-8 font-mono text-sm uppercase"
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Starts new SKUs. Use 1 to 8 letters, numbers, or hyphens.
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t pt-3">
              <h4 className="text-xs font-semibold">Marketplace Preferences</h4>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Marketplace accounts, regions, default listing settings, and
                pricing preferences are managed on their workspace pages.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/marketplaces" />}
                >
                  Manage Marketplaces
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/listings/settings/smart-pricing" />}
                >
                  Listing Pricing
                </Button>
              </div>
            </div>

            <FormActions
              dirty={dirty}
              saving={saving}
              onCancel={handleCancel}
              disabled={!canManageBusiness}
            />
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function TeamSection({
  members,
  canManageBusiness,
}: {
  members: TeamMember[];
  canManageBusiness: boolean;
}) {
  const roleDescriptions: Array<{ role: BusinessRole; summary: string }> = [
    {
      role: "owner",
      summary: "Full access, including business settings, team, and billing.",
    },
    {
      role: "admin",
      summary: "Manage business settings, inventory, listings, and team operations.",
    },
    {
      role: "staff",
      summary: "Work with scanning, inventory, listings, orders, and pick lists.",
    },
    {
      role: "viewer",
      summary: "Read-only access. Creating and editing operational data is disabled.",
    },
  ];

  return (
    <div className="space-y-3">
      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Users className="h-4 w-4 text-primary" />
            Workspace Members
          </CardTitle>
          <CardDescription className="text-[11px]">
            {members.length} member{members.length === 1 ? "" : "s"} in this
            business workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 px-4 pb-4 pt-0">
          {members.length === 0 ? (
            <p className="rounded-xl border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">
              No workspace members were returned for this account.
            </p>
          ) : (
            <div className="divide-y rounded-xl border">
              {members.map((member) => (
                <div
                  key={member.id}
                  className="flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar className="h-7 w-7 border">
                      {member.avatarUrl ? (
                        <AvatarImage
                          src={member.avatarUrl}
                          alt={member.name || member.email || "Member"}
                        />
                      ) : null}
                      <AvatarFallback className="bg-primary/10 text-[10px] font-semibold text-primary">
                        {initialsFor(member.name, member.email)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                        <span className="truncate">
                          {member.name || member.email || "Workspace member"}
                        </span>
                        {member.isCurrentUser && (
                          <Badge variant="outline" className="text-[9px] font-medium">
                            You
                          </Badge>
                        )}
                      </p>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {member.email || "Email unavailable"} · Joined{" "}
                        {new Date(member.joinedAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <Badge
                    variant="secondary"
                    className="w-fit shrink-0 text-[10px] capitalize"
                  >
                    {member.role}
                  </Badge>
                </div>
              ))}
            </div>
          )}
          <Alert className="py-2">
            <Info className="h-4 w-4" />
            <AlertDescription className="text-[11px]">
              {canManageBusiness
                ? "Inviting members, changing roles, and removing access are not available in this version."
                : "Only owners and admins can manage workspace settings or member access. You can review members here."}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>

      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-4 w-4 text-primary" />
            Role Permissions
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5 px-4 pb-4 pt-0">
          {roleDescriptions.map((item) => (
            <div
              key={item.role}
              className="flex flex-col gap-1 rounded-xl border px-2.5 py-2 sm:flex-row sm:items-start sm:gap-3"
            >
              <Badge
                variant="secondary"
                className="w-fit shrink-0 text-[10px] capitalize"
              >
                {item.role}
              </Badge>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {item.summary}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function formatQuotaValue(value: number | null): string {
  if (value === null) return "Unlimited";
  if (value >= Number.MAX_SAFE_INTEGER / 2) return "Unlimited";
  return value.toLocaleString();
}

function BillingSection({
  scanUsage,
  connectedMarketplaces,
  monthLabel,
  memberCount,
  billingAvailable,
  canManageBusiness,
}: {
  scanUsage: ScanUsageSummary;
  connectedMarketplaces: number;
  monthLabel: string;
  memberCount: number;
  billingAvailable: boolean;
  canManageBusiness: boolean;
}) {
  const plan = scanUsage.plan;
  const billingConnected = Boolean(plan.billingProvider);
  const [interval, setInterval] = useState<BillingInterval>("monthly");
  const [checkoutBusy, setCheckoutBusy] = useState<string | null>(null);
  const [billingError, setBillingError] = useState<string | null>(null);

  async function postBilling(path: string, payload: Record<string, unknown>) {
    setBillingError(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.url !== "string") {
        setBillingError(
          typeof data.error === "string"
            ? data.error
            : "Could not start billing. Try again."
        );
        return null;
      }
      return data.url as string;
    } catch {
      setBillingError("Could not reach billing. Check your connection and try again.");
      return null;
    }
  }

  async function startCheckout(key: string, payload: Record<string, unknown>) {
    setCheckoutBusy(key);
    const url = await postBilling("/api/billing/checkout", payload);
    if (url) {
      window.location.assign(url);
      return;
    }
    setCheckoutBusy(null);
  }

  async function openPortal() {
    setCheckoutBusy("portal");
    const url = await postBilling("/api/billing/portal", {});
    if (url) {
      window.location.assign(url);
      return;
    }
    setCheckoutBusy(null);
  }
  const planDefinition = getPlanDefinition(plan.planKey);
  const priceLabel = planDefinition
    ? formatPlanPrice(
        planDefinition,
        (plan.billingInterval === "annual" ? "annual" : "monthly") as BillingInterval
      )
    : billingConnected
      ? "Set by billing provider"
      : "Not configured";
  const trialEndsLabel =
    plan.status === "trialing" && plan.trialEndsAt
      ? new Date(plan.trialEndsAt).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        })
      : null;
  const resetsLabel = (() => {
    const date = new Date(scanUsage.resetsAt);
    if (Number.isNaN(date.getTime())) return "Next month";
    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  })();
  const marketplaceAllowance =
    plan.maxConnectedMarketplaces === null
      ? "Unlimited"
      : `${connectedMarketplaces.toLocaleString()} / ${plan.maxConnectedMarketplaces.toLocaleString()}`;
  const renewalLabel = plan.currentPeriodEnd
    ? new Date(plan.currentPeriodEnd).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : billingConnected
      ? "Managed by billing provider"
      : "No paid subscription";
  const billingRows: Array<[string, string]> = [
    ["Monthly Price", priceLabel],
    ["Monthly AI Scan Allowance", formatQuotaValue(scanUsage.quota)],
    [
      "Bonus Scan Credits",
      scanUsage.bonusCredits > 0
        ? scanUsage.bonusCredits.toLocaleString()
        : "None",
    ],
    ["Scans Remaining", formatQuotaValue(scanUsage.remaining)],
    [
      "Connected Marketplace Allowance",
      plan.maxConnectedMarketplaces === null
        ? "Unlimited"
        : `${connectedMarketplaces.toLocaleString()} / ${plan.maxConnectedMarketplaces.toLocaleString()}`,
    ],
    ...(trialEndsLabel ? [["Trial Ends", trialEndsLabel] as [string, string]] : []),
    ["Subscription Renewal Date", renewalLabel],
    [
      "Billing Status",
      billingConnected
        ? plan.status.replace(/_/g, " ")
        : plan.status === "trialing"
          ? "7-day trial"
          : "Not connected",
    ],
  ];

  return (
    <div className="space-y-3">
      <Card className="shadow-xs">
        <CardHeader className="px-4 pb-2 pt-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <CreditCard className="h-4 w-4 text-primary" />
            {billingConnected ? "Plan and usage" : "Billing is not connected"}
          </CardTitle>
          <CardDescription className="text-[11px]">
            {billingAvailable
              ? "Choose a plan or add scan credits below. Use Manage billing to change or cancel a subscription."
              : billingConnected
                ? "Usage limits are enforced on the server for this workspace plan. Contact billing support to change plans."
                : "This workspace is not connected to a paid billing provider. Scan usage is still tracked and limited by the workspace plan configuration."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 px-4 pb-4 pt-0">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border p-2.5">
              <p className="text-[10px] text-muted-foreground">Current Plan</p>
              <p className="mt-0.5 text-xs font-semibold">{plan.planName}</p>
              <p className="text-[10px] capitalize text-muted-foreground">
                Plan: {plan.planKey.replace(/_/g, " ")} · {plan.status.replace(/_/g, " ")}
              </p>
            </div>
            <div className="rounded-xl border p-2.5">
              <p className="text-[10px] text-muted-foreground">
                AI Scans This Month
              </p>
              <p className="mt-0.5 text-xs font-semibold tabular-nums">
                {scanUsage.used.toLocaleString()} / {formatQuotaValue(scanUsage.quota)}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {monthLabel}
                {typeof scanUsage.userUsed === "number"
                  ? ` · ${scanUsage.userUsed.toLocaleString()} by you`
                  : ""}
                {scanUsage.bonusCredits > 0
                  ? ` · +${scanUsage.bonusCredits.toLocaleString()} bonus`
                  : ""}
              </p>
            </div>
            <div className="rounded-xl border p-2.5">
              <p className="text-[10px] text-muted-foreground">
                Connected Marketplaces
              </p>
              <p className="mt-0.5 text-xs font-semibold tabular-nums">
                {marketplaceAllowance}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {memberCount.toLocaleString()} workspace member{memberCount === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-xl border p-2.5">
              <p className="text-[10px] text-muted-foreground">Quota Resets</p>
              <p className="mt-0.5 text-xs font-semibold">{resetsLabel}</p>
              <p className="text-[10px] text-muted-foreground">UTC monthly period</p>
            </div>
          </div>

          <div className="grid gap-x-6 gap-y-2 border-t pt-3 text-[11px] sm:grid-cols-2">
            {billingRows.map(([label, value]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-3 border-b pb-1.5"
              >
                <span className="text-muted-foreground">{label}</span>
                <span className="font-medium">{value}</span>
              </div>
            ))}
          </div>

          {scanUsage.quotaExceeded ? (
            <Alert className="border-amber-300 py-2">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-[11px]">
                Monthly scan quota reached. New scans are blocked until the quota
                resets on {resetsLabel} UTC.
              </AlertDescription>
            </Alert>
          ) : null}

          {plan.migrationPending ? (
            <Alert className="border-amber-300 py-2">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-[11px]">
                Usage tracking migration 0015 is not applied yet. Scan limits are
                shown from the fallback count until the database migration is applied.
              </AlertDescription>
            </Alert>
          ) : null}

          <Alert className="py-2">
            <Info className="h-4 w-4" />
            <AlertDescription className="text-[11px]">
              {billingConnected
                ? "Plan selection, payment methods, and invoice history are managed by the billing provider and are not editable in DeckLedger."
                : "Plan selection, subscription management, billing history, and payment methods are unavailable until a billing provider is configured. No charges can be created from DeckLedger."}
            </AlertDescription>
          </Alert>

          <div className="border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-medium">Available Plans</p>
              {billingAvailable && canManageBusiness && (billingConnected || plan.status === "trialing") ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={checkoutBusy !== null}
                  onClick={openPortal}
                >
                  {checkoutBusy === "portal" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Manage billing
                </Button>
              ) : null}
            </div>

            {billingAvailable && canManageBusiness ? (
              <div className="mt-2 inline-flex items-center gap-1 rounded-full border p-0.5 text-[11px]">
                {(["monthly", "annual"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setInterval(option)}
                    className={
                      interval === option
                        ? "rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground"
                        : "rounded-full px-3 py-1 text-muted-foreground hover:text-foreground"
                    }
                  >
                    {option === "monthly" ? "Monthly" : "Annual (save 20%)"}
                  </button>
                ))}
              </div>
            ) : null}

            {billingError ? (
              <Alert className="mt-2 border-amber-300 py-2">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription className="text-[11px]">
                  {billingError}
                </AlertDescription>
              </Alert>
            ) : null}

            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {PLAN_DEFINITIONS.map((definition) => {
                const current = definition.key === plan.planKey;
                return (
                  <div
                    key={definition.key}
                    className={
                      current
                        ? "rounded-xl border border-primary/60 bg-primary/5 p-3"
                        : "rounded-xl border p-3"
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold">{definition.name}</p>
                      {current ? (
                        <Badge variant="secondary" className="text-[10px]">
                          Current
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] font-medium">
                      ${definition.monthlyPrice}/mo
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      ${definition.annualMonthlyPrice.toFixed(2)}/mo billed annually
                    </p>
                    <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                      {definition.monthlyScanQuota.toLocaleString()} scans/mo ·{" "}
                      {definition.inventoryLimit === null
                        ? "Unlimited inventory"
                        : `${definition.inventoryLimit.toLocaleString()} cards`}{" "}
                      ·{" "}
                      {definition.marketplaceLimit === null
                        ? "Unlimited marketplaces"
                        : `${definition.marketplaceLimit} marketplace${definition.marketplaceLimit === 1 ? "" : "s"}`}{" "}
                      · {definition.seatLimit} seat
                      {definition.seatLimit === 1 ? "" : "s"}
                    </p>
                    {billingAvailable && canManageBusiness ? (
                      <Button
                        type="button"
                        size="sm"
                        className="mt-3 w-full"
                        variant={definition.popular ? "default" : "outline"}
                        disabled={checkoutBusy !== null}
                        onClick={() =>
                          startCheckout(`plan:${definition.key}`, {
                            kind: "subscription",
                            planKey: definition.key,
                            interval,
                          })
                        }
                      >
                        {checkoutBusy === `plan:${definition.key}` ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : null}
                        {current ? "Switch plan" : "Start 7-Day Trial"}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {billingAvailable && canManageBusiness ? (
              <div className="mt-3 rounded-xl border p-3">
                <p className="text-[11px] font-medium">Extra Scans</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  Top-up packs roll over while your paid plan is active.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={checkoutBusy !== null}
                    onClick={() =>
                      startCheckout("test_drive", { kind: "test_drive" })
                    }
                  >
                    {checkoutBusy === "test_drive" ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    ${TEST_DRIVE_PACK.price} Test Drive Pack ({TEST_DRIVE_PACK.scans} scans, {TEST_DRIVE_PACK.durationDays} days)
                  </Button>
                  {TOP_UP_PACKS.map((pack) => (
                    <Button
                      key={pack.key}
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={checkoutBusy !== null}
                      onClick={() =>
                        startCheckout(`topup:${pack.key}`, {
                          kind: "topup",
                          packKey: pack.key,
                        })
                      }
                    >
                      {checkoutBusy === `topup:${pack.key}` ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      ${pack.price} · {pack.scans.toLocaleString()} scans
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              Every subscription starts with a 7-day trial (50 high-accuracy
              scans included).{billingAvailable
                ? ""
                : " Add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET to enable checkout, the customer portal, and top-up purchases."}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export function SettingsWorkspace({
  user: initialUser,
  role,
  canManageBusiness,
  business: initialBusiness,
  preferences: initialPreferences,
  locations,
  connectedProviders,
  hasEmailIdentity,
  scanUsage,
  connectedMarketplaces,
  monthLabel,
  teamMembers,
  privacyRequests,
  billingAvailable,
}: SettingsWorkspaceProps) {
  const [section, setSection] = useState<SettingsSection>("profile");
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({});
  const [user, setUser] = useState(initialUser);
  const [business, setBusiness] = useState(initialBusiness);
  const [preferences, setPreferences] = useState<UserPreferences>(
    normalizeUserPreferences(initialPreferences)
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingSection, setPendingSection] = useState<SettingsSection | null>(null);

  // Open a specific section from a link (e.g. the privacy request banner).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const requested = new URLSearchParams(window.location.search).get("section");
        const allowed = NAV_ITEMS.some(
          (item) =>
            item.id === requested &&
            (item.id !== "privacy" || canManageBusiness)
        );
        if (requested && allowed) setSection(requested as SettingsSection);
      } catch {
        // Ignore malformed URLs.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canManageBusiness]);

  const anyDirty = Object.values(dirtyMap).some(Boolean);

  const handleDirty = useCallback((key: string, dirty: boolean) => {
    setDirtyMap((prev) =>
      prev[key] === dirty ? prev : { ...prev, [key]: dirty }
    );
  }, []);

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (!anyDirty) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [anyDirty]);

  function selectSection(next: SettingsSection) {
    if (next === section) return;
    if (anyDirty) {
      setPendingSection(next);
      return;
    }
    setDirtyMap({});
    setSection(next);
  }

  function confirmSectionChange() {
    if (!pendingSection) return;
    setDirtyMap({});
    setSection(pendingSection);
    setPendingSection(null);
  }

  const filteredItems = useMemo(() => {
    const allowed = NAV_ITEMS.filter(
      (item) => item.id !== "privacy" || canManageBusiness
    );
    const query = searchQuery.trim().toLowerCase();
    if (!query) return allowed;
    return allowed.filter(
      (item) =>
        item.label.toLowerCase().includes(query) ||
        item.keywords.includes(query) ||
        GROUP_LABELS[item.group].toLowerCase().includes(query)
    );
  }, [searchQuery, canManageBusiness]);

  const groups: SettingsGroup[] = ["personal", "preferences", "business"];

  function renderNavButton(item: (typeof NAV_ITEMS)[number]) {
    const Icon = item.icon;
    const active = section === item.id;
    return (
      <button
        key={item.id}
        type="button"
        role="tab"
        aria-selected={active}
        onClick={() => selectSection(item.id)}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium transition-colors ${
          active
            ? "bg-primary text-primary-foreground shadow-2xs"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{item.label}</span>
        {dirtyMap[item.id] && (
          <span
            className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${
              active ? "bg-primary-foreground" : "bg-amber-500"
            }`}
            aria-label="Unsaved changes"
          />
        )}
      </button>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <PageHeader
        title="Settings"
        description="Profile, preferences, and business configuration."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "Settings" },
        ]}
        actions={
          anyDirty ? (
            <Badge
              variant="outline"
              className="gap-1 border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
            >
              <AlertTriangle className="h-3 w-3" />
              Unsaved changes
            </Badge>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[208px_minmax(0,1fr)] lg:items-start">
        <div className="space-y-2 lg:sticky lg:top-20">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search settings..."
              aria-label="Search settings"
              className="h-9 pl-7 text-xs"
            />
          </div>

          <div className="hidden rounded-xl border border-border/60 bg-card p-1.5 shadow-xs lg:block">
            <div role="tablist" aria-label="Settings sections" className="space-y-2">
              {groups.map((group) => {
                const items = filteredItems.filter((item) => item.group === group);
                if (items.length === 0) return null;
                return (
                  <div key={group}>
                    <p className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {GROUP_LABELS[group]}
                    </p>
                    <div className="space-y-0.5">
                      {items.map(renderNavButton)}
                    </div>
                  </div>
                );
              })}
              {filteredItems.length === 0 && (
                <p className="px-2 py-3 text-[11px] text-muted-foreground">
                  No settings match “{searchQuery}”.
                </p>
              )}
            </div>
          </div>

          <div className="lg:hidden">
            <select
              value={section}
              onChange={(e) => selectSection(e.target.value as SettingsSection)}
              aria-label="Settings section"
              className="flex h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {groups.map((group) => {
                const items = filteredItems.filter((item) => item.group === group);
                if (items.length === 0) return null;
                return (
                  <optgroup key={group} label={GROUP_LABELS[group]}>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </div>
        </div>

        <div className="min-w-0 space-y-3" role="tabpanel">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold tracking-tight">
                {SECTION_TITLES[section]}
              </h3>
              {section === "business" && role && (
                <Badge variant="secondary" className="text-[10px] capitalize">
                  {role}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {SECTION_DESCRIPTIONS[section]}
            </p>
          </div>

          {section === "profile" && (
            <ProfileSection
              user={user}
              hasEmailIdentity={hasEmailIdentity}
              onSaved={(profile) => setUser((prev) => ({ ...prev, ...profile }))}
              onDirtyChange={(dirty) => handleDirty("profile", dirty)}
            />
          )}
          {section === "security" && (
            <SecuritySection
              connectedProviders={connectedProviders}
              hasEmailIdentity={hasEmailIdentity}
            />
          )}
          {section === "appearance" && <AppearanceSection />}
          {section === "notifications" && <NotificationsSection />}
          {section === "scanning" && (
            <ScanningSection
              preferences={preferences}
              onSaved={(next) => setPreferences(next)}
              onDirtyChange={(dirty) => handleDirty("scanning", dirty)}
            />
          )}
          {section === "inventory" && (
            <InventorySection
              preferences={preferences}
              locations={locations}
              businessCurrency={business.base_currency || "USD"}
              onSaved={(next) => setPreferences(next)}
              onDirtyChange={(dirty) => handleDirty("inventory", dirty)}
            />
          )}
          {section === "business" && (
            <BusinessSection
              business={business}
              canManageBusiness={canManageBusiness}
              onSaved={(next) => setBusiness(next)}
              onDirtyChange={(dirty) => handleDirty("business", dirty)}
            />
          )}
          {section === "team" && (
            <TeamSection
              members={teamMembers}
              canManageBusiness={canManageBusiness}
            />
          )}
          {section === "billing" && (
            <BillingSection
              scanUsage={scanUsage}
              connectedMarketplaces={connectedMarketplaces}
              monthLabel={monthLabel}
              memberCount={teamMembers.length}
              billingAvailable={billingAvailable}
              canManageBusiness={canManageBusiness}
            />
          )}
          {section === "privacy" && canManageBusiness && (
            <PrivacyRequestsSection requests={privacyRequests} />
          )}
        </div>
      </div>

      <ConfirmationDialog
        open={pendingSection !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSection(null);
        }}
        title="Leave this section?"
        description="You have unsaved changes in the current section. If you leave now, those changes will be lost."
        confirmLabel="Discard and leave"
        destructive
        onConfirm={confirmSectionChange}
      />
    </div>
  );
}
