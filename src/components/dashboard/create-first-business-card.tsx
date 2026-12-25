"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const CURRENCIES = ["USD", "CAD", "EUR", "GBP", "AUD", "JPY"];

export function CreateFirstBusinessCard() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const timezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const res = await fetch("/api/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, currency, timezone }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not create business workspace.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error while creating workspace.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <CardTitle>Create Your First Business Workspace</CardTitle>
            <CardDescription>
              All inventory, scanning sessions, locations, and marketplace
              connections are strictly isolated per business.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="first-biz-name">Business name</Label>
            <Input
              id="first-biz-name"
              required
              minLength={2}
              placeholder="e.g. Summit TCG & Collectibles"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={loading}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="first-biz-currency">Base currency</Label>
            <Select
              value={currency}
              onValueChange={(val) => {
                if (val) setCurrency(val);
              }}
              disabled={loading}
            >
              <SelectTrigger id="first-biz-currency" className="w-full">
                <SelectValue placeholder="Select currency" />
              </SelectTrigger>
              <SelectContent>
                {CURRENCIES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {error && (
            <p className="text-xs font-medium text-destructive">{error}</p>
          )}
          <Button type="submit" disabled={loading || name.trim().length < 2}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create Workspace &amp; Continue
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
