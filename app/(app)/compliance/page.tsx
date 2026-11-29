"use client";

import { useEffect, useMemo, useState } from "react";
import {
  FileSpreadsheet,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import { SaleItemRecord } from "@/lib/pharmacy-types";
import {
  Button,
  Card,
  EmptyState,
  Input,
  PageHeader,
  Select,
  StatusText,
  Table,
  Td,
  Th,
} from "@/components/ui";

export default function CompliancePage() {
  const {
    isAuthorized,
    isManager,
    sales,
    returns,
    controlledRegister,
    settings,
    fetchSaleItems,
    processSaleReturn,
    recordCsvExport,
  } = usePharmacy();

  const [tab, setTab] = useState<"returns" | "narcotics">("returns");

  // Returns Form State
  const [selectedSaleId, setSelectedSaleId] = useState("");
  const [fetchedItemsBySaleId, setFetchedItemsBySaleId] = useState<
    Record<string, SaleItemRecord[]>
  >({});
  const [selectedDrugId, setSelectedDrugId] = useState("");
  const [returnQty, setReturnQty] = useState("1");
  const [customRefundAmount, setCustomRefundAmount] = useState<string | null>(null);
  const [restockShelf, setRestockShelf] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Narcotic Register Search
  const [narcoticSearch, setNarcoticSearch] = useState("");

  const effectiveSaleId = selectedSaleId || sales[0]?.id || "";
  const targetSale = useMemo(
    () => sales.find((s) => s.id === effectiveSaleId) ?? null,
    [sales, effectiveSaleId],
  );

  useEffect(() => {
    let active = true;
    if (!effectiveSaleId) return;
    if (targetSale?.items && targetSale.items.length > 0) return;
    if (fetchedItemsBySaleId[effectiveSaleId]) return;

    fetchSaleItems(effectiveSaleId)
      .then((items) => {
        if (!active) return;
        setFetchedItemsBySaleId((prev) => ({
          ...prev,
          [effectiveSaleId]: items,
        }));
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [effectiveSaleId, targetSale, fetchedItemsBySaleId, fetchSaleItems]);

  const saleItems = useMemo(() => {
    if (!effectiveSaleId) return [];
    if (targetSale?.items && targetSale.items.length > 0) return targetSale.items;
    return fetchedItemsBySaleId[effectiveSaleId] ?? [];
  }, [effectiveSaleId, targetSale, fetchedItemsBySaleId]);

  const effectiveDrugId = useMemo(() => {
    if (selectedDrugId && saleItems.some((i) => i.drugId === selectedDrugId)) {
      return selectedDrugId;
    }
    return saleItems[0]?.drugId ?? "";
  }, [selectedDrugId, saleItems]);

  const activeLine = useMemo(
    () => saleItems.find((i) => i.drugId === effectiveDrugId) ?? null,
    [saleItems, effectiveDrugId],
  );

  const refundAmount = useMemo(() => {
    if (customRefundAmount !== null) return customRefundAmount;
    const qty = Number(returnQty);
    const mult = Number.isFinite(qty) && qty > 0 ? qty : 1;
    return activeLine ? fromCents(activeLine.price * mult).toFixed(2) : "";
  }, [customRefundAmount, activeLine, returnQty]);

  const filteredControlled = useMemo(() => {
    const q = narcoticSearch.trim().toLowerCase();
    if (!q) return controlledRegister;
    return controlledRegister.filter(
      (r) =>
        r.drugName.toLowerCase().includes(q) ||
        r.patientName.toLowerCase().includes(q) ||
        r.patientIdNo.toLowerCase().includes(q) ||
        r.doctorRegNo.toLowerCase().includes(q) ||
        r.prescriptionRef.toLowerCase().includes(q) ||
        r.saleSerial.toLowerCase().includes(q),
    );
  }, [controlledRegister, narcoticSearch]);

  async function handleReturnSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);
    setSuccess(null);

    const sale = targetSale;
    const line = activeLine;
    if (!sale || !line) {
      setError("Select a completed sale and medicine line to issue a credit note.");
      return;
    }

    const qty = Number(returnQty);
    if (!Number.isInteger(qty) || qty <= 0 || qty > line.quantity) {
      setError(`Return quantity must be between 1 and ${line.quantity}.`);
      return;
    }

    let refundCents: number;
    try {
      refundCents = toCents(refundAmount);
    } catch {
      setError("Enter a valid non-negative refund amount.");
      return;
    }
    if (!reason.trim()) {
      setError("Provide a return reason for the immutable audit ledger.");
      return;
    }

    setPending(true);
    try {
      await processSaleReturn({
        sale,
        drugId: line.drugId,
        drugName: line.drugName,
        quantity: qty,
        refundCents,
        restocked: isManager ? restockShelf : false,
        reason: reason.trim(),
      });
      setSuccess(
        `Credit note issued for ${qty}x ${line.drugName} (${formatMoney(refundCents, settings.currency)}).`,
      );
      setReason("");
      setReturnQty("1");
      setCustomRefundAmount(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not process return.");
    } finally {
      setPending(false);
    }
  }

  async function exportReturnsCsv() {
    const headers = [
      "Credit Note No",
      "Original Receipt",
      "Medicine",
      "Qty",
      `Refund (${settings.currency})`,
      "Restocked",
      "Reason",
      "Processed By",
      "Timestamp",
    ];
    const rows = returns.map((r) => [
      r.creditNoteNo,
      r.saleSerial,
      r.drugName,
      r.quantity,
      fromCents(r.refundCents).toFixed(2),
      r.restocked ? "RESTOCKED" : "DAMAGED / QUARANTINE",
      r.reason,
      r.processedByName,
      r.createdAt.toISOString(),
    ]);
    downloadCsv(
      `raone-credit-notes-${new Date().toISOString().slice(0, 10)}.csv`,
      buildCsv(headers, rows),
    );
    await recordCsvExport("Sales Returns & Credit Notes", returns.length);
  }

  async function exportControlledCsv() {
    const headers = [
      "Timestamp",
      "Sale Serial",
      "Medicine",
      "Schedule",
      "Qty",
      "Unit",
      "Patient Name",
      "Patient ID / NIC",
      "Doctor SLMC Reg No",
      "Prescription Ref",
      "Dispensed By",
    ];
    const rows = filteredControlled.map((r) => [
      r.createdAt.toISOString(),
      r.saleSerial,
      r.drugName,
      r.scheduleClass,
      r.quantity,
      r.unit,
      r.patientName,
      r.patientIdNo,
      r.doctorRegNo,
      r.prescriptionRef,
      r.dispensedByName,
    ]);
    downloadCsv(
      `raone-nmra-controlled-register-${new Date().toISOString().slice(0, 10)}.csv`,
      buildCsv(headers, rows),
    );
    await recordCsvExport("NMRA Controlled Register", filteredControlled.length);
  }

  return (
    <>
      <PageHeader
        title="Returns, Credit Notes & NMRA Narcotics Register"
        subtitle="Append-only financial refund ledger and statutory Schedule II/III dispensing register"
        action={
          <div className="flex gap-2">
            {tab === "returns" ? (
              <Button
                type="button"
                variant="secondary"
                disabled={returns.length === 0}
                onClick={() => void exportReturnsCsv()}
              >
                <FileSpreadsheet className="h-4 w-4" />
                Export Credit Notes
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                disabled={filteredControlled.length === 0}
                onClick={() => void exportControlledCsv()}
              >
                <FileSpreadsheet className="h-4 w-4" />
                Export Narcotic Log
              </Button>
            )}
          </div>
        }
      />

      <Card className="mb-5 p-2">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setTab("returns")}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition ${
              tab === "returns"
                ? "bg-brand-600 text-white shadow-xs"
                : "text-sky-200/80 hover:bg-[#0b254b] hover:text-white"
            }`}
          >
            <RotateCcw className="h-4 w-4" />
            Sales Returns &amp; Credit Notes ({returns.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("narcotics")}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition ${
              tab === "narcotics"
                ? "bg-brand-600 text-white shadow-xs"
                : "text-sky-200/80 hover:bg-[#0b254b] hover:text-white"
            }`}
          >
            <ShieldAlert className="h-4 w-4 text-amber-300" />
            NMRA Schedule II / III Register ({controlledRegister.length})
          </button>
        </div>
      </Card>

      {tab === "returns" ? (
        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          <Card className="h-fit p-5">
            <div className="mb-4 flex items-center gap-2 border-b border-[#14396b] pb-3">
              <Scale className="h-4 w-4 text-brand-400" />
              <h2 className="text-sm font-semibold text-sky-50">
                Issue Return Credit Note
              </h2>
            </div>

            {sales.length === 0 ? (
              <p className="text-xs text-sky-300/75">
                No completed POS sales available to return yet.
              </p>
            ) : (
              <form onSubmit={handleReturnSubmit} className="space-y-3.5">
                <Select
                  label="Original Receipt"
                  value={effectiveSaleId}
                  onChange={(e) => {
                    setSelectedSaleId(e.target.value);
                    setSelectedDrugId("");
                    setCustomRefundAmount(null);
                  }}
                >
                  {sales.slice(0, 40).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.serial} · {formatMoney(s.total, settings.currency)}
                    </option>
                  ))}
                </Select>

                <Select
                  label="Medicine Line Item"
                  value={effectiveDrugId}
                  onChange={(e) => {
                    setSelectedDrugId(e.target.value);
                    setCustomRefundAmount(null);
                  }}
                >
                  {saleItems.map((it) => (
                    <option key={it.id} value={it.drugId}>
                      {it.drugName} (Sold: {it.quantity} {it.unit})
                    </option>
                  ))}
                </Select>

                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Return Qty"
                    type="number"
                    min="1"
                    step="1"
                    value={returnQty}
                    onChange={(e) => {
                      setReturnQty(e.target.value);
                      setCustomRefundAmount(null);
                    }}
                    required
                  />
                  <Input
                    label={`Refund (${settings.currency})`}
                    type="number"
                    min="0"
                    step="0.01"
                    value={refundAmount}
                    onChange={(e) => setCustomRefundAmount(e.target.value)}
                    required
                  />
                </div>

                <Input
                  label="Return Reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Damaged blister / Wrong strength / Returned unopened"
                  required
                />

                <label className="flex items-start gap-2 text-xs text-sky-200/80">
                  <input
                    type="checkbox"
                    checked={isManager ? restockShelf : false}
                    disabled={!isManager}
                    onChange={(e) => setRestockShelf(e.target.checked)}
                    className="mt-0.5 rounded border-[#1a4885]"
                  />
                  <span>
                    Restock returned units to active FEFO shelf
                    {!isManager && " (Manager approval required; logs as Quarantine/Damaged)"}
                  </span>
                </label>

                {error && (
                  <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                    {error}
                  </p>
                )}
                {success && (
                  <p className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-100">
                    {success}
                  </p>
                )}

                <Button type="submit" className="w-full" disabled={pending}>
                  <RotateCcw className="h-4 w-4" />
                  {pending ? "Recording..." : "Issue Credit Note"}
                </Button>
              </form>
            )}
          </Card>

          <Card>
            <div className="border-b border-[#11305c] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Credit Notes Ledger ({returns.length})
              </h2>
            </div>
            {returns.length === 0 ? (
              <EmptyState message="No sales returns recorded yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Credit Note</Th>
                    <Th>Original Sale</Th>
                    <Th>Medicine &amp; Qty</Th>
                    <Th>Refund</Th>
                    <Th>Disposition</Th>
                    <Th>Reason</Th>
                  </tr>
                </thead>
                <tbody>
                  {returns.map((r) => (
                    <tr key={r.id} className="hover:bg-[#0b254b]/60">
                      <Td className="font-mono text-xs font-semibold text-sky-50">
                        {r.creditNoteNo}
                      </Td>
                      <Td className="font-mono text-xs text-sky-300/75">
                        {r.saleSerial}
                      </Td>
                      <Td className="text-xs text-sky-100">
                        {r.drugName} × {r.quantity}
                      </Td>
                      <Td className="font-mono text-xs font-semibold text-rose-300 tabular-nums">
                        -{formatMoney(r.refundCents, settings.currency)}
                      </Td>
                      <Td>
                        <StatusText tone={r.restocked ? "success" : "warning"}>
                          {r.restocked ? "Restocked" : "Quarantined"}
                        </StatusText>
                      </Td>
                      <Td className="max-w-xs truncate text-xs text-sky-300/75">
                        {r.reason}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
              <input
                value={narcoticSearch}
                onChange={(e) => setNarcoticSearch(e.target.value)}
                placeholder="Search by medicine, patient NIC/ID, doctor SLMC reg no, prescription ref, or receipt..."
                className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-3 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400"
              />
            </div>
          </Card>

          <Card>
            {filteredControlled.length === 0 ? (
              <EmptyState message="No Schedule II / III controlled drug dispensings logged yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Timestamp</Th>
                    <Th>Sale Receipt</Th>
                    <Th>Controlled Medicine</Th>
                    <Th>Patient &amp; ID</Th>
                    <Th>Doctor SLMC &amp; Rx</Th>
                    <Th>Dispensed By</Th>
                  </tr>
                </thead>
                <tbody>
                  {filteredControlled.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#0b254b]/60">
                      <Td className="whitespace-nowrap font-mono text-xs text-sky-300/75">
                        {entry.createdAt.toLocaleString()}
                      </Td>
                      <Td className="font-mono text-xs text-brand-200">
                        {entry.saleSerial}
                      </Td>
                      <Td>
                        <p className="text-xs font-semibold text-sky-50">
                          {entry.drugName} ({entry.quantity} {entry.unit})
                        </p>
                        <p className="font-mono text-[10px] text-amber-300">
                          {entry.scheduleClass}
                        </p>
                      </Td>
                      <Td className="text-xs text-sky-100">
                        {entry.patientName} ·{" "}
                        <span className="font-mono text-sky-300/80">
                          {entry.patientIdNo}
                        </span>
                      </Td>
                      <Td className="font-mono text-xs text-sky-200">
                        {entry.doctorRegNo} · {entry.prescriptionRef}
                      </Td>
                      <Td className="text-xs text-sky-300/80">
                        {entry.dispensedByName}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
