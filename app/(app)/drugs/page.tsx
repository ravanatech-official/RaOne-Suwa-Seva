"use client";

import { useMemo, useState } from "react";
import { Edit3, Plus, Search, Trash2 } from "lucide-react";
import { usePharmacy } from "@/components/firebase-provider";
import { removeDrug, saveDrug } from "@/lib/firestore-service";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import {
  DRUG_CATEGORIES,
  DRUG_FORMS,
  DrugWithLiveStock,
  FIELD_LIMITS,
} from "@/lib/pharmacy-types";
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

export default function DrugsPage() {
  const { user, profile, isManager, drugsWithStock, settings } = usePharmacy();

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "IN" | "LOW" | "OUT">("ALL");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DrugWithLiveStock | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DrugWithLiveStock | null>(null);

  const [name, setName] = useState("");
  const [genericName, setGenericName] = useState("");
  const [category, setCategory] = useState<string>(DRUG_CATEGORIES[0]);
  const [barcode, setBarcode] = useState("");
  const [form, setForm] = useState<string>(DRUG_FORMS[0]);
  const [unit, setUnit] = useState("tabs");
  const [price, setPrice] = useState("");
  const [reorderLevel, setReorderLevel] = useState(
    String(settings.lowStockThreshold),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drugsWithStock.filter((d) => {
      if (categoryFilter !== "ALL" && (d.category || "Other") !== categoryFilter) {
        return false;
      }
      if (statusFilter === "OUT" && d.available > 0) return false;
      if (
        statusFilter === "LOW" &&
        (d.available <= 0 || d.available > (d.reorderLevel || settings.lowStockThreshold))
      ) {
        return false;
      }
      if (
        statusFilter === "IN" &&
        d.available <= (d.reorderLevel || settings.lowStockThreshold)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.genericName ?? "").toLowerCase().includes(q) ||
        (d.barcode ?? "").toLowerCase().includes(q)
      );
    });
  }, [drugsWithStock, search, categoryFilter, statusFilter, settings.lowStockThreshold]);

  function openCreate() {
    setEditing(null);
    setName("");
    setGenericName("");
    setCategory(DRUG_CATEGORIES[0]);
    setBarcode("");
    setForm(DRUG_FORMS[0]);
    setUnit("tabs");
    setPrice("");
    setReorderLevel(String(settings.lowStockThreshold));
    setError(null);
    setModalOpen(true);
  }

  function openEdit(d: DrugWithLiveStock) {
    setEditing(d);
    setName(d.name);
    setGenericName(d.genericName || "");
    setCategory(d.category || DRUG_CATEGORIES[0]);
    setBarcode(d.barcode || "");
    setForm(d.form);
    setUnit(d.unit);
    setPrice(String(fromCents(d.price)));
    setReorderLevel(String(d.reorderLevel ?? settings.lowStockThreshold));
    setError(null);
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setError(null);
    let priceCents: number;
    try {
      priceCents = toCents(price);
    } catch {
      setError("Enter a valid non-negative price.");
      return;
    }
    const reorder = Number(reorderLevel);
    if (!Number.isFinite(reorder) || reorder < 0) {
      setError("Reorder level must be 0 or greater.");
      return;
    }

    setPending(true);
    try {
      const actorName = profile
        ? `${profile.firstName} ${profile.lastName}`
        : user.email || "Manager";
      await saveDrug(
        { uid: user.uid, name: actorName },
        {
          id: editing?.id,
          name,
          genericName,
          category,
          barcode,
          form,
          unit,
          priceCents,
          reorderLevel: reorder,
        },
      );
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save medicine.");
    } finally {
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (!user || !deleteTarget) return;
    setPending(true);
    try {
      const actorName = profile
        ? `${profile.firstName} ${profile.lastName}`
        : user.email || "Manager";
      await removeDrug({ uid: user.uid, name: actorName }, deleteTarget);
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete drug.");
      setDeleteTarget(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Drugs Catalog"
        subtitle="Clinical formulary with live FEFO availability"
        action={
          isManager && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Add Medicine
            </Button>
          )
        }
      />

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by brand, generic name, or barcode..."
              className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-3 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-[#1a4885] bg-[#04142b] px-3 py-2 text-sm text-sky-100 outline-none focus:border-brand-400"
          >
            <option value="ALL">All Categories</option>
            {DRUG_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1 rounded-lg border border-[#14396b] bg-[#04142b] p-1">
            {(
              [
                ["ALL", "All"],
                ["IN", "In Stock"],
                ["LOW", "Low"],
                ["OUT", "Out"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setStatusFilter(k)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  statusFilter === k
                    ? "bg-brand-600 text-white shadow-xs"
                    : "text-sky-200/75 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState
            message="No medicines match the current filters."
            action={
              isManager && drugsWithStock.length === 0 ? (
                <Button onClick={openCreate}>Add First Medicine</Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Medicine</Th>
                <Th>Category &amp; Form</Th>
                <Th>Unit Price</Th>
                <Th>Sellable Stock</Th>
                <Th>Status</Th>
                <Th>Nearest Expiry</Th>
                {isManager && <Th className="text-right">Actions</Th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => {
                const reorder = d.reorderLevel || settings.lowStockThreshold;
                return (
                  <tr key={d.id} className="hover:bg-[#0b254b]/60">
                    <Td>
                      <p className="font-medium text-sky-50">{d.name}</p>
                      <p className="text-xs text-sky-300/70">
                        {[d.genericName, d.barcode].filter(Boolean).join(" · ") || "—"}
                      </p>
                    </Td>
                    <Td className="text-sky-200/80">
                      <span className="text-xs">
                        {d.category || "General"} · {d.form}
                      </span>
                    </Td>
                    <Td className="font-mono text-xs font-semibold text-brand-200 tabular-nums">
                      {formatMoney(d.price, settings.currency)}
                    </Td>
                    <Td className="font-mono text-xs text-sky-100 tabular-nums">
                      {d.available} {d.unit}
                      {d.expiredQty > 0 && (
                        <span className="ml-2 text-rose-300">
                          ({d.expiredQty} expired)
                        </span>
                      )}
                      {d.quarantinedQty > 0 && (
                        <span className="ml-2 text-amber-300">
                          ({d.quarantinedQty} quarantined)
                        </span>
                      )}
                    </Td>
                    <Td>
                      {d.available <= 0 ? (
                        <StatusText tone="danger">Out of stock</StatusText>
                      ) : d.available <= reorder ? (
                        <StatusText tone="warning">Low stock</StatusText>
                      ) : (
                        <StatusText tone="success">In stock</StatusText>
                      )}
                    </Td>
                    <Td className="text-xs text-sky-300/70 tabular-nums">
                      {d.nearestExpiry
                        ? d.nearestExpiry.toLocaleDateString()
                        : "—"}
                    </Td>
                    {isManager && (
                      <Td className="text-right">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(d)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-300 hover:bg-brand-600/20"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Edit
                          </button>
                          {d.available <= 0 && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(d)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/15"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          )}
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
        title={editing ? "Edit Medicine" : "Add New Medicine"}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Brand / Product name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={FIELD_LIMITS.drugNameMax}
              required
            />
            <Input
              label="Generic / Active ingredient"
              value={genericName}
              onChange={(e) => setGenericName(e.target.value)}
              maxLength={FIELD_LIMITS.genericNameMax}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Therapeutic category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {DRUG_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Input
              label="Barcode / SKU"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              maxLength={FIELD_LIMITS.barcodeMax}
              placeholder="Optional EAN/UPC"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Dosage form"
              value={form}
              onChange={(e) => setForm(e.target.value)}
            >
              {DRUG_FORMS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
            <Input
              label="Dispensing unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              maxLength={FIELD_LIMITS.unitMax}
              placeholder="tabs, caps, ml, pcs"
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label={`Selling price (${settings.currency})`}
              type="number"
              min="0"
              step="0.01"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
            />
            <Input
              label="Low-stock reorder threshold"
              type="number"
              min="0"
              value={reorderLevel}
              onChange={(e) => setReorderLevel(e.target.value)}
              required
            />
          </div>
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
              {pending ? "Saving..." : editing ? "Save Changes" : "Add Medicine"}
            </Button>
          </div>
        </form>
      </DialogModal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Medicine"
        description={`Delete ${deleteTarget?.name} from the catalog? This action cannot be undone.`}
        confirmLabel="Delete Medicine"
        pending={pending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
