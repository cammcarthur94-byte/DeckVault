"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Copy,
  ExternalLink,
  Gauge,
  Layers,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import {
  EBAY_MARKETPLACES,
  getEbayMarketplaceInfo,
} from "@/lib/marketplaces/ebay";
import { SUPPORTED_GAMES } from "@/lib/config/games";
import type {
  EbayBusinessPolicyRecord,
  EbayFulfillmentPolicyDetails,
  EbayPaymentPolicyDetails,
  EbayPolicyType,
  EbayReturnPolicyDetails,
  EbaySellingProfileRecord,
  MarketplaceConnectionRecord,
  MarketplaceSyncLogRecord,
  SellingProfilePricingStrategy,
} from "@/lib/marketplaces/types";
import type { EbayInventoryLocation } from "@/lib/marketplaces/ebay-api";
import { ConnectionHeader } from "@/components/marketplaces/connection-header";
import {
  formatFullDateTime,
  formatRelativeSync,
} from "@/components/marketplaces/connection-status-badge";
import { MarketplaceIcon } from "@/components/marketplaces/marketplace-icon";
import { RemoveConnectionDialog } from "@/components/marketplaces/remove-connection-dialog";
import { ListingLimitsFields } from "@/components/marketplaces/listing-limits-fields";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  formatListingLimitsSummary,
  getListingLimitBlockMessage,
  hasListingLimits,
  parseListingLimits,
  type ListingLimitStatus,
  type ListingLimits,
} from "@/lib/marketplaces/listing-limits";
import {
  SortableHeader,
  TableColumnsMenu,
  TablePagination,
  useSortableRows,
  useTablePrefs,
  type TableColumnDef,
} from "@/components/shared/data-table";
import { TableEmptyRow } from "@/components/shared/table-empty-row";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type EbayTab =
  | "overview"
  | "policies"
  | "profiles"
  | "locations"
  | "preferences"
  | "limits"
  | "sync";

interface EbaySettingsPanelProps {
  connection: MarketplaceConnectionRecord;
  ebayOAuthReady: boolean;
  onBack: () => void;
  onConnectionChanged: () => void;
}

interface EbayReadinessState {
  readyForPublishing: boolean;
  environment: "sandbox" | "production";
  checks: Array<{
    id: string;
    label: string;
    status: "pass" | "warning" | "fail";
    detail: string;
  }>;
  blockers: string[];
  setupInstructions: string[];
}

const PRICING_STRATEGIES: Array<{
  value: SellingProfilePricingStrategy;
  label: string;
}> = [
  { value: "use_listing_price", label: "Use Item Listing Price" },
  { value: "match_market", label: "Match Market Price" },
  { value: "percent_above", label: "Market Price + %" },
  { value: "percent_below", label: "Market Price - %" },
  { value: "fixed_above", label: "Market Price + Fixed ($)" },
  { value: "fixed_below", label: "Market Price - Fixed ($)" },
];

const CATEGORY_OPTIONS = [
  { value: "183454", label: "CCG Individual Cards (183454)" },
  { value: "261328", label: "Sports Trading Card Singles (261328)" },
  { value: "183456", label: "CCG Sealed Booster Packs (183456)" },
  { value: "183455", label: "CCG Sealed Boxes (183455)" },
];

const EBAY_POLICY_COLUMNS: TableColumnDef[] = [
  { id: "name", label: "Policy Name", locked: true },
  { id: "policyId", label: "Policy ID" },
  { id: "marketplace", label: "Marketplace" },
  { id: "type", label: "Type" },
  { id: "details", label: "Policy Details" },
  { id: "synced", label: "Last Synced" },
];

const EBAY_SYNC_COLUMNS: TableColumnDef[] = [
  { id: "type", label: "Type", locked: true },
  { id: "status", label: "Status" },
  { id: "processed", label: "Processed" },
  { id: "failed", label: "Failed" },
  { id: "started", label: "Started" },
  { id: "notes", label: "Notes / Error" },
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never";
  return d.toLocaleString();
}

export function EbaySettingsPanel({
  connection: initialConnection,
  ebayOAuthReady,
  onBack,
  onConnectionChanged,
}: EbaySettingsPanelProps) {
  const [activeTab, setActiveTab] = useState<EbayTab>("overview");
  const [connection, setConnection] =
    useState<MarketplaceConnectionRecord>(initialConnection);
  const [policies, setPolicies] = useState<EbayBusinessPolicyRecord[]>([]);
  const [profiles, setProfiles] = useState<EbaySellingProfileRecord[]>([]);
  const [syncLogs, setSyncLogs] = useState<MarketplaceSyncLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [notOptedInBanner, setNotOptedInBanner] = useState(false);
  const [readiness, setReadiness] = useState<EbayReadinessState | null>(null);

  // Policies tab filters
  const [policyMarketplace, setPolicyMarketplace] = useState<string>(
    getEbayMarketplaceInfo(initialConnection.region).marketplaceId
  );
  const [policySearch, setPolicySearch] = useState("");
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] =
    useState<EbayBusinessPolicyRecord | null>(null);
  const [policyTypeForm, setPolicyTypeForm] =
    useState<EbayPolicyType>("fulfillment");
  const [policyNameForm, setPolicyNameForm] = useState("");
  const [policyDescForm, setPolicyDescForm] = useState("");
  const [handlingDaysForm, setHandlingDaysForm] = useState("2");
  const [returnsAcceptedForm, setReturnsAcceptedForm] = useState("true");
  const [returnDaysForm, setReturnDaysForm] = useState("30");
  const [returnPayerForm, setReturnPayerForm] = useState("BUYER");
  const [immediatePayForm, setImmediatePayForm] = useState("true");
  const [policyConfirmChecked, setPolicyConfirmChecked] = useState(false);

  // Profiles tab state
  const [showArchivedProfiles, setShowArchivedProfiles] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] =
    useState<EbaySellingProfileRecord | null>(null);
  const [profName, setProfName] = useState("");
  const [profMarketplace, setProfMarketplace] = useState(
    getEbayMarketplaceInfo(initialConnection.region).marketplaceId
  );
  const [profFulfillmentId, setProfFulfillmentId] = useState("");
  const [profReturnId, setProfReturnId] = useState("");
  const [profPaymentId, setProfPaymentId] = useState("");
  const [profMerchantLocKey, setProfMerchantLocKey] = useState(
    initialConnection.policies?.merchantLocationKey ?? ""
  );
  const [profCategoryId, setProfCategoryId] = useState("183454");
  const [profPricingStrategy, setProfPricingStrategy] =
    useState<SellingProfilePricingStrategy>("use_listing_price");
  const [profPricingAdj, setProfPricingAdj] = useState("0");
  const [profFloorPrice, setProfFloorPrice] = useState("");
  const [profDefaultGame, setProfDefaultGame] = useState("all");
  const [profDefaultInvCat, setProfDefaultInvCat] = useState("singles");
  const [profListingType, setProfListingType] = useState<
    "fixed_price" | "auction"
  >("fixed_price");
  const [profIsDefault, setProfIsDefault] = useState(false);

  // Locations & Preferences state
  const [defaultMerchantLocKey, setDefaultMerchantLocKey] = useState(
    initialConnection.policies?.merchantLocationKey ?? ""
  );
  const [newLocKey, setNewLocKey] = useState("");
  const [newLocName, setNewLocName] = useState("");
  const [newLocAddress1, setNewLocAddress1] = useState("");
  const [newLocCity, setNewLocCity] = useState("");
  const [newLocState, setNewLocState] = useState("");
  const [newLocPostal, setNewLocPostal] = useState("");
  const [newLocCountry, setNewLocCountry] = useState(
    (() => {
      const region = String(initialConnection.region || "US")
        .replace(/^EBAY_/i, "")
        .toUpperCase();
      return region.length === 2 ? region : "US";
    })()
  );
  const [prefAutoSyncStock, setPrefAutoSyncStock] = useState(
    Boolean(initialConnection.settings?.autoSyncStock ?? true)
  );
  const [prefIncludeSkuInDesc, setPrefIncludeSkuInDesc] = useState(
    Boolean(initialConnection.settings?.includeSkuInDescription ?? true)
  );
  const [prefDefaultCategory, setPrefDefaultCategory] = useState(
    String(initialConnection.settings?.defaultCategoryId ?? "183454")
  );
  const [listingLimits, setListingLimits] = useState<ListingLimits>(() =>
    parseListingLimits(initialConnection.settings)
  );
  const [listingLimitStatus, setListingLimitStatus] =
    useState<ListingLimitStatus | null>(null);

  // Disconnect & Remove confirmations
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  const loadReadiness = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/marketplaces/ebay/readiness?connectionId=${initialConnection.id}`
      );
      if (res.ok) {
        const json = await res.json();
        if (json.readiness) setReadiness(json.readiness);
      }
    } catch {
      // Readiness is advisory here; the server still blocks invalid publishes.
    }
  }, [initialConnection.id]);

  const loadDetails = useCallback(async () => {
    try {
      void loadReadiness();
      const res = await fetch(`/api/marketplaces/${initialConnection.id}`);
      if (res.ok) {
        const json = await res.json();
        if (json.connection) setConnection(json.connection);
        setPolicies(json.policies ?? []);
        setProfiles(json.profiles ?? []);
        setSyncLogs(json.syncLogs ?? []);
        setListingLimitStatus(json.listingLimitStatus ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [initialConnection.id, loadReadiness]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void loadReadiness();
    });
    fetch(`/api/marketplaces/${initialConnection.id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        if (json.connection) setConnection(json.connection);
        setPolicies(json.policies ?? []);
        setProfiles(json.profiles ?? []);
        setSyncLogs(json.syncLogs ?? []);
        setListingLimitStatus(json.listingLimitStatus ?? null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialConnection.id, loadReadiness]);

  const enabledMarketplaces = useMemo(() => {
    const list = connection.enabled_marketplaces ?? [];
    if (list.length > 0) return list;
    return [getEbayMarketplaceInfo(connection.region).marketplaceId];
  }, [connection]);

  const ebayLocations = useMemo(() => {
    const raw = connection.settings?.ebayInventoryLocations;
    return Array.isArray(raw) ? (raw as EbayInventoryLocation[]) : [];
  }, [connection]);

  const filteredPolicies = useMemo(() => {
    const q = policySearch.trim().toLowerCase();
    return policies.filter((p) => {
      if (policyMarketplace !== "ALL" && p.marketplace_id !== policyMarketplace) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.policy_id.toLowerCase().includes(q) ||
        p.policy_type.toLowerCase().includes(q)
      );
    });
  }, [policies, policyMarketplace, policySearch]);

  const policyPrefs = useTablePrefs("marketplace-ebay-policies", EBAY_POLICY_COLUMNS, {
    defaultPageSize: 10,
  });
  const policySort = useSortableRows(
    filteredPolicies,
    {
      name: (p) => p.name,
      policyId: (p) => p.policy_id,
      marketplace: (p) => p.marketplace_id,
      type: (p) => p.policy_type,
      synced: (p) => p.synced_at,
    },
    { key: "name", direction: "asc" }
  );
  const [policyPage, setPolicyPage] = useState(1);
  const policyPageCount = Math.max(
    1,
    Math.ceil(policySort.sortedRows.length / policyPrefs.pageSize)
  );
  const safePolicyPage = Math.min(policyPage, policyPageCount);
  const pagedPolicies = policySort.sortedRows.slice(
    (safePolicyPage - 1) * policyPrefs.pageSize,
    safePolicyPage * policyPrefs.pageSize
  );

  const syncPrefs = useTablePrefs("marketplace-ebay-sync", EBAY_SYNC_COLUMNS, {
    defaultPageSize: 10,
  });
  const syncSort = useSortableRows(
    syncLogs,
    {
      type: (log) => log.sync_type,
      status: (log) => log.status,
      processed: (log) => log.items_processed,
      failed: (log) => log.items_failed,
      started: (log) => log.started_at,
      notes: (log) => log.error_message,
    },
    { key: "started", direction: "desc" }
  );
  const [syncPage, setSyncPage] = useState(1);
  const syncPageCount = Math.max(
    1,
    Math.ceil(syncSort.sortedRows.length / syncPrefs.pageSize)
  );
  const safeSyncPage = Math.min(syncPage, syncPageCount);
  const pagedSyncLogs = syncSort.sortedRows.slice(
    (safeSyncPage - 1) * syncPrefs.pageSize,
    safeSyncPage * syncPrefs.pageSize
  );

  const profileMarketplacePolicies = useMemo(() => {
    const mp = getEbayMarketplaceInfo(profMarketplace).marketplaceId;
    const forMp = policies.filter((p) => p.marketplace_id === mp);
    return {
      fulfillment: forMp.filter((p) => p.policy_type === "fulfillment"),
      return: forMp.filter((p) => p.policy_type === "return"),
      payment: forMp.filter((p) => p.policy_type === "payment"),
    };
  }, [policies, profMarketplace]);

  async function handleToggleMarketplace(mpId: string) {
    const exists = enabledMarketplaces.includes(mpId);
    const next = exists
      ? enabledMarketplaces.filter((m) => m !== mpId)
      : [...enabledMarketplaces, mpId];
    if (next.length === 0) {
      setError("At least one eBay marketplace must remain enabled.");
      return;
    }
    setBusy("marketplaces");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          enabled_marketplaces: next,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not update enabled marketplaces.");
        return;
      }
      setConnection(json.connection);
      setInfo(`Updated enabled marketplaces (${next.join(", ")}).`);
      onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleRefreshHealth() {
    setBusy("health");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh_health" }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Connection health check failed.");
        await loadDetails();
        return;
      }
      setInfo(
        json.tokenRefreshed
          ? "Connection verified and eBay access token refreshed."
          : "eBay connection verified and healthy."
      );
      await loadDetails();
      onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncPolicies(marketplaces?: string[]) {
    setBusy("sync_policies");
    setError(null);
    setInfo(null);
    setNotOptedInBanner(false);
    try {
      const res = await fetch("/api/marketplaces/ebay/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          connectionId: connection.id,
          marketplaceIds: marketplaces ?? enabledMarketplaces,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Policy sync failed.");
        return;
      }
      if (json.notOptedIn) setNotOptedInBanner(true);
      if (json.errors?.length > 0) {
        setError(json.errors.join(" | "));
      } else {
        setInfo(
          `Synchronized ${json.syncedCount} eBay business policies across ${(marketplaces ?? enabledMarketplaces).join(", ")}.`
        );
      }
      await loadDetails();
      onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncOrders() {
    setBusy("sync_orders");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "orders",
          sinceDays: 14,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Order sync failed.");
        return;
      }
      setInfo(
        `Order sync complete: ${json.imported} new, ${json.updated} updated, ${json.stockDeducted} units deducted, ${json.stockRestored} restored.`
      );
      await loadDetails();
      onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncLocations() {
    setBusy("sync_locations");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          syncType: "locations",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Location sync failed.");
        return;
      }
      setInfo(`Loaded ${json.locations?.length ?? 0} eBay inventory locations.`);
      await loadDetails();
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateLocation(e: React.FormEvent) {
    e.preventDefault();
    setBusy("create_location");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: connection.id,
          merchantLocationKey: newLocKey,
          name: newLocName,
          addressLine1: newLocAddress1,
          city: newLocCity,
          stateOrProvince: newLocState,
          postalCode: newLocPostal,
          country: newLocCountry,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not create eBay inventory location.");
        return;
      }
      const cleared = Number(json.revalidation?.clearedCount ?? 0);
      setInfo(
        `Created eBay location ${json.merchantLocationKey} and set it as the default.${
          cleared > 0
            ? ` Revalidated and cleared ${cleared} stale listing error${cleared === 1 ? "" : "s"}.`
            : ""
        }`
      );
      setNewLocKey("");
      setNewLocName("");
      setNewLocAddress1("");
      setNewLocCity("");
      setNewLocState("");
      setNewLocPostal("");
      await loadDetails();
      onConnectionChanged();
    } catch {
      setError("Network error while creating eBay inventory location.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save_prefs");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          policies: {
            merchantLocationKey: defaultMerchantLocKey.trim() || undefined,
          },
          settings: {
            autoSyncStock: prefAutoSyncStock,
            includeSkuInDescription: prefIncludeSkuInDesc,
            defaultCategoryId: prefDefaultCategory,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save preferences.");
        return;
      }
      setConnection(json.connection);
      setInfo("Saved eBay listing preferences and default location.");
      onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveListingLimits(e: React.FormEvent) {
    e.preventDefault();
    setBusy("listing_limits");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          settings: { listingLimits },
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save eBay listing limits.");
        return;
      }
      if (json.connection) {
        setConnection(json.connection);
        setListingLimits(parseListingLimits(json.connection.settings));
      }
      setInfo("Saved eBay listing limits.");
      await loadDetails();
      onConnectionChanged();
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    setBusy("disconnect");
    setError(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "Could not disconnect eBay account.");
        return;
      }
      setConfirmDisconnectOpen(false);
      onConnectionChanged();
      onBack();
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveConnection() {
    setBusy("remove");
    setError(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "Could not remove eBay connection.");
        return;
      }
      setConfirmRemoveOpen(false);
      onConnectionChanged();
      onBack();
    } finally {
      setBusy(null);
    }
  }

  function openCreatePolicyModal(type: EbayPolicyType) {
    setEditingPolicy(null);
    setPolicyTypeForm(type);
    setPolicyNameForm("");
    setPolicyDescForm("");
    setHandlingDaysForm("2");
    setReturnsAcceptedForm("true");
    setReturnDaysForm("30");
    setReturnPayerForm("BUYER");
    setImmediatePayForm("true");
    setPolicyConfirmChecked(false);
    setPolicyModalOpen(true);
  }

  function openEditPolicyModal(p: EbayBusinessPolicyRecord) {
    setEditingPolicy(p);
    setPolicyTypeForm(p.policy_type);
    setPolicyNameForm(p.name);
    setPolicyDescForm(p.description ?? "");
    if (p.policy_type === "fulfillment") {
      const d = p.policy_details as EbayFulfillmentPolicyDetails;
      setHandlingDaysForm(String(d.handlingTimeDays ?? 2));
    } else if (p.policy_type === "return") {
      const d = p.policy_details as EbayReturnPolicyDetails;
      setReturnsAcceptedForm(String(Boolean(d.returnsAccepted)));
      setReturnDaysForm(String(d.returnPeriodValue ?? 30));
      setReturnPayerForm(d.returnShippingCostPayer || "BUYER");
    } else {
      const d = p.policy_details as EbayPaymentPolicyDetails;
      setImmediatePayForm(String(Boolean(d.immediatePay ?? true)));
    }
    setPolicyConfirmChecked(false);
    setPolicyModalOpen(true);
  }

  async function handleSubmitPolicyMutation(e: React.FormEvent) {
    e.preventDefault();
    if (!policyConfirmChecked) {
      setError("Confirm the eBay policy modification checkbox first.");
      return;
    }
    setBusy("mutate_policy");
    setError(null);
    setInfo(null);
    try {
      const mpId =
        editingPolicy?.marketplace_id ||
        (policyMarketplace === "ALL"
          ? enabledMarketplaces[0]
          : policyMarketplace);

      let payload: Record<string, unknown> = {
        name: policyNameForm.trim(),
        description: policyDescForm.trim() || undefined,
        categoryTypes: [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }],
      };

      if (policyTypeForm === "fulfillment") {
        payload = {
          ...payload,
          handlingTime: {
            value: Math.max(0, Number.parseInt(handlingDaysForm || "2", 10)),
            unit: "DAY",
          },
        };
      } else if (policyTypeForm === "return") {
        const accepted = returnsAcceptedForm === "true";
        payload = {
          ...payload,
          returnsAccepted: accepted,
          ...(accepted
            ? {
                returnPeriod: {
                  value: Math.max(14, Number.parseInt(returnDaysForm || "30", 10)),
                  unit: "DAY",
                },
                returnShippingCostPayer: returnPayerForm,
                refundMethod: "MONEY_BACK",
              }
            : {}),
        };
      } else {
        payload = {
          ...payload,
          immediatePay: immediatePayForm === "true",
        };
      }

      const res = await fetch("/api/marketplaces/ebay/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: editingPolicy ? "update" : "create",
          connectionId: connection.id,
          marketplaceId: mpId,
          policyType: policyTypeForm,
          policyId: editingPolicy?.policy_id,
          confirmed: true,
          payload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.notOptedIn) setNotOptedInBanner(true);
        setError(json.error || "eBay rejected the policy change.");
        return;
      }
      setPolicyModalOpen(false);
      setInfo(
        `${editingPolicy ? "Updated" : "Created"} eBay ${policyTypeForm} policy "${policyNameForm.trim()}".`
      );
      await loadDetails();
    } finally {
      setBusy(null);
    }
  }

  function openCreateProfileModal() {
    const defaultMp = enabledMarketplaces[0] || "EBAY_US";
    const mpPols = policies.filter((p) => p.marketplace_id === defaultMp);
    setEditingProfile(null);
    setProfName("");
    setProfMarketplace(defaultMp);
    setProfFulfillmentId(
      mpPols.find((p) => p.policy_type === "fulfillment")?.policy_id ?? ""
    );
    setProfReturnId(
      mpPols.find((p) => p.policy_type === "return")?.policy_id ?? ""
    );
    setProfPaymentId(
      mpPols.find((p) => p.policy_type === "payment")?.policy_id ?? ""
    );
    setProfMerchantLocKey(defaultMerchantLocKey);
    setProfCategoryId("183454");
    setProfPricingStrategy("use_listing_price");
    setProfPricingAdj("0");
    setProfFloorPrice("");
    setProfDefaultGame("all");
    setProfDefaultInvCat("singles");
    setProfListingType("fixed_price");
    setProfIsDefault(profiles.length === 0);
    setProfileModalOpen(true);
  }

  function openEditProfileModal(p: EbaySellingProfileRecord) {
    setEditingProfile(p);
    setProfName(p.name);
    setProfMarketplace(p.marketplace_id);
    setProfFulfillmentId(p.fulfillment_policy_id);
    setProfReturnId(p.return_policy_id);
    setProfPaymentId(p.payment_policy_id);
    setProfMerchantLocKey(p.merchant_location_key ?? "");
    setProfCategoryId(p.listing_category_id);
    setProfPricingStrategy(p.pricing_strategy);
    setProfPricingAdj(String(p.pricing_adjustment ?? 0));
    setProfFloorPrice(p.floor_price !== null ? String(p.floor_price) : "");
    setProfDefaultGame(p.default_game_slug || "all");
    setProfDefaultInvCat(p.default_inventory_category || "singles");
    setProfListingType(p.default_listing_type);
    setProfIsDefault(p.is_default);
    setProfileModalOpen(true);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save_profile");
    setError(null);
    setInfo(null);
    try {
      const payload = {
        ...(editingProfile
          ? { id: editingProfile.id, action: "update" as const }
          : { connection_id: connection.id }),
        name: profName.trim(),
        marketplace_id: profMarketplace,
        fulfillment_policy_id: profFulfillmentId.trim(),
        return_policy_id: profReturnId.trim(),
        payment_policy_id: profPaymentId.trim(),
        merchant_location_key: profMerchantLocKey.trim() || null,
        listing_category_id: profCategoryId.trim() || "183454",
        pricing_strategy: profPricingStrategy,
        pricing_adjustment: Number(profPricingAdj || 0) || 0,
        floor_price: profFloorPrice.trim() ? Number(profFloorPrice) : null,
        default_game_slug: profDefaultGame === "all" ? null : profDefaultGame,
        default_inventory_category: profDefaultInvCat || null,
        default_listing_type: profListingType,
        is_default: profIsDefault,
      };

      const res = await fetch("/api/marketplaces/ebay/profiles", {
        method: editingProfile ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Could not save selling profile.");
        return;
      }
      setProfileModalOpen(false);
      setInfo(
        `${editingProfile ? "Updated" : "Created"} selling profile "${profName.trim()}".`
      );
      await loadDetails();
    } finally {
      setBusy(null);
    }
  }

  async function handleProfileAction(
    profileId: string,
    action: "duplicate" | "archive" | "restore" | "set_default"
  ) {
    setBusy(`prof_${profileId}`);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/marketplaces/ebay/profiles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: profileId, action }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Profile action failed.");
        return;
      }
      await loadDetails();
    } finally {
      setBusy(null);
    }
  }

  const tabs: Array<{ id: EbayTab; label: string; icon: React.ReactNode }> = [
    { id: "overview", label: "Overview", icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    {
      id: "policies",
      label: `Selling Policies (${policies.length})`,
      icon: <Layers className="h-3.5 w-3.5" />,
    },
    {
      id: "profiles",
      label: `Selling Profiles (${profiles.filter((p) => !p.is_archived).length})`,
      icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
    },
    { id: "locations", label: "Inventory Locations", icon: <MapPin className="h-3.5 w-3.5" /> },
    { id: "preferences", label: "Listing Preferences", icon: <Settings2 className="h-3.5 w-3.5" /> },
    { id: "limits", label: "Listing Limits", icon: <Gauge className="h-3.5 w-3.5" /> },
    { id: "sync", label: "Synchronization", icon: <RefreshCw className="h-3.5 w-3.5" /> },
  ];

  const visibleProfiles = profiles.filter((p) =>
    showArchivedProfiles ? true : !p.is_archived
  );

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <ConnectionHeader
        connection={connection}
        title={connection.account_identifier || `eBay (${connection.region})`}
        subtitle={`eBay · ${getEbayMarketplaceInfo(connection.region).label}`}
        badges={[
          {
            label:
              (connection.environment || readiness?.environment || "sandbox"),
            variant: "outline",
            uppercase: true,
          },
        ]}
        exportCsvHref="/api/listings/export?provider=ebay"
        externalHref={{
          href: "https://www.ebay.com/sh/ovw",
          label: "Open eBay Seller Hub",
        }}
        reconnectHref={
          ebayOAuthReady
            ? `/api/marketplaces/ebay/oauth/start?region=${connection.region}&connectionId=${connection.id}`
            : undefined
        }
        onBack={onBack}
        onRefresh={handleRefreshHealth}
        refreshing={busy === "health"}
        busy={busy !== null}
        onDisconnect={() => setConfirmDisconnectOpen(true)}
        onRemove={() => setConfirmRemoveOpen(true)}
      />

      {(connection.auth_error || error) && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">
            {error || connection.auth_error}
          </AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}
      {notOptedInBanner && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle className="text-xs">
            eBay Business Policies Opt-In Required
          </AlertTitle>
          <AlertDescription className="text-xs space-y-1">
            <p>
              This eBay account has not opted into eBay Business Policies yet.
              Opt in on eBay Seller Hub, then click Sync Policies again.
            </p>
            <a
              href={getEbayMarketplaceInfo(policyMarketplace).sellerHubPoliciesUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 underline font-medium"
            >
              Manage Business Policies on eBay Seller Hub
              <ExternalLink className="h-3 w-3" />
            </a>
          </AlertDescription>
        </Alert>
      )}

      {/* Navigation Tabs */}
      <div className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/30 p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === t.id
                ? "bg-card text-foreground shadow-2xs ring-1 ring-border"
                : "text-muted-foreground hover:bg-card/60 hover:text-foreground"
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-10 text-center text-xs text-muted-foreground">
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
          Loading eBay configuration...
        </div>
      ) : (
        <>
          {/* TAB 1: OVERVIEW */}
          {activeTab === "overview" && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="shadow-xs">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Account &amp; Diagnostics</CardTitle>
                  <CardDescription className="text-xs">
                    Verified OAuth identity, encrypted token health, and quick actions.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2 rounded-md border p-3">
                    <div>
                      <span className="text-muted-foreground block text-[10px]">
                        Seller Account
                      </span>
                      <span className="font-medium">
                        {connection.account_identifier || "Not verified"}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">
                        Primary Region
                      </span>
                      <span className="font-medium">
                        {getEbayMarketplaceInfo(connection.region).label}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">
                        Access Token Expiry
                      </span>
                      <span className="font-medium">
                        {formatDateTime(connection.token_expires_at)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">
                        Cached Policies / Profiles
                      </span>
                      <span className="font-medium tabular-nums">
                        {policies.length} policies ·{" "}
                        {profiles.filter((p) => !p.is_archived).length} profiles
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => handleSyncPolicies()}
                    >
                      {busy === "sync_policies" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Import eBay Selling Policies
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setActiveTab("profiles")}
                    >
                      Configure Selling Profiles
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-xs lg:col-span-2">
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm">
                        eBay Publishing Readiness
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Publishing stays disabled until OAuth, callback URLs,
                        account deletion, business policies, and merchant
                        location are all valid.
                      </CardDescription>
                    </div>
                    {readiness && (
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[10px]",
                          readiness.readyForPublishing
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                        )}
                      >
                        {readiness.readyForPublishing
                          ? "Ready to publish"
                          : "Publishing disabled"}
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {!readiness ? (
                    <p className="text-muted-foreground">
                      Loading eBay readiness...
                    </p>
                  ) : (
                    <>
                      <ul className="grid gap-2 md:grid-cols-2">
                        {readiness.checks.map((check) => (
                          <li
                            key={check.id}
                            className={cn(
                              "rounded-lg border p-2.5",
                              check.status === "pass"
                                ? "border-emerald-500/25 bg-emerald-500/5"
                                : check.status === "fail"
                                  ? "border-destructive/30 bg-destructive/5"
                                  : "border-amber-500/30 bg-amber-500/5"
                            )}
                          >
                            <p className="flex items-center gap-1.5 font-medium">
                              {check.status === "pass" ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                              )}
                              {check.label}
                            </p>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {check.detail}
                            </p>
                          </li>
                        ))}
                      </ul>
                      {readiness.setupInstructions.length > 0 && (
                        <div className="rounded-lg border bg-muted/20 p-3">
                          <p className="font-medium">Setup steps</p>
                          <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[11px] text-muted-foreground">
                            {readiness.setupInstructions.map((step, index) => (
                              <li key={`${index}-${step}`}>{step}</li>
                            ))}
                          </ol>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>

              <Card className="shadow-xs">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Enabled eBay Marketplaces</CardTitle>
                  <CardDescription className="text-xs">
                    Policies are retrieved separately for each enabled eBay marketplace.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {EBAY_MARKETPLACES.map((mp) => {
                    const checked = enabledMarketplaces.includes(mp.marketplaceId);
                    const count = policies.filter(
                      (p) => p.marketplace_id === mp.marketplaceId
                    ).length;
                    return (
                      <div
                        key={mp.marketplaceId}
                        className={cn(
                          "flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs transition-colors",
                          checked ? "border-primary/25 bg-primary/5" : "bg-card"
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Switch
                            aria-label={`Enable ${mp.label}`}
                            checked={checked}
                            disabled={busy === "marketplaces"}
                            onCheckedChange={() =>
                              handleToggleMarketplace(mp.marketplaceId)
                            }
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">
                              {mp.label}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {count} cached {count === 1 ? "policy" : "policies"}
                            </p>
                          </div>
                        </div>
                        <a
                          href={mp.sellerHubPoliciesUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                        >
                          Seller Hub <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 2: SELLING POLICIES */}
          {activeTab === "policies" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={policyMarketplace}
                    onValueChange={(v) => v && setPolicyMarketplace(v)}
                  >
                    <SelectTrigger className="h-8 w-56 text-xs">
                      <SelectValue>
                        {policyMarketplace === "ALL"
                          ? "All Enabled Marketplaces"
                          : getEbayMarketplaceInfo(policyMarketplace).label}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Enabled Marketplaces</SelectItem>
                      {EBAY_MARKETPLACES.map((mp) => (
                        <SelectItem key={mp.marketplaceId} value={mp.marketplaceId}>
                          {mp.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="relative w-56">
                    <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                    <Input
                      className="h-8 pl-8 text-xs"
                      placeholder="Filter policies..."
                      value={policySearch}
                      onChange={(e) => setPolicySearch(e.target.value)}
                    />
                  </div>
                  <TableColumnsMenu
                    columns={EBAY_POLICY_COLUMNS}
                    prefs={policyPrefs}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      handleSyncPolicies(
                        policyMarketplace === "ALL"
                          ? enabledMarketplaces
                          : [policyMarketplace]
                      )
                    }
                  >
                    {busy === "sync_policies" ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Sync from eBay
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => openCreatePolicyModal("fulfillment")}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Shipping Policy
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => openCreatePolicyModal("return")}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Return Policy
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => openCreatePolicyModal("payment")}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Payment Policy
                  </Button>
                </div>
              </div>

              {filteredPolicies.length === 0 ? (
                <Card className="shadow-xs">
                  <CardContent className="py-10 text-center space-y-2">
                    <p className="text-sm font-medium">
                      No cached eBay business policies for this marketplace.
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Click &ldquo;Sync from eBay&rdquo; to import your existing
                      Fulfillment, Return, and Payment policies via the eBay Account API.
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <div className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-xs">
                  <div className="max-h-[560px] overflow-auto">
                  <table className="w-full min-w-[900px] text-xs">
                    <thead className="sticky top-0 z-10 bg-muted/95 text-[11px] text-muted-foreground backdrop-blur-xs">
                      <tr>
                        <SortableHeader
                          label="Policy Name"
                          columnKey="name"
                          sortKey={policySort.sortKey}
                          sortDirection={policySort.sortDirection}
                          onSort={policySort.toggleSort}
                        />
                        {policyPrefs.isVisible("policyId") && (
                          <SortableHeader
                            label="Policy ID"
                            columnKey="policyId"
                            sortKey={policySort.sortKey}
                            sortDirection={policySort.sortDirection}
                            onSort={policySort.toggleSort}
                          />
                        )}
                        {policyPrefs.isVisible("marketplace") && (
                          <SortableHeader
                            label="Marketplace"
                            columnKey="marketplace"
                            sortKey={policySort.sortKey}
                            sortDirection={policySort.sortDirection}
                            onSort={policySort.toggleSort}
                          />
                        )}
                        {policyPrefs.isVisible("type") && (
                          <SortableHeader
                            label="Type"
                            columnKey="type"
                            sortKey={policySort.sortKey}
                            sortDirection={policySort.sortDirection}
                            onSort={policySort.toggleSort}
                          />
                        )}
                        {policyPrefs.isVisible("details") && (
                          <th className="px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                            Policy Details
                          </th>
                        )}
                        {policyPrefs.isVisible("synced") && (
                          <SortableHeader
                            label="Last Synced"
                            columnKey="synced"
                            sortKey={policySort.sortKey}
                            sortDirection={policySort.sortDirection}
                            onSort={policySort.toggleSort}
                          />
                        )}
                        <th className="px-3 py-2 text-right text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                          Edit
                        </th>
                      </tr>
                    </thead>
                    <tbody
                      className={cn(
                        "divide-y",
                        policyPrefs.density === "compact" && "[&_td]:py-1.5"
                      )}
                    >
                      {pagedPolicies.map((p) => {
                        const detailLines: string[] = [];
                        if (p.policy_type === "fulfillment") {
                          const d = p.policy_details as EbayFulfillmentPolicyDetails;
                          if (d.handlingTimeDays !== undefined && d.handlingTimeDays !== null) {
                            detailLines.push(`Handling: ${d.handlingTimeDays} day(s)`);
                          }
                          if (d.domesticServices?.length) {
                            const s = d.domesticServices[0];
                            detailLines.push(
                              `Domestic: ${s.serviceCode} (${s.freeShipping ? "Free" : s.cost ? `${s.currency || ""} ${s.cost}` : "Calculated"})`
                            );
                          }
                          if (d.internationalServices?.length) {
                            detailLines.push(
                              `Intl: ${d.internationalServices.length} service(s)`
                            );
                          }
                          if (d.shipToExcluded?.length) {
                            detailLines.push(
                              `Excludes: ${d.shipToExcluded.slice(0, 3).join(", ")}`
                            );
                          }
                        } else if (p.policy_type === "return") {
                          const d = p.policy_details as EbayReturnPolicyDetails;
                          detailLines.push(
                            d.returnsAccepted
                              ? `Returns Accepted (${d.returnPeriodValue ?? "?"} ${d.returnPeriodUnit ?? "DAY"})`
                              : "No Returns Accepted"
                          );
                          if (d.returnShippingCostPayer) {
                            detailLines.push(`Shipping paid by: ${d.returnShippingCostPayer}`);
                          }
                          if (d.refundMethod) {
                            detailLines.push(`Refund: ${d.refundMethod}`);
                          }
                        } else {
                          const d = p.policy_details as EbayPaymentPolicyDetails;
                          detailLines.push(
                            d.immediatePay ? "Immediate Pay Required" : "Standard Pay"
                          );
                          if (d.paymentMethods?.length) {
                            detailLines.push(
                              d.paymentMethods
                                .map((m) => m.paymentMethodType)
                                .join(", ")
                            );
                          }
                        }

                        return (
                          <tr key={p.id} className="table-row-hover hover:bg-muted/30">
                            <td className="px-3 py-2.5 font-medium">
                              <span className="break-words">{p.name}</span>
                              {p.description && (
                                <span className="mt-0.5 block max-w-[240px] break-words text-[10px] text-muted-foreground">
                                  {p.description}
                                </span>
                              )}
                            </td>
                            {policyPrefs.isVisible("policyId") && (
                              <td className="break-all px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                                {p.policy_id}
                              </td>
                            )}
                            {policyPrefs.isVisible("marketplace") && (
                              <td className="px-3 py-2.5">
                                <Badge variant="outline" className="whitespace-nowrap text-[10px]">
                                  {p.marketplace_id}
                                </Badge>
                              </td>
                            )}
                            {policyPrefs.isVisible("type") && (
                              <td className="px-3 py-2.5 capitalize">
                                <Badge variant="secondary" className="whitespace-nowrap text-[10px]">
                                  {p.policy_type}
                                </Badge>
                              </td>
                            )}
                            {policyPrefs.isVisible("details") && (
                              <td className="max-w-[280px] break-words px-3 py-2.5 text-[11px] text-muted-foreground">
                                {detailLines.length > 0
                                  ? detailLines.join(" · ")
                                  : "Standard eBay policy"}
                              </td>
                            )}
                            {policyPrefs.isVisible("synced") && (
                              <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-muted-foreground">
                                {formatDateTime(p.synced_at)}
                              </td>
                            )}
                            <td className="px-3 py-2.5 text-right">
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                onClick={() => openEditPolicyModal(p)}
                                title="Edit policy on eBay"
                                aria-label={`Edit policy ${p.name}`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                  <TablePagination
                    page={safePolicyPage}
                    pageCount={policyPageCount}
                    pageSize={policyPrefs.pageSize}
                    total={filteredPolicies.length}
                    onPageChange={setPolicyPage}
                    onPageSizeChange={policyPrefs.setPageSize}
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 3: SELLING PROFILES */}
          {activeTab === "profiles" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">
                    DeckLedger eBay Selling Profiles
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Reusable listing presets that combine your eBay Business Policies,
                    marketplace, category, location, and pricing strategy.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showArchivedProfiles}
                      onChange={(e) => setShowArchivedProfiles(e.target.checked)}
                    />
                    Show archived
                  </label>
                  <Button type="button" size="sm" onClick={openCreateProfileModal}>
                    <Plus className="mr-1.5 h-3.5 w-3.5" />
                    New Selling Profile
                  </Button>
                </div>
              </div>

              {visibleProfiles.length === 0 ? (
                <Card className="shadow-xs">
                  <CardContent className="py-10 text-center space-y-2">
                    <p className="text-sm font-medium">No selling profiles yet.</p>
                    <p className="text-xs text-muted-foreground">
                      Create reusable profiles like &ldquo;Pokémon Singles - Canada&rdquo;
                      or &ldquo;High Value Cards - US&rdquo; to apply policies across
                      thousands of cards in one click.
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {visibleProfiles.map((prof) => {
                    const fulName =
                      policies.find(
                        (p) =>
                          p.policy_type === "fulfillment" &&
                          p.policy_id === prof.fulfillment_policy_id
                      )?.name || prof.fulfillment_policy_id;
                    const retName =
                      policies.find(
                        (p) =>
                          p.policy_type === "return" &&
                          p.policy_id === prof.return_policy_id
                      )?.name || prof.return_policy_id;
                    const payName =
                      policies.find(
                        (p) =>
                          p.policy_type === "payment" &&
                          p.policy_id === prof.payment_policy_id
                      )?.name || prof.payment_policy_id;

                    return (
                      <Card
                        key={prof.id}
                        className={`shadow-xs ${prof.is_archived ? "opacity-60" : ""}`}
                      >
                        <CardHeader className="pb-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <CardTitle className="text-sm flex items-center gap-1.5">
                                {prof.name}
                                {prof.is_default && (
                                  <Badge variant="default" className="text-[10px]">
                                    Default
                                  </Badge>
                                )}
                                {prof.is_archived && (
                                  <Badge variant="secondary" className="text-[10px]">
                                    Archived
                                  </Badge>
                                )}
                              </CardTitle>
                              <CardDescription className="text-[11px]">
                                {prof.marketplace_id} · Category {prof.listing_category_id}
                                {prof.default_game_slug
                                  ? ` · ${prof.default_game_slug.toUpperCase()}`
                                  : ""}
                              </CardDescription>
                            </div>
                            <div className="flex items-center gap-1">
                              {!prof.is_default && !prof.is_archived && (
                                <Button
                                  type="button"
                                  size="icon-xs"
                                  variant="ghost"
                                  title="Set as default for marketplace"
                                  onClick={() =>
                                    handleProfileAction(prof.id, "set_default")
                                  }
                                >
                                  <Star className="h-3.5 w-3.5" />
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                title="Edit profile"
                                onClick={() => openEditProfileModal(prof)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                title="Duplicate profile"
                                onClick={() =>
                                  handleProfileAction(prof.id, "duplicate")
                                }
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                title={prof.is_archived ? "Restore" : "Archive"}
                                onClick={() =>
                                  handleProfileAction(
                                    prof.id,
                                    prof.is_archived ? "restore" : "archive"
                                  )
                                }
                              >
                                {prof.is_archived ? (
                                  <RotateCcw className="h-3.5 w-3.5" />
                                ) : (
                                  <Archive className="h-3.5 w-3.5" />
                                )}
                              </Button>
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent className="text-[11px] space-y-1 text-muted-foreground">
                          <p>
                            <span className="text-foreground font-medium">Shipping:</span>{" "}
                            {fulName}
                          </p>
                          <p>
                            <span className="text-foreground font-medium">Return:</span>{" "}
                            {retName}
                          </p>
                          <p>
                            <span className="text-foreground font-medium">Payment:</span>{" "}
                            {payName}
                          </p>
                          <p>
                            <span className="text-foreground font-medium">Pricing:</span>{" "}
                            {
                              PRICING_STRATEGIES.find(
                                (s) => s.value === prof.pricing_strategy
                              )?.label
                            }
                            {prof.pricing_adjustment
                              ? ` (${prof.pricing_adjustment})`
                              : ""}
                            {prof.floor_price ? ` · Floor $${prof.floor_price}` : ""}
                          </p>
                          {prof.merchant_location_key && (
                            <p>
                              <span className="text-foreground font-medium">
                                Location Key:
                              </span>{" "}
                              <span className="font-mono">
                                {prof.merchant_location_key}
                              </span>
                            </p>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: INVENTORY LOCATIONS */}
          {activeTab === "locations" && (
            <Card className="shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <div>
                  <CardTitle className="text-sm">eBay Inventory Locations</CardTitle>
                  <CardDescription className="text-xs">
                    eBay requires a Merchant Location Key on every published Inventory API offer.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={handleSyncLocations}
                >
                  {busy === "sync_locations" ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Sync Locations from eBay
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={handleSavePreferences} className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1 flex-1 min-w-[220px]">
                    <Label className="text-xs">Default Merchant Location Key</Label>
                    <Input
                      className="h-8 text-xs font-mono"
                      placeholder="e.g. MAIN_WAREHOUSE"
                      value={defaultMerchantLocKey}
                      onChange={(e) => setDefaultMerchantLocKey(e.target.value)}
                    />
                  </div>
                  <Button type="submit" size="sm" disabled={busy !== null}>
                    <Save className="mr-1.5 h-3.5 w-3.5" />
                    Save Default
                  </Button>
                </form>

                {ebayLocations.length === 0 && (
                  <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                    This eBay account has no inventory locations yet. Create one
                    below with the real ship-from address; eBay requires it to
                    publish offers.
                  </div>
                )}

                <form
                  onSubmit={handleCreateLocation}
                  className="space-y-2 rounded-md border p-3"
                >
                  <p className="text-xs font-medium">
                    Create eBay Inventory Location
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Location key</Label>
                      <Input
                        className="h-8 text-xs font-mono"
                        required
                        placeholder="MAIN_WAREHOUSE"
                        value={newLocKey}
                        onChange={(e) => setNewLocKey(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Location name</Label>
                      <Input
                        className="h-8 text-xs"
                        required
                        placeholder="Main Warehouse"
                        value={newLocName}
                        onChange={(e) => setNewLocName(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Street address</Label>
                    <Input
                      className="h-8 text-xs"
                      required
                      value={newLocAddress1}
                      onChange={(e) => setNewLocAddress1(e.target.value)}
                    />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-4">
                    <div className="space-y-1">
                      <Label className="text-[11px]">City</Label>
                      <Input
                        className="h-8 text-xs"
                        required
                        value={newLocCity}
                        onChange={(e) => setNewLocCity(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">State / Province</Label>
                      <Input
                        className="h-8 text-xs"
                        required
                        value={newLocState}
                        onChange={(e) => setNewLocState(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Postal code</Label>
                      <Input
                        className="h-8 text-xs"
                        required
                        value={newLocPostal}
                        onChange={(e) => setNewLocPostal(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Country</Label>
                      <Input
                        className="h-8 text-xs font-mono uppercase"
                        required
                        maxLength={2}
                        value={newLocCountry}
                        onChange={(e) => setNewLocCountry(e.target.value)}
                      />
                    </div>
                  </div>
                  <Button type="submit" size="sm" disabled={busy !== null}>
                    {busy === "create_location" ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Create and Use Location
                  </Button>
                </form>

                {ebayLocations.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium">Synced eBay Merchant Locations</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {ebayLocations.map((loc) => (
                        <div
                          key={loc.merchantLocationKey}
                          className="flex items-center justify-between rounded-md border p-2.5 text-xs"
                        >
                          <div>
                            <p className="font-mono font-medium">
                              {loc.merchantLocationKey}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {loc.name || "eBay Location"}
                              {loc.location?.address?.city
                                ? ` · ${loc.location.address.city}, ${loc.location.address.country || ""}`
                                : ""}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              setDefaultMerchantLocKey(loc.merchantLocationKey)
                            }
                          >
                            Use Default
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* TAB 5: LISTING PREFERENCES */}
          {activeTab === "preferences" && (
            <Card className="shadow-xs">
              <CardHeader className="border-b pb-3">
                <CardTitle className="text-sm">Default Listing Preferences</CardTitle>
                <CardDescription className="text-xs">
                  Account-wide defaults applied when generating eBay listing previews.
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-4">
                <form onSubmit={handleSavePreferences} className="max-w-xl space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Default Trading Card Category</Label>
                    <Select
                      value={prefDefaultCategory}
                      onValueChange={(v) => v && setPrefDefaultCategory(v)}
                    >
                      <SelectTrigger className="h-9 w-full text-xs">
                        <SelectValue>
                          {CATEGORY_OPTIONS.find((c) => c.value === prefDefaultCategory)
                            ?.label ?? prefDefaultCategory}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {CATEGORY_OPTIONS.map((c) => (
                          <SelectItem key={c.value} value={c.value}>
                            {c.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border p-3.5 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-medium text-foreground">
                        Auto-deduct stock on eBay order sync
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Automatically deduct DeckLedger stock when eBay orders sync.
                      </p>
                    </div>
                    <Switch
                      aria-label="Automatically deduct DeckLedger stock when eBay orders sync"
                      checked={prefAutoSyncStock}
                      onCheckedChange={setPrefAutoSyncStock}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border p-3.5 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-medium text-foreground">
                        Include internal SKU in descriptions
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Append your DeckLedger SKU to generated eBay listing descriptions.
                      </p>
                    </div>
                    <Switch
                      aria-label="Include internal SKU in generated listing descriptions"
                      checked={prefIncludeSkuInDesc}
                      onCheckedChange={setPrefIncludeSkuInDesc}
                    />
                  </div>

                  <div className="border-t pt-4">
                    <Button type="submit" size="sm" disabled={busy !== null}>
                      {busy === "preferences" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Save Listing Preferences
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {/* TAB 6: LISTING LIMITS */}
          {activeTab === "limits" && (
            <Card className="shadow-xs">
              <CardHeader className="border-b pb-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Gauge className="h-4 w-4 text-primary" />
                      eBay Listing Limits
                    </CardTitle>
                    <CardDescription className="mt-1 text-xs">
                      Set the maximum number of listings you can send to eBay.
                      Use this to stay below your eBay selling limits. Leave a
                      field blank for no limit.
                    </CardDescription>
                  </div>
                  <Badge
                    variant={
                      hasListingLimits(listingLimits) &&
                      listingLimitStatus?.effectiveRemaining === 0
                        ? "destructive"
                        : "outline"
                    }
                    className="text-[10px]"
                  >
                    {!hasListingLimits(listingLimits)
                      ? "No limits"
                      : listingLimitStatus?.effectiveRemaining === 0
                        ? "Limit reached"
                        : listingLimitStatus?.effectiveRemaining !== null &&
                            listingLimitStatus?.effectiveRemaining !== undefined
                          ? `${listingLimitStatus.effectiveRemaining} left`
                          : formatListingLimitsSummary(listingLimits)}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="pt-4">
                <form onSubmit={handleSaveListingLimits} className="space-y-4">
                  <ListingLimitsFields
                    limits={listingLimits}
                    onChange={setListingLimits}
                    status={listingLimitStatus}
                    disabled={busy !== null}
                    idPrefix={`ebay-limits-${connection.id}`}
                  />
                  {listingLimitStatus &&
                    listingLimitStatus.effectiveRemaining !== null &&
                    listingLimitStatus.blockedWindows.length > 0 && (
                      <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                        {getListingLimitBlockMessage(listingLimitStatus, "eBay")}
                      </p>
                    )}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
                    <p className="text-[11px] text-muted-foreground">
                      Usage counts listings published to eBay and CSV exports
                      from DeckLedger. Windows use UTC time.
                    </p>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={busy !== null}
                    >
                      {busy === "listing_limits" ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Save Listing Limits
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {/* TAB 7: SYNCHRONIZATION */}
          {activeTab === "sync" && (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleSyncOrders}
                  className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-2xs transition-all hover:border-primary/40 hover:shadow-xs disabled:opacity-60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    {busy === "sync_orders" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Sync eBay Orders (14d)</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Import recent Fulfillment API orders and update stock.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => handleSyncPolicies()}
                  className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-2xs transition-all hover:border-primary/40 hover:shadow-xs disabled:opacity-60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
                    {busy === "sync_policies" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Layers className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Sync All Policies</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Refresh fulfillment, return, and payment policies from eBay.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleRefreshHealth}
                  className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-2xs transition-all hover:border-primary/40 hover:shadow-xs disabled:opacity-60"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                    {busy === "health" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Run Health Check</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Verify seller identity and refresh encrypted OAuth tokens.
                    </p>
                  </div>
                </button>
              </div>

              <Card>
                <CardHeader className="flex-row items-center justify-between gap-2 border-b pb-3">
                  <CardTitle className="text-sm">Synchronization History</CardTitle>
                  <TableColumnsMenu
                    columns={EBAY_SYNC_COLUMNS}
                    prefs={syncPrefs}
                  />
                </CardHeader>
                <CardContent className="p-0">
                  <div className="max-h-[520px] overflow-auto">
                    <table className="w-full min-w-[720px] text-xs">
                      <thead className="sticky top-0 z-10 bg-muted/95 text-[11px] text-muted-foreground backdrop-blur-xs">
                        <tr>
                          <SortableHeader
                            label="Type"
                            columnKey="type"
                            sortKey={syncSort.sortKey}
                            sortDirection={syncSort.sortDirection}
                            onSort={syncSort.toggleSort}
                            className="px-4"
                          />
                          {syncPrefs.isVisible("status") && (
                            <SortableHeader
                              label="Status"
                              columnKey="status"
                              sortKey={syncSort.sortKey}
                              sortDirection={syncSort.sortDirection}
                              onSort={syncSort.toggleSort}
                            />
                          )}
                          {syncPrefs.isVisible("processed") && (
                            <SortableHeader
                              label="Processed"
                              columnKey="processed"
                              align="right"
                              sortKey={syncSort.sortKey}
                              sortDirection={syncSort.sortDirection}
                              onSort={syncSort.toggleSort}
                            />
                          )}
                          {syncPrefs.isVisible("failed") && (
                            <SortableHeader
                              label="Failed"
                              columnKey="failed"
                              align="right"
                              sortKey={syncSort.sortKey}
                              sortDirection={syncSort.sortDirection}
                              onSort={syncSort.toggleSort}
                            />
                          )}
                          {syncPrefs.isVisible("started") && (
                            <SortableHeader
                              label="Started"
                              columnKey="started"
                              sortKey={syncSort.sortKey}
                              sortDirection={syncSort.sortDirection}
                              onSort={syncSort.toggleSort}
                            />
                          )}
                          {syncPrefs.isVisible("notes") && (
                            <SortableHeader
                              label="Notes / Error"
                              columnKey="notes"
                              sortKey={syncSort.sortKey}
                              sortDirection={syncSort.sortDirection}
                              onSort={syncSort.toggleSort}
                              className="px-4"
                            />
                          )}
                        </tr>
                      </thead>
                      <tbody
                        className={cn(
                          "divide-y",
                          syncPrefs.density === "compact" && "[&_td]:py-1.5"
                        )}
                      >
                        {syncLogs.length === 0 ? (
                          <TableEmptyRow
                            colSpan={1 + EBAY_SYNC_COLUMNS.filter((c) => syncPrefs.isVisible(c.id) && c.id !== "type").length}
                            title="No synchronization runs recorded yet"
                            description="Run a sync or health check to see activity here."
                          />
                        ) : (
                          pagedSyncLogs.map((log) => (
                            <tr key={log.id} className="table-row-hover hover:bg-muted/30">
                              <td className="px-4 py-2.5 font-medium capitalize">
                                {log.sync_type.replace("_", " ")}
                              </td>
                              {syncPrefs.isVisible("status") && (
                              <td className="px-3 py-2.5">
                                <span
                                  className={cn(
                                    "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize leading-none",
                                    log.status === "completed"
                                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                      : log.status === "failed"
                                        ? "border-destructive/30 bg-destructive/10 text-destructive"
                                        : "border-border bg-muted/60 text-muted-foreground"
                                  )}
                                >
                                  {log.status}
                                </span>
                              </td>
                              )}
                              {syncPrefs.isVisible("processed") && (
                                <td className="px-3 py-2.5 text-right tabular-nums">
                                  {log.items_processed}
                                </td>
                              )}
                              {syncPrefs.isVisible("failed") && (
                                <td className="px-3 py-2.5 text-right tabular-nums">
                                  {log.items_failed}
                                </td>
                              )}
                              {syncPrefs.isVisible("started") && (
                                <td
                                  className="whitespace-nowrap px-3 py-2.5 text-[11px] text-muted-foreground"
                                  title={formatFullDateTime(log.started_at)}
                                >
                                  {formatRelativeSync(log.started_at)}
                                </td>
                              )}
                              {syncPrefs.isVisible("notes") && (
                                <td className="max-w-xs break-words px-4 py-2.5 text-[11px] text-muted-foreground">
                                  {log.error_message || "OK"}
                                </td>
                              )}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  <TablePagination
                    page={safeSyncPage}
                    pageCount={syncPageCount}
                    pageSize={syncPrefs.pageSize}
                    total={syncLogs.length}
                    onPageChange={setSyncPage}
                    onPageSizeChange={syncPrefs.setPageSize}
                  />
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}

      {/* CREATE / EDIT EBAY BUSINESS POLICY DIALOG */}
      <Dialog open={policyModalOpen} onOpenChange={setPolicyModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base capitalize">
              {editingPolicy ? `Edit eBay ${policyTypeForm} Policy` : `Create eBay ${policyTypeForm} Policy`}
            </DialogTitle>
            <DialogDescription className="text-xs">
              This submits directly to your connected eBay account via the official
              eBay Account API.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmitPolicyMutation} className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Policy Name</Label>
              <Input
                required
                className="h-8 text-xs"
                value={policyNameForm}
                onChange={(e) => setPolicyNameForm(e.target.value)}
                placeholder="e.g. Singles Standard Lettermail"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Description (Optional)</Label>
              <Input
                className="h-8 text-xs"
                value={policyDescForm}
                onChange={(e) => setPolicyDescForm(e.target.value)}
              />
            </div>

            {policyTypeForm === "fulfillment" && (
              <div className="space-y-1">
                <Label className="text-xs">Handling Time (Business Days)</Label>
                <Input
                  type="number"
                  min={0}
                  max={30}
                  className="h-8 text-xs"
                  value={handlingDaysForm}
                  onChange={(e) => setHandlingDaysForm(e.target.value)}
                />
              </div>
            )}

            {policyTypeForm === "return" && (
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Returns Accepted</Label>
                  <Select
                    value={returnsAcceptedForm}
                    onValueChange={(v) => v && setReturnsAcceptedForm(v)}
                  >
                    <SelectTrigger className="h-8 text-xs w-full">
                      <SelectValue>
                        {returnsAcceptedForm === "true" ? "Yes" : "No"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="true">Yes</SelectItem>
                      <SelectItem value="false">No</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Return Days</Label>
                  <Input
                    type="number"
                    min={14}
                    max={60}
                    className="h-8 text-xs"
                    disabled={returnsAcceptedForm !== "true"}
                    value={returnDaysForm}
                    onChange={(e) => setReturnDaysForm(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Return Payer</Label>
                  <Select
                    value={returnPayerForm}
                    onValueChange={(v) => v && setReturnPayerForm(v)}
                    disabled={returnsAcceptedForm !== "true"}
                  >
                    <SelectTrigger className="h-8 text-xs w-full">
                      <SelectValue>{returnPayerForm}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="BUYER">BUYER</SelectItem>
                      <SelectItem value="SELLER">SELLER</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {policyTypeForm === "payment" && (
              <div className="space-y-1">
                <Label className="text-xs">Immediate Payment Required</Label>
                <Select
                  value={immediatePayForm}
                  onValueChange={(v) => v && setImmediatePayForm(v)}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue>
                      {immediatePayForm === "true" ? "Yes (Recommended)" : "No"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="true">Yes (Recommended)</SelectItem>
                    <SelectItem value="false">No</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <label className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={policyConfirmChecked}
                onChange={(e) => setPolicyConfirmChecked(e.target.checked)}
              />
              <span>
                I confirm I want to {editingPolicy ? "modify" : "create"} this
                live Business Policy on my connected eBay seller account.
              </span>
            </label>

            <DialogFooter>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPolicyModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={busy === "mutate_policy" || !policyConfirmChecked}
              >
                {busy === "mutate_policy" && (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                )}
                Confirm &amp; Save to eBay
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* CREATE / EDIT SELLING PROFILE DIALOG */}
      <Dialog open={profileModalOpen} onOpenChange={setProfileModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <MarketplaceIcon provider="ebay" size="sm" />
              {editingProfile ? "Edit Selling Profile" : "Create eBay Selling Profile"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Select verified eBay Business Policies for the chosen marketplace.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveProfile} className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">Profile Name</Label>
                <Input
                  required
                  className="h-8 text-xs"
                  placeholder="e.g. Pokémon Singles - Canada"
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">eBay Marketplace</Label>
                <Select
                  value={profMarketplace}
                  onValueChange={(v) => {
                    if (v) {
                      setProfMarketplace(v);
                      setProfFulfillmentId("");
                      setProfReturnId("");
                      setProfPaymentId("");
                    }
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue>
                      {getEbayMarketplaceInfo(profMarketplace).label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {EBAY_MARKETPLACES.map((mp) => (
                      <SelectItem key={mp.marketplaceId} value={mp.marketplaceId}>
                        {mp.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center gap-2 border-t pt-4">
              <p className="text-xs font-semibold">Business policies</p>
              <span className="text-[11px] text-muted-foreground">
                Linked to the selected marketplace
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs">Fulfillment Policy</Label>
                {profileMarketplacePolicies.fulfillment.length > 0 ? (
                  <Select
                    value={profFulfillmentId}
                    onValueChange={(v) => v && setProfFulfillmentId(v)}
                  >
                    <SelectTrigger className="h-8 text-xs w-full">
                      <SelectValue>
                        {profileMarketplacePolicies.fulfillment.find(
                          (p) => p.policy_id === profFulfillmentId
                        )?.name || "Select shipping policy"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {profileMarketplacePolicies.fulfillment.map((p) => (
                        <SelectItem key={p.policy_id} value={p.policy_id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    required
                    className="h-8 text-xs font-mono"
                    placeholder="Fulfillment Policy ID"
                    value={profFulfillmentId}
                    onChange={(e) => setProfFulfillmentId(e.target.value)}
                  />
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Return Policy</Label>
                {profileMarketplacePolicies.return.length > 0 ? (
                  <Select
                    value={profReturnId}
                    onValueChange={(v) => v && setProfReturnId(v)}
                  >
                    <SelectTrigger className="h-8 text-xs w-full">
                      <SelectValue>
                        {profileMarketplacePolicies.return.find(
                          (p) => p.policy_id === profReturnId
                        )?.name || "Select return policy"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {profileMarketplacePolicies.return.map((p) => (
                        <SelectItem key={p.policy_id} value={p.policy_id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    required
                    className="h-8 text-xs font-mono"
                    placeholder="Return Policy ID"
                    value={profReturnId}
                    onChange={(e) => setProfReturnId(e.target.value)}
                  />
                )}
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Payment Policy</Label>
                {profileMarketplacePolicies.payment.length > 0 ? (
                  <Select
                    value={profPaymentId}
                    onValueChange={(v) => v && setProfPaymentId(v)}
                  >
                    <SelectTrigger className="h-8 text-xs w-full">
                      <SelectValue>
                        {profileMarketplacePolicies.payment.find(
                          (p) => p.policy_id === profPaymentId
                        )?.name || "Select payment policy"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {profileMarketplacePolicies.payment.map((p) => (
                        <SelectItem key={p.policy_id} value={p.policy_id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    required
                    className="h-8 text-xs font-mono"
                    placeholder="Payment Policy ID"
                    value={profPaymentId}
                    onChange={(e) => setProfPaymentId(e.target.value)}
                  />
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Merchant Location Key</Label>
                <Input
                  className="h-8 text-xs font-mono"
                  placeholder="e.g. MAIN_WH"
                  value={profMerchantLocKey}
                  onChange={(e) => setProfMerchantLocKey(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Listing Category</Label>
                <Select
                  value={profCategoryId}
                  onValueChange={(v) => v && setProfCategoryId(v)}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue>
                      {CATEGORY_OPTIONS.find((c) => c.value === profCategoryId)
                        ?.label ?? profCategoryId}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORY_OPTIONS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center gap-2 border-t pt-4">
              <p className="text-xs font-semibold">Pricing and defaults</p>
              <span className="text-[11px] text-muted-foreground">
                Applied when a listing uses this profile
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Pricing Strategy</Label>
                <Select
                  value={profPricingStrategy}
                  onValueChange={(v) =>
                    v &&
                    setProfPricingStrategy(v as SellingProfilePricingStrategy)
                  }
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue>
                      {
                        PRICING_STRATEGIES.find(
                          (s) => s.value === profPricingStrategy
                        )?.label
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {PRICING_STRATEGIES.map((s) => (
                      <SelectItem key={s.value} value={s.value}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Adjustment (% or $)</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-8 text-xs"
                  value={profPricingAdj}
                  onChange={(e) => setProfPricingAdj(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Floor Price ($)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  placeholder="Optional"
                  className="h-8 text-xs"
                  value={profFloorPrice}
                  onChange={(e) => setProfFloorPrice(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Default Game</Label>
                <Select
                  value={profDefaultGame}
                  onValueChange={(v) => v && setProfDefaultGame(v)}
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue>
                      {profDefaultGame === "all"
                        ? "Any Game"
                        : SUPPORTED_GAMES.find((g) => g.slug === profDefaultGame)
                            ?.name ?? profDefaultGame}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Any Game</SelectItem>
                    {SUPPORTED_GAMES.map((g) => (
                      <SelectItem key={g.slug} value={g.slug}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Inventory Category</Label>
                <Input
                  className="h-8 text-xs"
                  placeholder="singles, bulk, high_value"
                  value={profDefaultInvCat}
                  onChange={(e) => setProfDefaultInvCat(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Listing Format</Label>
                <Select
                  value={profListingType}
                  onValueChange={(v) =>
                    v && setProfListingType(v as "fixed_price" | "auction")
                  }
                >
                  <SelectTrigger className="h-8 text-xs w-full">
                    <SelectValue>
                      {profListingType === "fixed_price"
                        ? "Fixed Price (BIN)"
                        : "Auction"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="fixed_price">Fixed Price (BIN)</SelectItem>
                    <SelectItem value="auction">Auction</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
              <input
                type="checkbox"
                checked={profIsDefault}
                onChange={(e) => setProfIsDefault(e.target.checked)}
              />
              <span>Set as default profile for {profMarketplace}</span>
            </label>

            <DialogFooter className="border-t pt-4">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setProfileModalOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={busy === "save_profile"}>
                {busy === "save_profile" && (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                )}
                Save Profile
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DISCONNECT CONFIRMATION DIALOG */}
      <Dialog
        open={confirmDisconnectOpen}
        onOpenChange={setConfirmDisconnectOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              Disconnect eBay Account?
            </DialogTitle>
            <DialogDescription className="text-xs">
              This removes stored encrypted OAuth tokens from DeckLedger. Your
              existing inventory, orders, and eBay listings will not be deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setConfirmDisconnectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy === "disconnect"}
              onClick={handleDisconnect}
            >
              Disconnect Account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* REMOVE CONNECTION CONFIRMATION DIALOG */}
      <RemoveConnectionDialog
        connection={connection}
        providerName="eBay"
        open={confirmRemoveOpen}
        busy={busy === "remove"}
        onOpenChange={(open) => {
          if (!open && busy !== "remove") setConfirmRemoveOpen(false);
        }}
        onConfirm={handleRemoveConnection}
      />
    </div>
  );
}
