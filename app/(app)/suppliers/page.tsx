"use client";

import { useMemo, useState } from "react";
import { Edit3, Plus, Search, Trash2 } from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { usePharmacy } from "@/components/firebase-provider";
import { removeSupplier, saveSupplier } from "@/lib/firestore-service";
import { FIELD_LIMITS, SupplierRecord } from "@/lib/pharmacy-types";
import {
  Button,
  Card,
  ConfirmDialog,
  DialogModal,
  EmptyState,
  Input,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui";

function SuppliersView() {
  const { user, profile, suppliers, stocks } = usePharmacy();
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SupplierRecord | null>(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [location, setLocation] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const batchCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of stocks) {
      map.set(b.supplierId, (map.get(b.supplierId) ?? 0) + 1);
    }
    return map;
  }, [stocks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.location ?? "").toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q),
    );
  }, [suppliers, search]);

  function openCreate() {
    setEditing(null);
    setName("");
    setPhone("");
    setEmail("");
    setLocation("");
    setAddress("");
    setError(null);
    setModalOpen(true);
  }

  function openEdit(s: SupplierRecord) {
    setEditing(s);
    setName(s.name);
    setPhone(s.phone);
    setEmail(s.email || "");
    setLocation(s.location || "");
    setAddress(s.address || "");
    setError(null);
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setPending(true);
    try {
      const actorName = profile
        ? `${profile.firstName} ${profile.lastName}`
        : user.email || "Manager";
      await saveSupplier(
        { uid: user.uid, name: actorName },
        { id: editing?.id, name, phone, email, location, address },
      );
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save supplier.");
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
      await removeSupplier(
        { uid: user.uid, name: actorName },
        deleteTarget,
        batchCounts.get(deleteTarget.id) ?? 0,
      );
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete supplier.");
      setDeleteTarget(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Suppliers"
        subtitle="Verified pharmaceutical distributors and vendors"
        action={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Supplier
          </Button>
        }
      />

      <Card className="mb-4 p-4">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-400/60" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search suppliers by name, phone, or city..."
            className="w-full rounded-lg border border-[#1a4885] bg-[#04142b] py-2 pl-9 pr-3 text-sm text-sky-50 placeholder:text-sky-400/50 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-500/30"
          />
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <EmptyState message="No suppliers recorded yet." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Vendor</Th>
                <Th>Phone &amp; Email</Th>
                <Th>Location</Th>
                <Th>Batches</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const count = batchCounts.get(s.id) ?? 0;
                return (
                  <tr key={s.id} className="hover:bg-[#0b254b]/60">
                    <Td className="font-medium text-sky-50">{s.name}</Td>
                    <Td className="text-xs text-sky-200/80">
                      <div>{s.phone}</div>
                      {s.email && <div className="text-sky-300/60">{s.email}</div>}
                    </Td>
                    <Td className="text-xs text-sky-200/80">
                      {s.location || s.address || "—"}
                    </Td>
                    <Td className="font-mono text-xs tabular-nums">{count}</Td>
                    <Td className="text-right">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-300 hover:bg-brand-600/20"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        {count === 0 && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(s)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/15"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </Td>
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
        title={editing ? "Edit Supplier" : "Add Supplier"}
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <Input
            label="Supplier name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={FIELD_LIMITS.supplierNameMax}
            required
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={FIELD_LIMITS.phoneMax}
              required
            />
            <Input
              label="Email (optional)"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={FIELD_LIMITS.emailMax}
            />
          </div>
          <Input
            label="City / Region"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            maxLength={FIELD_LIMITS.locationMax}
          />
          <Input
            label="Street address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            maxLength={FIELD_LIMITS.addressMax}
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
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : editing ? "Save Changes" : "Add Supplier"}
            </Button>
          </div>
        </form>
      </DialogModal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Supplier"
        description={`Delete ${deleteTarget?.name}? Only suppliers with zero stock batches can be removed.`}
        confirmLabel="Delete Supplier"
        pending={pending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}

export default function SuppliersPage() {
  return (
    <ManagerGuard>
      <SuppliersView />
    </ManagerGuard>
  );
}
