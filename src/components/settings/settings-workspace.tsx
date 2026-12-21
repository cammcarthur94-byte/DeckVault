"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  Palette,
  RotateCcw,
  Save,
  ScanLine,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import type { BusinessRole, Business } from "@/types/database";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useTheme } from "@/components/shared/theme-provider";
import { useToast } from "@/components/shared/toast-provider";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  CONDITION_LABELS,
  CARD_CONDITIONS,
  CURRENCY_OPTIONS,
  LANGUAGE_OPTIONS,
  normalizeUserPreferences,
  type UserPreferences,
} from "@/lib/settings/preferences";
import { SUPPORTED_GAMES } from "@/lib/config/games";

type SettingsSection =
  | "account"
  | "scanning"
  | "inventory"
  | "notifications"
  | "business"
  | "billing";

interface LocationOption {
  id: string;
  code: string;
  path: string;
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
  scansThisMonth: number;
  connectedMarketplaces: number;
  monthLabel: string;
}

interface SectionMessage {
  tone: "success" | "error" | "info";
  text: string;
}

const NAV_ITEMS: Array<{
  id: SettingsSection;
  label: string;
  description: string;
  group: "personal" | "business";
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "account",
    label: "My Account",
    description: "Profile, sign-in, and appearance",
    group: "personal",
    icon: UserRound,
  },
  {
    id: "scanning",
    label: "Scanning Preferences",
    description: "Default game, language, and review behavior",
    group: "personal",
    icon: ScanLine,
  },
  {
    id: "inventory",
    label: "Inventory Preferences",
    description: "Defaults for new stock and imports",
    group: "personal",
    icon: Boxes,
  },
  {
    id: "notifications",
    label: "Notifications",
    description: "Alerts and updates",
    group: "personal",
    icon: Bell,
  },
  {
    id: "business",
    label: "Business Settings",
    description: "Name, currency, SKU format, time zone",
    group: "business",
    icon: Building2,
  },
  {
    id: "billing",
    label: "Billing & Subscription",
    description: "Plan and usage overview",
    group: "business",
    icon: CreditCard,
  },
];

const SECTION_TITLES: Record<SettingsSection, string> = {
  account: "My Account",
  scanning: "Scanning Preferences",
  inventory: "Inventory Preferences",
  notifications: "Notifications",
  business: "Business Settings",
  billing: "Billing & Subscription",
};

const SECTION_DESCRIPTIONS: Record<SettingsSection, string> = {
  account: "Manage your profile, sign-in methods, password, and theme.",
  scanning:
    "Set your personal scanning defaults. These do not change other team members.",
  inventory:
    "Set defaults for new inventory records and imports. These apply to your account.",
  notifications: "See which alerts DeckLedger can send in this version.",
  business: "These settings apply to everyone in this business workspace.",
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
      <Alert className="border-emerald-500/30 bg-emerald-500/5">
        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        <AlertDescription className="text-xs text-foreground">
          {message.text}
        </AlertDescription>
      </Alert>
    );
  }
  if (message.tone === "error") {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription className="text-xs">{message.text}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert>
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
    <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-end">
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

function AccountSection({
  user,
  connectedProviders,
  hasEmailIdentity,
  onSaved,
  onDirtyChange,
}: {
  user: SettingsWorkspaceProps["user"];
  connectedProviders: string[];
  hasEmailIdentity: boolean;
  onSaved: (profile: { fullName: string; avatarUrl: string | null }) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const router = useRouter();
  const { notify } = useToast();
  const { theme, setTheme } = useTheme();

  const savedName = user.fullName ?? "";
  const savedAvatar = user.avatarUrl ?? "";
  const savedEmail = user.email ?? "";

  const [name, setName] = useState(savedName);
  const [avatarUrl, setAvatarUrl] = useState(savedAvatar);
  const [emailDraft, setEmailDraft] = useState(savedEmail);
  const [profileMessage, setProfileMessage] = useState<SectionMessage | null>(
    null
  );
  const [profileSaving, setProfileSaving] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMessage, setPasswordMessage] =
    useState<SectionMessage | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [resetSending, setResetSending] = useState(false);

  const [signingOut, setSigningOut] = useState(false);

  const profileFieldsDirty =
    name.trim() !== savedName || avatarUrl.trim() !== savedAvatar;
  const profileDirty = profileFieldsDirty || emailDraft.trim() !== savedEmail;

  useEffect(() => {
    onDirtyChange(profileDirty);
  }, [profileDirty, onDirtyChange]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileMessage(null);
    setProfileSaving(true);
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
        setProfileMessage({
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
      onSaved(saved);
      setProfileMessage({
        tone: "success",
        text: "Profile updated.",
      });
      notify({ title: "Profile updated", variant: "success" });
      router.refresh();
    } catch {
      setProfileMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleUpdateEmail(e: React.FormEvent) {
    e.preventDefault();
    setProfileMessage(null);
    setProfileSaving(true);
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
        setProfileMessage({
          tone: "error",
          text: json.error || "We could not start the email change. Please try again.",
        });
        return;
      }
      setEmailDraft(savedEmail);
      setProfileMessage({ tone: "success", text: json.message });
      notify({ title: "Email change started", variant: "success" });
    } catch {
      setProfileMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setProfileSaving(false);
    }
  }

  function handleCancelProfile() {
    setName(savedName);
    setAvatarUrl(savedAvatar);
    setEmailDraft(savedEmail);
    setProfileMessage(null);
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordMessage(null);
    if (newPassword.length < 8) {
      setPasswordMessage({
        tone: "error",
        text: "Password must be at least 8 characters.",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage({
        tone: "error",
        text: "The two passwords do not match.",
      });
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
        setPasswordMessage({
          tone: "error",
          text: json.error || "We could not update your password. Please try again.",
        });
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMessage({ tone: "success", text: json.message });
      notify({ title: "Password updated", variant: "success" });
    } catch {
      setPasswordMessage({
        tone: "error",
        text: "Network error. Check your connection and try again.",
      });
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleSendReset() {
    setPasswordMessage(null);
    setResetSending(true);
    try {
      const res = await fetch("/api/settings/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_password_reset" }),
      });
      const json = await readJson(res);
      if (!res.ok) {
        setPasswordMessage({
          tone: "error",
          text: json.error || "We could not send the reset email. Please try again.",
        });
        return;
      }
      setPasswordMessage({ tone: "success", text: json.message });
      notify({ title: "Reset email sent", variant: "success" });
    } catch {
      setPasswordMessage({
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

  const hasGoogle = connectedProviders.includes("google");
  const hasApple = connectedProviders.includes("apple");

  return (
    <div className="space-y-4">
      <SectionMessageView message={profileMessage} />

      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Profile</CardTitle>
          <CardDescription className="text-xs">
            This information appears in your account menu and activity records.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <Avatar className="h-16 w-16 border">
                {avatarUrl.trim() ? (
                  <AvatarImage src={avatarUrl.trim()} alt="Profile picture" />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-base font-semibold text-primary">
                  {initialsFor(name, savedEmail)}
                </AvatarFallback>
              </Avatar>
              <div className="grid flex-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="settings-display-name" className="text-xs">
                    Display Name
                  </Label>
                  <Input
                    id="settings-display-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                    placeholder="Your name"
                    disabled={profileSaving}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="settings-avatar-url" className="text-xs">
                    Profile Picture URL
                  </Label>
                  <Input
                    id="settings-avatar-url"
                    type="url"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                    maxLength={500}
                    placeholder="https://example.com/photo.jpg"
                    disabled={profileSaving}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Optional. Use a public image link. Leave blank to use your initials.
                  </p>
                </div>
              </div>
            </div>

            {hasEmailIdentity ? (
              <div className="grid gap-2 border-t pt-4 sm:grid-cols-[1fr_auto] sm:items-end">
                <div className="space-y-1.5">
                  <Label htmlFor="settings-email" className="text-xs">
                    Email Address
                  </Label>
                  <Input
                    id="settings-email"
                    type="email"
                    value={emailDraft}
                    onChange={(e) => setEmailDraft(e.target.value)}
                    disabled={profileSaving}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Current sign-in email: {savedEmail || "None"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleUpdateEmail}
                  disabled={
                    profileSaving || emailDraft.trim() === savedEmail
                  }
                >
                  Update Email
                </Button>
              </div>
            ) : (
              <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                Your email address is managed by your sign-in provider.
              </div>
            )}

            <FormActions
              dirty={profileFieldsDirty}
              saving={profileSaving}
              onCancel={handleCancelProfile}
              saveLabel="Save Profile"
            />
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-primary" />
              Password
            </CardTitle>
            <CardDescription className="text-xs">
              {hasEmailIdentity
                ? "Change your password or send a reset link to your email."
                : "Password sign-in is not enabled for this account."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {hasEmailIdentity ? (
              <>
                <SectionMessageView message={passwordMessage} />
                <form onSubmit={handleChangePassword} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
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
                      />
                    </div>
                    <div className="space-y-1.5">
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
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={
                        passwordSaving ||
                        resetSending ||
                        !newPassword ||
                        !confirmPassword
                      }
                    >
                      {passwordSaving ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Update Password
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleSendReset}
                      disabled={resetSending || passwordSaving}
                    >
                      {resetSending ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Mail className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Send Password Reset Email
                    </Button>
                  </div>
                </form>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Use your connected sign-in method to manage your password.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-primary" />
              Connected Sign-In Methods
            </CardTitle>
            <CardDescription className="text-xs">
              Methods linked to your account.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {hasEmailIdentity && (
              <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="font-medium">Email and Password</span>
                </div>
                <Badge
                  variant="secondary"
                  className="border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                >
                  Connected
                </Badge>
              </div>
            )}
            {hasGoogle && (
              <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded bg-muted text-[10px] font-semibold">
                    G
                  </span>
                  <span className="font-medium">Google</span>
                </div>
                <Badge
                  variant="secondary"
                  className="border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                >
                  Connected
                </Badge>
              </div>
            )}
            {hasApple && (
              <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded bg-muted text-[10px] font-semibold">
                    A
                  </span>
                  <span className="font-medium">Apple</span>
                </div>
                <Badge
                  variant="secondary"
                  className="border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                >
                  Connected
                </Badge>
              </div>
            )}
            {!hasEmailIdentity && !hasGoogle && !hasApple && (
              <p className="text-xs text-muted-foreground">
                No sign-in methods were found for this account.
              </p>
            )}
            <p className="pt-1 text-[11px] text-muted-foreground">
              To add or remove a sign-in method, contact support.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Palette className="h-4 w-4 text-primary" />
            Appearance
          </CardTitle>
          <CardDescription className="text-xs">
            Choose how DeckLedger looks on this device.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Theme</p>
            <p className="text-xs text-muted-foreground">
              Saved automatically for this browser.
            </p>
          </div>
          <Select
            items={{
              light: "Light",
              dark: "Dark",
              system: "Match system",
            }}
            value={theme}
            onValueChange={(value) => {
              if (value === "light" || value === "dark" || value === "system") {
                setTheme(value);
              }
            }}
          >
            <SelectTrigger className="w-full sm:w-44" aria-label="Theme">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="light">Light</SelectItem>
              <SelectItem value="dark">Dark</SelectItem>
              <SelectItem value="system">Match system</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card className="shadow-xs">
        <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Sign out</p>
            <p className="text-xs text-muted-foreground">
              End your session on this device.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSignOut}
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
    </div>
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
    <Card className="shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Scanning defaults</CardTitle>
        <CardDescription className="text-xs">
          These preferences apply to your account in this business. They do not
          change other team members&apos; scanning setup.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-5">
          <SectionMessageView message={message} />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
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
                <SelectTrigger id="scan-default-game" className="w-full">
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
              <p className="text-[11px] text-muted-foreground">
                Applied as the starting game hint when you open scanning.
              </p>
            </div>
            <div className="space-y-1.5">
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
                <SelectTrigger id="scan-default-language" className="w-full">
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
              <p className="text-[11px] text-muted-foreground">
                Used as a hint for card recognition. Detected script still takes
                priority.
              </p>
            </div>
          </div>

          <div className="space-y-2 border-t pt-4">
            <h4 className="text-sm font-semibold">Scanning behavior</h4>
            <div className="divide-y rounded-lg border">
              <div className="flex items-start justify-between gap-4 px-3 py-2.5">
                <div className="space-y-0.5">
                  <Label htmlFor="scan-continuous" className="text-xs font-medium">
                    Continuous Mobile Scanning
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Start the live camera automatically when the mobile scanner opens.
                  </p>
                </div>
                <Switch
                  id="scan-continuous"
                  checked={draft.continuousMobileScanning}
                  onCheckedChange={(checked) =>
                    update("continuousMobileScanning", checked)
                  }
                />
              </div>
              <div className="flex items-start justify-between gap-4 px-3 py-2.5">
                <div className="space-y-0.5">
                  <Label htmlFor="scan-suggestions" className="text-xs font-medium">
                    Show Recognition Suggestions
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Show ranked catalog suggestions in the card review dialog.
                  </p>
                </div>
                <Switch
                  id="scan-suggestions"
                  checked={draft.showRecognitionSuggestions}
                  onCheckedChange={(checked) =>
                    update("showRecognitionSuggestions", checked)
                  }
                />
              </div>
              <div className="flex items-start justify-between gap-4 px-3 py-2.5">
                <div className="space-y-0.5">
                  <Label htmlFor="scan-latest" className="text-xs font-medium">
                    Show Latest Recognized Card
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Show a small summary above the scan results table.
                  </p>
                </div>
                <Switch
                  id="scan-latest"
                  checked={draft.showLatestRecognizedCard}
                  onCheckedChange={(checked) =>
                    update("showLatestRecognizedCard", checked)
                  }
                />
              </div>
              <div className="flex items-start justify-between gap-4 px-3 py-2.5">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                    <p className="text-xs font-medium">
                      Require Review for Uncertain Matches
                    </p>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Low-confidence and unclear scans always go to review. This
                    safeguard cannot be turned off.
                  </p>
                </div>
                <Badge variant="outline" className="shrink-0 text-[10px]">
                  Always on
                </Badge>
              </div>
            </div>
          </div>

          <div className="space-y-1.5 border-t pt-4">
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
              <SelectTrigger id="scan-condition-mode" className="w-full sm:w-72">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ai_assisted">AI-Assisted Estimate</SelectItem>
                <SelectItem value="manual_confirmation">
                  Manual Confirmation
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              {draft.conditionMode === "manual_confirmation"
                ? "Scans keep a condition estimate of Review Required until you confirm the condition."
                : "Scans show an AI condition estimate. You can still override it during review."}
            </p>
          </div>

          <div className="space-y-2 border-t pt-4">
            <div>
              <h4 className="text-sm font-semibold">Preferred Card Games</h4>
              <p className="text-[11px] text-muted-foreground">
                Choose the games you work with. Selected games appear first in
                game lists and filters.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {SUPPORTED_GAMES.map((game) => {
                const selected = draft.preferredGames.includes(game.slug);
                return (
                  <button
                    key={game.slug}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleGame(game.slug)}
                    className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors ${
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

          <FormActions
            dirty={dirty}
            saving={saving}
            onCancel={handleCancel}
          />
        </form>
      </CardContent>
    </Card>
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
    <Card className="shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Inventory defaults</CardTitle>
        <CardDescription className="text-xs">
          These defaults apply to your account when you add a new inventory
          record or start a CSV import.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-5">
          <SectionMessageView message={message} />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="inventory-default-location" className="text-xs">
                Default Inventory Location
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
                <SelectTrigger id="inventory-default-location" className="w-full">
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
              <p className="text-[11px] text-muted-foreground">
                Pre-filled on the Add Card form and on new inventory imports.
              </p>
            </div>

            <div className="space-y-1.5">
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
                  className="w-full"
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
              <p className="text-[11px] text-muted-foreground">
                Pre-filled when you add a card manually.
              </p>
            </div>

            <div className="space-y-1.5">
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
                  className="w-full"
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
              <p className="text-[11px] text-muted-foreground">
                Used for new inventory records you create.
              </p>
            </div>
          </div>

          <div className="space-y-2 border-t pt-4">
            <h4 className="text-sm font-semibold">Business-managed inventory rules</h4>
            <div className="space-y-2 rounded-lg border bg-muted/20 p-3 text-xs">
              <div className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <p className="text-muted-foreground">
                  <span className="font-medium text-foreground">
                    Automatic SKU generation:
                  </span>{" "}
                  New records always receive a unique SKU. The SKU prefix is set
                  in Business Settings.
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

          <FormActions
            dirty={dirty}
            saving={saving}
            onCancel={handleCancel}
          />
        </form>
      </CardContent>
    </Card>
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
    <div className="space-y-4">
      <Alert>
        <Building2 className="h-4 w-4" />
        <AlertTitle className="text-xs font-semibold">
          Business-wide settings
        </AlertTitle>
        <AlertDescription className="text-xs">
          Changes here apply to every member of this workspace. Only owners and
          admins can make changes.
        </AlertDescription>
      </Alert>

      {!canManageBusiness && (
        <Alert>
          <Lock className="h-4 w-4" />
          <AlertDescription className="text-xs">
            You can view these settings, but only a business owner or admin can
            change them.
          </AlertDescription>
        </Alert>
      )}

      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Business profile</CardTitle>
          <CardDescription className="text-xs">
            Core details used across inventory, listings, and reports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-5">
            <SectionMessageView message={message} />

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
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
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="business-currency" className="text-xs">
                  Base Currency
                </Label>
                <Select
                  items={currencyItems}
                  value={currency.toUpperCase()}
                  onValueChange={(value) => {
                    if (value) setCurrency(value);
                  }}
                  disabled={!canManageBusiness || saving}
                >
                  <SelectTrigger id="business-currency" className="w-full">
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
                <p className="text-[11px] text-muted-foreground">
                  Used for inventory values and reports.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="business-sku-prefix" className="text-xs">
                  SKU Prefix
                </Label>
                <Input
                  id="business-sku-prefix"
                  value={skuPrefix}
                  onChange={(e) => setSkuPrefix(e.target.value.toUpperCase())}
                  maxLength={8}
                  disabled={!canManageBusiness || saving}
                  className="font-mono uppercase"
                />
                <p className="text-[11px] text-muted-foreground">
                  Starts new SKUs. Use 1 to 8 letters, numbers, or hyphens.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="business-timezone" className="text-xs">
                  Business Time Zone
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
                <p className="text-[11px] text-muted-foreground">
                  Used for business reports and dates.
                </p>
              </div>
            </div>

            <div className="rounded-md border bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
              Marketplace regions are selected for each store connection on the
              Marketplaces page.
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
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <BellOff className="h-4 w-4 text-primary" />
          Notifications are not available yet
        </CardTitle>
        <CardDescription className="text-xs">
          DeckLedger does not send email or push alerts in this version. You
          will find order, scan, import, and sync updates in their workspace
          pages.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-2 sm:grid-cols-2">
          {items.map((item) => (
            <div
              key={item}
              className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs text-muted-foreground"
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

function BillingSection({
  scansThisMonth,
  connectedMarketplaces,
  monthLabel,
}: {
  scansThisMonth: number;
  connectedMarketplaces: number;
  monthLabel: string;
}) {
  return (
    <div className="space-y-4">
      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CreditCard className="h-4 w-4 text-primary" />
            Billing is not set up
          </CardTitle>
          <CardDescription className="text-xs">
            This workspace is not connected to a paid plan. Plans, invoices,
            renewal dates, and payment methods will appear here when billing is
            enabled.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2.5 sm:grid-cols-3">
          <div className="rounded-md border p-3">
            <p className="text-[11px] text-muted-foreground">Current Plan</p>
            <p className="mt-0.5 text-sm font-semibold">No plan connected</p>
          </div>
          <div className="rounded-md border p-3">
            <p className="text-[11px] text-muted-foreground">
              AI Scans This Month
            </p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums">
              {scansThisMonth.toLocaleString()}
            </p>
            <p className="text-[10px] text-muted-foreground">{monthLabel}</p>
          </div>
          <div className="rounded-md border p-3">
            <p className="text-[11px] text-muted-foreground">
              Connected Marketplaces
            </p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums">
              {connectedMarketplaces.toLocaleString()}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Plan details</CardTitle>
          <CardDescription className="text-xs">
            Available plan and billing fields for this workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-6 gap-y-3 text-xs sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="text-muted-foreground">Monthly Price</span>
            <span className="font-medium">Not available</span>
          </div>
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="text-muted-foreground">
              Monthly AI Scan Allowance
            </span>
            <span className="font-medium">Not set</span>
          </div>
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="text-muted-foreground">Scans Remaining</span>
            <span className="font-medium">Not tracked</span>
          </div>
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="text-muted-foreground">
              Connected Marketplace Allowance
            </span>
            <span className="font-medium">Not set</span>
          </div>
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="text-muted-foreground">
              Subscription Renewal Date
            </span>
            <span className="font-medium">Not available</span>
          </div>
          <div className="flex items-center justify-between gap-3 border-b pb-2">
            <span className="text-muted-foreground">Billing Status</span>
            <Badge variant="outline" className="text-[10px]">
              Not set up
            </Badge>
          </div>
        </CardContent>
      </Card>

      <Alert>
        <Info className="h-4 w-4" />
        <AlertDescription className="text-xs">
          Plan selection, subscription management, billing history, and payment
          methods are not available because billing is not connected to this
          workspace yet.
        </AlertDescription>
      </Alert>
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
  scansThisMonth,
  connectedMarketplaces,
  monthLabel,
}: SettingsWorkspaceProps) {
  const [section, setSection] = useState<SettingsSection>("account");
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({});
  const [user, setUser] = useState(initialUser);
  const [business, setBusiness] = useState(initialBusiness);
  const [preferences, setPreferences] = useState<UserPreferences>(
    normalizeUserPreferences(initialPreferences)
  );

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
    if (
      anyDirty &&
      !window.confirm(
        "You have unsaved changes. Leave this section without saving?"
      )
    ) {
      return;
    }
    setDirtyMap({});
    setSection(next);
  }

  const personalItems = NAV_ITEMS.filter((item) => item.group === "personal");
  const businessItems = NAV_ITEMS.filter((item) => item.group === "business");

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
        className={`flex w-auto shrink-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors lg:w-full ${
          active
            ? "bg-primary text-primary-foreground shadow-2xs"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0">
          <span className="block whitespace-nowrap text-[13px] font-medium lg:whitespace-normal">
            {item.label}
          </span>
          <span
            className={`hidden text-[11px] lg:block ${
              active ? "text-primary-foreground/75" : "text-muted-foreground"
            }`}
          >
            {item.description}
          </span>
        </span>
      </button>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Manage your account, personal preferences, and business configuration."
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[232px_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0 lg:sticky lg:top-20">
          <Card className="shadow-xs">
            <CardContent className="p-2">
              <div
                role="tablist"
                aria-label="Settings sections"
                className="flex flex-wrap gap-1 lg:flex-col"
              >
                <div className="contents lg:block">
                  <p className="hidden px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground lg:block">
                    Personal
                  </p>
                  <div className="flex flex-wrap gap-1 lg:flex-col lg:gap-0.5">
                    {personalItems.map(renderNavButton)}
                  </div>
                </div>
                <div className="contents lg:mt-3 lg:block">
                  <div className="mx-1 my-1 hidden border-t lg:block" />
                  <p className="hidden px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground lg:block">
                    Business
                  </p>
                  <div className="flex flex-wrap gap-1 lg:flex-col lg:gap-0.5">
                    {businessItems.map(renderNavButton)}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-3" role="tabpanel">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold tracking-tight">
                {SECTION_TITLES[section]}
              </h3>
              {section === "business" && role && (
                <Badge variant="secondary" className="capitalize text-[10px]">
                  {role}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {SECTION_DESCRIPTIONS[section]}
            </p>
          </div>

          {section === "account" && (
            <AccountSection
              user={user}
              connectedProviders={connectedProviders}
              hasEmailIdentity={hasEmailIdentity}
              onSaved={(profile) =>
                setUser((prev) => ({ ...prev, ...profile }))
              }
              onDirtyChange={(dirty) => handleDirty("account", dirty)}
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
          {section === "notifications" && <NotificationsSection />}
          {section === "billing" && (
            <BillingSection
              scansThisMonth={scansThisMonth}
              connectedMarketplaces={connectedMarketplaces}
              monthLabel={monthLabel}
            />
          )}
        </div>
      </div>
    </div>
  );
}
