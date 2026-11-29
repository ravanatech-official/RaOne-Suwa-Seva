"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
} from "firebase/firestore";
import { recordAgentFeedback, runAutonomousPharmacyScan } from "@/lib/agent-engine";
import type { SanitizedTelemetryDigest } from "@/lib/ai-sanitizer";
import type { FieldChange } from "@/lib/audit-diff";
import { trackBlazeRead } from "@/lib/blaze-ops";
import { sha256HexSync } from "@/lib/crypto-audit";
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
  anonymizeDebtorPii as fsAnonymizeDebtorPii,
  appendAuditEvent,
  approveCashierShift as fsApproveCashierShift,
  closeCashierShift as fsCloseCashierShift,
  completePosSale as fsCompletePosSale,
  completeStockTransfer as fsCompleteStockTransfer,
  computeDrugsWithLiveStock,
  createCreditDebtor as fsCreateCreditDebtor,
  createDeliveryDispatch as fsCreateDeliveryDispatch,
  createPurchaseOrder as fsCreatePurchaseOrder,
  createStockTransfer as fsCreateStockTransfer,
  DEFAULT_MAIN_BRANCH_ID,
  ensureUserProfile,
  fetchSaleItems as fsFetchSaleItems,
  heartbeatStaffSession,
  importDrugsBulk as fsImportDrugsBulk,
  importStocksBulk as fsImportStocksBulk,
  importSuppliersBulk as fsImportSuppliersBulk,
  isBootstrapEmail,
  logColdChainReading as fsLogColdChainReading,
  openCashierShift as fsOpenCashierShift,
  type PosSaleInput,
  processSaleReturn as fsProcessSaleReturn,
  receivePurchaseOrderGrn as fsReceivePurchaseOrderGrn,
  receiveStockBatch as fsReceiveStockBatch,
  recordDebtorRepayment as fsRecordDebtorRepayment,
  recordNarcoticWastage as fsRecordNarcoticWastage,
  recordNoSaleDrawerOpen as fsRecordNoSaleDrawerOpen,
  recordPettyExpense as fsRecordPettyExpense,
  registerStaffSession,
  removeDrug as fsRemoveDrug,
  removeStockBatch as fsRemoveStockBatch,
  removeSupplier as fsRemoveSupplier,
  reviewAiProposal as fsReviewAiProposal,
  revokeStaffSession as fsRevokeStaffSession,
  saveAiProposalsBatch as fsSaveAiProposalsBatch,
  saveBranch as fsSaveBranch,
  saveDrug as fsSaveDrug,
  savePatientFamily as fsSavePatientFamily,
  savePharmacySettings as fsSavePharmacySettings,
  saveSupplier as fsSaveSupplier,
  seedStarterPharmacyCatalog as fsSeedStarterPharmacyCatalog,
  setAuditChainHeadHash,
  setConfiguredWebhookUrl,
  toggleStockQuarantine as fsToggleStockQuarantine,
  updateDeliveryDispatchStatus as fsUpdateDeliveryDispatchStatus,
  updatePurchaseOrderStatus as fsUpdatePurchaseOrderStatus,
  updateStaffMember as fsUpdateStaffMember,
  updateUserSecurityProfile as fsUpdateUserSecurityProfile,
  upsertLoyaltyCustomer as fsUpsertLoyaltyCustomer,
} from "@/lib/firestore-service";
import {
  createInitialDemoState,
  DEMO_ACTOR,
  DEMO_PROFILE,
  demoAnonymizeDebtorPii,
  demoApproveCashierShift,
  demoCloseCashierShift,
  demoCompletePosSale,
  demoCompleteStockTransfer,
  demoCreateCreditDebtor,
  demoCreateDeliveryDispatch,
  demoCreatePurchaseOrder,
  demoCreateStockTransfer,
  demoImportDrugsBulk,
  demoImportStocksBulk,
  demoImportSuppliersBulk,
  demoLogActivity,
  demoLogColdChainReading,
  demoOpenCashierShift,
  demoProcessSaleReturn,
  demoReceivePurchaseOrderGrn,
  demoReceiveStockBatch,
  demoRecordDebtorRepayment,
  demoRecordNarcoticWastage,
  demoRecordNoSaleDrawerOpen,
  demoRecordPettyExpense,
  demoRemoveDrug,
  demoRemoveStockBatch,
  demoRemoveSupplier,
  demoReviewAiProposal,
  demoRevokeSession,
  demoSaveAiProposals,
  demoSaveBranch,
  demoSaveDrug,
  demoSavePatientFamily,
  demoSavePharmacySettings,
  demoSaveSupplier,
  demoToggleStockQuarantine,
  demoUpdateDeliveryDispatchStatus,
  demoUpdatePurchaseOrderStatus,
  demoUpdateStaffMember,
  type DemoSandboxState,
} from "@/lib/demo-sandbox";
import {
  enqueueOfflineSale,
  listOfflineSales,
  type QueuedOfflineSale,
  removeOfflineSale,
} from "@/lib/offline-queue";
import {
  AiProposalRecord,
  AuditEventRecord,
  BranchRecord,
  ColdChainLogRecord,
  ControlledRegisterRecord,
  DebtorRecord,
  DEFAULT_SETTINGS,
  DeliveryDispatchRecord,
  DeliveryStatus,
  DrugRecord,
  DrugWithLiveStock,
  LoyaltyCustomerRecord,
  NarcoticWastageRecord,
  PatientFamilyRecord,
  PettyExpenseRecord,
  PharmacySettings,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  ReturnRecord,
  SaleItemRecord,
  SaleRecord,
  ScheduleClass,
  SessionRecord,
  ShiftRecord,
  StockBatchRecord,
  StockTransferRecord,
  SupplierRecord,
  UserProfile,
  UserRole,
} from "@/lib/pharmacy-types";

export interface JarvisCartQueueItem {
  drugId: string;
  drugName: string;
  qty: number;
  unit: string;
}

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
  // Network & Offline Sync
  isOnline: boolean;
  queuedSalesCount: number;
  queuedSales: QueuedOfflineSale[];
  syncOfflineSales: () => Promise<number>;
  // Security & Session Control
  isLocked: boolean;
  sessionRevoked: boolean;
  lockTerminal: () => void;
  unlockTerminalWithPin: (pin: string) => boolean;
  resumeUnlockedSession: () => void;
  activeBranchId: string;
  setActiveBranchId: (id: string) => void;
  // Data Collections
  settings: PharmacySettings;
  drugs: DrugRecord[];
  drugsWithStock: DrugWithLiveStock[];
  stocks: StockBatchRecord[];
  suppliers: SupplierRecord[];
  sales: SaleRecord[];
  debtors: DebtorRecord[];
  auditEvents: AuditEventRecord[];
  staff: UserProfile[];
  branches: BranchRecord[];
  stockTransfers: StockTransferRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  controlledRegister: ControlledRegisterRecord[];
  returns: ReturnRecord[];
  shifts: ShiftRecord[];
  loyaltyCustomers: LoyaltyCustomerRecord[];
  sessions: SessionRecord[];
  aiProposals: AiProposalRecord[];
  coldChainLogs: ColdChainLogRecord[];
  pettyExpenses: PettyExpenseRecord[];
  narcoticWastage: NarcoticWastageRecord[];
  patientFamilies: PatientFamilyRecord[];
  deliveries: DeliveryDispatchRecord[];
  agentDigest: SanitizedTelemetryDigest;
  // Global J.A.R.V.I.S Copilot State
  jarvisOpen: boolean;
  setJarvisOpen: (open: boolean) => void;
  jarvisCartQueue: JarvisCartQueueItem[];
  queueJarvisCartItems: (items: JarvisCartQueueItem[]) => void;
  clearJarvisCartQueue: () => void;
  // Real-time Owner Change Alert & Unread Audit Feed
  unreadAuditCount: number;
  latestAlertEvent: AuditEventRecord | null;
  dismissAuditAlert: () => void;
  markAuditRead: () => void;
  // Auth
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
  // Core Operations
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
    isControlled?: boolean;
    scheduleClass?: ScheduleClass;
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
    branchId?: string;
    quantity: number;
    buyingPriceCents: number;
    sellingPriceCents: number;
    expiryDate: Date;
    syncDrugPrice: boolean;
  }) => Promise<void>;
  toggleStockQuarantine: (stock: StockBatchRecord) => Promise<void>;
  removeStockBatch: (stock: StockBatchRecord) => Promise<void>;
  completePosSale: (input: PosSaleInput) => Promise<SaleRecord>;
  fetchSaleItems: (saleId: string) => Promise<SaleItemRecord[]>;
  processSaleReturn: (input: {
    sale: SaleRecord;
    drugId: string;
    drugName: string;
    quantity: number;
    refundCents: number;
    restocked: boolean;
    reason: string;
  }) => Promise<void>;
  createCreditDebtor: (input: {
    name: string;
    phone: string;
    drugId: string;
    quantity: number;
    depositCents: number;
    dueDate?: Date | null;
  }) => Promise<void>;
  recordDebtorRepayment: (debtorId: string, amountCents: number) => Promise<void>;
  createPurchaseOrder: (input: {
    supplier: SupplierRecord;
    items: { drug: DrugRecord; orderedQty: number; unitCostCents: number }[];
    notes?: string;
    markOrdered?: boolean;
  }) => Promise<void>;
  updatePurchaseOrderStatus: (
    po: PurchaseOrderRecord,
    status: PurchaseOrderStatus,
  ) => Promise<void>;
  receivePurchaseOrderGrn: (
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
  ) => Promise<void>;
  saveBranch: (input: {
    id?: string;
    code: string;
    name: string;
    city?: string;
    phone?: string;
    active: boolean;
  }) => Promise<void>;
  createStockTransfer: (input: {
    fromBranch: BranchRecord;
    toBranch: BranchRecord;
    drug: DrugRecord;
    quantity: number;
    notes?: string;
  }) => Promise<void>;
  completeStockTransfer: (
    transfer: StockTransferRecord,
    action: "COMPLETED" | "CANCELLED",
  ) => Promise<void>;
  openCashierShift: (
    openingFloatCents: number,
    branchId?: string,
    notes?: string,
  ) => Promise<void>;
  closeCashierShift: (
    shift: ShiftRecord,
    expectedCashCents: number,
    actualCashCents: number,
    notes?: string,
  ) => Promise<void>;
  approveCashierShift: (shift: ShiftRecord) => Promise<void>;
  upsertLoyaltyCustomer: (phone: string, name: string) => Promise<void>;
  revokeStaffSession: (sessionId: string, targetUserName: string) => Promise<void>;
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
  updateMySecurityProfile: (updates: {
    totpEnabled?: boolean;
    pin?: string;
  }) => Promise<void>;
  savePharmacySettings: (next: PharmacySettings) => Promise<void>;
  seedStarterPharmacyCatalog: () => Promise<void>;
  importDrugsBulk: (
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
  ) => Promise<number>;
  importSuppliersBulk: (
    rows: {
      name: string;
      phone: string;
      email?: string;
      location?: string;
      address?: string;
    }[],
  ) => Promise<number>;
  importStocksBulk: (
    rows: {
      drug: DrugRecord;
      supplier: SupplierRecord;
      batchNo?: string;
      quantity: number;
      buyingPriceCents: number;
      sellingPriceCents: number;
      expiryDate: Date;
    }[],
  ) => Promise<number>;
  recordCsvExport: (entity: string, rowCount: number) => Promise<void>;
  runAutonomousScan: () => Promise<number>;
  approveAiProposal: (proposal: AiProposalRecord) => Promise<void>;
  dismissAiProposal: (proposal: AiProposalRecord) => Promise<void>;
  logColdChainReading: (input: {
    unitName: string;
    tempCelsius: number;
    excursionBatchIds: string[];
    notes?: string;
  }) => Promise<void>;
  recordPettyExpense: (input: {
    category: string;
    description: string;
    amountCents: number;
    voucherRef?: string;
    branchId?: string;
  }) => Promise<void>;
  recordNarcoticWastage: (input: {
    drugId: string;
    drugName: string;
    batchNo?: string;
    quantity: number;
    reason: string;
    witnessName: string;
    witnessRegNo: string;
  }) => Promise<void>;
  savePatientFamily: (input: {
    id?: string;
    householdName: string;
    primaryPhone: string;
    membersSummary: string;
    sharedAllergies?: string;
    chronicConditions?: string;
    adherenceScore?: number;
  }) => Promise<void>;
  createDeliveryDispatch: (input: {
    saleSerial: string;
    patientName: string;
    patientPhone: string;
    address: string;
    riderName: string;
    notes?: string;
  }) => Promise<void>;
  updateDeliveryDispatchStatus: (
    deliveryId: string,
    saleSerial: string,
    status: DeliveryStatus,
  ) => Promise<void>;
  recordNoSaleDrawerOpen: (reason: string) => Promise<void>;
  anonymizeDebtorPii: (debtorId: string, originalName: string) => Promise<void>;
}

const PharmacyContext = createContext<PharmacyContextValue | null>(null);

function toDate(val: unknown): Date {
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  return new Date();
}

function getDeviceLabel(): string {
  if (typeof navigator === "undefined") return "POS Terminal";
  const ua = navigator.userAgent;
  const os = /Windows/i.test(ua)
    ? "Windows"
    : /Mac/i.test(ua)
      ? "macOS"
      : /Android/i.test(ua)
        ? "Android"
        : /iPhone|iPad/i.test(ua)
          ? "iOS"
          : "Linux";
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Chrome\//i.test(ua)
      ? "Chrome"
      : /Safari\//i.test(ua)
        ? "Safari"
        : "Browser";
  return `${os} · ${browser}`;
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

  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [queuedSales, setQueuedSales] = useState<QueuedOfflineSale[]>([]);
  const [isLocked, setIsLocked] = useState(false);
  const [sessionRevoked, setSessionRevoked] = useState(false);
  const [activeBranchId, setActiveBranchId] = useState<string>("ALL");

  const [settings, setSettings] = useState<PharmacySettings>(DEFAULT_SETTINGS);
  const [drugs, setDrugs] = useState<DrugRecord[]>([]);
  const [stocks, setStocks] = useState<StockBatchRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [debtors, setDebtors] = useState<DebtorRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);
  const [staff, setStaff] = useState<UserProfile[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [stockTransfers, setStockTransfers] = useState<StockTransferRecord[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>([]);
  const [controlledRegister, setControlledRegister] = useState<ControlledRegisterRecord[]>([]);
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [loyaltyCustomers, setLoyaltyCustomers] = useState<LoyaltyCustomerRecord[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [aiProposals, setAiProposals] = useState<AiProposalRecord[]>([]);
  const [coldChainLogs, setColdChainLogs] = useState<ColdChainLogRecord[]>([]);
  const [pettyExpenses, setPettyExpenses] = useState<PettyExpenseRecord[]>([]);
  const [narcoticWastage, setNarcoticWastage] = useState<NarcoticWastageRecord[]>([]);
  const [patientFamilies, setPatientFamilies] = useState<PatientFamilyRecord[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryDispatchRecord[]>([]);
  const [jarvisOpen, setJarvisOpen] = useState(false);
  const [jarvisCartQueue, setJarvisCartQueue] = useState<JarvisCartQueueItem[]>([]);

  const [unreadAuditCount, setUnreadAuditCount] = useState(0);
  const [latestAlertEvent, setLatestAlertEvent] = useState<AuditEventRecord | null>(
    null,
  );
  const seenAuditIdsRef = useRef<Set<string> | null>(null);
  const loggedLoginUidRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string>("");
  const lastActivityRef = useRef<number>(0);
  const isDemoRef = useRef(false);

  useEffect(() => {
    isDemoRef.current = isDemo;
  }, [isDemo]);

  useEffect(() => {
    if (!sessionIdRef.current) {
      sessionIdRef.current = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }
    if (!lastActivityRef.current) {
      lastActivityRef.current = Date.now();
    }
  }, []);

  const refreshOfflineQueue = useCallback(async () => {
    const items = await listOfflineSales();
    setQueuedSales(items);
    return items;
  }, []);

  useEffect(() => {
    let active = true;
    listOfflineSales()
      .then((items) => {
        if (active) setQueuedSales(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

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

  const DEMO_SESSION_KEY = "raone_demo_active";

  const enterDemoMode = useCallback(() => {
    setListenerError(null);
    setIsLocked(false);
    setSessionRevoked(false);
    const init = createInitialDemoState();
    isDemoRef.current = true;
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(DEMO_SESSION_KEY, "1");
      } catch {
        // Ignore storage errors
      }
    }
    seenAuditIdsRef.current = new Set(init.auditEvents.map((e) => e.id));
    setUnreadAuditCount(0);
    setLatestAlertEvent(null);
    setActiveBranchId("ALL");
    setDemoState(init);
    setIsDemo(true);
  }, []);

  function resetDemoData() {
    const init = createInitialDemoState();
    seenAuditIdsRef.current = new Set(init.auditEvents.map((e) => e.id));
    setUnreadAuditCount(0);
    setLatestAlertEvent(null);
    setDemoState(init);
  }

  const dismissAuditAlert = useCallback(() => {
    setLatestAlertEvent(null);
  }, []);

  const markAuditRead = useCallback(() => {
    setUnreadAuditCount(0);
    setLatestAlertEvent(null);
  }, []);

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
    let settled = false;
    const fallbackTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (
          !isDemoRef.current &&
          typeof window !== "undefined" &&
          window.sessionStorage.getItem(DEMO_SESSION_KEY) === "1"
        ) {
          enterDemoMode();
        }
        setAuthReady(true);
      }
    }, 3500);

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      settled = true;
      clearTimeout(fallbackTimer);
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
        setBranches([]);
        setStockTransfers([]);
        setPurchaseOrders([]);
        setControlledRegister([]);
        setReturns([]);
        setShifts([]);
        setLoyaltyCustomers([]);
        setSessions([]);
        setAiProposals([]);
        setColdChainLogs([]);
        setPettyExpenses([]);
        setNarcoticWastage([]);
        setPatientFamilies([]);
        setDeliveries([]);
        loggedLoginUidRef.current = null;
        const hasPersistedDemo =
          typeof window !== "undefined" &&
          window.sessionStorage.getItem(DEMO_SESSION_KEY) === "1";
        if (!isDemoRef.current && hasPersistedDemo) {
          enterDemoMode();
        } else if (!isDemoRef.current) {
          seenAuditIdsRef.current = null;
          setUnreadAuditCount(0);
          setLatestAlertEvent(null);
          setIsLocked(false);
          setSessionRevoked(false);
        }
        setAuthReady(true);
        return;
      }

      isDemoRef.current = false;
      if (typeof window !== "undefined") {
        try {
          window.sessionStorage.removeItem(DEMO_SESSION_KEY);
        } catch {
          // Ignore storage errors
        }
      }
      setIsDemo(false);
      setSessionRevoked(false);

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
    return () => {
      clearTimeout(fallbackTimer);
      unsub();
    };
  }, [enterDemoMode]);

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

  // Register active session + record login audit event + keep heartbeat alive
  useEffect(() => {
    if (isDemo || !isRealAuthorized || !user) return;
    if (loggedLoginUidRef.current === user.uid) return;
    loggedLoginUidRef.current = user.uid;

    const actorName = profile
      ? `${profile.firstName} ${profile.lastName}`
      : user.displayName || user.email || "Staff";
    const roleLabel: UserRole = isManager ? "MANAGER" : profile?.role || "PHARMACIST";

    appendAuditEvent(
      { uid: user.uid, name: actorName },
      "USER_LOGIN",
      `${actorName} opened an active ${roleLabel} session`,
      {
        entity: "Session",
        target: user.email || actorName,
        changes: [
          { field: "role", before: "signed_out", after: roleLabel },
          { field: "email", before: "—", after: user.email || "SSO" },
        ],
      },
    ).catch(() => {});

    registerStaffSession({
      sessionId: sessionIdRef.current,
      uid: user.uid,
      userName: actorName,
      email: user.email || "staff@ravanatech.local",
      role: roleLabel,
      deviceLabel: getDeviceLabel(),
      branchName: settings.branchName || DEFAULT_SETTINGS.branchName,
    }).catch(() => {});

    const hb = setInterval(() => {
      heartbeatStaffSession(sessionIdRef.current).catch(() => {});
    }, 120_000);

    return () => clearInterval(hb);
  }, [isDemo, isRealAuthorized, user, profile, isManager, settings.branchName]);

  // Attach real-time Firestore listeners for verified production sessions
  useEffect(() => {
    if (isDemo || !isRealAuthorized || !user) return;

    seenAuditIdsRef.current = null;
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
              totpEnabled: Boolean(d.totpEnabled),
              pinHash: d.pinHash,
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
        doc(db, "sessions", sessionIdRef.current),
        (snap) => {
          if (snap.exists() && snap.data().revoked === true) {
            setSessionRevoked(true);
            setIsLocked(true);
          }
        },
        () => {
          // Ignore if session doc hasn't settled yet
        },
      ),
    );

    unsubs.push(
      onSnapshot(
        doc(db, "settings", "pharmacy"),
        (snap) => {
          trackBlazeRead(1);
          if (snap.exists()) {
            const d = snap.data();
            const nextSettings: PharmacySettings = {
              companyName: d.companyName || DEFAULT_SETTINGS.companyName,
              appName: d.appName || DEFAULT_SETTINGS.appName,
              currency: d.currency || DEFAULT_SETTINGS.currency,
              branchName: d.branchName || DEFAULT_SETTINGS.branchName,
              lowStockThreshold: d.lowStockThreshold ?? DEFAULT_SETTINGS.lowStockThreshold,
              expiryAlertDays: d.expiryAlertDays ?? DEFAULT_SETTINGS.expiryAlertDays,
              idleTimeoutMinutes: d.idleTimeoutMinutes ?? DEFAULT_SETTINGS.idleTimeoutMinutes,
              maxDiscountPct: d.maxDiscountPct ?? DEFAULT_SETTINGS.maxDiscountPct,
              requireStepUpForSensitive: Boolean(d.requireStepUpForSensitive),
              webhookUrl: d.webhookUrl || "",
              loyaltyEarnRate: d.loyaltyEarnRate ?? DEFAULT_SETTINGS.loyaltyEarnRate,
              minMarginFloorPct: d.minMarginFloorPct ?? DEFAULT_SETTINGS.minMarginFloorPct,
              safeDropThresholdCents:
                d.safeDropThresholdCents ?? DEFAULT_SETTINGS.safeDropThresholdCents,
              enableAutoBlurPrivacy:
                d.enableAutoBlurPrivacy ?? DEFAULT_SETTINGS.enableAutoBlurPrivacy,
              dailyReadBudgetLimit:
                d.dailyReadBudgetLimit ?? DEFAULT_SETTINGS.dailyReadBudgetLimit,
              vatRatePct: d.vatRatePct ?? DEFAULT_SETTINGS.vatRatePct,
              mdrRatePct: d.mdrRatePct ?? DEFAULT_SETTINGS.mdrRatePct,
              canaryFlags: d.canaryFlags ?? DEFAULT_SETTINGS.canaryFlags,
              whitelistedTerminals: d.whitelistedTerminals ?? "",
              closedThroughMonth: d.closedThroughMonth ?? "",
            };
            setSettings(nextSettings);
            setConfiguredWebhookUrl(nextSettings.webhookUrl);
          }
        },
        (error) => reportSnapshotError(error, OperationType.GET, "settings/pharmacy"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "drugs"), orderBy("name", "asc")),
        (snap) => {
          trackBlazeRead(Math.max(1, snap.docChanges().length));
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
                isControlled: Boolean(d.isControlled),
                scheduleClass: d.scheduleClass,
                ceilingPriceCents: d.ceilingPriceCents,
                vatExempt: d.vatExempt,
                taxRatePct: d.taxRatePct,
                packSize: d.packSize,
                subUnitName: d.subUnitName,
                maxDailyDoseMg: d.maxDailyDoseMg,
                pregnancyCategory: d.pregnancyCategory,
                renalAdjustEgfr: d.renalAdjustEgfr,
                isColdChain: Boolean(d.isColdChain),
                abcClass: d.abcClass,
                vedClass: d.vedClass,
                genericGroup: d.genericGroup,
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
          trackBlazeRead(Math.max(1, snap.docChanges().length));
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
                branchId: d.branchId,
                quantity: d.quantity,
                remaining: d.remaining,
                buyingPrice: d.buyingPrice,
                sellingPrice: d.sellingPrice,
                mrpCents: d.mrpCents,
                tempMinC: d.tempMinC,
                tempMaxC: d.tempMaxC,
                lastTempC: d.lastTempC,
                lastTempAt: d.lastTempAt ? toDate(d.lastTempAt) : undefined,
                isConsignment: Boolean(d.isConsignment),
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
          trackBlazeRead(Math.max(1, snap.docChanges().length));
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
                creditTermDays: d.creditTermDays,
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
        query(collection(db, "sales"), orderBy("createdAt", "desc"), limit(250)),
        (snap) => {
          trackBlazeRead(Math.max(1, snap.docChanges().length));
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
                branchId: d.branchId,
                loyaltyPhone: d.loyaltyPhone,
                loyaltyPointsEarned: d.loyaltyPointsEarned,
                loyaltyPointsRedeemed: d.loyaltyPointsRedeemed,
                insuranceProvider: d.insuranceProvider,
                insurancePolicyNo: d.insurancePolicyNo,
                insuranceClaimCents: d.insuranceClaimCents,
                idempotencyKey: d.idempotencyKey,
                splitTendersJson: d.splitTendersJson,
                opdFeeCents: d.opdFeeCents,
                vatCents: d.vatCents,
                cogsCents: d.cogsCents,
                mdrFeeCents: d.mdrFeeCents,
                hmacSignature: d.hmacSignature,
                voided: Boolean(d.voided),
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
          trackBlazeRead(Math.max(1, snap.docChanges().length));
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
                creditLimitCents: d.creditLimitCents,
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

    unsubs.push(
      onSnapshot(
        query(collection(db, "branches"), orderBy("createdAt", "asc")),
        (snap) => {
          setBranches(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                code: d.code,
                name: d.name,
                city: d.city,
                phone: d.phone,
                active: Boolean(d.active),
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "branches"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "stockTransfers"), orderBy("createdAt", "desc"), limit(80)),
        (snap) => {
          setStockTransfers(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                fromBranchId: d.fromBranchId,
                fromBranchName: d.fromBranchName,
                toBranchId: d.toBranchId,
                toBranchName: d.toBranchName,
                drugId: d.drugId,
                drugName: d.drugName,
                quantity: d.quantity,
                status: d.status,
                notes: d.notes,
                createdBy: d.createdBy,
                createdByName: d.createdByName,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "stockTransfers"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "controlledRegister"), orderBy("createdAt", "desc"), limit(120)),
        (snap) => {
          setControlledRegister(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                saleSerial: d.saleSerial,
                drugId: d.drugId,
                drugName: d.drugName,
                scheduleClass: d.scheduleClass,
                quantity: d.quantity,
                unit: d.unit,
                patientName: d.patientName,
                patientIdNo: d.patientIdNo,
                doctorRegNo: d.doctorRegNo,
                prescriptionRef: d.prescriptionRef,
                dispensedBy: d.dispensedBy,
                dispensedByName: d.dispensedByName,
                createdAt: toDate(d.createdAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "controlledRegister"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "returns"), orderBy("createdAt", "desc"), limit(100)),
        (snap) => {
          setReturns(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                creditNoteNo: d.creditNoteNo,
                saleId: d.saleId,
                saleSerial: d.saleSerial,
                drugId: d.drugId,
                drugName: d.drugName,
                quantity: d.quantity,
                refundCents: d.refundCents,
                restocked: Boolean(d.restocked),
                reason: d.reason,
                processedBy: d.processedBy,
                processedByName: d.processedByName,
                createdAt: toDate(d.createdAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "returns"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "shifts"), orderBy("openedAt", "desc"), limit(60)),
        (snap) => {
          setShifts(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                branchId: d.branchId,
                cashierUid: d.cashierUid,
                cashierName: d.cashierName,
                openingFloatCents: d.openingFloatCents,
                expectedCashCents: d.expectedCashCents,
                actualCashCents: d.actualCashCents,
                varianceCents: d.varianceCents,
                noSaleOpens: d.noSaleOpens,
                safeDropTotalCents: d.safeDropTotalCents,
                coldChainVerified: d.coldChainVerified,
                pharmacistLicenseNo: d.pharmacistLicenseNo,
                status: d.status,
                notes: d.notes,
                managerApprovedBy: d.managerApprovedBy,
                openedAt: toDate(d.openedAt),
                closedAt: d.closedAt ? toDate(d.closedAt) : null,
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "shifts"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "loyaltyCustomers"), orderBy("updatedAt", "desc"), limit(120)),
        (snap) => {
          setLoyaltyCustomers(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                phone: d.phone,
                name: d.name,
                points: d.points ?? 0,
                lifetimeSpendCents: d.lifetimeSpendCents ?? 0,
                visits: d.visits ?? 0,
                tierOverride: d.tierOverride,
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "loyaltyCustomers"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "coldChainLogs"), orderBy("createdAt", "desc"), limit(60)),
        (snap) => {
          trackBlazeRead(Math.max(1, snap.docChanges().length));
          setColdChainLogs(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                unitName: d.unitName,
                tempCelsius: d.tempCelsius,
                inRange: Boolean(d.inRange),
                excursionBatchesFlagged: d.excursionBatchesFlagged ?? 0,
                notes: d.notes,
                recordedBy: d.recordedBy,
                recordedByName: d.recordedByName || "Staff",
                createdAt: toDate(d.createdAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "coldChainLogs"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "pettyExpenses"), orderBy("createdAt", "desc"), limit(60)),
        (snap) => {
          trackBlazeRead(Math.max(1, snap.docChanges().length));
          setPettyExpenses(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                category: d.category,
                description: d.description,
                amountCents: d.amountCents ?? 0,
                voucherRef: d.voucherRef,
                branchId: d.branchId,
                recordedBy: d.recordedBy,
                recordedByName: d.recordedByName || "Staff",
                createdAt: toDate(d.createdAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "pettyExpenses"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "narcoticWastage"), orderBy("createdAt", "desc"), limit(60)),
        (snap) => {
          trackBlazeRead(Math.max(1, snap.docChanges().length));
          setNarcoticWastage(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                drugId: d.drugId,
                drugName: d.drugName,
                batchNo: d.batchNo,
                quantity: d.quantity ?? 0,
                reason: d.reason,
                witnessName: d.witnessName,
                witnessRegNo: d.witnessRegNo,
                recordedBy: d.recordedBy,
                recordedByName: d.recordedByName || "Staff",
                createdAt: toDate(d.createdAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "narcoticWastage"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "patientFamilies"), orderBy("updatedAt", "desc"), limit(60)),
        (snap) => {
          trackBlazeRead(Math.max(1, snap.docChanges().length));
          setPatientFamilies(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                householdName: d.householdName,
                primaryPhone: d.primaryPhone,
                membersSummary: d.membersSummary,
                sharedAllergies: d.sharedAllergies,
                chronicConditions: d.chronicConditions,
                adherenceScore: d.adherenceScore,
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "patientFamilies"),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, "deliveries"), orderBy("createdAt", "desc"), limit(60)),
        (snap) => {
          trackBlazeRead(Math.max(1, snap.docChanges().length));
          setDeliveries(
            snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                saleSerial: d.saleSerial,
                patientName: d.patientName,
                patientPhone: d.patientPhone,
                address: d.address,
                riderName: d.riderName,
                otpCode: d.otpCode,
                status: d.status,
                notes: d.notes,
                createdBy: d.createdBy,
                createdAt: toDate(d.createdAt),
                updatedAt: toDate(d.updatedAt),
              };
            }),
          );
        },
        (error) => reportSnapshotError(error, OperationType.LIST, "deliveries"),
      ),
    );

    if (isManager) {
      unsubs.push(
        onSnapshot(
          query(collection(db, "purchaseOrders"), orderBy("createdAt", "desc")),
          (snap) => {
            setPurchaseOrders(
              snap.docs.map((docSnap) => {
                const d = docSnap.data();
                return {
                  id: docSnap.id,
                  poNumber: d.poNumber,
                  supplierId: d.supplierId,
                  supplierName: d.supplierName,
                  status: d.status,
                  itemsCount: d.itemsCount,
                  totalCostCents: d.totalCostCents,
                  itemsSummary: d.itemsSummary,
                  notes: d.notes,
                  createdBy: d.createdBy,
                  createdByName: d.createdByName,
                  createdAt: toDate(d.createdAt),
                  updatedAt: toDate(d.updatedAt),
                };
              }),
            );
          },
          (error) => reportSnapshotError(error, OperationType.LIST, "purchaseOrders"),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, "sessions"), orderBy("lastActiveAt", "desc")),
          (snap) => {
            setSessions(
              snap.docs.map((docSnap) => {
                const d = docSnap.data();
                return {
                  id: docSnap.id,
                  uid: d.uid,
                  userName: d.userName,
                  email: d.email,
                  role: d.role,
                  deviceLabel: d.deviceLabel,
                  branchName: d.branchName,
                  revoked: Boolean(d.revoked),
                  lastActiveAt: toDate(d.lastActiveAt),
                  createdAt: toDate(d.createdAt),
                };
              }),
            );
          },
          (error) => reportSnapshotError(error, OperationType.LIST, "sessions"),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, "auditEvents"), orderBy("createdAt", "desc")),
          (snap) => {
            const list: AuditEventRecord[] = snap.docs.map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                userId: d.userId,
                userName: d.userName,
                action: d.action,
                description: d.description,
                entity: d.entity,
                target: d.target,
                changes: d.changes,
                prevHash: d.prevHash,
                entryHash: d.entryHash,
                createdAt: toDate(d.createdAt),
              };
            });
            setAuditEvents(list);
            const newestChained = list.find((e) => Boolean(e.entryHash));
            if (newestChained?.entryHash) {
              setAuditChainHeadHash(newestChained.entryHash);
            }

            if (seenAuditIdsRef.current === null) {
              seenAuditIdsRef.current = new Set(list.map((e) => e.id));
            } else {
              const newlyAdded = list.filter(
                (e) => !seenAuditIdsRef.current!.has(e.id),
              );
              if (newlyAdded.length > 0) {
                for (const ev of newlyAdded) {
                  seenAuditIdsRef.current!.add(ev.id);
                }
                setUnreadAuditCount((c) => c + newlyAdded.length);
                setLatestAlertEvent(newlyAdded[0]);
              }
            }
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
                  totpEnabled: Boolean(d.totpEnabled),
                  pinHash: d.pinHash,
                  createdAt: toDate(d.createdAt),
                  updatedAt: toDate(d.updatedAt),
                };
              }),
            );
          },
          (error) => reportSnapshotError(error, OperationType.LIST, "users"),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, "aiProposals"), orderBy("createdAt", "desc"), limit(50)),
          (snap) => {
            setAiProposals(
              snap.docs.map((docSnap) => {
                const d = docSnap.data();
                return {
                  id: docSnap.id,
                  proposalKey: d.proposalKey,
                  type: d.type,
                  severity: d.severity,
                  title: d.title,
                  summary: d.summary,
                  recommendedAction: d.recommendedAction,
                  payloadJson: d.payloadJson,
                  status: d.status,
                  createdBy: d.createdBy,
                  createdByName: d.createdByName || "Autonomous Agent",
                  reviewedByName: d.reviewedByName,
                  createdAt: toDate(d.createdAt),
                  updatedAt: toDate(d.updatedAt),
                };
              }),
            );
          },
          (error) => reportSnapshotError(error, OperationType.LIST, "aiProposals"),
        ),
      );
    }

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [isDemo, isRealAuthorized, isManager, user]);

  // Track new Demo Sandbox audit events in real time for Owner indication
  useEffect(() => {
    if (!isDemo) return;
    if (seenAuditIdsRef.current === null) {
      seenAuditIdsRef.current = new Set(demoState.auditEvents.map((e) => e.id));
      return;
    }
    const newlyAdded = demoState.auditEvents.filter(
      (e) => !seenAuditIdsRef.current!.has(e.id),
    );
    if (newlyAdded.length > 0) {
      for (const ev of newlyAdded) {
        seenAuditIdsRef.current!.add(ev.id);
      }
      setUnreadAuditCount((c) => c + newlyAdded.length);
      setLatestAlertEvent(newlyAdded[0]);
    }
  }, [isDemo, demoState.auditEvents]);

  const effectiveProfile = isDemo ? DEMO_PROFILE : profile;
  const effectiveSettings = isDemo ? demoState.settings : settings;
  const effectiveDrugs = isDemo ? demoState.drugs : drugs;
  const effectiveStocks = isDemo ? demoState.stocks : stocks;
  const effectiveSuppliers = isDemo ? demoState.suppliers : suppliers;
  const effectiveSales = isDemo ? demoState.sales : sales;
  const effectiveDebtors = isDemo ? demoState.debtors : debtors;
  const effectiveAuditEvents = isDemo ? demoState.auditEvents : auditEvents;
  const effectiveStaff = isDemo ? demoState.staff : staff;
  const effectiveBranches = useMemo(() => {
    if (isDemo) return demoState.branches;
    if (branches.length > 0) return branches;
    return [
      {
        id: DEFAULT_MAIN_BRANCH_ID,
        code: "MAIN-01",
        name: settings.branchName || DEFAULT_SETTINGS.branchName,
        active: true,
        createdBy: "system",
        createdAt: new Date(0),
        updatedAt: new Date(0),
      } satisfies BranchRecord,
    ];
  }, [isDemo, demoState.branches, branches, settings.branchName]);
  const effectiveTransfers = isDemo ? demoState.stockTransfers : stockTransfers;
  const effectivePurchaseOrders = isDemo ? demoState.purchaseOrders : purchaseOrders;
  const effectiveControlledRegister = isDemo
    ? demoState.controlledRegister
    : controlledRegister;
  const effectiveReturns = isDemo ? demoState.returns : returns;
  const effectiveShifts = isDemo ? demoState.shifts : shifts;
  const effectiveLoyaltyCustomers = isDemo ? demoState.loyaltyCustomers : loyaltyCustomers;
  const effectiveSessions = isDemo ? demoState.sessions : sessions;
  const effectiveAiProposals = isDemo ? demoState.aiProposals : aiProposals;
  const effectiveColdChainLogs = isDemo ? demoState.coldChainLogs : coldChainLogs;
  const effectivePettyExpenses = isDemo ? demoState.pettyExpenses : pettyExpenses;
  const effectiveNarcoticWastage = isDemo ? demoState.narcoticWastage : narcoticWastage;
  const effectivePatientFamilies = isDemo ? demoState.patientFamilies : patientFamilies;
  const effectiveDeliveries = isDemo ? demoState.deliveries : deliveries;

  const drugsWithStock = useMemo(
    () => computeDrugsWithLiveStock(effectiveDrugs, effectiveStocks, activeBranchId),
    [effectiveDrugs, effectiveStocks, activeBranchId],
  );

  const agentScanSnapshot = useMemo(
    () =>
      runAutonomousPharmacyScan({
        settings: effectiveSettings,
        drugsWithStock,
        stocks: effectiveStocks,
        suppliers: effectiveSuppliers,
        sales: effectiveSales,
        debtors: effectiveDebtors,
        purchaseOrders: effectivePurchaseOrders,
        returns: effectiveReturns,
        shifts: effectiveShifts,
        branches: effectiveBranches,
        auditEvents: effectiveAuditEvents,
        existingPendingKeys: new Set(
          effectiveAiProposals
            .filter((p) => p.status === "PENDING")
            .map((p) => p.proposalKey),
        ),
      }),
    [
      effectiveSettings,
      drugsWithStock,
      effectiveStocks,
      effectiveSuppliers,
      effectiveSales,
      effectiveDebtors,
      effectivePurchaseOrders,
      effectiveReturns,
      effectiveShifts,
      effectiveBranches,
      effectiveAuditEvents,
      effectiveAiProposals,
    ],
  );

  const getActor = useCallback((): { uid: string; name: string } => {
    if (isDemo) return DEMO_ACTOR;
    if (!user) throw new Error("Authentication required.");
    const name = profile
      ? `${profile.firstName} ${profile.lastName}`
      : user.displayName || user.email || "Staff";
    return { uid: user.uid, name };
  }, [isDemo, user, profile]);

  const syncOfflineSales = useCallback(async (): Promise<number> => {
    if (isDemo || !user) return 0;
    const list = await listOfflineSales();
    let synced = 0;
    for (const q of list) {
      try {
        await fsCompletePosSale(getActor(), {
          items: q.items,
          paidCents: q.paidCents,
          discountCents: q.discountCents,
          paymentMethod: q.paymentMethod,
          customerName: q.customerName,
          branchId: q.branchId,
          loyaltyPhone: q.loyaltyPhone,
          loyaltyPointsRedeemed: q.loyaltyRedeemPoints,
          loyaltyEarnRate: effectiveSettings.loyaltyEarnRate ?? 1,
          insuranceProvider: q.insuranceProvider,
          insurancePolicyNo: q.insurancePolicyNo,
          insuranceClaimCents: q.insuranceClaimCents,
          controlledCompliance:
            q.controlledDoctorRegNo && q.controlledRxRef && q.controlledPatientIdNo
              ? {
                  patientName: q.customerName || "Patient",
                  patientIdNo: q.controlledPatientIdNo,
                  doctorRegNo: q.controlledDoctorRegNo,
                  prescriptionRef: q.controlledRxRef,
                }
              : undefined,
          recordShortfallAsDebtor: q.recordShortfallAsDebtor
            ? {
                name: q.recordShortfallAsDebtor.name,
                phone: q.recordShortfallAsDebtor.phone,
                dueDate: q.recordShortfallAsDebtor.dueDateIso
                  ? new Date(q.recordShortfallAsDebtor.dueDateIso)
                  : null,
              }
            : undefined,
        });
        await removeOfflineSale(q.localId);
        synced += 1;
      } catch {
        // Leave in queue if still failing
      }
    }
    await refreshOfflineQueue();
    return synced;
  }, [isDemo, user, getActor, effectiveSettings.loyaltyEarnRate, refreshOfflineQueue]);

  // Network online/offline watcher & automatic queue sync
  useEffect(() => {
    function handleOnline() {
      setIsOnline(true);
      syncOfflineSales().catch(() => {});
    }
    function handleOffline() {
      setIsOnline(false);
    }
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [syncOfflineSales]);

  // Idle Auto Screen-Lock timer
  useEffect(() => {
    if (!isAuthorized || isLocked) return;
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener("pointerdown", markActive, { passive: true });
    window.addEventListener("keydown", markActive, { passive: true });

    const timeoutMs =
      Math.max(1, effectiveSettings.idleTimeoutMinutes ?? 15) * 60_000;
    const timer = setInterval(() => {
      if (!isDemo && Date.now() - lastActivityRef.current >= timeoutMs) {
        setIsLocked(true);
      }
    }, 15_000);

    return () => {
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      clearInterval(timer);
    };
  }, [isAuthorized, isDemo, isLocked, effectiveSettings.idleTimeoutMinutes]);

  function lockTerminal() {
    setIsLocked(true);
  }

  function unlockTerminalWithPin(pin: string): boolean {
    const clean = pin.trim();
    if (!clean) return false;
    const hash = sha256HexSync(clean);
    if (effectiveProfile?.pinHash && hash === effectiveProfile.pinHash) {
      lastActivityRef.current = Date.now();
      setIsLocked(false);
      return true;
    }
    return false;
  }

  function resumeUnlockedSession() {
    if (sessionRevoked) return;
    if (!effectiveProfile?.pinHash) {
      lastActivityRef.current = Date.now();
      setIsLocked(false);
    }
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
    isDemoRef.current = false;
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(DEMO_SESSION_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    setIsDemo(false);
    setIsLocked(false);
    setSessionRevoked(false);
    setUnreadAuditCount(0);
    setLatestAlertEvent(null);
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

  async function completePosSale(input: PosSaleInput): Promise<SaleRecord> {
    const withPolicy: PosSaleInput = {
      ...input,
      branchId: input.branchId || activeBranchId,
      loyaltyEarnRate: effectiveSettings.loyaltyEarnRate ?? 1,
    };

    if (isDemo) {
      const subtotal = withPolicy.items.reduce((sum, item) => {
        const d = demoState.drugs.find((x) => x.id === item.drugId);
        return sum + (d ? d.price * item.qty : 0);
      }, 0);
      const maxPct = effectiveSettings.maxDiscountPct ?? 25;
      const capCents = Math.floor((subtotal * maxPct) / 100);
      if (withPolicy.discountCents > capCents) {
        throw new Error(
          `Discount exceeds configured security policy cap of ${maxPct}% (${capCents} cents).`,
        );
      }
      const result = demoCompletePosSale(demoState, withPolicy);
      setDemoState(result.nextState);
      return result.sale;
    }

    // If offline in production, store in IndexedDB queue and return provisional offline receipt
    if (!isOnline) {
      const localId = `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      await enqueueOfflineSale({
        localId,
        queuedAtIso: new Date().toISOString(),
        branchId: withPolicy.branchId,
        items: withPolicy.items,
        paidCents: withPolicy.paidCents,
        discountCents: withPolicy.discountCents,
        paymentMethod: withPolicy.paymentMethod,
        customerName: withPolicy.customerName,
        loyaltyPhone: withPolicy.loyaltyPhone,
        loyaltyRedeemPoints: withPolicy.loyaltyPointsRedeemed,
        insuranceProvider: withPolicy.insuranceProvider,
        insurancePolicyNo: withPolicy.insurancePolicyNo,
        insuranceClaimCents: withPolicy.insuranceClaimCents,
        controlledPatientIdNo: withPolicy.controlledCompliance?.patientIdNo,
        controlledDoctorRegNo: withPolicy.controlledCompliance?.doctorRegNo,
        controlledRxRef: withPolicy.controlledCompliance?.prescriptionRef,
        recordShortfallAsDebtor: withPolicy.recordShortfallAsDebtor
          ? {
              name: withPolicy.recordShortfallAsDebtor.name,
              phone: withPolicy.recordShortfallAsDebtor.phone,
              dueDateIso: withPolicy.recordShortfallAsDebtor.dueDate
                ? withPolicy.recordShortfallAsDebtor.dueDate.toISOString()
                : null,
            }
          : undefined,
      });
      await refreshOfflineQueue();

      const receiptItems: SaleItemRecord[] = withPolicy.items.map((it, idx) => {
        const d = effectiveDrugs.find((x) => x.id === it.drugId);
        return {
          id: `off_si_${idx}`,
          drugId: it.drugId,
          drugName: d?.name || "Medicine",
          quantity: it.qty,
          price: d?.price ?? 0,
          unit: d?.unit || "units",
        };
      });
      const total = receiptItems.reduce((s, r) => s + r.price * r.quantity, 0);
      const actor = getActor();
      return {
        id: localId,
        serial: `OFFLINE-${Date.now().toString(36).toUpperCase()}`,
        total,
        paid: withPolicy.paidCents,
        discount: withPolicy.discountCents,
        balance: withPolicy.paidCents + withPolicy.discountCents - total,
        paymentMethod: withPolicy.paymentMethod,
        customerName: withPolicy.customerName,
        itemCount: receiptItems.length,
        soldBy: actor.uid,
        soldByName: actor.name,
        createdAt: new Date(),
        items: receiptItems,
      };
    }

    // Online Production Server-Side Pre-Flight Verification
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      const verifyItems = withPolicy.items.map((it) => {
        const d = effectiveDrugs.find((x) => x.id === it.drugId);
        return {
          drugId: it.drugId,
          qty: it.qty,
          unitPriceCents: d?.price ?? 1,
        };
      });
      const preflight = await fetch("/api/pos/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          items: verifyItems,
          discountCents: withPolicy.discountCents,
          paidCents: withPolicy.paidCents,
          maxDiscountPct: effectiveSettings.maxDiscountPct ?? 25,
        }),
      });
      if (!preflight.ok) {
        const errBody = (await preflight.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || "Server POS verification rejected this sale.");
      }
    }

    return fsCompletePosSale(getActor(), withPolicy);
  }

  const fetchSaleItems = useCallback(
    async (saleId: string): Promise<SaleItemRecord[]> => {
      if (isDemo) {
        return demoState.saleItemsById[saleId] ?? [];
      }
      return fsFetchSaleItems(saleId);
    },
    [isDemo, demoState.saleItemsById],
  );

  async function processSaleReturn(
    input: Parameters<PharmacyContextValue["processSaleReturn"]>[0],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoProcessSaleReturn(prev, input));
      return;
    }
    await fsProcessSaleReturn(getActor(), isManager, {
      ...input,
      stocks: effectiveStocks,
    });
  }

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

  async function createPurchaseOrder(
    input: Parameters<PharmacyContextValue["createPurchaseOrder"]>[0],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoCreatePurchaseOrder(prev, input));
      return;
    }
    await fsCreatePurchaseOrder(getActor(), input);
  }

  async function updatePurchaseOrderStatus(
    po: PurchaseOrderRecord,
    status: PurchaseOrderStatus,
  ) {
    if (isDemo) {
      setDemoState((prev) => demoUpdatePurchaseOrderStatus(prev, po, status));
      return;
    }
    await fsUpdatePurchaseOrderStatus(getActor(), po, status);
  }

  async function receivePurchaseOrderGrn(
    po: PurchaseOrderRecord,
    grnLines: Parameters<PharmacyContextValue["receivePurchaseOrderGrn"]>[1],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoReceivePurchaseOrderGrn(prev, po, grnLines));
      return;
    }
    await fsReceivePurchaseOrderGrn(getActor(), po, grnLines);
  }

  async function saveBranch(
    input: Parameters<PharmacyContextValue["saveBranch"]>[0],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoSaveBranch(prev, input));
      return;
    }
    await fsSaveBranch(getActor(), input);
  }

  async function createStockTransfer(
    input: Parameters<PharmacyContextValue["createStockTransfer"]>[0],
  ) {
    if (isDemo) {
      setDemoState((prev) => demoCreateStockTransfer(prev, input));
      return;
    }
    await fsCreateStockTransfer(getActor(), input);
  }

  async function completeStockTransfer(
    transfer: StockTransferRecord,
    action: "COMPLETED" | "CANCELLED",
  ) {
    if (isDemo) {
      setDemoState((prev) => demoCompleteStockTransfer(prev, transfer, action));
      return;
    }
    await fsCompleteStockTransfer(getActor(), transfer, action, effectiveStocks);
  }

  async function openCashierShift(
    openingFloatCents: number,
    branchId?: string,
    notes?: string,
  ) {
    if (isDemo) {
      setDemoState((prev) => demoOpenCashierShift(prev, openingFloatCents, branchId, notes));
      return;
    }
    await fsOpenCashierShift(getActor(), openingFloatCents, branchId, notes);
  }

  async function closeCashierShift(
    shift: ShiftRecord,
    expectedCashCents: number,
    actualCashCents: number,
    notes?: string,
  ) {
    if (isDemo) {
      setDemoState((prev) =>
        demoCloseCashierShift(prev, shift, expectedCashCents, actualCashCents, notes),
      );
      return;
    }
    await fsCloseCashierShift(getActor(), shift, expectedCashCents, actualCashCents, notes);
  }

  async function approveCashierShift(shift: ShiftRecord) {
    if (isDemo) {
      setDemoState((prev) => demoApproveCashierShift(prev, shift));
      return;
    }
    await fsApproveCashierShift(getActor(), shift);
  }

  async function upsertLoyaltyCustomer(phone: string, name: string) {
    if (isDemo) {
      const cleanPhone = phone.trim();
      setDemoState((prev) => {
        const exists = prev.loyaltyCustomers.some((c) => c.phone === cleanPhone);
        if (exists) {
          return {
            ...prev,
            loyaltyCustomers: prev.loyaltyCustomers.map((c) =>
              c.phone === cleanPhone ? { ...c, name: name.trim(), updatedAt: new Date() } : c,
            ),
          };
        }
        return {
          ...prev,
          loyaltyCustomers: [
            {
              id: `demo_cust_${Date.now().toString(36)}`,
              phone: cleanPhone,
              name: name.trim(),
              points: 0,
              lifetimeSpendCents: 0,
              visits: 0,
              createdBy: DEMO_ACTOR.uid,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
            ...prev.loyaltyCustomers,
          ],
        };
      });
      return;
    }
    await fsUpsertLoyaltyCustomer(getActor(), phone, name);
  }

  async function revokeStaffSession(sessionId: string, targetUserName: string) {
    if (isDemo) {
      setDemoState((prev) => demoRevokeSession(prev, sessionId, targetUserName));
      return;
    }
    await fsRevokeStaffSession(getActor(), sessionId, targetUserName);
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

  async function updateMySecurityProfile(updates: {
    totpEnabled?: boolean;
    pin?: string;
  }) {
    const pinHash = updates.pin ? sha256HexSync(updates.pin.trim()) : undefined;
    if (isDemo) {
      setDemoState((prev) => ({
        ...prev,
        staff: prev.staff.map((m) =>
          m.uid === DEMO_ACTOR.uid
            ? {
                ...m,
                ...(typeof updates.totpEnabled === "boolean"
                  ? { totpEnabled: updates.totpEnabled }
                  : {}),
                ...(pinHash ? { pinHash } : {}),
                updatedAt: new Date(),
              }
            : m,
        ),
        auditEvents: [
          ...prev.auditEvents,
        ],
      }));
      if (updates.totpEnabled !== undefined) DEMO_PROFILE.totpEnabled = updates.totpEnabled;
      if (pinHash) DEMO_PROFILE.pinHash = pinHash;
      return;
    }
    if (!user) throw new Error("Authentication required.");
    await fsUpdateUserSecurityProfile(getActor(), user.uid, {
      totpEnabled: updates.totpEnabled,
      pinHash,
    });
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

  async function importDrugsBulk(
    rows: Parameters<PharmacyContextValue["importDrugsBulk"]>[0],
  ): Promise<number> {
    if (isDemo) {
      setDemoState((prev) => demoImportDrugsBulk(prev, rows));
      return rows.length;
    }
    return fsImportDrugsBulk(getActor(), rows);
  }

  async function importSuppliersBulk(
    rows: Parameters<PharmacyContextValue["importSuppliersBulk"]>[0],
  ): Promise<number> {
    if (isDemo) {
      setDemoState((prev) => demoImportSuppliersBulk(prev, rows));
      return rows.length;
    }
    return fsImportSuppliersBulk(getActor(), rows);
  }

  async function importStocksBulk(
    rows: Parameters<PharmacyContextValue["importStocksBulk"]>[0],
  ): Promise<number> {
    if (isDemo) {
      setDemoState((prev) => demoImportStocksBulk(prev, rows));
      return rows.length;
    }
    return fsImportStocksBulk(getActor(), rows);
  }

  async function recordCsvExport(entity: string, rowCount: number): Promise<void> {
    const changes: FieldChange[] = [
      { field: "exportedRows", before: "—", after: String(rowCount) },
    ];
    if (isDemo) {
      setDemoState((prev) =>
        demoLogActivity(prev, {
          action: "CSV_EXPORT",
          description: `Exported ${rowCount} ${entity} record(s) to CSV`,
          entity: "CSV",
          target: entity,
          changes,
        }),
      );
      return;
    }
    try {
      await appendAuditEvent(
        getActor(),
        "CSV_EXPORT",
        `Exported ${rowCount} ${entity} record(s) to CSV`,
        { entity: "CSV", target: entity, changes },
      );
    } catch {
      // Never block file download if audit write fails
    }
  }

  const queueJarvisCartItems = useCallback((items: JarvisCartQueueItem[]) => {
    if (items.length === 0) return;
    setJarvisCartQueue((prev) => [...prev, ...items]);
  }, []);

  const clearJarvisCartQueue = useCallback(() => {
    setJarvisCartQueue([]);
  }, []);

  async function runAutonomousScan(): Promise<number> {
    const scan = runAutonomousPharmacyScan({
      settings: effectiveSettings,
      drugsWithStock,
      stocks: effectiveStocks,
      suppliers: effectiveSuppliers,
      sales: effectiveSales,
      debtors: effectiveDebtors,
      purchaseOrders: effectivePurchaseOrders,
      returns: effectiveReturns,
      shifts: effectiveShifts,
      branches: effectiveBranches,
      auditEvents: effectiveAuditEvents,
      existingPendingKeys: new Set(
        effectiveAiProposals
          .filter((p) => p.status === "PENDING")
          .map((p) => p.proposalKey),
      ),
    });

    if (isDemo) {
      let createdCount = 0;
      setDemoState((prev) => {
        const res = demoSaveAiProposals(prev, scan.proposals);
        createdCount = res.createdCount;
        return res.nextState;
      });
      return createdCount;
    }

    return fsSaveAiProposalsBatch(getActor(), scan.proposals, effectiveAiProposals);
  }

  async function approveAiProposal(proposal: AiProposalRecord): Promise<void> {
    if (proposal.status !== "PENDING") return;

    try {
      const payload = JSON.parse(proposal.payloadJson || "{}") as Record<string, unknown>;
      if (proposal.type === "PO_DRAFT") {
        const supplierId = String(payload.supplierId || "");
        const supplier =
          effectiveSuppliers.find((s) => s.id === supplierId) ?? effectiveSuppliers[0];
        const rawItems = Array.isArray(payload.items) ? payload.items : [];
        const resolvedItems = rawItems
          .map((raw) => {
            const it = raw as {
              drugId?: string;
              orderedQty?: number;
              unitCostCents?: number;
            };
            const drug = effectiveDrugs.find((d) => d.id === it.drugId);
            if (!drug) return null;
            return {
              drug,
              orderedQty: Math.max(1, Math.round(Number(it.orderedQty) || 10)),
              unitCostCents: Math.max(0, Math.round(Number(it.unitCostCents) || 0)),
            };
          })
          .filter((x): x is { drug: DrugRecord; orderedQty: number; unitCostCents: number } => Boolean(x));

        if (supplier && resolvedItems.length > 0) {
          await createPurchaseOrder({
            supplier,
            items: resolvedItems,
            notes: `Approved from Autonomous Agent: ${proposal.title}`,
            markOrdered: false,
          });
        }
      } else if (proposal.type === "BRANCH_TRANSFER") {
        const fromId = String(payload.fromBranchId || DEFAULT_MAIN_BRANCH_ID);
        const toId = String(payload.toBranchId || "");
        const drugId = String(payload.drugId || "");
        const qty = Math.max(1, Math.round(Number(payload.quantity) || 1));
        const fromBranch =
          effectiveBranches.find((b) => b.id === fromId) ?? effectiveBranches[0];
        const toBranch = effectiveBranches.find((b) => b.id === toId);
        const drug = effectiveDrugs.find((d) => d.id === drugId);
        if (fromBranch && toBranch && fromBranch.id !== toBranch.id && drug) {
          await createStockTransfer({
            fromBranch,
            toBranch,
            drug,
            quantity: qty,
            notes: `FEFO Rebalance approved from Autonomous Agent: ${proposal.title}`,
          });
        }
      }
    } catch {
      // Proceed to mark proposal approved & audited even if payload was advisory-only
    }

    recordAgentFeedback(proposal.type, "APPROVED");
    if (isDemo) {
      setDemoState((prev) => demoReviewAiProposal(prev, proposal, "APPROVED"));
      return;
    }
    await fsReviewAiProposal(getActor(), proposal, "APPROVED");
  }

  async function dismissAiProposal(proposal: AiProposalRecord): Promise<void> {
    if (proposal.status !== "PENDING") return;
    recordAgentFeedback(proposal.type, "DISMISSED");
    if (isDemo) {
      setDemoState((prev) => demoReviewAiProposal(prev, proposal, "DISMISSED"));
      return;
    }
    await fsReviewAiProposal(getActor(), proposal, "DISMISSED");
  }

  async function logColdChainReading(
    input: Parameters<PharmacyContextValue["logColdChainReading"]>[0],
  ): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoLogColdChainReading(prev, input));
      return;
    }
    await fsLogColdChainReading(getActor(), input);
  }

  async function recordPettyExpense(
    input: Parameters<PharmacyContextValue["recordPettyExpense"]>[0],
  ): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoRecordPettyExpense(prev, input));
      return;
    }
    await fsRecordPettyExpense(getActor(), input);
  }

  async function recordNarcoticWastage(
    input: Parameters<PharmacyContextValue["recordNarcoticWastage"]>[0],
  ): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoRecordNarcoticWastage(prev, input));
      return;
    }
    await fsRecordNarcoticWastage(getActor(), input);
  }

  async function savePatientFamily(
    input: Parameters<PharmacyContextValue["savePatientFamily"]>[0],
  ): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoSavePatientFamily(prev, input));
      return;
    }
    await fsSavePatientFamily(getActor(), input);
  }

  async function createDeliveryDispatch(
    input: Parameters<PharmacyContextValue["createDeliveryDispatch"]>[0],
  ): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoCreateDeliveryDispatch(prev, input));
      return;
    }
    await fsCreateDeliveryDispatch(getActor(), input);
  }

  async function updateDeliveryDispatchStatus(
    deliveryId: string,
    saleSerial: string,
    status: DeliveryStatus,
  ): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoUpdateDeliveryDispatchStatus(prev, deliveryId, status));
      return;
    }
    await fsUpdateDeliveryDispatchStatus(getActor(), deliveryId, saleSerial, status);
  }

  async function recordNoSaleDrawerOpen(reason: string): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoRecordNoSaleDrawerOpen(prev, reason));
      return;
    }
    const openShift = effectiveShifts.find((s) => s.status === "OPEN");
    await fsRecordNoSaleDrawerOpen(getActor(), openShift, reason);
  }

  async function anonymizeDebtorPii(debtorId: string, originalName: string): Promise<void> {
    if (isDemo) {
      setDemoState((prev) => demoAnonymizeDebtorPii(prev, debtorId));
      return;
    }
    await fsAnonymizeDebtorPii(getActor(), debtorId, originalName);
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
    isOnline,
    queuedSalesCount: queuedSales.length,
    queuedSales,
    syncOfflineSales,
    isLocked,
    sessionRevoked,
    lockTerminal,
    unlockTerminalWithPin,
    resumeUnlockedSession,
    activeBranchId,
    setActiveBranchId,
    settings: effectiveSettings,
    drugs: effectiveDrugs,
    drugsWithStock,
    stocks: effectiveStocks,
    suppliers: effectiveSuppliers,
    sales: effectiveSales,
    debtors: effectiveDebtors,
    auditEvents: effectiveAuditEvents,
    staff: effectiveStaff,
    branches: effectiveBranches,
    stockTransfers: effectiveTransfers,
    purchaseOrders: effectivePurchaseOrders,
    controlledRegister: effectiveControlledRegister,
    returns: effectiveReturns,
    shifts: effectiveShifts,
    loyaltyCustomers: effectiveLoyaltyCustomers,
    sessions: effectiveSessions,
    aiProposals: effectiveAiProposals,
    coldChainLogs: effectiveColdChainLogs,
    pettyExpenses: effectivePettyExpenses,
    narcoticWastage: effectiveNarcoticWastage,
    patientFamilies: effectivePatientFamilies,
    deliveries: effectiveDeliveries,
    agentDigest: agentScanSnapshot.digest,
    jarvisOpen,
    setJarvisOpen,
    jarvisCartQueue,
    queueJarvisCartItems,
    clearJarvisCartQueue,
    unreadAuditCount,
    latestAlertEvent,
    dismissAuditAlert,
    markAuditRead,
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
    processSaleReturn,
    createCreditDebtor,
    recordDebtorRepayment,
    createPurchaseOrder,
    updatePurchaseOrderStatus,
    receivePurchaseOrderGrn,
    saveBranch,
    createStockTransfer,
    completeStockTransfer,
    openCashierShift,
    closeCashierShift,
    approveCashierShift,
    upsertLoyaltyCustomer,
    revokeStaffSession,
    updateStaffMember,
    updateMySecurityProfile,
    savePharmacySettings,
    seedStarterPharmacyCatalog,
    importDrugsBulk,
    importSuppliersBulk,
    importStocksBulk,
    recordCsvExport,
    runAutonomousScan,
    approveAiProposal,
    dismissAiProposal,
    logColdChainReading,
    recordPettyExpense,
    recordNarcoticWastage,
    savePatientFamily,
    createDeliveryDispatch,
    updateDeliveryDispatchStatus,
    recordNoSaleDrawerOpen,
    anonymizeDebtorPii,
  };

  return <PharmacyContext.Provider value={value}>{children}</PharmacyContext.Provider>;
}

export function usePharmacy() {
  const ctx = useContext(PharmacyContext);
  if (!ctx) throw new Error("usePharmacy must be used inside FirebaseProvider");
  return ctx;
}
