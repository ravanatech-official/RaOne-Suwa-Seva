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
} from "@/lib/firestore-service";
import {
  AuditEventRecord,
  DebtorRecord,
  DEFAULT_SETTINGS,
  DrugRecord,
  DrugWithLiveStock,
  PharmacySettings,
  SaleRecord,
  StockBatchRecord,
  SupplierRecord,
  UserProfile,
} from "@/lib/pharmacy-types";

interface PharmacyContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isAuthorized: boolean;
  isManager: boolean;
  connectionStatus: ConnectionCheckStatus | "checking";
  connectionDetail?: string;
  listenerError: string | null;
  clearListenerError: () => void;
  refreshConnection: () => Promise<void>;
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
  const isAuthorized = Boolean(
    authReady &&
      user &&
      user.emailVerified &&
      (isBootstrap || (profile && profile.active)),
  );
  const isManager = Boolean(
    isAuthorized && (isBootstrap || profile?.role === "MANAGER"),
  );

  // Attach real-time Firestore listeners only after auth is ready & verified staff
  useEffect(() => {
    if (!isAuthorized || !user) return;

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
  }, [isAuthorized, isManager, user]);

  const drugsWithStock = useMemo(
    () => computeDrugsWithLiveStock(drugs, stocks),
    [drugs, stocks],
  );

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
    await signOut(auth);
  }

  const value: PharmacyContextValue = {
    user,
    profile,
    authReady,
    isAuthorized,
    isManager,
    connectionStatus,
    connectionDetail,
    listenerError,
    clearListenerError,
    refreshConnection,
    settings,
    drugs,
    drugsWithStock,
    stocks,
    suppliers,
    sales,
    debtors,
    auditEvents,
    staff,
    signInGoogle,
    signInEmail,
    registerWithEmail,
    resendVerification,
    logout,
  };

  return <PharmacyContext.Provider value={value}>{children}</PharmacyContext.Provider>;
}

export function usePharmacy() {
  const ctx = useContext(PharmacyContext);
  if (!ctx) throw new Error("usePharmacy must be used inside FirebaseProvider");
  return ctx;
}
