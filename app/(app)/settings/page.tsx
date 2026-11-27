"use client";

import { useState } from "react";
import { CheckCircle2, Database, RefreshCw, Save } from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { usePharmacy } from "@/components/firebase-provider";
import { FIREBASE_DATABASE_ID, FIREBASE_PROJECT_ID } from "@/lib/firebase";
import { savePharmacySettings } from "@/lib/firestore-service";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
import { FIELD_LIMITS, PharmacySettings } from "@/lib/pharmacy-types";
import {
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  StatusText,
} from "@/components/ui";

function SettingsForm({
  initialSettings,
  onSaveSettings,
}: {
  initialSettings: PharmacySettings;
  onSaveSettings: (next: PharmacySettings) => Promise<void>;
}) {
  const [companyName, setCompanyName] = useState(initialSettings.companyName);
  const [appName, setAppName] = useState(initialSettings.appName);
  const [branchName, setBranchName] = useState(initialSettings.branchName);
  const [currency, setCurrency] = useState(initialSettings.currency);
  const [lowStockThreshold, setLowStockThreshold] = useState(
    String(initialSettings.lowStockThreshold),
  );
  const [expiryAlertDays, setExpiryAlertDays] = useState(
    String(initialSettings.expiryAlertDays),
  );
  const [pending, setPending] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSavedNotice(false);
    const low = Number(lowStockThreshold);
    const exp = Number(expiryAlertDays);
    if (!Number.isFinite(low) || low < 1 || !Number.isFinite(exp) || exp < 1) {
      setError("Thresholds must be positive integers.");
      return;
    }

    setPending(true);
    try {
      await onSaveSettings({
        companyName,
        appName,
        branchName,
        currency,
        lowStockThreshold: Math.round(low),
        expiryAlertDays: Math.round(exp),
      });
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Company / Organization"
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          maxLength={FIELD_LIMITS.companyNameMax}
          required
        />
        <Input
          label="Application Title"
          value={appName}
          onChange={(e) => setAppName(e.target.value)}
          maxLength={FIELD_LIMITS.appNameMax}
          required
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Pharmacy Branch Name"
          value={branchName}
          onChange={(e) => setBranchName(e.target.value)}
          maxLength={FIELD_LIMITS.branchNameMax}
          required
        />
        <Select
          label="Display Currency"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
        >
          {SUPPORTED_CURRENCIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Low Stock Alert Threshold (units)"
          type="number"
          min="1"
          max="10000"
          value={lowStockThreshold}
          onChange={(e) => setLowStockThreshold(e.target.value)}
          required
        />
        <Input
          label="Expiry Alert Window (days)"
          type="number"
          min="1"
          max="365"
          value={expiryAlertDays}
          onChange={(e) => setExpiryAlertDays(e.target.value)}
          required
        />
      </div>

      {error && (
        <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}
      {savedNotice && (
        <div className="flex items-center gap-2 rounded-lg border border-brand-400/35 bg-brand-600/20 px-3 py-2 text-xs font-medium text-brand-100">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-300" />
          Global pharmacy configuration synced to {FIREBASE_DATABASE_ID}.
        </div>
      )}

      <div className="pt-2">
        <Button type="submit" disabled={pending}>
          <Save className="h-4 w-4" />
          {pending ? "Saving..." : "Save Global Settings"}
        </Button>
      </div>
    </form>
  );
}

function SettingsView() {
  const {
    user,
    profile,
    settings,
    connectionStatus,
    connectionDetail,
    refreshConnection,
  } = usePharmacy();

  async function onSaveSettings(next: PharmacySettings) {
    if (!user) return;
    const actorName = profile
      ? `${profile.firstName} ${profile.lastName}`
      : user.email || "Manager";
    await savePharmacySettings({ uid: user.uid, name: actorName }, next);
  }

  return (
    <>
      <PageHeader
        title="Global System Settings"
        subtitle="Configure Ravana Tech pharmacy branding, currency, and clinical stock thresholds"
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card className="p-6">
          <SettingsForm
            key={JSON.stringify(settings)}
            initialSettings={settings}
            onSaveSettings={onSaveSettings}
          />
        </Card>

        <Card className="h-fit space-y-4 p-5">
          <div className="flex items-center gap-2.5 border-b border-[#11305c] pb-3">
            <Database className="h-5 w-5 text-brand-400" />
            <div>
              <h2 className="text-sm font-semibold text-sky-50">
                Cloud Infrastructure
              </h2>
              <p className="text-xs text-sky-300/70">Zero-Cost Cloud Run + Firestore</p>
            </div>
          </div>

          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-sky-300/70">Firebase Project</dt>
              <dd className="font-mono font-medium text-sky-50">
                {FIREBASE_PROJECT_ID}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sky-300/70">Firestore Database</dt>
              <dd className="font-mono font-medium text-sky-50">
                {FIREBASE_DATABASE_ID}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-sky-300/70">Hosting Target</dt>
              <dd className="font-mono font-medium text-sky-50">
                raone-suwa-seva.web.app
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <dt className="text-sky-300/70">Live Status</dt>
              <dd>
                <StatusText
                  tone={
                    connectionStatus === "connected"
                      ? "success"
                      : connectionStatus === "checking"
                        ? "neutral"
                        : "danger"
                  }
                >
                  {connectionStatus}
                </StatusText>
              </dd>
            </div>
          </dl>

          {connectionDetail && (
            <p className="rounded-lg border border-[#14396b] bg-[#04142b] p-2.5 font-mono text-[11px] text-sky-200/80 break-words">
              {connectionDetail}
            </p>
          )}

          <Button
            type="button"
            variant="secondary"
            className="w-full"
            onClick={() => void refreshConnection()}
          >
            <RefreshCw className="h-4 w-4" />
            Re-check Database Health
          </Button>
        </Card>
      </div>
    </>
  );
}

export default function SettingsPage() {
  return (
    <ManagerGuard>
      <SettingsView />
    </ManagerGuard>
  );
}
