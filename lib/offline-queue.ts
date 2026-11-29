import type { PaymentMethod } from "./pharmacy-types";

export interface QueuedOfflineSale {
  localId: string;
  queuedAtIso: string;
  branchId?: string;
  items: { drugId: string; qty: number }[];
  paidCents: number;
  discountCents: number;
  paymentMethod: PaymentMethod;
  customerName?: string;
  loyaltyPhone?: string;
  loyaltyRedeemPoints?: number;
  insuranceProvider?: string;
  insurancePolicyNo?: string;
  insuranceClaimCents?: number;
  controlledPatientIdNo?: string;
  controlledDoctorRegNo?: string;
  controlledRxRef?: string;
  recordShortfallAsDebtor?: {
    name: string;
    phone: string;
    dueDateIso?: string | null;
  };
}

const DB_NAME = "raone_suwaseva_offline_v1";
const STORE_NAME = "pos_queue";
const FALLBACK_KEY = "raone_suwaseva_offline_pos_queue";

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "localId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function readFallback(): QueuedOfflineSale[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallback(list: QueuedOfflineSale[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(list));
  } catch {
    // Ignore quota errors
  }
}

export async function enqueueOfflineSale(sale: QueuedOfflineSale): Promise<void> {
  if (!hasIndexedDb()) {
    const cur = readFallback();
    writeFallback([...cur, sale]);
    return;
  }
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(sale);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const cur = readFallback();
    writeFallback([...cur, sale]);
  }
}

export async function listOfflineSales(): Promise<QueuedOfflineSale[]> {
  if (!hasIndexedDb()) {
    return readFallback();
  }
  try {
    const db = await openOfflineDb();
    const list = await new Promise<QueuedOfflineSale[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as QueuedOfflineSale[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list;
  } catch {
    return readFallback();
  }
}

export async function removeOfflineSale(localId: string): Promise<void> {
  if (!hasIndexedDb()) {
    writeFallback(readFallback().filter((item) => item.localId !== localId));
    return;
  }
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(localId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    writeFallback(readFallback().filter((item) => item.localId !== localId));
  }
}
