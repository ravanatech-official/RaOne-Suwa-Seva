"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, KeyRound, Lock, LogOut, ShieldAlert, ShieldCheck } from "lucide-react";
import { sha256HexSync } from "@/lib/crypto-audit";
import { buildPiiWatermarkStamp, getBrowserTerminalId } from "@/lib/security-forensics";
import { usePharmacy } from "./firebase-provider";
import { Button, Card, DialogModal, Input } from "./ui";

export function PiiWatermarkBadge() {
  const { profile, isDemo } = usePharmacy();
  const [terminalId] = useState(() => getBrowserTerminalId());
  const actorName = profile ? `${profile.firstName} ${profile.lastName}` : "Staff";
  const role = isDemo ? "DEMO" : profile?.role || "STAFF";
  const stamp = buildPiiWatermarkStamp({ actorName, role, terminalId });

  return (
    <div
      data-testid="pii-watermark"
      className="select-none rounded border border-[#14396b] bg-[#04142b]/90 px-2.5 py-1 font-mono text-[10px] tracking-wider text-sky-300/65"
    >
      {stamp}
    </div>
  );
}

export function IdleLockOverlay() {
  const {
    isAuthorized,
    isLocked,
    sessionRevoked,
    profile,
    settings,
    isDemo,
    unlockTerminalWithPin,
    resumeUnlockedSession,
    logout,
  } = usePharmacy();

  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [privacyBlurred, setPrivacyBlurred] = useState(false);
  const lastActivityRef = useRef(0);

  useEffect(() => {
    if (!isAuthorized || isLocked || !settings.enableAutoBlurPrivacy) return;
    lastActivityRef.current = Date.now();
    const touch = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("keydown", touch, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - lastActivityRef.current >= 60_000) {
        setPrivacyBlurred(true);
      }
    }, 5_000);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      clearInterval(timer);
    };
  }, [isAuthorized, isLocked, settings.enableAutoBlurPrivacy]);

  if (!isLocked && !sessionRevoked) {
    if (!privacyBlurred || !isAuthorized || !settings.enableAutoBlurPrivacy) return null;
    return (
      <div className="fixed inset-0 z-[68] flex items-center justify-center bg-[#020b1a]/80 p-4 backdrop-blur-xl">
        <Card className="w-full max-w-sm border-brand-400/40 p-6 text-center">
          <Eye className="mx-auto mb-3 h-7 w-7 text-brand-300" />
          <h2 className="text-base font-semibold text-sky-50">Auto-Blur Privacy Curtain</h2>
          <p className="mt-1.5 text-xs text-sky-200/80">
            Patient clinical &amp; pricing data masked after 60s of counter inactivity.
          </p>
          <Button
            type="button"
            className="mt-4 w-full"
            onClick={() => {
              lastActivityRef.current = Date.now();
              setPrivacyBlurred(false);
            }}
          >
            <Eye className="h-4 w-4" />
            Reveal Active Terminal
          </Button>
        </Card>
      </div>
    );
  }

  const fullName = profile
    ? `${profile.firstName} ${profile.lastName}`
    : "Pharmacy Operator";
  const hasPin = Boolean(profile?.pinHash);

  function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (sessionRevoked) return;
    if (!hasPin) {
      resumeUnlockedSession();
      return;
    }
    const ok = unlockTerminalWithPin(pin);
    if (!ok) {
      setError("Incorrect terminal unlock PIN.");
      return;
    }
    setPin("");
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#020b1a]/92 p-4 backdrop-blur-md">
      <Card className="w-full max-w-md border-brand-400/40 p-6 shadow-[0_24px_80px_-20px_rgba(40,168,234,0.45)]">
        <div className="mb-4 flex items-center gap-3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
              sessionRevoked
                ? "border-rose-400/40 bg-rose-500/20 text-rose-300"
                : "border-brand-400/40 bg-brand-600/25 text-brand-300"
            }`}
          >
            {sessionRevoked ? (
              <ShieldAlert className="h-5 w-5" />
            ) : (
              <Lock className="h-5 w-5" />
            )}
          </div>
          <div>
            <h2 className="text-base font-semibold text-sky-50">
              {sessionRevoked ? "Session Remotely Revoked" : "Terminal Security Lock"}
            </h2>
            <p className="text-xs text-sky-300/75">
              {fullName} · {isDemo ? "Demo Sandbox" : profile?.role || "Staff"}
            </p>
          </div>
        </div>

        {sessionRevoked ? (
          <div className="space-y-4">
            <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 p-3 text-xs leading-relaxed text-rose-100">
              A Pharmacy Manager terminated this terminal session from Staff &amp; Access Control.
              Sign in again to start a fresh authenticated session.
            </p>
            <Button
              type="button"
              variant="danger"
              className="w-full"
              onClick={() => void logout()}
            >
              <LogOut className="h-4 w-4" />
              Sign Out &amp; Re-authenticate
            </Button>
          </div>
        ) : (
          <form onSubmit={handleUnlock} className="space-y-4">
            <p className="text-xs leading-relaxed text-sky-200/80">
              {hasPin
                ? "Enter your personal Step-Up Unlock PIN to resume pharmacy operations."
                : "Screen locked manually or due to inactivity. Resume your verified session or configure a personal PIN under Settings."}
            </p>

            {hasPin && (
              <Input
                label="Terminal Unlock PIN"
                type="password"
                inputMode="numeric"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Enter PIN"
                autoFocus
                required
              />
            )}

            {error && (
              <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                {error}
              </p>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => void logout()}
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </Button>
              <Button type="submit" className="flex-1">
                <KeyRound className="h-4 w-4" />
                {hasPin ? "Unlock Terminal" : "Resume Session"}
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}

export function StepUpAuthModal({
  open,
  title = "Manager Step-Up Verification",
  actionLabel = "Authorize Sensitive Action",
  onCancel,
  onVerified,
}: {
  open: boolean;
  title?: string;
  actionLabel?: string;
  onCancel: () => void;
  onVerified: () => void;
}) {
  const { profile, settings, isDemo } = usePharmacy();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const hasPin = Boolean(profile?.pinHash);
  const policyRequired = Boolean(settings.requireStepUpForSensitive);

  function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (hasPin) {
      if (!pin.trim() || sha256HexSync(pin.trim()) !== profile?.pinHash) {
        setError("Invalid Manager Step-Up PIN.");
        return;
      }
    }

    setPin("");
    onVerified();
  }

  return (
    <DialogModal open={open} onClose={onCancel} title={title} maxWidth="max-w-sm">
      <form onSubmit={handleConfirm} className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-lg border border-brand-400/35 bg-brand-600/15 p-3 text-xs text-sky-100">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
          <div className="space-y-1">
            <p className="font-semibold text-white">{actionLabel}</p>
            <p className="text-sky-200/80">
              {hasPin
                ? "Enter your security PIN to confirm this privileged governance operation."
                : isDemo && policyRequired
                  ? "Step-Up Policy is enabled in Demo Sandbox. Set a custom PIN under Settings -> 2FA & Security PIN, or confirm below."
                  : "Confirm privileged authorization to proceed."}
            </p>
          </div>
        </div>

        {hasPin && (
          <Input
            label="Manager Security PIN"
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="4-8 digit PIN"
            autoFocus
            required
          />
        )}

        {error && (
          <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPin("");
              setError(null);
              onCancel();
            }}
          >
            Cancel
          </Button>
          <Button type="submit">
            <ShieldCheck className="h-4 w-4" />
            Verify &amp; Proceed
          </Button>
        </div>
      </form>
    </DialogModal>
  );
}
