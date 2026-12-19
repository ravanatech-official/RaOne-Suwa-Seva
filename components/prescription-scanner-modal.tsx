"use client";

import { useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  FileImage,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { sanitizeCatalogForAi } from "@/lib/ai-sanitizer";
import {
  isGeminiConfigured,
  scanPrescriptionWithGemini,
} from "@/lib/gemini-client";
import { scoreHandwritingConfidence } from "@/lib/jarvis-nlp-ext";
import type { DrugWithLiveStock } from "@/lib/pharmacy-types";
import { usePharmacy, type JarvisCartQueueItem } from "./firebase-provider";
import { Button, DialogModal, StatusText } from "./ui";

export interface ExtractedPrescriptionLine {
  id: string;
  include: boolean;
  rawText: string;
  matchedDrugId: string;
  matchedDrugName: string;
  quantity: number;
  dosageDirections: string;
  confidence: "HIGH" | "REVIEW";
}

export function PrescriptionScannerModal({
  open,
  onClose,
  onApplyItems,
}: {
  open: boolean;
  onClose: () => void;
  onApplyItems: (items: JarvisCartQueueItem[]) => void;
}) {
  const { isDemo, drugsWithStock } = usePharmacy();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pharmacistNote, setPharmacistNote] = useState<string | null>(null);
  const [lines, setLines] = useState<ExtractedPrescriptionLine[]>([]);
  const [previewName, setPreviewName] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  function buildDemoSampleLines(): ExtractedPrescriptionLine[] {
    const pick = (needle: string): DrugWithLiveStock | undefined =>
      drugsWithStock.find(
        (d) =>
          d.available > 0 &&
          (d.name.toLowerCase().includes(needle) ||
            (d.genericName ?? "").toLowerCase().includes(needle)),
      );
    const amox = pick("amoxicillin");
    const para = pick("paracetamol");
    const omep = pick("omeprazole");

    const sample: ExtractedPrescriptionLine[] = [];
    if (amox) {
      sample.push({
        id: "rx_demo_1",
        include: true,
        rawText: "Cap. Amoxicillin 500mg TDS x 5 days",
        matchedDrugId: amox.id,
        matchedDrugName: amox.name,
        quantity: Math.min(15, amox.available),
        dosageDirections: "1 capsule 3 times daily after meals for 5 days",
        confidence: "HIGH",
      });
    }
    if (para) {
      sample.push({
        id: "rx_demo_2",
        include: true,
        rawText: "Tab. Paracetamol 500mg PRN fever",
        matchedDrugId: para.id,
        matchedDrugName: para.name,
        quantity: Math.min(12, para.available),
        dosageDirections: "1-2 tablets every 6 hours when required",
        confidence: "HIGH",
      });
    }
    if (omep) {
      sample.push({
        id: "rx_demo_3",
        include: true,
        rawText: "Cap. Omeprazole 20mg OM (handwriting check)",
        matchedDrugId: omep.id,
        matchedDrugName: omep.name,
        quantity: Math.min(10, omep.available),
        dosageDirections: "1 capsule every morning before breakfast",
        confidence: "REVIEW",
      });
    }
    return sample;
  }

  async function processImageFile(file: File) {
    setError(null);
    setPharmacistNote(null);
    setPreviewName(file.name);

    if (isDemo) {
      setLoading(true);
      setTimeout(() => {
        setLines(buildDemoSampleLines());
        setPharmacistNote(
          "Demo Prescription Reader parsed sample lines locally. Review highlighted items and quantities before adding to POS.",
        );
        setLoading(false);
      }, 250);
      return;
    }

    // No local OCR equivalent exists: without the owner's BYOK key the
    // honest default is manual entry / POS barcode scanning, not a fake scan.
    if (!isGeminiConfigured()) {
      setError(
        "Cloud prescription OCR is not configured. Add the pharmacy owner's Gemini API key in Settings to enable it, or use \u201cAdd manual line\u201d below / scan barcodes at POS. The uploaded image was not sent anywhere.",
      );
      return;
    }

    setLoading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read selected file."));
        reader.readAsDataURL(file);
      });

      const result = await scanPrescriptionWithGemini({
        imageBase64: dataUrl,
        mimeType: file.type || "image/jpeg",
        catalog: sanitizeCatalogForAi(drugsWithStock),
      });
      if (!result.ok) {
        throw new Error(
          result.unavailable
            ? "Cloud prescription OCR is not configured. Use manual entry or POS barcode scanning."
            : result.reason,
        );
      }

      setLines(
        result.data.items.map((item, idx) => ({
          id: `rx_${idx}_${Date.now().toString(36)}`,
          include: Boolean(item.matchedDrugId),
          rawText: item.rawText,
          matchedDrugId: item.matchedDrugId,
          matchedDrugName: item.matchedDrugName,
          quantity: item.quantity,
          dosageDirections: item.dosageDirections,
          confidence: item.confidence,
        })),
      );
      setPharmacistNote(result.data.pharmacistNote);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to scan prescription.");
    } finally {
      setLoading(false);
    }
  }

  function addManualLine() {
    setError(null);
    setLines((prev) => [
      ...prev,
      {
        id: `rx_manual_${Date.now().toString(36)}_${prev.length}`,
        include: false,
        rawText: "Manual entry \u2014 select the medicine from the catalog",
        matchedDrugId: "",
        matchedDrugName: "",
        quantity: 1,
        dosageDirections: "",
        confidence: "REVIEW",
      },
    ]);
  }

  function updateLineSku(id: string, drugId: string) {
    const drug = drugsWithStock.find((d) => d.id === drugId);
    setLines((prev) =>
      prev.map((l) =>
        l.id === id
          ? {
              ...l,
              matchedDrugId: drugId,
              matchedDrugName: drug?.name ?? l.matchedDrugName,
              include: Boolean(drugId),
            }
          : l,
      ),
    );
  }

  function applyVerified() {
    setError(null);
    const ready: JarvisCartQueueItem[] = [];
    for (const line of lines) {
      if (!line.include) continue;
      const drug = drugsWithStock.find((d) => d.id === line.matchedDrugId);
      if (!drug) continue;
      if (drug.available <= 0) {
        setError(`${drug.name} currently has 0 sellable units in FEFO stock.`);
        return;
      }
      ready.push({
        drugId: drug.id,
        drugName: drug.name,
        qty: Math.min(Math.max(1, Math.round(line.quantity)), drug.available),
        unit: drug.unit,
      });
    }
    if (ready.length === 0) {
      setError("Select at least one matched medicine line to add to the POS Cart.");
      return;
    }
    onApplyItems(ready);
    onClose();
  }

  return (
    <DialogModal
      open={open}
      onClose={onClose}
      title="Prescription AI Reader (Human-Verified)"
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-lg border border-brand-400/35 bg-brand-600/15 p-3 text-xs text-sky-100">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
          <p>
            Manual entry and POS barcode scanning always work. Optional cloud OCR (owner&apos;s own
            Gemini API key, configured in Settings) extracts only medicine names, strengths, and
            dosage instructions; the image goes directly from this browser to Google under the
            owner&apos;s key and terms, and the pharmacist verifies every item before POS checkout.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void processImageFile(f);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
          >
            <Upload className="h-4 w-4 text-brand-300" />
            Upload Rx Image
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              if (fileInputRef.current) {
                fileInputRef.current.setAttribute("capture", "environment");
                fileInputRef.current.click();
              }
            }}
            disabled={loading}
          >
            <Camera className="h-4 w-4 text-brand-300" />
            Camera Photo
          </Button>
          {isDemo && (
            <Button
              type="button"
              onClick={() => {
                setPreviewName("sample-prescription.jpg");
                setLines(buildDemoSampleLines());
                setPharmacistNote(
                  "Loaded Demo Sample Rx. Verify highlighted item confidence and quantities below.",
                );
              }}
              disabled={loading}
            >
              <Sparkles className="h-4 w-4" />
              Load Sample Rx (Demo)
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={addManualLine}
            disabled={loading}
          >
            Add manual line
          </Button>
          {!isDemo && !isGeminiConfigured() && (
            <span className="text-[11px] text-amber-200/90">
              Cloud OCR off (no owner Gemini key) — manual entry / barcode is the default.
            </span>
          )}
          {previewName && (
            <span className="flex items-center gap-1.5 text-xs text-sky-300/80">
              <FileImage className="h-3.5 w-3.5" />
              {previewName}
            </span>
          )}
        </div>

        {loading && (
          <div className="flex items-center gap-2 rounded-lg border border-[#14396b] bg-[#04142b] p-4 text-xs text-sky-200">
            <Loader2 className="h-4 w-4 animate-spin text-brand-400" />
            Reading prescription medicines and matching FEFO catalog SKUs...
          </div>
        )}

        {pharmacistNote && (
          <p className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
            {pharmacistNote}
          </p>
        )}

        {lines.length > 0 && (
          <div className="max-h-72 overflow-y-auto rounded-lg border border-[#14396b] bg-[#04142b]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#14396b] text-sky-300/75">
                  <th className="p-2.5">Use</th>
                  <th className="p-2.5">Extracted Line</th>
                  <th className="p-2.5">Matched Catalog SKU</th>
                  <th className="p-2.5">Qty</th>
                  <th className="p-2.5">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#11305c]">
                {lines.map((line) => {
                  const matchedDrug = drugsWithStock.find((d) => d.id === line.matchedDrugId);
                  const ocrScore = scoreHandwritingConfidence({
                    matchedDrugId: line.matchedDrugId,
                    drugName: line.matchedDrugName || line.rawText,
                    dosageNote: line.dosageDirections || line.rawText,
                    qty: line.quantity,
                  });
                  return (
                    <tr key={line.id}>
                      <td className="p-2.5 align-top">
                        <input
                          type="checkbox"
                          checked={line.include}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) =>
                                l.id === line.id ? { ...l, include: e.target.checked } : l,
                              ),
                            )
                          }
                        />
                      </td>
                      <td className="p-2.5 align-top">
                        <p className="font-medium text-sky-50">{line.rawText}</p>
                        {line.dosageDirections && (
                          <p className="mt-0.5 text-[11px] text-sky-300/70">
                            {line.dosageDirections}
                          </p>
                        )}
                      </td>
                      <td className="p-2.5 align-top">
                        <select
                          aria-label={`Select SKU for ${line.rawText}`}
                          value={line.matchedDrugId}
                          onChange={(e) => updateLineSku(line.id, e.target.value)}
                          className="w-full max-w-[200px] rounded border border-[#1a4885] bg-[#051836] px-2 py-1 text-xs text-sky-100 outline-none focus:border-brand-400"
                        >
                          <option value="">-- Unmatched --</option>
                          {drugsWithStock
                            .filter((d) => d.available > 0)
                            .map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name} ({d.available} {d.unit})
                              </option>
                            ))}
                        </select>
                        {matchedDrug && (
                          <p className="mt-1 font-mono text-[10px] text-sky-300/65 tabular-nums">
                            In stock: {matchedDrug.available} {matchedDrug.unit}
                          </p>
                        )}
                      </td>
                      <td className="p-2.5 align-top">
                        <input
                          type="number"
                          min={1}
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) =>
                                l.id === line.id
                                  ? { ...l, quantity: Math.max(1, Number(e.target.value) || 1) }
                                  : l,
                              ),
                            )
                          }
                          className="w-16 rounded border border-[#1a4885] bg-[#051836] px-2 py-1 font-mono text-xs text-sky-50 tabular-nums outline-none focus:border-brand-400"
                        />
                      </td>
                      <td className="p-2.5 align-top">
                        <StatusText
                          tone={
                            ocrScore.tier === "HIGH" && line.confidence === "HIGH"
                              ? "success"
                              : ocrScore.tier === "LOW"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {ocrScore.confidencePct}% · {ocrScore.tier}
                        </StatusText>
                        <p className="mt-0.5 text-[10px] text-sky-300/65">{ocrScore.note}</p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {error && (
          <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-[#14396b] pt-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={loading || lines.length === 0}
            onClick={applyVerified}
          >
            <CheckCircle2 className="h-4 w-4" />
            Add Verified Items to POS Cart
          </Button>
        </div>
      </div>
    </DialogModal>
  );
}
