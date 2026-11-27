"use client";

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
} from "firebase/firestore";
import {
  auth,
  ConnectionCheckStatus,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from "@/lib/firebase";
import {
  computeDrugsWithLiveStock,
  ensureUserProfile,
  isBootstrapEmail,
  saveDrug as fsSaveDrug,
  removeDrug as fsRemoveDrug,
  saveSupplier as fsSaveSupplier,
  removeSupplier as fsRemoveSupplier,
  receiveStockBatch as fsReceiveStockBatch,
  toggleStockQuarantine as fsToggleStockQuarantine,
  removeStockBatch as fsRemoveStockBatch,
  completePosSale as fsCompletePosSale,
  fetchSaleItems as fsFetchSaleItems,
  createCreditDebtor as fsCreateCreditDebtor,
  recordDebtorRepayment as fsRecordDebtorRepayment,
  updateStaffMember as fsUpdateStaffMember,
  savePharmacySettings as fsSavePharmacySettings,
  seedStarterPharmacyCatalog as fsSeedStarterPharmacyCatalog,
} from "@/lib/firestore-service";
import {
  createInitialDemoState,
  DEMO_ACTOR,
  DEMO_PROFILE,
  demoCompletePosSale,
  demoCreateCreditDebtor,
  demoReceiveStockBatch,
  demoRecordDebtorRepayment,
  demoRemoveDrug,
  demoRemoveStockBatch,
  demoRemoveSupplier,
  demoSaveDrug,
  demoSavePharmacySettings,
  demoSaveSupplier,
  demoToggleStockQuarantine,
  demoUpdateStaffMember,
  type DemoSandboxState,
} from "@/lib/demo-sandbox";
import {
  AuditEventRecord,
  DebtorRecord,
  DEFAULT_SETTINGS,
  DrugRecord,
  DrugWithLiveStock,
  PaymentMethod,
  PharmacySettings,
  SaleItemRecord,
  SaleRecord,
  StockBatchRecord,
  SupplierRecord,
  UserProfile,
  UserRole,
} from "@/lib/pharmacy-types";

interface PharmacyContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isDemo: boolean;
  isAuthorized: boolean;
  isManager: boolean;
  connectionStatus: ConnectionCheckStatus | "checking";
  connectionDetail?: string;
  listenerError: string | null;
  clearListenerError: () => void;
  refreshConnection: () => Promise<void>;
  enterDemoMode: () => void;
  resetDemoData: () => void;
  settings: PharmacySettings;
  drugs: DrugRecord[];
  drugsWithStock: DrugWithLiveStock[];
  stocks: StockBatchRecord[];
  suppliers: SupplierRecord[];
  sales: SaleRecord[];
  debtors: DebtorRecord[];
  auditEvents: AuditEventRecord[];
  staff: UserProfile[];
  signInGoogle: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (
    email: string,
    password: string,
    firstName: string,
    lastName: string,
  ) => Promise<{ verificationSent: boolean }>;
  resendVerification: () => Promise<void>;
  logout: () => Promise<void>;
  // Unified actions (automatically isolate to Demo Sandbox when isDemo === true)
  saveDrug: (input: {
    id?: string;
    name: string;
    genericName?: string;
    category?: string;
    barcode?: string;
    form: string;
    unit: string;
    priceCents: number;
    reorderLevel: number;
  }) => Promise<void>;
  removeDrug: (drug: DrugWithLiveStock) => Promise<void>;
  saveSupplier: (input: {
    id?: string;
    name: string;
    phone: string;
    email?: string;
    address?: string;
    location?: string;
  }) => Promise<void>;
  removeSupplier: (supplier: SupplierRecord, activeBatchCount: number) => Promise<void>;
  receiveStockBatch: (input: {
    drug: DrugRecord;
    supplier: SupplierRecord;
    batchNo?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
    syncDrugPrice: boolean;
  }) => Promise<void>;
  toggleStockQuarantine: (stock: StockBatchRecord) => Promise<void>;
  removeStockBatch: (stock: StockBatchRecord) => Promise<void>;
  completePosSale: (input: {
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
  }) => Promise<SaleRecord>;
  fetchSaleItems: (saleId: string) => Promise<SaleItemRecord[]>;
  createCreditDebtor: (input: {
    name: string;
    phone: string;
    drugId: string;
    quantity: number;
    depositCents: number;
    dueDate?: Date | null;
  }) => Promise<void>;
  recordDebtorRepayment: (debtorId: string, amountCents: number) => Promise<void>;
  updateStaffMember: (
    targetUid: string,
    updates: {
      pfno: string;
      firstName: string;
      lastName: string;
      role: UserRole;
      phone?: string;
      active: boolean;
    },
  ) => Promise<void>;
  savePharmacySettings: (next: PharmacySettings) => Promise<void>;
  seedStarterPharmacyCatalog: () => Promise<void>;
}

const PharmacyContext = createContext<PharmacyContextValue | null>(null);

function toDate(val: unknown): Date {
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  return new Date();
}

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isDemo, setIsDemo] = useState(false);
  const [demoState, setDemoState] = useState<DemoSandboxState>(() =>
    createInitialDemoState(),
  );

  const [connectionStatus, setConnectionStatus] = useState<
    ConnectionCheckStatus | "checking"
  >("checking");
  const [connectionDetail, setConnectionDetail] = useState<string | undefined>();
  const [listenerError, setListenerError] = useState<string | null>(null);

  const [settings, setSettings] = useState<PharmacySettings>(DEFAULT_SETTINGS);
  const [drugs, setDrugs] = useState<DrugRecord[]>([]);
  const [stocks, setStocks] = useState<StockBatchRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [debtors, setDebtors] = useState<DebtorRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);
  const [staff, setStaff] = useState<UserProfile[]>([]);

  function clearListenerError() {
    setListenerError(null);
  }

  function reportSnapshotError(
    error: unknown,
    operationType: OperationType,
    path: string,
  ) {
    try {
      handleFirestoreError(error, operationType, path);
    } catch (err) {
      setListenerError(err instanceof Error ? err.message : String(err));
    }
  }

  async function refreshConnection() {
    setConnectionStatus("checking");
    const res = await testConnection();
    setConnectionStatus(res.status);
    setConnectionDetail(res.detail);
  }

  function enterDemoMode() {
    setListenerError(null);
    setDemoState(createInitialDemoState());
    setIsDemo(true);
  }

  function resetDemoData() {
    setDemoState(createInitialDemoState());
  }

  useEffect(() => {
    let active = true;
    testConnection().then((res) => {
      if (!active) return;
      setConnectionStatus(res.status);
      setConnectionDetail(res.detail);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setDrugs([]);
        setStocks([]);
        setSuppliers([]);
        setSales([]);
        setDebtors([]);
        setAuditEvents([]);
        setStaff([]);
        setAuthReady(true);
        return;
      }

      // Real user signed in -> exit demo mode to prevent mixing states
      setIsDemo(false);

      if (nextUser.email && nextUser.emailVerified) {
        try {
          const p = await ensureUserProfile({
            uid: nextUser.uid,
            email: nextUser.email,
            displayName: nextUser.displayName,
          });
          setProfile(p);
        } catch {
          setProfile(null);
        }
      } else {
        setProfile(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const isBootstrap = Boolean(user?.emailVerified && isBootstrapEmail(user?.email));
  const isRealAuthorized = Boolean(
    authReady &&
      user &&
      user.emailVerified &&
      (isBootstrap || (profile && profile.active)),
  );
  const isAuthorized = isDemo || isRealAuthorized;
  const isManager =
    isDemo ||
    Boolean(isRealAuthorized && (isBootstrap || profile?.role === "MANAGER"));

  // Attach real-time Firestore listeners only for verified non-demo production sessions
  useEffect(() => {
    if (isDemo || !isRealAuthorized || !user) return;

    const unsubs: (() => void)[] = [];

    unsubs.push(
      onSnapshot(
        doc(db, "users", user.uid),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            setProfile({
              uid: d.uid,
              pfno: d.pfno,
              firstName: d.firstName,
              lastName: d.lastName,
              email: d.email,
              role: d.role,
              phone: d.phone,
              active: d.active,
              createdAt: toDate(d.createdAt),
              updatedAt: toDate(d.updatedAt),
            });
          }
        },
        (error) => reportSnapshotError(error, OperationType.GET, `users/${user.uid}`),
      ),
    );

    unsubs.push(
      onSnapshot(
        doc(db, "settings", "pharmacy"),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            setSettings({
              companyName: d.companyName || DEFAULT_SETTINGS.companyName,
              appName: d.appName || DEFAULT_SETTINGS.appName,
              currency: d.currency || DEFAULT_SETTINGS.currency,
              branchName: d.branchName || DEFAULT_SETTINGS.branchName,
              lowStockThreshold: d.lowStockThreshold ?? DEFAULT_SETTINGS.lowStockThreshold,
              expiryAlertDays: d.expiryAlertDays ?? DEFAULT_SETTINGS.expiryAlertDays,
            });
          }
        },
        (error) => reportSnapshotError(error, OperationType.GET, "settings/pharmacy"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "drugs"), orderBy("name", "asc")),
        (snap) => {
          setDrugs(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                name: d.name,
                genericName: d.genericName,
                category: d.category,
                barcode: d.barcode,
                form: d.form,
                unit: d.unit,
                price: d.price,
                reorderLevel: d.reorderLevel ?? 10,
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "drugs"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "stocks"), orderBy("expiryDate", "asc")),
        (snap) => {
          setStocks(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                drugId: d.drugId,
                drugName: d.drugName,
                supplierId: d.supplierId,
                supplierName: d.supplierName,
                batchNo: d.batchNo,
                quantity: d.quantity,
                remaining: d.remaining,
                buyingPrice: d.buyingPrice,
                sellingPrice: d.sellingPrice,
                expiryDate: toDate(d.expiryDate),
                quarantined: Boolean(d.quarantined),
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "stocks"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "suppliers"), orderBy("name", "asc")),
        (snap) => {
          setSuppliers(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                name: d.name,
                phone: d.phone,
                email: d.email,
                address: d.address,
                location: d.location,
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "suppliers"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "sales"), orderBy("createdAt", "desc")),
        (snap) => {
          setSales(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                serial: d.serial,
                total: d.total,
                paid: d.paid,
                discount: d.discount,
                balance: d.balance,
                paymentMethod: d.paymentMethod || "CASH",
                customerName: d.customerName,
                itemCount: d.itemCount ?? 0,
                soldBy: d.soldBy,
                soldByName: d.soldByName || "Staff",
                createdAt: toDate(d.createdAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "sales"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "debtors"), orderBy("createdAt", "desc")),
        (snap) => {
          setDebtors(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                name: d.name,
                phone: d.phone,
                drugId: d.drugId,
                drugName: d.drugName,
                quantity: d.quantity,
                amountOwed: d.amountOwed,
                deposit: d.deposit,
                settled: Boolean(d.settled),
                dueDate: d.dueDate ? toDate(d.dueDate) : null,
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "debtors"),
      ),
    );

    if (isManager) {
      unsubs.push(
        onSnapshot(
          query(collection(db, "auditEvents"), orderBy("createdAt", "desc")),
          (snap) => {
            setAuditEvents(
              snap.docs.map((docSnap) => {
                const d = docSnap.data();
                return {
                  id: docSnap.id,
                  userId: d.userId,
                  userName: d.userName,
                  action: d.action,
                  description: d.description,
                  createdAt: toDate(d.createdAt),
                };
              }),
            );
          },
          (error) => reportSnapshotError(error, OperationType.LIST, "auditEvents"),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, "users"), orderBy("createdAt", "asc")),
          (snap) => {
            setStaff(
              snap.docs.map((docSnap) => {
                const d = docSnap.data();
                return {
                  uid: d.uid,
                  pfno: d.pfno,
                  firstName: d.firstName,
                  lastName: d.lastName,
                  email: d.email,
                  role: d.role,
                  phone: d.phone,
                  active: Boolean(d.active),
                  createdAt: toDate(d.createdAt),
                  updatedAt: toDate(d.updatedAt),
                };
              }),
            );
          },
          (error) => reportSnapshotError(error, OperationType.LIST, "users"),
        ),
      );
    }

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [isDemo, isRealAuthorized, isManager, user]);

  const effectiveProfile = isDemo ? DEMO_PROFILE : profile;
  const effectiveSettings = isDemo ? demoState.settings : settings;
  const effectiveDrugs = isDemo ? demoState.drugs : drugs;
  const effectiveStocks = isDemo ? demoState.stocks : stocks;
  const effectiveSuppliers = isDemo ? demoState.suppliers : suppliers;
  const effectiveSales = isDemo ? demoState.sales : sales;
  const effectiveDebtors = isDemo ? demoState.debtors : debtors;
  const effectiveAuditEvents = isDemo ? demoState.auditEvents : auditEvents;
  const effectiveStaff = isDemo ? demoState.staff : staff;

  const drugsWithStock = useMemo(
    () => computeDrugsWithLiveStock(effectiveDrugs, effectiveStocks),
    [effectiveDrugs, effectiveStocks],
  );

  function getActor(): { uid: string; name: string } {
    if (isDemo) return DEMO_ACTOR;
    if (!user) throw new Error("Authentication required.");
    const name = profile
      ? `${profile.firstName} ${profile.lastName}`
      : user.displayName || user.email || "Staff";
    return { uid: user.uid, name };
  }

  async function signInGoogle() {
    await signInWithPopup(auth, googleProvider);
  }

  async function signInEmail(email: string, password: string) {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }

  async function registerWithEmail(
    email: string,
    password: string,
    firstName: string,
    lastName: string,
  ) {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    await updateProfile(cred.user, {
      displayName: `${firstName.trim()} ${lastName.trim()}`.trim(),
    });
    await sendEmailVerification(cred.user);
    return { verificationSent: true };
  }

  async function resendVerification() {
    if (auth.currentUser && !auth.currentUser.emailVerified) {
      await sendEmailVerification(auth.currentUser);
    }
  }

  async function logout() {
    setIsDemo(false);
    if (auth.currentUser) {
      await signOut(auth);
    }
  }

  async function saveDrug(input: Parameters<PharmacyContextValue["saveDrug"]>[0]) {
    if (isDemo) {
      setDemoState((prev) => demoSaveDrug(prev, input));
      return;
    }
    await fsSaveDrug(getActor(), input);
  }

  async function removeDrug(drug: DrugWithLiveStock) {
    if (isDemo) {
      if (drug.available > 0) {
        throw new Error("Cannot delete a drug that still has sellable stock.");
      }
      setDemoState((prev) => demoRemoveDrug(prev, drug.id, drug.name));
      return;
    }
    await fsRemoveDrug(getActor(), drug);
  }

  async function saveSupplier(input: Parameters<PharmacyContextValue["saveSupplier"]>[0]) {
    if (isDemo) {
      setDemoState((prev) => demoSaveSupplier(prev, input));
      return;
    }
    await fsSaveSupplier(getActor(), input);
  }

  async function removeSupplier(supplier: SupplierRecord, activeBatchCount: number) {
    if (isDemo) {
      setDemoState((prev) => demoRemoveSupplier(prev, supplier, activeBatchCount));
      return;
    }
    await fsRemoveSupplier(getActor(), supplier, activeBatchCount);
  }

  async function receiveStockBatch(
    input: Parameters<PharmacyContextValue["receiveStockBatch"]>[0],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoReceiveStockBatch(prev, input));
      return;
    }
    await fsReceiveStockBatch(getActor(), input);
  }

  async function toggleStockQuarantine(stock: StockBatchRecord) {
    if (isDemo) {
      setDemoState((prev) => demoToggleStockQuarantine(prev, stock));
      return;
    }
    await fsToggleStockQuarantine(getActor(), stock);
  }

  async function removeStockBatch(stock: StockBatchRecord) {
    if (isDemo) {
      setDemoState((prev) => demoRemoveStockBatch(prev, stock));
      return;
    }
    await fsRemoveStockBatch(getActor(), stock);
  }

  async function completePosSale(
    input: Parameters<PharmacyContextValue["completePosSale"]>[0],
  ): Promise<SaleRecord> {
    if (isDemo) {
      const result = demoCompletePosSale(demoState, input);
      setDemoState(result.nextState);
      return result.sale;
    }
    return fsCompletePosSale(getActor(), input);
  }

  const fetchSaleItems = React.useCallback(
    async (saleId: string): Promise<SaleItemRecord[]> => {
      if (isDemo) {
        return demoState.saleItemsById[saleId] ?? [];
      }
      return fsFetchSaleItems(saleId);
    },
    [isDemo, demoState.saleItemsById],
  );

  async function createCreditDebtor(
    input: Parameters<PharmacyContextValue["createCreditDebtor"]>[0],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoCreateCreditDebtor(prev, input));
      return;
    }
    await fsCreateCreditDebtor(getActor(), input);
  }

  async function recordDebtorRepayment(debtorId: string, amountCents: number) {
    if (isDemo) {
      setDemoState((prev) => demoRecordDebtorRepayment(prev, debtorId, amountCents));
      return;
    }
    await fsRecordDebtorRepayment(getActor(), debtorId, amountCents);
  }

  async function updateStaffMember(
    targetUid: string,
    updates: Parameters<PharmacyContextValue["updateStaffMember"]>[1],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoUpdateStaffMember(prev, targetUid, updates));
      return;
    }
    await fsUpdateStaffMember(getActor(), targetUid, updates);
  }

  async function savePharmacySettings(next: PharmacySettings) {
    if (isDemo) {
      setDemoState((prev) => demoSavePharmacySettings(prev, next));
      return;
    }
    await fsSavePharmacySettings(getActor(), next);
  }

  async function seedStarterPharmacyCatalog() {
    if (isDemo) {
      resetDemoData();
      return;
    }
    await fsSeedStarterPharmacyCatalog(getActor());
  }

  const value: PharmacyContextValue = {
    user,
    profile: effectiveProfile,
    authReady: isDemo ? true : authReady,
    isDemo,
    isAuthorized,
    isManager,
    connectionStatus,
    connectionDetail,
    listenerError: isDemo ? null : listenerError,
    clearListenerError,
    refreshConnection,
    enterDemoMode,
    resetDemoData,
    settings: effectiveSettings,
    drugs: effectiveDrugs,
    drugsWithStock,
    stocks: effectiveStocks,
    suppliers: effectiveSuppliers,
    sales: effectiveSales,
    debtors: effectiveDebtors,
    auditEvents: effectiveAuditEvents,
    staff: effectiveStaff,
    signInGoogle,
    signInEmail,
    registerWithEmail,
    resendVerification,
    logout,
    saveDrug,
    removeDrug,
    saveSupplier,
    removeSupplier,
    receiveStockBatch,
    toggleStockQuarantine,
    removeStockBatch,
    completePosSale,
    fetchSaleItems,
    createCreditDebtor,
    recordDebtorRepayment,
    updateStaffMember,
    savePharmacySettings,
    seedStarterPharmacyCatalog,
  };

  return <PharmacyContext.Provider value={value}>{children}</PharmacyContext.Provider>;
}

export function usePharmacy() {
  const ctx = useContext(PharmacyContext);
  if (!ctx) throw new Error("usePharmacy must be used inside FirebaseProvider");
  return ctx;
}
