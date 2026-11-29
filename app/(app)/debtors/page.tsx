"use client";

import { useMemo, useState } from "react";
import { Banknote, Eraser, FileSpreadsheet, Plus, ShieldAlert } from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { PiiWatermarkBadge } from "@/components/security-overlays";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import { DebtorRecord, FIELD_LIMITS } from "@/lib/pharmacy-types";
import { checkDebtorCreditHold } from "@/lib/pos-governance";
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

export default function DebtorsPage() {
  const {
    isAuthorized,
    isManager,
    debtors,
    drugsWithStock,
    settings,
    createCreditDebtor,
    recordDebtorRepayment,
    anonymizeDebtorPii,
    recordCsvExport,
  } = usePharmacy();
  const sellableDrugs = useMemo(
    () => drugsWithStock.filter((d) => d.available > 0 && d.price > 0),
    [drugsWithStock],
  );

  const active = useMemo(() => debtors.filter((d) => !d.settled), [debtors]);
  const settled = useMemo(() => debtors.filter((d) => d.settled), [debtors]);
  const totalOutstanding = useMemo(
    () => active.reduce((s, d) => s + Math.max(0, d.amountOwed - d.deposit), 0),
    [active],
  );

  const [nowMs] = useState(() => Date.now());
  const [addOpen, setAddOpen] = useState(false);
  const [repayTarget, setRepayTarget] = useState<DebtorRecord | null>(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [drugId, setDrugId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [deposit, setDeposit] = useState("0");
  const [dueDate, setDueDate] = useState("");
  const [repayAmount, setRepayAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const selectedAddDrug = useMemo(
    () => sellableDrugs.find((d) => d.id === drugId) ?? null,
    [sellableDrugs, drugId],
  );

  const creditHoldPreview = useMemo(() => {
    if (!phone.trim() || !selectedAddDrug) return null;
    const qty = Math.max(1, Number(quantity) || 1);
    const depCents = Math.max(0, Math.round((Number(deposit) || 0) * 100));
    const projectedCredit = Math.max(0, selectedAddDrug.price * qty - depCents);
    return checkDebtorCreditHold({
      phone,
      newCreditCents: projectedCredit,
      debtors,
    });
  }, [phone, selectedAddDrug, quantity, deposit, debtors]);

  function openAdd() {
    setDrugId(sellableDrugs[0]?.id ?? "");
    setName("");
    setPhone("");
    setQuantity("1");
    setDeposit("0");
    setDueDate("");
    setError(null);
    setAddOpen(true);
  }

  function openRepay(d: DebtorRecord) {
    setRepayTarget(d);
    setRepayAmount(String(fromCents(d.amountOwed - d.deposit)));
    setError(null);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
    setError(null);

    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      setError("Quantity must be a positive whole number.");
      return;
    }

    let depositCents: number;
    try {
      depositCents = toCents(deposit || "0");
    } catch {
      setError("Enter a valid deposit amount.");
      return;
    }

    if (creditHoldPreview?.blocked && !isManager) {
      setError(creditHoldPreview.reason || "Credit hold active for this customer.");
      return;
    }

    setPending(true);
    try {
      await createCreditDebtor({
        name,
        phone,
        drugId,
        quantity: qty,
        depositCents,
        dueDate: dueDate ? new Date(dueDate) : null,
      });
      setAddOpen(false);
    } catch (err) {
      setError(
        err instanceof Error && err.message === "INSUFFICIENT_STOCK"
          ? "Not enough sellable FEFO stock for this credit sale."
          : err instanceof Error
            ? err.message
            : "Could not add credit account.",
      );
    } finally {
      setPending(false);
    }
  }

  async function handleRepay(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized || !repayTarget) return;
    setError(null);

    let amtCents: number;
    try {
      amtCents = toCents(repayAmount);
      if (amtCents <= 0) throw new Error("zero");
    } catch {
      setError("Enter a positive repayment amount.");
      return;
    }

    setPending(true);
    try {
      await recordDebtorRepayment(repayTarget.id, amtCents);
      setRepayTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Repayment failed.");
    } finally {
      setPending(false);
    }
  }

  async function handleExportCsv() {
    const headers = [
      "name",
      "phone",
      "drugName",
      "quantity",
      `amountOwed_${settings.currency}`,
      `deposit_${settings.currency}`,
      `balance_${settings.currency}`,
      "settled",
      "dueDate",
    ];
    const rows = debtors.map((d) => [
      d.name,
      d.phone,
      d.drugName,
      d.quantity,
      fromCents(d.amountOwed).toFixed(2),
      fromCents(d.deposit).toFixed(2),
      fromCents(Math.max(0, d.amountOwed - d.deposit)).toFixed(2),
      d.settled ? "SETTLED" : "ACTIVE",
      d.dueDate ? d.dueDate.toISOString().slice(0, 10) : "",
    ]);
    const csv = buildCsv(headers, rows);
    downloadCsv(
      `raone-suwa-seva-debtors-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
    );
    await recordCsvExport("Debtors", debtors.length);
  }

  return (
    <>
      <PageHeader
        title="Debtors & Credit Ledger"
        subtitle={`${active.length} active · ${formatMoney(totalOutstanding, settings.currency)} outstanding`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <PiiWatermarkBadge />
            <Button
              type="button"
              variant="secondary"
              disabled={debtors.length === 0}
              onClick={() => void handleExportCsv()}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export CSV
            </Button>
            <Button onClick={openAdd} disabled={sellableDrugs.length === 0}>
              <Plus className="h-4 w-4" />
              New Credit Sale
            </Button>
          </div>
        }
      />

      <Card className="mb-6">
        <div className="border-b border-[#11305c] px-5 py-3.5 text-sm font-semibold text-sky-50">
          Active Credit Accounts
        </div>
        {active.length === 0 ? (
          <EmptyState message="No outstanding customer credit balances." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th>Medicine</Th>
                <Th>Owed</Th>
                <Th>Paid</Th>
                <Th>Balance / Limit</Th>
                <Th>Due Date</Th>
                <Th className="text-right">Action</Th>
              </tr>
            </thead>
            <tbody>
              {active.map((d) => {
                const balance = d.amountOwed - d.deposit;
                const overdue = d.dueDate && d.dueDate.getTime() < nowMs;
                const hold = checkDebtorCreditHold({
                  phone: d.phone,
                  newCreditCents: 0,
                  debtors,
                });
                return (
                  <tr key={d.id} className="hover:bg-[#0b254b]/60">
                    <Td>
                      <p className="font-medium text-sky-50">{d.name}</p>
                      <p className="text-xs text-sky-300/70">{d.phone}</p>
                    </Td>
                    <Td className="text-xs text-sky-200/80">
                      {d.drugName} x{d.quantity}
                    </Td>
                    <Td className="font-mono text-xs tabular-nums">
                      {formatMoney(d.amountOwed, settings.currency)}
                    </Td>
                    <Td className="font-mono text-xs tabular-nums">
                      {formatMoney(d.deposit, settings.currency)}
                    </Td>
                    <Td className="font-mono text-xs tabular-nums">
                      <p className="font-semibold text-rose-300">
                        {formatMoney(balance, settings.currency)}
                      </p>
                      <p className="text-[10px] text-sky-300/70">
                        Limit {formatMoney(hold.creditLimitCents, settings.currency)}
                        {hold.blocked ? " · HOLD" : ""}
                      </p>
                    </Td>
                    <Td className="text-xs tabular-nums">
                      {d.dueDate ? (
                        overdue ? (
                          <StatusText tone="danger">
                            Overdue ({d.dueDate.toLocaleDateString()})
                          </StatusText>
                        ) : (
                          d.dueDate.toLocaleDateString()
                        )
                      ) : (
                        "—"
                      )}
                    </Td>
                    <Td className="text-right">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => openRepay(d)}
                        className="px-3 py-1.5 text-xs"
                      >
                        <Banknote className="h-3.5 w-3.5" />
                        Record Payment
                      </Button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {settled.length > 0 && (
        <Card>
          <div className="border-b border-[#11305c] px-5 py-3.5 text-sm font-semibold text-sky-50">
            Settled Accounts ({settled.length})
          </div>
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th>Medicine</Th>
                <Th>Total Paid</Th>
                <Th>Status</Th>
                {isManager && <Th className="text-right">Privacy (GDPR/Erase)</Th>}
              </tr>
            </thead>
            <tbody>
              {settled.map((d) => {
                const alreadyErased = d.name.startsWith("ERASED_PATIENT_");
                return (
                  <tr key={d.id}>
                    <Td className="font-medium text-sky-50">{d.name}</Td>
                    <Td className="text-xs text-sky-200/80">
                      {d.drugName} x{d.quantity}
                    </Td>
                    <Td className="font-mono text-xs tabular-nums">
                      {formatMoney(d.amountOwed, settings.currency)}
                    </Td>
                    <Td>
                      <StatusText tone="success">Settled</StatusText>
                    </Td>
                    {isManager && (
                      <Td className="text-right">
                        {alreadyErased ? (
                          <span className="font-mono text-[11px] text-sky-400/70">
                            PII Anonymized
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void anonymizeDebtorPii(d.id, d.name)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/15"
                          >
                            <Eraser className="h-3.5 w-3.5" />
                            Anonymize PII
                          </button>
                        )}
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}

      <DialogModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="New Credit Sale"
      >
        <form onSubmit={handleAdd} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Customer name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={FIELD_LIMITS.customerNameMax}
              required
            />
            <Input
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={FIELD_LIMITS.phoneMax}
              required
            />
          </div>
          {creditHoldPreview?.blocked && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-400/45 bg-rose-500/15 px-3 py-2 text-xs text-rose-100">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <span>
                {creditHoldPreview.reason}
                {isManager ? " (Manager override active)" : ""}
              </span>
            </div>
          )}
          <Select
            label="Medicine"
            value={drugId}
            onChange={(e) => setDrugId(e.target.value)}
          >
            {sellableDrugs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.available} {d.unit} @{" "}
                {formatMoney(d.price, settings.currency)})
              </option>
            ))}
          </Select>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Quantity"
              type="number"
              min="1"
              step="1"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
            />
            <Input
              label={`Initial deposit (${settings.currency})`}
              type="number"
              min="0"
              step="0.01"
              value={deposit}
              onChange={(e) => setDeposit(e.target.value)}
            />
          </div>
          <Input
            label="Due date (optional)"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
          {error && (
            <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAddOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : "Record Credit Sale"}
            </Button>
          </div>
        </form>
      </DialogModal>

      <DialogModal
        open={Boolean(repayTarget)}
        onClose={() => setRepayTarget(null)}
        title={`Record Payment · ${repayTarget?.name ?? ""}`}
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleRepay} className="space-y-3.5">
          {repayTarget && (
            <p className="text-xs text-sky-300/75">
              Remaining balance:{" "}
              <span className="font-mono font-semibold text-sky-50">
                {formatMoney(
                  repayTarget.amountOwed - repayTarget.deposit,
                  settings.currency,
                )}
              </span>
            </p>
          )}
          <Input
            label={`Repayment amount (${settings.currency})`}
            type="number"
            min="0.01"
            step="0.01"
            value={repayAmount}
            onChange={(e) => setRepayAmount(e.target.value)}
            required
          />
          {error && (
            <p className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRepayTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Posting..." : "Confirm Repayment"}
            </Button>
          </div>
        </form>
      </DialogModal>
    </>
  );
}
