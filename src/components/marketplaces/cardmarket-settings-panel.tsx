"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Loader2, Save } from "lucide-react";
import type { MarketplaceConnectionRecord } from "@/lib/marketplaces/types";
import {
  CARDMARKET_CONDITION_MAPPING_ROWS,
  CARDMARKET_DELIMITER_LABELS,
  CARDMARKET_HP_MAPPING_LABELS,
  CARDMARKET_LANGUAGE_OPTIONS,
  CARDMARKET_PRICING_MODE_LABELS,
  parseCardmarketSettings,
  type CardmarketDelimiter,
  type CardmarketHpMapping,
  type CardmarketPricingMode,
  type CardmarketSettings,
} from "@/lib/marketplaces/cardmarket";
import { ConnectionHeader } from "@/components/marketplaces/connection-header";
import { RemoveConnectionDialog } from "@/components/marketplaces/remove-connection-dialog";
import { Button } from "@/components/ui/button";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";

const languageItems = Object.fromEntries(
  CARDMARKET_LANGUAGE_OPTIONS.map((l) => [l.code, l.label])
);

interface CardmarketSettingsPanelProps {
  connection: MarketplaceConnectionRecord;
  onBack: () => void;
  onConnectionChanged: () => Promise<void> | void;
}

function buildExportUrl(settings: CardmarketSettings): string {
  const params = new URLSearchParams({
    provider: "cardmarket",
    delimiter: settings.delimiter,
    language: settings.language,
    pricing_mode: settings.pricingMode,
    fx_rate: String(settings.fxRate),
    include_location: settings.includeLocation ? "true" : "false",
    hp_mapping: settings.hpMapping,
  });
  return `/api/listings/export?${params.toString()}`;
}

export function CardmarketSettingsPanel({
  connection: initialConnection,
  onBack,
  onConnectionChanged,
}: CardmarketSettingsPanelProps) {
  const [connection, setConnection] = useState(initialConnection);
  const [settings, setSettings] = useState(() =>
    parseCardmarketSettings(initialConnection.settings ?? {})
  );
  const [busy, setBusy] = useState<"save" | "export" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [exportSummary, setExportSummary] = useState<string | null>(null);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  function patch(next: Partial<CardmarketSettings>) {
    setSettings((prev) => ({ ...prev, ...next }));
  }

  const conversionNote =
    settings.pricingMode === "convert_usd"
      ? `USD prices are converted to EUR at 1 USD = ${settings.fxRate} EUR.`
      : `Stored EUR prices are used when present. Other currencies are converted at 1 USD = ${settings.fxRate} EUR.`;

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setBusy("save");
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          settings: { cardmarket: { ...settings } },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Could not save Cardmarket settings.");
        return;
      }
      if (json.connection) setConnection(json.connection);
      setInfo("Cardmarket export settings saved.");
      await onConnectionChanged();
    } catch {
      setError("Network error while saving Cardmarket settings.");
    } finally {
      setBusy(null);
    }
  }

  async function handleExport() {
    setBusy("export");
    setError(null);
    setInfo(null);
    setExportSummary(null);
    try {
      const res = await fetch(buildExportUrl(settings));
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || "Cardmarket export failed.");
        return;
      }
      const summary = res.headers.get("X-DeckLedger-Export-Summary");
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "deckledger-cardmarket-export.csv";
      link.click();
      URL.revokeObjectURL(url);
      setExportSummary(summary || "Cardmarket CSV downloaded.");
    } catch {
      setError("Network error while exporting the Cardmarket CSV.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove() {
    setBusy("remove");
    try {
      const res = await fetch(`/api/marketplaces/${connection.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setConfirmRemoveOpen(false);
        await onConnectionChanged();
        onBack();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <ConnectionHeader
        connection={connection}
        title="Cardmarket CSV"
        subtitle="CSV export (EUR) · PowerTools compatible"
        badges={[{ label: "CSV Ready", variant: "outline" }]}
        exportCsvHref="/api/listings/export?provider=cardmarket"
        externalHref={{ href: "https://www.cardmarket.com/", label: "Open Cardmarket" }}
        onBack={onBack}
        busy={busy !== null}
        onRemove={() => setConfirmRemoveOpen(true)}
      />

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription className="text-xs">{info}</AlertDescription>
        </Alert>
      )}
      {exportSummary && (
        <Alert>
          <Download className="h-4 w-4" />
          <AlertDescription className="text-xs">{exportSummary}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={handleSave} className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Listing defaults</CardTitle>
            <CardDescription className="text-xs">
              Cardmarket is a CSV channel. The official API is closed to new
              applications, so DeckLedger exports a PowerTools-compatible CSV.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Default Listing Language</Label>
              <Select
                items={languageItems}
                value={settings.language}
                onValueChange={(value) => value && patch({ language: value })}
              >
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CARDMARKET_LANGUAGE_OPTIONS.map((option) => (
                    <SelectItem key={option.code} value={option.code}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Default Pricing Mode</Label>
              <Select
                items={CARDMARKET_PRICING_MODE_LABELS}
                value={settings.pricingMode}
                onValueChange={(value) =>
                  value && patch({ pricingMode: value as CardmarketPricingMode })
                }
              >
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CARDMARKET_PRICING_MODE_LABELS).map(
                    ([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="cardmarket-fx-rate">
                USD to EUR FX rate
              </Label>
              <Input
                id="cardmarket-fx-rate"
                type="number"
                step="0.0001"
                min="0.0001"
                max="99"
                className="h-9 text-xs"
                value={settings.fxRate}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next) && next > 0 && next < 100) {
                    patch({ fxRate: next });
                  }
                }}
              />
              <p className="text-[11px] text-muted-foreground">{conversionNote}</p>
            </div>

            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <input
                type="checkbox"
                className="mt-0.5 h-3.5 w-3.5"
                checked={settings.includeLocation}
                onChange={(event) =>
                  patch({ includeLocation: event.target.checked })
                }
              />
              <span>
                <span className="font-medium">
                  Include Storage Location in Comment
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  Appends the card bin or box location (for example,
                  &quot;Loc: Box-A2&quot;) to the Comment column for fast order
                  picking.
                </span>
              </span>
            </label>

            <div className="space-y-1.5">
              <Label className="text-xs">CSV Delimiter</Label>
              <Select
                items={CARDMARKET_DELIMITER_LABELS}
                value={settings.delimiter}
                onValueChange={(value) =>
                  value && patch({ delimiter: value as CardmarketDelimiter })
                }
              >
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CARDMARKET_DELIMITER_LABELS).map(
                    ([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">US to EU condition mapping</CardTitle>
              <CardDescription className="text-xs">
                North American conditions are mapped to the Cardmarket 7-tier
                grading scale during export.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="overflow-x-auto rounded-xl border border-border/60">
                <table className="w-full min-w-[360px] text-xs">
                  <thead className="bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-medium">
                        DeckLedger / TCGplayer
                      </th>
                      <th className="px-3 py-2.5 text-left font-medium">
                        Cardmarket
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {CARDMARKET_CONDITION_MAPPING_ROWS.map((row) => (
                      <tr key={row.us} className="table-row-hover hover:bg-muted/30">
                        <td className="px-3 py-2.5">{row.us}</td>
                        <td className="break-words px-3 py-2.5 font-medium">
                          {row.us.includes("Heavily")
                            ? CARDMARKET_HP_MAPPING_LABELS[settings.hpMapping]
                            : `${row.cardmarket} (${row.note})`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Heavily Played (HP) Cardmarket mapping
                </Label>
                <Select
                  items={CARDMARKET_HP_MAPPING_LABELS}
                  value={settings.hpMapping}
                  onValueChange={(value) =>
                    value && patch({ hpMapping: value as CardmarketHpMapping })
                  }
                >
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(CARDMARKET_HP_MAPPING_LABELS).map(
                      ([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Export CSV</CardTitle>
              <CardDescription className="text-xs">
                Unpriced cards and Sports cards are skipped and counted in the
                post-export summary. Sports cards are not supported on
                Cardmarket.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy !== null}
                onClick={() => void handleExport()}
              >
                {busy === "export" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                )}
                Export Cardmarket CSV
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={busy !== null}
              >
                {busy === "save" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                )}
                Save Settings
              </Button>
            </CardContent>
          </Card>
        </div>
      </form>

      <RemoveConnectionDialog
        connection={connection}
        providerName="Cardmarket"
        open={confirmRemoveOpen}
        busy={busy === "remove"}
        onOpenChange={setConfirmRemoveOpen}
        onConfirm={() => void handleRemove()}
      />
    </div>
  );
}
