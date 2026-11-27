"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Database,
  Loader2,
  MailCheck,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { usePharmacy } from "./firebase-provider";
import { Button, Card } from "./ui";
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
    isAuthorized,
    isManager,
    connectionStatus,
    listenerError,
    clearListenerError,
    refreshConnection,
    resendVerification,
    logout,
  } = usePharmacy();

  useEffect(() => {
    if (authReady && !user) {
      router.replace("/login");
    }
  }, [authReady, user, router]);

  if (!authReady || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-sky-200/80">
          <Loader2 className="h-4 w-4 animate-spin text-brand-400" />
          Connecting to RaOne Suwa Seva...
        </div>
      </div>
    );
  }

  if (connectionStatus === "database-missing") {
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

  if (!user.emailVerified) {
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

  if (!isAuthorized) {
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

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar />
      <main className="flex-1 p-4 md:p-8">
        <div className="mx-auto max-w-6xl">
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
          {children}
        </div>
      </main>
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
