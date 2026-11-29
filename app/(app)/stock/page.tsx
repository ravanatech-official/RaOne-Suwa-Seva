"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  FileSpreadsheet,
  FileText,
  PackageCheck,
  Plus,
  QrCode,
  Search,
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
import { parseSupplierInvoiceTextForGrn, type ParsedGrnLine } from "@/lib/jarvis-nlp-ext";
import {
  checkShortExpiryGrnGuard,
  computeBonusEffectiveCost,
  computeDailySmartCycleCountList,
  detectMarketShortageSignals,
  predictColdChainDriftRisk,
} from "@/lib/jarvis-ops-finance-skills";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import { DrugRecord, FIELD_LIMITS, StockBatchRecord, SupplierRecord } from "@/lib/pharmacy-types";
import { parseFridgeDataLoggerCsv, traceRecalledBatchPatients } from "@/lib/security-forensics";
import {
  analyzeDeadStockRecovery,
  computeAbcVedMatrix,
  computeConsignmentValuationSummary,
  convertSubUnits,
  evaluateColdChainExcursion,
  getSupplierExpiryReturnWindowAlerts,
} from "@/lib/supply-chain-intelligence";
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
    drugsWithStock,
    suppliers,
    sales,
    purchaseOrders,
    controlledRegister,
    coldChainLogs,
    branches,
    activeBranchId,
    settings,
    receiveStockBatch,
    toggleStockQuarantine,
    removeStockBatch,
    importStocksBulk,
    logColdChainReading,
    recordCsvExport,
  } = usePharmacy();

  const [nowMs] = useState(() => Date.now());
  const [filter, setFilter] = useState<
    "ALL" | "GOOD" | "SOON" | "EXPIRED" | "QUARANTINED" | "DEPLETED"
  >("ALL");
  const [panelTab, setPanelTab] = useState<
    "batches" | "coldchain" | "intelligence" | "recall"
  >("batches");
  const [modalOpen, setModalOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [grnOpen, setGrnOpen] = useState(false);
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

  // Sub-Unit Box/Strip Converter state (Logic 15)
  const [packSizeInput, setPackSizeInput] = useState("10");
  const [boxesInput, setBoxesInput] = useState("1");
  const [looseInput, setLooseInput] = useState("0");
  const [boxPriceInput, setBoxPriceInput] = useState("");

  // Cold-Chain Logger state (Logics 11 & 79)
  const [coldUnitName, setColdUnitName] = useState("Vaccine Fridge #1");
  const [coldTempInput, setColdTempInput] = useState("4.5");
  const [coldNotes, setColdNotes] = useState("");
  const [coldNotice, setColdNotice] = useState<string | null>(null);
  const [coldCsvInput, setColdCsvInput] = useState("");

  // Bonus / Free-Goods Cost Calculator (Skill 049)
  const [bonusPaidQty, setBonusPaidQty] = useState("10");
  const [bonusFreeQty, setBonusFreeQty] = useState("2");
  const [bonusInvoiceCost, setBonusInvoiceCost] = useState("1.20");
  const [bonusSellPrice, setBonusSellPrice] = useState("1.80");

  // Batch Recall Patient Trace state (Logic 74)
  const [recallQuery, setRecallQuery] = useState("");

  // Invoice Text Auto-GRN Prefill state (Logic 53)
  const [grnText, setGrnText] = useState("");
  const [grnSupplierId, setGrnSupplierId] = useState("");
  const [grnNotice, setGrnNotice] = useState<string | null>(null);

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

  const abcVed = useMemo(
    () => computeAbcVedMatrix(drugsWithStock, sales),
    [drugsWithStock, sales],
  );

  const deadStock = useMemo(
    () => analyzeDeadStockRecovery(drugsWithStock, stocks, sales, 60),
    [drugsWithStock, stocks, sales],
  );

  const expiryReturnAlerts = useMemo(
    () => getSupplierExpiryReturnWindowAlerts(stocks, 45, 90),
    [stocks],
  );

  const consignmentSummary = useMemo(
    () => computeConsignmentValuationSummary(stocks),
    [stocks],
  );

  const parsedTempC = Number(coldTempInput);
  const coldEval = useMemo(
    () =>
      evaluateColdChainExcursion(
        Number.isFinite(parsedTempC) ? parsedTempC : 4.5,
        stocks,
        drugs,
      ),
    [parsedTempC, stocks, drugs],
  );

  const recallResult = useMemo(
    () => traceRecalledBatchPatients(recallQuery, stocks, sales, controlledRegister),
    [recallQuery, stocks, sales, controlledRegister],
  );

  const parsedGrnLines = useMemo<ParsedGrnLine[]>(
    () => parseSupplierInvoiceTextForGrn(grnText, drugsWithStock),
    [grnText, drugsWithStock],
  );

  const subUnitPreview = useMemo(
    () =>
      convertSubUnits({
        packSize: Number(packSizeInput) || 1,
        boxes: Number(boxesInput) || 0,
        looseSubUnits: Number(looseInput) || 0,
        pricePerBoxCents:
          boxPriceInput && Number.isFinite(Number(boxPriceInput))
            ? Math.round(Number(boxPriceInput) * 100)
            : undefined,
      }),
    [packSizeInput, boxesInput, looseInput, boxPriceInput],
  );

  const coldDrift = useMemo(() => predictColdChainDriftRisk(coldChainLogs), [coldChainLogs]);
  const cycleCountList = useMemo(
    () => computeDailySmartCycleCountList(drugsWithStock, sales, 5),
    [drugsWithStock, sales],
  );
  const shortageSignals = useMemo(
    () => detectMarketShortageSignals(drugsWithStock, purchaseOrders),
    [drugsWithStock, purchaseOrders],
  );
  const shortExpiryCheck = useMemo(
    () => (expiryDate ? checkShortExpiryGrnGuard(expiryDate, 6) : null),
    [expiryDate],
  );
  const bonusAnalysis = useMemo(
    () =>
      computeBonusEffectiveCost({
        paidQty: Number(bonusPaidQty) || 1,
        freeBonusQty: Number(bonusFreeQty) || 0,
        invoiceUnitCostCents: Math.round((Number(bonusInvoiceCost) || 0) * 100),
        sellingPriceCents: Math.round((Number(bonusSellPrice) || 0) * 100),
      }),
    [bonusPaidQty, bonusFreeQty, bonusInvoiceCost, bonusSellPrice],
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

  async function handleLogColdChain(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized || !Number.isFinite(parsedTempC)) return;
    setPending(true);
    setColdNotice(null);
    try {
      await logColdChainReading({
        unitName: coldUnitName.trim() || "Vaccine Fridge #1",
        tempCelsius: parsedTempC,
        excursionBatchIds: coldEval.affectedBatches.map((b) => b.id),
        notes: coldNotes.trim() || undefined,
      });
      setColdNotice(
        coldEval.inRange
          ? `Logged ${parsedTempC.toFixed(1)}°C safe reading for ${coldUnitName}.`
          : `Excursion logged (${parsedTempC.toFixed(1)}°C)! Auto-quarantined ${coldEval.affectedBatches.length} active cold-chain batch(es).`,
      );
      setColdNotes("");
    } catch (err) {
      setColdNotice(err instanceof Error ? err.message : "Failed to log reading.");
    } finally {
      setPending(false);
    }
  }

  async function handleImportColdCsv() {
    if (!isAuthorized || !coldCsvInput.trim()) return;
    const rows = parseFridgeDataLoggerCsv(coldCsvInput);
    if (rows.length === 0) {
      setColdNotice("No valid temperature rows detected in logger CSV.");
      return;
    }
    setPending(true);
    try {
      for (const row of rows.slice(0, 12)) {
        const evalRow = evaluateColdChainExcursion(row.tempCelsius, stocks, drugs);
        await logColdChainReading({
          unitName: row.unitName,
          tempCelsius: row.tempCelsius,
          excursionBatchIds: evalRow.affectedBatches.map((b) => b.id),
          notes: `USB Logger CSV (${row.timestampIso})`,
        });
      }
      setColdNotice(`Imported ${Math.min(rows.length, 12)} cold-chain logger reading(s).`);
      setColdCsvInput("");
    } finally {
      setPending(false);
    }
  }

  async function handleCommitAutoGrn() {
    if (!isManager || parsedGrnLines.length === 0) return;
    const sup = suppliers.find((s) => s.id === (grnSupplierId || suppliers[0]?.id));
    if (!sup) return;
    setPending(true);
    setGrnNotice(null);
    try {
      const rows = parsedGrnLines
        .map((line) => {
          const drug = drugs.find((d) => d.id === line.drugId);
          if (!drug) return null;
          return {
            drug,
            supplier: sup,
            batchNo: line.batchNo,
            quantity: line.quantity,
            buyingPriceCents: line.buyingPriceCents,
            sellingPriceCents: Math.max(drug.price, line.buyingPriceCents),
            expiryDate: new Date(line.expiryIso),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const count = await importStocksBulk(rows);
      setGrnNotice(`Received ${count} stock batch(es) via Auto-GRN Invoice Parser.`);
      setGrnText("");
    } catch (err) {
      setGrnNotice(err instanceof Error ? err.message : "Auto-GRN import failed.");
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
        subtitle="FEFO lot control, cold-chain 2°C–8°C excursion quarantine, ABC/VED matrix & NMRA recall trace"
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
                  onClick={() => {
                    setGrnSupplierId(suppliers[0]?.id ?? "");
                    setGrnNotice(null);
                    setGrnOpen(true);
                  }}
                >
                  <FileText className="h-4 w-4" />
                  Invoice Auto-GRN
                </Button>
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

      {/* Module Tabs */}
      <Card className="mb-4 p-2">
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {(
            [
              ["batches", `FEFO Batches (${filtered.length})`],
              ["coldchain", `Cold-Chain 2–8°C (${coldChainLogs.length})`],
              ["intelligence", "ABC/VED & Capital Recovery"],
              ["recall", "NMRA Batch Recall Trace"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPanelTab(key)}
              className={`rounded-lg py-2 text-xs font-medium transition ${
                panelTab === key
                  ? "bg-brand-600 text-white shadow-xs"
                  : "text-sky-200/80 hover:bg-[#0b254b] hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Card>

      {panelTab === "batches" && (
        <>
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
        </>
      )}

      {panelTab === "coldchain" && (
        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          <Card className="h-fit space-y-4 p-5">
            <div className="flex items-center gap-2 border-b border-[#14396b] pb-3">
              <ThermometerSnowflake className="h-4 w-4 text-brand-300" />
              <h2 className="text-sm font-semibold text-sky-50">
                Cold-Chain Refrigerator Log (2.0°C–8.0°C)
              </h2>
            </div>

            <form onSubmit={handleLogColdChain} className="space-y-3">
              <Input
                label="Storage Unit / Fridge"
                value={coldUnitName}
                onChange={(e) => setColdUnitName(e.target.value)}
                required
              />
              <Input
                label="Measured Temperature (°C)"
                type="number"
                step="0.1"
                value={coldTempInput}
                onChange={(e) => setColdTempInput(e.target.value)}
                required
              />
              <div
                className={`rounded-lg border p-3 text-xs ${
                  coldEval.inRange
                    ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"
                    : "border-rose-400/45 bg-rose-500/15 text-rose-100"
                }`}
              >
                <p className="font-semibold">{coldEval.statusLabel}</p>
                {!coldEval.inRange && (
                  <p className="mt-1">
                    Logging an excursion will automatically quarantine{" "}
                    <strong>{coldEval.affectedBatches.length}</strong> active cold-chain batch(es).
                  </p>
                )}
              </div>
              <Input
                label="Inspection Notes (optional)"
                value={coldNotes}
                onChange={(e) => setColdNotes(e.target.value)}
                placeholder="Door seal verified / Defrost cycle"
              />
              <Button type="submit" className="w-full" disabled={pending}>
                <ThermometerSnowflake className="h-4 w-4" />
                {pending ? "Logging..." : "Log Temperature Reading"}
              </Button>
              {coldNotice && (
                <p className="rounded-lg border border-brand-400/35 bg-brand-600/20 px-3 py-2 text-xs text-brand-100">
                  {coldNotice}
                </p>
              )}
            </form>

            <div className="space-y-2 border-t border-[#14396b] pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-300/80">
                USB Fridge Logger CSV Auto-Ingestor (Skill 193)
              </p>
              <textarea
                rows={2}
                value={coldCsvInput}
                onChange={(e) => setColdCsvInput(e.target.value)}
                placeholder="2026-11-29T08:00, Vaccine Fridge #1, 4.4"
                className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] px-2.5 py-1.5 font-mono text-[11px] text-sky-50 placeholder:text-sky-400/45 outline-none focus:border-brand-400"
              />
              <Button
                type="button"
                variant="secondary"
                className="w-full text-xs"
                disabled={pending || !coldCsvInput.trim()}
                onClick={() => void handleImportColdCsv()}
              >
                Import Logger CSV
              </Button>
            </div>
          </Card>

          <Card>
            <div className="space-y-2 border-b border-[#11305c] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Immutable Cold-Chain Telemetry Log ({coldChainLogs.length})
              </h2>
              <p
                className={`rounded border px-2.5 py-1.5 text-xs ${
                  coldDrift.drifting
                    ? "border-rose-400/45 bg-rose-500/15 text-rose-100"
                    : "border-[#14396b] bg-[#04142b] text-sky-200/85"
                }`}
              >
                {coldDrift.message}
              </p>
            </div>
            {coldChainLogs.length === 0 ? (
              <EmptyState message="No refrigerator readings recorded yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Timestamp</Th>
                    <Th>Unit</Th>
                    <Th>Temp (°C)</Th>
                    <Th>Status</Th>
                    <Th>Quarantined Lots</Th>
                    <Th>Recorded By</Th>
                  </tr>
                </thead>
                <tbody>
                  {coldChainLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#0b254b]/60">
                      <Td className="whitespace-nowrap font-mono text-xs text-sky-300/75">
                        {log.createdAt.toLocaleString()}
                      </Td>
                      <Td className="text-xs font-medium text-sky-50">{log.unitName}</Td>
                      <Td className="font-mono text-xs font-semibold tabular-nums">
                        {log.tempCelsius.toFixed(1)}°C
                      </Td>
                      <Td>
                        <StatusText tone={log.inRange ? "success" : "danger"}>
                          {log.inRange ? "IN RANGE" : "EXCURSION"}
                        </StatusText>
                      </Td>
                      <Td className="font-mono text-xs text-sky-200">
                        {log.excursionBatchesFlagged}
                      </Td>
                      <Td className="text-xs text-sky-300/80">{log.recordedByName}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}

      {panelTab === "intelligence" && (
        <div className="space-y-6">
          {/* Consignment vs Owned Split + ABC/VED Matrix */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <p className="text-xs text-sky-300/75">Owned Shelf Valuation</p>
              <p className="mt-1 font-mono text-xl font-semibold text-sky-50 tabular-nums">
                {formatMoney(consignmentSummary.ownedCostCents, settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-sky-300/70">
                {consignmentSummary.ownedUnits} active unit(s)
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-sky-300/75">Consignment Liability</p>
              <p className="mt-1 font-mono text-xl font-semibold text-amber-300 tabular-nums">
                {formatMoney(consignmentSummary.consignmentValueCents, settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-sky-300/70">
                {consignmentSummary.consignmentUnits} vendor-owned unit(s)
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-sky-300/75">ABC-A Vital SKUs (AV/AE)</p>
              <p className="mt-1 font-mono text-xl font-semibold text-brand-200 tabular-nums">
                {(abcVed.counts.AV ?? 0) + (abcVed.counts.AE ?? 0)}
              </p>
              <p className="mt-1 text-[11px] text-sky-300/70">Top 70% revenue tier</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-sky-300/75">60d Dead-Stock Capital</p>
              <p className="mt-1 font-mono text-xl font-semibold text-rose-300 tabular-nums">
                {formatMoney(
                  deadStock.reduce((s, x) => s + x.capitalTiedCents, 0),
                  settings.currency,
                )}
              </p>
              <p className="mt-1 text-[11px] text-sky-300/70">
                {deadStock.length} stagnant SKU(s)
              </p>
            </Card>
          </div>

          {/* ABC / VED 9-Cell Grid */}
          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2">
              <Boxes className="h-4 w-4 text-brand-300" />
              <h2 className="text-sm font-semibold text-sky-50">
                Automated ABC × VED 9-Cell Pharmacology Matrix
              </h2>
            </div>
            <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
              {(["AV", "AE", "AD", "BV", "BE", "BD", "CV", "CE", "CD"] as const).map(
                (cell) => (
                  <div
                    key={cell}
                    className="rounded-lg border border-[#14396b] bg-[#04142b] p-3"
                  >
                    <p className="font-mono text-[11px] font-semibold text-brand-300">
                      {cell}
                    </p>
                    <p className="mt-0.5 font-mono text-lg font-semibold text-sky-50 tabular-nums">
                      {abcVed.counts[cell] ?? 0}
                    </p>
                    <p className="text-[10px] text-sky-300/70">SKU(s)</p>
                  </div>
                ),
              )}
            </div>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Supplier Expiry Return Window (45-90d) */}
            <Card>
              <div className="border-b border-[#11305c] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-sky-50">
                  Supplier Expiry-Return Window (45–90 Days)
                </h2>
              </div>
              {expiryReturnAlerts.length === 0 ? (
                <EmptyState message="No batches currently in the 45–90 day distributor credit-return window." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Medicine &amp; Batch</Th>
                      <Th>Supplier</Th>
                      <Th>Days Left</Th>
                      <Th className="text-right">Credit Recovery</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {expiryReturnAlerts.map((a) => (
                      <tr key={a.stockId} className="hover:bg-[#0b254b]/60">
                        <Td className="text-xs font-medium text-sky-50">
                          {a.drugName}{" "}
                          <span className="font-mono text-sky-300/70">({a.batchNo})</span>
                        </Td>
                        <Td className="text-xs text-sky-200/80">{a.supplierName}</Td>
                        <Td className="font-mono text-xs text-amber-300">
                          {a.daysUntilExpiry}d
                        </Td>
                        <Td className="text-right font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                          {formatMoney(a.creditValueCents, settings.currency)}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            {/* 60-Day Dead Stock Recovery */}
            <Card>
              <div className="border-b border-[#11305c] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-sky-50">
                  Dead-Stock 60d Capital Recovery
                </h2>
              </div>
              {deadStock.length === 0 ? (
                <EmptyState message="Healthy inventory velocity — zero 60d stagnant stock." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Medicine</Th>
                      <Th>On Hand</Th>
                      <Th>Last Movement</Th>
                      <Th className="text-right">Tied Capital</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {deadStock.slice(0, 12).map((d) => (
                      <tr key={d.drugId} className="hover:bg-[#0b254b]/60">
                        <Td className="text-xs font-medium text-sky-50">{d.drugName}</Td>
                        <Td className="font-mono text-xs tabular-nums">{d.remainingUnits}</Td>
                        <Td className="text-xs text-sky-300/75">
                          {d.daysSinceLastSale === null
                            ? "Never sold"
                            : `${d.daysSinceLastSale}d ago`}
                        </Td>
                        <Td className="text-right font-mono text-xs font-semibold text-rose-300 tabular-nums">
                          {formatMoney(d.capitalTiedCents, settings.currency)}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          </div>

          {/* Smart Daily Cycle Count, Shortage Radar & Bonus Unit Cost Analyzer (Skills 049, 055, 194) */}
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="p-4 space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-200">
                Daily Smart Top-5 Cycle Count
              </h2>
              <div className="space-y-1.5 text-xs">
                {cycleCountList.map((c) => (
                  <div
                    key={c.drugId}
                    className="flex items-center justify-between rounded border border-[#14396b] bg-[#04142b] px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-sky-50">{c.drugName}</p>
                      <p className="text-[10px] text-sky-300/70">{c.priorityReason}</p>
                    </div>
                    <span className="font-mono text-brand-200 tabular-nums">{c.available}</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-4 space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-200">
                Market Drug-Shortage Radar
              </h2>
              {shortageSignals.length === 0 ? (
                <p className="text-xs text-sky-300/75">No chronic market shortage signals detected.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {shortageSignals.slice(0, 5).map((sig) => (
                    <div
                      key={sig.drugName}
                      className="flex items-center justify-between rounded border border-[#14396b] bg-[#04142b] px-2.5 py-1.5"
                    >
                      <span className="truncate text-sky-100">{sig.drugName}</span>
                      <StatusText tone={sig.riskLevel === "HIGH" ? "danger" : "warning"}>
                        {sig.available} left · PO {sig.pendingPoCount}
                      </StatusText>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4 space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-200">
                Bonus / Free-Goods Unit Cost (Skill 049)
              </h2>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="Paid Qty"
                  type="number"
                  min="1"
                  value={bonusPaidQty}
                  onChange={(e) => setBonusPaidQty(e.target.value)}
                />
                <Input
                  label="Free Bonus Qty"
                  type="number"
                  min="0"
                  value={bonusFreeQty}
                  onChange={(e) => setBonusFreeQty(e.target.value)}
                />
                <Input
                  label="Invoice Cost"
                  type="number"
                  step="0.01"
                  value={bonusInvoiceCost}
                  onChange={(e) => setBonusInvoiceCost(e.target.value)}
                />
                <Input
                  label="Selling MRP"
                  type="number"
                  step="0.01"
                  value={bonusSellPrice}
                  onChange={(e) => setBonusSellPrice(e.target.value)}
                />
              </div>
              <p className="rounded border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-100">
                Effective Cost:{" "}
                <strong className="font-mono">
                  {formatMoney(bonusAnalysis.effectiveUnitCostCents, settings.currency)}
                </strong>{" "}
                · Margin:{" "}
                <strong className="font-mono">{bonusAnalysis.effectiveMarginPct}%</strong>
              </p>
            </Card>
          </div>
        </div>
      )}

      {panelTab === "recall" && (
        <Card className="space-y-4 p-5">
          <div className="flex items-center gap-2 border-b border-[#14396b] pb-3">
            <AlertTriangle className="h-4 w-4 text-rose-300" />
            <h2 className="text-sm font-semibold text-sky-50">
              1-Click NMRA Batch Recall Patient Trace
            </h2>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
            <input
              value={recallQuery}
              onChange={(e) => setRecallQuery(e.target.value)}
              placeholder="Enter recalled Manufacturer Batch / Lot No (e.g. LOT-2026)..."
              className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-3 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
            />
          </div>

          {recallQuery.trim() && (
            <div className="space-y-3">
              <p className="text-xs text-sky-200/85">
                Found{" "}
                <strong className="text-white">{recallResult.matchingStockIds.length}</strong>{" "}
                matching lot(s) and{" "}
                <strong className="text-amber-300">
                  {recallResult.impactedSales.length}
                </strong>{" "}
                patient dispensing record(s) to notify:
              </p>
              {recallResult.impactedSales.length === 0 ? (
                <EmptyState message="No patient dispensings recorded against this batch." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Receipt / Ref</Th>
                      <Th>Patient</Th>
                      <Th>Contact / SLMC</Th>
                      <Th>Date</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {recallResult.impactedSales.map((imp, idx) => (
                      <tr key={`${imp.serial}-${idx}`}>
                        <Td className="font-mono text-xs text-brand-200">{imp.serial}</Td>
                        <Td className="text-xs text-sky-50">{imp.patient}</Td>
                        <Td className="font-mono text-xs text-sky-300/80">{imp.phone}</Td>
                        <Td className="font-mono text-xs text-sky-300/75">{imp.dateIso}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </div>
          )}
        </Card>
      )}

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

          {/* Broken-Strip / Box Sub-Unit Converter (Logic 15) */}
          <div className="rounded-lg border border-[#14396b] bg-[#04142b] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-brand-300">
                Box / Strip Sub-Unit Converter
              </span>
              <button
                type="button"
                onClick={() => {
                  setQuantity(String(subUnitPreview.totalSubUnits));
                  if (subUnitPreview.unitPriceCents !== null) {
                    setBuyingPrice(fromCents(subUnitPreview.unitPriceCents).toFixed(2));
                  }
                }}
                className="rounded border border-brand-400/40 bg-brand-600/20 px-2 py-0.5 text-[11px] font-medium text-brand-200 hover:bg-brand-600/35"
              >
                Apply {subUnitPreview.totalSubUnits} units
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              <Input
                label="Pack Size"
                type="number"
                min="1"
                value={packSizeInput}
                onChange={(e) => setPackSizeInput(e.target.value)}
              />
              <Input
                label="Boxes"
                type="number"
                min="0"
                value={boxesInput}
                onChange={(e) => setBoxesInput(e.target.value)}
              />
              <Input
                label="Loose"
                type="number"
                min="0"
                value={looseInput}
                onChange={(e) => setLooseInput(e.target.value)}
              />
              <Input
                label="Box Cost"
                type="number"
                min="0"
                step="0.01"
                value={boxPriceInput}
                onChange={(e) => setBoxPriceInput(e.target.value)}
                placeholder="0.00"
              />
            </div>
          </div>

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

      {/* Invoice Text Auto-GRN Modal (Logic 53) */}
      <DialogModal
        open={grnOpen}
        onClose={() => setGrnOpen(false)}
        title="Supplier Invoice Auto-GRN Prefill Parser"
        maxWidth="max-w-lg"
      >
        <div className="space-y-3.5">
          <p className="text-xs text-sky-200/80">
            Paste supplier invoice lines (<span className="font-mono">Medicine, BatchNo, Qty, UnitCost, YYYY-MM-DD</span>) to auto-match catalog SKUs and receive FEFO batches in one click.
          </p>
          <Select
            label="Supplier"
            value={grnSupplierId}
            onChange={(e) => setGrnSupplierId(e.target.value)}
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <textarea
            rows={4}
            value={grnText}
            onChange={(e) => setGrnText(e.target.value)}
            placeholder="Paracetamol 500mg, LOT-9981, 100, 0.85, 2028-05-30"
            className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 font-mono text-xs text-sky-50 placeholder:text-sky-400/45 outline-none focus:border-brand-400"
          />
          {parsedGrnLines.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs">
              <p className="font-semibold text-brand-200">
                Matched {parsedGrnLines.length} GRN line(s):
              </p>
              {parsedGrnLines.map((line, i) => (
                <div key={`${line.drugId}-${i}`} className="flex justify-between font-mono">
                  <span className="text-sky-100">
                    {line.drugName} ({line.batchNo})
                  </span>
                  <span className="text-sky-300">
                    x{line.quantity} @ {formatMoney(line.buyingPriceCents, settings.currency)} ·{" "}
                    {line.expiryIso}
                  </span>
                </div>
              ))}
            </div>
          )}
          {grnNotice && (
            <p className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-100">
              {grnNotice}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setGrnOpen(false)}>
              Close
            </Button>
            <Button
              type="button"
              disabled={pending || parsedGrnLines.length === 0}
              onClick={() => void handleCommitAutoGrn()}
            >
              <PackageCheck className="h-4 w-4" />
              {pending ? "Receiving..." : `Receive ${parsedGrnLines.length} Line(s)`}
            </Button>
          </div>
        </div>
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
