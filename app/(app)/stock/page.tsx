"use client";

import { useMemo, useState } from "react";
import {
  FileSpreadsheet,
  Plus,
  QrCode,
  ShieldBan,
  ShieldCheck,
  ThermometerSnowflake,
  Trash2,
  Upload,
} from "lucide-react";
import { BarcodeScannerModal } from "@/components/barcode-scanner-modal";
import { CsvImportModal, type CsvValidationError } from "@/components/csv-import-modal";
import { usePharmacy } from "@/components/firebase-provider";
import type { ParsedBarcode } from "@/lib/clinical-safety";
import { buildCsv, downloadCsv } from "@/lib/csv";
import {
  checkShortExpiryGrnGuard,
  predictColdChainDriftRisk,
} from "@/lib/jarvis-ops-finance-skills";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import { DrugRecord, FIELD_LIMITS, StockBatchRecord, SupplierRecord } from "@/lib/pharmacy-types";
import {
  Button,
  Card,
  ConfirmDialog,
  DialogModal,
  EmptyState,
  Input,
  PageHeader,
  Select,
  StatusText,
  Table,
  Td,
  Th,
} from "@/components/ui";

function getBatchStatus(b: StockBatchRecord, nowMs: number, soonMs: number) {
  if (b.quarantined) return "QUARANTINED" as const;
  if (b.remaining <= 0) return "DEPLETED" as const;
  if (b.expiryDate.getTime() <= nowMs) return "EXPIRED" as const;
  if (b.expiryDate.getTime() <= soonMs) return "SOON" as const;
  return "GOOD" as const;
}

export default function StockPage() {
  const {
    isAuthorized,
    isManager,
    stocks,
    drugs,
    suppliers,
    coldChainLogs,
    branches,
    activeBranchId,
    settings,
    receiveStockBatch,
    toggleStockQuarantine,
    removeStockBatch,
    importStocksBulk,
    recordCsvExport,
  } = usePharmacy();

  const [nowMs] = useState(() => Date.now());
  const [filter, setFilter] = useState<
    "ALL" | "GOOD" | "SOON" | "EXPIRED" | "QUARANTINED" | "DEPLETED"
  >("ALL");
  const [modalOpen, setModalOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StockBatchRecord | null>(null);

  // Batch Receive Form
  const [drugId, setDrugId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [branchId, setBranchId] = useState("branch_main");
  const [batchNo, setBatchNo] = useState("");
  const [quantity, setQuantity] = useState("");
  const [buyingPrice, setBuyingPrice] = useState("");
  const [sellingPrice, setSellingPrice] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [syncDrugPrice, setSyncDrugPrice] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const soonMs = nowMs + settings.expiryAlertDays * 86_400_000;

  const branchNameById = useMemo(
    () => new Map(branches.map((b) => [b.id, `${b.code} · ${b.name}`])),
    [branches],
  );

  const filtered = useMemo(() => {
    const branchScoped =
      activeBranchId === "ALL"
        ? stocks
        : stocks.filter((b) => (b.branchId || "branch_main") === activeBranchId);
    if (filter === "ALL") return branchScoped;
    return branchScoped.filter((b) => getBatchStatus(b, nowMs, soonMs) === filter);
  }, [stocks, activeBranchId, filter, nowMs, soonMs]);

  const coldDrift = useMemo(() => predictColdChainDriftRisk(coldChainLogs), [coldChainLogs]);
  const shortExpiryCheck = useMemo(
    () => (expiryDate ? checkShortExpiryGrnGuard(expiryDate, 6) : null),
    [expiryDate],
  );

  function openModal() {
    setDrugId(drugs[0]?.id ?? "");
    setSupplierId(suppliers[0]?.id ?? "");
    setBranchId(
      activeBranchId !== "ALL"
        ? activeBranchId
        : (branches[0]?.id ?? "branch_main"),
    );
    setBatchNo("");
    setQuantity("");
    setBuyingPrice("");
    setSellingPrice("");
    setExpiryDate("");
    setSyncDrugPrice(true);
    setError(null);
    setModalOpen(true);
  }

  function handleGs1Scan(parsed: ParsedBarcode) {
    const matched = drugs.find(
      (d) =>
        d.barcode &&
        (d.barcode.toLowerCase() === parsed.barcode.toLowerCase() ||
          parsed.barcode.replace(/^0+/, "") === d.barcode.replace(/^0+/, "")),
    );
    if (matched) {
      setDrugId(matched.id);
      if (!sellingPrice) {
        setSellingPrice(String(fromCents(matched.price)));
      }
    }
    if (parsed.batchNo) {
      setBatchNo(parsed.batchNo);
    }
    if (parsed.expiryDateIso) {
      setExpiryDate(parsed.expiryDateIso);
    }
  }

  async function handleReceive(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);

    const drug = drugs.find((d) => d.id === drugId);
    const supplier = suppliers.find((s) => s.id === supplierId);
    if (!drug || !supplier) {
      setError("Select both a valid medicine and supplier.");
      return;
    }

    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      setError("Quantity must be a positive whole number.");
      return;
    }

    let buyCents: number;
    let sellCents: number;
    try {
      buyCents = toCents(buyingPrice);
      sellCents = toCents(sellingPrice);
    } catch {
      setError("Buying and selling prices must be valid amounts.");
      return;
    }
    if (sellCents <= 0 || sellCents < buyCents) {
      setError("Selling price must be > 0 and not below buying price.");
      return;
    }

    const exp = new Date(expiryDate);
    if (Number.isNaN(exp.getTime()) || exp.getTime() <= Date.now()) {
      setError("Expiry date must be in the future.");
      return;
    }

    setPending(true);
    try {
      await receiveStockBatch({
        drug,
        supplier,
        batchNo,
        branchId,
        quantity: qty,
        buyingPriceCents: buyCents,
        sellingPriceCents: sellCents,
        expiryDate: exp,
        syncDrugPrice,
      });
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not receive batch.");
    } finally {
      setPending(false);
    }
  }


  async function handleQuarantine(b: StockBatchRecord) {
    if (!isAuthorized) return;
    await toggleStockQuarantine(b);
  }

  async function handleDelete() {
    if (!isAuthorized || !deleteTarget) return;
    setPending(true);
    try {
      await removeStockBatch(deleteTarget);
      setDeleteTarget(null);
    } finally {
      setPending(false);
    }
  }

  async function handleExportCsv() {
    const headers = [
      "drugName",
      "supplierName",
      "batchNo",
      "quantity",
      "remaining",
      `buyingPrice_${settings.currency}`,
      `sellingPrice_${settings.currency}`,
      "expiryDate",
      "quarantined",
      "status",
    ];
    const rows = filtered.map((b) => [
      b.drugName,
      b.supplierName,
      b.batchNo || "",
      b.quantity,
      b.remaining,
      fromCents(b.buyingPrice).toFixed(2),
      fromCents(b.sellingPrice).toFixed(2),
      b.expiryDate.toISOString().slice(0, 10),
      b.quarantined ? "YES" : "NO",
      getBatchStatus(b, nowMs, soonMs),
    ]);
    const csv = buildCsv(headers, rows);
    downloadCsv(
      `raone-suwa-seva-stock-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
    );
    await recordCsvExport("Stock Batches", filtered.length);
  }

  return (
    <>
      <PageHeader
        title="Stock & FEFO Batches"
        subtitle="Batch inventory, supplier lots, expiry monitoring & quarantine control"
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={filtered.length === 0}
              onClick={() => void handleExportCsv()}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export CSV
            </Button>
            {isManager && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={drugs.length === 0 || suppliers.length === 0}
                  onClick={() => setCsvImportOpen(true)}
                >
                  <Upload className="h-4 w-4" />
                  Import CSV
                </Button>
                <Button
                  onClick={openModal}
                  disabled={drugs.length === 0 || suppliers.length === 0}
                >
                  <Plus className="h-4 w-4" />
                  Receive Stock Batch
                </Button>
              </>
            )}
          </div>
        }
      />

      {coldDrift.drifting && (
        <Card className="mb-4 flex items-center gap-2.5 border-rose-400/45 bg-rose-500/15 px-4 py-3 text-xs text-rose-100">
          <ThermometerSnowflake className="h-4 w-4 shrink-0 text-rose-300" />
          <span>{coldDrift.message}</span>
        </Card>
      )}

      <Card className="mb-4 p-3">
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["ALL", "All Batches"],
                  ["GOOD", "Good"],
                  ["SOON", `Expiring <= ${settings.expiryAlertDays}d`],
                  ["EXPIRED", "Expired"],
                  ["QUARANTINED", "Quarantined"],
                  ["DEPLETED", "Depleted"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    filter === key
                      ? "bg-brand-600 text-white shadow-xs"
                      : "text-sky-200/75 hover:bg-[#0b254b] hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </Card>

          <Card>
            {filtered.length === 0 ? (
              <EmptyState message="No stock batches match the selected filter." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Medicine</Th>
                    <Th>Batch No.</Th>
                    <Th>Branch</Th>
                    <Th>Supplier</Th>
                    <Th>Remaining / Qty</Th>
                    <Th>Buy / Sell</Th>
                    <Th>Expiry</Th>
                    <Th>Status</Th>
                    {isManager && <Th className="text-right">Actions</Th>}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((b) => {
                    const st = getBatchStatus(b, nowMs, soonMs);
                    return (
                      <tr key={b.id} className="hover:bg-[#0b254b]/60">
                        <Td className="font-medium text-sky-50">
                          {b.drugName}
                          {b.isConsignment && (
                            <span className="ml-2 rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                              CONSIGNMENT
                            </span>
                          )}
                        </Td>
                        <Td className="font-mono text-xs text-sky-300/70">
                          {b.batchNo || "—"}
                        </Td>
                        <Td className="text-xs text-sky-300/75">
                          {branchNameById.get(b.branchId || "branch_main") ||
                            b.branchId ||
                            "MAIN-01"}
                        </Td>
                        <Td className="text-xs text-sky-200/80">{b.supplierName}</Td>
                        <Td className="font-mono text-xs tabular-nums">
                          {b.remaining} / {b.quantity}
                        </Td>
                        <Td className="font-mono text-xs tabular-nums">
                          {formatMoney(b.buyingPrice, settings.currency)} /{" "}
                          {formatMoney(b.mrpCents || b.sellingPrice, settings.currency)}
                        </Td>
                        <Td className="text-xs text-sky-200/80 tabular-nums">
                          {b.expiryDate.toLocaleDateString()}
                        </Td>
                        <Td>
                          {st === "QUARANTINED" ? (
                            <StatusText tone="danger">Quarantined</StatusText>
                          ) : st === "DEPLETED" ? (
                            <StatusText tone="neutral">Depleted</StatusText>
                          ) : st === "EXPIRED" ? (
                            <StatusText tone="danger">Expired</StatusText>
                          ) : st === "SOON" ? (
                            <StatusText tone="warning">Expiring soon</StatusText>
                          ) : (
                            <StatusText tone="success">Good</StatusText>
                          )}
                        </Td>
                        {isManager && (
                          <Td className="text-right">
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => void handleQuarantine(b)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/15"
                              >
                                {b.quarantined ? (
                                  <>
                                    <ShieldCheck className="h-3.5 w-3.5" />
                                    Release
                                  </>
                                ) : (
                                  <>
                                    <ShieldBan className="h-3.5 w-3.5" />
                                    Quarantine
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(b)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/15"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            </div>
                          </Td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
      </Card>

      {/* Receive Stock Batch Modal (with Sub-unit Box/Strip Converter) */}
      <DialogModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Receive Stock Batch"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleReceive} className="space-y-3.5">
          <div className="flex items-center justify-between rounded-lg border border-[#14396b] bg-[#04142b] px-3 py-2 text-xs text-sky-200/80">
            <span>Auto-fill GTIN, Lot &amp; Expiry from carton GS1 DataMatrix</span>
            <Button
              type="button"
              variant="secondary"
              className="px-2.5 py-1 text-xs"
              onClick={() => setScannerOpen(true)}
            >
              <QrCode className="h-3.5 w-3.5 text-brand-300" />
              Scan GS1 / Barcode
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Medicine"
              value={drugId}
              onChange={(e) => setDrugId(e.target.value)}
            >
              {drugs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <Select
              label="Supplier"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          {branches.length > 0 && (
            <Select
              label="Receiving Branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} · {b.name}
                </option>
              ))}
            </Select>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Batch number"
              value={batchNo}
              onChange={(e) => setBatchNo(e.target.value)}
              maxLength={FIELD_LIMITS.batchNoMax}
              placeholder="e.g. LOT-2026-01"
            />
            <Input
              label="Quantity received"
              type="number"
              min="1"
              step="1"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label={`Buying price (${settings.currency})`}
              type="number"
              min="0"
              step="0.01"
              value={buyingPrice}
              onChange={(e) => setBuyingPrice(e.target.value)}
              required
            />
            <Input
              label={`Selling price (${settings.currency})`}
              type="number"
              min="0.01"
              step="0.01"
              value={sellingPrice}
              onChange={(e) => setSellingPrice(e.target.value)}
              required
            />
          </div>
          <Input
            label="Expiry date"
            type="date"
            value={expiryDate}
            onChange={(e) => setExpiryDate(e.target.value)}
            required
          />
          {shortExpiryCheck?.flagged && shortExpiryCheck.warning && (
            <p className="rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
              {shortExpiryCheck.warning}
            </p>
          )}
          <label className="flex items-center gap-2 text-xs text-sky-200/80">
            <input
              type="checkbox"
              checked={syncDrugPrice}
              onChange={(e) => setSyncDrugPrice(e.target.checked)}
              className="rounded border-[#1a4885]"
            />
            Update catalog selling price to match this batch
          </label>
          {error && (
            <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : "Receive Batch"}
            </Button>
          </div>
        </form>
      </DialogModal>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleGs1Scan}
        title="Scan Stock Carton (GS1 / Barcode)"
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Stock Batch"
        description={`Permanently delete batch ${deleteTarget?.batchNo || deleteTarget?.id} of ${deleteTarget?.drugName}?`}
        confirmLabel="Delete Batch"
        pending={pending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />

      <CsvImportModal<{
        drug: DrugRecord;
        supplier: SupplierRecord;
        batchNo?: string;
        quantity: number;
        buyingPriceCents: number;
        sellingPriceCents: number;
        expiryDate: Date;
      }>
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        title="Bulk Receive Stock Batches (CSV)"
        description="Feed multiple supplier shipments into FEFO inventory at once. Medicine names (or barcodes) and supplier names must match existing records."
        templateFilename="raone-stock-batches-template.csv"
        templateHeaders={[
          "drugName",
          "supplierName",
          "batchNo",
          "quantity",
          "buyingPrice",
          "sellingPrice",
          "expiryDate",
        ]}
        templateSampleRows={[
          [
            drugs[0]?.name || "Paracetamol 500mg",
            suppliers[0]?.name || "Ceylon Med Distributors",
            "LOT-2027-01",
            "200",
            "0.90",
            "1.50",
            "2028-06-30",
          ],
        ]}
        parseAndValidate={(records) => {
          const valid: {
            drug: DrugRecord;
            supplier: SupplierRecord;
            batchNo?: string;
            quantity: number;
            buyingPriceCents: number;
            sellingPriceCents: number;
            expiryDate: Date;
          }[] = [];
          const errors: CsvValidationError[] = [];

          const drugByName = new Map(
            drugs.map((d) => [d.name.trim().toLowerCase(), d]),
          );
          const drugByBarcode = new Map(
            drugs
              .filter((d) => d.barcode)
              .map((d) => [d.barcode!.trim().toLowerCase(), d]),
          );
          const supplierByName = new Map(
            suppliers.map((s) => [s.name.trim().toLowerCase(), s]),
          );

          for (const rec of records) {
            const d = rec.data;
            const drugKey = (d.drugname || d.medicine || d.name || "").trim().toLowerCase();
            const barcodeKey = (d.barcode || d.sku || "").trim().toLowerCase();
            const supplierKey = (d.suppliername || d.supplier || "").trim().toLowerCase();
            const batch = (d.batchno || d.lot || "").trim();

            const drug =
              drugByName.get(drugKey) ||
              (barcodeKey ? drugByBarcode.get(barcodeKey) : undefined);
            if (!drug) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Medicine "${d.drugname || d.medicine || d.barcode || ""}" not found in Drugs Catalog.`,
              });
              continue;
            }

            const supplier = supplierByName.get(supplierKey);
            if (!supplier) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Supplier "${d.suppliername || d.supplier || ""}" not found in Suppliers.`,
              });
              continue;
            }

            const qty = Number(d.quantity || d.qty || "");
            if (!Number.isInteger(qty) || qty <= 0) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Quantity must be a positive whole number (got "${d.quantity || ""}").`,
              });
              continue;
            }

            let buyCents: number;
            let sellCents: number;
            try {
              buyCents = toCents(
                d.buyingprice || d[`buyingprice${settings.currency.toLowerCase()}`] || "0",
              );
              sellCents = toCents(
                d.sellingprice || d[`sellingprice${settings.currency.toLowerCase()}`] || "0",
              );
            } catch {
              errors.push({
                rowNumber: rec.rowNumber,
                message: "Invalid buying or selling price format.",
              });
              continue;
            }

            if (sellCents <= 0 || sellCents < buyCents) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: "Selling price must be > 0 and >= buying price.",
              });
              continue;
            }

            const exp = new Date((d.expirydate || d.expiry || "").trim());
            if (Number.isNaN(exp.getTime()) || exp.getTime() <= Date.now()) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Expiry date "${d.expirydate || ""}" must be a valid future date (YYYY-MM-DD).`,
              });
              continue;
            }

            valid.push({
              drug,
              supplier,
              batchNo: batch.slice(0, FIELD_LIMITS.batchNoMax) || undefined,
              quantity: qty,
              buyingPriceCents: buyCents,
              sellingPriceCents: sellCents,
              expiryDate: exp,
            });
          }

          return {
            valid,
            errors,
            previewHeaders: ["Medicine", "Supplier", "Batch", "Qty", "Sell", "Expiry"],
            getPreviewCells: (item) => [
              item.drug.name,
              item.supplier.name,
              item.batchNo || "—",
              String(item.quantity),
              formatMoney(item.sellingPriceCents, settings.currency),
              item.expiryDate.toISOString().slice(0, 10),
            ],
          };
        }}
        onImport={importStocksBulk}
      />
    </>
  );
}
