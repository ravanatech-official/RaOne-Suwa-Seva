"use client";

import { useMemo, useState } from "react";
import { Edit3, FileSpreadsheet, Plus, Search, Trash2, Upload } from "lucide-react";
import { ManagerGuard } from "@/components/auth-gate";
import { CsvImportModal, type CsvValidationError } from "@/components/csv-import-modal";
import { usePharmacy } from "@/components/firebase-provider";
import { buildCsv, downloadCsv } from "@/lib/csv";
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
  const {
    isAuthorized,
    suppliers,
    stocks,
    saveSupplier,
    removeSupplier,
    importSuppliersBulk,
    recordCsvExport,
  } = usePharmacy();
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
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
    if (!isAuthorized) return;
    setError(null);
    setPending(true);
    try {
      await saveSupplier({ id: editing?.id, name, phone, email, location, address });
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save supplier.");
    } finally {
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (!isAuthorized || !deleteTarget) return;
    setPending(true);
    try {
      await removeSupplier(deleteTarget, batchCounts.get(deleteTarget.id) ?? 0);
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete supplier.");
      setDeleteTarget(null);
    } finally {
      setPending(false);
    }
  }

  async function handleExportCsv() {
    const headers = [
      "name",
      "phone",
      "email",
      "location",
      "address",
      "activeBatches",
    ];
    const rows = filtered.map((s) => [
      s.name,
      s.phone,
      s.email || "",
      s.location || "",
      s.address || "",
      batchCounts.get(s.id) ?? 0,
    ]);
    const csv = buildCsv(headers, rows);
    downloadCsv(
      `raone-suwa-seva-suppliers-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
    );
    await recordCsvExport("Suppliers", filtered.length);
  }

  return (
    <>
      <PageHeader
        title="Suppliers"
        subtitle="Verified pharmaceutical distributors and vendors"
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
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCsvImportOpen(true)}
            >
              <Upload className="h-4 w-4" />
              Import CSV
            </Button>
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Add Supplier
            </Button>
          </div>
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

      <CsvImportModal<{
        name: string;
        phone: string;
        email?: string;
        location?: string;
        address?: string;
      }>
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        title="Bulk Import Suppliers (CSV)"
        description="Upload a CSV list of verified pharmaceutical vendors and distributors. Required columns: name, phone."
        templateFilename="raone-suppliers-template.csv"
        templateHeaders={["name", "phone", "email", "location", "address"]}
        templateSampleRows={[
          [
            "Lanka Pharma Logistics",
            "+94 11 268 4400",
            "orders@lankapharma.lk",
            "Colombo",
            "42 Baseline Rd, Colombo 09",
          ],
        ]}
        parseAndValidate={(records) => {
          const valid: {
            name: string;
            phone: string;
            email?: string;
            location?: string;
            address?: string;
          }[] = [];
          const errors: CsvValidationError[] = [];
          const existing = new Set(
            suppliers.map((s) => s.name.trim().toLowerCase()),
          );
          const seen = new Set<string>();

          for (const rec of records) {
            const d = rec.data;
            const rawName = (d.name || d.suppliername || d.vendor || "").trim();
            const rawPhone = (d.phone || d.telephone || d.contact || "").trim();
            const rawEmail = (d.email || "").trim();
            const rawLoc = (d.location || d.city || "").trim();
            const rawAddr = (d.address || d.streetaddress || "").trim();

            if (!rawName || rawName.length > FIELD_LIMITS.supplierNameMax) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Invalid or missing supplier name (max ${FIELD_LIMITS.supplierNameMax} chars).`,
              });
              continue;
            }
            const key = rawName.toLowerCase();
            if (existing.has(key) || seen.has(key)) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Supplier "${rawName}" already exists or is duplicated in CSV.`,
              });
              continue;
            }
            if (!rawPhone || rawPhone.length > FIELD_LIMITS.phoneMax) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Supplier "${rawName}" requires a valid phone number.`,
              });
              continue;
            }

            seen.add(key);
            valid.push({
              name: rawName,
              phone: rawPhone,
              email: rawEmail.slice(0, FIELD_LIMITS.emailMax) || undefined,
              location: rawLoc.slice(0, FIELD_LIMITS.locationMax) || undefined,
              address: rawAddr.slice(0, FIELD_LIMITS.addressMax) || undefined,
            });
          }

          return {
            valid,
            errors,
            previewHeaders: ["Supplier", "Phone", "Email", "Location"],
            getPreviewCells: (item) => [
              item.name,
              item.phone,
              item.email || "—",
              item.location || "—",
            ],
          };
        }}
        onImport={importSuppliersBulk}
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
