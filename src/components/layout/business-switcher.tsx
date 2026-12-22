"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Check, ChevronsUpDown, Loader2, Plus } from "lucide-react";
import type { Business, BusinessMembership } from "@/types/database";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface BusinessSwitcherProps {
  activeBusiness: Business | null;
  memberships: BusinessMembership[];
  disabled?: boolean;
}

const CURRENCIES = ["USD", "CAD", "EUR", "GBP", "AUD", "JPY"];

export function BusinessSwitcher({
  activeBusiness,
  memberships,
  disabled = false,
}: BusinessSwitcherProps) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [error, setError] = useState<string | null>(null);

  async function handleSwitch(businessId: string) {
    if (businessId === activeBusiness?.id) return;
    setSwitchingId(businessId);
    try {
      const res = await fetch("/api/businesses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId }),
      });
      if (res.ok) {
        router.refresh();
      }
    } finally {
      setSwitchingId(null);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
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
        setError(json.error || "Failed to create business workspace.");
        return;
      }
      setName("");
      setDialogOpen(false);
      router.refresh();
    } catch {
      setError("Network error while creating business workspace.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          className="flex w-full items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">
              {activeBusiness ? activeBusiness.name : "No Workspace Selected"}
            </span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Business Workspaces
            </DropdownMenuLabel>
            {memberships.length === 0 ? (
              <div className="px-2 py-1.5 text-xs text-muted-foreground">
                No business workspaces yet.
              </div>
            ) : (
              memberships.map((m) => (
                <DropdownMenuItem
                  key={m.business_id}
                  onClick={() => handleSwitch(m.business_id)}
                  className="flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {m.business.name}
                    </p>
                    <p className="text-[11px] capitalize text-muted-foreground">
                      {m.role} · {m.business.base_currency}
                    </p>
                  </div>
                  {switchingId === m.business_id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : activeBusiness?.id === m.business_id ? (
                    <Check className="h-3.5 w-3.5 text-primary" />
                  ) : null}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setDialogOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Create Business Workspace
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create Business Workspace</DialogTitle>
            <DialogDescription>
              Each business has strictly isolated inventory, locations,
              scanning sessions, marketplace connections, and orders.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="business-name">Business name</Label>
              <Input
                id="business-name"
                required
                minLength={2}
                placeholder="e.g. Apex Card Vault LLC"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={creating}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="business-currency">Base currency</Label>
              <Select
                value={currency}
                onValueChange={(val) => {
                  if (val) setCurrency(val);
                }}
                disabled={creating}
              >
                <SelectTrigger id="business-currency" className="w-full">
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

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={creating}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating || name.trim().length < 2}>
                {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create Workspace
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
