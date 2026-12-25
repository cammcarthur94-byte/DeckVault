"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  Loader2,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getSafeNextPath } from "@/lib/auth/redirect";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";

interface AuthFormProps {
  mode: "login" | "signup";
  isSupabaseConfigured: boolean;
  googleAuthEnabled: boolean;
  appleAuthEnabled: boolean;
  nextPath?: string;
}

function getFriendlyAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials") || lower.includes("invalid credentials")) {
    return "Email or password is not correct.";
  }
  if (lower.includes("email not confirmed")) {
    return "Check your email and confirm your account first.";
  }
  if (lower.includes("already registered") || lower.includes("already exists")) {
    return "An account with this email already exists. Sign in instead.";
  }
  if (lower.includes("rate limit") || lower.includes("too many")) {
    return "Too many attempts. Wait a minute and try again.";
  }
  if (lower.includes("password")) {
    return "Use a password with at least 8 characters.";
  }
  if (lower.includes("network") || lower.includes("fetch")) {
    return "Network error. Check your connection and try again.";
  }
  return "Could not complete that request. Try again.";
}

export function AuthForm({
  mode,
  isSupabaseConfigured,
  googleAuthEnabled,
  appleAuthEnabled,
  nextPath = "/dashboard",
}: AuthFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<"google" | "apple" | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const isLogin = mode === "login";
  const isDev = process.env.NODE_ENV === "development";
  const safeNextPath = getSafeNextPath(nextPath);
  const switchAuthHref = `${
    isLogin ? "/signup" : "/login"
  }?next=${encodeURIComponent(safeNextPath)}`;

  function enterResetMode() {
    setError(null);
    setSuccessMessage(null);
    setResetMode(true);
  }

  function exitResetMode() {
    setError(null);
    setSuccessMessage(null);
    setResetMode(false);
  }

  async function handleResetSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError(
        isDev
          ? "Supabase is not configured. Add your Supabase keys to .env.local."
          : "Password reset is unavailable right now. Try again later."
      );
      return;
    }

    setLoading(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo: `${window.location.origin}/login` }
      );
      if (resetError) {
        console.error("Password reset failed", resetError.message);
        if (resetError.message.toLowerCase().includes("rate limit")) {
          setError(getFriendlyAuthError(resetError.message));
        } else {
          setSuccessMessage(
            "If an account exists for that email, a password reset link is on the way. Check your inbox."
          );
        }
        return;
      }
      setSuccessMessage(
        "If an account exists for that email, a password reset link is on the way. Check your inbox."
      );
    } catch (err) {
      console.error("Password reset failed", err);
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError(
        isDev
          ? "Supabase is not configured. Copy .env.example to .env.local and add your Supabase keys."
          : "Sign-in is unavailable right now. Try again later."
      );
      return;
    }

    setLoading(true);
    try {
      if (isLogin) {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInError) {
          console.error("Sign-in failed", signInError.message);
          setError(getFriendlyAuthError(signInError.message));
          return;
        }
        router.push(safeNextPath);
        router.refresh();
      } else {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() || undefined },
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNextPath)}`,
          },
        });
        if (signUpError) {
          console.error("Sign-up failed", signUpError.message);
          setError(getFriendlyAuthError(signUpError.message));
          return;
        }
        if (data.session) {
          router.push(safeNextPath);
          router.refresh();
        } else {
          setSuccessMessage(
            "Account created. Check your email for the confirmation link before signing in."
          );
        }
      }
    } catch (err) {
      console.error("Authentication request failed", err);
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleOAuth(provider: "google" | "apple") {
    setError(null);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError(
        isDev
          ? "Supabase is not configured. Add your Supabase keys to .env.local."
          : "Sign-in is unavailable right now. Try again later."
      );
      return;
    }

    setOauthLoading(provider);
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNextPath)}`,
        },
      });
      if (oauthError) {
        console.error(`${provider} sign-in failed`, oauthError.message);
        setError(getFriendlyAuthError(oauthError.message));
        setOauthLoading(null);
      }
    } catch (err) {
      console.error(`${provider} sign-in failed`, err);
      setError("Network error. Check your connection and try again.");
      setOauthLoading(null);
    }
  }

  const oauthEnabled = !resetMode && (googleAuthEnabled || appleAuthEnabled);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-muted/30 px-4 py-8 sm:py-10">
      <div className="mb-6 flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
          <Layers className="h-5 w-5" />
        </div>
        <div>
          <span className="text-lg font-semibold tracking-tight">
            DeckLedger
          </span>
          <p className="text-[11px] text-muted-foreground">
            TCG Inventory &amp; Operations Platform
          </p>
        </div>
      </div>

      <Card className="w-full max-w-md shadow-xs">
        <CardHeader className="space-y-1 px-5 pb-3 pt-5 sm:px-6 sm:pt-6">
          <CardTitle className="text-lg sm:text-xl">
            {resetMode
              ? "Reset your password"
              : isLogin
                ? "Sign in to your workspace"
                : "Create your account"}
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            {resetMode
              ? "Enter your email and we will send you a link to set a new password."
              : isLogin
                ? "Access your inventory, scan sessions, listings, and orders."
                : "Start managing your card inventory in an isolated workspace."}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4 px-5 pb-5 sm:px-6 sm:pb-6">
          {!isSupabaseConfigured && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle className="text-sm">
                {isDev ? "Supabase not configured" : "Sign-in unavailable"}
              </AlertTitle>
              <AlertDescription className="space-y-1.5 text-xs">
                {isDev ? (
                  <>
                    <p>
                      Add{" "}
                      <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code>{" "}
                      and{" "}
                      <code className="font-mono">
                        NEXT_PUBLIC_SUPABASE_ANON_KEY
                      </code>{" "}
                      to <code className="font-mono">.env.local</code>.
                    </p>
                    <p>
                      You can still open the{" "}
                      <Link href="/dashboard" className="font-medium underline">
                        dashboard setup diagnostics
                      </Link>
                      .
                    </p>
                  </>
                ) : (
                  <p>
                    Authentication is not available right now. Try again later.
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle className="text-sm">Authentication error</AlertTitle>
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {successMessage && (
            <Alert>
              <CheckCircle2 className="h-4 w-4" />
              <AlertTitle className="text-sm">Check your inbox</AlertTitle>
              <AlertDescription className="text-xs">
                {successMessage}
              </AlertDescription>
            </Alert>
          )}

          {oauthEnabled && (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {googleAuthEnabled && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      !isSupabaseConfigured || oauthLoading !== null || loading
                    }
                    onClick={() => handleOAuth("google")}
                    className="h-10 w-full text-sm"
                  >
                    {oauthLoading === "google" ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : null}
                    Continue with Google
                  </Button>
                )}
                {appleAuthEnabled && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      !isSupabaseConfigured || oauthLoading !== null || loading
                    }
                    onClick={() => handleOAuth("apple")}
                    className="h-10 w-full text-sm"
                  >
                    {oauthLoading === "apple" ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : null}
                    Continue with Apple
                  </Button>
                )}
              </div>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <Separator />
                </div>
                <div className="relative flex justify-center text-[11px] uppercase tracking-wide">
                  <span className="bg-card px-2 text-muted-foreground">
                    Or continue with email
                  </span>
                </div>
              </div>
            </>
          )}

          {resetMode ? (
            <form onSubmit={handleResetSubmit} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="email">Work email</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="owner@yourcardshop.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loading}
                />
              </div>

              <Button
                type="submit"
                className="h-10 w-full text-sm"
                disabled={!isSupabaseConfigured || loading}
              >
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Send reset link
              </Button>

              <Button
                type="button"
                variant="ghost"
                className="h-9 w-full text-sm"
                onClick={exitResetMode}
              >
                <ArrowLeft className="mr-1.5 h-4 w-4" />
                Back to sign in
              </Button>
            </form>
          ) : (
            <form onSubmit={handleEmailSubmit} className="space-y-3">
              {!isLogin && (
                <div className="space-y-1.5">
                  <Label htmlFor="fullName">Full name</Label>
                  <Input
                    id="fullName"
                    type="text"
                    autoComplete="name"
                    placeholder="Alex Rivera"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    disabled={loading}
                    className="h-10"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="email">Work email</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="owner@yourcardshop.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loading}
                  className="h-10"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="password">Password</Label>
                  {isLogin && (
                    <button
                      type="button"
                      onClick={enterResetMode}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={8}
                    autoComplete={isLogin ? "current-password" : "new-password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loading}
                    className="h-10 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="h-10 w-full text-sm"
                disabled={!isSupabaseConfigured || loading || oauthLoading !== null}
              >
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isLogin ? "Sign in" : "Create account"}
              </Button>
            </form>
          )}
        </CardContent>

        {!resetMode && (
          <CardFooter className="flex justify-center border-t bg-muted/20 px-5 py-4 text-xs text-muted-foreground sm:px-6 sm:text-sm">
            {isLogin ? (
              <p>
                New to DeckLedger?{" "}
                <Link
                  href={switchAuthHref}
                  className="font-medium text-foreground hover:underline"
                >
                  Create an account
                </Link>
              </p>
            ) : (
              <p>
                Already have an account?{" "}
                <Link
                  href={switchAuthHref}
                  className="font-medium text-foreground hover:underline"
                >
                  Sign in
                </Link>
              </p>
            )}
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
