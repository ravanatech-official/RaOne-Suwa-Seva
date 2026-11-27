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
import { allocateFEFO } from "./fefo";
import { db, handleFirestoreError, OperationType } from "./firebase";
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

    // Ensure settings document exists when owner bootstraps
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
): Promise<void> {
  const id = newId("evt");
  const path = `auditEvents/${id}`;
  try {
    await setDoc(doc(db, "auditEvents", id), {
      userId: actor.uid,
      userName: clamp(actor.name || "Staff", 120),
      action: clamp(action, FIELD_LIMITS.actionMax),
      description: clamp(description, FIELD_LIMITS.descriptionMax),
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
      await updateDoc(doc(db, "drugs", id), base);
      await appendAuditEvent(actor, "DRUG_UPDATE", `Updated drug ${base.name}`);
    } else {
      await setDoc(doc(db, "drugs", id), {
        ...base,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await appendAuditEvent(actor, "DRUG_ADD", `Added drug ${base.name} to catalog`);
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
    await appendAuditEvent(actor, "DRUG_DELETE", `Deleted drug ${drug.name}`);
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
      await updateDoc(doc(db, "suppliers", id), base);
      await appendAuditEvent(actor, "SUPPLIER_UPDATE", `Updated supplier ${base.name}`);
    } else {
      await setDoc(doc(db, "suppliers", id), {
        ...base,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await appendAuditEvent(actor, "SUPPLIER_ADD", `Added supplier ${base.name}`);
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
    await appendAuditEvent(actor, "SUPPLIER_DELETE", `Deleted supplier ${supplier.name}`);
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
    batch.set(doc(db, "stocks", id), {
      drugId: input.drug.id,
      drugName: clamp(input.drug.name, FIELD_LIMITS.drugNameMax),
      supplierId: input.supplier.id,
      supplierName: clamp(input.supplier.name, FIELD_LIMITS.supplierNameMax),
      ...(input.batchNo?.trim()
        ? { batchNo: clamp(input.batchNo, FIELD_LIMITS.batchNoMax) }
        : {}),
      quantity: Math.round(input.quantity),
      remaining: Math.round(input.quantity),
      buyingPrice: Math.max(0, Math.round(input.buyingPriceCents)),
      sellingPrice: Math.max(1, Math.round(input.sellingPriceCents)),
      expiryDate: Timestamp.fromDate(input.expiryDate),
      quarantined: false,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (input.syncDrugPrice) {
      batch.update(doc(db, "drugs", input.drug.id), {
        price: Math.max(1, Math.round(input.sellingPriceCents)),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await appendAuditEvent(
      actor,
      "STOCK_ADD",
      `Received ${input.quantity} ${input.drug.unit} of ${input.drug.name} from ${input.supplier.name}`,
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
    await updateDoc(doc(db, "stocks", stock.id), {
      quarantined: !stock.quarantined,
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "STOCK_QUARANTINE",
      `${!stock.quarantined ? "Quarantined" : "Released"} batch ${stock.batchNo || stock.id} of ${stock.drugName}`,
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

  // Merge duplicate cart lines
  const merged = new Map<string, number>();
  for (const item of input.items) {
    merged.set(item.drugId, (merged.get(item.drugId) ?? 0) + item.qty);
  }
  const drugIds = [...merged.keys()];

  try {
    // Query candidate non-quarantined batches per drug before transaction, then
    // re-read each batch document inside runTransaction for strict serializability.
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
    let total = 0;

    await runTransaction(db, async (tx) => {
      const now = Date.now();
      const drugSnaps = new Map<string, DrugRecord>();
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
        drugSnaps.set(drugId, drug);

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

    await appendAuditEvent(actor, "SALE", `Completed sale ${serial} (${receiptItems.length} item lines)`);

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

    await runTransaction(db, async (tx) => {
      const drugSnap = await tx.get(doc(db, "drugs", input.drugId));
      if (!drugSnap.exists()) throw new Error("Selected drug not found.");
      const drug = drugSnap.data();
      if ((drug.price ?? 0) <= 0) throw new Error("That drug has no selling price set.");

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

      const amountOwed = drug.price * input.quantity;
      const deposit = Math.min(Math.max(0, input.depositCents), amountOwed);
      tx.set(doc(db, "debtors", debId), {
        name: clamp(input.name, FIELD_LIMITS.customerNameMax),
        phone: clamp(input.phone, FIELD_LIMITS.phoneMax),
        drugId: input.drugId,
        drugName: clamp(drug.name, FIELD_LIMITS.drugNameMax),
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

    await appendAuditEvent(actor, "DEBTOR_ADD", `Recorded credit sale for ${input.name}`);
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
    await runTransaction(db, async (tx) => {
      const ref = doc(db, "debtors", debtorId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error("Debtor record not found.");
      const d = snap.data();
      if (d.settled) throw new Error("This account is already settled.");
      customerName = d.name;
      const nextDeposit = Math.min(d.amountOwed, d.deposit + Math.max(1, amountCents));
      tx.update(ref, {
        deposit: nextDeposit,
        settled: nextDeposit >= d.amountOwed,
        updatedAt: serverTimestamp(),
      });
    });
    await appendAuditEvent(actor, "DEBTOR_REPAY", `Recorded repayment for ${customerName}`);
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
    await updateDoc(doc(db, "users", targetUid), {
      pfno: clamp(updates.pfno, FIELD_LIMITS.pfnoMax),
      firstName: clamp(updates.firstName, FIELD_LIMITS.firstNameMax),
      lastName: clamp(updates.lastName, FIELD_LIMITS.lastNameMax),
      role: updates.role,
      ...(updates.phone?.trim() ? { phone: clamp(updates.phone, FIELD_LIMITS.phoneMax) } : {}),
      active: updates.active,
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "STAFF_UPDATE",
      `Updated staff ${updates.firstName} ${updates.lastName} (${updates.role}, ${updates.active ? "Active" : "Disabled"})`,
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
    await setDoc(doc(db, "settings", "pharmacy"), {
      companyName: clamp(settings.companyName, FIELD_LIMITS.companyNameMax),
      appName: clamp(settings.appName, FIELD_LIMITS.appNameMax),
      currency: clamp(settings.currency, FIELD_LIMITS.currencyMax),
      branchName: clamp(settings.branchName, FIELD_LIMITS.branchNameMax),
      lowStockThreshold: Math.max(1, Math.min(10000, Math.round(settings.lowStockThreshold))),
      expiryAlertDays: Math.max(1, Math.min(365, Math.round(settings.expiryAlertDays))),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "SETTINGS_UPDATE",
      `Updated global settings (${settings.currency}, ${settings.branchName})`,
    );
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
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
