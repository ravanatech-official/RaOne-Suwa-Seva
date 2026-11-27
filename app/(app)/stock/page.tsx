"use client";

import { useMemo, useState } from "react";
import { Plus, ShieldBan, ShieldCheck, Trash2 } from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import {
  receiveStockBatch,
  removeStockBatch,
  toggleStockQuarantine,
} from "@/lib/firestore-service";
import { formatMoney, toCents } from "@/lib/money";
import { FIELD_LIMITS, StockBatchRecord } from "@/lib/pharmacy-types";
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
  const { user, profile, isManager, stocks, drugs, suppliers, settings } =
    usePharmacy();

  const [nowMs] = useState(() => Date.now());
  const [filter, setFilter] = useState<
    "ALL" | "GOOD" | "SOON" | "EXPIRED" | "QUARANTINED" | "DEPLETED"
  >("ALL");
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StockBatchRecord | null>(null);

  const [drugId, setDrugId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [batchNo, setBatchNo] = useState("");
  const [quantity, setQuantity] = useState("");
  const [buyingPrice, setBuyingPrice] = useState("");
  const [sellingPrice, setSellingPrice] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [syncDrugPrice, setSyncDrugPrice] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const soonMs = nowMs + settings.expiryAlertDays * 86_400_000;

  const filtered = useMemo(() => {
    if (filter === "ALL") return stocks;
    return stocks.filter((b) => getBatchStatus(b, nowMs, soonMs) === filter);
  }, [stocks, filter, nowMs, soonMs]);

  function openModal() {
    setDrugId(drugs[0]?.id ?? "");
    setSupplierId(suppliers[0]?.id ?? "");
    setBatchNo("");
    setQuantity("");
    setBuyingPrice("");
    setSellingPrice("");
    setExpiryDate("");
    setSyncDrugPrice(true);
    setError(null);
    setModalOpen(true);
  }

  async function handleReceive(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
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
      const actorName = profile
        ? `${profile.firstName} ${profile.lastName}`
        : user.email || "Manager";
      await receiveStockBatch(
        { uid: user.uid, name: actorName },
        {
          drug,
          supplier,
          batchNo,
          quantity: qty,
          buyingPriceCents: buyCents,
          sellingPriceCents: sellCents,
          expiryDate: exp,
          syncDrugPrice,
        },
      );
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not receive batch.");
    } finally {
      setPending(false);
    }
  }

  async function handleQuarantine(b: StockBatchRecord) {
    if (!user) return;
    const actorName = profile
      ? `${profile.firstName} ${profile.lastName}`
      : user.email || "Manager";
    await toggleStockQuarantine({ uid: user.uid, name: actorName }, b);
  }

  async function handleDelete() {
    if (!user || !deleteTarget) return;
    setPending(true);
    try {
      const actorName = profile
        ? `${profile.firstName} ${profile.lastName}`
        : user.email || "Manager";
      await removeStockBatch({ uid: user.uid, name: actorName }, deleteTarget);
      setDeleteTarget(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Stock & FEFO Batches"
        subtitle="Earliest-expiry batches are dispensed first; quarantined batches are isolated"
        action={
          isManager && (
            <Button
              onClick={openModal}
              disabled={drugs.length === 0 || suppliers.length === 0}
            >
              <Plus className="h-4 w-4" />
              Receive Stock Batch
            </Button>
          )
        }
      />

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
                    <Td className="font-medium text-sky-50">{b.drugName}</Td>
                    <Td className="font-mono text-xs text-sky-300/70">
                      {b.batchNo || "—"}
                    </Td>
                    <Td className="text-xs text-sky-200/80">{b.supplierName}</Td>
                    <Td className="font-mono text-xs tabular-nums">
                      {b.remaining} / {b.quantity}
                    </Td>
                    <Td className="font-mono text-xs tabular-nums">
                      {formatMoney(b.buyingPrice, settings.currency)} /{" "}
                      {formatMoney(b.sellingPrice, settings.currency)}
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

      <DialogModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Receive Stock Batch"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleReceive} className="space-y-3.5">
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

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Stock Batch"
        description={`Permanently delete batch ${deleteTarget?.batchNo || deleteTarget?.id} of ${deleteTarget?.drugName}?`}
        confirmLabel="Delete Batch"
        pending={pending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />
    </>
  );
}
