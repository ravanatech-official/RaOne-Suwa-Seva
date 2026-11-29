"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  PackageCheck,
  Plus,
  Send,
  XCircle,
} from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { usePharmacy } from "@/components/firebase-provider";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import { PurchaseOrderRecord } from "@/lib/pharmacy-types";
import {
  Button,
  Card,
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

interface PoDraftLine {
  drugId: string;
  orderedQty: string;
  unitCost: string;
}

interface GrnFormLine {
  drugId: string;
  batchNo: string;
  quantity: string;
  buyingPrice: string;
  sellingPrice: string;
  expiryDate: string;
}

interface ParsedPoItem {
  drugId?: string;
  drugName: string;
  orderedQty: number;
  unitCostCents?: number;
}

function parsePoSummaryItems(itemsSummary: string): ParsedPoItem[] {
  const trimmed = itemsSummary.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as Array<{
        drugId?: string;
        drugName?: string;
        orderedQty?: number;
        unitCostCents?: number;
      }>;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((it) => it && typeof it.drugName === "string")
          .map((it) => ({
            drugId: typeof it.drugId === "string" ? it.drugId : undefined,
            drugName: String(it.drugName),
            orderedQty: Math.max(1, Math.round(Number(it.orderedQty) || 1)),
            unitCostCents:
              typeof it.unitCostCents === "number" ? it.unitCostCents : undefined,
          }));
      }
    } catch {
      // Fallback to text parser
    }
  }

  return trimmed
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((token) => {
      const match = /^(.+?)\s+x(\d+)$/i.exec(token);
      return {
        drugName: (match?.[1] ?? token).trim(),
        orderedQty: Math.max(1, Number(match?.[2] ?? 20) || 20),
      };
    });
}

function formatPoSummary(itemsSummary: string): string {
  const items = parsePoSummaryItems(itemsSummary);
  if (items.length === 0) return itemsSummary;
  return items.map((it) => `${it.drugName} x${it.orderedQty}`).join("; ");
}

function OrdersView() {
  const {
    drugsWithStock,
    drugs,
    suppliers,
    branches,
    activeBranchId,
    purchaseOrders,
    settings,
    createPurchaseOrder,
    updatePurchaseOrderStatus,
    receivePurchaseOrderGrn,
    recordCsvExport,
  } = usePharmacy();

  const [createOpen, setCreateOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [notes, setNotes] = useState("");
  const [draftLines, setDraftLines] = useState<PoDraftLine[]>([]);
  const [markOrdered, setMarkOrdered] = useState(true);

  const [grnPo, setGrnPo] = useState<PurchaseOrderRecord | null>(null);
  const [grnBranchId, setGrnBranchId] = useState("branch_main");
  const [grnLines, setGrnLines] = useState<GrnFormLine[]>([]);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lowStockDrugs = useMemo(
    () =>
      drugsWithStock.filter(
        (d) => d.available <= (d.reorderLevel || settings.lowStockThreshold),
      ),
    [drugsWithStock, settings.lowStockThreshold],
  );

  function openNewPo(prefillLowStock = false) {
    setSupplierId(suppliers[0]?.id ?? "");
    setNotes(prefillLowStock ? "Auto-generated from Low-Stock Reorder Monitor" : "");
    setMarkOrdered(true);
    setError(null);

    if (prefillLowStock && lowStockDrugs.length > 0) {
      setDraftLines(
        lowStockDrugs.slice(0, 6).map((d) => ({
          drugId: d.id,
          orderedQty: String(Math.max(20, (d.reorderLevel || 10) * 3 - d.available)),
          unitCost: fromCents(Math.max(50, Math.round(d.price * 0.65))).toFixed(2),
        })),
      );
    } else if (drugs.length > 0) {
      setDraftLines([
        {
          drugId: drugs[0].id,
          orderedQty: "50",
          unitCost: fromCents(Math.max(50, Math.round(drugs[0].price * 0.65))).toFixed(2),
        },
      ]);
    } else {
      setDraftLines([]);
    }
    setCreateOpen(true);
  }

  function addDraftLine() {
    if (drugs.length === 0) return;
    const first = drugs[0];
    setDraftLines((prev) => [
      ...prev,
      {
        drugId: first.id,
        orderedQty: "25",
        unitCost: fromCents(Math.max(50, Math.round(first.price * 0.65))).toFixed(2),
      },
    ]);
  }

  async function handleCreatePo(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const supplier = suppliers.find((s) => s.id === supplierId);
    if (!supplier) {
      setError("Select a supplier first.");
      return;
    }
    if (draftLines.length === 0) {
      setError("Add at least one medicine line item.");
      return;
    }

    const parsedItems: {
      drug: (typeof drugs)[number];
      orderedQty: number;
      unitCostCents: number;
    }[] = [];

    for (const line of draftLines) {
      const drug = drugs.find((d) => d.id === line.drugId);
      const qty = Number(line.orderedQty);
      if (!drug || !Number.isInteger(qty) || qty <= 0) {
        setError("Every PO line needs a valid medicine and positive integer quantity.");
        return;
      }
      let costCents: number;
      try {
        costCents = toCents(line.unitCost);
      } catch {
        setError("Enter valid non-negative unit costs.");
        return;
      }
      parsedItems.push({ drug, orderedQty: qty, unitCostCents: costCents });
    }

    setPending(true);
    try {
      await createPurchaseOrder({
        supplier,
        items: parsedItems,
        notes: notes.trim() || undefined,
        markOrdered,
      });
      setCreateOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create purchase order.");
    } finally {
      setPending(false);
    }
  }

  function openGrnModal(po: PurchaseOrderRecord) {
    setError(null);
    setGrnPo(po);
    setGrnBranchId(
      activeBranchId !== "ALL"
        ? activeBranchId
        : (branches[0]?.id ?? "branch_main"),
    );

    const twoYearsOut = new Date(Date.now() + 540 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const parsedItems = parsePoSummaryItems(po.itemsSummary);
    const lines: GrnFormLine[] = [];
    for (let i = 0; i < parsedItems.length; i++) {
      const item = parsedItems[i];
      const matchedDrug =
        (item.drugId ? drugs.find((d) => d.id === item.drugId) : undefined) ??
        drugs.find((d) => d.name.toLowerCase() === item.drugName.toLowerCase()) ??
        drugs[0];
      if (!matchedDrug) continue;
      const buyCents =
        item.unitCostCents !== undefined
          ? item.unitCostCents
          : Math.max(50, Math.round(matchedDrug.price * 0.65));
      lines.push({
        drugId: matchedDrug.id,
        batchNo: `GRN-${po.poNumber.slice(-5)}-${i + 1}`,
        quantity: String(item.orderedQty),
        buyingPrice: fromCents(buyCents).toFixed(2),
        sellingPrice: fromCents(matchedDrug.price).toFixed(2),
        expiryDate: twoYearsOut,
      });
    }
    if (lines.length === 0 && drugs[0]) {
      lines.push({
        drugId: drugs[0].id,
        batchNo: `GRN-${po.poNumber.slice(-5)}`,
        quantity: "25",
        buyingPrice: fromCents(Math.max(50, Math.round(drugs[0].price * 0.65))).toFixed(2),
        sellingPrice: fromCents(drugs[0].price).toFixed(2),
        expiryDate: twoYearsOut,
      });
    }
    setGrnLines(lines);
  }

  async function handleReceiveGrn(e: React.FormEvent) {
    e.preventDefault();
    if (!grnPo) return;
    setError(null);
    const supplier =
      suppliers.find((s) => s.id === grnPo.supplierId) ?? suppliers[0];
    if (!supplier) {
      setError("Supplier record not found.");
      return;
    }

    const payload = [];
    for (const line of grnLines) {
      const drug = drugs.find((d) => d.id === line.drugId);
      const qty = Number(line.quantity);
      if (!drug || !Number.isInteger(qty) || qty <= 0) {
        setError("Every GRN line requires a valid medicine and whole quantity > 0.");
        return;
      }
      let buyCents: number;
      let sellCents: number;
      try {
        buyCents = toCents(line.buyingPrice);
        sellCents = toCents(line.sellingPrice);
      } catch {
        setError("Invalid GRN price.");
        return;
      }
      if (sellCents <= 0 || sellCents < buyCents) {
        setError("Selling price must be > 0 and >= buying price.");
        return;
      }
      const exp = new Date(line.expiryDate);
      if (Number.isNaN(exp.getTime()) || exp.getTime() <= Date.now()) {
        setError("Every GRN batch requires a future expiry date.");
        return;
      }
      payload.push({
        drug,
        supplier,
        batchNo: line.batchNo.trim() || undefined,
        branchId: grnBranchId,
        quantity: qty,
        buyingPriceCents: buyCents,
        sellingPriceCents: sellCents,
        expiryDate: exp,
      });
    }

    setPending(true);
    try {
      await receivePurchaseOrderGrn(grnPo, payload);
      setGrnPo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to receive GRN batches.");
    } finally {
      setPending(false);
    }
  }

  async function handleExportCsv() {
    const headers = [
      "PO Number",
      "Supplier",
      "Status",
      "Line Count",
      `Total Cost (${settings.currency})`,
      "Items Summary",
      "Created By",
      "Created At",
    ];
    const rows = purchaseOrders.map((po) => [
      po.poNumber,
      po.supplierName,
      po.status,
      po.itemsCount,
      fromCents(po.totalCostCents).toFixed(2),
      formatPoSummary(po.itemsSummary),
      po.createdByName,
      po.createdAt.toISOString(),
    ]);
    const csv = buildCsv(headers, rows);
    downloadCsv(`raone-purchase-orders-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    await recordCsvExport("Purchase Orders", purchaseOrders.length);
  }

  return (
    <>
      <PageHeader
        title="Smart Purchase Orders & GRN"
        subtitle="Auto-reorder replenishment workflow from low-stock thresholds to verified FEFO stock batches"
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={purchaseOrders.length === 0}
              onClick={() => void handleExportCsv()}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export CSV
            </Button>
            {lowStockDrugs.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                disabled={suppliers.length === 0}
                onClick={() => openNewPo(true)}
              >
                <AlertTriangle className="h-4 w-4 text-amber-300" />
                Auto-Draft Low Stock ({lowStockDrugs.length})
              </Button>
            )}
            <Button
              type="button"
              disabled={drugs.length === 0 || suppliers.length === 0}
              onClick={() => openNewPo(false)}
            >
              <Plus className="h-4 w-4" />
              New Purchase Order
            </Button>
          </div>
        }
      />

      {lowStockDrugs.length > 0 && (
        <Card className="mb-6 border-amber-400/35 bg-amber-500/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <p className="font-semibold text-white">
                  {lowStockDrugs.length} medicine(s) at or below reorder threshold
                </p>
                <p className="mt-0.5 text-amber-100/80">
                  {lowStockDrugs
                    .slice(0, 5)
                    .map((d) => `${d.name} (${d.available} ${d.unit})`)
                    .join(" · ")}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={suppliers.length === 0}
              onClick={() => openNewPo(true)}
              className="text-xs"
            >
              Generate Reorder PO
            </Button>
          </div>
        </Card>
      )}

      <Card>
        <div className="flex items-center gap-2 border-b border-[#11305c] px-5 py-3.5">
          <ClipboardList className="h-4 w-4 text-brand-400" />
          <h2 className="text-sm font-semibold text-sky-50">
            Purchase Order Ledger ({purchaseOrders.length})
          </h2>
        </div>

        {purchaseOrders.length === 0 ? (
          <EmptyState message="No purchase orders created yet." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>PO Number</Th>
                <Th>Supplier</Th>
                <Th>Order Summary</Th>
                <Th>Est. Total</Th>
                <Th>Status</Th>
                <Th className="text-right">Workflow Actions</Th>
              </tr>
            </thead>
            <tbody>
              {purchaseOrders.map((po) => (
                <tr key={po.id} className="hover:bg-[#0b254b]/60">
                  <Td className="font-mono text-xs font-semibold text-sky-50">
                    {po.poNumber}
                  </Td>
                  <Td className="text-xs text-sky-100">{po.supplierName}</Td>
                  <Td className="max-w-xs truncate text-xs text-sky-300/80">
                    {formatPoSummary(po.itemsSummary)}
                  </Td>
                  <Td className="font-mono text-xs font-semibold text-brand-200 tabular-nums">
                    {formatMoney(po.totalCostCents, settings.currency)}
                  </Td>
                  <Td>
                    <StatusText
                      tone={
                        po.status === "RECEIVED"
                          ? "success"
                          : po.status === "ORDERED"
                            ? "warning"
                            : po.status === "CANCELLED"
                              ? "danger"
                              : "neutral"
                      }
                    >
                      {po.status}
                    </StatusText>
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-2">
                      {po.status === "DRAFT" && (
                        <button
                          type="button"
                          onClick={() => void updatePurchaseOrderStatus(po, "ORDERED")}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-300 hover:bg-brand-600/20"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Mark Ordered
                        </button>
                      )}
                      {(po.status === "DRAFT" || po.status === "ORDERED") && (
                        <>
                          <button
                            type="button"
                            onClick={() => openGrnModal(po)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/15"
                          >
                            <PackageCheck className="h-3.5 w-3.5" />
                            Receive GRN
                          </button>
                          <button
                            type="button"
                            onClick={() => void updatePurchaseOrderStatus(po, "CANCELLED")}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/15"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {/* Create PO Modal */}
      <DialogModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Purchase Order"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreatePo} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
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
            <Input
              label="Notes (optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Priority delivery / cold chain notes"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-[#14396b] bg-[#04142b] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-sky-200">
                Line Items ({draftLines.length})
              </span>
              <Button
                type="button"
                variant="secondary"
                className="px-2.5 py-1 text-xs"
                onClick={addDraftLine}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Line
              </Button>
            </div>
            {draftLines.map((line, idx) => (
              <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_90px_110px_auto]">
                <select
                  value={line.drugId}
                  onChange={(e) =>
                    setDraftLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, drugId: e.target.value } : l)),
                    )
                  }
                  className="rounded-lg border border-[#1a4885] bg-[#061836] px-2.5 py-1.5 text-xs text-sky-50 outline-none"
                >
                  {drugs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={line.orderedQty}
                  onChange={(e) =>
                    setDraftLines((prev) =>
                      prev.map((l, i) =>
                        i === idx ? { ...l, orderedQty: e.target.value } : l,
                      ),
                    )
                  }
                  placeholder="Qty"
                  className="rounded-lg border border-[#1a4885] bg-[#061836] px-2.5 py-1.5 text-xs text-sky-50 outline-none"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.unitCost}
                  onChange={(e) =>
                    setDraftLines((prev) =>
                      prev.map((l, i) =>
                        i === idx ? { ...l, unitCost: e.target.value } : l,
                      ),
                    )
                  }
                  placeholder="Unit cost"
                  className="rounded-lg border border-[#1a4885] bg-[#061836] px-2.5 py-1.5 text-xs text-sky-50 outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setDraftLines((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="rounded px-2 text-xs text-rose-300 hover:bg-rose-500/15"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-sky-200/85">
            <input
              type="checkbox"
              checked={markOrdered}
              onChange={(e) => setMarkOrdered(e.target.checked)}
              className="rounded border-[#1a4885]"
            />
            Dispatch immediately as ORDERED (uncheck to save as DRAFT)
          </label>

          {error && (
            <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Creating..." : "Create Purchase Order"}
            </Button>
          </div>
        </form>
      </DialogModal>

      {/* Receive GRN Modal */}
      <DialogModal
        open={Boolean(grnPo)}
        onClose={() => setGrnPo(null)}
        title={`Receive Goods Received Note · ${grnPo?.poNumber ?? ""}`}
        maxWidth="max-w-3xl"
      >
        {grnPo && (
          <form onSubmit={handleReceiveGrn} className="space-y-4">
            {branches.length > 0 && (
              <Select
                label="Destination Branch"
                value={grnBranchId}
                onChange={(e) => setGrnBranchId(e.target.value)}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} · {b.name}
                  </option>
                ))}
              </Select>
            )}

            <div className="max-h-72 space-y-2.5 overflow-y-auto rounded-lg border border-[#14396b] bg-[#04142b] p-3">
              {grnLines.map((line, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 border-b border-[#11305c] pb-2.5 last:border-none last:pb-0 sm:grid-cols-6"
                >
                  <select
                    value={line.drugId}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, drugId: e.target.value } : l)),
                      )
                    }
                    className="sm:col-span-2 rounded-lg border border-[#1a4885] bg-[#061836] px-2 py-1.5 text-xs text-sky-50"
                  >
                    {drugs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={line.batchNo}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, batchNo: e.target.value } : l)),
                      )
                    }
                    placeholder="Batch No"
                    className="rounded-lg border border-[#1a4885] bg-[#061836] px-2 py-1.5 text-xs text-sky-50"
                  />
                  <input
                    type="number"
                    min="1"
                    value={line.quantity}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l)),
                      )
                    }
                    placeholder="Qty"
                    className="rounded-lg border border-[#1a4885] bg-[#061836] px-2 py-1.5 text-xs text-sky-50"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.sellingPrice}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l, i) =>
                          i === idx ? { ...l, sellingPrice: e.target.value } : l,
                        ),
                      )
                    }
                    placeholder="Sell price"
                    className="rounded-lg border border-[#1a4885] bg-[#061836] px-2 py-1.5 text-xs text-sky-50"
                  />
                  <input
                    type="date"
                    value={line.expiryDate}
                    onChange={(e) =>
                      setGrnLines((prev) =>
                        prev.map((l, i) =>
                          i === idx ? { ...l, expiryDate: e.target.value } : l,
                        ),
                      )
                    }
                    className="rounded-lg border border-[#1a4885] bg-[#061836] px-2 py-1.5 text-xs text-sky-50"
                  />
                </div>
              ))}
            </div>

            {error && (
              <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setGrnPo(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                <CheckCircle2 className="h-4 w-4" />
                {pending ? "Receiving..." : "Receive GRN into FEFO Stock"}
              </Button>
            </div>
          </form>
        )}
      </DialogModal>
    </>
  );
}

export default function OrdersPage() {
  return (
    <ManagerGuard>
      <OrdersView />
    </ManagerGuard>
  );
}
