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
import {
  computeAuditEntryHashSync,
  GENESIS_AUDIT_HASH,
} from "./crypto-audit";
import { allocateFEFO } from "./fefo";
import { db, handleFirestoreError, OperationType } from "./firebase";
import { fromCents } from "./money";
import {
  AiProposalRecord,
  AiProposalStatus,
  BOOTSTRAP_OWNERS,
  BranchRecord,
  DEFAULT_SETTINGS,
  DeliveryStatus,
  DrugRecord,
  DrugWithLiveStock,
  FIELD_LIMITS,
  PaymentMethod,
  PharmacySettings,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  SaleItemRecord,
  SaleRecord,
  ScheduleClass,
  ShiftRecord,
  StockBatchRecord,
  StockTransferRecord,
  SupplierRecord,
  UserProfile,
  UserRole,
} from "./pharmacy-types";
import { anonymizePatientPiiSummary } from "./security-forensics";
import type { GeneratedProposalDraft } from "./agent-engine";
import { sendWebhookAlert } from "./webhook-client";

export const DEFAULT_MAIN_BRANCH_ID = "branch_main";

function clamp(str: string | undefined, max: number): string {
  return (str ?? "").trim().slice(0, max);
}

function makeSerial(prefix = "RSS"): string {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${t}-${r}`.slice(0, FIELD_LIMITS.serialMax);
}

function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function safeDocId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  return `${prefix}_${cleaned || "id"}`.slice(0, FIELD_LIMITS.idMax);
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
  "isControlled",
  "scheduleClass",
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
  "idleTimeoutMinutes",
  "maxDiscountPct",
  "requireStepUpForSensitive",
  "webhookUrl",
  "loyaltyEarnRate",
  "minMarginFloorPct",
  "safeDropThresholdCents",
  "enableAutoBlurPrivacy",
  "dailyReadBudgetLimit",
  "vatRatePct",
  "mdrRatePct",
  "canaryFlags",
  "whitelistedTerminals",
  "closedThroughMonth",
] as const;

const CRITICAL_WEBHOOK_ACTIONS = new Set([
  "DRUG_DELETE",
  "SUPPLIER_DELETE",
  "STOCK_DELETE",
  "STAFF_UPDATE",
  "SETTINGS_UPDATE",
  "SESSION_REVOKE",
  "SHIFT_APPROVE",
  "SALE_RETURN",
  "CONTROLLED_DISPENSE",
  "PO_GRN_RECEIVE",
]);

let cachedHeadHash = GENESIS_AUDIT_HASH;
let configuredWebhookUrl = "";

export function setAuditChainHeadHash(hash?: string | null): void {
  if (hash && /^[0-9a-f]{64}$/i.test(hash)) {
    cachedHeadHash = hash;
  }
}

export function setConfiguredWebhookUrl(url?: string): void {
  configuredWebhookUrl = (url ?? "").trim();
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
        totpEnabled: Boolean(d.totpEnabled),
        pinHash: d.pinHash,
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
    prevHash?: string;
    webhookUrl?: string;
  },
): Promise<void> {
  const id = newId("evt");
  const path = `auditEvents/${id}`;
  try {
    const cleanAction = clamp(action, FIELD_LIMITS.actionMax);
    const cleanDesc = clamp(description, FIELD_LIMITS.descriptionMax);
    const cleanName = clamp(actor.name || "Staff", 120);
    const entity = meta?.entity ? clamp(meta.entity, FIELD_LIMITS.entityMax) : "";
    const target = meta?.target ? clamp(meta.target, FIELD_LIMITS.targetMax) : "";
    const serialized = meta?.changes ? serializeChanges(meta.changes) : undefined;
    const prevHash = clamp(meta?.prevHash || cachedHeadHash || GENESIS_AUDIT_HASH, FIELD_LIMITS.hashMax);
    const entryHash = computeAuditEntryHashSync(prevHash, {
      userId: actor.uid,
      action: cleanAction,
      description: cleanDesc,
      entity: entity || undefined,
      target: target || undefined,
      changes: serialized,
    });

    await setDoc(doc(db, "auditEvents", id), {
      userId: actor.uid,
      userName: cleanName,
      action: cleanAction,
      description: cleanDesc,
      ...(entity ? { entity } : {}),
      ...(target ? { target } : {}),
      ...(serialized ? { changes: serialized } : {}),
      prevHash,
      entryHash,
      createdAt: serverTimestamp(),
    });
    cachedHeadHash = entryHash;

    const hookTarget = (meta?.webhookUrl ?? configuredWebhookUrl).trim();
    if (hookTarget && CRITICAL_WEBHOOK_ACTIONS.has(cleanAction)) {
      // Direct browser dispatch, fire-and-forget and possibly unconfirmed
      // (CORS). This auditEvents record above is the system of record.
      void sendWebhookAlert({
        webhookUrl: hookTarget,
        action: cleanAction,
        actorName: cleanName,
        description: cleanDesc,
        target: target || undefined,
      }).catch(() => {
        // Non-blocking webhook dispatch
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function computeDrugsWithLiveStock(
  drugs: DrugRecord[],
  stocks: StockBatchRecord[],
  branchFilterId?: string,
): DrugWithLiveStock[] {
  const now = Date.now();
  const filterActive =
    branchFilterId && branchFilterId !== "ALL" && branchFilterId.trim() !== "";
  return drugs.map((d) => {
    let available = 0;
    let expiredQty = 0;
    let quarantinedQty = 0;
    let nearestExpiry: Date | null = null;
    for (const s of stocks) {
      if (s.drugId !== d.id || s.remaining <= 0) continue;
      if (filterActive) {
        const effBranch = s.branchId || DEFAULT_MAIN_BRANCH_ID;
        if (effBranch !== branchFilterId) continue;
      }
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
    isControlled?: boolean;
    scheduleClass?: ScheduleClass;
  },
): Promise<void> {
  const id = input.id || newId("drug");
  const path = `drugs/${id}`;
  try {
    const scheduleClass: ScheduleClass =
      input.scheduleClass || (input.isControlled ? "CONTROLLED_S2" : "OTC");
    const isControlled = Boolean(
      input.isControlled ||
        scheduleClass === "CONTROLLED_S2" ||
        scheduleClass === "NARCOTIC_S3",
    );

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
      isControlled,
      scheduleClass,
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
    branchId?: string;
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
    const branchId = input.branchId?.trim() && input.branchId !== "ALL"
      ? clamp(input.branchId, FIELD_LIMITS.idMax)
      : undefined;

    batch.set(doc(db, "stocks", id), {
      drugId: input.drug.id,
      drugName: clamp(input.drug.name, FIELD_LIMITS.drugNameMax),
      supplierId: input.supplier.id,
      supplierName: clamp(input.supplier.name, FIELD_LIMITS.supplierNameMax),
      ...(input.batchNo?.trim()
        ? { batchNo: clamp(input.batchNo, FIELD_LIMITS.batchNoMax) }
        : {}),
      ...(branchId ? { branchId } : {}),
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

export interface ControlledComplianceInput {
  patientName: string;
  patientIdNo: string;
  doctorRegNo: string;
  prescriptionRef: string;
}

export interface PosSaleInput {
  items: { drugId: string; qty: number }[];
  paidCents: number;
  discountCents: number;
  paymentMethod: PaymentMethod;
  customerName?: string;
  branchId?: string;
  loyaltyPhone?: string;
  loyaltyPointsRedeemed?: number;
  loyaltyEarnRate?: number;
  insuranceProvider?: string;
  insurancePolicyNo?: string;
  insuranceClaimCents?: number;
  idempotencyKey?: string;
  splitTendersJson?: string;
  opdFeeCents?: number;
  vatCents?: number;
  mdrFeeCents?: number;
  hmacSignature?: string;
  controlledCompliance?: ControlledComplianceInput;
  recordShortfallAsDebtor?: {
    name: string;
    phone: string;
    dueDate?: Date | null;
  };
}

// --- Atomic FEFO Point-of-Sale Transaction ---
export async function completePosSale(
  actor: { uid: string; name: string },
  input: PosSaleInput,
): Promise<SaleRecord> {
  const saleId = newId("sale");
  const serial = makeSerial("RSS");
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

    const cleanLoyaltyPhone = clamp(input.loyaltyPhone, FIELD_LIMITS.phoneMax);
    const loyaltyDocId = cleanLoyaltyPhone ? safeDocId(cleanLoyaltyPhone, "cust") : null;
    const cleanBranchId =
      input.branchId && input.branchId !== "ALL"
        ? clamp(input.branchId, FIELD_LIMITS.idMax)
        : undefined;

    const receiptItems: SaleItemRecord[] = [];
    const batchDiffNotes: FieldChange[] = [];
    const controlledItems: { drug: DrugRecord; qty: number }[] = [];
    let total = 0;
    let cogsCents = 0;
    let earnedPoints = 0;
    const opdFee = Math.max(0, Math.round(input.opdFeeCents ?? 0));

    await runTransaction(db, async (tx) => {
      const now = Date.now();
      const batchAllocations: { stockId: string; newRemaining: number }[] = [];

      // READ PHASE
      const loyaltySnap = loyaltyDocId
        ? await tx.get(doc(db, "loyaltyCustomers", loyaltyDocId))
        : null;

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
          isControlled: Boolean(dData.isControlled),
          scheduleClass: dData.scheduleClass,
          createdBy: dData.createdBy,
          createdAt: dData.createdAt instanceof Timestamp ? dData.createdAt.toDate() : new Date(),
          updatedAt: dData.updatedAt instanceof Timestamp ? dData.updatedAt.toDate() : new Date(),
        };
        if (drug.price <= 0) throw new Error(`${drug.name} has no selling price set.`);

        const stockIds = candidateRefsByDrug.get(drugId) ?? [];
        const liveBatches: {
          id: string;
          remaining: number;
          expiryDate: Date;
          buyingPrice: number;
          mrpCents?: number;
        }[] = [];
        for (const sid of stockIds) {
          const sSnap = await tx.get(doc(db, "stocks", sid));
          if (!sSnap.exists()) continue;
          const s = sSnap.data();
          if (cleanBranchId) {
            const effBranch = (s.branchId as string | undefined) || DEFAULT_MAIN_BRANCH_ID;
            if (effBranch !== cleanBranchId) continue;
          }
          const exp = s.expiryDate instanceof Timestamp ? s.expiryDate.toDate() : new Date(0);
          if (!s.quarantined && s.remaining > 0 && exp.getTime() > now) {
            liveBatches.push({
              id: sid,
              remaining: s.remaining,
              expiryDate: exp,
              buyingPrice: typeof s.buyingPrice === "number" ? s.buyingPrice : 0,
              mrpCents: typeof s.mrpCents === "number" ? s.mrpCents : undefined,
            });
          }
        }

        const qty = merged.get(drugId)!;
        const allocations = allocateFEFO(liveBatches, qty);
        for (const alloc of allocations) {
          const b = liveBatches.find((x) => x.id === alloc.id)!;
          batchAllocations.push({ stockId: alloc.id, newRemaining: b.remaining - alloc.take });
          cogsCents += b.buyingPrice * alloc.take;
          batchDiffNotes.push({
            field: `${drug.name} stock`,
            before: String(b.remaining),
            after: String(b.remaining - alloc.take),
          });
        }

        if (
          drug.isControlled ||
          drug.scheduleClass === "CONTROLLED_S2" ||
          drug.scheduleClass === "NARCOTIC_S3"
        ) {
          controlledItems.push({ drug, qty });
        }

        const unitSelling =
          liveBatches[0]?.mrpCents && liveBatches[0].mrpCents > 0
            ? liveBatches[0].mrpCents
            : drug.price;
        total += unitSelling * qty;
        receiptItems.push({
          id: newId("si"),
          drugId: drug.id,
          drugName: drug.name,
          quantity: qty,
          price: unitSelling,
          unit: drug.unit,
        });
      }

      total += opdFee;

      if (input.discountCents > total) {
        throw new Error("Discount cannot exceed the sale total.");
      }
      if (controlledItems.length > 0 && !input.controlledCompliance) {
        throw new Error("Controlled / Schedule II-III compliance details are required before dispensing.");
      }

      const redeemedPoints = Math.max(0, Math.round(input.loyaltyPointsRedeemed ?? 0));
      const earnRate = Math.max(0, Math.round(input.loyaltyEarnRate ?? 1));
      const netSpend = Math.max(0, total - input.discountCents);
      earnedPoints = cleanLoyaltyPhone ? Math.floor(netSpend / 100) * earnRate : 0;
      const balance = input.paidCents + input.discountCents - total;

      // WRITE PHASE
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
        ...(cleanBranchId ? { branchId: cleanBranchId } : {}),
        ...(cleanLoyaltyPhone ? { loyaltyPhone: cleanLoyaltyPhone } : {}),
        ...(cleanLoyaltyPhone ? { loyaltyPointsEarned: earnedPoints } : {}),
        ...(redeemedPoints > 0 ? { loyaltyPointsRedeemed: redeemedPoints } : {}),
        ...(input.insuranceProvider?.trim()
          ? { insuranceProvider: clamp(input.insuranceProvider, FIELD_LIMITS.providerNameMax) }
          : {}),
        ...(input.insurancePolicyNo?.trim()
          ? { insurancePolicyNo: clamp(input.insurancePolicyNo, FIELD_LIMITS.policyNoMax) }
          : {}),
        ...(typeof input.insuranceClaimCents === "number" && input.insuranceClaimCents > 0
          ? { insuranceClaimCents: Math.round(input.insuranceClaimCents) }
          : {}),
        ...(input.idempotencyKey ? { idempotencyKey: clamp(input.idempotencyKey, 128) } : {}),
        ...(input.splitTendersJson ? { splitTendersJson: clamp(input.splitTendersJson, 600) } : {}),
        ...(opdFee > 0 ? { opdFeeCents: opdFee } : {}),
        ...(typeof input.vatCents === "number" && input.vatCents > 0
          ? { vatCents: Math.round(input.vatCents) }
          : {}),
        cogsCents,
        ...(typeof input.mdrFeeCents === "number" && input.mdrFeeCents > 0
          ? { mdrFeeCents: Math.round(input.mdrFeeCents) }
          : {}),
        ...(input.hmacSignature ? { hmacSignature: clamp(input.hmacSignature, 128) } : {}),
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

      if (controlledItems.length > 0 && input.controlledCompliance) {
        for (const c of controlledItems) {
          const ctrlId = newId("ctrl");
          tx.set(doc(db, "controlledRegister", ctrlId), {
            saleSerial: serial,
            drugId: c.drug.id,
            drugName: c.drug.name,
            scheduleClass: c.drug.scheduleClass || "CONTROLLED_S2",
            quantity: c.qty,
            unit: c.drug.unit,
            patientName: clamp(input.controlledCompliance.patientName, FIELD_LIMITS.customerNameMax),
            patientIdNo: clamp(input.controlledCompliance.patientIdNo, FIELD_LIMITS.regNoMax),
            doctorRegNo: clamp(input.controlledCompliance.doctorRegNo, FIELD_LIMITS.regNoMax),
            prescriptionRef: clamp(input.controlledCompliance.prescriptionRef, FIELD_LIMITS.regNoMax),
            dispensedBy: actor.uid,
            dispensedByName: clamp(actor.name || "Staff", 120),
            createdAt: serverTimestamp(),
          });
        }
      }

      if (loyaltyDocId && cleanLoyaltyPhone) {
        if (loyaltySnap && loyaltySnap.exists()) {
          const ld = loyaltySnap.data();
          const currentPts = typeof ld.points === "number" ? ld.points : 0;
          const nextPts = Math.max(0, currentPts - redeemedPoints + earnedPoints);
          tx.update(doc(db, "loyaltyCustomers", loyaltyDocId), {
            name: clamp(input.customerName || ld.name || "Loyalty Member", FIELD_LIMITS.customerNameMax),
            points: nextPts,
            lifetimeSpendCents: Math.min(1_000_000_000, (ld.lifetimeSpendCents ?? 0) + netSpend),
            visits: (ld.visits ?? 0) + 1,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(doc(db, "loyaltyCustomers", loyaltyDocId), {
            phone: cleanLoyaltyPhone,
            name: clamp(input.customerName || "Loyalty Member", FIELD_LIMITS.customerNameMax),
            points: Math.max(0, earnedPoints - redeemedPoints),
            lifetimeSpendCents: Math.min(1_000_000_000, netSpend),
            visits: 1,
            createdBy: actor.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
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
      controlledItems.length > 0 ? "CONTROLLED_DISPENSE" : "SALE",
      `Completed sale ${serial} (${receiptItems.length} item lines · total ${fmtCents(total)})${
        controlledItems.length > 0 ? ` · Controlled Register logged (${controlledItems.length} Schedule item)` : ""
      }`,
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
      branchId: cleanBranchId,
      loyaltyPhone: cleanLoyaltyPhone || undefined,
      loyaltyPointsEarned: cleanLoyaltyPhone ? earnedPoints : undefined,
      loyaltyPointsRedeemed: input.loyaltyPointsRedeemed || undefined,
      insuranceProvider: input.insuranceProvider?.trim() || undefined,
      insurancePolicyNo: input.insurancePolicyNo?.trim() || undefined,
      insuranceClaimCents: input.insuranceClaimCents || undefined,
      idempotencyKey: input.idempotencyKey,
      splitTendersJson: input.splitTendersJson,
      opdFeeCents: opdFee > 0 ? opdFee : undefined,
      vatCents: input.vatCents,
      cogsCents,
      mdrFeeCents: input.mdrFeeCents,
      hmacSignature: input.hmacSignature,
      itemCount: receiptItems.length,
      soldBy: actor.uid,
      soldByName: actor.name,
      createdAt: new Date(),
      items: receiptItems,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "INSUFFICIENT_STOCK" ||
        error.message.includes("price") ||
        error.message.includes("Discount") ||
        error.message.includes("Controlled") ||
        error.message.includes("longer exists"))
    ) {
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

/**
 * Receipt authenticity check (zero-cost replacement for server HMAC
 * sign/verify): does this serial exist in Firestore `sales`, and with what
 * total? Checked online this is stronger than a printed signature; offline
 * paper-only verification is not possible. Single-field equality query, no
 * composite index needed.
 */
export async function findSaleBySerial(serial: string): Promise<{
  id: string;
  serial: string;
  total: number;
  discount: number;
  paid: number;
  paymentMethod: string;
  voided: boolean;
} | null> {
  const clean = serial.trim().slice(0, FIELD_LIMITS.serialMax);
  if (!clean) return null;
  const snap = await getDocs(
    query(collection(db, "sales"), where("serial", "==", clean), limit(1)),
  );
  const found = snap.docs[0];
  if (!found) return null;
  const data = found.data();
  return {
    id: found.id,
    serial: String(data.serial ?? clean),
    total: Number(data.total ?? 0),
    discount: Number(data.discount ?? 0),
    paid: Number(data.paid ?? 0),
    paymentMethod: String(data.paymentMethod ?? ""),
    voided: Boolean(data.voided),
  };
}

// --- Sales Returns & Credit Notes ---
export async function processSaleReturn(
  actor: { uid: string; name: string },
  isManager: boolean,
  input: {
    sale: SaleRecord;
    drugId: string;
    drugName: string;
    quantity: number;
    refundCents: number;
    restocked: boolean;
    reason: string;
    stocks: StockBatchRecord[];
  },
): Promise<void> {
  if (input.restocked && !isManager) {
    throw new Error("Manager approval is required to return sealed stock back onto shelves. Uncheck Restock to log a damaged quarantine return.");
  }
  const returnId = newId("ret");
  const creditNoteNo = makeSerial("CN");
  const path = `returns/${returnId}`;

  try {
    const batch = writeBatch(db);
    let actuallyRestocked = false;

    if (input.restocked && isManager) {
      let remToRestore = Math.round(input.quantity);
      const candidates = input.stocks
        .filter((s) => s.drugId === input.drugId && s.remaining < s.quantity && !s.quarantined)
        .sort((a, b) => b.expiryDate.getTime() - a.expiryDate.getTime());

      for (const s of candidates) {
        if (remToRestore <= 0) break;
        const capacity = s.quantity - s.remaining;
        const add = Math.min(remToRestore, capacity);
        if (add > 0) {
          batch.update(doc(db, "stocks", s.id), {
            remaining: s.remaining + add,
            updatedAt: serverTimestamp(),
          });
          remToRestore -= add;
          actuallyRestocked = true;
        }
      }
    }

    batch.set(doc(db, "returns", returnId), {
      creditNoteNo,
      saleId: input.sale.id,
      saleSerial: clamp(input.sale.serial, FIELD_LIMITS.serialMax),
      drugId: input.drugId,
      drugName: clamp(input.drugName, FIELD_LIMITS.drugNameMax),
      quantity: Math.max(1, Math.round(input.quantity)),
      refundCents: Math.max(0, Math.round(input.refundCents)),
      restocked: actuallyRestocked,
      reason: clamp(input.reason, FIELD_LIMITS.notesMax),
      processedBy: actor.uid,
      processedByName: clamp(actor.name || "Staff", 120),
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    await appendAuditEvent(
      actor,
      "SALE_RETURN",
      `Issued credit note ${creditNoteNo} for sale ${input.sale.serial} (${input.drugName} x${input.quantity} · refund ${fmtCents(input.refundCents)})`,
      {
        entity: "Return",
        target: creditNoteNo,
        changes: [
          { field: "refundCents", before: "0.00", after: fmtCents(input.refundCents) },
          { field: "restocked", before: "false", after: String(actuallyRestocked) },
          { field: "reason", before: "—", after: input.reason.slice(0, 80) },
        ],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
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

// --- Purchase Orders & GRN ---
export async function createPurchaseOrder(
  actor: { uid: string; name: string },
  input: {
    supplier: SupplierRecord;
    items: { drug: DrugRecord; orderedQty: number; unitCostCents: number }[];
    notes?: string;
    markOrdered?: boolean;
  },
): Promise<void> {
  const poId = newId("po");
  const poNumber = makeSerial("PO");
  const path = `purchaseOrders/${poId}`;
  try {
    const itemsSummary = JSON.stringify(
      input.items.map((it) => ({
        drugId: it.drug.id,
        drugName: it.drug.name,
        unit: it.drug.unit,
        orderedQty: Math.max(1, Math.round(it.orderedQty)),
        unitCostCents: Math.max(0, Math.round(it.unitCostCents)),
      })),
    ).slice(0, FIELD_LIMITS.changesMax);

    const totalCostCents = input.items.reduce(
      (s, it) => s + Math.max(1, Math.round(it.orderedQty)) * Math.max(0, Math.round(it.unitCostCents)),
      0,
    );
    const status: PurchaseOrderStatus = input.markOrdered ? "ORDERED" : "DRAFT";

    await setDoc(doc(db, "purchaseOrders", poId), {
      poNumber,
      supplierId: input.supplier.id,
      supplierName: clamp(input.supplier.name, FIELD_LIMITS.supplierNameMax),
      status,
      itemsCount: input.items.length,
      totalCostCents,
      itemsSummary,
      ...(input.notes?.trim() ? { notes: clamp(input.notes, FIELD_LIMITS.notesMax) } : {}),
      createdBy: actor.uid,
      createdByName: clamp(actor.name || "Manager", 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await appendAuditEvent(
      actor,
      "PO_CREATE",
      `Created Purchase Order ${poNumber} for ${input.supplier.name} (${input.items.length} SKU lines)`,
      {
        entity: "PurchaseOrder",
        target: poNumber,
        changes: [
          { field: "status", before: "—", after: status },
          { field: "totalCost", before: "0.00", after: fmtCents(totalCostCents) },
        ],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePurchaseOrderStatus(
  actor: { uid: string; name: string },
  po: PurchaseOrderRecord,
  status: PurchaseOrderStatus,
): Promise<void> {
  const path = `purchaseOrders/${po.id}`;
  try {
    await updateDoc(doc(db, "purchaseOrders", po.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "PO_STATUS",
      `Updated PO ${po.poNumber} status to ${status}`,
      {
        entity: "PurchaseOrder",
        target: po.poNumber,
        changes: [{ field: "status", before: po.status, after: status }],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function receivePurchaseOrderGrn(
  actor: { uid: string; name: string },
  po: PurchaseOrderRecord,
  grnLines: {
    drug: DrugRecord;
    supplier: SupplierRecord;
    batchNo?: string;
    branchId?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
  }[],
): Promise<void> {
  const path = `purchaseOrders/${po.id}`;
  try {
    const batch = writeBatch(db);
    for (const line of grnLines) {
      const stkId = newId("stk");
      const qty = Math.max(1, Math.round(line.quantity));
      const cleanBranch =
        line.branchId && line.branchId !== "ALL"
          ? clamp(line.branchId, FIELD_LIMITS.idMax)
          : undefined;
      batch.set(doc(db, "stocks", stkId), {
        drugId: line.drug.id,
        drugName: clamp(line.drug.name, FIELD_LIMITS.drugNameMax),
        supplierId: line.supplier.id,
        supplierName: clamp(line.supplier.name, FIELD_LIMITS.supplierNameMax),
        ...(line.batchNo?.trim()
          ? { batchNo: clamp(line.batchNo, FIELD_LIMITS.batchNoMax) }
          : {}),
        ...(cleanBranch ? { branchId: cleanBranch } : {}),
        quantity: qty,
        remaining: qty,
        buyingPrice: Math.max(0, Math.round(line.buyingPriceCents)),
        sellingPrice: Math.max(1, Math.round(line.sellingPriceCents)),
        expiryDate: Timestamp.fromDate(line.expiryDate),
        quarantined: false,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.update(doc(db, "purchaseOrders", po.id), {
      status: "RECEIVED",
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await appendAuditEvent(
      actor,
      "PO_GRN_RECEIVE",
      `Received GRN for PO ${po.poNumber} (${grnLines.length} stock batches added)`,
      {
        entity: "PurchaseOrder",
        target: po.poNumber,
        changes: [
          { field: "status", before: po.status, after: "RECEIVED" },
          { field: "batchesAdded", before: "0", after: String(grnLines.length) },
        ],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Multi-Branch & Inter-Branch Stock Transfers ---
export async function saveBranch(
  actor: { uid: string; name: string },
  input: {
    id?: string;
    code: string;
    name: string;
    city?: string;
    phone?: string;
    active: boolean;
  },
): Promise<void> {
  const id = input.id || newId("branch");
  const path = `branches/${id}`;
  try {
    const base = {
      code: clamp(input.code, FIELD_LIMITS.pfnoMax).toUpperCase(),
      name: clamp(input.name, FIELD_LIMITS.branchNameMax),
      ...(input.city?.trim() ? { city: clamp(input.city, FIELD_LIMITS.locationMax) } : {}),
      ...(input.phone?.trim() ? { phone: clamp(input.phone, FIELD_LIMITS.phoneMax) } : {}),
      active: Boolean(input.active),
      updatedAt: serverTimestamp(),
    };
    if (input.id) {
      await updateDoc(doc(db, "branches", id), base);
      await appendAuditEvent(actor, "BRANCH_UPDATE", `Updated branch ${base.name}`, {
        entity: "Branch",
        target: base.name,
      });
    } else {
      await setDoc(doc(db, "branches", id), {
        ...base,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await appendAuditEvent(actor, "BRANCH_ADD", `Added branch ${base.name} (${base.code})`, {
        entity: "Branch",
        target: base.name,
      });
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function createStockTransfer(
  actor: { uid: string; name: string },
  input: {
    fromBranch: BranchRecord;
    toBranch: BranchRecord;
    drug: DrugRecord;
    quantity: number;
    notes?: string;
  },
): Promise<void> {
  if (input.fromBranch.id === input.toBranch.id) {
    throw new Error("Source and destination branches must be different.");
  }
  const id = newId("stn");
  const path = `stockTransfers/${id}`;
  try {
    await setDoc(doc(db, "stockTransfers", id), {
      fromBranchId: input.fromBranch.id,
      fromBranchName: clamp(input.fromBranch.name, FIELD_LIMITS.branchNameMax),
      toBranchId: input.toBranch.id,
      toBranchName: clamp(input.toBranch.name, FIELD_LIMITS.branchNameMax),
      drugId: input.drug.id,
      drugName: clamp(input.drug.name, FIELD_LIMITS.drugNameMax),
      quantity: Math.max(1, Math.round(input.quantity)),
      status: "PENDING",
      ...(input.notes?.trim() ? { notes: clamp(input.notes, FIELD_LIMITS.notesMax) } : {}),
      createdBy: actor.uid,
      createdByName: clamp(actor.name || "Manager", 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "STN_CREATE",
      `Requested transfer of ${input.quantity} ${input.drug.name} (${input.fromBranch.name} -> ${input.toBranch.name})`,
      { entity: "StockTransfer", target: input.drug.name },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function completeStockTransfer(
  actor: { uid: string; name: string },
  transfer: StockTransferRecord,
  action: "COMPLETED" | "CANCELLED",
  stocks: StockBatchRecord[],
): Promise<void> {
  const path = `stockTransfers/${transfer.id}`;
  try {
    if (action === "CANCELLED") {
      await updateDoc(doc(db, "stockTransfers", transfer.id), {
        status: "CANCELLED",
        updatedAt: serverTimestamp(),
      });
      await appendAuditEvent(actor, "STN_CANCEL", `Cancelled transfer of ${transfer.drugName}`, {
        entity: "StockTransfer",
        target: transfer.drugName,
      });
      return;
    }

    const nowMs = Date.now();
    const candidates = stocks
      .filter(
        (s) =>
          s.drugId === transfer.drugId &&
          !s.quarantined &&
          s.remaining > 0 &&
          s.expiryDate.getTime() > nowMs &&
          (s.branchId || DEFAULT_MAIN_BRANCH_ID) === transfer.fromBranchId,
      )
      .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());

    const allocations = allocateFEFO(candidates, transfer.quantity);
    const batch = writeBatch(db);

    for (const alloc of allocations) {
      const src = candidates.find((c) => c.id === alloc.id)!;
      batch.update(doc(db, "stocks", src.id), {
        remaining: src.remaining - alloc.take,
        updatedAt: serverTimestamp(),
      });
      const destId = newId("stk");
      batch.set(doc(db, "stocks", destId), {
        drugId: src.drugId,
        drugName: src.drugName,
        supplierId: src.supplierId,
        supplierName: src.supplierName,
        ...(src.batchNo ? { batchNo: src.batchNo } : {}),
        branchId: transfer.toBranchId,
        quantity: alloc.take,
        remaining: alloc.take,
        buyingPrice: src.buyingPrice,
        sellingPrice: src.sellingPrice,
        expiryDate: Timestamp.fromDate(src.expiryDate),
        quarantined: false,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, "stockTransfers", transfer.id), {
      status: "COMPLETED",
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    await appendAuditEvent(
      actor,
      "STN_COMPLETE",
      `Completed transfer of ${transfer.quantity} ${transfer.drugName} to ${transfer.toBranchName}`,
      {
        entity: "StockTransfer",
        target: transfer.drugName,
        changes: [
          { field: "from", before: transfer.fromBranchName, after: transfer.toBranchName },
          { field: "quantity", before: "0", after: String(transfer.quantity) },
        ],
      },
    );
  } catch (error) {
    if (error instanceof Error && error.message === "INSUFFICIENT_STOCK") {
      throw new Error("Source branch does not have enough non-expired stock for this transfer.");
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Cashier Shifts ---
export async function openCashierShift(
  actor: { uid: string; name: string },
  openingFloatCents: number,
  branchId?: string,
  notes?: string,
): Promise<void> {
  const id = newId("shift");
  const path = `shifts/${id}`;
  try {
    const cleanFloat = Math.max(0, Math.round(openingFloatCents));
    const cleanBranch =
      branchId && branchId !== "ALL" ? clamp(branchId, FIELD_LIMITS.idMax) : undefined;
    await setDoc(doc(db, "shifts", id), {
      ...(cleanBranch ? { branchId: cleanBranch } : {}),
      cashierUid: actor.uid,
      cashierName: clamp(actor.name || "Cashier", 120),
      openingFloatCents: cleanFloat,
      expectedCashCents: cleanFloat,
      status: "OPEN",
      ...(notes?.trim() ? { notes: clamp(notes, FIELD_LIMITS.notesMax) } : {}),
      openedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "SHIFT_OPEN",
      `Opened cashier shift with float ${fmtCents(cleanFloat)}`,
      { entity: "Shift", target: actor.name },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function closeCashierShift(
  actor: { uid: string; name: string },
  shift: ShiftRecord,
  expectedCashCents: number,
  actualCashCents: number,
  notes?: string,
): Promise<void> {
  const path = `shifts/${shift.id}`;
  try {
    const exp = Math.max(0, Math.round(expectedCashCents));
    const act = Math.max(0, Math.round(actualCashCents));
    const variance = act - exp;
    await updateDoc(doc(db, "shifts", shift.id), {
      expectedCashCents: exp,
      actualCashCents: act,
      varianceCents: variance,
      status: "CLOSED",
      ...(notes?.trim() ? { notes: clamp(notes, FIELD_LIMITS.notesMax) } : {}),
      closedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "SHIFT_CLOSE",
      `Closed shift (expected ${fmtCents(exp)}, counted ${fmtCents(act)}, variance ${fmtCents(variance)})`,
      {
        entity: "Shift",
        target: shift.cashierName,
        changes: [
          { field: "expectedCash", before: fmtCents(shift.openingFloatCents), after: fmtCents(exp) },
          { field: "actualCash", before: "—", after: fmtCents(act) },
          { field: "variance", before: "0.00", after: fmtCents(variance) },
        ],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function approveCashierShift(
  actor: { uid: string; name: string },
  shift: ShiftRecord,
): Promise<void> {
  const path = `shifts/${shift.id}`;
  try {
    await updateDoc(doc(db, "shifts", shift.id), {
      status: "APPROVED",
      managerApprovedBy: clamp(actor.name || "Manager", 120),
    });
    await appendAuditEvent(
      actor,
      "SHIFT_APPROVE",
      `Approved shift reconciliation for ${shift.cashierName}`,
      {
        entity: "Shift",
        target: shift.cashierName,
        changes: [{ field: "status", before: shift.status, after: "APPROVED" }],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Loyalty Customers ---
export async function upsertLoyaltyCustomer(
  actor: { uid: string; name: string },
  phone: string,
  name: string,
): Promise<void> {
  const cleanPhone = clamp(phone, FIELD_LIMITS.phoneMax);
  const id = safeDocId(cleanPhone, "cust");
  const path = `loyaltyCustomers/${id}`;
  try {
    const ref = doc(db, "loyaltyCustomers", id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        name: clamp(name, FIELD_LIMITS.customerNameMax),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        phone: cleanPhone,
        name: clamp(name, FIELD_LIMITS.customerNameMax),
        points: 0,
        lifetimeSpendCents: 0,
        visits: 0,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Staff Session Registry ---
export async function registerStaffSession(params: {
  sessionId: string;
  uid: string;
  userName: string;
  email: string;
  role: UserRole;
  deviceLabel: string;
  branchName: string;
}): Promise<void> {
  try {
    await setDoc(doc(db, "sessions", params.sessionId), {
      uid: params.uid,
      userName: clamp(params.userName || "Staff", 120),
      email: clamp(params.email, FIELD_LIMITS.emailMax),
      role: params.role,
      deviceLabel: clamp(params.deviceLabel, FIELD_LIMITS.deviceLabelMax),
      branchName: clamp(params.branchName || "Main Branch", FIELD_LIMITS.branchNameMax),
      revoked: false,
      lastActiveAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking session telemetry registration
  }
}

export async function heartbeatStaffSession(sessionId: string): Promise<void> {
  try {
    await updateDoc(doc(db, "sessions", sessionId), {
      lastActiveAt: serverTimestamp(),
    });
  } catch {
    // Ignore transient offline heartbeat failure
  }
}

export async function revokeStaffSession(
  actor: { uid: string; name: string },
  sessionId: string,
  targetUserName: string,
): Promise<void> {
  const path = `sessions/${sessionId}`;
  try {
    await updateDoc(doc(db, "sessions", sessionId), {
      revoked: true,
      lastActiveAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "SESSION_REVOKE",
      `Remotely revoked active session for ${targetUserName}`,
      {
        entity: "Session",
        target: targetUserName,
        changes: [{ field: "revoked", before: "false", after: "true" }],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Staff Management & Security Profile ---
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

export async function updateUserSecurityProfile(
  actor: { uid: string; name: string },
  targetUid: string,
  updates: { totpEnabled?: boolean; pinHash?: string },
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, "users", targetUid), {
      ...(typeof updates.totpEnabled === "boolean"
        ? { totpEnabled: updates.totpEnabled }
        : {}),
      ...(updates.pinHash !== undefined
        ? { pinHash: clamp(updates.pinHash, FIELD_LIMITS.pinHashMax) }
        : {}),
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "SECURITY_UPDATE",
      `Updated MFA / Step-Up PIN security configuration for ${actor.name}`,
      {
        entity: "Security",
        target: actor.name,
        changes: [
          ...(typeof updates.totpEnabled === "boolean"
            ? [{ field: "totpEnabled", before: "—", after: String(updates.totpEnabled) }]
            : []),
          ...(updates.pinHash ? [{ field: "stepUpPin", before: "—", after: "Configured" }] : []),
        ],
      },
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
      idleTimeoutMinutes: Math.max(
        1,
        Math.min(480, Math.round(settings.idleTimeoutMinutes ?? DEFAULT_SETTINGS.idleTimeoutMinutes!)),
      ),
      maxDiscountPct: Math.max(
        0,
        Math.min(100, Math.round(settings.maxDiscountPct ?? DEFAULT_SETTINGS.maxDiscountPct!)),
      ),
      requireStepUpForSensitive: Boolean(settings.requireStepUpForSensitive),
      webhookUrl: clamp(settings.webhookUrl, FIELD_LIMITS.webhookUrlMax),
      loyaltyEarnRate: Math.max(
        0,
        Math.min(100, Math.round(settings.loyaltyEarnRate ?? DEFAULT_SETTINGS.loyaltyEarnRate!)),
      ),
      minMarginFloorPct: Math.max(
        0,
        Math.min(100, Number(settings.minMarginFloorPct ?? DEFAULT_SETTINGS.minMarginFloorPct!)),
      ),
      safeDropThresholdCents: Math.max(
        0,
        Math.round(settings.safeDropThresholdCents ?? DEFAULT_SETTINGS.safeDropThresholdCents!),
      ),
      enableAutoBlurPrivacy: Boolean(
        settings.enableAutoBlurPrivacy ?? DEFAULT_SETTINGS.enableAutoBlurPrivacy,
      ),
      dailyReadBudgetLimit: Math.max(
        1000,
        Math.round(settings.dailyReadBudgetLimit ?? DEFAULT_SETTINGS.dailyReadBudgetLimit!),
      ),
      vatRatePct: Math.max(0, Math.min(100, Number(settings.vatRatePct ?? 0))),
      mdrRatePct: Math.max(0, Math.min(50, Number(settings.mdrRatePct ?? 2.5))),
      canaryFlags: clamp(settings.canaryFlags ?? DEFAULT_SETTINGS.canaryFlags, 300),
      whitelistedTerminals: clamp(settings.whitelistedTerminals ?? "", 300),
      closedThroughMonth: clamp(settings.closedThroughMonth ?? "", 16),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, nextFields);
    setConfiguredWebhookUrl(nextFields.webhookUrl);
    const changes = computeFieldChanges(
      beforeData,
      nextFields,
      SETTINGS_AUDIT_FIELDS,
    );
    await appendAuditEvent(
      actor,
      "SETTINGS_UPDATE",
      `Updated global settings (${nextFields.currency}, ${nextFields.branchName})`,
      { entity: "Settings", target: "Global Configuration", changes, webhookUrl: nextFields.webhookUrl },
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
    isControlled?: boolean;
    scheduleClass?: ScheduleClass;
  }[],
): Promise<number> {
  const path = "drugs/csv-import";
  try {
    const CHUNK = 150;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const r of rows.slice(i, i + CHUNK)) {
        const id = newId("drug");
        const sc: ScheduleClass = r.scheduleClass || (r.isControlled ? "CONTROLLED_S2" : "OTC");
        const ctrl = Boolean(r.isControlled || sc === "CONTROLLED_S2" || sc === "NARCOTIC_S3");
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
          isControlled: ctrl,
          scheduleClass: sc,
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
      { id: "drug_starter_01", stkId: "stk_starter_01", name: "Paracetamol 500mg", genericName: "Acetaminophen", category: "Analgesic", barcode: "890100100001", form: "Tablet", unit: "tabs", price: 150, reorder: 50, qty: 400, expDays: 365, sup: sup1, sc: "OTC" as ScheduleClass },
      { id: "drug_starter_02", stkId: "stk_starter_02", name: "Amoxicillin 500mg", genericName: "Amoxicillin Trihydrate", category: "Antibiotic", barcode: "890100100002", form: "Capsule", unit: "caps", price: 420, reorder: 30, qty: 180, expDays: 180, sup: sup1, sc: "PRESCRIPTION" as ScheduleClass },
      { id: "drug_starter_03", stkId: "stk_starter_03", name: "Omeprazole 20mg", genericName: "Omeprazole DR", category: "Gastrointestinal", barcode: "890100100003", form: "Capsule", unit: "caps", price: 380, reorder: 25, qty: 120, expDays: 14, sup: sup2, sc: "PRESCRIPTION" as ScheduleClass },
      { id: "drug_starter_04", stkId: "stk_starter_04", name: "Atorvastatin 20mg", genericName: "Atorvastatin Calcium", category: "Cardiovascular", barcode: "890100100004", form: "Tablet", unit: "tabs", price: 650, reorder: 20, qty: 90, expDays: 290, sup: sup1, sc: "PRESCRIPTION" as ScheduleClass },
      { id: "drug_starter_05", stkId: "stk_starter_05", name: "Metformin 500mg XR", genericName: "Metformin HCl", category: "Diabetes & Endocrine", barcode: "890100100005", form: "Tablet", unit: "tabs", price: 290, reorder: 40, qty: 8, expDays: 220, sup: sup2, sc: "PRESCRIPTION" as ScheduleClass },
      { id: "drug_starter_06", stkId: "stk_starter_06", name: "Salbutamol Inhaler 100mcg", genericName: "Albuterol Sulfate", category: "Respiratory", barcode: "890100100006", form: "Inhaler", unit: "pcs", price: 1250, reorder: 10, qty: 24, expDays: 420, sup: sup1, sc: "PRESCRIPTION" as ScheduleClass },
      { id: "drug_starter_07", stkId: "stk_starter_07", name: "Azithromycin 250mg", genericName: "Azithromycin Dihydrate", category: "Antibiotic", barcode: "890100100007", form: "Tablet", unit: "tabs", price: 540, reorder: 15, qty: 0, expDays: 300, sup: sup2, sc: "PRESCRIPTION" as ScheduleClass },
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
        isControlled: false,
        scheduleClass: item.sc,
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

// --- Autonomous Pharmacy Agent Proposals (Manager-only) ---
export async function saveAiProposalsBatch(
  actor: { uid: string; name: string },
  drafts: GeneratedProposalDraft[],
  existingProposals: AiProposalRecord[],
): Promise<number> {
  const pendingKeys = new Set(
    existingProposals
      .filter((p) => p.status === "PENDING")
      .map((p) => p.proposalKey),
  );
  const toCreate = drafts
    .filter((d) => !pendingKeys.has(d.proposalKey))
    .slice(0, 20);
  if (toCreate.length === 0) return 0;

  const path = "aiProposals/batch";
  try {
    const batch = writeBatch(db);
    for (const draft of toCreate) {
      const id = newId("aip");
      batch.set(doc(db, "aiProposals", id), {
        proposalKey: clamp(draft.proposalKey, FIELD_LIMITS.idMax),
        type: draft.type,
        severity: draft.severity,
        title: clamp(draft.title, FIELD_LIMITS.proposalTitleMax),
        summary: clamp(draft.summary, FIELD_LIMITS.proposalSummaryMax),
        recommendedAction: clamp(draft.recommendedAction, 200),
        payloadJson: clamp(draft.payloadJson, FIELD_LIMITS.payloadJsonMax),
        status: "PENDING" satisfies AiProposalStatus,
        createdBy: actor.uid,
        createdByName: clamp(actor.name || "Manager", 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    await appendAuditEvent(
      actor,
      "AI_AGENT_SCAN",
      `Autonomous Pharmacy Agent generated ${toCreate.length} new approval proposal(s)`,
      {
        entity: "AiProposal",
        target: `${toCreate.length} Proposal(s)`,
        changes: [
          {
            field: "proposalsCreated",
            before: "0",
            after: toCreate.map((d) => d.type).slice(0, 5).join(", "),
          },
        ],
      },
    );
    return toCreate.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function reviewAiProposal(
  actor: { uid: string; name: string },
  proposal: AiProposalRecord,
  nextStatus: "APPROVED" | "DISMISSED",
): Promise<void> {
  const path = `aiProposals/${proposal.id}`;
  try {
    await updateDoc(doc(db, "aiProposals", proposal.id), {
      status: nextStatus,
      reviewedByName: clamp(actor.name || "Manager", 120),
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      nextStatus === "APPROVED" ? "AI_AGENT_APPROVE" : "AI_AGENT_DISMISS",
      `${nextStatus === "APPROVED" ? "Approved" : "Dismissed"} Autonomous Agent proposal: ${proposal.title}`,
      {
        entity: "AiProposal",
        target: proposal.title,
        changes: [
          { field: "status", before: proposal.status, after: nextStatus },
          { field: "type", before: "—", after: proposal.type },
        ],
      },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Super-Graded Operational Extensions (Cold-Chain, Expenses, Wastage, Families, Deliveries, Drawer, Erasure) ---
export async function logColdChainReading(
  actor: { uid: string; name: string },
  input: {
    unitName: string;
    tempCelsius: number;
    excursionBatchIds: string[];
    notes?: string;
  },
): Promise<void> {
  const id = newId("cc");
  const path = `coldChainLogs/${id}`;
  const inRange = input.tempCelsius >= 2 && input.tempCelsius <= 8;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "coldChainLogs", id), {
      unitName: clamp(input.unitName, 80),
      tempCelsius: Number(input.tempCelsius.toFixed(1)),
      inRange,
      excursionBatchesFlagged: input.excursionBatchIds.length,
      ...(input.notes?.trim() ? { notes: clamp(input.notes, FIELD_LIMITS.notesMax) } : {}),
      recordedBy: actor.uid,
      recordedByName: clamp(actor.name || "Staff", 120),
      createdAt: serverTimestamp(),
    });
    if (!inRange) {
      for (const stockId of input.excursionBatchIds) {
        batch.update(doc(db, "stocks", stockId), {
          quarantined: true,
          lastTempC: Number(input.tempCelsius.toFixed(1)),
          lastTempAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
    await appendAuditEvent(
      actor,
      inRange ? "COLD_CHAIN_LOG" : "COLD_CHAIN_EXCURSION",
      `${input.unitName} logged at ${input.tempCelsius.toFixed(1)}°C (${inRange ? "2-8°C OK" : `EXCURSION: quarantined ${input.excursionBatchIds.length} batch(es)`})`,
      { entity: "ColdChain", target: input.unitName },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordPettyExpense(
  actor: { uid: string; name: string },
  input: {
    category: string;
    description: string;
    amountCents: number;
    voucherRef?: string;
    branchId?: string;
  },
): Promise<void> {
  const id = newId("exp");
  const path = `pettyExpenses/${id}`;
  try {
    await setDoc(doc(db, "pettyExpenses", id), {
      category: clamp(input.category, 64),
      description: clamp(input.description, 300),
      amountCents: Math.max(1, Math.round(input.amountCents)),
      ...(input.voucherRef?.trim() ? { voucherRef: clamp(input.voucherRef, 64) } : {}),
      ...(input.branchId && input.branchId !== "ALL" ? { branchId: clamp(input.branchId, 128) } : {}),
      recordedBy: actor.uid,
      recordedByName: clamp(actor.name || "Staff", 120),
      createdAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "PETTY_EXPENSE",
      `Recorded ${input.category} expense of ${fmtCents(input.amountCents)}: ${input.description}`,
      { entity: "PettyExpense", target: input.category },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordNarcoticWastage(
  actor: { uid: string; name: string },
  input: {
    drugId: string;
    drugName: string;
    batchNo?: string;
    quantity: number;
    reason: string;
    witnessName: string;
    witnessRegNo: string;
  },
): Promise<void> {
  const id = newId("nw");
  const path = `narcoticWastage/${id}`;
  try {
    await setDoc(doc(db, "narcoticWastage", id), {
      drugId: clamp(input.drugId, FIELD_LIMITS.idMax),
      drugName: clamp(input.drugName, FIELD_LIMITS.drugNameMax),
      ...(input.batchNo?.trim() ? { batchNo: clamp(input.batchNo, FIELD_LIMITS.batchNoMax) } : {}),
      quantity: Math.max(1, Math.round(input.quantity)),
      reason: clamp(input.reason, 300),
      witnessName: clamp(input.witnessName, 120),
      witnessRegNo: clamp(input.witnessRegNo, 64),
      recordedBy: actor.uid,
      recordedByName: clamp(actor.name || "Staff", 120),
      createdAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "NARCOTIC_WASTAGE",
      `Logged dual-witness wastage of ${input.quantity} ${input.drugName} (Witness: ${input.witnessName})`,
      { entity: "NarcoticWastage", target: input.drugName },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function savePatientFamily(
  actor: { uid: string; name: string },
  input: {
    id?: string;
    householdName: string;
    primaryPhone: string;
    membersSummary: string;
    sharedAllergies?: string;
    chronicConditions?: string;
    adherenceScore?: number;
  },
): Promise<void> {
  const id = input.id || newId("fam");
  const path = `patientFamilies/${id}`;
  try {
    const payload = {
      householdName: clamp(input.householdName, 120),
      primaryPhone: clamp(input.primaryPhone, 40),
      membersSummary: clamp(input.membersSummary, 400),
      ...(input.sharedAllergies?.trim() ? { sharedAllergies: clamp(input.sharedAllergies, 300) } : {}),
      ...(input.chronicConditions?.trim()
        ? { chronicConditions: clamp(input.chronicConditions, 300) }
        : {}),
      ...(typeof input.adherenceScore === "number"
        ? { adherenceScore: Math.max(0, Math.min(100, Math.round(input.adherenceScore))) }
        : {}),
      updatedAt: serverTimestamp(),
    };
    if (input.id) {
      await updateDoc(doc(db, "patientFamilies", id), payload);
    } else {
      await setDoc(doc(db, "patientFamilies", id), {
        ...payload,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    }
    await appendAuditEvent(
      actor,
      "PATIENT_FAMILY_SAVE",
      `Saved family clinical graph for ${payload.householdName}`,
      { entity: "PatientFamily", target: payload.householdName },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createDeliveryDispatch(
  actor: { uid: string; name: string },
  input: {
    saleSerial: string;
    patientName: string;
    patientPhone: string;
    address: string;
    riderName: string;
    notes?: string;
  },
): Promise<void> {
  const id = newId("del");
  const otpCode = String(Math.floor(100000 + Math.random() * 900000));
  const path = `deliveries/${id}`;
  try {
    await setDoc(doc(db, "deliveries", id), {
      saleSerial: clamp(input.saleSerial, 48),
      patientName: clamp(input.patientName, 120),
      patientPhone: clamp(input.patientPhone, 40),
      address: clamp(input.address, 240),
      riderName: clamp(input.riderName, 120),
      otpCode,
      status: "DISPATCHED" satisfies DeliveryStatus,
      ...(input.notes?.trim() ? { notes: clamp(input.notes, 300) } : {}),
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "DELIVERY_DISPATCH",
      `Dispatched ${input.saleSerial} via ${input.riderName} (OTP issued)`,
      { entity: "Delivery", target: input.saleSerial },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateDeliveryDispatchStatus(
  actor: { uid: string; name: string },
  deliveryId: string,
  saleSerial: string,
  status: DeliveryStatus,
): Promise<void> {
  const path = `deliveries/${deliveryId}`;
  try {
    await updateDoc(doc(db, "deliveries", deliveryId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "DELIVERY_UPDATE",
      `Marked delivery ${saleSerial} as ${status}`,
      { entity: "Delivery", target: saleSerial },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordNoSaleDrawerOpen(
  actor: { uid: string; name: string },
  openShift: ShiftRecord | undefined,
  reason: string,
): Promise<void> {
  if (openShift) {
    await updateDoc(doc(db, "shifts", openShift.id), {
      noSaleOpens: (openShift.noSaleOpens ?? 0) + 1,
    });
  }
  await appendAuditEvent(
    actor,
    "NO_SALE_DRAWER",
    `No-Sale Cash Drawer opened by ${actor.name}: ${reason || "Manual Drawer Check"}`,
    { entity: "Shift", target: openShift?.id || "POS Counter" },
  );
}

export async function anonymizeDebtorPii(
  actor: { uid: string; name: string },
  debtorId: string,
  originalName: string,
): Promise<void> {
  const path = `debtors/${debtorId}`;
  try {
    const token = anonymizePatientPiiSummary(`${debtorId}:${originalName}`);
    await updateDoc(doc(db, "debtors", debtorId), {
      name: token,
      phone: "ERASED",
      updatedAt: serverTimestamp(),
    });
    await appendAuditEvent(
      actor,
      "PII_ERASURE",
      `Anonymized PII for settled debtor record ${debtorId} per privacy request`,
      { entity: "Privacy", target: token },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

