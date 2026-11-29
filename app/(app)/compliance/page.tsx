"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  HeartPulse,
  Plus,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
  Truck,
  Users,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { PiiWatermarkBadge } from "@/components/security-overlays";
import { verifyAuditChain } from "@/lib/crypto-audit";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { generateNmraAdrDraft } from "@/lib/jarvis-nlp-ext";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import { SaleItemRecord } from "@/lib/pharmacy-types";
import {
  computeLoyaltyTierInfo,
  computePillboxAdherenceScore,
  generateChronicSubscriptionQueue,
} from "@/lib/pos-governance";
import {
  buildControlledRunningBalanceLedger,
  buildNmraGspComplianceRows,
  checkSelfRefundViolation,
} from "@/lib/security-forensics";
import { computeZeroPiiPrescriberTrends } from "@/lib/pos-governance";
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
    profile,
    user,
    sales,
    returns,
    stocks,
    drugs,
    drugsWithStock,
    controlledRegister,
    narcoticWastage,
    coldChainLogs,
    auditEvents,
    patientFamilies,
    loyaltyCustomers,
    deliveries,
    settings,
    fetchSaleItems,
    processSaleReturn,
    recordNarcoticWastage,
    savePatientFamily,
    createDeliveryDispatch,
    updateDeliveryDispatchStatus,
    recordCsvExport,
  } = usePharmacy();

  const [tab, setTab] = useState<
    "returns" | "narcotics" | "patients" | "deliveries" | "adr"
  >("returns");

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

  // Narcotic Register Search & Wastage Form
  const [narcoticSearch, setNarcoticSearch] = useState("");
  const [wasteDrugId, setWasteDrugId] = useState("");
  const [wasteBatchNo, setWasteBatchNo] = useState("");
  const [wasteQty, setWasteQty] = useState("1");
  const [wasteReason, setWasteReason] = useState("");
  const [wasteWitnessName, setWasteWitnessName] = useState("");
  const [wasteWitnessRegNo, setWasteWitnessRegNo] = useState("");

  // Patient Family Form
  const [householdName, setHouseholdName] = useState("");
  const [familyPhone, setFamilyPhone] = useState("");
  const [membersSummary, setMembersSummary] = useState("");
  const [sharedAllergies, setSharedAllergies] = useState("");
  const [chronicConditions, setChronicConditions] = useState("");

  // Delivery Dispatch Form
  const [delivSerial, setDelivSerial] = useState("");
  const [delivPatient, setDelivPatient] = useState("");
  const [delivPhone, setDelivPhone] = useState("");
  const [delivAddress, setDelivAddress] = useState("");
  const [delivRider, setDelivRider] = useState("");

  // Guided NMRA ADR Draft state
  const [adrDrugName, setAdrDrugName] = useState("");
  const [adrBatchNo, setAdrBatchNo] = useState("");
  const [adrAge, setAdrAge] = useState("Adult (45 yrs)");
  const [adrSeverity, setAdrSeverity] = useState<"MILD" | "MODERATE" | "SEVERE">("MODERATE");
  const [adrReaction, setAdrReaction] = useState("");
  const [adrDraftText, setAdrDraftText] = useState("");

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

  const controlledDrugs = useMemo(
    () =>
      drugsWithStock.filter(
        (d) =>
          d.isControlled ||
          d.scheduleClass === "CONTROLLED_S2" ||
          d.scheduleClass === "NARCOTIC_S3",
      ),
    [drugsWithStock],
  );

  const controlledLedger = useMemo(
    () =>
      buildControlledRunningBalanceLedger({
        controlledDrugs,
        stocks,
        controlledRegister,
        wastage: narcoticWastage,
      }),
    [controlledDrugs, stocks, controlledRegister, narcoticWastage],
  );

  const prescriberTrends = useMemo(
    () => computeZeroPiiPrescriberTrends(controlledRegister),
    [controlledRegister],
  );

  const subscriptionQueue = useMemo(
    () => generateChronicSubscriptionQueue(sales, drugs),
    [sales, drugs],
  );

  const selfRefundCheck = useMemo(
    () =>
      checkSelfRefundViolation(
        targetSale ?? undefined,
        profile?.uid || user?.uid || "",
        isManager,
      ),
    [targetSale, profile?.uid, user?.uid, isManager],
  );

  async function handleReturnSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);
    setSuccess(null);

    if (selfRefundCheck.blocked) {
      setError(selfRefundCheck.reason || "Self-refund blocked by Zero-Trust Policy.");
      return;
    }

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

  async function handleWastageSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);
    setSuccess(null);
    const chosenDrug =
      controlledDrugs.find((d) => d.id === (wasteDrugId || controlledDrugs[0]?.id)) ??
      drugsWithStock.find((d) => d.id === (wasteDrugId || drugsWithStock[0]?.id));
    if (!chosenDrug) {
      setError("Select a valid medicine.");
      return;
    }
    const qty = Number(wasteQty);
    if (!Number.isInteger(qty) || qty <= 0) {
      setError("Wastage quantity must be a positive whole number.");
      return;
    }
    if (!wasteWitnessName.trim() || !wasteWitnessRegNo.trim()) {
      setError("Dual-Witness name and license/SLMC registration number are mandatory.");
      return;
    }
    setPending(true);
    try {
      await recordNarcoticWastage({
        drugId: chosenDrug.id,
        drugName: chosenDrug.name,
        batchNo: wasteBatchNo.trim() || undefined,
        quantity: qty,
        reason: wasteReason.trim(),
        witnessName: wasteWitnessName.trim(),
        witnessRegNo: wasteWitnessRegNo.trim(),
      });
      setSuccess(`Dual-witness narcotic wastage recorded for ${chosenDrug.name}.`);
      setWasteBatchNo("");
      setWasteReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record wastage.");
    } finally {
      setPending(false);
    }
  }

  async function handleSaveFamily(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);
    setSuccess(null);
    setPending(true);
    try {
      await savePatientFamily({
        householdName: householdName.trim(),
        primaryPhone: familyPhone.trim(),
        membersSummary: membersSummary.trim(),
        sharedAllergies: sharedAllergies.trim() || undefined,
        chronicConditions: chronicConditions.trim() || undefined,
        adherenceScore: 96,
      });
      setSuccess(`Saved family care graph for ${householdName.trim()}.`);
      setHouseholdName("");
      setFamilyPhone("");
      setMembersSummary("");
      setSharedAllergies("");
      setChronicConditions("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save family graph.");
    } finally {
      setPending(false);
    }
  }

  async function handleCreateDelivery(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);
    setSuccess(null);
    setPending(true);
    try {
      await createDeliveryDispatch({
        saleSerial: delivSerial.trim() || sales[0]?.serial || "RX-LOCAL",
        patientName: delivPatient.trim(),
        patientPhone: delivPhone.trim(),
        address: delivAddress.trim(),
        riderName: delivRider.trim(),
      });
      setSuccess(`Courier dispatch created with 4-digit delivery OTP.`);
      setDelivPatient("");
      setDelivPhone("");
      setDelivAddress("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to dispatch delivery.");
    } finally {
      setPending(false);
    }
  }

  async function exportNmraGspInspectionCsv() {
    const chain = verifyAuditChain(auditEvents);
    const rows = buildNmraGspComplianceRows({
      controlledRegister,
      wastage: narcoticWastage,
      coldChainLogsCount: coldChainLogs.length,
      auditChainIntact: chain.intact,
    });
    downloadCsv(
      `raone-nmra-gsp-inspection-${new Date().toISOString().slice(0, 10)}.csv`,
      buildCsv(rows[0], rows.slice(1)),
    );
    await recordCsvExport("NMRA GSP Inspection Bundle", rows.length - 1);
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

  return (
    <>
      <PageHeader
        title="Clinical Governance, NMRA Narcotics & Patient Care"
        subtitle="Credit notes, statutory Schedule II/III running balances, family care graphs, chronic packs & courier OTP dispatch"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <PiiWatermarkBadge />
            <Button
              type="button"
              variant="secondary"
              onClick={() => void exportNmraGspInspectionCsv()}
            >
              <ClipboardCheck className="h-4 w-4 text-emerald-300" />
              NMRA GSP Inspection Export
            </Button>
            {tab === "returns" && (
              <Button
                type="button"
                variant="secondary"
                disabled={returns.length === 0}
                onClick={() => void exportReturnsCsv()}
              >
                <FileSpreadsheet className="h-4 w-4" />
                Export Credit Notes
              </Button>
            )}
          </div>
        }
      />

      <Card className="mb-5 p-2">
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
          {(
            [
              ["returns", `Returns (${returns.length})`, RotateCcw],
              ["narcotics", `NMRA S2/S3 (${controlledRegister.length})`, ShieldAlert],
              ["patients", `Families & Chronic (${patientFamilies.length})`, Users],
              ["deliveries", `Deliveries (${deliveries.length})`, Truck],
              ["adr", "NMRA ADR Draft", HeartPulse],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setError(null);
                setSuccess(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                tab === key
                  ? "bg-brand-600 text-white shadow-xs"
                  : "text-sky-200/80 hover:bg-[#0b254b] hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </Card>

      {error && (
        <p className="mb-4 rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}
      {success && (
        <p className="mb-4 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-100">
          {success}
        </p>
      )}

      {tab === "returns" && (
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

                {selfRefundCheck.blocked && (
                  <p className="rounded-lg border border-rose-400/45 bg-rose-500/15 p-2.5 text-xs text-rose-100">
                    {selfRefundCheck.reason}
                  </p>
                )}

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
      )}

      {tab === "narcotics" && (
        <div className="space-y-6">
          {/* Running Balance Ledger + Zero-PII Prescriber Trends */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <div className="border-b border-[#11305c] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-sky-50">
                  Controlled Drug Running Balance Ledger
                </h2>
              </div>
              {controlledLedger.length === 0 ? (
                <EmptyState message="No Schedule II / III drugs configured in catalog." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Medicine</Th>
                      <Th>Received</Th>
                      <Th>Dispensed</Th>
                      <Th>Wasted</Th>
                      <Th className="text-right">Closing</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {controlledLedger.map((row) => (
                      <tr key={row.drugId}>
                        <Td className="text-xs font-medium text-sky-50">{row.drugName}</Td>
                        <Td className="font-mono text-xs tabular-nums">{row.receivedTotal}</Td>
                        <Td className="font-mono text-xs text-amber-200 tabular-nums">
                          {row.dispensedTotal}
                        </Td>
                        <Td className="font-mono text-xs text-rose-300 tabular-nums">
                          {row.wastedTotal}
                        </Td>
                        <Td className="text-right font-mono text-xs font-semibold text-brand-200 tabular-nums">
                          {row.closingBalance}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            {/* Dual-Witness Narcotic Wastage Form */}
            <Card className="space-y-3 p-5">
              <div className="border-b border-[#11305c] pb-2.5">
                <h2 className="text-sm font-semibold text-sky-50">
                  Dual-Witness Narcotic Wastage &amp; Destruction Log
                </h2>
              </div>
              <form onSubmit={handleWastageSubmit} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="Controlled Medicine"
                    value={wasteDrugId || controlledDrugs[0]?.id || drugsWithStock[0]?.id || ""}
                    onChange={(e) => setWasteDrugId(e.target.value)}
                  >
                    {(controlledDrugs.length > 0 ? controlledDrugs : drugsWithStock).map(
                      (d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ),
                    )}
                  </Select>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      label="Batch No"
                      value={wasteBatchNo}
                      onChange={(e) => setWasteBatchNo(e.target.value)}
                      placeholder="LOT-S3"
                    />
                    <Input
                      label="Wasted Qty"
                      type="number"
                      min="1"
                      value={wasteQty}
                      onChange={(e) => setWasteQty(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Witness Pharmacist Name"
                    value={wasteWitnessName}
                    onChange={(e) => setWasteWitnessName(e.target.value)}
                    placeholder="Dr. K. Perera"
                    required
                  />
                  <Input
                    label="Witness License / SLMC Reg"
                    value={wasteWitnessRegNo}
                    onChange={(e) => setWasteWitnessRegNo(e.target.value)}
                    placeholder="SLMC-24100"
                    required
                  />
                </div>
                <Input
                  label="Destruction Reason"
                  value={wasteReason}
                  onChange={(e) => setWasteReason(e.target.value)}
                  placeholder="Broken ampoule / Expired Schedule III destruction"
                  required
                />
                <Button type="submit" disabled={pending}>
                  <Plus className="h-4 w-4" />
                  Record Immutable Wastage Entry
                </Button>
              </form>
            </Card>
          </div>

          {/* Zero-PII Prescriber Trends */}
          {prescriberTrends.length > 0 && (
            <Card className="p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-sky-300/80">
                Zero-PII Prescriber Dispensing Trends (Stock Planning Only)
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {prescriberTrends.slice(0, 6).map((t) => (
                  <div
                    key={t.doctorRegNo}
                    className="rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs"
                  >
                    <p className="font-mono font-semibold text-brand-200">
                      {t.doctorRegNo} · {t.totalDispenses} Rx
                    </p>
                    <p className="mt-1 text-sky-200/80">
                      {t.topMedicines.join(", ")}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Narcotic Wastage History */}
          {narcoticWastage.length > 0 && (
            <Card>
              <div className="border-b border-[#11305c] px-5 py-3.5">
                <h2 className="text-sm font-semibold text-sky-50">
                  Recorded Narcotic Wastage Log ({narcoticWastage.length})
                </h2>
              </div>
              <Table>
                <thead>
                  <tr>
                    <Th>Timestamp</Th>
                    <Th>Medicine &amp; Qty</Th>
                    <Th>Witness</Th>
                    <Th>Reason</Th>
                    <Th>Logged By</Th>
                  </tr>
                </thead>
                <tbody>
                  {narcoticWastage.map((w) => (
                    <tr key={w.id}>
                      <Td className="font-mono text-xs text-sky-300/75">
                        {w.createdAt.toLocaleString()}
                      </Td>
                      <Td className="text-xs font-medium text-sky-50">
                        {w.drugName} × {w.quantity} {w.batchNo ? `(${w.batchNo})` : ""}
                      </Td>
                      <Td className="text-xs text-amber-200">
                        {w.witnessName} ({w.witnessRegNo})
                      </Td>
                      <Td className="text-xs text-sky-200/80">{w.reason}</Td>
                      <Td className="text-xs text-sky-300/75">{w.recordedByName}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}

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

      {tab === "patients" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
            <Card className="h-fit space-y-4 p-5">
              <div className="border-b border-[#11305c] pb-3">
                <h2 className="text-sm font-semibold text-sky-50">
                  Register Patient Family Care Graph
                </h2>
              </div>
              <form onSubmit={handleSaveFamily} className="space-y-3">
                <Input
                  label="Household Name"
                  value={householdName}
                  onChange={(e) => setHouseholdName(e.target.value)}
                  placeholder="Perera Family"
                  required
                />
                <Input
                  label="Primary Phone"
                  value={familyPhone}
                  onChange={(e) => setFamilyPhone(e.target.value)}
                  placeholder="+94 77 123 4567"
                  required
                />
                <Input
                  label="Family Members"
                  value={membersSummary}
                  onChange={(e) => setMembersSummary(e.target.value)}
                  placeholder="Nimal (Father), Sita (Mother), Kasun (Child)"
                  required
                />
                <Input
                  label="Shared / Hereditary Allergies (comma-separated)"
                  value={sharedAllergies}
                  onChange={(e) => setSharedAllergies(e.target.value)}
                  placeholder="Penicillin, Sulfa, NSAID"
                />
                <Input
                  label="Chronic Conditions"
                  value={chronicConditions}
                  onChange={(e) => setChronicConditions(e.target.value)}
                  placeholder="Type 2 Diabetes, Hypertension"
                />
                <Button type="submit" className="w-full" disabled={pending}>
                  <Plus className="h-4 w-4" />
                  Save Family Graph
                </Button>
              </form>
            </Card>

            <div className="space-y-6">
              <Card>
                <div className="border-b border-[#11305c] px-5 py-3.5">
                  <h2 className="text-sm font-semibold text-sky-50">
                    Patient Family Graphs ({patientFamilies.length})
                  </h2>
                </div>
                {patientFamilies.length === 0 ? (
                  <EmptyState message="No family care graphs linked yet." />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Household</Th>
                        <Th>Members</Th>
                        <Th>Allergies &amp; Conditions</Th>
                        <Th className="text-right">Adherence</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {patientFamilies.map((f) => {
                        const score = computePillboxAdherenceScore(
                          6,
                          Math.round(((f.adherenceScore ?? 92) / 100) * 6),
                        );
                        return (
                          <tr key={f.id}>
                            <Td>
                              <p className="text-xs font-semibold text-sky-50">
                                {f.householdName}
                              </p>
                              <p className="font-mono text-[11px] text-sky-300/75">
                                {f.primaryPhone}
                              </p>
                            </Td>
                            <Td className="text-xs text-sky-200/80">{f.membersSummary}</Td>
                            <Td className="text-xs text-rose-200">
                              {f.sharedAllergies || "None"}
                              {f.chronicConditions ? ` · ${f.chronicConditions}` : ""}
                            </Td>
                            <Td className="text-right font-mono text-xs font-semibold text-emerald-300">
                              {score}%
                            </Td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </Card>

              {/* Tiered Loyalty + Chronic Subscription Queue */}
              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <div className="border-b border-[#11305c] px-5 py-3.5">
                    <h2 className="text-sm font-semibold text-sky-50">
                      Tiered Loyalty Members ({loyaltyCustomers.length})
                    </h2>
                  </div>
                  {loyaltyCustomers.length === 0 ? (
                    <EmptyState message="No loyalty accounts registered yet." />
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <Th>Patient</Th>
                          <Th>Tier &amp; Perk</Th>
                          <Th className="text-right">Points</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {loyaltyCustomers.map((c) => {
                          const info = computeLoyaltyTierInfo(c);
                          return (
                            <tr key={c.id}>
                              <Td>
                                <p className="text-xs font-medium text-sky-50">{c.name}</p>
                                <p className="font-mono text-[11px] text-sky-300/75">
                                  {c.phone}
                                </p>
                              </Td>
                              <Td className="text-xs font-mono text-brand-200">
                                {info.tier} ({info.tierDiscountPct}% tier perk)
                              </Td>
                              <Td className="text-right font-mono text-xs font-semibold text-emerald-300">
                                {c.points}
                              </Td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </Table>
                  )}
                </Card>

                <Card>
                  <div className="border-b border-[#11305c] px-5 py-3.5">
                    <h2 className="text-sm font-semibold text-sky-50">
                      Monthly Chronic Auto-Pack Queue ({subscriptionQueue.length})
                    </h2>
                  </div>
                  {subscriptionQueue.length === 0 ? (
                    <EmptyState message="Chronic medication pack candidates populate automatically after chronic sales." />
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <Th>Patient</Th>
                          <Th>Regimen</Th>
                          <Th className="text-right">Status</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {subscriptionQueue.map((sub) => (
                          <tr key={sub.id}>
                            <Td className="text-xs font-medium text-sky-50">
                              {sub.patientName}
                            </Td>
                            <Td className="text-xs text-sky-200/80">{sub.regimenSummary}</Td>
                            <Td className="text-right">
                              <StatusText tone={sub.status === "DUE" ? "warning" : "success"}>
                                {sub.status}
                              </StatusText>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "deliveries" && (
        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          <Card className="h-fit space-y-4 p-5">
            <div className="border-b border-[#11305c] pb-3">
              <h2 className="text-sm font-semibold text-sky-50">
                Dispatch Courier Delivery (OTP Verification)
              </h2>
            </div>
            <form onSubmit={handleCreateDelivery} className="space-y-3">
              <Input
                label="Sale Receipt Serial"
                value={delivSerial}
                onChange={(e) => setDelivSerial(e.target.value)}
                placeholder={sales[0]?.serial || "RX-2026-0001"}
              />
              <Input
                label="Patient Name"
                value={delivPatient}
                onChange={(e) => setDelivPatient(e.target.value)}
                required
              />
              <Input
                label="Patient Phone"
                value={delivPhone}
                onChange={(e) => setDelivPhone(e.target.value)}
                required
              />
              <Input
                label="Delivery Address"
                value={delivAddress}
                onChange={(e) => setDelivAddress(e.target.value)}
                required
              />
              <Input
                label="Assigned Rider Name"
                value={delivRider}
                onChange={(e) => setDelivRider(e.target.value)}
                placeholder="Saman Rider #2"
                required
              />
              <Button type="submit" className="w-full" disabled={pending}>
                <Truck className="h-4 w-4" />
                Dispatch Parcel
              </Button>
            </form>
          </Card>

          <Card>
            <div className="border-b border-[#11305c] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Active Home Deliveries &amp; Cold-Chain Courier Status ({deliveries.length})
              </h2>
            </div>
            {deliveries.length === 0 ? (
              <EmptyState message="No home deliveries dispatched yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Receipt &amp; Patient</Th>
                    <Th>Address</Th>
                    <Th>Rider</Th>
                    <Th>OTP</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Action</Th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((del) => (
                    <tr key={del.id}>
                      <Td>
                        <p className="font-mono text-xs text-brand-200">{del.saleSerial}</p>
                        <p className="text-xs text-sky-50">{del.patientName}</p>
                      </Td>
                      <Td className="text-xs text-sky-200/80">{del.address}</Td>
                      <Td className="text-xs text-sky-200">{del.riderName}</Td>
                      <Td className="font-mono text-xs font-semibold text-amber-300">
                        {del.otpCode}
                      </Td>
                      <Td>
                        <StatusText
                          tone={
                            del.status === "DELIVERED"
                              ? "success"
                              : del.status === "DISPATCHED"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {del.status}
                        </StatusText>
                      </Td>
                      <Td className="text-right">
                        {del.status !== "DELIVERED" && del.status !== "CANCELLED" && (
                          <button
                            type="button"
                            onClick={() =>
                              void updateDeliveryDispatchStatus(
                                del.id,
                                del.saleSerial,
                                del.status === "PENDING" ? "DISPATCHED" : "DELIVERED",
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/15"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {del.status === "PENDING" ? "Send Rider" : "Confirm Delivered"}
                          </button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}

      {tab === "adr" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-3 p-5">
            <div className="border-b border-[#11305c] pb-2.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Guided NMRA Adverse Drug Reaction (ADR) Intake Draft
              </h2>
            </div>
            <Input
              label="Suspected Medicine"
              value={adrDrugName}
              onChange={(e) => setAdrDrugName(e.target.value)}
              placeholder={drugs[0]?.name || "Amoxicillin 500mg"}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Batch Number"
                value={adrBatchNo}
                onChange={(e) => setAdrBatchNo(e.target.value)}
                placeholder="LOT-2026-01"
              />
              <Input
                label="Patient Age Group"
                value={adrAge}
                onChange={(e) => setAdrAge(e.target.value)}
              />
            </div>
            <Select
              label="Severity Classification"
              value={adrSeverity}
              onChange={(e) =>
                setAdrSeverity(e.target.value as "MILD" | "MODERATE" | "SEVERE")
              }
            >
              <option value="MILD">MILD</option>
              <option value="MODERATE">MODERATE</option>
              <option value="SEVERE">SEVERE</option>
            </Select>
            <textarea
              rows={3}
              value={adrReaction}
              onChange={(e) => setAdrReaction(e.target.value)}
              placeholder="Describe observed skin rash, GI distress, anaphylaxis symptoms..."
              className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 text-xs text-sky-50 outline-none focus:border-brand-400"
            />
            <Button
              type="button"
              onClick={() =>
                setAdrDraftText(
                  generateNmraAdrDraft({
                    drugName: adrDrugName || drugs[0]?.name || "Suspected Medicine",
                    batchNo: adrBatchNo,
                    patientAge: adrAge,
                    reactionSummary: adrReaction || "Observed adverse reaction reported.",
                    severity: adrSeverity,
                    reporterName: profile
                      ? `${profile.firstName} ${profile.lastName}`
                      : "Duty Pharmacist",
                  }),
                )
              }
            >
              <HeartPulse className="h-4 w-4" />
              Generate NMRA ADR Form Draft
            </Button>
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="text-sm font-semibold text-sky-50">
              Generated Pharmacovigilance Report Draft
            </h2>
            <pre className="min-h-[220px] whitespace-pre-wrap rounded-lg border border-[#14396b] bg-[#04142b] p-4 font-mono text-xs text-sky-100">
              {adrDraftText ||
                "Fill in the ADR details on the left and click Generate NMRA ADR Form Draft."}
            </pre>
          </Card>
        </div>
      )}
    </>
  );
}
