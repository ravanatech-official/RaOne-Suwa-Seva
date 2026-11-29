"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Share, Wifi, WifiOff } from "lucide-react";
import { usePharmacy } from "./firebase-provider";
import { Button, DialogModal } from "./ui";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PwaBootstrap() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Non-blocking in unsupported contexts
    });
  }, []);
  return null;
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(display-mode: standalone)").matches;
  });
  const [iosHelpOpen, setIosHelpOpen] = useState(false);

  const isIos =
    typeof navigator !== "undefined" &&
    /iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !("MSStream" in window);

  useEffect(() => {
    if (isInstalled) return;
    function onBeforeInstall(e: Event) {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    }
    function onInstalled() {
      setIsInstalled(true);
      setDeferredPrompt(null);
    }
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [isInstalled]);

  const handleInstall = useCallback(async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
      return;
    }
    setIosHelpOpen(true);
  }, [deferredPrompt]);

  if (isInstalled) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void handleInstall()}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-400/35 bg-brand-600/15 px-3 py-1.5 text-xs font-medium text-brand-200 transition hover:bg-brand-600/25"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? "Install App" : "Install Pharmacy App"}</span>
      </button>

      <DialogModal
        open={iosHelpOpen}
        onClose={() => setIosHelpOpen(false)}
        title="Install RaOne Suwa Seva App"
        maxWidth="max-w-sm"
      >
        <div className="space-y-3 text-xs leading-relaxed text-sky-100/85">
          {isIos ? (
            <p>
              Tap the <Share className="mx-0.5 inline h-3.5 w-3.5 text-brand-300" /> Share icon in
              Safari, then select <strong>Add to Home Screen</strong> to run RaOne Suwa Seva as a
              standalone offline-capable app.
            </p>
          ) : (
            <p>
              Open your browser address bar or menu and choose{" "}
              <strong>Install RaOne Suwa Seva</strong> / <strong>Create Shortcut</strong> to install
              as a desktop or tablet POS application.
            </p>
          )}
          <Button type="button" className="w-full" onClick={() => setIosHelpOpen(false)}>
            Got it
          </Button>
        </div>
      </DialogModal>
    </>
  );
}

export function OfflineIndicator() {
  const { isOnline, queuedSalesCount, syncOfflineSales } = usePharmacy();
  const [syncing, setSyncing] = useState(false);

  async function handleSync() {
    setSyncing(true);
    try {
      await syncOfflineSales();
    } finally {
      setSyncing(false);
    }
  }

  if (isOnline && queuedSalesCount === 0) {
    return (
      <div className="flex items-center gap-1.5 text-[11px] text-emerald-300/85">
        <Wifi className="h-3.5 w-3.5 shrink-0" />
        <span>Online · Synced</span>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 p-2 text-[11px] text-amber-100">
      <div className="flex items-center gap-1.5 font-medium">
        <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
        <span>{isOnline ? "Pending Sync" : "Offline POS Active"}</span>
      </div>
      {queuedSalesCount > 0 && (
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-amber-200">{queuedSalesCount} queued sale(s)</span>
          {isOnline && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSync()}
              className="inline-flex items-center gap-1 rounded bg-amber-500/25 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/35 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
              Sync
            </button>
          )}
        </div>
      )}
    </div>
  );
}
