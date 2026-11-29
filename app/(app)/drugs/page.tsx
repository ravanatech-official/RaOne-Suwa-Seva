"use client";

import { useMemo, useState } from "react";
import { Edit3, FileSpreadsheet, Plus, Search, Trash2, Upload } from "lucide-react";
import { CsvImportModal, type CsvValidationError } from "@/components/csv-import-modal";
import { usePharmacy } from "@/components/firebase-provider";
import { buildCsv, downloadCsv } from "@/lib/csv";
import { formatMoney, fromCents, toCents } from "@/lib/money";
import {
  DRUG_CATEGORIES,
  DRUG_FORMS,
  DrugWithLiveStock,
  FIELD_LIMITS,
  SCHEDULE_CLASSES,
  ScheduleClass,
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
  const {
    isAuthorized,
    isManager,
    drugsWithStock,
    settings,
    saveDrug,
    removeDrug,
    importDrugsBulk,
    recordCsvExport,
  } = usePharmacy();

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "IN" | "LOW" | "OUT">("ALL");

  const [modalOpen, setModalOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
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
  const [scheduleClass, setScheduleClass] = useState<ScheduleClass>("OTC");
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
    setScheduleClass("OTC");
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
    setScheduleClass(
      d.scheduleClass ?? (d.isControlled ? "CONTROLLED_S2" : "OTC"),
    );
    setError(null);
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthorized) return;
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

    const controlled =
      scheduleClass === "CONTROLLED_S2" || scheduleClass === "NARCOTIC_S3";

    setPending(true);
    try {
      await saveDrug({
        id: editing?.id,
        name,
        genericName,
        category,
        barcode,
        form,
        unit,
        priceCents,
        reorderLevel: reorder,
        isControlled: controlled,
        scheduleClass,
      });
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save medicine.");
    } finally {
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (!isAuthorized || !deleteTarget) return;
    setPending(true);
    try {
      await removeDrug(deleteTarget);
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete drug.");
      setDeleteTarget(null);
    } finally {
      setPending(false);
    }
  }

  async function handleExportCsv() {
    const headers = [
      "name",
      "genericName",
      "category",
      "barcode",
      "form",
      "unit",
      `price_${settings.currency}`,
      "reorderLevel",
      "scheduleClass",
      "availableStock",
      "nearestExpiry",
    ];
    const rows = filtered.map((d) => [
      d.name,
      d.genericName || "",
      d.category || "Other",
      d.barcode || "",
      d.form,
      d.unit,
      fromCents(d.price).toFixed(2),
      d.reorderLevel,
      d.scheduleClass || (d.isControlled ? "CONTROLLED_S2" : "OTC"),
      d.available,
      d.nearestExpiry ? d.nearestExpiry.toISOString().slice(0, 10) : "",
    ]);
    const csv = buildCsv(headers, rows);
    downloadCsv(
      `raone-suwa-seva-drugs-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
    );
    await recordCsvExport("Drugs Catalog", filtered.length);
  }

  return (
    <>
      <PageHeader
        title="Drugs Catalog"
        subtitle="Clinical formulary with live FEFO availability"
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
                  onClick={() => setCsvImportOpen(true)}
                >
                  <Upload className="h-4 w-4" />
                  Import CSV
                </Button>
                <Button onClick={openCreate}>
                  <Plus className="h-4 w-4" />
                  Add Medicine
                </Button>
              </>
            )}
          </div>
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
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-sky-50">{d.name}</p>
                        {(d.isControlled ||
                          d.scheduleClass === "CONTROLLED_S2" ||
                          d.scheduleClass === "NARCOTIC_S3") && (
                          <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                            {d.scheduleClass === "NARCOTIC_S3"
                              ? "NMRA S3 Narcotic"
                              : "NMRA S2 Controlled"}
                          </span>
                        )}
                      </div>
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
          <Select
            label="NMRA Schedule Classification"
            value={scheduleClass}
            onChange={(e) => setScheduleClass(e.target.value as ScheduleClass)}
          >
            {SCHEDULE_CLASSES.map((sc) => (
              <option key={sc.value} value={sc.value}>
                {sc.label}
              </option>
            ))}
          </Select>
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

      <CsvImportModal<{
        name: string;
        genericName?: string;
        category?: string;
        barcode?: string;
        form: string;
        unit: string;
        priceCents: number;
        reorderLevel: number;
        isControlled?: boolean;
        scheduleClass?: ScheduleClass;
      }>
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        title="Bulk Import Medicines (CSV)"
        description="Upload a CSV spreadsheet to feed multiple medicines into the Drugs Catalog at once. Duplicate names already in the catalog or file are safely flagged."
        templateFilename="raone-drugs-template.csv"
        templateHeaders={[
          "name",
          "genericName",
          "category",
          "barcode",
          "form",
          "unit",
          "price",
          "reorderLevel",
          "scheduleClass",
        ]}
        templateSampleRows={[
          [
            "Cetirizine 10mg",
            "Cetirizine Hydrochloride",
            "Respiratory",
            "890100100099",
            "Tablet",
            "tabs",
            "1.25",
            "30",
            "OTC",
          ],
          [
            "Azithromycin 500mg",
            "Azithromycin",
            "Antibiotic",
            "890100100100",
            "Tablet",
            "tabs",
            "5.80",
            "20",
            "PRESCRIPTION",
          ],
        ]}
        parseAndValidate={(records) => {
          const valid: {
            name: string;
            genericName?: string;
            category?: string;
            barcode?: string;
            form: string;
            unit: string;
            priceCents: number;
            reorderLevel: number;
            isControlled?: boolean;
            scheduleClass?: ScheduleClass;
          }[] = [];
          const errors: CsvValidationError[] = [];
          const existingNames = new Set(
            drugsWithStock.map((d) => d.name.trim().toLowerCase()),
          );
          const seenInCsv = new Set<string>();

          for (const rec of records) {
            const d = rec.data;
            const rawName = (d.name || d.drugname || d.medicinename || d.brandname || "").trim();
            const rawGeneric = (d.genericname || d.generic || "").trim();
            const rawCategory = (d.category || "Other").trim();
            const rawBarcode = (d.barcode || d.sku || "").trim();
            const rawForm = (d.form || d.dosageform || "Tablet").trim();
            const rawUnit = (d.unit || d.dispensingunit || "tabs").trim();
            const rawPrice = (d.price || d[`price${settings.currency.toLowerCase()}`] || d.unitprice || "").trim();
            const rawReorder = (d.reorderlevel || String(settings.lowStockThreshold)).trim();

            if (!rawName || rawName.length > FIELD_LIMITS.drugNameMax) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Invalid or missing medicine name (max ${FIELD_LIMITS.drugNameMax} chars).`,
              });
              continue;
            }
            const nameKey = rawName.toLowerCase();
            if (existingNames.has(nameKey) || seenInCsv.has(nameKey)) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Medicine "${rawName}" already exists in catalog or appears twice in CSV.`,
              });
              continue;
            }
            if (!rawForm || rawForm.length > FIELD_LIMITS.formMax) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Invalid dosage form "${rawForm}".`,
              });
              continue;
            }
            if (!rawUnit || rawUnit.length > FIELD_LIMITS.unitMax) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Invalid unit "${rawUnit}".`,
              });
              continue;
            }
            let priceCents: number;
            try {
              priceCents = toCents(rawPrice || "0");
            } catch {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Invalid price "${rawPrice}".`,
              });
              continue;
            }
            const reorder = Number(rawReorder);
            if (!Number.isFinite(reorder) || reorder < 0) {
              errors.push({
                rowNumber: rec.rowNumber,
                message: `Invalid reorder level "${rawReorder}".`,
              });
              continue;
            }

            const rawSched = (d.scheduleclass || d.schedule || "OTC").trim().toUpperCase();
            const sched: ScheduleClass =
              rawSched === "CONTROLLED_S2" || rawSched === "S2"
                ? "CONTROLLED_S2"
                : rawSched === "NARCOTIC_S3" || rawSched === "S3"
                  ? "NARCOTIC_S3"
                  : rawSched === "PRESCRIPTION" || rawSched === "S1"
                    ? "PRESCRIPTION"
                    : "OTC";

            seenInCsv.add(nameKey);
            valid.push({
              name: rawName,
              genericName: rawGeneric.slice(0, FIELD_LIMITS.genericNameMax) || undefined,
              category: rawCategory.slice(0, FIELD_LIMITS.categoryMax) || "Other",
              barcode: rawBarcode.slice(0, FIELD_LIMITS.barcodeMax) || undefined,
              form: rawForm,
              unit: rawUnit,
              priceCents,
              reorderLevel: Math.floor(reorder),
              isControlled: sched === "CONTROLLED_S2" || sched === "NARCOTIC_S3",
              scheduleClass: sched,
            });
          }

          return {
            valid,
            errors,
            previewHeaders: ["Medicine", "Category", "Form", "Unit", "Price", "Reorder"],
            getPreviewCells: (item) => [
              item.name,
              item.category || "Other",
              item.form,
              item.unit,
              formatMoney(item.priceCents, settings.currency),
              String(item.reorderLevel),
            ],
          };
        }}
        onImport={importDrugsBulk}
      />
    </>
  );
}
