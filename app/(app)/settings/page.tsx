"use client";

import { useState } from "react";
import {
  BellRing,
  CheckCircle2,
  Cpu,
  Database,
  Flag,
  Gauge,
  KeyRound,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { usePharmacy } from "@/components/firebase-provider";
import { StepUpAuthModal } from "@/components/security-overlays";
import {
  getBlazeReadBudgetStatus,
  parseCanaryFeatureFlags,
} from "@/lib/blaze-ops";
import { auth, FIREBASE_DATABASE_ID, FIREBASE_PROJECT_ID } from "@/lib/firebase";
import { fromCents, SUPPORTED_CURRENCIES, toCents } from "@/lib/money";
import { FIELD_LIMITS, PharmacySettings } from "@/lib/pharmacy-types";
import {
  getBrowserTerminalId,
  isTerminalWhitelisted,
} from "@/lib/security-forensics";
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
  isDemo,
  onSaveSettings,
}: {
  initialSettings: PharmacySettings;
  isDemo: boolean;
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
  const [idleTimeoutMinutes, setIdleTimeoutMinutes] = useState(
    String(initialSettings.idleTimeoutMinutes ?? 15),
  );
  const [maxDiscountPct, setMaxDiscountPct] = useState(
    String(initialSettings.maxDiscountPct ?? 25),
  );
  const [loyaltyEarnRate, setLoyaltyEarnRate] = useState(
    String(initialSettings.loyaltyEarnRate ?? 1),
  );
  const [requireStepUpForSensitive, setRequireStepUpForSensitive] = useState(
    Boolean(initialSettings.requireStepUpForSensitive),
  );
  const [webhookUrl, setWebhookUrl] = useState(initialSettings.webhookUrl || "");

  // 9 New Enterprise Governance Fields
  const [minMarginFloorPct, setMinMarginFloorPct] = useState(
    String(initialSettings.minMarginFloorPct ?? 8),
  );
  const [safeDropThreshold, setSafeDropThreshold] = useState(
    fromCents(initialSettings.safeDropThresholdCents ?? 25000).toFixed(2),
  );
  const [enableAutoBlurPrivacy, setEnableAutoBlurPrivacy] = useState(
    Boolean(initialSettings.enableAutoBlurPrivacy),
  );
  const [dailyReadBudgetLimit, setDailyReadBudgetLimit] = useState(
    String(initialSettings.dailyReadBudgetLimit ?? 45000),
  );
  const [vatRatePct, setVatRatePct] = useState(String(initialSettings.vatRatePct ?? 0));
  const [mdrRatePct, setMdrRatePct] = useState(String(initialSettings.mdrRatePct ?? 2.5));
  const [canaryFlags, setCanaryFlags] = useState(initialSettings.canaryFlags || "");
  const [whitelistedTerminals, setWhitelistedTerminals] = useState(
    initialSettings.whitelistedTerminals || "",
  );
  const [closedThroughMonth, setClosedThroughMonth] = useState(
    initialSettings.closedThroughMonth || "",
  );

  const [pending, setPending] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);

  async function commitSave() {
    setError(null);
    setSavedNotice(false);
    const low = Number(lowStockThreshold);
    const exp = Number(expiryAlertDays);
    const idle = Number(idleTimeoutMinutes);
    const maxDisc = Number(maxDiscountPct);
    const loyalty = Number(loyaltyEarnRate);
    const marginFloor = Number(minMarginFloorPct);
    const readBudget = Number(dailyReadBudgetLimit);
    const vat = Number(vatRatePct);
    const mdr = Number(mdrRatePct);

    let safeDropCents = 25000;
    try {
      safeDropCents = toCents(safeDropThreshold || "250");
    } catch {
      setError("Safe-drop threshold must be a valid currency amount.");
      return;
    }

    if (!Number.isFinite(low) || low < 1 || !Number.isFinite(exp) || exp < 1) {
      setError("Thresholds must be positive integers.");
      return;
    }
    if (!Number.isFinite(idle) || idle < 1 || idle > 240) {
      setError("Idle screen-lock timeout must be between 1 and 240 minutes.");
      return;
    }
    if (!Number.isFinite(maxDisc) || maxDisc < 0 || maxDisc > 100) {
      setError("Max POS discount cap must be between 0% and 100%.");
      return;
    }
    if (!Number.isFinite(loyalty) || loyalty < 0 || loyalty > 100) {
      setError("Loyalty earn rate must be between 0 and 100.");
      return;
    }
    if (closedThroughMonth.trim() && !/^\d{4}-\d{2}$/.test(closedThroughMonth.trim())) {
      setError("Closed Through Month must use YYYY-MM format (e.g. 2026-10).");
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
        idleTimeoutMinutes: Math.round(idle),
        maxDiscountPct: Math.round(maxDisc),
        requireStepUpForSensitive,
        webhookUrl: webhookUrl.trim(),
        loyaltyEarnRate: Math.round(loyalty),
        minMarginFloorPct: Number.isFinite(marginFloor) ? marginFloor : 8,
        safeDropThresholdCents: safeDropCents,
        enableAutoBlurPrivacy,
        dailyReadBudgetLimit: Math.max(1000, Math.round(readBudget || 45000)),
        vatRatePct: Number.isFinite(vat) ? vat : 0,
        mdrRatePct: Number.isFinite(mdr) ? mdr : 2.5,
        canaryFlags: canaryFlags.trim(),
        whitelistedTerminals: whitelistedTerminals.trim(),
        closedThroughMonth: closedThroughMonth.trim(),
      });
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setPending(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (initialSettings.requireStepUpForSensitive) {
      setStepUpOpen(true);
      return;
    }
    void commitSave();
  }

  async function sendTestWebhook() {
    setWebhookStatus(null);
    if (!webhookUrl.trim()) {
      setWebhookStatus("Enter an HTTPS Slack / Discord / Teams webhook URL first.");
      return;
    }
    if (isDemo || !auth.currentUser) {
      setWebhookStatus(
        "Demo Sandbox note: live outbound SSRF-protected webhooks dispatch only in authenticated production mode.",
      );
      return;
    }
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch("/api/alerts/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          webhookUrl: webhookUrl.trim(),
          action: "SETTINGS_WEBHOOK_TEST",
          actorName: auth.currentUser.displayName || auth.currentUser.email || "Manager",
          description: "Test alert from RaOne Suwa Seva Governance Console.",
          target: branchName,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        delivered?: boolean;
        error?: string;
      };
      setWebhookStatus(
        res.ok && data.delivered
          ? "Test alert delivered successfully."
          : data.error || "Webhook endpoint did not return 2xx.",
      );
    } catch {
      setWebhookStatus("Failed to reach /api/alerts/webhook.");
    }
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-4">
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

        <div className="border-t border-[#14396b] pt-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-brand-200">
            Zero-Trust Security &amp; POS Policy Guardrails
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              label="Idle Screen Lock (min)"
              type="number"
              min="1"
              max="240"
              value={idleTimeoutMinutes}
              onChange={(e) => setIdleTimeoutMinutes(e.target.value)}
              required
            />
            <Input
              label="Max POS Discount Cap (%)"
              type="number"
              min="0"
              max="100"
              value={maxDiscountPct}
              onChange={(e) => setMaxDiscountPct(e.target.value)}
              required
            />
            <Input
              label="Loyalty Pts / Currency Unit"
              type="number"
              min="0"
              max="100"
              value={loyaltyEarnRate}
              onChange={(e) => setLoyaltyEarnRate(e.target.value)}
              required
            />
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Input
              label="Min Margin Floor (%)"
              type="number"
              min="0"
              max="90"
              step="0.5"
              value={minMarginFloorPct}
              onChange={(e) => setMinMarginFloorPct(e.target.value)}
            />
            <Input
              label={`Safe-Drop Alert (${currency})`}
              type="number"
              min="0"
              step="1"
              value={safeDropThreshold}
              onChange={(e) => setSafeDropThreshold(e.target.value)}
            />
            <Input
              label="Blaze Daily Read Budget"
              type="number"
              min="1000"
              step="500"
              value={dailyReadBudgetLimit}
              onChange={(e) => setDailyReadBudgetLimit(e.target.value)}
            />
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Input
              label="Default VAT Rate (%)"
              type="number"
              min="0"
              max="50"
              step="0.5"
              value={vatRatePct}
              onChange={(e) => setVatRatePct(e.target.value)}
            />
            <Input
              label="Card/QR MDR Fee (%)"
              type="number"
              min="0"
              max="15"
              step="0.1"
              value={mdrRatePct}
              onChange={(e) => setMdrRatePct(e.target.value)}
            />
            <Input
              label="Closed Month Lock (YYYY-MM)"
              value={closedThroughMonth}
              onChange={(e) => setClosedThroughMonth(e.target.value)}
              placeholder="e.g. 2026-10"
            />
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Input
              label="Canary Feature Flags (comma-separated)"
              value={canaryFlags}
              onChange={(e) => setCanaryFlags(e.target.value)}
              placeholder="fefo_strict, jarvis_v2, escpos_bridge"
            />
            <Input
              label="Whitelisted Terminal IDs (blank = allow all)"
              value={whitelistedTerminals}
              onChange={(e) => setWhitelistedTerminals(e.target.value)}
              placeholder="TERM-XXXX, TERM-YYYY"
            />
          </div>

          <div className="mt-3 space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium text-sky-100">
              <input
                type="checkbox"
                checked={requireStepUpForSensitive}
                onChange={(e) => setRequireStepUpForSensitive(e.target.checked)}
                className="rounded border-[#1a4885]"
              />
              Require Manager Step-Up PIN Verification before sensitive governance actions
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-sky-100">
              <input
                type="checkbox"
                checked={enableAutoBlurPrivacy}
                onChange={(e) => setEnableAutoBlurPrivacy(e.target.checked)}
                className="rounded border-[#1a4885]"
              />
              Enable 60-second idle Auto-Blur Privacy Curtain over patient/pricing screens
            </label>
          </div>
        </div>

        <div className="space-y-2 border-t border-[#14396b] pt-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label="Critical Security Webhook URL (HTTPS Slack / Discord / Teams)"
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                maxLength={FIELD_LIMITS.webhookUrlMax}
                placeholder="https://hooks.slack.com/services/..."
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void sendTestWebhook()}
            >
              <BellRing className="h-4 w-4 text-brand-300" />
              Test Alert
            </Button>
          </div>
          {webhookStatus && (
            <p className="text-xs text-sky-200/85">{webhookStatus}</p>
          )}
        </div>

        {error && (
          <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}
        {savedNotice && (
          <div className="flex items-center gap-2 rounded-lg border border-brand-400/35 bg-brand-600/20 px-3 py-2 text-xs font-medium text-brand-100">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-300" />
            {isDemo
              ? "Demo pharmacy settings & security policies updated in local sandbox memory."
              : `Global pharmacy configuration synced to ${FIREBASE_DATABASE_ID}.`}
          </div>
        )}

        <div className="pt-2">
          <Button type="submit" disabled={pending}>
            <Save className="h-4 w-4" />
            {pending ? "Saving..." : "Save Global Settings"}
          </Button>
        </div>
      </form>

      <StepUpAuthModal
        open={stepUpOpen}
        actionLabel="Update Global Pharmacy & Security Policies"
        onCancel={() => setStepUpOpen(false)}
        onVerified={() => {
          setStepUpOpen(false);
          void commitSave();
        }}
      />
    </>
  );
}

function SecurityPinAndTotpPanel() {
  const { profile, isDemo, updateMySecurityProfile } = usePharmacy();
  const [pin, setPin] = useState("");
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [savingPin, setSavingPin] = useState(false);

  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [totpProof, setTotpProof] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [totpMsg, setTotpMsg] = useState<string | null>(null);
  const [totpBusy, setTotpBusy] = useState(false);

  async function handleSavePin(e: React.FormEvent) {
    e.preventDefault();
    setPinMsg(null);
    if (!/^\d{4,8}$/.test(pin.trim())) {
      setPinMsg("Security PIN must be 4 to 8 numeric digits.");
      return;
    }
    setSavingPin(true);
    try {
      await updateMySecurityProfile({ pin: pin.trim() });
      setPin("");
      setPinMsg("Personal Step-Up & Terminal Unlock PIN updated.");
    } catch (err) {
      setPinMsg(err instanceof Error ? err.message : "Could not save PIN.");
    } finally {
      setSavingPin(false);
    }
  }

  async function startTotpSetup() {
    setTotpMsg(null);
    if (isDemo || !auth.currentUser) {
      setTotpMsg(
        "Demo Sandbox uses local Step-Up PIN; live TOTP QR enrollment requires a signed-in Firebase account.",
      );
      return;
    }
    setTotpBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/security/totp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "setup" }),
      });
      const data = (await res.json()) as {
        secret?: string;
        qrDataUrl?: string;
        proof?: string;
        error?: string;
      };
      if (!res.ok || !data.secret || !data.qrDataUrl) {
        setTotpMsg(data.error || "Could not initialize 2FA enrollment.");
        return;
      }
      setTotpSecret(data.secret);
      setQrDataUrl(data.qrDataUrl);
      setTotpProof(data.proof ?? null);
    } catch {
      setTotpMsg("Failed to contact /api/security/totp.");
    } finally {
      setTotpBusy(false);
    }
  }

  async function verifyAndEnableTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!totpSecret || !auth.currentUser) return;
    setTotpBusy(true);
    setTotpMsg(null);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/security/totp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "verify",
          secret: totpSecret,
          code: totpCode.trim(),
          proof: totpProof ?? undefined,
        }),
      });
      const data = (await res.json()) as { valid?: boolean; error?: string };
      if (!res.ok || !data.valid) {
        setTotpMsg(data.error || "Invalid 6-digit authenticator code.");
        return;
      }
      await updateMySecurityProfile({ totpEnabled: true });
      setTotpSecret(null);
      setQrDataUrl(null);
      setTotpCode("");
      setTotpMsg("Authenticator 2FA verified and enabled on your profile.");
    } finally {
      setTotpBusy(false);
    }
  }

  return (
    <Card className="p-6 space-y-5">
      <div className="flex items-center justify-between border-b border-[#11305c] pb-3">
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-5 w-5 text-brand-400" />
          <div>
            <h2 className="text-sm font-semibold text-sky-50">
              2FA Authenticator &amp; Step-Up PIN
            </h2>
            <p className="text-xs text-sky-300/70">
              Personal SHA-256 terminal unlock PIN and RFC-6238 Authenticator App
            </p>
          </div>
        </div>
        <StatusText tone={profile?.totpEnabled ? "success" : "neutral"}>
          {profile?.totpEnabled ? "2FA Enabled" : "2FA Optional"}
        </StatusText>
      </div>

      <form onSubmit={handleSavePin} className="flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <Input
            label={
              profile?.pinHash
                ? "Update Personal Step-Up / Lock PIN (4-8 digits)"
                : "Set Personal Step-Up / Lock PIN (4-8 digits)"
            }
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="e.g. 2580"
          />
        </div>
        <Button type="submit" variant="secondary" disabled={savingPin}>
          <ShieldCheck className="h-4 w-4 text-brand-300" />
          {savingPin ? "Saving..." : "Save Security PIN"}
        </Button>
      </form>
      {pinMsg && <p className="text-xs text-brand-200">{pinMsg}</p>}

      <div className="border-t border-[#14396b] pt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-sky-200">
            Google Authenticator / Authy TOTP Enrollment
          </span>
          <Button
            type="button"
            variant="secondary"
            disabled={totpBusy}
            onClick={() => void startTotpSetup()}
            className="text-xs"
          >
            <QrCode className="h-3.5 w-3.5 text-brand-300" />
            {profile?.totpEnabled ? "Rotate 2FA Key" : "Generate 2FA QR"}
          </Button>
        </div>

        {qrDataUrl && totpSecret && (
          <div className="grid gap-4 rounded-lg border border-[#14396b] bg-[#04142b] p-4 sm:grid-cols-[180px_1fr]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qrDataUrl}
              alt="TOTP Authenticator QR Code"
              className="h-40 w-40 rounded-lg bg-white p-1.5"
            />
            <form onSubmit={verifyAndEnableTotp} className="space-y-3">
              <p className="text-xs text-sky-200/85">
                Scan QR code with Google Authenticator or enter secret manually:
              </p>
              <p className="break-all rounded bg-[#071a36] px-2.5 py-1.5 font-mono text-xs text-brand-200">
                {totpSecret}
              </p>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="6-Digit Verification Code"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    required
                  />
                </div>
                <Button type="submit" disabled={totpBusy}>
                  Verify &amp; Enable
                </Button>
              </div>
            </form>
          </div>
        )}

        {totpMsg && <p className="text-xs text-sky-200/85">{totpMsg}</p>}
      </div>
    </Card>
  );
}

function SettingsView() {
  const {
    isAuthorized,
    isDemo,
    settings,
    connectionStatus,
    connectionDetail,
    queuedSales,
    queuedSalesCount,
    syncOfflineSales,
    refreshConnection,
    savePharmacySettings,
  } = usePharmacy();
  const [syncing, setSyncing] = useState(false);

  const [terminalId] = useState(() => getBrowserTerminalId());
  const terminalAllowed = isTerminalWhitelisted(terminalId, settings.whitelistedTerminals);
  const readBudget = getBlazeReadBudgetStatus(settings.dailyReadBudgetLimit ?? 45000);
  const activeFlags = [...parseCanaryFeatureFlags(settings.canaryFlags)];

  async function onSaveSettings(next: PharmacySettings) {
    if (!isAuthorized) return;
    await savePharmacySettings(next);
  }

  async function handleSyncQueue() {
    setSyncing(true);
    try {
      await syncOfflineSales();
    } finally {
      setSyncing(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Global System & Security Settings"
        subtitle="Configure Ravana Tech pharmacy branding, zero-trust security policies, Blaze read budget, terminal whitelisting & canary flags"
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="p-6">
            <SettingsForm
              key={JSON.stringify(settings)}
              initialSettings={settings}
              isDemo={isDemo}
              onSaveSettings={onSaveSettings}
            />
          </Card>

          <SecurityPinAndTotpPanel />
        </div>

        <div className="space-y-6">
          {/* Blaze Read-Budget & Hardware Terminal & Canary Cards */}
          <Card className="h-fit space-y-3 p-5">
            <div className="flex items-center gap-2 border-b border-[#11305c] pb-3">
              <Gauge className="h-5 w-5 text-emerald-300" />
              <div>
                <h2 className="text-sm font-semibold text-sky-50">
                  Blaze Free-Tier Read-Budget Monitor
                </h2>
                <p className="text-xs text-sky-300/70">Zero-cost Spark/Blaze Quota Guard</p>
              </div>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-sky-300/75">Today Firestore Reads</span>
                <span className="font-mono font-semibold text-sky-50">
                  {readBudget.todayReads.toLocaleString()} / {readBudget.dailyLimit.toLocaleString()}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded bg-[#04142b]">
                <div
                  className={`h-full ${
                    readBudget.circuitTripped ? "bg-rose-400" : "bg-emerald-400"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(2, readBudget.usagePct))}%` }}
                />
              </div>
              <p className="text-[11px] text-sky-300/75">
                {readBudget.usagePct}% of daily client budget used
              </p>
            </div>
          </Card>

          <Card className="h-fit space-y-3 p-5">
            <div className="flex items-center justify-between border-b border-[#11305c] pb-3">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-brand-300" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Hardware Terminal Identity
                </h2>
              </div>
              <StatusText tone={terminalAllowed ? "success" : "danger"}>
                {terminalAllowed ? "Whitelisted" : "Blocked"}
              </StatusText>
            </div>
            <p className="rounded border border-[#14396b] bg-[#04142b] px-3 py-2 font-mono text-xs text-brand-200">
              {terminalId}
            </p>
            <div className="flex items-center gap-2 pt-1 text-xs font-medium text-sky-200">
              <Flag className="h-3.5 w-3.5 text-brand-300" />
              Active Canary Flags:
            </div>
            {activeFlags.length === 0 ? (
              <p className="text-xs text-sky-300/70">None active (stable production profile)</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {activeFlags.map((flag) => (
                  <span
                    key={flag}
                    className="rounded border border-brand-400/40 bg-brand-600/20 px-2 py-0.5 font-mono text-[11px] text-brand-100"
                  >
                    {flag}
                  </span>
                ))}
              </div>
            )}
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
              <p className="break-words rounded-lg border border-[#14396b] bg-[#04142b] p-2.5 font-mono text-[11px] text-sky-200/80">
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

          <Card className="h-fit space-y-3 p-5">
            <div className="flex items-center justify-between border-b border-[#11305c] pb-3">
              <div className="flex items-center gap-2">
                <WifiOff className="h-4 w-4 text-brand-400" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Offline POS Sync Queue
                </h2>
              </div>
              <span className="font-mono text-xs font-semibold text-brand-200 tabular-nums">
                {queuedSalesCount}
              </span>
            </div>

            {queuedSales.length === 0 ? (
              <p className="text-xs text-sky-300/70">
                All POS transactions are synced. IndexedDB offline queue is empty.
              </p>
            ) : (
              <div className="space-y-2">
                {queuedSales.map((q) => (
                  <div
                    key={q.localId}
                    className="rounded-lg border border-[#14396b] bg-[#04142b] p-2.5 text-xs"
                  >
                    <p className="font-mono text-amber-200">{q.localId}</p>
                    <p className="text-sky-300/75">
                      {q.items.length} item(s) · {new Date(q.queuedAtIso).toLocaleString()}
                    </p>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  disabled={syncing}
                  onClick={() => void handleSyncQueue()}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
                  {syncing ? "Syncing..." : "Sync Offline Queue Now"}
                </Button>
              </div>
            )}
          </Card>
        </div>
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
