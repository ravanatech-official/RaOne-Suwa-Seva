"use client";

import { useCallback, useMemo, useState } from "react";
import {
  ArrowRightLeft,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  DollarSign,
  FileSpreadsheet,
  Plus,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import { ShiftRecord } from "@/lib/pharmacy-types";
import { checkSafeDropThreshold, computeSupplierApAging } from "@/lib/pos-governance";
import { checkPharmacistOnDutyGate } from "@/lib/security-forensics";
import {
  computeHourlyTrafficAndShiftPlan,
  computeInTransitEscrowSummary,
} from "@/lib/supply-chain-intelligence";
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

export default function OperationsPage() {
  const {
    isAuthorized,
    isManager,
    profile,
    user,
    shifts,
    sales,
    branches,
    stockTransfers,
    drugs,
    suppliers,
    purchaseOrders,
    pettyExpenses,
    activeBranchId,
    settings,
    openCashierShift,
    closeCashierShift,
    approveCashierShift,
    saveBranch,
    createStockTransfer,
    completeStockTransfer,
    recordPettyExpense,
    recordCsvExport,
  } = usePharmacy();

  const [tab, setTab] = useState<"shifts" | "branches" | "petty" | "planning">("shifts");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Shift state
  const [openingFloat, setOpeningFloat] = useState("100.00");
  const [shiftBranchId, setShiftBranchId] = useState(
    activeBranchId !== "ALL" ? activeBranchId : (branches[0]?.id ?? "branch_main"),
  );
  const [openNotes, setOpenNotes] = useState("");
  const [actualCash, setActualCash] = useState("");
  const [closeNotes, setCloseNotes] = useState("");

  // Branch form
  const [branchCode, setBranchCode] = useState("");
  const [branchName, setBranchName] = useState("");
  const [branchCity, setBranchCity] = useState("");
  const [branchPhone, setBranchPhone] = useState("");

  // Stock Transfer form
  const [fromBranchId, setFromBranchId] = useState(branches[0]?.id ?? "branch_main");
  const [toBranchId, setToBranchId] = useState(branches[1]?.id ?? branches[0]?.id ?? "branch_main");
  const [transferDrugId, setTransferDrugId] = useState(drugs[0]?.id ?? "");
  const [transferQty, setTransferQty] = useState("10");
  const [transferNotes, setTransferNotes] = useState("");

  // Petty Cash Expense form
  const [expCategory, setExpCategory] = useState("Utilities & Packaging");
  const [expDesc, setExpDesc] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expVoucher, setExpVoucher] = useState("");

  const selfUid = profile?.uid || user?.uid;
  const myOpenShift = useMemo(
    () => shifts.find((s) => s.status === "OPEN" && s.cashierUid === selfUid) ?? null,
    [shifts, selfUid],
  );

  const pharmacistGate = useMemo(() => checkPharmacistOnDutyGate(shifts), [shifts]);
  const escrowSummary = useMemo(
    () => computeInTransitEscrowSummary(stockTransfers),
    [stockTransfers],
  );
  const apAging = useMemo(
    () => computeSupplierApAging(purchaseOrders, suppliers),
    [purchaseOrders, suppliers],
  );
  const hourlyTraffic = useMemo(() => computeHourlyTrafficAndShiftPlan(sales), [sales]);

  const computeLiveExpectedCashCents = useCallback(
    (shift: ShiftRecord): number => {
      const startMs = shift.openedAt.getTime();
      const cashReceived = sales
        .filter((s) => {
          if (s.paymentMethod !== "CASH") return false;
          if (s.createdAt.getTime() < startMs) return false;
          if (shift.branchId && s.branchId && s.branchId !== shift.branchId) return false;
          return true;
        })
        .reduce(
          (sum, s) => sum + Math.max(0, Math.min(s.paid, Math.max(0, s.total - s.discount))),
          0,
        );
      return shift.openingFloatCents + cashReceived;
    },
    [sales],
  );

  const safeDropStatus = useMemo(() => {
    if (!myOpenShift) return null;
    return checkSafeDropThreshold(
      computeLiveExpectedCashCents(myOpenShift),
      myOpenShift.safeDropTotalCents ?? 0,
      settings.safeDropThresholdCents ?? 25000,
    );
  }, [myOpenShift, settings.safeDropThresholdCents, computeLiveExpectedCashCents]);

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);
    let floatCents: number;
    try {
      floatCents = toCents(openingFloat);
    } catch {
      setError("Enter a valid non-negative opening cash float.");
      return;
    }
    setPending(true);
    try {
      await openCashierShift(floatCents, shiftBranchId, openNotes.trim() || undefined);
      setOpenNotes("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open shift.");
    } finally {
      setPending(false);
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!myOpenShift) return;
    setError(null);
    let countedCents: number;
    try {
      countedCents = toCents(actualCash);
    } catch {
      setError("Enter the physical drawer cash count.");
      return;
    }
    const expectedCents = computeLiveExpectedCashCents(myOpenShift);
    setPending(true);
    try {
      await closeCashierShift(
        myOpenShift,
        expectedCents,
        countedCents,
        closeNotes.trim() || undefined,
      );
      setActualCash("");
      setCloseNotes("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not close shift.");
    } finally {
      setPending(false);
    }
  }

  async function handleCreateBranch(e: React.FormEvent) {
    e.preventDefault();
    if (!isManager) return;
    setError(null);
    setPending(true);
    try {
      await saveBranch({
        code: branchCode.trim(),
        name: branchName.trim(),
        city: branchCity.trim() || undefined,
        phone: branchPhone.trim() || undefined,
        active: true,
      });
      setBranchCode("");
      setBranchName("");
      setBranchCity("");
      setBranchPhone("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create branch.");
    } finally {
      setPending(false);
    }
  }

  async function handleCreateTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!isManager) return;
    setError(null);
    const fromB = branches.find((b) => b.id === fromBranchId);
    const toB = branches.find((b) => b.id === toBranchId);
    const drug = drugs.find((d) => d.id === transferDrugId) ?? drugs[0];
    const qty = Number(transferQty);
    if (!fromB || !toB || !drug || !Number.isInteger(qty) || qty <= 0) {
      setError("Select valid source/destination branches, medicine, and positive quantity.");
      return;
    }
    if (fromB.id === toB.id) {
      setError("Source and destination branches must be different.");
      return;
    }
    setPending(true);
    try {
      await createStockTransfer({
        fromBranch: fromB,
        toBranch: toB,
        drug,
        quantity: qty,
        notes: transferNotes.trim() || undefined,
      });
      setTransferNotes("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create stock transfer.");
    } finally {
      setPending(false);
    }
  }

  async function handleRecordExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);
    let amtCents: number;
    try {
      amtCents = toCents(expAmount);
      if (amtCents <= 0) throw new Error("zero");
    } catch {
      setError("Enter a positive expense amount.");
      return;
    }
    setPending(true);
    try {
      await recordPettyExpense({
        category: expCategory.trim(),
        description: expDesc.trim(),
        amountCents: amtCents,
        voucherRef: expVoucher.trim() || undefined,
        branchId: activeBranchId !== "ALL" ? activeBranchId : branches[0]?.id,
      });
      setExpDesc("");
      setExpAmount("");
      setExpVoucher("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record petty expense.");
    } finally {
      setPending(false);
    }
  }

  async function exportShiftsCsv() {
    const headers = [
      "Cashier",
      "Status",
      `Opening Float (${settings.currency})`,
      `Expected Cash (${settings.currency})`,
      `Actual Cash (${settings.currency})`,
      `Variance (${settings.currency})`,
      "Opened At",
      "Closed At",
      "Approved By",
    ];
    const rows = shifts.map((s) => [
      s.cashierName,
      s.status,
      fromCents(s.openingFloatCents).toFixed(2),
      fromCents(
        s.status === "OPEN" ? computeLiveExpectedCashCents(s) : s.expectedCashCents,
      ).toFixed(2),
      s.actualCashCents !== undefined ? fromCents(s.actualCashCents).toFixed(2) : "",
      s.varianceCents !== undefined ? fromCents(s.varianceCents).toFixed(2) : "",
      s.openedAt.toISOString(),
      s.closedAt ? s.closedAt.toISOString() : "",
      s.managerApprovedBy || "",
    ]);
    downloadCsv(
      `raone-shifts-${new Date().toISOString().slice(0, 10)}.csv`,
      buildCsv(headers, rows),
    );
    await recordCsvExport("Cashier Shifts", shifts.length);
  }

  return (
    <>
      <PageHeader
        title="Shift Handover & Multi-Branch Operations"
        subtitle="Cash drawer reconciliation, Pharmacist-on-Duty license gate, petty cash ledger, AP aging & inter-branch escrow"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <StatusText tone={pharmacistGate.verified ? "success" : "warning"}>
              {pharmacistGate.verified
                ? `Duty License Verified (${pharmacistGate.activeLicenseNo})`
                : pharmacistGate.cashierName
                  ? `Open Shift (${pharmacistGate.cashierName}) · Add License Ref`
                  : "No Open Pharmacist Shift"}
            </StatusText>
            <Button
              type="button"
              variant="secondary"
              disabled={shifts.length === 0}
              onClick={() => void exportShiftsCsv()}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export Shifts CSV
            </Button>
          </div>
        }
      />

      <Card className="mb-5 p-2">
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {(
            [
              ["shifts", `Cashier Shifts (${shifts.length})`, DollarSign],
              [
                "branches",
                `Branches (${branches.length}) & Transfers (${escrowSummary.pendingCount})`,
                Building2,
              ],
              ["petty", `Petty Cash (${pettyExpenses.length})`, Receipt],
              ["planning", "AP Aging & Shift Planner", CalendarClock],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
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

      {tab === "shifts" && (
        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          <Card className="h-fit p-5">
            {myOpenShift ? (
              <form onSubmit={handleCloseShift} className="space-y-4">
                <div className="flex items-center justify-between border-b border-[#14396b] pb-3">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-brand-400" />
                    <h2 className="text-sm font-semibold text-sky-50">
                      Active Drawer Shift
                    </h2>
                  </div>
                  <StatusText tone="success">OPEN</StatusText>
                </div>

                <dl className="space-y-2 rounded-lg border border-[#14396b] bg-[#04142b] p-3 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-sky-300/75">Opened At</dt>
                    <dd className="font-mono text-sky-100">
                      {myOpenShift.openedAt.toLocaleTimeString()}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-sky-300/75">Opening Float</dt>
                    <dd className="font-mono text-sky-100 tabular-nums">
                      {formatMoney(myOpenShift.openingFloatCents, settings.currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-sky-300/75">Live Expected Drawer Cash</dt>
                    <dd className="font-mono font-semibold text-brand-200 tabular-nums">
                      {formatMoney(
                        computeLiveExpectedCashCents(myOpenShift),
                        settings.currency,
                      )}
                    </dd>
                  </div>
                </dl>

                {safeDropStatus?.dropRecommended && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-400/45 bg-amber-500/15 p-3 text-xs text-amber-100">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <span>
                      <strong>Safe-Drop Alert:</strong> Drawer exceeds threshold. Transfer{" "}
                      {formatMoney(safeDropStatus.suggestedSkimCents, settings.currency)} to main safe.
                    </span>
                  </div>
                )}

                <Input
                  label={`Counted Drawer Cash (${settings.currency})`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={actualCash}
                  onChange={(e) => setActualCash(e.target.value)}
                  required
                />
                <Input
                  label="Closing Handover Notes"
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="Optional till variance explanation"
                />

                <Button type="submit" className="w-full" disabled={pending}>
                  <CheckCircle2 className="h-4 w-4" />
                  {pending ? "Closing..." : "Close Shift & Reconcile"}
                </Button>
              </form>
            ) : (
              <form onSubmit={handleOpenShift} className="space-y-4">
                <div className="flex items-center gap-2 border-b border-[#14396b] pb-3">
                  <DollarSign className="h-4 w-4 text-brand-400" />
                  <h2 className="text-sm font-semibold text-sky-50">
                    Open Cashier Shift
                  </h2>
                </div>

                {branches.length > 0 && (
                  <Select
                    label="Terminal Branch"
                    value={shiftBranchId}
                    onChange={(e) => setShiftBranchId(e.target.value)}
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} · {b.name}
                      </option>
                    ))}
                  </Select>
                )}

                <Input
                  label={`Opening Cash Float (${settings.currency})`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  required
                />
                <Input
                  label="Shift Notes / Pharmacist License Ref"
                  value={openNotes}
                  onChange={(e) => setOpenNotes(e.target.value)}
                  placeholder="Morning counter #1 · SLMC/Pharm Ref"
                />
                <Button type="submit" className="w-full" disabled={pending}>
                  <Plus className="h-4 w-4" />
                  {pending ? "Opening..." : "Open Drawer Shift"}
                </Button>
              </form>
            )}
          </Card>

          <Card>
            <div className="border-b border-[#11305c] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Shift Reconciliation History ({shifts.length})
              </h2>
            </div>
            {shifts.length === 0 ? (
              <EmptyState message="No cashier shifts logged yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Cashier</Th>
                    <Th>Float</Th>
                    <Th>Expected Cash</Th>
                    <Th>Actual / Variance</Th>
                    <Th>Status</Th>
                    {isManager && <Th className="text-right">Approval</Th>}
                  </tr>
                </thead>
                <tbody>
                  {shifts.map((s) => {
                    const liveExpected =
                      s.status === "OPEN"
                        ? computeLiveExpectedCashCents(s)
                        : s.expectedCashCents;
                    return (
                      <tr key={s.id} className="hover:bg-[#0b254b]/60">
                        <Td>
                          <p className="text-xs font-medium text-sky-50">
                            {s.cashierName}
                          </p>
                          <p className="text-[11px] text-sky-300/70">
                            {s.openedAt.toLocaleString()}
                          </p>
                        </Td>
                        <Td className="font-mono text-xs tabular-nums">
                          {formatMoney(s.openingFloatCents, settings.currency)}
                        </Td>
                        <Td className="font-mono text-xs text-brand-200 tabular-nums">
                          {formatMoney(liveExpected, settings.currency)}
                        </Td>
                        <Td className="font-mono text-xs tabular-nums">
                          {s.actualCashCents !== undefined ? (
                            <span>
                              {formatMoney(s.actualCashCents, settings.currency)} (
                              <span
                                className={
                                  (s.varianceCents ?? 0) === 0
                                    ? "text-emerald-300"
                                    : "text-amber-300"
                                }
                              >
                                {(s.varianceCents ?? 0) >= 0 ? "+" : ""}
                                {formatMoney(s.varianceCents ?? 0, settings.currency)}
                              </span>
                              )
                            </span>
                          ) : (
                            "—"
                          )}
                        </Td>
                        <Td>
                          <StatusText
                            tone={
                              s.status === "APPROVED"
                                ? "success"
                                : s.status === "CLOSED"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {s.status}
                          </StatusText>
                        </Td>
                        {isManager && (
                          <Td className="text-right">
                            {s.status === "CLOSED" ? (
                              <button
                                type="button"
                                onClick={() => void approveCashierShift(s)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/15"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Approve
                              </button>
                            ) : s.managerApprovedBy ? (
                              <span className="text-[11px] text-sky-300/70">
                                {s.managerApprovedBy}
                              </span>
                            ) : (
                              "—"
                            )}
                          </Td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}

      {tab === "branches" && (
        <div className="space-y-6">
          <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="text-xs text-sky-200/85">
              <strong className="text-sky-50">In-Transit Stock Escrow:</strong>{" "}
              {escrowSummary.pendingCount} active transfer(s) holding{" "}
              <span className="font-mono font-semibold text-amber-300">
                {escrowSummary.inTransitUnits}
              </span>{" "}
              unit(s) in transit.
            </div>
            <StatusText tone={escrowSummary.pendingCount > 0 ? "warning" : "success"}>
              {escrowSummary.pendingCount > 0 ? "Escrow Active" : "All Settled"}
            </StatusText>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Branch Management */}
            <Card className="space-y-4 p-5">
              <div className="flex items-center gap-2 border-b border-[#14396b] pb-3">
                <Building2 className="h-4 w-4 text-brand-400" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Registered Pharmacy Branches ({branches.length})
                </h2>
              </div>

              <div className="space-y-2">
                {branches.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-lg border border-[#14396b] bg-[#04142b] px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-sky-50">
                        <span className="font-mono text-brand-300">{b.code}</span> · {b.name}
                      </p>
                      <p className="text-sky-300/70">
                        {[b.city, b.phone].filter(Boolean).join(" · ") || "Active location"}
                      </p>
                    </div>
                    <StatusText tone={b.active ? "success" : "neutral"}>
                      {b.active ? "Active" : "Inactive"}
                    </StatusText>
                  </div>
                ))}
              </div>

              {isManager && (
                <form
                  onSubmit={handleCreateBranch}
                  className="space-y-3 border-t border-[#14396b] pt-4"
                >
                  <p className="text-xs font-semibold text-sky-200">
                    Register New Pharmacy Branch
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <Input
                      label="Branch Code"
                      value={branchCode}
                      onChange={(e) => setBranchCode(e.target.value)}
                      placeholder="e.g. KANDY-03"
                      required
                    />
                    <Input
                      label="Branch Name"
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      placeholder="Kandy City Dispensary"
                      required
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <Input
                      label="City"
                      value={branchCity}
                      onChange={(e) => setBranchCity(e.target.value)}
                      placeholder="Kandy"
                    />
                    <Input
                      label="Phone"
                      value={branchPhone}
                      onChange={(e) => setBranchPhone(e.target.value)}
                      placeholder="+94 81 200 1000"
                    />
                  </div>
                  <Button type="submit" disabled={pending}>
                    <Plus className="h-4 w-4" />
                    Add Branch
                  </Button>
                </form>
              )}
            </Card>

            {/* Stock Transfer Note Creation */}
            <Card className="space-y-4 p-5">
              <div className="flex items-center gap-2 border-b border-[#14396b] pb-3">
                <ArrowRightLeft className="h-4 w-4 text-brand-400" />
                <h2 className="text-sm font-semibold text-sky-50">
                  Initiate Inter-Branch Stock Transfer (STN)
                </h2>
              </div>

              {!isManager ? (
                <p className="text-xs text-sky-300/75">
                  Only Pharmacy Managers can authorize inter-branch inventory transfers.
                </p>
              ) : branches.length < 2 || drugs.length === 0 ? (
                <p className="text-xs text-sky-300/75">
                  At least 2 branches and 1 medicine are required to transfer stock.
                </p>
              ) : (
                <form onSubmit={handleCreateTransfer} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Select
                      label="From Branch"
                      value={fromBranchId}
                      onChange={(e) => setFromBranchId(e.target.value)}
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.code} · {b.name}
                        </option>
                      ))}
                    </Select>
                    <Select
                      label="To Branch"
                      value={toBranchId}
                      onChange={(e) => setToBranchId(e.target.value)}
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.code} · {b.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="grid grid-cols-[1fr_110px] gap-3">
                    <Select
                      label="Medicine"
                      value={transferDrugId || drugs[0]?.id || ""}
                      onChange={(e) => setTransferDrugId(e.target.value)}
                    >
                      {drugs.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </Select>
                    <Input
                      label="Quantity"
                      type="number"
                      min="1"
                      step="1"
                      value={transferQty}
                      onChange={(e) => setTransferQty(e.target.value)}
                      required
                    />
                  </div>
                  <Input
                    label="Transfer Notes (optional)"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    placeholder="Urgent stock rebalance"
                  />
                  <Button type="submit" disabled={pending}>
                    <ArrowRightLeft className="h-4 w-4" />
                    Create Stock Transfer Note
                  </Button>
                </form>
              )}
            </Card>
          </div>

          <Card>
            <div className="border-b border-[#11305c] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Stock Transfer Notes ({stockTransfers.length})
              </h2>
            </div>
            {stockTransfers.length === 0 ? (
              <EmptyState message="No inter-branch stock transfers initiated yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Medicine &amp; Qty</Th>
                    <Th>Route</Th>
                    <Th>Status</Th>
                    <Th>Created By</Th>
                    {isManager && <Th className="text-right">Action</Th>}
                  </tr>
                </thead>
                <tbody>
                  {stockTransfers.map((tr) => (
                    <tr key={tr.id} className="hover:bg-[#0b254b]/60">
                      <Td className="text-xs font-medium text-sky-50">
                        {tr.drugName} × {tr.quantity}
                      </Td>
                      <Td className="text-xs text-sky-200">
                        {tr.fromBranchName} -&gt; {tr.toBranchName}
                      </Td>
                      <Td>
                        <StatusText
                          tone={
                            tr.status === "COMPLETED"
                              ? "success"
                              : tr.status === "CANCELLED"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {tr.status}
                        </StatusText>
                      </Td>
                      <Td className="text-xs text-sky-300/75">{tr.createdByName}</Td>
                      {isManager && (
                        <Td className="text-right">
                          {tr.status === "PENDING" && (
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  void completeStockTransfer(tr, "COMPLETED")
                                }
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/15"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Complete
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void completeStockTransfer(tr, "CANCELLED")
                                }
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/15"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Cancel
                              </button>
                            </div>
                          )}
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}

      {tab === "petty" && (
        <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
          <Card className="h-fit space-y-4 p-5">
            <div className="border-b border-[#11305c] pb-3">
              <h2 className="text-sm font-semibold text-sky-50">
                Record Petty Cash Voucher
              </h2>
            </div>
            <form onSubmit={handleRecordExpense} className="space-y-3">
              <Select
                label="Expense Category"
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
              >
                <option value="Utilities & Packaging">Utilities &amp; Packaging</option>
                <option value="Courier & Fuel">Courier &amp; Fuel</option>
                <option value="Cold-Chain Ice Packs">Cold-Chain Ice Packs</option>
                <option value="Cleaning & Maintenance">Cleaning &amp; Maintenance</option>
                <option value="Staff Refreshments">Staff Refreshments</option>
              </Select>
              <Input
                label="Description"
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder="e.g. Thermal paper rolls + ice packs"
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={`Amount (${settings.currency})`}
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  required
                />
                <Input
                  label="Voucher Ref"
                  value={expVoucher}
                  onChange={(e) => setExpVoucher(e.target.value)}
                  placeholder="PC-104"
                />
              </div>
              <Button type="submit" className="w-full" disabled={pending}>
                <Plus className="h-4 w-4" />
                Record Petty Expense
              </Button>
            </form>
          </Card>

          <Card>
            <div className="border-b border-[#11305c] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Petty Cash Expense Ledger ({pettyExpenses.length})
              </h2>
            </div>
            {pettyExpenses.length === 0 ? (
              <EmptyState message="No petty cash vouchers logged yet." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Timestamp</Th>
                    <Th>Category</Th>
                    <Th>Description</Th>
                    <Th>Voucher</Th>
                    <Th className="text-right">Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {pettyExpenses.map((e) => (
                    <tr key={e.id}>
                      <Td className="font-mono text-xs text-sky-300/75">
                        {e.createdAt.toLocaleString()}
                      </Td>
                      <Td className="text-xs text-sky-200">{e.category}</Td>
                      <Td className="text-xs text-sky-50">{e.description}</Td>
                      <Td className="font-mono text-xs text-sky-300/75">
                        {e.voucherRef || "—"}
                      </Td>
                      <Td className="text-right font-mono text-xs font-semibold text-rose-300 tabular-nums">
                        {formatMoney(e.amountCents, settings.currency)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}

      {tab === "planning" && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Supplier AP Aging Calendar (Logic 63) */}
          <Card>
            <div className="border-b border-[#11305c] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-sky-50">
                Supplier Credit Terms &amp; AP Aging Calendar
              </h2>
            </div>
            {apAging.length === 0 ? (
              <EmptyState message="No open or received supplier purchase orders." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>PO No.</Th>
                    <Th>Supplier</Th>
                    <Th>Due Date</Th>
                    <Th className="text-right">Payable</Th>
                  </tr>
                </thead>
                <tbody>
                  {apAging.map((item) => (
                    <tr key={item.poId}>
                      <Td className="font-mono text-xs text-brand-200">{item.poNumber}</Td>
                      <Td className="text-xs text-sky-50">{item.supplierName}</Td>
                      <Td className="text-xs">
                        <StatusText tone={item.overdue ? "danger" : "neutral"}>
                          {item.dueDate.toLocaleDateString()} ({item.daysRemaining}d)
                        </StatusText>
                      </Td>
                      <Td className="text-right font-mono text-xs font-semibold text-sky-100 tabular-nums">
                        {formatMoney(item.totalCostCents, settings.currency)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          {/* Hourly Peak Traffic & Shift Planner (Logic 47) */}
          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2 border-b border-[#11305c] pb-3">
              <Users className="h-4 w-4 text-brand-300" />
              <h2 className="text-sm font-semibold text-sky-50">
                Hourly Counter Traffic &amp; Pharmacist Shift Planner
              </h2>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {hourlyTraffic
                .filter((h) => h.hour >= 7 && h.hour <= 22)
                .map((h) => (
                  <div
                    key={h.hour}
                    className="rounded-lg border border-[#14396b] bg-[#04142b] p-2.5 text-xs"
                  >
                    <p className="font-mono font-semibold text-brand-300">
                      {String(h.hour).padStart(2, "0")}:00
                    </p>
                    <p className="mt-0.5 text-sky-100">{h.count} sale(s)</p>
                    <p className="text-[10px] text-emerald-300">
                      Rec: {h.recommendedStaff} staff
                    </p>
                  </div>
                ))}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
