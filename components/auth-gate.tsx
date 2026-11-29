"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Database,
  FlaskConical,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-react";
import { formatChangesInline, parseChanges } from "@/lib/audit-diff";
import { usePharmacy } from "./firebase-provider";
import { JarvisAssistant } from "./jarvis-assistant";
import { Button, Card } from "./ui";
import { IdleLockOverlay } from "./security-overlays";
import { Sidebar } from "./sidebar";

export function AuthGate({
  children,
  requireManager = false,
}: {
  children: React.ReactNode;
  requireManager?: boolean;
}) {
  const router = useRouter();
  const {
    user,
    profile,
    authReady,
    isDemo,
    isAuthorized,
    isManager,
    connectionStatus,
    listenerError,
    clearListenerError,
    refreshConnection,
    resetDemoData,
    resendVerification,
    logout,
    latestAlertEvent,
    dismissAuditAlert,
    unreadAuditCount,
  } = usePharmacy();

  useEffect(() => {
    if (!isDemo && authReady && !user) {
      router.replace("/login");
    }
  }, [isDemo, authReady, user, router]);

  if (!isDemo && (!authReady || !user)) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-sky-200/80">
          <Loader2 className="h-4 w-4 animate-spin text-brand-400" />
          Connecting to RaOne Suwa Seva...
        </div>
      </div>
    );
  }

  if (!isDemo && connectionStatus === "database-missing") {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <Card className="w-full max-w-lg p-6">
          <div className="mb-3 flex items-center gap-3">
            <Database className="h-6 w-6 text-amber-300" />
            <h2 className="text-lg font-semibold text-sky-50">
              Firestore Database Setup Required
            </h2>
          </div>
          <p className="text-sm leading-relaxed text-sky-100/80">
            The Firebase project <span className="font-mono font-medium text-brand-300">ravanatek</span>{" "}
            is connected, but Firestore database{" "}
            <span className="font-mono font-medium text-brand-300">suwaseva-db</span> has not been
            created yet. Run the Step 02 Cloud Shell script to provision{" "}
            <span className="font-mono">suwaseva-db</span> and deploy{" "}
            <span className="font-mono">firestore.rules</span>.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button onClick={() => void refreshConnection()}>
              <RefreshCw className="h-4 w-4" />
              Re-check Database
            </Button>
            <Button variant="secondary" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!isDemo && user && !user.emailVerified) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <Card className="w-full max-w-md p-6">
          <div className="mb-3 flex items-center gap-3">
            <MailCheck className="h-6 w-6 text-brand-400" />
            <h2 className="text-lg font-semibold text-sky-50">
              Verify Your Email
            </h2>
          </div>
          <p className="text-sm leading-relaxed text-sky-100/80">
            A verified email is required by RaOne Suwa Seva security rules. Check{" "}
            <span className="font-medium text-white">{user.email}</span> and
            click the verification link, then reload this page.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button onClick={() => window.location.reload()}>
              I Verified — Continue
            </Button>
            <Button variant="secondary" onClick={() => void resendVerification()}>
              Resend Email
            </Button>
            <Button variant="ghost" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!isDemo && !isAuthorized && user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <Card className="w-full max-w-md p-6">
          <div className="mb-3 flex items-center gap-3">
            <ShieldAlert className="h-6 w-6 text-amber-300" />
            <h2 className="text-lg font-semibold text-sky-50">
              Account Pending Activation
            </h2>
          </div>
          <p className="text-sm leading-relaxed text-sky-100/80">
            Signed in as <span className="font-medium text-white">{user.email}</span>. Your
            staff profile ({profile?.pfno ?? "new account"}) must be activated by a
            Ravana Tech Pharmacy Manager before accessing patient and inventory records.
          </p>
          <div className="mt-5 flex gap-2">
            <Button variant="secondary" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (requireManager && !isManager) {
    return (
      <div className="flex min-h-screen flex-col md:flex-row">
        <Sidebar />
        <main className="flex-1 p-4 md:p-8">
          <div className="mx-auto max-w-6xl">
            <Card className="max-w-lg p-6">
              <div className="mb-2 flex items-center gap-2.5 text-amber-300">
                <AlertTriangle className="h-5 w-5" />
                <h2 className="text-base font-semibold text-sky-50">
                  Manager Access Required
                </h2>
              </div>
              <p className="text-sm text-sky-100/80">
                This governance section is restricted to Pharmacy Managers.
              </p>
              <div className="mt-4">
                <Button variant="secondary" onClick={() => router.push("/dashboard")}>
                  Return to Overview
                </Button>
              </div>
            </Card>
          </div>
        </main>
      </div>
    );
  }

  async function handleExitDemo() {
    await logout();
    router.replace("/login");
  }

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar />
      <main className="flex-1 p-4 md:p-8">
        <div className="mx-auto max-w-6xl">
          {isDemo && (
            <Card className="no-print mb-5 border-brand-400/40 bg-brand-600/15 px-4 py-3 text-xs text-sky-100">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <FlaskConical className="h-4 w-4 shrink-0 text-brand-300" />
                  <span>
                    <strong className="text-white">Unrestricted Demo Sandbox:</strong>{" "}
                    Full Manager access enabled for testing. All changes stay in local browser memory — live{" "}
                    <span className="font-mono text-brand-300">suwaseva-db</span> data is 100% isolated and protected.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={resetDemoData}
                    className="px-3 py-1.5 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Demo Data
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void handleExitDemo()}
                    className="px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Exit Demo
                  </Button>
                </div>
              </div>
            </Card>
          )}
          {listenerError && (
            <Card className="mb-4 border-rose-400/35 bg-rose-500/15 p-3.5 text-xs text-rose-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all font-mono">{listenerError}</span>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => window.location.reload()}>
                    Reload
                  </Button>
                  <Button variant="ghost" onClick={clearListenerError}>
                    Dismiss
                  </Button>
                </div>
              </div>
            </Card>
          )}
          {isManager && latestAlertEvent && (() => {
            const parsedDiffs = parseChanges(latestAlertEvent.changes);
            const inlineSummary = formatChangesInline(parsedDiffs, 3);
            return (
              <Card className="no-print mb-5 border-amber-400/45 bg-amber-500/10 px-4 py-3 text-xs text-amber-50 shadow-[0_0_24px_-8px_rgba(245,158,11,0.45)]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-amber-400/35 bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                          Live Change Alert
                        </span>
                        <span className="font-semibold text-white">
                          {latestAlertEvent.userName}
                        </span>
                        <span className="font-mono text-[11px] text-amber-200/90">
                          {latestAlertEvent.action}
                        </span>
                        <span className="text-[11px] text-amber-200/65">
                          {latestAlertEvent.createdAt.toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-sky-100/90">{latestAlertEvent.description}</p>
                      {inlineSummary && (
                        <p className="truncate font-mono text-[11px] text-amber-200/95">
                          Diff: {inlineSummary}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Link
                      href="/audit"
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-100 transition hover:bg-amber-500/30"
                    >
                      Inspect Diffs{unreadAuditCount > 1 ? ` (${unreadAuditCount})` : ""}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <button
                      type="button"
                      onClick={dismissAuditAlert}
                      aria-label="Dismiss change alert"
                      className="rounded-md p-1 text-amber-200/75 hover:bg-amber-500/20 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </Card>
            );
          })()}
          {children}
        </div>
      </main>
      <JarvisAssistant />
      <IdleLockOverlay />
    </div>
  );
}

export function ManagerGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { isManager } = usePharmacy();

  if (!isManager) {
    return (
      <Card className="max-w-lg p-6">
        <div className="mb-2 flex items-center gap-2.5 text-amber-300">
          <AlertTriangle className="h-5 w-5" />
          <h2 className="text-base font-semibold text-sky-50">
            Manager Access Required
          </h2>
        </div>
        <p className="text-sm text-sky-100/80">
          This governance section is restricted to Pharmacy Managers.
        </p>
        <div className="mt-4">
          <Button variant="secondary" onClick={() => router.push("/dashboard")}>
            Return to Overview
          </Button>
        </div>
      </Card>
    );
  }

  return <>{children}</>;
}
