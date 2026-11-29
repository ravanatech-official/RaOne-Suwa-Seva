"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Barcode, Camera, CameraOff, CheckCircle2, QrCode, Sparkles } from "lucide-react";
import { parseBarcodeOrGs1, type ParsedBarcode } from "@/lib/clinical-safety";
import { Button, DialogModal, Input } from "./ui";

interface BarcodeDetectorInstance {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance;
}

const SAMPLE_GS1_CODE = "(01)08901001000012(17)281231(10)LOT2028A";

export function BarcodeScannerModal({
  open,
  onClose,
  onDetected,
  title = "Camera Barcode & GS1 Scanner",
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (parsed: ParsedBarcode) => void;
  title?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  const [manualInput, setManualInput] = useState("");
  const [cameraStatus, setCameraStatus] = useState<
    "idle" | "starting" | "active" | "unsupported" | "error"
  >("idle");
  const [cameraMessage, setCameraMessage] = useState<string>("");
  const [previewParsed, setPreviewParsed] = useState<ParsedBarcode | null>(null);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    setCameraStatus("idle");
    setCameraMessage("");
    setManualInput("");
    setPreviewParsed(null);
    onClose();
  }, [onClose, stopCamera]);

  const emitDetection = useCallback(
    (raw: string) => {
      const parsed = parseBarcodeOrGs1(raw);
      if (!parsed.barcode) return;
      handleClose();
      onDetected(parsed);
    },
    [onDetected, handleClose],
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    let cancelled = false;
    async function initCamera() {
      await Promise.resolve();
      if (cancelled) return;

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraStatus("unsupported");
        setCameraMessage(
          "Camera stream is unavailable in this browser context. Use a USB scanner or paste GS1 / EAN barcode below.",
        );
        return;
      }

      setCameraStatus("starting");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraStatus("active");

        const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
          .BarcodeDetector;
        if (!Detector) {
          setCameraMessage(
            "Live video active — native BarcodeDetector API not available in this browser, paste or scan into field below.",
          );
          return;
        }

        const detector = new Detector({
          formats: [
            "ean_13",
            "ean_8",
            "upc_a",
            "upc_e",
            "code_128",
            "code_39",
            "qr_code",
            "data_matrix",
          ],
        });

        timerRef.current = window.setInterval(async () => {
          const video = videoRef.current;
          if (!video || video.readyState < 2) return;
          try {
            const results = await detector.detect(video);
            const first = results.find((r) => Boolean(r.rawValue?.trim()));
            if (first?.rawValue) {
              emitDetection(first.rawValue);
            }
          } catch {
            // Keep scanning frame loop resilient
          }
        }, 350);
      } catch {
        if (cancelled) return;
        setCameraStatus("error");
        setCameraMessage(
          "Camera permission denied or no camera hardware detected. Paste EAN/UPC or GS1 DataMatrix string below.",
        );
      }
    }

    void initCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, emitDetection, stopCamera]);

  function handleManualChange(val: string) {
    setManualInput(val);
    const parsed = parseBarcodeOrGs1(val);
    setPreviewParsed(parsed.barcode ? parsed : null);
  }

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualInput.trim()) return;
    emitDetection(manualInput);
  }

  return (
    <DialogModal open={open} onClose={handleClose} title={title} maxWidth="max-w-md">
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-xl border border-[#1a4885] bg-[#031024]">
          <video
            ref={videoRef}
            playsInline
            muted
            className="h-48 w-full object-cover"
          />
          {cameraStatus !== "active" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#04142b]/90 px-4 text-center">
              {cameraStatus === "starting" ? (
                <Camera className="h-7 w-7 animate-pulse text-brand-400" />
              ) : (
                <CameraOff className="h-7 w-7 text-sky-400/70" />
              )}
              <p className="text-xs leading-relaxed text-sky-200/80">
                {cameraMessage || "Initializing camera optics..."}
              </p>
            </div>
          )}
          {cameraStatus === "active" && (
            <div className="pointer-events-none absolute inset-x-6 top-1/2 h-0.5 -translate-y-1/2 bg-brand-400/80 shadow-[0_0_12px_rgba(40,168,234,0.9)]" />
          )}
        </div>

        {cameraStatus === "active" && cameraMessage && (
          <p className="text-[11px] text-amber-200/85">{cameraMessage}</p>
        )}

        <form onSubmit={handleManualSubmit} className="space-y-3">
          <Input
            label="USB Scanner / Manual Barcode or GS1 String"
            value={manualInput}
            onChange={(e) => handleManualChange(e.target.value)}
            placeholder="e.g. 890100100001 or (01)08901001000012(17)281231(10)LOT..."
            autoFocus
          />

          {previewParsed && (
            <div className="rounded-lg border border-brand-400/35 bg-brand-600/15 p-2.5 text-xs text-sky-100">
              <div className="flex items-center gap-1.5 font-semibold text-brand-200">
                <QrCode className="h-3.5 w-3.5" />
                <span>
                  {previewParsed.isGs1 ? "GS1 DataMatrix Decoded" : "Linear Barcode Parsed"}
                </span>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-2 font-mono text-[11px]">
                <div>
                  <span className="block text-sky-300/70">GTIN/SKU</span>
                  <span className="text-white">{previewParsed.barcode}</span>
                </div>
                <div>
                  <span className="block text-sky-300/70">Batch/Lot</span>
                  <span className="text-white">{previewParsed.batchNo || "—"}</span>
                </div>
                <div>
                  <span className="block text-sky-300/70">Expiry</span>
                  <span className="text-white">{previewParsed.expiryDateIso || "—"}</span>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              className="px-2.5 py-1.5 text-xs"
              onClick={() => handleManualChange(SAMPLE_GS1_CODE)}
            >
              <Sparkles className="h-3.5 w-3.5 text-brand-300" />
              Fill Sample GS1
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={handleClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!manualInput.trim()}>
                <CheckCircle2 className="h-4 w-4" />
                Apply Scan
              </Button>
            </div>
          </div>
        </form>

        <div className="flex items-center gap-2 border-t border-[#14396b] pt-2.5 text-[11px] text-sky-300/70">
          <Barcode className="h-3.5 w-3.5 shrink-0 text-brand-400" />
          <span>
            Supports EAN-13, UPC-A, Code-128 &amp; GS1 AI tags (01 GTIN · 17 Expiry · 10 Batch).
          </span>
        </div>
      </div>
    </DialogModal>
  );
}
