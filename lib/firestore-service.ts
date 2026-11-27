"use client";

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  computeCreateChanges,
  computeDeleteChanges,
  computeFieldChanges,
  FieldChange,
  serializeChanges,
} from "./audit-diff";
import { allocateFEFO } from "./fefo";
import { db, handleFirestoreError, OperationType } from "./firebase";
import { fromCents } from "./money";
import {
  BOOTSTRAP_OWNERS,
  DEFAULT_SETTINGS,
  DrugRecord,
  DrugWithLiveStock,
  FIELD_LIMITS,
  PaymentMethod,
  PharmacySettings,
  SaleItemRecord,
  SaleRecord,
  StockBatchRecord,
  SupplierRecord,
  UserProfile,
  UserRole,
} from "./pharmacy-types";

function clamp(str: string | undefined, max: number): string {
  return (str ?? "").trim().slice(0, max);
}

function makeSerial(): string {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `RSS-${t}-${r}`.slice(0, FIELD_LIMITS.serialMax);
}

function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

const fmtCents = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? fromCents(v).toFixed(2) : "—";

const DRUG_AUDIT_FIELDS = [
  "name",
  "genericName",
  "category",
  "barcode",
  "form",
  "unit",
  "price",
  "reorderLevel",
] as const;

const DRUG_FORMATTERS = { price: fmtCents };

const SUPPLIER_AUDIT_FIELDS = [
  "name",
  "phone",
  "email",
  "location",
  "address",
] as const;

const STAFF_AUDIT_FIELDS = [
  "pfno",
  "firstName",
  "lastName",
  "role",
  "phone",
  "active",
] as const;

const SETTINGS_AUDIT_FIELDS = [
  "companyName",
  "appName",
  "currency",
  "branchName",
  "lowStockThreshold",
  "expiryAlertDays",
] as const;

export function isBootstrapEmail(email?: string | null): boolean {
  if (!email) return false;
  return (BOOTSTRAP_OWNERS as readonly string[]).includes(email.toLowerCase());
}

export async function ensureUserProfile(params: {
  uid: string;
  email: string;
  displayName?: string | null;
}): Promise<UserProfile | null> {
  const path = `users/${params.uid}`;
  try {
    const ref = doc(db, "users", params.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        uid: d.uid,
        pfno: d.pfno,
        firstName: d.firstName,
        lastName: d.lastName,
        email: d.email,
        role: d.role,
        phone: d.phone,
        active: d.active,
        createdAt: d.createdAt instanceof Timestamp ? d.createdAt.toDate() : new Date(),
        updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt.toDate() : new Date(),
      };
    }

    const parts = (params.displayName || params.email.split("@")[0] || "Staff User")
      .trim()
      .split(/\s+/);
    const firstName = clamp(parts[0] || "Staff", FIELD_LIMITS.firstNameMax);
    const lastName = clamp(parts.slice(1).join(" ") || "Member", FIELD_LIMITS.lastNameMax);
    const owner = isBootstrapEmail(params.email);
    const payload = {
      uid: params.uid,
      pfno: clamp(owner ? "1001" : `ST-${params.uid.slice(0, 6).toUpperCase()}`, FIELD_LIMITS.pfnoMax),
      firstName,
      lastName,
      email: clamp(params.email, FIELD_LIMITS.emailMax),
      role: (owner ? "MANAGER" : "PHARMACIST") as UserRole,
      active: owner,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);

    if (owner) {
      const settingsRef = doc(db, "settings", "pharmacy");
      const settingsSnap = await getDoc(settingsRef);
      if (!settingsSnap.exists()) {
        await setDoc(settingsRef, {
          ...DEFAULT_SETTINGS,
          updatedBy: params.uid,
          updatedAt: serverTimestamp(),
        });
      }
    }

    return {
      ...payload,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function appendAuditEvent(
  actor: { uid: string; name: string },
  action: string,
  description: string,
  meta?: {
    entity?: string;
    target?: string;
    changes?: FieldChange[];
  },
): Promise<void> {
  const id = newId("evt");
  const path = `auditEvents/${id}`;
  try {
    const entity = meta?.entity ? clamp(meta.entity, FIELD_LIMITS.entityMax) : "";
    const target = meta?.target ? clamp(meta.target, FIELD_LIMITS.targetMax) : "";
    const serialized = meta?.changes ? serializeChanges(meta.changes) : undefined;

    await setDoc(doc(db, "auditEvents", id), {
      userId: actor.uid,
      userName: clamp(actor.name || "Staff", 120),
      action: clamp(action, FIELD_LIMITS.actionMax),
      description: clamp(description, FIELD_LIMITS.descriptionMax),
      ...(entity ? { entity } : {}),
      ...(target ? { target } : {}),
      ...(serialized ? { changes: serialized } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function computeDrugsWithLiveStock(
  drugs: DrugRecord[],
  stocks: StockBatchRecord[],
): DrugWithLiveStock[] {
  const now = Date.now();
  return drugs.map((d) => {
    let available = 0;
    let expiredQty = 0;
    let quarantinedQty = 0;
    let nearestExpiry: Date | null = null;
    for (const s of stocks) {
      if (s.drugId !== d.id || s.remaining <= 0) continue;
      if (s.quarantined) {
        quarantinedQty += s.remaining;
        continue;
      }
      if (s.expiryDate.getTime() <= now) {
        expiredQty += s.remaining;
      } else {
        available += s.remaining;
        if (!nearestExpiry || s.expiryDate < nearestExpiry) {
          nearestExpiry = s.expiryDate;
        }
      }
    }
    return {
      ...d,
      available,
      expiredQty,
      quarantinedQty,
      nearestExpiry,
    };
  });
}

// --- Drug CRUD ---
export async function saveDrug(
  actor: { uid: string; name: string },
  input: {
    id?: string;
    name: string;
    genericName?: string;
    category?: string;
    barcode?: string;
    form: string;
    unit: string;
    priceCents: number;
    reorderLevel: number;
  },
): Promise<void> {
  const id = input.id || newId("drug");
  const path = `drugs/${id}`;
  try {
    const base = {
      name: clamp(input.name, FIELD_LIMITS.drugNameMax),
      ...(input.genericName?.trim()
        ? { genericName: clamp(input.genericName, FIELD_LIMITS.genericNameMax) }
        : {}),
      ...(input.category?.trim()
        ? { category: clamp(input.category, FIELD_LIMITS.categoryMax) }
        : {}),
      ...(input.barcode?.trim()
        ? { barcode: clamp(input.barcode, FIELD_LIMITS.barcodeMax) }
        : {}),
      form: clamp(input.form, FIELD_LIMITS.formMax),
      unit: clamp(input.unit, FIELD_LIMITS.unitMax),
      price: Math.max(0, Math.round(input.priceCents)),
      reorderLevel: Math.max(0, Math.round(input.reorderLevel)),
      updatedAt: serverTimestamp(),
    };

    if (input.id) {
      const beforeSnap = await getDoc(doc(db, "drugs", id));
      const beforeData = beforeSnap.exists() ? beforeSnap.data() : {};
      await updateDoc(doc(db, "drugs", id), base);
      const changes = computeFieldChanges(
        beforeData,
        base,
        DRUG_AUDIT_FIELDS,
        DRUG_FORMATTERS,
      );
      await appendAuditEvent(actor, "DRUG_UPDATE", `Updated drug ${base.name}`, {
        entity: "Drug",
        target: base.name,
        changes,
      });
    } else {
      await setDoc(doc(db, "drugs", id), {
        ...base,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await appendAuditEvent(
        actor,
        "DRUG_ADD",
        `Added drug ${base.name} to catalog`,
        {
          entity: "Drug",
          target: base.name,
          changes: computeCreateChanges(base, DRUG_AUDIT_FIELDS, DRUG_FORMATTERS),
        },
      );
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function removeDrug(
  actor: { uid: string; name: string },
  drug: DrugWithLiveStock,
): Promise<void> {
  if (drug.available > 0) {
    throw new Error("Cannot delete a drug that still has sellable stock.");
  }
  const path = `drugs/${drug.id}`;
  try {
    await deleteDoc(doc(db, "drugs", drug.id));
    await appendAuditEvent(actor, "DRUG_DELETE", `Deleted drug ${drug.name}`, {
      entity: "Drug",
      target: drug.name,
      changes: computeDeleteChanges(
        drug as unknown as Record<string, unknown>,
        DRUG_AUDIT_FIELDS,
        DRUG_FORMATTERS,
      ),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Supplier CRUD ---
export async function saveSupplier(
  actor: { uid: string; name: string },
  input: {
    id?: string;
    name: string;
    phone: string;
    email?: string;
    address?: string;
    location?: string;
  },
): Promise<void> {
  const id = input.id || newId("sup");
  const path = `suppliers/${id}`;
  try {
    const base = {
      name: clamp(input.name, FIELD_LIMITS.supplierNameMax),
      phone: clamp(input.phone, FIELD_LIMITS.phoneMax),
      ...(input.email?.trim() ? { email: clamp(input.email, FIELD_LIMITS.emailMax) } : {}),
      ...(input.address?.trim() ? { address: clamp(input.address, FIELD_LIMITS.addressMax) } : {}),
      ...(input.location?.trim() ? { location: clamp(input.location, FIELD_LIMITS.locationMax) } : {}),
      updatedAt: serverTimestamp(),
    };
    if (input.id) {
      const beforeSnap = await getDoc(doc(db, "suppliers", id));
      const beforeData = beforeSnap.exists() ? beforeSnap.data() : {};
      await updateDoc(doc(db, "suppliers", id), base);
      const changes = computeFieldChanges(
        beforeData,
        base,
        SUPPLIER_AUDIT_FIELDS,
      );
      await appendAuditEvent(
        actor,
        "SUPPLIER_UPDATE",
        `Updated supplier ${base.name}`,
        { entity: "Supplier", target: base.name, changes },
      );
    } else {
      await setDoc(doc(db, "suppliers", id), {
        ...base,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await appendAuditEvent(
        actor,
        "SUPPLIER_ADD",
        `Added supplier ${base.name}`,
        {
          entity: "Supplier",
          target: base.name,
          changes: computeCreateChanges(base, SUPPLIER_AUDIT_FIELDS),
        },
      );
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function removeSupplier(
  actor: { uid: string; name: string },
  supplier: SupplierRecord,
  activeBatchCount: number,
): Promise<void> {
  if (activeBatchCount > 0) {
    throw new Error("Cannot delete a supplier that has stock batches on record.");
  }
  const path = `suppliers/${supplier.id}`;
  try {
    await deleteDoc(doc(db, "suppliers", supplier.id));
    await appendAuditEvent(
      actor,
      "SUPPLIER_DELETE",
      `Deleted supplier ${supplier.name}`,
      {
        entity: "Supplier",
        target: supplier.name,
        changes: computeDeleteChanges(
          supplier as unknown as Record<string, unknown>,
          SUPPLIER_AUDIT_FIELDS,
        ),
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Stock Batches ---
export async function receiveStockBatch(
  actor: { uid: string; name: string },
  input: {
    drug: DrugRecord;
    supplier: SupplierRecord;
    batchNo?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
    syncDrugPrice: boolean;
  },
): Promise<void> {
  const id = newId("stk");
  const path = `stocks/${id}`;
  try {
    const batch = writeBatch(db);
    const qty = Math.round(input.quantity);
    const buy = Math.max(0, Math.round(input.buyingPriceCents));
    const sell = Math.max(1, Math.round(input.sellingPriceCents));

    batch.set(doc(db, "stocks", id), {
      drugId: input.drug.id,
      drugName: clamp(input.drug.name, FIELD_LIMITS.drugNameMax),
      supplierId: input.supplier.id,
      supplierName: clamp(input.supplier.name, FIELD_LIMITS.supplierNameMax),
      ...(input.batchNo?.trim()
        ? { batchNo: clamp(input.batchNo, FIELD_LIMITS.batchNoMax) }
        : {}),
      quantity: qty,
      remaining: qty,
      buyingPrice: buy,
      sellingPrice: sell,
      expiryDate: Timestamp.fromDate(input.expiryDate),
      quarantined: false,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (input.syncDrugPrice) {
      batch.update(doc(db, "drugs", input.drug.id), {
        price: sell,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    const changes: FieldChange[] = [
      { field: "quantity", before: "0", after: `${qty} ${input.drug.unit}` },
      { field: "buyingPrice", before: "—", after: fmtCents(buy) },
      { field: "sellingPrice", before: fmtCents(input.drug.price), after: fmtCents(sell) },
      { field: "expiryDate", before: "—", after: input.expiryDate.toISOString().slice(0, 10) },
      ...(input.batchNo?.trim()
        ? [{ field: "batchNo", before: "—", after: input.batchNo.trim() }]
        : []),
    ];

    await appendAuditEvent(
      actor,
      "STOCK_ADD",
      `Received ${qty} ${input.drug.unit} of ${input.drug.name} from ${input.supplier.name}`,
      { entity: "StockBatch", target: input.drug.name, changes },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleStockQuarantine(
  actor: { uid: string; name: string },
  stock: StockBatchRecord,
): Promise<void> {
  const path = `stocks/${stock.id}`;
  try {
    const nextQuarantined = !stock.quarantined;
    await updateDoc(doc(db, "stocks", stock.id), {
      quarantined: nextQuarantined,
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "STOCK_QUARANTINE",
      `${nextQuarantined ? "Quarantined" : "Released"} batch ${stock.batchNo || stock.id} of ${stock.drugName}`,
      {
        entity: "StockBatch",
        target: `${stock.drugName} (${stock.batchNo || stock.id})`,
        changes: [
          {
            field: "quarantined",
            before: String(stock.quarantined),
            after: String(nextQuarantined),
          },
        ],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeStockBatch(
  actor: { uid: string; name: string },
  stock: StockBatchRecord,
): Promise<void> {
  const path = `stocks/${stock.id}`;
  try {
    await deleteDoc(doc(db, "stocks", stock.id));
    await appendAuditEvent(
      actor,
      "STOCK_DELETE",
      `Deleted batch ${stock.batchNo || stock.id} of ${stock.drugName}`,
      {
        entity: "StockBatch",
        target: `${stock.drugName} (${stock.batchNo || stock.id})`,
        changes: [
          { field: "remaining", before: String(stock.remaining), after: "(deleted)" },
          { field: "expiryDate", before: stock.expiryDate.toISOString().slice(0, 10), after: "(deleted)" },
        ],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Atomic FEFO Point-of-Sale Transaction ---
export async function completePosSale(
  actor: { uid: string; name: string },
  input: {
    items: { drugId: string; qty: number }[];
    paidCents: number;
    discountCents: number;
    paymentMethod: PaymentMethod;
    customerName?: string;
    recordShortfallAsDebtor?: {
      name: string;
      phone: string;
      dueDate?: Date | null;
    };
  },
): Promise<SaleRecord> {
  const saleId = newId("sale");
  const serial = makeSerial();
  const path = `sales/${saleId}`;

  const merged = new Map<string, number>();
  for (const item of input.items) {
    merged.set(item.drugId, (merged.get(item.drugId) ?? 0) + item.qty);
  }
  const drugIds = [...merged.keys()];

  try {
    const candidateRefsByDrug = new Map<string, string[]>();
    for (const drugId of drugIds) {
      const q = query(
        collection(db, "stocks"),
        where("drugId", "==", drugId),
        where("quarantined", "==", false),
        orderBy("expiryDate", "asc"),
      );
      const snap = await getDocs(q);
      candidateRefsByDrug.set(
        drugId,
        snap.docs.map((d) => d.id),
      );
    }

    const receiptItems: SaleItemRecord[] = [];
    const batchDiffNotes: FieldChange[] = [];
    let total = 0;

    await runTransaction(db, async (tx) => {
      const now = Date.now();
      const batchAllocations: { stockId: string; newRemaining: number }[] = [];

      for (const drugId of drugIds) {
        const drugSnap = await tx.get(doc(db, "drugs", drugId));
        if (!drugSnap.exists()) throw new Error("A drug in your cart no longer exists.");
        const dData = drugSnap.data();
        const drug: DrugRecord = {
          id: drugSnap.id,
          name: dData.name,
          genericName: dData.genericName,
          category: dData.category,
          barcode: dData.barcode,
          form: dData.form,
          unit: dData.unit,
          price: dData.price,
          reorderLevel: dData.reorderLevel ?? 10,
          createdBy: dData.createdBy,
          createdAt: dData.createdAt instanceof Timestamp ? dData.createdAt.toDate() : new Date(),
          updatedAt: dData.updatedAt instanceof Timestamp ? dData.updatedAt.toDate() : new Date(),
        };
        if (drug.price <= 0) throw new Error(`${drug.name} has no selling price set.`);

        const stockIds = candidateRefsByDrug.get(drugId) ?? [];
        const liveBatches: { id: string; remaining: number; expiryDate: Date }[] = [];
        for (const sid of stockIds) {
          const sSnap = await tx.get(doc(db, "stocks", sid));
          if (!sSnap.exists()) continue;
          const s = sSnap.data();
          const exp = s.expiryDate instanceof Timestamp ? s.expiryDate.toDate() : new Date(0);
          if (!s.quarantined && s.remaining > 0 && exp.getTime() > now) {
            liveBatches.push({ id: sid, remaining: s.remaining, expiryDate: exp });
          }
        }

        const qty = merged.get(drugId)!;
        const allocations = allocateFEFO(liveBatches, qty);
        for (const alloc of allocations) {
          const b = liveBatches.find((x) => x.id === alloc.id)!;
          batchAllocations.push({ stockId: alloc.id, newRemaining: b.remaining - alloc.take });
          batchDiffNotes.push({
            field: `${drug.name} stock`,
            before: String(b.remaining),
            after: String(b.remaining - alloc.take),
          });
        }

        const lineTotal = drug.price * qty;
        total += lineTotal;
        receiptItems.push({
          id: newId("si"),
          drugId: drug.id,
          drugName: drug.name,
          quantity: qty,
          price: drug.price,
          unit: drug.unit,
        });
      }

      if (input.discountCents > total) {
        throw new Error("Discount cannot exceed the sale total.");
      }

      const balance = input.paidCents + input.discountCents - total;

      for (const upd of batchAllocations) {
        tx.update(doc(db, "stocks", upd.stockId), {
          remaining: upd.newRemaining,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, "sales", saleId), {
        serial,
        total,
        paid: input.paidCents,
        discount: input.discountCents,
        balance,
        paymentMethod: input.paymentMethod,
        ...(input.customerName?.trim()
          ? { customerName: clamp(input.customerName, FIELD_LIMITS.customerNameMax) }
          : {}),
        itemCount: receiptItems.length,
        soldBy: actor.uid,
        soldByName: clamp(actor.name || "Staff", 120),
        createdAt: serverTimestamp(),
      });

      for (const item of receiptItems) {
        tx.set(doc(db, "sales", saleId, "items", item.id), {
          drugId: item.drugId,
          drugName: item.drugName,
          quantity: item.quantity,
          price: item.price,
          unit: item.unit,
        });
      }

      if (balance < 0 && input.recordShortfallAsDebtor && receiptItems[0]) {
        const first = receiptItems[0];
        const owed = total - input.discountCents;
        const deposit = Math.min(input.paidCents, owed);
        const debId = newId("deb");
        tx.set(doc(db, "debtors", debId), {
          name: clamp(input.recordShortfallAsDebtor.name, FIELD_LIMITS.customerNameMax),
          phone: clamp(input.recordShortfallAsDebtor.phone, FIELD_LIMITS.phoneMax),
          drugId: first.drugId,
          drugName:
            receiptItems.length > 1
              ? clamp(`${first.drugName} +${receiptItems.length - 1} more`, FIELD_LIMITS.drugNameMax)
              : first.drugName,
          quantity: receiptItems.reduce((s, r) => s + r.quantity, 0),
          amountOwed: owed,
          deposit,
          settled: deposit >= owed,
          ...(input.recordShortfallAsDebtor.dueDate
            ? { dueDate: Timestamp.fromDate(input.recordShortfallAsDebtor.dueDate) }
            : {}),
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    await appendAuditEvent(
      actor,
      "SALE",
      `Completed sale ${serial} (${receiptItems.length} item lines · total ${fmtCents(total)})`,
      {
        entity: "Sale",
        target: serial,
        changes: [
          { field: "total", before: "0.00", after: fmtCents(total) },
          { field: "paymentMethod", before: "—", after: input.paymentMethod },
          ...batchDiffNotes.slice(0, 6),
        ],
      },
    );

    return {
      id: saleId,
      serial,
      total,
      paid: input.paidCents,
      discount: input.discountCents,
      balance: input.paidCents + input.discountCents - total,
      paymentMethod: input.paymentMethod,
      customerName: input.customerName?.trim() || undefined,
      itemCount: receiptItems.length,
      soldBy: actor.uid,
      soldByName: actor.name,
      createdAt: new Date(),
      items: receiptItems,
    };
  } catch (error) {
    if (error instanceof Error && (error.message === "INSUFFICIENT_STOCK" || error.message.includes("price") || error.message.includes("Discount") || error.message.includes("longer exists"))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchSaleItems(saleId: string): Promise<SaleItemRecord[]> {
  const path = `sales/${saleId}/items`;
  try {
    const snap = await getDocs(collection(db, "sales", saleId, "items"));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        drugId: data.drugId,
        drugName: data.drugName,
        quantity: data.quantity,
        price: data.price,
        unit: data.unit,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// --- Debtors ---
export async function createCreditDebtor(
  actor: { uid: string; name: string },
  input: {
    name: string;
    phone: string;
    drugId: string;
    quantity: number;
    depositCents: number;
    dueDate?: Date | null;
  },
): Promise<void> {
  const debId = newId("deb");
  const path = `debtors/${debId}`;
  try {
    const q = query(
      collection(db, "stocks"),
      where("drugId", "==", input.drugId),
      where("quarantined", "==", false),
      orderBy("expiryDate", "asc"),
    );
    const snap = await getDocs(q);
    const stockIds = snap.docs.map((d) => d.id);

    let drugName = "";
    let amountOwed = 0;
    let deposit = 0;

    await runTransaction(db, async (tx) => {
      const drugSnap = await tx.get(doc(db, "drugs", input.drugId));
      if (!drugSnap.exists()) throw new Error("Selected drug not found.");
      const drug = drugSnap.data();
      if ((drug.price ?? 0) <= 0) throw new Error("That drug has no selling price set.");
      drugName = clamp(drug.name, FIELD_LIMITS.drugNameMax);

      const now = Date.now();
      const liveBatches: { id: string; remaining: number; expiryDate: Date }[] = [];
      for (const sid of stockIds) {
        const sSnap = await tx.get(doc(db, "stocks", sid));
        if (!sSnap.exists()) continue;
        const s = sSnap.data();
        const exp = s.expiryDate instanceof Timestamp ? s.expiryDate.toDate() : new Date(0);
        if (!s.quarantined && s.remaining > 0 && exp.getTime() > now) {
          liveBatches.push({ id: sid, remaining: s.remaining, expiryDate: exp });
        }
      }

      const allocations = allocateFEFO(liveBatches, input.quantity);
      for (const alloc of allocations) {
        const b = liveBatches.find((x) => x.id === alloc.id)!;
        tx.update(doc(db, "stocks", alloc.id), {
          remaining: b.remaining - alloc.take,
          updatedAt: serverTimestamp(),
        });
      }

      amountOwed = drug.price * input.quantity;
      deposit = Math.min(Math.max(0, input.depositCents), amountOwed);
      tx.set(doc(db, "debtors", debId), {
        name: clamp(input.name, FIELD_LIMITS.customerNameMax),
        phone: clamp(input.phone, FIELD_LIMITS.phoneMax),
        drugId: input.drugId,
        drugName,
        quantity: input.quantity,
        amountOwed,
        deposit,
        settled: deposit >= amountOwed,
        ...(input.dueDate ? { dueDate: Timestamp.fromDate(input.dueDate) } : {}),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await appendAuditEvent(
      actor,
      "DEBTOR_ADD",
      `Recorded credit sale for ${input.name} (${drugName} x${input.quantity})`,
      {
        entity: "Debtor",
        target: input.name,
        changes: [
          { field: "drugName", before: "—", after: `${drugName} x${input.quantity}` },
          { field: "amountOwed", before: "0.00", after: fmtCents(amountOwed) },
          { field: "deposit", before: "0.00", after: fmtCents(deposit) },
        ],
      },
    );
  } catch (error) {
    if (error instanceof Error && (error.message === "INSUFFICIENT_STOCK" || error.message.includes("price") || error.message.includes("not found"))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordDebtorRepayment(
  actor: { uid: string; name: string },
  debtorId: string,
  amountCents: number,
): Promise<void> {
  const path = `debtors/${debtorId}`;
  try {
    let customerName = "";
    let prevDeposit = 0;
    let nextDeposit = 0;
    let prevSettled = false;
    let nextSettled = false;

    await runTransaction(db, async (tx) => {
      const ref = doc(db, "debtors", debtorId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error("Debtor record not found.");
      const d = snap.data();
      if (d.settled) throw new Error("This account is already settled.");
      customerName = d.name;
      prevDeposit = d.deposit;
      prevSettled = Boolean(d.settled);
      nextDeposit = Math.min(d.amountOwed, d.deposit + Math.max(1, amountCents));
      nextSettled = nextDeposit >= d.amountOwed;
      tx.update(ref, {
        deposit: nextDeposit,
        settled: nextSettled,
        updatedAt: serverTimestamp(),
      });
    });

    const changes: FieldChange[] = [
      { field: "deposit", before: fmtCents(prevDeposit), after: fmtCents(nextDeposit) },
    ];
    if (prevSettled !== nextSettled) {
      changes.push({
        field: "settled",
        before: String(prevSettled),
        after: String(nextSettled),
      });
    }

    await appendAuditEvent(
      actor,
      "DEBTOR_REPAY",
      `Recorded repayment for ${customerName}`,
      { entity: "Debtor", target: customerName, changes },
    );
  } catch (error) {
    if (error instanceof Error && (error.message.includes("not found") || error.message.includes("settled"))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Staff Management ---
export async function updateStaffMember(
  actor: { uid: string; name: string },
  targetUid: string,
  updates: {
    pfno: string;
    firstName: string;
    lastName: string;
    role: UserRole;
    phone?: string;
    active: boolean;
  },
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    const ref = doc(db, "users", targetUid);
    const beforeSnap = await getDoc(ref);
    const beforeData = beforeSnap.exists() ? beforeSnap.data() : {};

    const nextFields = {
      pfno: clamp(updates.pfno, FIELD_LIMITS.pfnoMax),
      firstName: clamp(updates.firstName, FIELD_LIMITS.firstNameMax),
      lastName: clamp(updates.lastName, FIELD_LIMITS.lastNameMax),
      role: updates.role,
      ...(updates.phone?.trim() ? { phone: clamp(updates.phone, FIELD_LIMITS.phoneMax) } : {}),
      active: updates.active,
      updatedAt: serverTimestamp(),
    };

    await updateDoc(ref, nextFields);
    const changes = computeFieldChanges(
      beforeData,
      nextFields,
      STAFF_AUDIT_FIELDS,
    );
    const fullName = `${nextFields.firstName} ${nextFields.lastName}`;
    await appendAuditEvent(
      actor,
      "STAFF_UPDATE",
      `Updated staff ${fullName} (${nextFields.role}, ${nextFields.active ? "Active" : "Disabled"})`,
      { entity: "Staff", target: fullName, changes },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Global Pharmacy Settings ---
export async function savePharmacySettings(
  actor: { uid: string; name: string },
  settings: PharmacySettings,
): Promise<void> {
  const path = "settings/pharmacy";
  try {
    const ref = doc(db, "settings", "pharmacy");
    const beforeSnap = await getDoc(ref);
    const beforeData = beforeSnap.exists() ? beforeSnap.data() : {};

    const nextFields = {
      companyName: clamp(settings.companyName, FIELD_LIMITS.companyNameMax),
      appName: clamp(settings.appName, FIELD_LIMITS.appNameMax),
      currency: clamp(settings.currency, FIELD_LIMITS.currencyMax),
      branchName: clamp(settings.branchName, FIELD_LIMITS.branchNameMax),
      lowStockThreshold: Math.max(1, Math.min(10000, Math.round(settings.lowStockThreshold))),
      expiryAlertDays: Math.max(1, Math.min(365, Math.round(settings.expiryAlertDays))),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, nextFields);
    const changes = computeFieldChanges(
      beforeData,
      nextFields,
      SETTINGS_AUDIT_FIELDS,
    );
    await appendAuditEvent(
      actor,
      "SETTINGS_UPDATE",
      `Updated global settings (${nextFields.currency}, ${nextFields.branchName})`,
      { entity: "Settings", target: "Global Configuration", changes },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Bulk CSV Imports (Chunked <= 150 per atomic batch) ---
export async function importDrugsBulk(
  actor: { uid: string; name: string },
  rows: {
    name: string;
    genericName?: string;
    category?: string;
    barcode?: string;
    form: string;
    unit: string;
    priceCents: number;
    reorderLevel: number;
  }[],
): Promise<number> {
  const path = "drugs/csv-import";
  try {
    const CHUNK = 150;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const r of rows.slice(i, i + CHUNK)) {
        const id = newId("drug");
        batch.set(doc(db, "drugs", id), {
          name: clamp(r.name, FIELD_LIMITS.drugNameMax),
          ...(r.genericName?.trim()
            ? { genericName: clamp(r.genericName, FIELD_LIMITS.genericNameMax) }
            : {}),
          ...(r.category?.trim()
            ? { category: clamp(r.category, FIELD_LIMITS.categoryMax) }
            : {}),
          ...(r.barcode?.trim()
            ? { barcode: clamp(r.barcode, FIELD_LIMITS.barcodeMax) }
            : {}),
          form: clamp(r.form, FIELD_LIMITS.formMax),
          unit: clamp(r.unit, FIELD_LIMITS.unitMax),
          price: Math.max(0, Math.round(r.priceCents)),
          reorderLevel: Math.max(0, Math.round(r.reorderLevel)),
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await appendAuditEvent(
      actor,
      "CSV_IMPORT_DRUGS",
      `Bulk imported ${rows.length} medicine(s) via CSV`,
      {
        entity: "CSV",
        target: `${rows.length} Drugs`,
        changes: [
          {
            field: "importedDrugs",
            before: "0",
            after: rows.slice(0, 6).map((r) => r.name).join(", ") + (rows.length > 6 ? ` (+${rows.length - 6} more)` : ""),
          },
        ],
      },
    );
    return rows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function importSuppliersBulk(
  actor: { uid: string; name: string },
  rows: {
    name: string;
    phone: string;
    email?: string;
    location?: string;
    address?: string;
  }[],
): Promise<number> {
  const path = "suppliers/csv-import";
  try {
    const CHUNK = 150;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const r of rows.slice(i, i + CHUNK)) {
        const id = newId("sup");
        batch.set(doc(db, "suppliers", id), {
          name: clamp(r.name, FIELD_LIMITS.supplierNameMax),
          phone: clamp(r.phone, FIELD_LIMITS.phoneMax),
          ...(r.email?.trim() ? { email: clamp(r.email, FIELD_LIMITS.emailMax) } : {}),
          ...(r.location?.trim() ? { location: clamp(r.location, FIELD_LIMITS.locationMax) } : {}),
          ...(r.address?.trim() ? { address: clamp(r.address, FIELD_LIMITS.addressMax) } : {}),
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await appendAuditEvent(
      actor,
      "CSV_IMPORT_SUPPLIERS",
      `Bulk imported ${rows.length} supplier(s) via CSV`,
      {
        entity: "CSV",
        target: `${rows.length} Suppliers`,
        changes: [
          {
            field: "importedSuppliers",
            before: "0",
            after: rows.slice(0, 6).map((r) => r.name).join(", ") + (rows.length > 6 ? ` (+${rows.length - 6} more)` : ""),
          },
        ],
      },
    );
    return rows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function importStocksBulk(
  actor: { uid: string; name: string },
  rows: {
    drug: DrugRecord;
    supplier: SupplierRecord;
    batchNo?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
  }[],
): Promise<number> {
  const path = "stocks/csv-import";
  try {
    const CHUNK = 150;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const r of rows.slice(i, i + CHUNK)) {
        const id = newId("stk");
        const qty = Math.round(r.quantity);
        batch.set(doc(db, "stocks", id), {
          drugId: r.drug.id,
          drugName: clamp(r.drug.name, FIELD_LIMITS.drugNameMax),
          supplierId: r.supplier.id,
          supplierName: clamp(r.supplier.name, FIELD_LIMITS.supplierNameMax),
          ...(r.batchNo?.trim()
            ? { batchNo: clamp(r.batchNo, FIELD_LIMITS.batchNoMax) }
            : {}),
          quantity: qty,
          remaining: qty,
          buyingPrice: Math.max(0, Math.round(r.buyingPriceCents)),
          sellingPrice: Math.max(1, Math.round(r.sellingPriceCents)),
          expiryDate: Timestamp.fromDate(r.expiryDate),
          quarantined: false,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await appendAuditEvent(
      actor,
      "CSV_IMPORT_STOCKS",
      `Bulk imported ${rows.length} stock batch(es) via CSV`,
      {
        entity: "CSV",
        target: `${rows.length} Stock Batches`,
        changes: [
          {
            field: "importedBatches",
            before: "0",
            after: rows.slice(0, 5).map((r) => `${r.drug.name} (${r.quantity})`).join(", ") + (rows.length > 5 ? ` (+${rows.length - 5} more)` : ""),
          },
        ],
      },
    );
    return rows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- One-Click Global Starter Seed (Manager only) ---
export async function seedStarterPharmacyCatalog(actor: {
  uid: string;
  name: string;
}): Promise<void> {
  const path = "drugs/seed";
  try {
    const existingDrugs = await getDocs(query(collection(db, "drugs"), limit(1)));
    if (!existingDrugs.empty) {
      return;
    }

    const parentBatch = writeBatch(db);
    const stockBatch = writeBatch(db);
    const sup1 = "sup_starter_medcore";
    const sup2 = "sup_starter_ceylon";

    parentBatch.set(doc(db, "suppliers", sup1), {
      name: "MedCore Global Pharma Distributors",
      phone: "+1-415-555-0182",
      email: "orders@medcoreglobal.example",
      location: "San Francisco / Global Hub",
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    parentBatch.set(doc(db, "suppliers", sup2), {
      name: "Ceylon LifeSciences Logistics",
      phone: "+94-11-255-0140",
      email: "supply@ceylonlifesciences.example",
      location: "Colombo",
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const starterDrugs = [
      { id: "drug_starter_01", stkId: "stk_starter_01", name: "Paracetamol 500mg", genericName: "Acetaminophen", category: "Analgesic", barcode: "890100100001", form: "Tablet", unit: "tabs", price: 150, reorder: 50, qty: 400, expDays: 365, sup: sup1 },
      { id: "drug_starter_02", stkId: "stk_starter_02", name: "Amoxicillin 500mg", genericName: "Amoxicillin Trihydrate", category: "Antibiotic", barcode: "890100100002", form: "Capsule", unit: "caps", price: 420, reorder: 30, qty: 180, expDays: 180, sup: sup1 },
      { id: "drug_starter_03", stkId: "stk_starter_03", name: "Omeprazole 20mg", genericName: "Omeprazole DR", category: "Gastrointestinal", barcode: "890100100003", form: "Capsule", unit: "caps", price: 380, reorder: 25, qty: 120, expDays: 14, sup: sup2 },
      { id: "drug_starter_04", stkId: "stk_starter_04", name: "Atorvastatin 20mg", genericName: "Atorvastatin Calcium", category: "Cardiovascular", barcode: "890100100004", form: "Tablet", unit: "tabs", price: 650, reorder: 20, qty: 90, expDays: 290, sup: sup1 },
      { id: "drug_starter_05", stkId: "stk_starter_05", name: "Metformin 500mg XR", genericName: "Metformin HCl", category: "Diabetes & Endocrine", barcode: "890100100005", form: "Tablet", unit: "tabs", price: 290, reorder: 40, qty: 8, expDays: 220, sup: sup2 },
      { id: "drug_starter_06", stkId: "stk_starter_06", name: "Salbutamol Inhaler 100mcg", genericName: "Albuterol Sulfate", category: "Respiratory", barcode: "890100100006", form: "Inhaler", unit: "pcs", price: 1250, reorder: 10, qty: 24, expDays: 420, sup: sup1 },
      { id: "drug_starter_07", stkId: "stk_starter_07", name: "Azithromycin 250mg", genericName: "Azithromycin Dihydrate", category: "Antibiotic", barcode: "890100100007", form: "Tablet", unit: "tabs", price: 540, reorder: 15, qty: 0, expDays: 300, sup: sup2 },
    ];

    for (const item of starterDrugs) {
      const drugId = item.id;
      parentBatch.set(doc(db, "drugs", drugId), {
        name: item.name,
        genericName: item.genericName,
        category: item.category,
        barcode: item.barcode,
        form: item.form,
        unit: item.unit,
        price: item.price,
        reorderLevel: item.reorder,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (item.qty > 0) {
        const stockId = item.stkId;
        stockBatch.set(doc(db, "stocks", stockId), {
          drugId,
          drugName: item.name,
          supplierId: item.sup,
          supplierName:
            item.sup === sup1
              ? "MedCore Global Pharma Distributors"
              : "Ceylon LifeSciences Logistics",
          batchNo: `B-${drugId.slice(-5).toUpperCase()}`,
          quantity: item.qty,
          remaining: item.qty,
          buyingPrice: Math.round(item.price * 0.65),
          sellingPrice: item.price,
          expiryDate: Timestamp.fromDate(
            new Date(Date.now() + item.expDays * 86_400_000),
          ),
          quarantined: false,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await parentBatch.commit();
    await stockBatch.commit();
    await appendAuditEvent(
      actor,
      "SYSTEM_SEED",
      "Initialized global starter catalog with 7 medicines and 2 suppliers",
      { entity: "System", target: "Starter Catalog" },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
